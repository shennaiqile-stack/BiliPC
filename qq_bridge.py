"""Windows QQ Bilibili Mini-Program auto-redirector & optional clipboard Bilibili link watcher.

Strictly read-only & non-invasive:
- Never modifies QQ binaries, never injects DLLs, never reads QQ chat databases.
- Only inspects a visible `Chrome_WidgetWin_1` window titled `哔哩哔哩` owned by `QQ.exe`
  (Bilibili's official QQ Mini-Program window) via standard Win32 `PrintWindow` + Windows 11
  built-in offline WinRT OCR (`Windows.Media.Ocr`), resolves the exact video via Bilibili API,
  hands it to BiliPC, and optionally sends `WM_CLOSE` to close the redundant popup.
"""

from __future__ import annotations

import ctypes
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from ctypes import wintypes
from pathlib import Path
from typing import Any, Callable

# ----------------------------------------------------------------------
# OCR Text Cleaning & Bilibili Mini-App Layout Parser
# ----------------------------------------------------------------------
_CJK_RANGE = r"\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef"
_TOP_ANCHOR_RE = re.compile(
    r"(打开\s*App|流畅又高清|高清.*流畅|流畅.*高清|下载\s*App)",
    re.IGNORECASE,
)
_BOTTOM_ANCHOR_RE = re.compile(
    r"^(相关推荐|评论\s*\d*|简介|选集|App\s*打开|p\s*打开|pp\s*打开)",
    re.IGNORECASE,
)
_NOISE_LINE_RE = re.compile(
    r"^(哔哩哔哩|bilibili|App\s*打开|p\s*打开|pp\s*打开|下载\s*App|打开\s*App|点赞|投币|收藏|转发|分享|\d+(?:\.\d+)?万?|\d{1,2}:\d{2}|[0-9\s.,:;·•|/\\\-_~`\"'<>()\[\]{}]+)$",
    re.IGNORECASE,
)


def clean_ocr_cjk_spaces(text: str) -> str:
    """Remove spurious spaces inserted by Windows WinRT OCR between CJK glyphs while preserving Latin word spacing."""
    s = str(text or "").strip()
    if not s:
        return ""
    s = re.sub(rf"(?<=[{_CJK_RANGE}])\s+(?=[{_CJK_RANGE}])", "", s)
    s = re.sub(rf"(?<=[{_CJK_RANGE}])\s+(?=[A-Za-z0-9@#￥%（(【\[「《])", "", s)
    s = re.sub(rf"(?<=[A-Za-z0-9!?）)】\]」》])\s+(?=[{_CJK_RANGE}])", "", s)
    s = re.sub(r"\s{2,}", " ", s)
    return s.strip()


def parse_qq_miniapp_ocr_lines(raw_lines: list[str]) -> tuple[str, str]:
    """Extract (video_title, up_name) from OCR lines of the QQ Bilibili Mini-Program video page."""
    cleaned = [clean_ocr_cjk_spaces(ln) for ln in (raw_lines or [])]
    cleaned = [ln for ln in cleaned if ln]
    if not cleaned:
        return "", ""

    top_idx = -1
    for i, ln in enumerate(cleaned):
        if _TOP_ANCHOR_RE.search(ln):
            top_idx = i
            # Keep scanning in case top bar has "下载App" before "打开App，流畅又高清"
            if "流畅" in ln or "高清" in ln:
                break

    bot_idx = len(cleaned)
    start_scan = top_idx + 1 if top_idx >= 0 else 0
    for i in range(start_scan, len(cleaned)):
        if _BOTTOM_ANCHOR_RE.search(cleaned[i]):
            bot_idx = i
            break

    # Require at least one layout anchor so we never misfire on non-video pages / blank loading screens
    if top_idx < 0 and bot_idx == len(cleaned):
        return "", ""

    mid: list[str] = []
    for ln in cleaned[start_scan:bot_idx]:
        # Strip trailing collapse chevron glyph or isolated OCR artifacts
        s = re.sub(r"\s*[vV∨⌄>›]+\s*$", "", ln).strip()
        if not s or _NOISE_LINE_RE.match(s):
            continue
        mid.append(s)

    if not mid:
        return "", ""
    if len(mid) == 1:
        # Single line captured (e.g. UP name occluded or not yet rendered)
        return mid[0], ""
    # Strip leading/trailing OCR avatar-icon artifacts (e.g. "《》雾夕凇" -> "雾夕凇")
    up_name = re.sub(r"^[《》〈〉<>()（）\[\]{}「」『』·•○●◎◯▪▫□■◆◇★☆@~\s]+", "", mid[-1]).strip()
    up_name = re.sub(r"[《》〈〉<>·•○●◎◯\s]+$", "", up_name).strip()
    title = "".join(mid[:-1]).strip()
    return title, up_name


# ----------------------------------------------------------------------
# Win32 Window Detection, PrintWindow Capture & Built-in WinRT OCR
# ----------------------------------------------------------------------
_WINRT_OCR_PS = r"""
param([string]$ImgPath)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function AwaitWinRT($op, $resultType) {
    $t = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
    $t.Wait(-1) | Out-Null
    return $t.Result
}
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime] | Out-Null

$file = AwaitWinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImgPath)) ([Windows.Storage.StorageFile])
$stream = AwaitWinRT ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
    $decoder = AwaitWinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = AwaitWinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $lang = [Windows.Globalization.Language]::new('zh-Hans-CN')
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    if (-not $engine) { exit 0 }
    $ocrRes = AwaitWinRT ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    $sorted = $ocrRes.Lines | Sort-Object {
        if ($_.Words.Count -gt 0) {
            ($_.Words | ForEach-Object { $_.BoundingRect.Y } | Measure-Object -Minimum).Minimum
        } else { 0 }
    }
    foreach ($line in $sorted) {
        [Console]::WriteLine($line.Text)
    }
} finally {
    $stream.Dispose()
}
""".strip()


def _get_process_basename(pid: int) -> str:
    if sys.platform != "win32" or pid <= 0:
        return ""
    try:
        kernel32 = ctypes.windll.kernel32
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        hproc = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
        if not hproc:
            return ""
        try:
            buf = ctypes.create_unicode_buffer(512)
            size = wintypes.DWORD(512)
            if kernel32.QueryFullProcessImageNameW(hproc, 0, buf, ctypes.byref(size)):
                return os.path.basename(buf.value).lower()
        finally:
            kernel32.CloseHandle(hproc)
    except Exception:
        pass
    return ""


def find_qq_bilibili_miniapp_windows() -> list[tuple[int, int]]:
    """Return [(hwnd, pid), ...] for visible QQ.exe Chrome_WidgetWin_1 windows titled '哔哩哔哩'."""
    if sys.platform != "win32":
        return []
    user32 = ctypes.windll.user32
    found: list[tuple[int, int]] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def _cb(hwnd: int, _lp: int) -> bool:
        if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
            return True
        ln = user32.GetWindowTextLengthW(hwnd)
        if ln <= 0 or ln > 32:
            return True
        title_buf = ctypes.create_unicode_buffer(ln + 1)
        user32.GetWindowTextW(hwnd, title_buf, ln + 1)
        if title_buf.value.strip() != "哔哩哔哩":
            return True
        cls_buf = ctypes.create_unicode_buffer(64)
        user32.GetClassNameW(hwnd, cls_buf, 64)
        if cls_buf.value != "Chrome_WidgetWin_1":
            return True
        pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if _get_process_basename(int(pid.value)) == "qq.exe":
            found.append((int(hwnd), int(pid.value)))
        return True

    try:
        user32.EnumWindows(_cb, 0)
    except Exception:
        pass
    return found


def capture_window_middle_band(hwnd: int, out_path: Path) -> bool:
    """Capture y=28%..76% band of a specific window using Win32 PrintWindow (per-thread DPI aware, works even if occluded)."""
    if sys.platform != "win32" or not hwnd:
        return False
    try:
        from PIL import Image
    except Exception:
        return False

    user32 = ctypes.windll.user32
    gdi32 = ctypes.windll.gdi32
    prev_dpi_ctx = None
    try:
        user32.SetThreadDpiAwarenessContext.argtypes = [ctypes.c_void_p]
        user32.SetThreadDpiAwarenessContext.restype = ctypes.c_void_p
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (HANDLE)-4
        prev_dpi_ctx = user32.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        prev_dpi_ctx = None

    hdc_win = 0
    hdc_mem = 0
    hbmp = 0
    old = 0
    try:
        rect = wintypes.RECT()
        if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
            return False
        w = rect.right - rect.left
        h = rect.bottom - rect.top
        if w < 200 or h < 300 or w > 4000 or h > 4000:
            return False

        hdc_win = user32.GetWindowDC(hwnd)
        if not hdc_win:
            return False
        hdc_mem = gdi32.CreateCompatibleDC(hdc_win)
        hbmp = gdi32.CreateCompatibleBitmap(hdc_win, w, h)
        old = gdi32.SelectObject(hdc_mem, hbmp)

        PW_RENDERFULLCONTENT = 2
        ok = user32.PrintWindow(hwnd, hdc_mem, PW_RENDERFULLCONTENT)
        if not ok:
            return False

        class BITMAPINFOHEADER(ctypes.Structure):
            _fields_ = [
                ("biSize", wintypes.DWORD),
                ("biWidth", wintypes.LONG),
                ("biHeight", wintypes.LONG),
                ("biPlanes", wintypes.WORD),
                ("biBitCount", wintypes.WORD),
                ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD),
                ("biXPelsPerMeter", wintypes.LONG),
                ("biYPelsPerMeter", wintypes.LONG),
                ("biClrUsed", wintypes.DWORD),
                ("biClrImportant", wintypes.DWORD),
            ]

        bmi = BITMAPINFOHEADER()
        bmi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bmi.biWidth = w
        bmi.biHeight = -h
        bmi.biPlanes = 1
        bmi.biBitCount = 32
        buf = ctypes.create_string_buffer(w * h * 4)
        if not gdi32.GetDIBits(hdc_mem, hbmp, 0, h, buf, ctypes.byref(bmi), 0):
            return False

        img = Image.frombuffer("RGBA", (w, h), buf, "raw", "BGRA", 0, 1).convert("RGB")
        y0 = int(h * 0.35)
        y1 = int(h * 0.68)
        crop = img.crop((0, y0, w, y1))
        # Upscale 1.5x so small gray UP names (e.g. #666 on #fff) are read crisply by WinRT OCR
        nw, nh = int(crop.width * 1.5), int(crop.height * 1.5)
        crop = crop.resize((nw, nh), getattr(Image, "Resampling", Image).LANCZOS)
        crop.save(str(out_path), format="PNG")
        return True
    except Exception:
        return False
    finally:
        try:
            if hdc_mem and old:
                gdi32.SelectObject(hdc_mem, old)
            if hbmp:
                gdi32.DeleteObject(hbmp)
            if hdc_mem:
                gdi32.DeleteDC(hdc_mem)
            if hdc_win:
                user32.ReleaseDC(hwnd, hdc_win)
        except Exception:
            pass
        if prev_dpi_ctx:
            try:
                user32.SetThreadDpiAwarenessContext(ctypes.c_void_p(prev_dpi_ctx))
            except Exception:
                pass


def run_winrt_ocr_on_image(img_path: Path, timeout_s: float = 6.0) -> list[str]:
    """Run Windows 10/11 built-in offline WinRT OCR (zh-Hans-CN) on an image file."""
    if sys.platform != "win32" or not img_path.is_file():
        return []
    ps_file = img_path.with_suffix(".ps1")
    try:
        ps_file.write_text(_WINRT_OCR_PS, encoding="utf-8-sig")
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        res = subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                str(ps_file),
                "-ImgPath",
                str(img_path),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="ignore",
            timeout=timeout_s,
            creationflags=creation_flags,
        )
        if res.returncode != 0:
            return []
        return [ln.strip() for ln in (res.stdout or "").splitlines() if ln.strip()]
    except Exception:
        return []
    finally:
        try:
            ps_file.unlink(missing_ok=True)
        except Exception:
            pass


def close_window_gracefully(hwnd: int) -> bool:
    if sys.platform != "win32" or not hwnd:
        return False
    try:
        WM_CLOSE = 0x0010
        return bool(ctypes.windll.user32.PostMessageW(int(hwnd), WM_CLOSE, 0, 0))
    except Exception:
        return False


def _read_clipboard_text_win32() -> str:
    if sys.platform != "win32":
        return ""
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    user32.GetClipboardData.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    CF_UNICODETEXT = 13
    if not user32.IsClipboardFormatAvailable(CF_UNICODETEXT):
        return ""
    if not user32.OpenClipboard(None):
        return ""
    try:
        handle = user32.GetClipboardData(CF_UNICODETEXT)
        if not handle:
            return ""
        ptr = kernel32.GlobalLock(handle)
        if not ptr:
            return ""
        try:
            return ctypes.wstring_at(ptr) or ""
        finally:
            kernel32.GlobalUnlock(handle)
    except Exception:
        return ""
    finally:
        try:
            user32.CloseClipboard()
        except Exception:
            pass


# ----------------------------------------------------------------------
# Background Watcher Service
# ----------------------------------------------------------------------
class QQBridgeWatcher:
    """Background daemon watching for QQ Bilibili Mini-Program windows & optional clipboard Bilibili URLs."""

    def __init__(
        self,
        get_config: Callable[[], dict[str, Any]],
        resolve_title_up: Callable[[str, str], dict[str, Any]],
        is_bili_url: Callable[[str], bool],
        on_redirect: Callable[[str, str, str], None],
    ) -> None:
        self._get_config = get_config
        self._resolve_title_up = resolve_title_up
        self._is_bili_url = is_bili_url
        self._on_redirect = on_redirect
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        # Track handled miniapp windows / videos to prevent loops
        self._seen_hwnd_state: dict[int, dict[str, Any]] = {}
        self._last_clip_seq: int = -1
        self._last_clip_text: str = ""
        self._tmp_dir = Path(tempfile.gettempdir()) / "bilipc_qq_ocr"

    def start(self) -> None:
        if sys.platform != "win32":
            return
        if self._thread and self._thread.is_alive():
            return
        try:
            self._last_clip_seq = int(ctypes.windll.user32.GetClipboardSequenceNumber())
        except Exception:
            self._last_clip_seq = -1
        # Snapshot any already-open QQ Bilibili miniapp windows on startup?
        # Wait: if the user ALREADY has one open when launching BiliPC, let them trigger on fresh opens OR if they want?
        # Keeping existing pre-boot windows untouched prevents surprise hijacks on boot.
        for hwnd, _pid in find_qq_bilibili_miniapp_windows():
            self._seen_hwnd_state[hwnd] = {"status": "preexisting", "ts": time.time()}
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="QQBridgeWatcher", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                cfg = self._get_config() or {}
                if cfg.get("qq_miniapp_auto", True):
                    self._tick_qq_miniapp(auto_close=bool(cfg.get("qq_miniapp_auto_close", True)))
                if cfg.get("clipboard_auto", False):
                    self._tick_clipboard()
            except Exception:
                pass
            self._stop.wait(0.6)

    def _tick_clipboard(self) -> None:
        try:
            seq = int(ctypes.windll.user32.GetClipboardSequenceNumber())
        except Exception:
            return
        if seq == self._last_clip_seq:
            return
        self._last_clip_seq = seq
        txt = _read_clipboard_text_win32().strip()
        if not txt or len(txt) > 2000 or txt == self._last_clip_text:
            return
        self._last_clip_text = txt
        m_url = re.search(r"https?://[^\s\"'<>，。！？）】》]+", txt, re.IGNORECASE)
        cand = m_url.group(0).rstrip(".,;:!?)]}>，。！？）】》") if m_url else ""
        if cand and self._is_bili_url(cand):
            self._on_redirect(cand, cand, "clipboard")

    def _tick_qq_miniapp(self, auto_close: bool) -> None:
        wins = find_qq_bilibili_miniapp_windows()
        alive_hwnds = {h for h, _ in wins}
        # Clean up closed windows from state map
        for stale in list(self._seen_hwnd_state.keys()):
            if stale not in alive_hwnds:
                self._seen_hwnd_state.pop(stale, None)

        now = time.time()
        for hwnd, _pid in wins:
            st = self._seen_hwnd_state.get(hwnd)
            if st is None:
                # Newly opened QQ Bilibili miniapp window — wait ~0.45s for initial paint
                st = {"status": "pending", "first_ts": now, "attempts": 0, "last_key": ""}
                self._seen_hwnd_state[hwnd] = st
                continue
            if st["status"] in ("preexisting", "done", "gave_up"):
                continue
            if now - st.get("first_ts", now) < 0.45:
                continue
            if st["attempts"] >= 8:
                st["status"] = "gave_up"
                continue
            st["attempts"] += 1

            title, up_name = self._extract_miniapp_video_info(hwnd)
            if not title:
                continue

            key = f"{title.lower()}|{up_name.lower()}"
            if key == st.get("last_key"):
                continue
            st["last_key"] = key

            matched = self._resolve_title_up(title, up_name)
            if matched and matched.get("code") == 0 and isinstance(matched.get("data"), dict):
                d = matched["data"]
                bvid = str(d.get("bvid") or "").strip()
                aid = str(d.get("aid") or "").strip()
                target_url = f"https://www.bilibili.com/video/{bvid}" if bvid else (f"https://www.bilibili.com/video/av{aid}" if aid else "")
                if target_url:
                    st["status"] = "done"
                    raw_desc = f"QQ小程序: {title}" + (f" ({up_name})" if up_name else "")
                    self._on_redirect(raw_desc, target_url, "qq_miniapp")
                    if auto_close:
                        close_window_gracefully(hwnd)
                    return

    def _extract_miniapp_video_info(self, hwnd: int) -> tuple[str, str]:
        try:
            self._tmp_dir.mkdir(parents=True, exist_ok=True)
            img_path = self._tmp_dir / f"mini_{hwnd}_{int(time.time() * 1000)}.png"
            try:
                if not capture_window_middle_band(hwnd, img_path):
                    return "", ""
                lines = run_winrt_ocr_on_image(img_path)
                return parse_qq_miniapp_ocr_lines(lines)
            finally:
                try:
                    img_path.unlink(missing_ok=True)
                except Exception:
                    pass
        except Exception:
            return "", ""
