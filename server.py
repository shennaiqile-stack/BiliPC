"""Local HTTP backend & media proxy for BiliPC (手机端算法 + 竖屏短视频 PC 适配版)."""

from __future__ import annotations

import hashlib
import ipaddress
import json
import mimetypes
import os
import re
import socket
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict, deque
from concurrent.futures import Future, wait, FIRST_COMPLETED
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import requests
from requests.adapters import HTTPAdapter

from bili_api import BiliClient, WEB_UA, get_data_dir
from content_tools import BlocklistManager, CommentTranslator, copy_image_bytes_to_clipboard
from download_manager import DownloadManager
from qq_bridge import QQBridgeWatcher

if getattr(sys, "frozen", False):
    BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    DATA_DIR = get_data_dir()
else:
    BUNDLE_DIR = Path(__file__).resolve().parent
    DATA_DIR = BUNDLE_DIR

ROOT_DIR = DATA_DIR
STATIC_DIR = BUNDLE_DIR / "static"
CUSTOM_BG_GLOB = "custom_bg.*"
GPU_CONFIG_FILE = ROOT_DIR / "gpu_config.json"
RUNTIME_STATE_FILE = ROOT_DIR / "runtime_state.json"
LINK_ROUTER_CONFIG_FILE = ROOT_DIR / "link_router.json"
LINK_ROUTER_LOG_FILE = ROOT_DIR / "link_router_log.json"

PENDING_DEEP_LINKS: list[str] = []
DEEP_LINK_LOCK = threading.Lock()
DEEP_LINK_SELFTEST_TS: float = 0.0
_SELFTEST_TOKEN = "__bilipc_selftest__"

_GPU_INFO_CACHE: dict[str, Any] | None = None
_GPU_INFO_TS: float = 0.0
_LAUNCH_GPU_FLAGS: dict[str, bool] = {"rtx_vsr": True, "force_dgpu": True}


def load_gpu_config() -> dict[str, Any]:
    default_cfg = {"rtx_vsr": True, "force_dgpu": True}
    try:
        if GPU_CONFIG_FILE.exists():
            raw = json.loads(GPU_CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return {
                    "rtx_vsr": bool(raw.get("rtx_vsr", True)),
                    "force_dgpu": bool(raw.get("force_dgpu", True)),
                }
    except Exception:
        pass
    return default_cfg


def save_gpu_config(cfg: dict[str, Any]) -> dict[str, Any]:
    clean = {
        "rtx_vsr": bool(cfg.get("rtx_vsr", True)),
        "force_dgpu": bool(cfg.get("force_dgpu", True)),
    }
    try:
        GPU_CONFIG_FILE.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass
    return clean


def detect_gpu_info(force: bool = False) -> dict[str, Any]:
    global _GPU_INFO_CACHE, _GPU_INFO_TS
    now = time.time()
    cfg = load_gpu_config()
    if (not force) and _GPU_INFO_CACHE is not None and (now - _GPU_INFO_TS) < 60.0:
        out = dict(_GPU_INFO_CACHE)
        out["rtx_vsr"] = cfg["rtx_vsr"]
        out["force_dgpu"] = cfg["force_dgpu"]
        out["launch_rtx_vsr"] = _LAUNCH_GPU_FLAGS["rtx_vsr"]
        out["launch_force_dgpu"] = _LAUNCH_GPU_FLAGS["force_dgpu"]
        out["needs_restart"] = (
            cfg["rtx_vsr"] != _LAUNCH_GPU_FLAGS["rtx_vsr"]
            or cfg["force_dgpu"] != _LAUNCH_GPU_FLAGS["force_dgpu"]
        )
        return out

    gpu_name = ""
    driver_version = ""
    has_rtx = False
    has_nvidia = False
    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        raw = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name,driver_version", "--format=csv,noheader"],
            stderr=subprocess.DEVNULL,
            timeout=3,
            creationflags=creation_flags,
        ).decode("utf-8", errors="ignore").strip()
        if raw:
            first_line = raw.splitlines()[0]
            parts = [p.strip() for p in first_line.split(",")]
            if parts:
                gpu_name = parts[0]
                has_nvidia = True
                has_rtx = "RTX" in gpu_name.upper()
            if len(parts) >= 2:
                driver_version = parts[1]
    except Exception:
        pass

    base = {
        "has_nvidia": has_nvidia,
        "has_rtx": has_rtx,
        "gpu_name": gpu_name,
        "driver_version": driver_version,
    }
    _GPU_INFO_CACHE = base
    _GPU_INFO_TS = now
    out = dict(base)
    out["rtx_vsr"] = cfg["rtx_vsr"]
    out["force_dgpu"] = cfg["force_dgpu"]
    out["launch_rtx_vsr"] = _LAUNCH_GPU_FLAGS["rtx_vsr"]
    out["launch_force_dgpu"] = _LAUNCH_GPU_FLAGS["force_dgpu"]
    out["needs_restart"] = (
        cfg["rtx_vsr"] != _LAUNCH_GPU_FLAGS["rtx_vsr"]
        or cfg["force_dgpu"] != _LAUNCH_GPU_FLAGS["force_dgpu"]
    )
    return out


def open_nvidia_video_settings(target: str = "nvapp") -> dict[str, Any]:
    if os.name != "nt":
        return {"code": -1, "message": "仅支持 Windows 平台"}
    t = (target or "nvapp").strip().lower()
    if t == "nvcpl":
        app_uri = r"shell:AppsFolder\NVIDIACorp.NVIDIAControlPanel_56jybvy8sckqj!NVIDIACorp.NVIDIAControlPanel"
        label = "NVIDIA 控制面板"
    else:
        app_uri = r"shell:AppsFolder\com.nvidia.nvapp"
        label = "NVIDIA App"
    try:
        subprocess.Popen(["explorer.exe", app_uri])
        return {"code": 0, "message": f"正在打开 {label}"}
    except Exception as exc:
        return {"code": -1, "message": f"打开 {label} 失败: {exc}"}


def trigger_self_restart() -> dict[str, Any]:
    def _do_restart() -> None:
        time.sleep(0.35)
        try:
            if getattr(sys, "frozen", False):
                subprocess.Popen([sys.executable], cwd=str(Path(sys.executable).resolve().parent))
            else:
                subprocess.Popen([sys.executable, str(Path(__file__).resolve())], cwd=str(BUNDLE_DIR))
        except Exception:
            return
        os._exit(0)

    threading.Thread(target=_do_restart, daemon=True).start()
    return {"code": 0, "message": "正在重启 BiliPC 以应用显卡硬件超分配置..."}

APP_VERSION = "1.0.19"
GITHUB_REPO = "shennaiqile-stack/BiliPC"
ALLOWED_UPDATE_HOSTS = (
    "github.com",
    "api.github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
    "raw.githubusercontent.com",
)

ALLOWED_PROXY_SUFFIXES = (
    "hdslb.com",
    "biliimg.com",
    "bilivideo.com",
    "bilivideo.cn",
    "bilivideo.net",
    "mountaintoys.cn",
    "bstarstatic.com",
    "akamaized.net",
    "bilibili.com",
    "biliapi.com",
    "biliapi.net",
    "mcdn.bilivideo.cn",
    "szbdyd.com",
    "mzstatic.com",
    "shazam.com",
)

# Domestic Bilibili CDN hosts are significantly faster and less prone to mid-stream drops
# when connected directly without bouncing through a local proxy tunnel.
DIRECT_CDN_SUFFIXES = (
    "bilivideo.com",
    "bilivideo.cn",
    "bilivideo.net",
    "mountaintoys.cn",
    "hdslb.com",
    "biliimg.com",
    "szbdyd.com",
)
DIRECT_CDN_BACKOFF_UNTIL: float = 0.0

MAX_JSON_BODY_BYTES = 40 * 1024 * 1024

NETWORK_CONFIG_FILE = ROOT_DIR / "network_config.json"
NETWORK_CONFIG_LOCK = threading.Lock()


def read_proxy_choice() -> bool:
    try:
        data = json.loads(NETWORK_CONFIG_FILE.read_text(encoding="utf-8"))
        return isinstance(data, dict) and data.get("use_system_proxy") is True
    except (OSError, ValueError):
        return False


# Keep all HTTP pools and the embedded Edge profile on one route per launch.
USE_SYSTEM_PROXY = read_proxy_choice()
client = BiliClient()
client._http.trust_env = USE_SYSTEM_PROXY

MEDIA_SSL_CTX = ssl.create_default_context()
MEDIA_SSL_CTX.options |= getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0x80000000)

# Persistent Keep-Alive connection pool for Bilibili images & DASH video/audio CDNs
MEDIA_SESSION = requests.Session()
MEDIA_SESSION.trust_env = USE_SYSTEM_PROXY
_MEDIA_ADAPTER = HTTPAdapter(pool_connections=32, pool_maxsize=64)
MEDIA_SESSION.mount("https://", _MEDIA_ADAPTER)
MEDIA_SESSION.mount("http://", _MEDIA_ADAPTER)

# Direct Keep-Alive connection pool for domestic Bilibili CDNs & loopback IPC.
MEDIA_SESSION_DIRECT = requests.Session()
MEDIA_SESSION_DIRECT.trust_env = False
_MEDIA_DIRECT_ADAPTER = HTTPAdapter(pool_connections=32, pool_maxsize=64)
MEDIA_SESSION_DIRECT.mount("https://", _MEDIA_DIRECT_ADAPTER)
MEDIA_SESSION_DIRECT.mount("http://", _MEDIA_DIRECT_ADAPTER)


def _prefer_direct_cdn(url: str) -> bool:
    if time.time() < DIRECT_CDN_BACKOFF_UNTIL:
        return False
    host = (urllib.parse.urlparse(url).hostname or "").lower().rstrip(".")
    return any(host == s or host.endswith("." + s) for s in DIRECT_CDN_SUFFIXES)


def open_external(req: urllib.request.Request, timeout: float):
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler(None if USE_SYSTEM_PROXY else {}),
        urllib.request.HTTPSHandler(context=MEDIA_SSL_CTX),
    )
    return opener.open(req, timeout=timeout)


def media_http_get(
    url: str,
    headers: dict[str, str],
    timeout: tuple[float, float] | float,
    stream: bool = False,
) -> requests.Response:
    global DIRECT_CDN_BACKOFF_UNTIL
    if USE_SYSTEM_PROXY and _prefer_direct_cdn(url):
        try:
            return MEDIA_SESSION_DIRECT.get(url, headers=headers, timeout=timeout, stream=stream)
        except (requests.exceptions.ConnectionError, requests.exceptions.ConnectTimeout):
            # Environment may require a corporate/system proxy; fall back cleanly and pause direct attempts briefly.
            DIRECT_CDN_BACKOFF_UNTIL = time.time() + 60.0
            return MEDIA_SESSION.get(url, headers=headers, timeout=timeout, stream=stream)
    try:
        return MEDIA_SESSION.get(url, headers=headers, timeout=timeout, stream=stream)
    except requests.exceptions.ProxyError:
        if not USE_SYSTEM_PROXY:
            raise
        return MEDIA_SESSION_DIRECT.get(url, headers=headers, timeout=timeout, stream=stream)


# Only hedge the first two mirrors on slow initial reads. The losing
# connection is closed as soon as its first chunk (or error) arrives.
HEDGE_DELAY = 0.35
HEDGE_SLOTS = threading.BoundedSemaphore(6)
STORY_TIMINGS = deque(maxlen=32)
STORY_TIMINGS_LOCK = threading.Lock()


def _start_media(url, headers, video, timeout):
    resp = media_http_get(url, headers=headers, timeout=timeout, stream=True)
    try:
        first = b""
        if video and resp.status_code < 400:
            read1 = getattr(resp.raw, "read1", None)
            first = read1(65536) if read1 else resp.raw.read(4096)
            if not first:
                raise IOError("empty CDN response")
        return resp, first
    except Exception:
        resp.close()
        raise


def _try_mirrors(urls, headers, video):
    def attempt(i):
        start = time.perf_counter()
        timeout = (1.2, 2.2) if video and i < len(urls) - 1 else (3.5, 9.0)
        try:
            response, first = _start_media(urls[i], headers, video, timeout)
            return urls[i], response, first, time.perf_counter() - start, None
        except Exception as exc:
            return urls[i], None, b"", time.perf_counter() - start, exc

    def discard(future):
        response = future.result()[1]
        if response is not None:
            response.close()

    def launch(i):
        future = Future()
        def run():
            try:
                future.set_result(attempt(i))
            finally:
                HEDGE_SLOTS.release()
        try:
            threading.Thread(target=run, daemon=True).start()
        except RuntimeError:
            HEDGE_SLOTS.release()
            future.set_result(attempt(i))
        return future

    start_at = 0
    match = re.match(r"bytes=(\d+)-", headers.get("Range", ""))
    hedge_wait = HEDGE_DELAY if (not match or int(match[1]) < 1572864) else max(HEDGE_DELAY, 0.45)
    # Pick a backup mirror with a distinct hostname from urls[0] when available so hedging never races the same stalled edge.
    hedge_idx = 1
    if len(urls) > 2:
        h0 = (urllib.parse.urlparse(urls[0]).hostname or "").lower()
        for cand_i in range(1, len(urls)):
            if (urllib.parse.urlparse(urls[cand_i]).hostname or "").lower() != h0:
                hedge_idx = cand_i
                break
    tried: set[int] = set()
    if video and len(urls) > 1 and HEDGE_SLOTS.acquire(blocking=False):
        pending = {launch(0)}
        tried.add(0)
        start_at = 1
        try:
            if not wait(pending, timeout=hedge_wait).done and HEDGE_SLOTS.acquire(blocking=False):
                pending.add(launch(hedge_idx))
                tried.add(hedge_idx)
            while pending:
                completed = wait(pending, return_when=FIRST_COMPLETED).done
                f = next(iter(completed))
                pending.remove(f)
                yield f.result()
        finally:
            for f in pending:
                f.add_done_callback(discard)
    for i in range(start_at, len(urls)):
        if i in tried:
            continue
        yield attempt(i)


IMG_ORIGIN: str = ""

IMG_CACHE: OrderedDict[str, tuple[str, bytes]] = OrderedDict()
IMG_CACHE_LOCK = threading.Lock()
IMG_CACHE_MAX = 180

# Prefix byte cache for preloaded short-video tracks: url -> (total_size, ctype, prefix_bytes)
SEG_PREFIX_CACHE: OrderedDict[str, tuple[int, str, bytes]] = OrderedDict()
SEG_CACHE_LOCK = threading.Lock()
SEG_CACHE_MAX = 36
PREFETCH_SEM = threading.Semaphore(1)
PREFETCH_INFLIGHT: set[str] = set()
ACTIVE_VIDEO_STREAMS = 0
ACTIVE_VIDEO_LOCK = threading.Lock()

# Dynamic circuit-breaker for slow/dead CDN hosts: host -> expire_ts
BAD_CDN_HOSTS: dict[str, float] = {}
BAD_CDN_LOCK = threading.Lock()

# Window lifecycle tracking (survives Edge process handoff on first launch)
LAST_ACTIVITY_TS: float = time.time()
CLIENT_CONNECTED: bool = False
CLIENT_CLOSED_EVENT = threading.Event()

# Auto-update state
UPDATE_LOCK = threading.Lock()
UPDATE_STATE: dict[str, Any] = {
    "status": "idle",  # idle | downloading | ready | installing | error
    "downloaded": 0,
    "total": 0,
    "percent": 0,
    "latest_version": "",
    "file_path": "",
    "error": "",
}
# Result of the last successful GitHub release check; the downloader is pinned to
# this server-side record so a caller cannot supply an arbitrary third-party EXE.
LATEST_UPDATE_INFO: dict[str, Any] = {}

# Native Win32 borderless fullscreen & phone mini-window state
WIN_FS_LOCK = threading.Lock()
WIN_FS_STATE: dict[str, Any] = {
    "active": False,
    "hwnd": 0,
    "style": 0,
    "exstyle": 0,
    "was_maximized": False,
    "rect": (0, 0, 0, 0),
}
WIN_PHONE_STATE: dict[str, Any] = {
    "active": False,
    "hwnd": 0,
    "was_maximized": False,
    "rect": (0, 0, 0, 0),
    "topmost": False,
}


def _find_bilipc_hwnd(include_minimized: bool = False) -> int:
    if sys.platform != "win32":
        return 0
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    found: list[int] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def _cb(hwnd: int, _lp: int) -> bool:
        if not user32.IsWindowVisible(hwnd) and not (include_minimized and user32.IsIconic(hwnd)):
            return True
        ln = user32.GetWindowTextLengthW(hwnd)
        if ln <= 0:
            return True
        title_buf = ctypes.create_unicode_buffer(ln + 1)
        user32.GetWindowTextW(hwnd, title_buf, ln + 1)
        cls_buf = ctypes.create_unicode_buffer(256)
        user32.GetClassNameW(hwnd, cls_buf, 256)
        if cls_buf.value == "Chrome_WidgetWin_1" and "BiliPC" in title_buf.value:
            found.append(int(hwnd))
            return False
        return True

    try:
        user32.EnumWindows(_cb, 0)
    except Exception:
        pass
    return found[0] if found else 0


def _has_bilipc_window() -> bool:
    return bool(_find_bilipc_hwnd(include_minimized=True))


def bring_bilipc_to_front() -> bool:
    """Restore (if minimized) and focus the BiliPC desktop window reliably across Windows foreground locks."""
    if sys.platform != "win32":
        return False
    hwnd = _find_bilipc_hwnd(include_minimized=True)
    if not hwnd:
        return False
    try:
        import ctypes

        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        SW_RESTORE = 9
        SW_SHOW = 5
        HWND_TOPMOST = -1
        HWND_NOTOPMOST = -2
        SWP_NOMOVE = 0x0002
        SWP_NOSIZE = 0x0001
        SWP_SHOWWINDOW = 0x0040
        ASFW_ANY = 0xFFFFFFFF

        try:
            user32.AllowSetForegroundWindow(ASFW_ANY)
        except Exception:
            pass
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)
        fg = user32.GetForegroundWindow()
        cur_tid = kernel32.GetCurrentThreadId()
        fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
        target_tid = user32.GetWindowThreadProcessId(hwnd, None)
        attached_fg = False
        attached_tg = False
        try:
            if fg_tid and fg_tid != cur_tid:
                attached_fg = bool(user32.AttachThreadInput(cur_tid, fg_tid, True))
            if target_tid and target_tid != cur_tid:
                attached_tg = bool(user32.AttachThreadInput(cur_tid, target_tid, True))
            # Temporary TOPMOST bounce ensures the window visibly rises above QQ even when Windows denies SetForegroundWindow
            if not WIN_PHONE_STATE.get("topmost"):
                user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
                user32.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
        finally:
            if attached_fg:
                user32.AttachThreadInput(cur_tid, fg_tid, False)
            if attached_tg:
                user32.AttachThreadInput(cur_tid, target_tid, False)
        return True
    except Exception:
        return False


# ----------------------------------------------------------------------
# External Deep Links (QQ / WeChat / Browser -> BiliPC) & Link Router
# ----------------------------------------------------------------------
_BILI_SHORT_HOSTS = ("b23.tv", "acg.tv", "bili2233.cn", "b22.top", "bili22.cn", "bili23.cn", "bili33.cn")
_BILI_WEB_EXCLUDE_HOSTS = (
    "passport.bilibili.com",
    "account.bilibili.com",
    "member.bilibili.com",
    "mall.bilibili.com",
    "pay.bilibili.com",
    "link.bilibili.com",
    "show.bilibili.com",
    "game.bilibili.com",
    "manga.bilibili.com",
    "cm.bilibili.com",
    "api.bilibili.com",
)


def _is_selftest_url(raw: str) -> bool:
    s = str(raw or "").strip().lower()
    return _SELFTEST_TOKEN in s or s.startswith("bilipc://selftest")


def _probe_qq_miniapp_short_url(url: str) -> str:
    """Fast 1.2s redirect header probe ONLY for m.q.qq.com/a/s/... QQ miniapp shortlinks."""
    try:
        p = urllib.parse.urlparse(url)
        host = (p.hostname or "").lower().rstrip(".")
        if host != "m.q.qq.com" or not (p.path or "").startswith("/a/s/"):
            return url
        for sess in (MEDIA_SESSION_DIRECT, MEDIA_SESSION):
            try:
                r = sess.get(
                    url,
                    headers={"User-Agent": WEB_UA},
                    allow_redirects=False,
                    timeout=1.2,
                )
                loc = (r.headers.get("Location") or "").strip()
                r.close()
                if loc:
                    return BiliClient.unwrap_external_redirect_url(urllib.parse.urljoin(url, loc))
                break
            except Exception:
                continue
    except Exception:
        pass
    return url


def is_bilibili_target_url(raw: str) -> bool:
    """Fast local check: returns True when a URL should be opened inside BiliPC instead of a web browser."""
    s = str(raw or "").strip()
    if not s:
        return False
    if _is_selftest_url(s):
        return True
    low = s.lower()
    if low.startswith("bilipc://"):
        return True
    unwrapped = BiliClient.unwrap_external_redirect_url(s)
    if unwrapped:
        s = unwrapped
    try:
        p = urllib.parse.urlparse(s)
    except Exception:
        return False
    if p.scheme not in ("http", "https"):
        return False
    host = (p.hostname or "").lower().rstrip(".")
    path = (p.path or "").lower()
    qs = urllib.parse.parse_qs(p.query)
    if any(host == h or host.endswith("." + h) for h in _BILI_SHORT_HOSTS):
        return True
    if host in ("m.q.qq.com", "q.qq.com") and "/1109937557" in path:
        return True
    if host in _BILI_WEB_EXCLUDE_HOSTS:
        return False
    if host == "live.bilibili.com" or host.endswith(".live.bilibili.com"):
        return bool(re.search(r"/(?:h5/|blanc/)?\d+", path))
    if host == "space.bilibili.com":
        return bool(re.search(r"/\d+", path))
    if host == "bilibili.com" or host.endswith(".bilibili.com"):
        if re.search(r"/(?:s/)?video/(?:bv[0-9a-z]{10}|av\d+)", path, re.IGNORECASE):
            return True
        if re.search(r"/bangumi/play/(?:ep|ss)\d+", path, re.IGNORECASE):
            return True
        if re.search(r"/space/\d+", path, re.IGNORECASE):
            return True
        if re.search(r"\bbv[0-9a-z]{10}\b", s, re.IGNORECASE):
            return True
        for k in ("bvid", "aid", "avid"):
            val = (qs.get(k) or [""])[0].strip()
            if val and (val.isdigit() or re.match(r"^bv[0-9a-z]{10}$", val, re.IGNORECASE)):
                return True
    return False


def _self_launch_command() -> str:
    if getattr(sys, "frozen", False):
        return f'"{Path(sys.executable).resolve()}" "%1"'
    py_exe = Path(sys.executable).resolve()
    pyw = py_exe.with_name("pythonw.exe")
    runner = pyw if pyw.is_file() else py_exe
    script = Path(__file__).resolve()
    return f'"{runner}" "{script}" "%1"'


def _self_icon_path() -> str:
    if getattr(sys, "frozen", False):
        return f"{Path(sys.executable).resolve()},0"
    ico = BUNDLE_DIR / "bili_pc.ico"
    return str(ico) if ico.is_file() else f"{Path(sys.executable).resolve()},0"


def _query_windows_url_progid(scheme: str = "https") -> str:
    """Return the active Windows ProgId for a URL scheme (compatible with Win10 & Win11 24H2/25H2 UserChoiceLatest)."""
    if sys.platform != "win32":
        return ""
    # 1. Preferred: Win32 AssocQueryStringW — matches exact ShellExecute resolution on all Windows builds (incl. 24H2+ UserChoiceLatest)
    try:
        import ctypes
        from ctypes import wintypes

        shlwapi = ctypes.windll.shlwapi
        ASSOCF_NONE = 0
        ASSOCSTR_PROGID = 20
        size = wintypes.DWORD(512)
        buf = ctypes.create_unicode_buffer(512)
        hr = shlwapi.AssocQueryStringW(ASSOCF_NONE, ASSOCSTR_PROGID, str(scheme), "open", buf, ctypes.byref(size))
        if hr == 0 and buf.value.strip():
            return buf.value.strip()
    except Exception:
        pass
    # 2. Fallback: explicit Win11 24H2+ UserChoiceLatest\ProgId, then legacy UserChoice
    try:
        import winreg

        for sub in (
            rf"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\{scheme}\UserChoiceLatest\ProgId",
            rf"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\{scheme}\UserChoice",
        ):
            try:
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, sub) as k:
                    val, _ = winreg.QueryValueEx(k, "ProgId")
                    if val and str(val).strip():
                        return str(val).strip()
            except OSError:
                continue
    except Exception:
        pass
    return ""


def detect_system_browsers() -> list[dict[str, str]]:
    """List installed real desktop browsers (never returning BiliPC itself)."""
    candidates = [
        ("Microsoft Edge", [
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe"),
        ]),
        ("Google Chrome", [
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
        ]),
        ("Brave", [
            r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
            os.path.expandvars(r"%LOCALAPPDATA%\BraveSoftware\Brave-Browser\Application\brave.exe"),
        ]),
        ("Firefox", [
            r"C:\Program Files\Mozilla Firefox\firefox.exe",
            r"C:\Program Files (x86)\Mozilla Firefox\firefox.exe",
        ]),
    ]
    found: list[dict[str, str]] = []
    seen: set[str] = set()
    for name, paths in candidates:
        for p in paths:
            if p and os.path.isfile(p):
                norm = os.path.normcase(os.path.abspath(p))
                if norm not in seen:
                    seen.add(norm)
                    found.append({"name": name, "path": p})
                break

    # Also discover user/system StartMenuInternet browsers (e.g. Quark, 360, Vivaldi, Opera)
    if sys.platform == "win32":
        try:
            import shlex
            import winreg

            for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
                try:
                    with winreg.OpenKey(root, r"Software\Clients\StartMenuInternet") as base_k:
                        idx = 0
                        while idx < 32:
                            try:
                                sub = winreg.EnumKey(base_k, idx)
                                idx += 1
                            except OSError:
                                break
                            low_sub = sub.lower()
                            if "bilipc" in low_sub or "iexplore" in low_sub:
                                continue
                            try:
                                with winreg.OpenKey(base_k, sub + r"\shell\open\command") as cmd_k:
                                    cmd_str, _ = winreg.QueryValueEx(cmd_k, "")
                                parts = shlex.split(str(cmd_str), posix=False)
                                exe = parts[0].strip('"') if parts else ""
                                if not exe or not os.path.isfile(exe) or "bilipc" in os.path.basename(exe).lower():
                                    continue
                                norm = os.path.normcase(os.path.abspath(exe))
                                if norm in seen:
                                    continue
                                label = sub
                                try:
                                    with winreg.OpenKey(base_k, sub) as name_k:
                                        v, _ = winreg.QueryValueEx(name_k, "")
                                        if v and str(v).strip():
                                            label = str(v).strip()
                                except OSError:
                                    pass
                                seen.add(norm)
                                found.append({"name": label, "path": exe})
                            except OSError:
                                continue
                except OSError:
                    continue
        except Exception:
            pass
    return found


def _detect_current_default_browser_exe() -> str:
    """Inspect active Windows https handler and return the real browser exe path (ignoring BiliPC)."""
    if sys.platform == "win32":
        try:
            import shlex
            import winreg

            prog_id = _query_windows_url_progid("https")
            if prog_id and prog_id != "BiliPCURL":
                with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, f"{prog_id}\\shell\\open\\command") as k2:
                    cmd_str, _ = winreg.QueryValueEx(k2, "")
                parts = shlex.split(str(cmd_str), posix=False)
                if parts:
                    exe = parts[0].strip('"')
                    if os.path.isfile(exe) and "bilipc" not in os.path.basename(exe).lower():
                        return exe
        except Exception:
            pass
    browsers = detect_system_browsers()
    return browsers[0]["path"] if browsers else ""


def record_link_router_event(raw_url: str, unwrapped_url: str, action: str, ok: bool = True) -> None:
    """Persist last 15 routed URL events for diagnostics in Settings."""
    try:
        items: list[dict[str, Any]] = []
        if LINK_ROUTER_LOG_FILE.exists():
            raw = json.loads(LINK_ROUTER_LOG_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                items = raw
        items.append(
            {
                "ts": int(time.time()),
                "raw_url": str(raw_url or "")[:240],
                "unwrapped_url": str(unwrapped_url or "")[:240],
                "action": str(action or ""),
                "ok": bool(ok),
            }
        )
        items = items[-15:]
        LINK_ROUTER_LOG_FILE.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def read_link_router_log(limit: int = 5) -> list[dict[str, Any]]:
    try:
        if LINK_ROUTER_LOG_FILE.exists():
            raw = json.loads(LINK_ROUTER_LOG_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                return list(reversed(raw[-max(1, limit):]))
    except Exception:
        pass
    return []


def load_link_router_config() -> dict[str, Any]:
    cfg: dict[str, Any] = {
        "fallback_browser": "",
        "qq_miniapp_auto": True,
        "qq_miniapp_auto_close": True,
        "clipboard_auto": False,
    }
    try:
        if LINK_ROUTER_CONFIG_FILE.exists():
            raw = json.loads(LINK_ROUTER_CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                fb = str(raw.get("fallback_browser") or "").strip()
                if fb and os.path.isfile(fb) and "bilipc" not in os.path.basename(fb).lower():
                    cfg["fallback_browser"] = fb
                if "qq_miniapp_auto" in raw:
                    cfg["qq_miniapp_auto"] = bool(raw.get("qq_miniapp_auto"))
                if "qq_miniapp_auto_close" in raw:
                    cfg["qq_miniapp_auto_close"] = bool(raw.get("qq_miniapp_auto_close"))
                if "clipboard_auto" in raw:
                    cfg["clipboard_auto"] = bool(raw.get("clipboard_auto"))
    except Exception:
        pass
    if not cfg["fallback_browser"]:
        cfg["fallback_browser"] = _detect_current_default_browser_exe()
    return cfg


def save_link_router_config(patch: dict[str, Any]) -> dict[str, Any]:
    cur = load_link_router_config()
    if "fallback_browser" in patch:
        cur["fallback_browser"] = str(patch.get("fallback_browser") or "").strip()
    if "qq_miniapp_auto" in patch:
        cur["qq_miniapp_auto"] = bool(patch.get("qq_miniapp_auto"))
    if "qq_miniapp_auto_close" in patch:
        cur["qq_miniapp_auto_close"] = bool(patch.get("qq_miniapp_auto_close"))
    if "clipboard_auto" in patch:
        cur["clipboard_auto"] = bool(patch.get("clipboard_auto"))
    try:
        LINK_ROUTER_CONFIG_FILE.write_text(json.dumps(cur, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass
    return cur


def forward_url_to_browser(url: str) -> bool:
    """Immediately forward a non-Bilibili URL to the user's real browser with zero delay."""
    cfg = load_link_router_config()
    exe = cfg.get("fallback_browser") or ""
    if not exe or not os.path.isfile(exe):
        browsers = detect_system_browsers()
        exe = browsers[0]["path"] if browsers else ""
    if not exe:
        return False
    try:
        subprocess.Popen([exe, url], close_fds=True)
        return True
    except Exception:
        return False


def ensure_bilipc_protocol_registered() -> bool:
    """Register bilipc:// custom URL protocol in HKCU (no admin required)."""
    if sys.platform != "win32":
        return False
    try:
        import winreg

        cmd = _self_launch_command()
        ico = _self_icon_path()
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\bilipc") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, "URL:BiliPC Protocol")
            winreg.SetValueEx(k, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\bilipc\DefaultIcon") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, ico)
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\bilipc\shell\open\command") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, cmd)
        return True
    except Exception:
        return False


def register_windows_link_router() -> dict[str, Any]:
    """Register BiliPC as a user-level Windows URL handler (HKCU) for zero-flash QQ link interception."""
    if sys.platform != "win32":
        return {"code": -1, "message": "仅支持 Windows 系统"}
    try:
        import winreg

        # Snapshot real browser BEFORE user switches default app to BiliPC
        cfg = load_link_router_config()
        if cfg.get("fallback_browser"):
            save_link_router_config(cfg)

        ensure_bilipc_protocol_registered()
        cmd = _self_launch_command()
        ico = _self_icon_path()

        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\BiliPCURL") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, "BiliPC 链接路由")
            winreg.SetValueEx(k, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\BiliPCURL\DefaultIcon") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, ico)
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\BiliPCURL\shell\open\command") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, cmd)

        base_client = r"Software\Clients\StartMenuInternet\BiliPC"
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base_client) as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, "BiliPC 链接路由")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base_client + r"\DefaultIcon") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, ico)
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base_client + r"\shell\open\command") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, cmd)
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base_client + r"\Capabilities") as k:
            winreg.SetValueEx(k, "ApplicationName", 0, winreg.REG_SZ, "BiliPC 链接路由")
            winreg.SetValueEx(
                k,
                "ApplicationDescription",
                0,
                winreg.REG_SZ,
                "自动将 QQ / 微信中的 B 站分享链接直达 BiliPC，其他网页零延迟交回默认浏览器",
            )
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base_client + r"\Capabilities\URLAssociations") as k:
            winreg.SetValueEx(k, "http", 0, winreg.REG_SZ, "BiliPCURL")
            winreg.SetValueEx(k, "https", 0, winreg.REG_SZ, "BiliPCURL")
            winreg.SetValueEx(k, "bilipc", 0, winreg.REG_SZ, "BiliPCURL")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\RegisteredApplications") as k:
            winreg.SetValueEx(k, "BiliPC", 0, winreg.REG_SZ, base_client + r"\Capabilities")

        return {"code": 0, "message": "已注册 BiliPC 链接路由", "data": get_deeplink_status()}
    except Exception as e:
        return {"code": -1, "message": f"注册链接路由失败: {e}"}


def unregister_windows_link_router() -> dict[str, Any]:
    if sys.platform != "win32":
        return {"code": -1, "message": "仅支持 Windows 系统"}
    try:
        import winreg

        def _del_tree(root: Any, sub: str) -> None:
            try:
                with winreg.OpenKey(root, sub, 0, winreg.KEY_ALL_ACCESS) as k:
                    while True:
                        try:
                            child = winreg.EnumKey(k, 0)
                            _del_tree(root, f"{sub}\\{child}")
                        except OSError:
                            break
                winreg.DeleteKey(root, sub)
            except OSError:
                pass

        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\RegisteredApplications", 0, winreg.KEY_SET_VALUE) as k:
                winreg.DeleteValue(k, "BiliPC")
        except OSError:
            pass
        _del_tree(winreg.HKEY_CURRENT_USER, r"Software\Clients\StartMenuInternet\BiliPC")
        _del_tree(winreg.HKEY_CURRENT_USER, r"Software\Classes\BiliPCURL")
        return {"code": 0, "message": "已移除系统链接路由注册", "data": get_deeplink_status()}
    except Exception as e:
        return {"code": -1, "message": f"移除失败: {e}"}


def get_deeplink_status() -> dict[str, Any]:
    proto_ok = False
    router_reg = False
    https_progid = ""
    http_progid = ""
    is_default_https = False
    is_default_http = False
    if sys.platform == "win32":
        try:
            import winreg

            try:
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\bilipc\shell\open\command"):
                    proto_ok = True
            except OSError:
                proto_ok = False
            try:
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\RegisteredApplications") as k:
                    val, _ = winreg.QueryValueEx(k, "BiliPC")
                    router_reg = bool(val)
            except OSError:
                router_reg = False
            https_progid = _query_windows_url_progid("https")
            http_progid = _query_windows_url_progid("http")
            is_default_https = https_progid == "BiliPCURL"
            is_default_http = http_progid == "BiliPCURL"
        except Exception:
            pass

    cfg = load_link_router_config()
    return {
        "protocol_registered": proto_ok,
        "router_registered": router_reg,
        "is_default_https": is_default_https,
        "is_default_http": is_default_http,
        "https_progid": https_progid,
        "http_progid": http_progid,
        "selftest_ts": DEEP_LINK_SELFTEST_TS,
        "recent_routes": read_link_router_log(5),
        "fallback_browser": cfg.get("fallback_browser") or "",
        "qq_miniapp_auto": bool(cfg.get("qq_miniapp_auto", True)),
        "qq_miniapp_auto_close": bool(cfg.get("qq_miniapp_auto_close", True)),
        "clipboard_auto": bool(cfg.get("clipboard_auto", False)),
        "browsers": detect_system_browsers(),
    }


def export_browser_bridge_extension() -> dict[str, Any]:
    """Export a clean MV3 Edge/Chrome extension that redirects QQ/b23.tv/bilibili links into BiliPC via bilipc://."""
    ensure_bilipc_protocol_registered()
    desktop = Path.home() / "Desktop"
    base_dir = desktop if desktop.is_dir() else ROOT_DIR
    ext_dir = base_dir / "BiliPC-Browser-Bridge"
    try:
        ext_dir.mkdir(parents=True, exist_ok=True)
        manifest = {
            "manifest_version": 3,
            "name": "BiliPC 跳转助手",
            "version": "1.1.0",
            "description": "在 QQ / 微信 / 网页点开 B 站分享链接或 QQ 中转页时自动跳转到桌面端 BiliPC 并关闭中转标签页",
            "permissions": ["storage", "tabs"],
            "action": {"default_popup": "popup.html", "default_title": "BiliPC 跳转助手"},
            "background": {"service_worker": "background.js"},
            "content_scripts": [
                {
                    "matches": [
                        "*://b23.tv/*",
                        "*://acg.tv/*",
                        "*://bili2233.cn/*",
                        "*://c.pc.qq.com/*",
                        "*://m.q.qq.com/a/p/1109937557*",
                        "*://www.bilibili.com/video/*",
                        "*://www.bilibili.com/s/video/*",
                        "*://m.bilibili.com/video/*",
                        "*://www.bilibili.com/bangumi/play/*",
                        "*://m.bilibili.com/bangumi/play/*",
                        "*://live.bilibili.com/*",
                        "*://space.bilibili.com/*",
                    ],
                    "js": ["content.js"],
                    "run_at": "document_start",
                }
            ],
        }
        background_js = (
            'chrome.runtime.onMessage.addListener((msg, sender) => {\n'
            '  if (msg && msg.type === "close_relay_tab" && sender.tab && sender.tab.id) {\n'
            '    setTimeout(() => { chrome.tabs.remove(sender.tab.id).catch(() => {}); }, 650);\n'
            '  }\n'
            '});\n'
        )
        content_js = (
            '(() => {\n'
            '  const rawHref = location.href;\n'
            '  if (!rawHref || rawHref.includes("bilipc_stay=1") || rawHref.includes("__bilipc_selftest__")) return;\n'
            '  const isBili = (u) =>\n'
            '    /^https?:\\/\\/(b23\\.tv|acg\\.tv|bili2233\\.cn)\\//i.test(u) ||\n'
            '    /^https?:\\/\\/m\\.q\\.qq\\.com\\/a\\/p\\/1109937557/i.test(u) ||\n'
            '    /^https?:\\/\\/(www|m)\\.bilibili\\.com\\/(s\\/)?video\\/(BV[0-9A-Za-z]{10}|av\\d+)/i.test(u) ||\n'
            '    /^https?:\\/\\/(www|m)\\.bilibili\\.com\\/bangumi\\/play\\/(ep|ss)\\d+/i.test(u) ||\n'
            '    /^https?:\\/\\/live\\.bilibili\\.com\\/(h5\\/|blanc\\/)?\\d+/i.test(u) ||\n'
            '    /^https?:\\/\\/space\\.bilibili\\.com\\/\\d+/i.test(u);\n'
            '  let target = rawHref;\n'
            '  try {\n'
            '    const u = new URL(rawHref);\n'
            '    if (u.hostname.toLowerCase() === "c.pc.qq.com") {\n'
            '      const inner = u.searchParams.get("pfurl") || u.searchParams.get("url") || u.searchParams.get("jumpurl") || "";\n'
            '      let dec = inner;\n'
            '      try { if (dec && !/^https?:\\/\\//i.test(dec)) dec = decodeURIComponent(dec); } catch {}\n'
            '      if (!dec || !isBili(dec)) return;\n'
            '      target = dec;\n'
            '    }\n'
            '  } catch {}\n'
            '  if (!isBili(target)) return;\n'
            '  chrome.storage.local.get({ enabled: true, autoClose: true }, (cfg) => {\n'
            '    if (!cfg.enabled) return;\n'
            '    try { window.stop(); } catch {}\n'
            '    location.href = "bilipc://open?url=" + encodeURIComponent(target);\n'
            '    if (cfg.autoClose) {\n'
            '      chrome.runtime.sendMessage({ type: "close_relay_tab" }).catch(() => {});\n'
            '    }\n'
            '  });\n'
            '})();\n'
        )
        popup_html = (
            '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>'
            'body{width:230px;padding:14px;font-family:"Microsoft YaHei UI",sans-serif;background:#12151e;color:#f3f5fa;margin:0}'
            'h3{margin:0 0 10px;font-size:14px;color:#ff6b9d}label{display:flex;align-items:center;gap:8px;margin:8px 0;font-size:13px;cursor:pointer}'
            'p{font-size:11px;color:#9aa3b8;margin:10px 0 0;line-height:1.5}</style></head><body>'
            '<h3>BiliPC 跳转助手</h3>'
            '<label><input type="checkbox" id="en"> 自动跳转 B 站链接到 BiliPC</label>'
            '<label><input type="checkbox" id="ac"> 跳转后自动关闭中转标签页</label>'
            '<p>在 QQ 点开 B 站分享卡片即可直达 BiliPC；需要留在网页时取消勾选即可。</p>'
            '<script src="popup.js"></script></body></html>'
        )
        popup_js = (
            'const en = document.getElementById("en");\n'
            'const ac = document.getElementById("ac");\n'
            'chrome.storage.local.get({ enabled: true, autoClose: true }, (c) => {\n'
            '  en.checked = !!c.enabled;\n'
            '  ac.checked = !!c.autoClose;\n'
            '});\n'
            'en.onchange = () => chrome.storage.local.set({ enabled: en.checked });\n'
            'ac.onchange = () => chrome.storage.local.set({ autoClose: ac.checked });\n'
        )
        readme = (
            "BiliPC 浏览器跳转扩展安装说明（仅需 10 秒）\n"
            "==========================================\n"
            "1. 打开 Edge（或 Chrome），地址栏输入 edge://extensions（或 chrome://extensions）\n"
            "2. 打开右上角「开发人员模式」开关\n"
            "3. 点击「加载解压缩的扩展」，选择本文件夹（BiliPC-Browser-Bridge）\n"
            "4. 首次跳转时浏览器会弹出「是否允许打开 BiliPC」，勾选「始终允许」并点打开即可！\n"
            "\n之后在 QQ / 微信里点击任何 B 站分享卡片，都会自动直达 BiliPC 并关闭空白中转标签页。\n"
        )
        (ext_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        (ext_dir / "background.js").write_text(background_js, encoding="utf-8")
        (ext_dir / "content.js").write_text(content_js, encoding="utf-8")
        (ext_dir / "popup.html").write_text(popup_html, encoding="utf-8")
        (ext_dir / "popup.js").write_text(popup_js, encoding="utf-8")
        (ext_dir / "README.txt").write_text(readme, encoding="utf-8")
        if sys.platform == "win32":
            try:
                subprocess.Popen(["explorer.exe", str(ext_dir)])
            except Exception:
                pass
        return {
            "code": 0,
            "message": f"已导出扩展到 {ext_dir}",
            "data": {"path": str(ext_dir)},
        }
    except Exception as e:
        return {"code": -1, "message": f"导出浏览器扩展失败: {e}"}


def extract_target_url_from_argv(argv: list[str]) -> str:
    for arg in argv[1:]:
        s = str(arg or "").strip()
        if not s or s.startswith("-"):
            continue
        low = s.lower()
        if low.startswith(("bilipc://", "http://", "https://")) or re.search(r"\bBV[0-9A-Za-z]{10}\b", s):
            return s
    return ""


def dispatch_to_running_instance(url: str) -> bool:
    """Send a deep-link URL to an already-running BiliPC local instance and wake its window."""
    try:
        if not RUNTIME_STATE_FILE.exists():
            return False
        raw = json.loads(RUNTIME_STATE_FILE.read_text(encoding="utf-8"))
        port = int(raw.get("port") or 0)
        if port <= 0:
            return False
        # Grant foreground rights while this newly-spawned router process holds Windows activation lock
        if sys.platform == "win32" and not _is_selftest_url(url):
            try:
                import ctypes

                ctypes.windll.user32.AllowSetForegroundWindow(0xFFFFFFFF)
            except Exception:
                pass
        r = MEDIA_SESSION_DIRECT.post(
            f"http://127.0.0.1:{port}/api/deeplink/push",
            json={"url": url},
            headers={"Host": f"127.0.0.1:{port}", "Content-Type": "application/json"},
            timeout=1.5,
        )
        ok = r.status_code == 200 and (r.json().get("code") == 0)
        if ok and not _is_selftest_url(url):
            bring_bilipc_to_front()
        return ok
    except Exception:
        return False


def set_native_window_fullscreen(enabled: bool) -> dict[str, Any]:
    if sys.platform != "win32":
        return {"code": 0, "data": {"active": False, "supported": False}}
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    GWL_STYLE = -16
    GWL_EXSTYLE = -20
    WS_CAPTION = 0x00C00000
    WS_THICKFRAME = 0x00040000
    WS_MINIMIZEBOX = 0x00020000
    WS_MAXIMIZEBOX = 0x00010000
    WS_SYSMENU = 0x00080000
    WS_EX_DLGMODALFRAME = 0x00000001
    WS_EX_WINDOWEDGE = 0x00000100
    WS_EX_CLIENTEDGE = 0x00000200
    WS_EX_STATICEDGE = 0x00020000
    SWP_NOOWNERZORDER = 0x0200
    SWP_FRAMECHANGED = 0x0020
    SWP_SHOWWINDOW = 0x0040
    HWND_TOP = 0
    MONITOR_DEFAULTTONEAREST = 2
    SW_MAXIMIZE = 3
    SW_RESTORE = 9

    class MONITORINFO(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("rcMonitor", wintypes.RECT),
            ("rcWork", wintypes.RECT),
            ("dwFlags", wintypes.DWORD),
        ]

    with WIN_FS_LOCK:
        if enabled:
            if WIN_FS_STATE["active"]:
                return {"code": 0, "data": {"active": True, "supported": True}}
            hwnd = _find_bilipc_hwnd()
            if not hwnd:
                return {"code": -1, "message": "未找到主窗口"}
            was_max = bool(user32.IsZoomed(hwnd))
            if was_max:
                user32.ShowWindow(hwnd, SW_RESTORE)
            rect = wintypes.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            style = user32.GetWindowLongW(hwnd, GWL_STYLE)
            exstyle = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)

            hmon = user32.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
            mi = MONITORINFO()
            mi.cbSize = ctypes.sizeof(MONITORINFO)
            if not user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
                return {"code": -1, "message": "无法获取显示器信息"}

            WIN_FS_STATE.update(
                {
                    "active": True,
                    "hwnd": hwnd,
                    "style": style,
                    "exstyle": exstyle,
                    "was_maximized": was_max,
                    "rect": (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top),
                }
            )
            new_style = style & ~(WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU)
            new_exstyle = exstyle & ~(WS_EX_DLGMODALFRAME | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE)
            user32.SetWindowLongW(hwnd, GWL_STYLE, new_style)
            user32.SetWindowLongW(hwnd, GWL_EXSTYLE, new_exstyle)
            mr = mi.rcMonitor
            user32.SetWindowPos(
                hwnd,
                HWND_TOP,
                mr.left,
                mr.top,
                mr.right - mr.left,
                mr.bottom - mr.top,
                SWP_NOOWNERZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
            )
            return {"code": 0, "data": {"active": True, "supported": True}}
        else:
            if not WIN_FS_STATE["active"]:
                return {"code": 0, "data": {"active": False, "supported": True}}
            hwnd = WIN_FS_STATE["hwnd"] or _find_bilipc_hwnd()
            if hwnd and user32.IsWindow(hwnd):
                user32.SetWindowLongW(hwnd, GWL_STYLE, WIN_FS_STATE["style"])
                user32.SetWindowLongW(hwnd, GWL_EXSTYLE, WIN_FS_STATE["exstyle"])
                x, y, w, h = WIN_FS_STATE["rect"]
                user32.SetWindowPos(
                    hwnd,
                    HWND_TOP,
                    x,
                    y,
                    max(640, w),
                    max(480, h),
                    SWP_NOOWNERZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
                )
                if WIN_FS_STATE["was_maximized"]:
                    user32.ShowWindow(hwnd, SW_MAXIMIZE)
            WIN_FS_STATE["active"] = False
            return {"code": 0, "data": {"active": False, "supported": True}}


def set_native_window_phone_mode(enabled: bool, always_on_top: bool | None = None) -> dict[str, Any]:
    """Resize/dock the desktop window into a 9:16 smartphone-like mini window (and restore cleanly)."""
    if sys.platform != "win32":
        return {"code": 0, "data": {"active": False, "supported": False, "topmost": False}}
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    HWND_TOP = 0
    HWND_TOPMOST = -1
    HWND_NOTOPMOST = -2
    SWP_NOOWNERZORDER = 0x0200
    SWP_SHOWWINDOW = 0x0040
    SWP_NOMOVE = 0x0002
    SWP_NOSIZE = 0x0001
    MONITOR_DEFAULTTONEAREST = 2
    SW_MAXIMIZE = 3
    SW_RESTORE = 9

    class MONITORINFO(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("rcMonitor", wintypes.RECT),
            ("rcWork", wintypes.RECT),
            ("dwFlags", wintypes.DWORD),
        ]

    # Ensure fullscreen is exited first so we capture/restore the real normal window geometry
    if enabled and WIN_FS_STATE.get("active"):
        set_native_window_fullscreen(False)

    with WIN_FS_LOCK:
        if enabled:
            hwnd = _find_bilipc_hwnd()
            if not hwnd:
                return {"code": -1, "message": "未找到主窗口"}
            if not WIN_PHONE_STATE["active"]:
                was_max = bool(user32.IsZoomed(hwnd))
                if was_max:
                    user32.ShowWindow(hwnd, SW_RESTORE)
                rect = wintypes.RECT()
                user32.GetWindowRect(hwnd, ctypes.byref(rect))
                WIN_PHONE_STATE.update(
                    {
                        "active": True,
                        "hwnd": hwnd,
                        "was_maximized": was_max,
                        "rect": (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top),
                    }
                )
            topmost = WIN_PHONE_STATE["topmost"] if always_on_top is None else bool(always_on_top)
            WIN_PHONE_STATE["topmost"] = topmost

            hmon = user32.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
            mi = MONITORINFO()
            mi.cbSize = ctypes.sizeof(MONITORINFO)
            if not user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
                return {"code": -1, "message": "无法获取显示器信息"}

            try:
                dpi = int(user32.GetDpiForWindow(hwnd)) or 96
            except Exception:
                dpi = 96
            scale = max(1.0, dpi / 96.0)

            work = mi.rcWork
            work_w = work.right - work.left
            work_h = work.bottom - work.top
            margin_y = int(28 * scale)
            margin_x = int(24 * scale)

            # Smartphone 9:16.2 proportion (~446 x 800 logical px), clamped to work area
            target_h = min(work_h - margin_y * 2, int(810 * scale))
            target_h = max(int(580 * scale), target_h)
            target_w = int(round(target_h * 9.0 / 16.0))
            target_w = max(int(400 * scale), min(target_w, int(work_w * 0.42)))

            pos_x = work.right - target_w - margin_x
            pos_y = work.top + max(0, (work_h - target_h) // 2)

            z_order = HWND_TOPMOST if topmost else HWND_TOP
            user32.SetWindowPos(
                hwnd,
                z_order,
                pos_x,
                pos_y,
                target_w,
                target_h,
                SWP_NOOWNERZORDER | SWP_SHOWWINDOW,
            )
            return {
                "code": 0,
                "data": {"active": True, "supported": True, "topmost": topmost},
            }
        else:
            if not WIN_PHONE_STATE["active"]:
                return {"code": 0, "data": {"active": False, "supported": True, "topmost": False}}
            hwnd = WIN_PHONE_STATE["hwnd"] or _find_bilipc_hwnd()
            if hwnd and user32.IsWindow(hwnd):
                # Always remove topmost when returning to normal desktop mode
                user32.SetWindowPos(
                    hwnd,
                    HWND_NOTOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER,
                )
                x, y, w, h = WIN_PHONE_STATE["rect"]
                user32.SetWindowPos(
                    hwnd,
                    HWND_TOP,
                    x,
                    y,
                    max(900, w),
                    max(620, h),
                    SWP_NOOWNERZORDER | SWP_SHOWWINDOW,
                )
                if WIN_PHONE_STATE["was_maximized"]:
                    user32.ShowWindow(hwnd, SW_MAXIMIZE)
            WIN_PHONE_STATE["active"] = False
            return {"code": 0, "data": {"active": False, "supported": True, "topmost": False}}


def set_native_window_topmost(enabled: bool) -> dict[str, Any]:
    if sys.platform != "win32":
        return {"code": 0, "data": {"topmost": False, "supported": False}}
    import ctypes

    user32 = ctypes.windll.user32
    HWND_TOPMOST = -1
    HWND_NOTOPMOST = -2
    SWP_NOMOVE = 0x0002
    SWP_NOSIZE = 0x0001
    SWP_NOOWNERZORDER = 0x0200

    with WIN_FS_LOCK:
        hwnd = WIN_PHONE_STATE.get("hwnd") or _find_bilipc_hwnd()
        if not hwnd or not user32.IsWindow(hwnd):
            return {"code": -1, "message": "未找到主窗口"}
        topmost = bool(enabled)
        user32.SetWindowPos(
            hwnd,
            HWND_TOPMOST if topmost else HWND_NOTOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER,
        )
        WIN_PHONE_STATE["topmost"] = topmost
        return {"code": 0, "data": {"topmost": topmost, "supported": True}}


def _parse_version(tag: str) -> tuple[int, ...]:
    cleaned = (tag or "").strip().lstrip("vV")
    nums = [int(x) for x in re.findall(r"\d+", cleaned)]
    return tuple(nums) if nums else (0,)


def _is_allowed_update_url(url: str) -> bool:
    try:
        p = urllib.parse.urlparse(url)
        host = (p.hostname or "").lower()
        path = p.path or ""
        if p.scheme != "https" or p.username or p.password:
            return False
        # Only the official BiliPC repository may serve update binaries.
        repo_path = "/" + GITHUB_REPO + "/"
        if host == "github.com":
            return path.startswith(repo_path + "releases/")
        if host == "raw.githubusercontent.com":
            return path.startswith(repo_path)
        return False
    except Exception:
        return False


def check_github_update() -> dict[str, Any]:
    api_url = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"
    headers = {
        "User-Agent": f"BiliPC/{APP_VERSION}",
        "Accept": "application/vnd.github+json",
    }
    tag = ""
    release_name = ""
    notes = ""
    html_url = f"https://github.com/{GITHUB_REPO}/releases/latest"
    download_url = ""
    asset_size = 0
    asset_digest = ""
    published_at = ""

    api_err = ""
    try:
        req = urllib.request.Request(api_url, headers=headers)
        with open_external(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        tag = str(data.get("tag_name") or "").strip()
        release_name = str(data.get("name") or tag).strip()
        notes = str(data.get("body") or "").strip()
        html_url = str(data.get("html_url") or html_url).strip()
        published_at = str(data.get("published_at") or "").strip()
        for asset in data.get("assets") or []:
            aname = str(asset.get("name") or "").lower()
            if aname.endswith(".exe"):
                download_url = str(asset.get("browser_download_url") or "").strip()
                asset_size = int(asset.get("size") or 0)
                asset_digest = str(asset.get("digest") or "").strip()
                if aname == "bilipc.exe":
                    break
    except Exception as e:
        api_err = str(e)

    # Fallback 1: resolve redirect from /releases/latest if GitHub API is rate-limited
    if not tag:
        try:
            req = urllib.request.Request(
                f"https://github.com/{GITHUB_REPO}/releases/latest",
                headers={"User-Agent": f"BiliPC/{APP_VERSION}"},
            )
            with open_external(req, timeout=8) as resp:
                final_url = resp.geturl()
            m = re.search(r"/releases/tag/([^/?#]+)", final_url)
            if m:
                tag = urllib.parse.unquote(m.group(1)).strip()
                release_name = f"BiliPC {tag}"
                html_url = final_url
                download_url = (
                    f"https://github.com/{GITHUB_REPO}/releases/download/{tag}/BiliPC.exe"
                )
        except Exception:
            pass

    # Fallback 2: check repository tags if no formal Release exists yet
    if not tag:
        try:
            req = urllib.request.Request(
                f"https://api.github.com/repos/{GITHUB_REPO}/tags?per_page=10",
                headers=headers,
            )
            with open_external(req, timeout=8) as resp:
                tags_data = json.loads(resp.read().decode("utf-8", errors="replace"))
            if isinstance(tags_data, list) and tags_data:
                best = max(
                    tags_data,
                    key=lambda item: _parse_version(str(item.get("name") or "")),
                )
                tag = str(best.get("name") or "").strip()
                if tag:
                    release_name = f"BiliPC {tag}"
                    html_url = f"https://github.com/{GITHUB_REPO}/releases/tag/{tag}"
                    download_url = (
                        f"https://raw.githubusercontent.com/{GITHUB_REPO}/{tag}/release/BiliPC.exe"
                    )
        except Exception as e2:
            return {
                "code": -1,
                "message": f"检查更新失败: {api_err or e2}",
                "data": {"current_version": APP_VERSION, "has_update": False},
            }

    if not tag:
        info = {
            "code": 0,
            "data": {
                "current_version": APP_VERSION,
                "latest_version": APP_VERSION,
                "has_update": False,
                "html_url": html_url,
                "can_auto_install": bool(getattr(sys, "frozen", False)),
            },
        }
        with UPDATE_LOCK:
            LATEST_UPDATE_INFO.clear()
        return info

    if not download_url:
        download_url = (
            f"https://github.com/{GITHUB_REPO}/releases/download/{tag}/BiliPC.exe"
        )

    latest_ver = tag.lstrip("vV")
    has_update = _parse_version(latest_ver) > _parse_version(APP_VERSION)
    result = {
        "code": 0,
        "data": {
            "current_version": APP_VERSION,
            "latest_version": latest_ver,
            "tag": tag,
            "has_update": has_update,
            "release_name": release_name or f"BiliPC {tag}",
            "notes": notes,
            "html_url": html_url,
            "download_url": download_url,
            "asset_size": asset_size,
            "asset_digest": asset_digest,
            "published_at": published_at,
            "can_auto_install": bool(getattr(sys, "frozen", False)),
        },
    }
    with UPDATE_LOCK:
        LATEST_UPDATE_INFO.clear()
        LATEST_UPDATE_INFO.update(result["data"])
    return result


def start_update_download(download_url: str, latest_version: str) -> dict[str, Any]:
    # Never trust a caller-supplied URL. Use the release resolved by our own
    # check_github_update() and pin the download to that official asset.
    with UPDATE_LOCK:
        cached = dict(LATEST_UPDATE_INFO)
    if not cached or not cached.get("has_update") or not cached.get("download_url"):
        checked = check_github_update()
        if checked.get("code") == 0:
            with UPDATE_LOCK:
                cached = dict(LATEST_UPDATE_INFO)
    if not cached or not cached.get("has_update") or not cached.get("download_url"):
        return {"code": -400, "message": "当前没有可用的更新，请先检查更新"}

    pinned_url = str(cached.get("download_url") or "").strip()
    pinned_version = str(cached.get("latest_version") or "").strip()
    if latest_version and str(latest_version).strip() != pinned_version:
        return {"code": -400, "message": "更新版本已变化，请重新检查更新"}
    if download_url and str(download_url).strip() != pinned_url:
        return {"code": -400, "message": "非法的更新下载地址"}
    if not _is_allowed_update_url(pinned_url):
        return {"code": -400, "message": "非法的更新下载地址"}

    expected_size = int(cached.get("asset_size") or 0)
    expected_digest = str(cached.get("asset_digest") or "").strip().lower()
    download_url = pinned_url

    with UPDATE_LOCK:
        if UPDATE_STATE["status"] == "downloading":
            return {"code": 0, "data": {k: v for k, v in UPDATE_STATE.items() if k != "file_path"}}
        UPDATE_STATE.update(
            {
                "status": "downloading",
                "downloaded": 0,
                "total": 0,
                "percent": 0,
                "latest_version": pinned_version or latest_version,
                "file_path": "",
                "error": "",
            }
        )

    def _worker() -> None:
        upd_dir = DATA_DIR / "update"
        upd_dir.mkdir(parents=True, exist_ok=True)
        part_path = upd_dir / "BiliPC_new.exe.part"
        final_path = upd_dir / "BiliPC_new.exe"
        try:
            hasher = hashlib.sha256()
            req = urllib.request.Request(
                download_url,
                headers={"User-Agent": f"BiliPC/{APP_VERSION}"},
            )
            with open_external(req, timeout=30) as resp:
                total = int(resp.headers.get("Content-Length") or 0)
                if expected_size and total and total != expected_size:
                    raise RuntimeError("更新包大小与 GitHub 发布信息不一致，已中止下载")
                with UPDATE_LOCK:
                    UPDATE_STATE["total"] = total
                downloaded = 0
                with open(part_path, "wb") as f:
                    while True:
                        chunk = resp.read(262144)
                        if not chunk:
                            break
                        f.write(chunk)
                        hasher.update(chunk)
                        downloaded += len(chunk)
                        pct = int(downloaded * 100 / total) if total > 0 else 0
                        with UPDATE_LOCK:
                            UPDATE_STATE["downloaded"] = downloaded
                            UPDATE_STATE["percent"] = min(99, pct)

            # Verify valid Windows PE executable (MZ header & > 1MB)
            size = part_path.stat().st_size
            if expected_size and size != expected_size:
                raise RuntimeError("更新包大小与 GitHub 发布信息不一致")
            if expected_digest:
                algo, _, want = expected_digest.partition(":")
                if algo == "sha256" and want and hasher.hexdigest().lower() != want.lower():
                    raise RuntimeError("更新包 SHA-256 校验失败，可能被篡改或下载不完整")
            with open(part_path, "rb") as f:
                magic = f.read(2)
            if magic != b"MZ" or size < 1024 * 1024:
                try:
                    part_path.unlink()
                except Exception:
                    pass
                raise RuntimeError("下载的更新包校验失败，请重试或前往 GitHub 手动下载")

            if final_path.exists():
                final_path.unlink()
            part_path.replace(final_path)
            with UPDATE_LOCK:
                UPDATE_STATE.update(
                    {
                        "status": "ready",
                        "downloaded": size,
                        "total": size,
                        "percent": 100,
                        "file_path": str(final_path),
                        "error": "",
                    }
                )
        except Exception as e:
            try:
                if part_path.exists():
                    part_path.unlink()
            except Exception:
                pass
            with UPDATE_LOCK:
                UPDATE_STATE.update({"status": "error", "error": str(e)})

    threading.Thread(target=_worker, daemon=True).start()
    with UPDATE_LOCK:
        return {"code": 0, "data": {k: v for k, v in UPDATE_STATE.items() if k != "file_path"}}


def apply_downloaded_update() -> dict[str, Any]:
    if not getattr(sys, "frozen", False):
        return {
            "code": -400,
            "message": "当前为源码运行模式，请使用桌面版 BiliPC.exe 执行自动覆盖更新",
        }
    with UPDATE_LOCK:
        status = UPDATE_STATE.get("status")
        new_exe = Path(UPDATE_STATE.get("file_path") or "")
    if status != "ready" or not new_exe.is_file():
        return {"code": -400, "message": "更新包尚未下载完成"}

    current_exe = Path(sys.executable).resolve()
    upd_dir = DATA_DIR / "update"
    upd_dir.mkdir(parents=True, exist_ok=True)
    ps1_path = upd_dir / "apply_update.ps1"
    pid = os.getpid()

    def _ps_quote(s: str) -> str:
        return "'" + s.replace("'", "''") + "'"

    ps1_content = (
        "$ErrorActionPreference = 'SilentlyContinue'\r\n"
        f"$src = {_ps_quote(str(new_exe))}\r\n"
        f"$dst = {_ps_quote(str(current_exe))}\r\n"
        f"$targetPid = {pid}\r\n"
        "for ($i = 0; $i -lt 40; $i++) {\r\n"
        "  if (-not (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)) { break }\r\n"
        "  Start-Sleep -Milliseconds 300\r\n"
        "}\r\n"
        "Start-Sleep -Milliseconds 400\r\n"
        "$replaced = $false\r\n"
        "for ($j = 0; $j -lt 25; $j++) {\r\n"
        "  try {\r\n"
        "    Move-Item -LiteralPath $src -Destination $dst -Force -ErrorAction Stop\r\n"
        "    $replaced = $true\r\n"
        "    break\r\n"
        "  } catch {\r\n"
        "    Start-Sleep -Milliseconds 400\r\n"
        "  }\r\n"
        "}\r\n"
        "if ($replaced) {\r\n"
        "  Start-Process -FilePath $dst\r\n"
        "}\r\n"
        "Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue\r\n"
    )
    ps1_path.write_text(ps1_content, encoding="utf-8-sig")

    with UPDATE_LOCK:
        UPDATE_STATE["status"] = "installing"

    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0
    # Use CREATE_NO_WINDOW alone (combining with DETACHED_PROCESS causes Windows 11 Terminal to pop up)
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    subprocess.Popen(
        [
            "powershell.exe",
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(ps1_path),
        ],
        startupinfo=si,
        creationflags=creationflags,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        close_fds=True,
    )

    def _delayed_exit() -> None:
        time.sleep(0.35)
        CLIENT_CLOSED_EVENT.set()
        time.sleep(1.2)
        os._exit(0)

    threading.Thread(target=_delayed_exit, daemon=True).start()
    return {"code": 0, "message": "正在静默安装更新并重启 BiliPC..."}


def mark_bad_host(url: str, ttl: float = 600.0) -> None:
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if host:
        with BAD_CDN_LOCK:
            BAD_CDN_HOSTS[host] = time.time() + ttl


def sort_by_health(urls: list[str]) -> list[str]:
    now = time.time()
    good: list[str] = []
    bad: list[str] = []
    with BAD_CDN_LOCK:
        for u in urls:
            host = (urllib.parse.urlparse(u).hostname or "").lower()
            if BAD_CDN_HOSTS.get(host, 0) > now:
                bad.append(u)
            else:
                good.append(u)
    return good + bad


def prefetch_media_prefix(url_or_urls: str | list[str], max_bytes: int = 3145728, *, buffered: bool = False) -> bool:
    raw_urls = url_or_urls if isinstance(url_or_urls, list) else [url_or_urls]
    urls = [u for u in raw_urls if u and is_allowed_media_url(u)]
    if not urls:
        return False
    key = urls[0]
    with SEG_CACHE_LOCK:
        for u in urls:
            if u in SEG_PREFIX_CACHE:
                SEG_PREFIX_CACHE.move_to_end(u)
                return True
        if key in PREFETCH_INFLIGHT:
            return False
        PREFETCH_INFLIGHT.add(key)

    acquired = PREFETCH_SEM.acquire(timeout=0.1)
    if not acquired:
        with SEG_CACHE_LOCK:
            PREFETCH_INFLIGHT.discard(key)
        return False

    try:
        # Yield briefly while an active foreground video stream is pulling uncached data
        for _ in range(0 if buffered else 15):
            with ACTIVE_VIDEO_LOCK:
                busy = ACTIVE_VIDEO_STREAMS > 0
            if not busy:
                break
            time.sleep(0.1)

        ordered = sort_by_health(urls)
        for cand in ordered[:2]:
            resp = None
            try:
                resp = media_http_get(
                    cand,
                    headers={
                        "User-Agent": WEB_UA,
                        "Referer": "https://www.bilibili.com/",
                        "Origin": "https://www.bilibili.com",
                        "Accept-Encoding": "identity",
                        "Range": f"bytes=0-{max_bytes - 1}",
                    },
                    timeout=(2.0, 4.0),
                    stream=True,
                )
                if resp.status_code >= 400:
                    mark_bad_host(cand, ttl=300.0)
                    continue
                ctype = resp.headers.get("Content-Type") or "application/octet-stream"
                cr = resp.headers.get("Content-Range") or ""
                total = 0
                if "/" in cr:
                    try:
                        total = int(cr.split("/", 1)[1])
                    except Exception:
                        pass
                # Stream in 64KB chunks and abort immediately if an active foreground video needs bandwidth!
                buf = bytearray()
                aborted = False
                for chunk in resp.iter_content(chunk_size=65536):
                    if not chunk:
                        continue
                    buf.extend(chunk)
                    if len(buf) >= max_bytes:
                        break
                    with ACTIVE_VIDEO_LOCK:
                        # Always yield when non-buffered; even buffered prefetches yield when 2+ foreground streams (A+V) are pulling.
                        if (not buffered and ACTIVE_VIDEO_STREAMS > 0) or (buffered and ACTIVE_VIDEO_STREAMS >= 2):
                            aborted = True
                            break
                if aborted:
                    return False
                data = bytes(buf)
                if not data:
                    mark_bad_host(cand, ttl=300.0)
                    continue
                if total <= 0:
                    # An ignored Range request can return a full-length 200.
                    # Never advertise the cached prefix length as the file size.
                    if resp.status_code != 200:
                        continue
                    total = int(resp.headers.get("Content-Length", 0))
                if total < len(data):
                    continue
                with SEG_CACHE_LOCK:
                    SEG_PREFIX_CACHE[urls[0]] = (total, ctype, data)
                    if cand != urls[0]:
                        SEG_PREFIX_CACHE[cand] = (total, ctype, data)
                    while len(SEG_PREFIX_CACHE) > SEG_CACHE_MAX:
                        SEG_PREFIX_CACHE.popitem(last=False)
                return True
            except Exception:
                mark_bad_host(cand, ttl=300.0)
                continue
            finally:
                if resp is not None:
                    try:
                        resp.close()
                    except Exception:
                        pass
        return False
    finally:
        PREFETCH_SEM.release()
        with SEG_CACHE_LOCK:
            PREFETCH_INFLIGHT.discard(key)


def is_allowed_media_url(url: str) -> bool:
    """Only proxy known Bilibili CDN hosts; reject loopback/private/IP-literal targets."""
    try:
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return False
        if parsed.username or parsed.password:
            return False
        host = (parsed.hostname or "").lower().rstrip(".")
        if not host or host in ("localhost", "localhost.localdomain", "0.0.0.0") or host.endswith(".localhost"):
            return False
        try:
            ipaddress.ip_address(host.strip("[]"))
            return False
        except ValueError:
            pass
        if not any(host == suffix or host.endswith("." + suffix) for suffix in ALLOWED_PROXY_SUFFIXES):
            return False
        return True
    except Exception:
        return False


DOWNLOAD_MANAGER = DownloadManager(
    root_dir=ROOT_DIR,
    client=client,
    media_http_get=lambda url, **kw: media_http_get(url, **kw),
    sort_by_health=lambda urls: sort_by_health(urls),
    mark_bad_host=lambda url, **kw: mark_bad_host(url, **kw),
    web_ua=WEB_UA,
)
BLOCKLIST = BlocklistManager(ROOT_DIR)
TRANSLATOR = CommentTranslator(use_system_proxy=USE_SYSTEM_PROXY)


def _filter_blocked_response(res: dict[str, Any], list_key: str = "items") -> dict[str, Any]:
    if isinstance(res, dict) and res.get("code") == 0 and isinstance(res.get("data"), dict):
        raw = res["data"].get(list_key)
        if isinstance(raw, list):
            res["data"][list_key] = BLOCKLIST.filter_items(raw)
    return res


class BiliRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True

    def log_message(self, format: str, *args: Any) -> None:
        # Keep console quiet unless DEBUG=1
        if os.environ.get("BILI_PC_DEBUG") == "1":
            super().log_message(format, *args)

    # ---- Local-only request hardening ---------------------------------
    def _is_trusted_origin(self, value: str) -> bool:
        try:
            p = urllib.parse.urlparse(value)
            host = (p.hostname or "").lower()
            return p.scheme in ("http", "https") and host in ("127.0.0.1", "localhost", "::1")
        except Exception:
            return False

    def _is_loopback_host(self) -> bool:
        host = (self.headers.get("Host") or "").strip().lower()
        if not host:
            return True
        if host.startswith("["):
            name = host[1:].split("]", 1)[0]
        else:
            name = host.split(":", 1)[0]
        return name in ("127.0.0.1", "localhost", "::1")

    def _reject_untrusted_request(self) -> bool:
        """Reject DNS-rebinding (non-loopback Host) and cross-site browser requests."""
        if not self._is_loopback_host():
            self._send_json({"code": -403, "message": "仅允许本机访问"}, status=403)
            return True
        origin = (self.headers.get("Origin") or "").strip()
        referer = (self.headers.get("Referer") or "").strip()
        if origin and not self._is_trusted_origin(origin):
            self._send_json({"code": -403, "message": "拒绝跨站请求"}, status=403)
            return True
        if not origin and referer and not self._is_trusted_origin(referer):
            self._send_json({"code": -403, "message": "拒绝跨站请求"}, status=403)
            return True
        if (self.headers.get("Sec-Fetch-Site") or "").strip().lower() == "cross-site":
            self._send_json({"code": -403, "message": "拒绝跨站请求"}, status=403)
            return True
        return False

    def _cors_headers(self) -> dict[str, str]:
        origin = (self.headers.get("Origin") or "").strip()
        if origin and self._is_trusted_origin(origin):
            return {"Access-Control-Allow-Origin": origin, "Vary": "Origin"}
        return {}

    def _send_json(self, payload: Any, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _read_json_body(self) -> dict[str, Any]:
        raw_len = self.headers.get("Content-Length")
        try:
            length = int(raw_len or 0)
        except (TypeError, ValueError):
            return {}
        if length <= 0:
            return {}
        if length > MAX_JSON_BODY_BYTES:
            self.close_connection = True
            return {}
        try:
            raw = self.rfile.read(length)
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            return {}
        return data if isinstance(data, dict) else {}

    def _serve_static(self, rel_path: str) -> None:
        if rel_path in ("", "/"):
            rel_path = "index.html"
        else:
            rel_path = rel_path.lstrip("/")
        static_root = STATIC_DIR.resolve()
        try:
            target = (static_root / rel_path).resolve()
        except (OSError, ValueError):
            self.send_error(HTTPStatus.NOT_FOUND, "Not Found")
            return
        if static_root not in target.parents or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "Not Found")
            return
        mime, _ = mimetypes.guess_type(str(target))
        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8" if (mime or "").startswith("text/") or mime in ("application/javascript", "image/svg+xml") else (mime or "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _proxy_media(self, url: str | list[str], is_video: bool = False) -> None:
        urls = [u for u in (url if isinstance(url, list) else [url]) if u and is_allowed_media_url(u)]
        if not urls:
            self.send_error(HTTPStatus.BAD_REQUEST, "Invalid media URL")
            return
        primary_url = urls[0]

        if is_video:
            range_hdr_in = self.headers.get("Range") or ""
            m = re.match(r"bytes=(\d+)-(\d*)", range_hdr_in)
            if m:
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else None
                entry = None
                with SEG_CACHE_LOCK:
                    for cand in urls:
                        if cand in SEG_PREFIX_CACHE:
                            entry = SEG_PREFIX_CACHE[cand]
                            SEG_PREFIX_CACHE.move_to_end(cand)
                            break
                if entry:
                    total, ctype, buf = entry
                    if total > 0 and start >= total:
                        self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                        self.send_header("Content-Range", f"bytes */{total}")
                        self.send_header("Content-Length", "0")
                        self.send_header("Cache-Control", "no-store")
                        self.end_headers()
                        return
                    if end is None:
                        # Open-ended Range (bytes=0-) — serve buffered prefix immediately!
                        req_end = min(total - 1, len(buf) - 1)
                    else:
                        req_end = min(end, total - 1)
                    if 0 <= start <= req_end < len(buf):
                        slice_data = buf[start : req_end + 1]
                        self.send_response(HTTPStatus.PARTIAL_CONTENT)
                        self.send_header("Content-Type", ctype)
                        self.send_header("Content-Length", str(len(slice_data)))
                        self.send_header("Content-Range", f"bytes {start}-{req_end}/{total}")
                        self.send_header("Accept-Ranges", "bytes")
                        self.send_header("Cache-Control", "no-store")
                        self.end_headers()
                        try:
                            self.wfile.write(slice_data)
                        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                            self.close_connection = True
                        return

        if not is_video:
            with IMG_CACHE_LOCK:
                cached = IMG_CACHE.get(primary_url)
                if cached:
                    IMG_CACHE.move_to_end(primary_url)
            if cached:
                ctype, data = cached
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                for hk, hv in self._cors_headers().items():
                    self.send_header(hk, hv)
                self.send_header("Cache-Control", "public, max-age=86400")
                self.end_headers()
                try:
                    self.wfile.write(data)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    pass
                return

        headers = {
            "User-Agent": WEB_UA,
            "Referer": "https://www.bilibili.com/",
            "Origin": "https://www.bilibili.com",
            "Accept": "*/*",
            "Accept-Encoding": "identity" if is_video else "gzip, deflate",
        }
        range_hdr = self.headers.get("Range")
        if range_hdr:
            headers["Range"] = range_hdr

        resp: requests.Response | None = None
        chosen_url = ""
        first_chunk = b""
        last_err: Exception | None = None
        upstream_4xx: tuple[int, str] | None = None
        ordered_urls = sort_by_health(urls) if is_video else urls

        global ACTIVE_VIDEO_STREAMS
        if is_video:
            with ACTIVE_VIDEO_LOCK:
                ACTIVE_VIDEO_STREAMS += 1

        try:
            attempts = _try_mirrors(ordered_urls, headers, is_video)
            try:
                for cand_url, cand_resp, chunk0, elapsed, err in attempts:
                    if err is not None:
                        last_err = err
                        if is_video:
                            mark_bad_host(cand_url)
                        continue
                    if cand_resp.status_code >= 400:
                        code = cand_resp.status_code
                        content_range = cand_resp.headers.get("Content-Range") or ""
                        cand_resp.close()
                        if is_video and code == 416:
                            # Client asked for a range past EOF: pass 416 through, do not blame the CDN.
                            self.send_response(416)
                            if content_range:
                                self.send_header("Content-Range", content_range)
                            self.send_header("Content-Length", "0")
                            self.send_header("Cache-Control", "no-store")
                            self.end_headers()
                            return
                        if is_video and code >= 500:
                            mark_bad_host(cand_url)
                        if is_video and code in (403, 404, 410):
                            # Expired media links may return 410. Signal the same refresh path as 403.
                            if code != 404 or upstream_4xx is None:
                                upstream_4xx = (403 if code == 410 else code, content_range)
                        last_err = RuntimeError(f"HTTP {code}")
                        continue
                    if is_video and elapsed > 1.15 and len(ordered_urls) > 1:
                        mark_bad_host(cand_url, ttl=180.0)
                    resp = cand_resp
                    chosen_url = cand_url
                    first_chunk = chunk0
                    break
            finally:
                attempts.close()

            if resp is None:
                if is_video and upstream_4xx:
                    code, content_range = upstream_4xx
                    self.send_response(code)
                    if content_range:
                        self.send_header("Content-Range", content_range)
                    self.send_header("Content-Length", "0")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    return
                self.send_error(HTTPStatus.BAD_GATEWAY, str(last_err))
                return

            try:
                if not is_video:
                    data = resp.content
                    ctype = resp.headers.get("Content-Type") or "image/jpeg"
                    if len(data) <= 2 * 1024 * 1024:
                        with IMG_CACHE_LOCK:
                            IMG_CACHE[primary_url] = (ctype, data)
                            if len(IMG_CACHE) > IMG_CACHE_MAX:
                                IMG_CACHE.popitem(last=False)
                    self.send_response(HTTPStatus.OK)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(data)))
                    for hk, hv in self._cors_headers().items():
                        self.send_header(hk, hv)
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.end_headers()
                    self.wfile.write(data)
                    return

                self.send_response(resp.status_code)
                for h in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"):
                    val = resp.headers.get(h)
                    if val:
                        self.send_header(h, val)
                if not resp.headers.get("Accept-Ranges"):
                    self.send_header("Accept-Ranges", "bytes")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()

                stream_t0 = time.perf_counter()
                stream_bytes = 0
                marked_slow = False
                if first_chunk:
                    self.wfile.write(first_chunk)
                    stream_bytes += len(first_chunk)

                read_chunk = getattr(resp.raw, "read1", resp.raw.read)
                while True:
                    chunk_t0 = time.perf_counter()
                    chunk = read_chunk(65536)
                    chunk_dt = time.perf_counter() - chunk_t0
                    if not chunk:
                        break
                    stream_bytes += len(chunk)
                    self.wfile.write(chunk)
                    # Mid-stream throttle/stall circuit breaker: demote nodes that stall or throttle below ~250 KB/s
                    # so subsequent DASH segments switch immediately to a fast mirror instead of rebuffering mid-video.
                    if not marked_slow and chosen_url and len(ordered_urls) > 1:
                        total_dt = time.perf_counter() - stream_t0
                        if chunk_dt > 2.5 or (stream_bytes >= 262144 and total_dt >= 2.2 and (stream_bytes / total_dt) < 256000):
                            mark_bad_host(chosen_url, ttl=180.0)
                            marked_slow = True
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                # Never reuse an HTTP/1.1 Keep-Alive connection after a partial/aborted stream!
                self.close_connection = True
                try:
                    resp.raw.close()
                except Exception:
                    pass
            finally:
                try:
                    resp.close()
                except Exception:
                    pass
        finally:
            if is_video:
                with ACTIVE_VIDEO_LOCK:
                    ACTIVE_VIDEO_STREAMS = max(0, ACTIVE_VIDEO_STREAMS - 1)

    def _proxy_hls(self, url: str) -> None:
        if not url or not is_allowed_media_url(url):
            self.send_error(HTTPStatus.BAD_REQUEST, "Invalid HLS URL")
            return
        headers = {
            "User-Agent": WEB_UA,
            "Referer": "https://live.bilibili.com/",
            "Origin": "https://live.bilibili.com",
        }
        try:
            r_hls = media_http_get(url, headers=headers, timeout=(4.0, 12.0))
            r_hls.raise_for_status()
            text = r_hls.text
        except Exception as e:
            self.send_error(HTTPStatus.BAD_GATEWAY, str(e))
            return

        out_lines = []
        for line in text.splitlines():
            stripped = line.strip()
            if not stripped:
                out_lines.append(line)
                continue
            if stripped.startswith("#"):
                # Rewrite URI="..." inside EXT-X-MAP / EXT-X-KEY
                def repl_uri(m: re.Match[str]) -> str:
                    raw_u = m.group(1)
                    abs_u = urllib.parse.urljoin(url, raw_u)
                    route = "/proxy/hls" if ".m3u8" in abs_u else "/proxy/video"
                    return f'URI="{route}?url={urllib.parse.quote(abs_u, safe="")}"'

                out_lines.append(re.sub(r'URI="([^"]+)"', repl_uri, line))
            else:
                abs_u = urllib.parse.urljoin(url, stripped)
                route = "/proxy/hls" if ".m3u8" in abs_u else "/proxy/video"
                out_lines.append(f'{route}?url={urllib.parse.quote(abs_u, safe="")}')

        body = ("\n".join(out_lines) + "\n").encode("utf-8")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_HEAD(self) -> None:
        self.send_response(HTTPStatus.METHOD_NOT_ALLOWED)
        self.send_header("Allow", "GET, POST")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        global LAST_ACTIVITY_TS, CLIENT_CONNECTED
        if self._reject_untrusted_request():
            return
        LAST_ACTIVITY_TS = time.time()
        CLIENT_CONNECTED = True
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/api/network/config":
            self._send_json({"code": 0, "data": {"active": USE_SYSTEM_PROXY, "use_system_proxy": read_proxy_choice()}})
            return

        if path == "/api/story/timings":
            with STORY_TIMINGS_LOCK:
                samples = list(STORY_TIMINGS)
            self._send_json({"code": 0, "data": samples})
            return

        if path == "/api/download/list":
            self._send_json(DOWNLOAD_MANAGER.list_tasks())
            return

        if path == "/api/download/options":
            aid = (qs.get("aid") or [""])[0]
            cid = (qs.get("cid") or [""])[0]
            ep_id = (qs.get("ep_id") or [""])[0]
            self._send_json(DOWNLOAD_MANAGER.get_options(aid=aid, cid=cid, ep_id=ep_id))
            return

        if path == "/api/blocklist":
            self._send_json(BLOCKLIST.get_all())
            return

        if path == "/api/video/tags":
            aid = (qs.get("aid") or [""])[0]
            tags = client.get_video_tags(aid) if aid else []
            self._send_json({"code": 0, "data": {"aid": str(aid), "tags": tags}})
            return

        if path == "/api/ping":
            self._send_json({"code": 0})
            return

        def q(name: str, default: str = "") -> str:
            return (qs.get(name) or [default])[0]

        def qint(name: str, default: int = 0) -> int:
            raw = q(name, "")
            if raw in ("", None):
                return default
            try:
                return int(raw)
            except (TypeError, ValueError):
                return default

        if path == "/api/status":
            if client.is_logged_in and not client.user_info:
                client.refresh_user_info()
            self._send_json(
                {
                    "code": 0,
                    "data": {
                        "logged_in": client.is_logged_in,
                        "mid": client.mid,
                        "user": client.user_info,
                        "version": APP_VERSION,
                        "repo": GITHUB_REPO,
                        "img_origin": IMG_ORIGIN,
                    },
                }
            )
            return

        if path == "/api/update/check":
            self._send_json(check_github_update())
            return

        if path == "/api/gpu/info":
            self._send_json({"code": 0, "data": detect_gpu_info()})
            return

        if path == "/api/update/progress":
            with UPDATE_LOCK:
                self._send_json(
                    {"code": 0, "data": {k: v for k, v in UPDATE_STATE.items() if k != "file_path"}}
                )
            return


        if path == "/api/feed":
            idx = qint("idx", 0)
            pull = q("pull", "true").lower() != "false"
            flush = qint("flush", 0)
            login_event = qint("login_event", 2)
            res = client.get_app_feed(
                idx=idx, pull=pull, flush=flush, login_event=login_event
            )
            self._send_json(_filter_blocked_response(res, "items"))
            return

        if path == "/api/story":
            aid = q("aid", "0")
            display_id = qint("display_id", 1)
            pull = qint("pull", 1)
            res = client.get_story_feed(aid=aid, display_id=display_id, pull=pull)
            self._send_json(_filter_blocked_response(res, "items"))
            return

        if path == "/api/popular":
            pn = qint("pn", 1)
            res = client.get_popular(pn=pn)
            self._send_json(_filter_blocked_response(res, "items"))
            return

        if path == "/api/search/suggest":
            term = q("term", "").strip()
            self._send_json(client.get_search_suggest(term))
            return

        if path == "/api/search/hot":
            lim = qint("limit", 30)
            force = q("force", "0") in ("1", "true", "yes")
            self._send_json(client.get_search_hotwords(limit=lim, force=force))
            return

        if path == "/api/msg/unread":
            self._send_json(client.get_msg_unread())
            return

        if path == "/api/msg/feed":
            kind = q("kind", "reply").strip()
            self._send_json(client.get_msg_feed(kind))
            return

        if path == "/api/msg/sessions":
            self._send_json(client.get_dm_sessions())
            return

        if path == "/api/msg/session_msgs":
            talker_id = q("talker_id", "").strip()
            self._send_json(client.get_dm_messages(talker_id))
            return

        if path == "/api/comment/locate":
            aid = q("aid", "").strip()
            root_rpid = q("root", "").strip()
            target_rpid = q("target", "").strip()
            self._send_json(client.locate_comment(aid=aid, root_rpid=root_rpid, target_rpid=target_rpid))
            return

        if path == "/api/search":
            keyword = q("keyword", "").strip()
            page = qint("page", 1)
            stype = q("type", "all").strip().lower() or "all"
            if not keyword:
                self._send_json({"code": 0, "data": {"items": []}})
                return
            self._send_json(client.search_videos(keyword=keyword, page=page, search_type=stype))
            return

        if path == "/api/video":
            aid = q("aid", "")
            bvid = q("bvid", "")
            res = client.get_video_detail(aid=aid, bvid=bvid, brief=q("brief", "0") == "1")
            self._send_json(_filter_blocked_response(res, "related"))
            return

        if path == "/api/video/related":
            related = client.get_video_related(q("aid", ""))
            res = {"code": 0, "data": {"related": related}}
            self._send_json(_filter_blocked_response(res, "related"))
            return

        if path == "/api/stein/edgeinfo":
            aid = q("aid", "")
            gv = q("graph_version", "")
            edge_id = q("edge_id", "")
            self._send_json(client.get_stein_edgeinfo(aid=aid, graph_version=gv, edge_id=edge_id))
            return

        if path == "/api/playurl":
            aid = q("aid", "")
            cid = q("cid", "")
            ep_id = q("ep_id", "")
            qn = qint("qn", 80)
            force_mp4 = q("force_mp4", "0") == "1"
            prefer_codecs = q("codecs", "")
            exclude_codecs = q("exclude_codecs", "")
            aqn = qint("aqn", 0)
            audio_caps = q("audio_caps", "")
            self._send_json(
                client.get_play_url(
                    aid=aid,
                    cid=cid,
                    qn=qn,
                    force_mp4=force_mp4,
                    prefer_codecs=prefer_codecs,
                    exclude_codecs=exclude_codecs,
                    aqn=aqn,
                    audio_caps=audio_caps,
                    ep_id=ep_id,
                )
            )
            return

        if path == "/api/mpd":
            xml_str = client.get_mpd(q("key", ""))
            if not xml_str:
                self.send_error(HTTPStatus.NOT_FOUND, "MPD not found")
                return
            body = xml_str.encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/dash+xml; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass
            return

        if path == "/api/comments":
            aid = q("aid", "")
            pn = qint("pn", 1)
            sort = qint("sort", 2)
            self._send_json(client.get_comments(aid=aid, pn=pn, sort=sort))
            return

        if path == "/api/comments/replies":
            self._send_json(
                client.get_comment_replies(
                    aid=q("aid", ""),
                    root=q("root", ""),
                    pn=qint("pn", 1),
                )
            )
            return

        if path == "/api/comment/emotes":
            self._send_json(client.get_comment_emotes())
            return

        if path == "/api/watch_later":
            self._send_json(client.get_watch_later())
            return

        if path == "/api/history":
            self._send_json(client.get_history())
            return

        if path == "/api/danmaku":
            self._send_json(client.get_danmaku(cid=q("cid", "")))
            return

        if path == "/api/subtitles":
            self._send_json(client.get_subtitles(aid=q("aid", ""), cid=q("cid", "")))
            return

        if path == "/api/story/music":
            self._send_json(client.get_video_bgm(aid=q("aid", ""), cid=q("cid", "")))
            return

        if path == "/api/deeplink/status":
            self._send_json({"code": 0, "data": get_deeplink_status()})
            return

        if path == "/api/deeplink/next":
            raw_link = ""
            with DEEP_LINK_LOCK:
                if PENDING_DEEP_LINKS:
                    raw_link = PENDING_DEEP_LINKS.pop(0)
            if not raw_link:
                self._send_json({"code": 0, "data": None})
                return
            res = client.resolve_bilibili_link(raw_link)
            if res.get("code") == 0:
                self._send_json({"code": 0, "data": res.get("data")})
            else:
                self._send_json({"code": 0, "data": {"type": "error", "message": res.get("message") or "无法解析链接", "url": raw_link}})
            return

        if path == "/api/subtitle/content":
            self._send_json(client.get_subtitle_content(url=q("url", "")))
            return

        if path == "/api/ranking":
            res = client.get_ranking(rid=qint("rid", 0))
            self._send_json(_filter_blocked_response(res, "items"))
            return

        if path == "/api/anime/index":
            self._send_json(
                client.get_anime_index(
                    season_type=qint("season_type", 1),
                    order=qint("order", 3),
                    page=qint("page", 1),
                    is_finish=qint("is_finish", -1),
                    season_status=qint("season_status", -1),
                )
            )
            return

        if path == "/api/anime/timeline":
            self._send_json(client.get_anime_timeline(types=qint("types", 0)))
            return

        if path == "/api/anime/follows":
            self._send_json(
                client.get_anime_follows(
                    pn=qint("pn", 1),
                    follow_type=qint("type", 1),
                )
            )
            return

        if path == "/api/anime/season":
            self._send_json(
                client.get_anime_season(
                    season_id=q("season_id", ""),
                    ep_id=q("ep_id", ""),
                )
            )
            return

        if path == "/api/dynamic":
            self._send_json(client.get_dynamic_feed(offset=q("offset", "")))
            return

        if path == "/api/fav/folders":
            self._send_json(client.get_fav_folders(aid=q("aid", ""), up_mid=q("up_mid", "")))
            return

        if path == "/api/fav/list":
            self._send_json(
                client.get_fav_resources(
                    media_id=q("media_id", ""),
                    pn=qint("pn", 1),
                    folder_type=qint("folder_type", 0),
                )
            )
            return

        if path == "/api/video/status":
            self._send_json(
                client.get_video_user_status(aid=q("aid", ""), up_mid=q("up_mid", ""))
            )
            return

        if path == "/api/space":
            self._send_json(client.get_up_space(mid=q("mid", "")))
            return

        if path == "/api/space/videos":
            self._send_json(
                client.get_up_videos(
                    mid=q("mid", ""),
                    aid=q("aid", ""),
                    order=q("order", "pubdate"),
                    up_name=q("up_name", ""),
                )
            )
            return

        if path == "/api/space/dynamic":
            self._send_json(
                client.get_up_dynamics(mid=q("mid", ""), offset=q("offset", ""))
            )
            return

        if path == "/api/live/rooms":
            self._send_json(
                client.get_live_rooms(
                    page=qint("page", 1),
                    parent_area_id=qint("area", 0),
                )
            )
            return

        if path == "/api/live/play":
            self._send_json(
                client.get_live_play_info(
                    room_id=q("room_id", ""), qn=qint("qn", 10000)
                )
            )
            return

        if path == "/api/live/chat":
            self._send_json(client.get_live_chat(room_id=q("room_id", "")))
            return

        if path == "/api/live/schedule":
            self._send_json(
                client.get_live_schedule(
                    room_id=q("room_id", ""),
                    title=q("title", ""),
                    area_name=q("area_name", ""),
                    parent_area_name=q("parent_area_name", ""),
                    season_id=qint("season_id", 0),
                )
            )
            return

        if path == "/api/bg/image":
            files = sorted(ROOT_DIR.glob(CUSTOM_BG_GLOB))
            if not files:
                self.send_error(HTTPStatus.NOT_FOUND, "No custom background")
                return
            fp = files[0]
            mime, _ = mimetypes.guess_type(str(fp))
            data = fp.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime or "image/jpeg")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass
            return

        if path == "/api/auth/qr":
            self._send_json(client.qr_generate())
            return

        if path == "/api/auth/poll":
            auth_code = q("auth_code", "")
            self._send_json(client.qr_poll(auth_code))
            return

        if path == "/proxy/img":
            self._proxy_media(q("url", ""), is_video=False)
            return

        if path == "/proxy/video":
            self._proxy_media(q("url", ""), is_video=True)
            return

        if path.startswith("/proxy/dash/"):
            parts = path.split("/")
            # /proxy/dash/<key>/video.m4s, audio.m4s, or recog.m4s
            if len(parts) == 5:
                key = urllib.parse.unquote(parts[3])
                seg = parts[4]
                if seg.startswith("video"):
                    kind = "video"
                elif seg.startswith("recog"):
                    kind = "recog"
                else:
                    kind = "audio"
                real_urls = client.get_dash_track(key, kind)
                if real_urls:
                    self._proxy_media(real_urls, is_video=True)
                    return
            self.send_error(HTTPStatus.NOT_FOUND, "DASH track not found")
            return

        if path == "/proxy/hls":
            self._proxy_hls(q("url", ""))
            return

        self._serve_static(path)

    def do_POST(self) -> None:
        global LAST_ACTIVITY_TS, CLIENT_CONNECTED
        if self._reject_untrusted_request():
            return
        LAST_ACTIVITY_TS = time.time()
        CLIENT_CONNECTED = True
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path == "/api/bye":
            CLIENT_CLOSED_EVENT.set()
            self._send_json({"code": 0})
            return
        content_type = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        if content_type != "application/json":
            self._send_json({"code": -415, "message": "请求需使用 application/json"}, status=415)
            return
        body = self._read_json_body()

        def bint(name: str, default: int = 0) -> int:
            raw = body.get(name, default)
            if raw is None or raw == "":
                return default
            try:
                return int(raw)
            except (TypeError, ValueError):
                return default

        if path == "/api/network/config":
            choice = body.get("use_system_proxy")
            if not isinstance(choice, bool):
                self._send_json({"code": -400, "message": "代理选项无效"}, status=400)
                return
            try:
                with NETWORK_CONFIG_LOCK:
                    temp = NETWORK_CONFIG_FILE.with_suffix(".json.tmp")
                    temp.write_text(json.dumps({"use_system_proxy": choice}), encoding="utf-8")
                    temp.replace(NETWORK_CONFIG_FILE)
            except OSError:
                self._send_json({"code": -500, "message": "网络设置保存失败"}, status=500)
                return
            self._send_json({"code": 0, "data": {"active": USE_SYSTEM_PROXY, "use_system_proxy": choice}})
            return

        if path == "/api/story/timings":
            sample = {k: max(-1, min(60000, bint(k, -1))) for k in ("urlMs", "frameMs", "waitMs")}
            sample.update({k: body.get(k) is True for k in ("ready", "dash", "skipped", "fallback")})
            with STORY_TIMINGS_LOCK:
                STORY_TIMINGS.append(sample)
            self._send_json({"code": 0})
            return

        if path == "/api/download/start":
            self._send_json(DOWNLOAD_MANAGER.start_download(body))
            return

        if path == "/api/download/cancel":
            self._send_json(DOWNLOAD_MANAGER.cancel_task(str(body.get("id") or "")))
            return

        if path == "/api/download/delete":
            self._send_json(DOWNLOAD_MANAGER.delete_task(str(body.get("id") or ""), bool(body.get("delete_file"))))
            return

        if path == "/api/download/clear":
            self._send_json(DOWNLOAD_MANAGER.clear_finished())
            return

        if path == "/api/download/open":
            self._send_json(DOWNLOAD_MANAGER.open_target(str(body.get("id") or ""), str(body.get("action") or "folder")))
            return

        if path == "/api/download/set_dir":
            self._send_json(DOWNLOAD_MANAGER.set_download_dir(str(body.get("download_dir") or "")))
            return

        if path == "/api/download/choose_dir":
            self._send_json(DOWNLOAD_MANAGER.choose_download_dir_dialog())
            return

        if path == "/api/translate":
            target = str(body.get("target") or "zh-CN")
            if isinstance(body.get("texts"), list):
                self._send_json(TRANSLATOR.translate_batch(body["texts"], target=target))
            else:
                self._send_json(TRANSLATOR.translate(str(body.get("text") or ""), target=target))
            return

        if path == "/api/blocklist/add":
            kind = str(body.get("type") or "video").strip().lower()
            aid = str(body.get("aid") or body.get("id") or "").strip()
            mid = str(body.get("mid") or "").strip()
            res = BLOCKLIST.add(
                kind,
                aid=aid,
                mid=mid,
                name=str(body.get("name") or body.get("up_name") or ""),
                title=str(body.get("title") or ""),
                up_name=str(body.get("up_name") or ""),
                tag=str(body.get("tag") or ""),
            )
            # Also notify Bilibili's recommendation algorithm in background when an aid is provided
            if body.get("notify_bili", True) is not False and aid and kind in ("video", "up"):
                goto_val = str(body.get("goto") or "av")
                reason_val = bint("reason_id", 4 if kind == "up" else 1)
                mid_int = bint("mid", 0)
                rid_int = bint("rid", 0)
                threading.Thread(
                    target=lambda: client.dislike_item(
                        goto=goto_val,
                        item_id=aid,
                        reason_id=reason_val,
                        mid=mid_int,
                        rid=rid_int,
                    ),
                    daemon=True,
                ).start()
            self._send_json(res)
            return

        if path == "/api/blocklist/remove":
            self._send_json(BLOCKLIST.remove(str(body.get("type") or ""), str(body.get("id") or body.get("tag") or "")))
            return

        if path == "/api/blocklist/clear":
            self._send_json(BLOCKLIST.clear(str(body.get("type") or "all")))
            return

        if path == "/api/dislike":
            item_id = str(body.get("id", ""))
            reason_id = bint("reason_id", 0)
            mid_val = bint("mid", 0)
            if item_id:
                if reason_id == 4 and mid_val:
                    BLOCKLIST.add("up", mid=str(mid_val), name=str(body.get("up_name") or ""))
                else:
                    BLOCKLIST.add("video", aid=item_id, title=str(body.get("title") or ""), up_name=str(body.get("up_name") or ""))
            res = client.dislike_item(
                goto=body.get("goto", "av"),
                item_id=item_id,
                reason_id=reason_id,
                feedback_id=bint("feedback_id", 0),
                mid=mid_val,
                rid=bint("rid", 0),
            )
            self._send_json(res)
            return

        if path == "/api/like":
            res = client.like_video(
                aid=str(body.get("aid", "")),
                like=bint("like", 1),
            )
            self._send_json(res)
            return

        if path == "/api/watch_later/add":
            res = client.add_watch_later(aid=str(body.get("aid", "")))
            self._send_json(res)
            return

        if path == "/api/history/report":
            res = client.report_history(
                aid=str(body.get("aid", "")),
                cid=str(body.get("cid", "")),
                progress=bint("progress", 0),
            )
            self._send_json(res)
            return

        if path == "/api/prefetch":
            mpd_key = str(body.get("mpd_key", "")).strip()
            v_urls: list[str] = client.get_dash_track(mpd_key, "video") if mpd_key else []
            a_urls: list[str] = client.get_dash_track(mpd_key, "audio") if mpd_key else []
            v_url = str(body.get("video_url", "")).strip()
            a_url = str(body.get("audio_url", "")).strip()
            if not v_urls and v_url:
                v_urls = [v_url]
            if not a_urls and a_url:
                a_urls = [a_url]
            buffered = body.get("buffered") is True
            def _run_prefetch() -> None:
                if v_urls:
                    prefetch_media_prefix(v_urls, 524288 if buffered else 1572864, buffered=buffered)
                if a_urls:
                    prefetch_media_prefix(a_urls, 131072 if buffered else 262144, buffered=buffered)

            if v_urls or a_urls:
                threading.Thread(target=_run_prefetch, daemon=True).start()
            self._send_json({"code": 0})
            return

        if path == "/api/share/dynamic":
            res = client.share_to_dynamic(
                aid=str(body.get("aid", "")),
                content=str(body.get("content", "转发视频")).strip(),
            )
            self._send_json(res)
            return

        if path == "/api/coin":
            res = client.coin_video(
                aid=str(body.get("aid", "")),
                multiply=bint("multiply", 1),
            )
            self._send_json(res)
            return

        if path == "/api/triple":
            res = client.triple_video(aid=str(body.get("aid", "")))
            self._send_json(res)
            return

        if path == "/api/fav/deal":
            res = client.deal_fav(
                aid=str(body.get("aid", "")),
                add_media_ids=str(body.get("add_media_ids", "")),
                del_media_ids=str(body.get("del_media_ids", "")),
            )
            self._send_json(res)
            return

        if path == "/api/relation/modify":
            res = client.modify_relation(
                fid=str(body.get("fid", "")),
                act=bint("act", 1),
            )
            self._send_json(res)
            return

        if path == "/api/comment/add":
            res = client.add_comment(
                aid=str(body.get("aid", "")),
                message=str(body.get("message", "")).strip(),
                root=str(body.get("root", "")),
                parent=str(body.get("parent", "")),
                pictures=body.get("pictures") if isinstance(body.get("pictures"), list) else None,
            )
            self._send_json(res)
            return

        if path == "/api/comment/upload_image":
            import base64

            data_url = str(body.get("data_url", ""))
            filename = str(body.get("filename", "image.png") or "image.png")
            if not data_url.startswith("data:image/") or ";base64," not in data_url:
                self._send_json({"code": -400, "message": "无效的图片格式"})
                return
            header, b64 = data_url.split(";base64,", 1)
            mime = header.split(";", 1)[0].replace("data:", "").strip() or "image/png"
            try:
                raw = base64.b64decode(b64)
            except Exception:
                self._send_json({"code": -400, "message": "图片解码失败"})
                return
            self._send_json(client.upload_comment_image(raw, filename=filename, mime=mime))
            return

        if path == "/api/danmaku/send":
            res = client.send_danmaku(
                aid=str(body.get("aid", "")),
                cid=str(body.get("cid", "")),
                msg=str(body.get("msg", "")).strip(),
                progress_ms=bint("progress_ms", 0),
                color=bint("color", 16777215),
                mode=bint("mode", 1),
            )
            self._send_json(res)
            return

        if path == "/api/live/send":
            res = client.send_live_chat(
                room_id=str(body.get("room_id", "")),
                msg=str(body.get("msg", "")).strip(),
            )
            self._send_json(res)
            return

        if path == "/api/bg/upload":
            import base64

            data_url = str(body.get("data_url", ""))
            if not data_url.startswith("data:image/") or ";base64," not in data_url:
                self._send_json({"code": -400, "message": "无效的图片格式"})
                return
            header, b64 = data_url.split(";base64,", 1)
            ext = header.split("/", 1)[1].split(";")[0].lower()
            if ext == "jpeg":
                ext = "jpg"
            if ext not in ("jpg", "png", "webp", "gif", "bmp"):
                ext = "png"
            try:
                raw = base64.b64decode(b64)
            except Exception:
                self._send_json({"code": -400, "message": "图片解码失败"})
                return
            if len(raw) > 20 * 1024 * 1024:
                self._send_json({"code": -400, "message": "背景图片过大（上限 20MB）"})
                return
            for old in ROOT_DIR.glob(CUSTOM_BG_GLOB):
                try:
                    old.unlink()
                except Exception:
                    pass
            target = ROOT_DIR / f"custom_bg.{ext}"
            target.write_bytes(raw)
            self._send_json({"code": 0, "data": {"url": f"/api/bg/image?t={int(time.time())}"}})
            return

        if path == "/api/bg/clear":
            for old in ROOT_DIR.glob(CUSTOM_BG_GLOB):
                try:
                    old.unlink()
                except Exception:
                    pass
            self._send_json({"code": 0, "message": "已清除自定义背景"})
            return

        if path == "/api/auth/logout":
            client.logout()
            self._send_json({"code": 0, "message": "已退出登录"})
            return

        if path == "/api/update/start":
            download_url = str(body.get("download_url") or "").strip()
            latest_version = str(body.get("latest_version") or "").strip()
            self._send_json(start_update_download(download_url, latest_version))
            return

        if path == "/api/update/apply":
            self._send_json(apply_downloaded_update())
            return

        if path == "/api/msg/send":
            talker_id = str(body.get("talker_id") or "").strip()
            text = str(body.get("text") or "").strip()
            self._send_json(client.send_dm_message(talker_id, text))
            return

        if path == "/api/anime/follow":
            season_id = str(body.get("season_id") or "").strip()
            follow = bool(body.get("follow", True))
            self._send_json(client.follow_anime(season_id=season_id, follow=follow))
            return

        if path == "/api/music/recognize":
            sig_uri = str(body.get("uri") or "").strip()
            sample_ms = bint("samplems", 5000)
            aid = str(body.get("aid") or "").strip()
            cid = str(body.get("cid") or "").strip()
            manual = bool(body.get("manual"))
            self._send_json(
                client.recognize_music_shazam(
                    signature_uri=sig_uri,
                    sample_ms=sample_ms,
                    aid=aid,
                    cid=cid,
                    manual=manual,
                )
            )
            return

        if path in ("/api/image/save", "/api/image/copy"):
            raw_url = str(body.get("url") or "").strip()
            if "/proxy/img?" in raw_url:
                qs_img = urllib.parse.parse_qs(urllib.parse.urlparse(raw_url).query)
                raw_url = (qs_img.get("url") or [""])[0]
            if raw_url.startswith("//"):
                raw_url = "https:" + raw_url
            if not raw_url or not is_allowed_media_url(raw_url):
                self._send_json({"code": -400, "message": "无效的图片地址"})
                return
            # Strip Bilibili CDN thumbnail resize suffix (@240w_...webp) to preserve original animated GIF/full-res image
            orig_candidates = [raw_url]
            if "@" in raw_url:
                stripped_u = raw_url.split("@", 1)[0]
                if stripped_u and is_allowed_media_url(stripped_u):
                    orig_candidates = [stripped_u, raw_url]
            try:
                data = None
                ctype = ""
                used_url = orig_candidates[0]
                for cand_u in orig_candidates:
                    with IMG_CACHE_LOCK:
                        if cand_u in IMG_CACHE:
                            ctype, data = IMG_CACHE[cand_u]
                            used_url = cand_u
                            break
                    try:
                        resp_img = media_http_get(
                            cand_u,
                            headers={"User-Agent": WEB_UA, "Referer": "https://www.bilibili.com/"},
                            timeout=(5.0, 15.0),
                            stream=True,
                        )
                        try:
                            if resp_img.status_code >= 400:
                                continue
                            buf = bytearray()
                            for chunk in resp_img.iter_content(65536):
                                if not chunk:
                                    continue
                                buf.extend(chunk)
                                if len(buf) > 20 * 1024 * 1024:
                                    raise RuntimeError("图片过大（上限 20MB）")
                            data = bytes(buf)
                            ctype = resp_img.headers.get("Content-Type") or "image/png"
                            used_url = cand_u
                            break
                        finally:
                            resp_img.close()
                    except RuntimeError:
                        raise
                    except Exception:
                        continue
                if not data:
                    raise RuntimeError("无法拉取原图数据")

                if path == "/api/image/copy":
                    info = copy_image_bytes_to_clipboard(
                        data=data,
                        content_type=ctype,
                        raw_url=used_url,
                        cache_dir=ROOT_DIR / ".clip_cache",
                    )
                    self._send_json({"code": 0, "data": info})
                    return

                ext = "png"
                low_ct = ctype.lower()
                low_u = used_url.lower().split("?", 1)[0]
                if len(data) >= 6 and data[:6] in (b"GIF87a", b"GIF89a"):
                    ext = "gif"
                elif "jpeg" in low_ct or "jpg" in low_ct or low_u.endswith((".jpg", ".jpeg")):
                    ext = "jpg"
                elif "webp" in low_ct or low_u.endswith(".webp"):
                    ext = "webp"
                elif "gif" in low_ct or low_u.endswith(".gif"):
                    ext = "gif"
                dl_dir = Path.home() / "Downloads"
                dl_dir.mkdir(parents=True, exist_ok=True)
                ts_name = time.strftime("%Y%m%d_%H%M%S")
                fname = f"BiliPC_{ts_name}.{ext}"
                target = dl_dir / fname
                idx = 1
                while target.exists():
                    fname = f"BiliPC_{ts_name}_{idx}.{ext}"
                    target = dl_dir / fname
                    idx += 1
                target.write_bytes(data)
                self._send_json(
                    {
                        "code": 0,
                        "data": {
                            "filename": fname,
                            "path": str(target),
                            "size": len(data),
                        },
                    }
                )
            except Exception as e:
                act_name = "复制图片" if path == "/api/image/copy" else "保存图片"
                self._send_json({"code": -1, "message": f"{act_name}失败: {e}"})
            return

        if path == "/api/window/fullscreen":
            enabled = bool(body.get("enabled"))
            self._send_json(set_native_window_fullscreen(enabled))
            return

        if path == "/api/window/phone_mode":
            enabled = bool(body.get("enabled"))
            topmost = body.get("always_on_top")
            self._send_json(
                set_native_window_phone_mode(
                    enabled,
                    always_on_top=(bool(topmost) if topmost is not None else None),
                )
            )
            return

        if path == "/api/window/topmost":
            enabled = bool(body.get("enabled"))
            self._send_json(set_native_window_topmost(enabled))
            return

        if path == "/api/gpu/config":
            cur = load_gpu_config()
            if "rtx_vsr" in body:
                cur["rtx_vsr"] = bool(body.get("rtx_vsr"))
            if "force_dgpu" in body:
                cur["force_dgpu"] = bool(body.get("force_dgpu"))
            save_gpu_config(cur)
            self._send_json({"code": 0, "data": detect_gpu_info(force=False)})
            return

        if path == "/api/gpu/open-nvidia":
            target = str(body.get("target") or "nvapp").strip()
            self._send_json(open_nvidia_video_settings(target))
            return

        if path == "/api/gpu/restart":
            self._send_json(trigger_self_restart())
            return

        if path == "/api/deeplink/push":
            global DEEP_LINK_SELFTEST_TS
            raw_u = str(body.get("url") or "").strip()
            if not raw_u:
                self._send_json({"code": -400, "message": "缺少链接"})
                return
            if _is_selftest_url(raw_u):
                DEEP_LINK_SELFTEST_TS = time.time()
                self._send_json({"code": 0, "selftest": True})
                return
            with DEEP_LINK_LOCK:
                PENDING_DEEP_LINKS.append(raw_u)
                if len(PENDING_DEEP_LINKS) > 20:
                    del PENDING_DEEP_LINKS[:-20]
            bring_bilipc_to_front()
            self._send_json({"code": 0})
            return

        if path == "/api/deeplink/resolve":
            raw_t = str(body.get("text") or body.get("url") or "").strip()
            self._send_json(client.resolve_bilibili_link(raw_t))
            return

        if path == "/api/deeplink/router":
            action = str(body.get("action") or "").strip().lower()
            if action == "register":
                self._send_json(register_windows_link_router())
                return
            if action == "unregister":
                self._send_json(unregister_windows_link_router())
                return
            if action == "set_browser":
                bpath = str(body.get("browser") or "").strip()
                if bpath and os.path.isfile(bpath) and "bilipc" not in os.path.basename(bpath).lower():
                    save_link_router_config({"fallback_browser": bpath})
                self._send_json({"code": 0, "data": get_deeplink_status()})
                return
            if action == "set_watch":
                patch: dict[str, Any] = {}
                for k in ("qq_miniapp_auto", "qq_miniapp_auto_close", "clipboard_auto"):
                    if k in body:
                        patch[k] = bool(body.get(k))
                if patch:
                    save_link_router_config(patch)
                self._send_json({"code": 0, "data": get_deeplink_status()})
                return
            if action == "test":
                st_before = get_deeplink_status()
                if sys.platform != "win32":
                    self._send_json({"code": -1, "message": "仅支持 Windows 系统", "data": st_before})
                    return
                if not st_before.get("is_default_https"):
                    self._send_json(
                        {
                            "code": -1,
                            "message": f"当前系统 https 默认应用是 {st_before.get('https_progid') or '其他浏览器'}，尚未设为 BiliPC 链接路由",
                            "data": st_before,
                        }
                    )
                    return
                prev_ts = DEEP_LINK_SELFTEST_TS
                t0 = time.time()
                try:
                    os.startfile(f"https://b23.tv/{_SELFTEST_TOKEN}")
                except Exception as e:
                    self._send_json({"code": -1, "message": f"触发系统测试失败: {e}", "data": get_deeplink_status()})
                    return
                ok = False
                deadline = t0 + 5.0
                while time.time() < deadline:
                    if DEEP_LINK_SELFTEST_TS > prev_ts:
                        ok = True
                        break
                    time.sleep(0.1)
                elapsed_ms = int((time.time() - t0) * 1000)
                if ok:
                    self._send_json(
                        {
                            "code": 0,
                            "message": f"系统 https 链接路由实测通过（耗时 {elapsed_ms}ms）",
                            "data": {**get_deeplink_status(), "selftest_ok": True, "elapsed_ms": elapsed_ms},
                        }
                    )
                else:
                    self._send_json(
                        {
                            "code": -1,
                            "message": "系统未将 https 测试链接回调给当前 BiliPC，请重新点击「设为系统默认链接路由」或安装浏览器扩展",
                            "data": {**get_deeplink_status(), "selftest_ok": False, "elapsed_ms": elapsed_ms},
                        }
                    )
                return
            if action == "open_settings":
                register_windows_link_router()
                if sys.platform == "win32":
                    try:
                        os.startfile("ms-settings:defaultapps?registeredAppUser=BiliPC")
                    except Exception:
                        try:
                            os.startfile("ms-settings:defaultapps")
                        except Exception:
                            pass
                self._send_json({"code": 0, "message": "已打开 Windows 默认应用设置，把 http / https 设为「BiliPC 链接路由」即可", "data": get_deeplink_status()})
                return
            self._send_json({"code": -400, "message": "未知操作"})
            return

        if path == "/api/deeplink/export-extension":
            self._send_json(export_browser_bridge_extension())
            return

        if path == "/api/file/reveal":
            fpath = str(body.get("path") or "").strip()
            action = str(body.get("action") or "reveal").strip().lower()
            try:
                p = Path(fpath).resolve()
                dl_dir = (Path.home() / "Downloads").resolve()
                if not p.is_file() or dl_dir not in p.parents:
                    self._send_json({"code": -400, "message": "无效的文件路径"})
                    return
                if action == "open":
                    os.startfile(str(p))
                else:
                    subprocess.Popen(f'explorer.exe /select,"{p}"')
                self._send_json({"code": 0})
            except Exception as e:
                self._send_json({"code": -1, "message": str(e)})
            return

        self.send_error(HTTPStatus.NOT_FOUND, "Unknown API endpoint")


def find_free_port(preferred: int = 22330) -> int:
    for port in (preferred, preferred + 1, preferred + 2, 0):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue
    return 0


def find_edge_exe() -> str | None:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe"),
    ]
    for p in candidates:
        if os.path.isfile(p):
            return p
    return None


class QuietThreadingHTTPServer(ThreadingHTTPServer):
    """Suppress noisy tracebacks when the browser legitimately aborts an in-flight media request on swipe."""

    def handle_error(self, request: Any, client_address: Any) -> None:
        _, exc, _ = sys.exc_info()
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


def main() -> None:
    global IMG_ORIGIN
    no_window = "--no-window" in sys.argv

    # Fast pre-launch link router: handles QQ / browser / bilipc:// clicks before starting any server!
    incoming_url = extract_target_url_from_argv(sys.argv)
    if incoming_url:
        if _is_selftest_url(incoming_url):
            ok = dispatch_to_running_instance(incoming_url)
            record_link_router_event(incoming_url, incoming_url, "selftest", ok=ok)
            return
        unwrapped_url = BiliClient.unwrap_external_redirect_url(incoming_url) or incoming_url
        if not is_bilibili_target_url(unwrapped_url):
            # Fast single-hop check for QQ mini-program short links (m.q.qq.com/a/s/...)
            probed = _probe_qq_miniapp_short_url(unwrapped_url)
            if probed and probed != unwrapped_url:
                unwrapped_url = probed
        if not is_bilibili_target_url(unwrapped_url):
            ok = forward_url_to_browser(incoming_url)
            record_link_router_event(incoming_url, unwrapped_url, "forward_browser", ok=ok)
            return
        if dispatch_to_running_instance(unwrapped_url):
            record_link_router_event(incoming_url, unwrapped_url, "bilipc_running", ok=True)
            return
        record_link_router_event(incoming_url, unwrapped_url, "bilipc_cold", ok=True)
        with DEEP_LINK_LOCK:
            PENDING_DEEP_LINKS.append(unwrapped_url)

    if not no_window:
        ensure_bilipc_protocol_registered()
    port = find_free_port(22330)
    server = QuietThreadingHTTPServer(("127.0.0.1", port), BiliRequestHandler)
    try:
        RUNTIME_STATE_FILE.write_text(
            json.dumps({"port": port, "pid": os.getpid()}, ensure_ascii=False),
            encoding="utf-8",
        )
    except Exception:
        pass

    # Dedicated loopback port for /proxy/img so thumbnails/avatars get their own 6 HTTP/1.1 connections
    # and never starve API calls or DASH video/audio streams on the main origin.
    img_port = find_free_port(port + 10)
    img_server = QuietThreadingHTTPServer(("127.0.0.1", img_port), BiliRequestHandler)
    IMG_ORIGIN = f"http://127.0.0.1:{img_port}"
    threading.Thread(target=img_server.serve_forever, daemon=True).start()

    def _on_qq_bridge_redirect(raw_desc: str, target_url: str, source: str) -> None:
        with DEEP_LINK_LOCK:
            PENDING_DEEP_LINKS.append(target_url)
            if len(PENDING_DEEP_LINKS) > 20:
                del PENDING_DEEP_LINKS[:-20]
        record_link_router_event(raw_desc, target_url, source, ok=True)
        bring_bilipc_to_front()

    qq_watcher = QQBridgeWatcher(
        get_config=load_link_router_config,
        resolve_title_up=client.find_video_by_title_and_up,
        is_bili_url=is_bilibili_target_url,
        on_redirect=_on_qq_bridge_redirect,
    )
    qq_watcher.start()

    url = f"http://127.0.0.1:{port}"
    print(f"[BiliPC] 服务已启动: {url} (img: {IMG_ORIGIN})", flush=True)

    if no_window:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            qq_watcher.stop()
            server.server_close()
        return

    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()

    # Wait briefly to guarantee local HTTP socket is accepting connections before launching Edge
    for _ in range(20):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                break
        except OSError:
            time.sleep(0.05)

    edge = find_edge_exe()
    if edge:
        gpu_info = detect_gpu_info(force=True)
        use_rtx_vsr = bool(gpu_info.get("rtx_vsr", True))
        use_force_dgpu = bool(gpu_info.get("force_dgpu", True))
        _LAUNCH_GPU_FLAGS["rtx_vsr"] = use_rtx_vsr
        _LAUNCH_GPU_FLAGS["force_dgpu"] = use_force_dgpu

        profile_dir = ROOT_DIR / ".edge_profile"
        default_dir = profile_dir / "Default"
        default_dir.mkdir(parents=True, exist_ok=True)
        prefs_file = default_dir / "Preferences"
        try:
            prefs = json.loads(prefs_file.read_text(encoding="utf-8")) if prefs_file.exists() else {}
            if not isinstance(prefs, dict):
                prefs = {}
            if use_rtx_vsr:
                prefs.pop("video_enhancement", None)
            else:
                prefs["video_enhancement"] = {"enabled": False}
            edge_pref = prefs.get("edge")
            if not isinstance(edge_pref, dict):
                edge_pref = {}
            mini_menu_pref = edge_pref.get("mini_menu")
            if not isinstance(mini_menu_pref, dict):
                mini_menu_pref = {}
            mini_menu_pref["enabled"] = False
            edge_pref["mini_menu"] = mini_menu_pref
            prefs["edge"] = edge_pref
            qs_pref = prefs.get("edge_quick_search")
            if not isinstance(qs_pref, dict):
                qs_pref = {}
            qs_pref["show_mini_menu"] = False
            qs_pref["show_smart_actions"] = False
            qs_pref["show_inlined_smart_card"] = False
            qs_pref["PDF_show_mini_menu"] = False
            prefs["edge_quick_search"] = qs_pref
            prefs_file.write_text(json.dumps(prefs, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

        disabled_feats = [
            "msEdgeSidebarV2",
            "msEdgePictureInPictureControl",
            "msEdgeVideoOverlay",
            "PictureInPictureOverlay",
            "msEdgeMiniMenu",
            "msEdgeMiniMenuOnTextSelection",
            "msEdgeQuickSearch",
        ]
        if not use_rtx_vsr:
            disabled_feats.extend(["msEdgeVideoSuperResolution", "EdgeVideoSuperResolution"])

        edge_cmd = [
            edge,
            f"--app={url}",
            f"--user-data-dir={profile_dir}",
            "--window-size=1440,900",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-mode",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows",
            f"--disable-features={','.join(disabled_feats)}",
        ]
        if not USE_SYSTEM_PROXY:
            edge_cmd.append("--no-proxy-server")
        if use_rtx_vsr:
            edge_cmd.append("--enable-features=NvidiaVideoSuperResolution,IntelVpSuperResolution")
        if use_force_dgpu and gpu_info.get("has_nvidia"):
            edge_cmd.append("--force_high_performance_gpu")
        edge_cmd.append("--new-window")

        proc = subprocess.Popen(edge_cmd)
        start_ts = time.time()
        try:
            while True:
                if CLIENT_CLOSED_EVENT.wait(timeout=1.0):
                    # Give a brief moment in case of page reload; only exit if no BiliPC window remains & no new activity
                    time.sleep(1.4)
                    if (time.time() - LAST_ACTIVITY_TS >= 1.2) and (not _has_bilipc_window()):
                        break
                    CLIENT_CLOSED_EVENT.clear()
                now = time.time()
                proc_alive = proc.poll() is None
                win_alive = _has_bilipc_window()
                if CLIENT_CONNECTED:
                    # NEVER kill backend while the BiliPC window is still open (even if minimized/occluded & JS timers throttled!)
                    if (not proc_alive) and (not win_alive) and (now - LAST_ACTIVITY_TS > 45.0):
                        break
                else:
                    # Never connected after 30s and no Edge process/window remains
                    if (not proc_alive) and (not win_alive) and (now - start_ts > 30.0):
                        break
        except KeyboardInterrupt:
            pass
        finally:
            qq_watcher.stop()
            try:
                if RUNTIME_STATE_FILE.exists():
                    st_data = json.loads(RUNTIME_STATE_FILE.read_text(encoding="utf-8"))
                    if int(st_data.get("pid") or 0) == os.getpid():
                        RUNTIME_STATE_FILE.unlink(missing_ok=True)
            except Exception:
                pass
            server.shutdown()
            server.server_close()
    else:
        import webbrowser

        webbrowser.open(url)
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
