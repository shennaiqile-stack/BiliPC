"""Local HTTP backend & media proxy for BiliPC (手机端算法 + 竖屏短视频 PC 适配版)."""

from __future__ import annotations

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
from collections import OrderedDict
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import requests
from requests.adapters import HTTPAdapter

from bili_api import BiliClient, WEB_UA, get_data_dir

if getattr(sys, "frozen", False):
    BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    DATA_DIR = get_data_dir()
else:
    BUNDLE_DIR = Path(__file__).resolve().parent
    DATA_DIR = BUNDLE_DIR

ROOT_DIR = DATA_DIR
STATIC_DIR = BUNDLE_DIR / "static"
CUSTOM_BG_GLOB = "custom_bg.*"

APP_VERSION = "1.0.8"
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
    "bilivideo.com",
    "bilivideo.cn",
    "akamaized.net",
    "bilibili.com",
    "biliapi.com",
    "biliapi.net",
    "mcdn.bilivideo.cn",
    "szbdyd.com",
)

client = BiliClient()

MEDIA_SSL_CTX = ssl.create_default_context()
MEDIA_SSL_CTX.options |= getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0x80000000)

# Persistent Keep-Alive connection pool for Bilibili images & DASH video/audio CDNs (respects system proxy)
MEDIA_SESSION = requests.Session()
MEDIA_SESSION.trust_env = True
_MEDIA_ADAPTER = HTTPAdapter(pool_connections=32, pool_maxsize=64)
MEDIA_SESSION.mount("https://", _MEDIA_ADAPTER)
MEDIA_SESSION.mount("http://", _MEDIA_ADAPTER)

MEDIA_SESSION_DIRECT = requests.Session()
MEDIA_SESSION_DIRECT.trust_env = False
_MEDIA_DIRECT_ADAPTER = HTTPAdapter(pool_connections=16, pool_maxsize=32)
MEDIA_SESSION_DIRECT.mount("https://", _MEDIA_DIRECT_ADAPTER)
MEDIA_SESSION_DIRECT.mount("http://", _MEDIA_DIRECT_ADAPTER)


def media_http_get(
    url: str,
    headers: dict[str, str],
    timeout: tuple[float, float] | float,
    stream: bool = False,
) -> requests.Response:
    """GET via persistent pool respecting system proxy, falling back to direct if proxy is unreachable."""
    try:
        return MEDIA_SESSION.get(url, headers=headers, timeout=timeout, stream=stream)
    except requests.exceptions.ProxyError:
        return MEDIA_SESSION_DIRECT.get(url, headers=headers, timeout=timeout, stream=stream)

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
        return p.scheme == "https" and any(
            host == h or host.endswith("." + h) for h in ALLOWED_UPDATE_HOSTS
        )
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
    published_at = ""

    api_err = ""
    try:
        req = urllib.request.Request(api_url, headers=headers)
        with urllib.request.urlopen(req, timeout=8, context=MEDIA_SSL_CTX) as resp:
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
            with urllib.request.urlopen(req, timeout=8, context=MEDIA_SSL_CTX) as resp:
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
            with urllib.request.urlopen(req, timeout=8, context=MEDIA_SSL_CTX) as resp:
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
        return {
            "code": 0,
            "data": {
                "current_version": APP_VERSION,
                "latest_version": APP_VERSION,
                "has_update": False,
                "html_url": html_url,
                "can_auto_install": bool(getattr(sys, "frozen", False)),
            },
        }

    if not download_url:
        download_url = (
            f"https://github.com/{GITHUB_REPO}/releases/download/{tag}/BiliPC.exe"
        )

    latest_ver = tag.lstrip("vV")
    has_update = _parse_version(latest_ver) > _parse_version(APP_VERSION)
    return {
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
            "published_at": published_at,
            "can_auto_install": bool(getattr(sys, "frozen", False)),
        },
    }


def start_update_download(download_url: str, latest_version: str) -> dict[str, Any]:
    if not _is_allowed_update_url(download_url):
        return {"code": -400, "message": "非法的更新下载地址"}

    with UPDATE_LOCK:
        if UPDATE_STATE["status"] == "downloading":
            return {"code": 0, "data": dict(UPDATE_STATE)}
        UPDATE_STATE.update(
            {
                "status": "downloading",
                "downloaded": 0,
                "total": 0,
                "percent": 0,
                "latest_version": latest_version,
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
            req = urllib.request.Request(
                download_url,
                headers={"User-Agent": f"BiliPC/{APP_VERSION}"},
            )
            with urllib.request.urlopen(req, timeout=30, context=MEDIA_SSL_CTX) as resp:
                total = int(resp.headers.get("Content-Length") or 0)
                with UPDATE_LOCK:
                    UPDATE_STATE["total"] = total
                downloaded = 0
                with open(part_path, "wb") as f:
                    while True:
                        chunk = resp.read(262144)
                        if not chunk:
                            break
                        f.write(chunk)
                        downloaded += len(chunk)
                        pct = int(downloaded * 100 / total) if total > 0 else 0
                        with UPDATE_LOCK:
                            UPDATE_STATE["downloaded"] = downloaded
                            UPDATE_STATE["percent"] = min(99, pct)

            # Verify valid Windows PE executable (MZ header & > 1MB)
            size = part_path.stat().st_size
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
    return {"code": 0, "data": dict(UPDATE_STATE)}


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


def prefetch_media_prefix(url_or_urls: str | list[str], max_bytes: int = 3145728) -> bool:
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
        for _ in range(15):
            with ACTIVE_VIDEO_LOCK:
                busy = ACTIVE_VIDEO_STREAMS > 0
            if not busy:
                break
            time.sleep(0.1)

        ordered = sort_by_health(urls)
        for cand in ordered[:3]:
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
                    timeout=(2.5, 5.0),
                )
                if resp.status_code >= 400:
                    mark_bad_host(cand, ttl=300.0)
                    continue
                data = resp.content
                if not data:
                    mark_bad_host(cand, ttl=300.0)
                    continue
                ctype = resp.headers.get("Content-Type") or "application/octet-stream"
                cr = resp.headers.get("Content-Range") or ""
                total = len(data)
                if "/" in cr:
                    try:
                        total = int(cr.split("/", 1)[1])
                    except Exception:
                        pass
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
        return False
    finally:
        PREFETCH_SEM.release()
        with SEG_CACHE_LOCK:
            PREFETCH_INFLIGHT.discard(key)


def is_allowed_media_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return False
        host = (parsed.hostname or "").lower()
        if not host or host in ("localhost", "127.0.0.1", "::1", "0.0.0.0") or host.startswith("127."):
            return False
        return True
    except Exception:
        return False


class BiliRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True

    def log_message(self, format: str, *args: Any) -> None:
        # Keep console quiet unless DEBUG=1
        if os.environ.get("BILI_PC_DEBUG") == "1":
            super().log_message(format, *args)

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
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {}

    def _serve_static(self, rel_path: str) -> None:
        if rel_path in ("", "/"):
            rel_path = "index.html"
        else:
            rel_path = rel_path.lstrip("/")
        target = (STATIC_DIR / rel_path).resolve()
        if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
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
                self.send_header("Access-Control-Allow-Origin", "*")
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
        first_chunk = b""
        last_err: Exception | None = None
        ordered_urls = sort_by_health(urls) if is_video else urls

        global ACTIVE_VIDEO_STREAMS
        if is_video:
            with ACTIVE_VIDEO_LOCK:
                ACTIVE_VIDEO_STREAMS += 1

        try:
            # Auto-failover with persistent Keep-Alive pool + slow-CDN detection
            for idx, cand_url in enumerate(ordered_urls):
                is_last = idx >= len(ordered_urls) - 1
                per_timeout = (1.8, 3.0) if (is_video and not is_last) else (4.0, 10.0)
                t_start = time.perf_counter()
                try:
                    cand_resp = media_http_get(
                        cand_url, headers=headers, stream=True, timeout=per_timeout
                    )
                    if cand_resp.status_code >= 400:
                        code = cand_resp.status_code
                        cand_resp.close()
                        if is_video:
                            mark_bad_host(cand_url)
                        last_err = RuntimeError(f"HTTP {code}")
                        continue
                    if is_video:
                        chunk0 = cand_resp.raw.read(65536)
                        if not chunk0:
                            cand_resp.close()
                            mark_bad_host(cand_url)
                            last_err = RuntimeError("Empty first chunk from CDN")
                            continue
                        if (time.perf_counter() - t_start) > 1.8 and len(ordered_urls) > 1:
                            # Mark sluggish CDN node so subsequent DASH segments switch to faster mirror
                            mark_bad_host(cand_url, ttl=180.0)
                        first_chunk = chunk0
                    resp = cand_resp
                    break
                except Exception as e:
                    last_err = e
                    if is_video:
                        mark_bad_host(cand_url)
                    continue

            if resp is None:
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
                    self.send_header("Access-Control-Allow-Origin", "*")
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

                if first_chunk:
                    self.wfile.write(first_chunk)

                chunk_size = 65536
                while True:
                    chunk = resp.raw.read(chunk_size)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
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

    def do_GET(self) -> None:
        global LAST_ACTIVITY_TS, CLIENT_CONNECTED
        LAST_ACTIVITY_TS = time.time()
        CLIENT_CONNECTED = True
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/api/ping":
            self._send_json({"code": 0})
            return

        def q(name: str, default: str = "") -> str:
            return (qs.get(name) or [default])[0]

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

        if path == "/api/update/progress":
            with UPDATE_LOCK:
                self._send_json({"code": 0, "data": dict(UPDATE_STATE)})
            return


        if path == "/api/feed":
            idx = int(q("idx", "0") or 0)
            pull = q("pull", "true").lower() != "false"
            flush = int(q("flush", "0") or 0)
            login_event = int(q("login_event", "2") or 2)
            self._send_json(
                client.get_app_feed(
                    idx=idx, pull=pull, flush=flush, login_event=login_event
                )
            )
            return

        if path == "/api/story":
            aid = q("aid", "0")
            display_id = int(q("display_id", "1") or 1)
            pull = int(q("pull", "1") or 1)
            self._send_json(client.get_story_feed(aid=aid, display_id=display_id, pull=pull))
            return

        if path == "/api/popular":
            pn = int(q("pn", "1") or 1)
            self._send_json(client.get_popular(pn=pn))
            return

        if path == "/api/search/suggest":
            term = q("term", "").strip()
            self._send_json(client.get_search_suggest(term))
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
            page = int(q("page", "1") or 1)
            stype = q("type", "all").strip().lower() or "all"
            if not keyword:
                self._send_json({"code": 0, "data": {"items": []}})
                return
            self._send_json(client.search_videos(keyword=keyword, page=page, search_type=stype))
            return

        if path == "/api/video":
            aid = q("aid", "")
            bvid = q("bvid", "")
            self._send_json(client.get_video_detail(aid=aid, bvid=bvid))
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
            qn = int(q("qn", "80") or 80)
            force_mp4 = q("force_mp4", "0") == "1"
            prefer_codecs = q("codecs", "")
            exclude_codecs = q("exclude_codecs", "")
            aqn = int(q("aqn", "0") or 0)
            audio_caps = q("audio_caps", "flac")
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
            pn = int(q("pn", "1") or 1)
            sort = int(q("sort", "2") or 2)
            self._send_json(client.get_comments(aid=aid, pn=pn, sort=sort))
            return

        if path == "/api/comments/replies":
            self._send_json(
                client.get_comment_replies(
                    aid=q("aid", ""),
                    root=q("root", ""),
                    pn=int(q("pn", "1") or 1),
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

        if path == "/api/subtitle/content":
            self._send_json(client.get_subtitle_content(url=q("url", "")))
            return

        if path == "/api/ranking":
            self._send_json(client.get_ranking(rid=int(q("rid", "0") or 0)))
            return

        if path == "/api/dynamic":
            self._send_json(client.get_dynamic_feed(offset=q("offset", "")))
            return

        if path == "/api/fav/folders":
            self._send_json(client.get_fav_folders(aid=q("aid", "")))
            return

        if path == "/api/fav/list":
            self._send_json(
                client.get_fav_resources(
                    media_id=q("media_id", ""), pn=int(q("pn", "1") or 1)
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
                    page=int(q("page", "1") or 1),
                    parent_area_id=int(q("area", "0") or 0),
                )
            )
            return

        if path == "/api/live/play":
            self._send_json(
                client.get_live_play_info(
                    room_id=q("room_id", ""), qn=int(q("qn", "10000") or 10000)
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
                    season_id=int(q("season_id", "0") or 0),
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
            # /proxy/dash/<key>/video.m4s or audio.m4s
            if len(parts) == 5:
                key = urllib.parse.unquote(parts[3])
                kind = "video" if parts[4].startswith("video") else "audio"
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
        LAST_ACTIVITY_TS = time.time()
        CLIENT_CONNECTED = True
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path == "/api/bye":
            CLIENT_CLOSED_EVENT.set()
            self._send_json({"code": 0})
            return
        body = self._read_json_body()

        if path == "/api/dislike":
            res = client.dislike_item(
                goto=body.get("goto", "av"),
                item_id=str(body.get("id", "")),
                reason_id=int(body.get("reason_id", 0) or 0),
                feedback_id=int(body.get("feedback_id", 0) or 0),
                mid=int(body.get("mid", 0) or 0),
                rid=int(body.get("rid", 0) or 0),
            )
            self._send_json(res)
            return

        if path == "/api/like":
            res = client.like_video(
                aid=str(body.get("aid", "")),
                like=int(body.get("like", 1) or 1),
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
                progress=int(body.get("progress", 0) or 0),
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
            def _run_prefetch() -> None:
                if v_urls:
                    prefetch_media_prefix(v_urls, 3145728)
                if a_urls:
                    prefetch_media_prefix(a_urls, 524288)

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
                multiply=int(body.get("multiply", 1) or 1),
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
                act=int(body.get("act", 1) or 1),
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
                progress_ms=int(body.get("progress_ms", 0) or 0),
                color=int(body.get("color", 16777215) or 16777215),
                mode=int(body.get("mode", 1) or 1),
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

        if path == "/api/image/save":
            raw_url = str(body.get("url") or "").strip()
            if "/proxy/img?" in raw_url:
                qs_img = urllib.parse.parse_qs(urllib.parse.urlparse(raw_url).query)
                raw_url = (qs_img.get("url") or [""])[0]
            if raw_url.startswith("//"):
                raw_url = "https:" + raw_url
            if not raw_url or not is_allowed_media_url(raw_url):
                self._send_json({"code": -400, "message": "无效的图片地址"})
                return
            try:
                data = None
                ctype = ""
                with IMG_CACHE_LOCK:
                    if raw_url in IMG_CACHE:
                        ctype, data = IMG_CACHE[raw_url]
                if data is None:
                    req = urllib.request.Request(
                        raw_url,
                        headers={
                            "User-Agent": WEB_UA,
                            "Referer": "https://www.bilibili.com/",
                        },
                    )
                    with urllib.request.urlopen(req, timeout=15, context=MEDIA_SSL_CTX) as resp:
                        data = resp.read()
                        ctype = resp.headers.get("Content-Type") or "image/png"
                ext = "png"
                low_ct = ctype.lower()
                low_u = raw_url.lower().split("?", 1)[0]
                if "jpeg" in low_ct or "jpg" in low_ct or low_u.endswith((".jpg", ".jpeg")):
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
                self._send_json({"code": -1, "message": f"保存图片失败: {e}"})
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
                    subprocess.Popen(["explorer.exe", f"/select,{p}"])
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


def main() -> None:
    global IMG_ORIGIN
    no_window = "--no-window" in sys.argv
    port = find_free_port(22330)
    server = ThreadingHTTPServer(("127.0.0.1", port), BiliRequestHandler)

    # Dedicated loopback port for /proxy/img so thumbnails/avatars get their own 6 HTTP/1.1 connections
    # and never starve API calls or DASH video/audio streams on the main origin.
    img_port = find_free_port(port + 10)
    img_server = ThreadingHTTPServer(("127.0.0.1", img_port), BiliRequestHandler)
    IMG_ORIGIN = f"http://127.0.0.1:{img_port}"
    threading.Thread(target=img_server.serve_forever, daemon=True).start()

    url = f"http://127.0.0.1:{port}"
    print(f"[BiliPC] 服务已启动: {url} (img: {IMG_ORIGIN})", flush=True)

    if no_window:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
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
        profile_dir = ROOT_DIR / ".edge_profile"
        default_dir = profile_dir / "Default"
        default_dir.mkdir(parents=True, exist_ok=True)
        prefs_file = default_dir / "Preferences"
        try:
            prefs = json.loads(prefs_file.read_text(encoding="utf-8")) if prefs_file.exists() else {}
            if not isinstance(prefs, dict):
                prefs = {}
            prefs["video_enhancement"] = {"enabled": False}
            prefs_file.write_text(json.dumps(prefs, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass
        proc = subprocess.Popen(
            [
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
                "--disable-features=msEdgeSidebarV2,msEdgeVideoSuperResolution,msEdgePictureInPictureControl,msEdgeVideoOverlay,EdgeVideoSuperResolution,PictureInPictureOverlay",
                "--new-window",
            ]
        )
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
