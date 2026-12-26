"""Comment translation (multi-engine failover + LRU cache) & persistent video blocklist."""

from __future__ import annotations

import ctypes
import hashlib
import html
import io
import json
import os
import re
import struct
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import requests
from requests.adapters import HTTPAdapter

_EMOTE_RE = re.compile(r"\[[^\[\]\n]{1,28}\]")
_URL_RE = re.compile(r"https?://\S+")
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_FOREIGN_SCRIPT_RE = re.compile(r"[\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f\u0370-\u03ff]")
_LATIN_WORD_RE = re.compile(r"[A-Za-z]{2,}")

_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)


_TOKEN_SPLIT_RE = re.compile(r"(https?://\S+|\[[^\[\]\n]{1,28}\])")


class CommentTranslator:
    """Fast domestic-direct comment translator with multi-engine failover & emote preservation."""

    def __init__(self, use_system_proxy: bool = False) -> None:
        self._lock = threading.Lock()
        self._cache: OrderedDict[tuple[str, str], dict[str, Any]] = OrderedDict()
        self._cache_max = 600

        adapter = HTTPAdapter(pool_connections=8, pool_maxsize=16)
        self._direct = requests.Session()
        self._direct.trust_env = False
        self._direct.mount("https://", adapter)
        self._direct.mount("http://", adapter)

        self._proxy = requests.Session()
        self._proxy.trust_env = True
        self._proxy.mount("https://", HTTPAdapter(pool_connections=4, pool_maxsize=8))
        self._proxy.mount("http://", HTTPAdapter(pool_connections=4, pool_maxsize=8))
        self._use_system_proxy = use_system_proxy

    @staticmethod
    def _split_translatable(text: str) -> tuple[list[tuple[bool, str]], list[str]]:
        """Split text into protected tokens (emotes/URLs) and translatable prose chunks (no placeholders)."""
        parts: list[tuple[bool, str]] = []
        prose: list[str] = []
        for seg in _TOKEN_SPLIT_RE.split(text):
            if not seg:
                continue
            if _TOKEN_SPLIT_RE.fullmatch(seg):
                parts.append((True, seg))
            else:
                parts.append((False, seg))
                if seg.strip():
                    prose.append(seg)
        return parts, prose

    @staticmethod
    def _reassemble(parts: list[tuple[bool, str]], translated_chunks: list[str]) -> str:
        out: list[str] = []
        t_idx = 0
        for is_tok, seg in parts:
            if is_tok or not seg.strip():
                out.append(seg)
            else:
                if t_idx < len(translated_chunks):
                    lead = seg[: len(seg) - len(seg.lstrip())]
                    trail = seg[len(seg.rstrip()) :]
                    out.append(lead + translated_chunks[t_idx].strip() + trail)
                    t_idx += 1
                else:
                    out.append(seg)
        return "".join(out).strip()

    def _translate_plain(self, plain: str, tgt: str) -> tuple[str, str]:
        translated = ""
        engine = ""

        # Youdao AUTO handles both foreign -> Chinese AND Chinese -> English directly in ~40-120ms!
        if tgt.lower().startswith(("zh", "en")):
            try:
                translated = self._translate_youdao(plain)
                if translated:
                    engine = "youdao"
            except Exception:
                translated = ""

        if not translated:
            translated = self._translate_google(plain, tgt)
            if translated:
                engine = "google"

        if not translated and not tgt.lower().startswith(("zh", "en")):
            try:
                translated = self._translate_youdao(plain)
                if translated:
                    engine = "youdao"
            except Exception:
                translated = ""

        if not translated:
            try:
                translated = self._translate_mymemory(plain, tgt)
                if translated:
                    engine = "mymemory"
            except Exception:
                translated = ""

        return translated, engine

    def _translate_youdao(self, text: str) -> str:
        resp = self._direct.post(
            "https://m.youdao.com/translate",
            headers={"User-Agent": _UA, "Referer": "https://m.youdao.com/translate"},
            data={"inputtext": text, "type": "AUTO"},
            timeout=(3.0, 5.0),
        )
        if resp.status_code != 200:
            return ""
        m = re.search(r'<ul id="translateResult">(.*?)</ul>', resp.text, re.S)
        if not m:
            return ""
        items = re.findall(r"<li>(.*?)</li>", m.group(1), re.S)
        lines = [html.unescape(re.sub(r"<[^>]+>", "", ln)).strip() for ln in items]
        return "\n".join(ln for ln in lines if ln).strip()

    def _translate_google(self, text: str, target: str) -> str:
        sessions = [self._proxy, self._direct] if self._use_system_proxy else [self._direct, self._proxy]
        for sess in sessions:
            try:
                resp = sess.get(
                    "https://translate.googleapis.com/translate_a/single",
                    headers={"User-Agent": _UA},
                    params={"client": "gtx", "sl": "auto", "tl": target, "dt": "t", "q": text},
                    timeout=(2.5, 5.0),
                )
                if resp.status_code != 200:
                    continue
                data = resp.json()
                if isinstance(data, list) and data and isinstance(data[0], list):
                    parts = [str(seg[0]) for seg in data[0] if isinstance(seg, list) and seg and seg[0]]
                    joined = "".join(parts).strip()
                    if joined:
                        return joined
            except Exception:
                continue
        return ""

    def _translate_mymemory(self, text: str, target: str) -> str:
        if len(text) > 450:
            return ""
        # Guess source pair roughly so MyMemory doesn't reject 'auto'
        src = "en"
        if re.search(r"[\u3040-\u30ff]", text):
            src = "ja"
        elif re.search(r"[\uac00-\ud7af]", text):
            src = "ko"
        elif re.search(r"[\u0400-\u04ff]", text):
            src = "ru"
        resp = self._direct.get(
            "https://api.mymemory.translated.net/get",
            headers={"User-Agent": _UA},
            params={"q": text, "langpair": f"{src}|{target}"},
            timeout=(3.0, 6.0),
        )
        if resp.status_code != 200:
            return ""
        data = resp.json()
        tr = str((data.get("responseData") or {}).get("translatedText") or "").strip()
        if tr and not tr.upper().startswith("MYMEMORY WARNING"):
            return html.unescape(tr)
        return ""

    def translate(self, text: str, target: str = "zh-CN") -> dict[str, Any]:
        raw = str(text or "").strip()
        if not raw:
            return {"code": -400, "message": "缺少待翻译文本"}
        if len(raw) > 2000:
            raw = raw[:2000]
        tgt = (target or "zh-CN").strip() or "zh-CN"

        cache_key = (raw, tgt)
        with self._lock:
            cached = self._cache.get(cache_key)
            if cached is not None:
                self._cache.move_to_end(cache_key)
                return {"code": 0, "data": dict(cached)}

        parts, prose = self._split_translatable(raw)
        if not prose:
            return {"code": 0, "data": {"translated": raw, "engine": "noop"}}

        if len(prose) == 1:
            translated_one, engine = self._translate_plain(prose[0].strip(), tgt)
            if not translated_one:
                return {"code": -502, "message": "翻译服务暂时不可用，请稍后重试"}
            final_text = self._reassemble(parts, [translated_one])
        else:
            # Translate each prose segment cleanly so emotes/URLs between segments stay intact
            translated_chunks: list[str] = []
            engine = ""
            for seg in prose:
                tr_seg, eng = self._translate_plain(seg.strip(), tgt)
                if not tr_seg:
                    return {"code": -502, "message": "翻译服务暂时不可用，请稍后重试"}
                translated_chunks.append(tr_seg)
                engine = engine or eng
            final_text = self._reassemble(parts, translated_chunks)

        result = {"translated": final_text, "engine": engine}
        with self._lock:
            self._cache[cache_key] = result
            if len(self._cache) > self._cache_max:
                self._cache.popitem(last=False)
        return {"code": 0, "data": dict(result)}

    def translate_batch(self, texts: list[str], target: str = "zh-CN") -> dict[str, Any]:
        cleaned = [str(t or "").strip()[:1200] for t in (texts or [])[:24]]
        if not cleaned:
            return {"code": 0, "data": {"items": []}}
        with ThreadPoolExecutor(max_workers=min(6, len(cleaned))) as pool:
            futs = [pool.submit(self.translate, t, target) for t in cleaned]
            items = []
            for orig, fut in zip(cleaned, futs):
                try:
                    res = fut.result(timeout=10)
                    if res.get("code") == 0 and res.get("data"):
                        items.append({"ok": True, "translated": res["data"]["translated"], "engine": res["data"]["engine"]})
                    else:
                        items.append({"ok": False, "translated": orig, "error": res.get("message", "翻译失败")})
                except Exception as e:
                    items.append({"ok": False, "translated": orig, "error": str(e)})
        return {"code": 0, "data": {"items": items}}


class BlocklistManager:
    """Persistent local blocklist for videos (aid), UP creators (mid), and tags/keywords."""

    def __init__(self, root_dir: Path) -> None:
        self.file_path = root_dir / "blocklist.json"
        self._lock = threading.Lock()
        self._videos: list[dict[str, Any]] = []
        self._ups: list[dict[str, Any]] = []
        self._tags: list[dict[str, Any]] = []
        self._aid_set: set[str] = set()
        self._mid_set: set[str] = set()
        self._tag_set: set[str] = set()
        self._load()

    def _rebuild_sets_locked(self) -> None:
        self._aid_set = {str(x.get("aid") or "").strip() for x in self._videos if x.get("aid")}
        self._mid_set = {str(x.get("mid") or "").strip() for x in self._ups if x.get("mid")}
        self._tag_set = {str(x.get("tag") or "").strip().lower() for x in self._tags if x.get("tag")}

    def _load(self) -> None:
        try:
            raw = json.loads(self.file_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                self._videos = [x for x in (raw.get("videos") or []) if isinstance(x, dict) and x.get("aid")][:400]
                self._ups = [x for x in (raw.get("ups") or []) if isinstance(x, dict) and x.get("mid")][:300]
                self._tags = [x for x in (raw.get("tags") or []) if isinstance(x, dict) and x.get("tag")][:200]
                self._rebuild_sets_locked()
        except (OSError, ValueError):
            self._videos, self._ups, self._tags = [], [], []
            self._rebuild_sets_locked()

    def _save_locked(self) -> None:
        try:
            payload = {
                "videos": self._videos[:400],
                "ups": self._ups[:300],
                "tags": self._tags[:200],
            }
            tmp = self.file_path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(self.file_path)
        except OSError:
            pass

    def get_all(self) -> dict[str, Any]:
        with self._lock:
            return {
                "code": 0,
                "data": {
                    "videos": list(self._videos),
                    "ups": list(self._ups),
                    "tags": list(self._tags),
                },
            }

    def add(self, kind: str, **kwargs: Any) -> dict[str, Any]:
        k = str(kind or "").strip().lower()
        now = int(time.time())
        with self._lock:
            if k == "video":
                aid = str(kwargs.get("aid") or "").strip()
                if not aid:
                    return {"code": -400, "message": "缺少视频 aid"}
                if aid not in self._aid_set:
                    self._videos.insert(0, {
                        "aid": aid,
                        "title": str(kwargs.get("title") or "")[:120],
                        "up_name": str(kwargs.get("up_name") or "")[:60],
                        "ts": now,
                    })
                    self._videos = self._videos[:400]
                    self._rebuild_sets_locked()
                    self._save_locked()
            elif k == "up":
                mid = str(kwargs.get("mid") or "").strip()
                if not mid or mid == "0":
                    return {"code": -400, "message": "缺少 UP 主 mid"}
                if mid not in self._mid_set:
                    self._ups.insert(0, {
                        "mid": mid,
                        "name": str(kwargs.get("name") or kwargs.get("up_name") or f"UP({mid})")[:60],
                        "ts": now,
                    })
                    self._ups = self._ups[:300]
                    self._rebuild_sets_locked()
                    self._save_locked()
            elif k == "tag":
                tag = str(kwargs.get("tag") or "").strip()
                if not tag:
                    return {"code": -400, "message": "标签/关键词不能为空"}
                if tag.lower() not in self._tag_set:
                    self._tags.insert(0, {"tag": tag[:50], "ts": now})
                    self._tags = self._tags[:200]
                    self._rebuild_sets_locked()
                    self._save_locked()
            else:
                return {"code": -400, "message": "不支持的屏蔽类型"}
        return self.get_all()

    def remove(self, kind: str, target_id: str) -> dict[str, Any]:
        k = str(kind or "").strip().lower()
        val = str(target_id or "").strip()
        with self._lock:
            if k == "video":
                self._videos = [x for x in self._videos if str(x.get("aid")) != val]
            elif k == "up":
                self._ups = [x for x in self._ups if str(x.get("mid")) != val]
            elif k == "tag":
                self._tags = [x for x in self._tags if str(x.get("tag")).lower() != val.lower()]
            else:
                return {"code": -400, "message": "不支持的屏蔽类型"}
            self._rebuild_sets_locked()
            self._save_locked()
        return self.get_all()

    def clear(self, kind: str = "all") -> dict[str, Any]:
        k = str(kind or "all").strip().lower()
        with self._lock:
            if k in ("all", "video"):
                self._videos = []
            if k in ("all", "up"):
                self._ups = []
            if k in ("all", "tag"):
                self._tags = []
            self._rebuild_sets_locked()
            self._save_locked()
        return self.get_all()

    def is_blocked(self, item: dict[str, Any]) -> bool:
        if not isinstance(item, dict):
            return False
        with self._lock:
            if not (self._aid_set or self._mid_set or self._tag_set):
                return False
            aids = self._aid_set
            mids = self._mid_set
            tags = self._tag_set

        aid = str(item.get("aid") or "").strip()
        if aid and aid in aids:
            return True

        mid = str(item.get("up_id") or (item.get("owner") or {}).get("mid") or "").strip()
        if mid and mid in mids:
            return True

        if tags:
            haystack_parts = [
                str(item.get("title") or ""),
                str(item.get("tname") or ""),
                str(item.get("rcmd_reason") or ""),
                str(item.get("up_name") or (item.get("owner") or {}).get("name") or ""),
            ]
            for tg in item.get("tags") or []:
                if isinstance(tg, dict):
                    haystack_parts.append(str(tg.get("tag_name") or ""))
                elif isinstance(tg, str):
                    haystack_parts.append(tg)
            haystack = " ".join(haystack_parts).lower()
            for kw in tags:
                if kw and kw in haystack:
                    return True
        return False

    def filter_items(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not items:
            return items
        with self._lock:
            if not (self._aid_set or self._mid_set or self._tag_set):
                return items
        return [it for it in items if not self.is_blocked(it)]


# ----------------------------------------------------------------------
# Windows Native Clipboard Image / Animated GIF Copy (CF_HDROP + CF_DIB)
# ----------------------------------------------------------------------
_CF_DIB = 8
_CF_HDROP = 15
_GMEM_MOVEABLE = 0x0002
_GMEM_ZEROINIT = 0x0040
_CLIPBOARD_LOCK = threading.Lock()


def _detect_and_prepare_image(data: bytes, content_type: str, raw_url: str) -> tuple[bytes, str, bool, bytes]:
    """Return (file_bytes, ext, is_animated, dib_bytes) for native clipboard copy.

    - Native GIFs keep their exact original bytes & animation frames (dib_bytes empty so QQ/WeChat paste as animated GIF).
    - Animated WebP/APNG are converted via Pillow to standard looping .gif so QQ/WeChat play them seamlessly.
    - Static images produce both a clean file (PNG/JPG) and CF_DIB bytes for universal paste compatibility.
    """
    is_gif_magic = len(data) >= 6 and data[:6] in (b"GIF87a", b"GIF89a")
    if is_gif_magic:
        return data, "gif", True, b""

    low_ct = (content_type or "").lower()
    low_u = (raw_url or "").lower().split("?", 1)[0]
    ext = "png"
    if "jpeg" in low_ct or "jpg" in low_ct or low_u.endswith((".jpg", ".jpeg")):
        ext = "jpg"
    elif "webp" in low_ct or low_u.endswith(".webp"):
        ext = "webp"
    elif "gif" in low_ct or low_u.endswith(".gif"):
        return data, "gif", True, b""

    try:
        from PIL import Image, ImageSequence

        with Image.open(io.BytesIO(data)) as im:
            n_frames = int(getattr(im, "n_frames", 1) or 1)
            if getattr(im, "is_animated", False) and n_frames > 1:
                frames = []
                durations = []
                for frame in ImageSequence.Iterator(im):
                    durations.append(int(frame.info.get("duration", im.info.get("duration", 80)) or 80))
                    frames.append(frame.convert("RGBA"))
                out_gif = io.BytesIO()
                frames[0].save(
                    out_gif,
                    format="GIF",
                    save_all=True,
                    append_images=frames[1:],
                    duration=durations,
                    loop=int(im.info.get("loop", 0) or 0),
                    disposal=2,
                )
                return out_gif.getvalue(), "gif", True, b""

            # Static image: build CF_DIB (BMP minus 14-byte file header) and PNG/JPG file
            bmp_buf = io.BytesIO()
            rgb = im.convert("RGB")
            rgb.save(bmp_buf, format="BMP")
            dib_bytes = bmp_buf.getvalue()[14:]
            if ext == "webp":
                png_buf = io.BytesIO()
                im.convert("RGBA").save(png_buf, format="PNG")
                return png_buf.getvalue(), "png", False, dib_bytes
            return data, ext, False, dib_bytes
    except Exception:
        return data, ext, False, b""


def _win32_alloc_global(payload: bytes) -> int:
    kernel32 = ctypes.windll.kernel32
    kernel32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalUnlock.restype = ctypes.c_int

    hmem = kernel32.GlobalAlloc(_GMEM_MOVEABLE | _GMEM_ZEROINIT, len(payload))
    if not hmem:
        raise OSError("GlobalAlloc failed")
    ptr = kernel32.GlobalLock(hmem)
    if not ptr:
        kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
        kernel32.GlobalFree(hmem)
        raise OSError("GlobalLock failed")
    try:
        ctypes.memmove(ptr, payload, len(payload))
    finally:
        kernel32.GlobalUnlock(hmem)
    return hmem


def set_windows_clipboard_image(file_path: Path, is_animated: bool, dib_bytes: bytes = b"") -> None:
    """Write image/GIF file to Windows clipboard via CF_HDROP (+ CF_DIB for static images only)."""
    if os.name != "nt":
        raise OSError("仅支持在 Windows 上调用原生剪贴板")
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    user32.OpenClipboard.argtypes = [ctypes.c_void_p]
    user32.OpenClipboard.restype = ctypes.c_int
    user32.EmptyClipboard.argtypes = []
    user32.EmptyClipboard.restype = ctypes.c_int
    user32.SetClipboardData.argtypes = [ctypes.c_uint, ctypes.c_void_p]
    user32.SetClipboardData.restype = ctypes.c_void_p
    user32.CloseClipboard.argtypes = []
    user32.CloseClipboard.restype = ctypes.c_int
    user32.RegisterClipboardFormatW.argtypes = [ctypes.c_wchar_p]
    user32.RegisterClipboardFormatW.restype = ctypes.c_uint
    kernel32.GlobalFree.argtypes = [ctypes.c_void_p]

    abs_path = str(file_path.resolve())
    # DROPFILES struct (20 bytes): DWORD pFiles, POINT pt(2*LONG), BOOL fNC, BOOL fWide=1
    drop_payload = struct.pack("<IiiII", 20, 0, 0, 0, 1) + abs_path.encode("utf-16-le") + b"\x00\x00\x00\x00"
    drop_effect_fmt = user32.RegisterClipboardFormatW("Preferred DropEffect")
    drop_effect_payload = struct.pack("<I", 1)  # DROPEFFECT_COPY

    with _CLIPBOARD_LOCK:
        opened = False
        for _ in range(8):
            if user32.OpenClipboard(None):
                opened = True
                break
            time.sleep(0.025)
        if not opened:
            raise OSError("无法打开系统剪贴板，请稍后重试")
        try:
            user32.EmptyClipboard()

            # For animated GIFs, provide CF_HDROP ONLY (no static CF_DIB) so QQ/WeChat/browsers paste as live animated GIF.
            h_drop = _win32_alloc_global(drop_payload)
            if not user32.SetClipboardData(_CF_HDROP, h_drop):
                kernel32.GlobalFree(h_drop)
                raise OSError("写入文件剪贴板失败")

            if drop_effect_fmt:
                h_eff = _win32_alloc_global(drop_effect_payload)
                if not user32.SetClipboardData(drop_effect_fmt, h_eff):
                    kernel32.GlobalFree(h_eff)

            if (not is_animated) and dib_bytes:
                h_dib = _win32_alloc_global(dib_bytes)
                if not user32.SetClipboardData(_CF_DIB, h_dib):
                    kernel32.GlobalFree(h_dib)
        finally:
            user32.CloseClipboard()


def copy_image_bytes_to_clipboard(
    data: bytes,
    content_type: str,
    raw_url: str,
    cache_dir: Path,
) -> dict[str, Any]:
    """Save image/GIF into local clip cache and place it onto Windows clipboard."""
    file_bytes, ext, is_animated, dib_bytes = _detect_and_prepare_image(data, content_type, raw_url)
    cache_dir.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(file_bytes).hexdigest()[:16]
    fname = f"BiliPC_{digest}.{ext}"
    target = cache_dir / fname
    if not target.exists() or target.stat().st_size != len(file_bytes):
        target.write_bytes(file_bytes)
    else:
        try:
            target.touch()
        except OSError:
            pass

    set_windows_clipboard_image(target, is_animated=is_animated, dib_bytes=dib_bytes)

    # Keep clipboard cache clean (max 24 recent files)
    try:
        files = sorted(
            (p for p in cache_dir.iterdir() if p.is_file()),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for old in files[24:]:
            try:
                old.unlink()
            except OSError:
                pass
    except OSError:
        pass

    return {
        "filename": fname,
        "path": str(target),
        "ext": ext,
        "is_animated": is_animated,
        "size": len(file_bytes),
    }
