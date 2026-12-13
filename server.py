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

IMG_CACHE: OrderedDict[str, tuple[str, bytes]] = OrderedDict()
IMG_CACHE_LOCK = threading.Lock()
IMG_CACHE_MAX = 180

# Prefix byte cache for preloaded short-video tracks: url -> (total_size, ctype, prefix_bytes)
SEG_PREFIX_CACHE: OrderedDict[str, tuple[int, str, bytes]] = OrderedDict()
SEG_CACHE_LOCK = threading.Lock()
SEG_CACHE_MAX = 20

# Dynamic circuit-breaker for slow/dead CDN hosts: host -> expire_ts
BAD_CDN_HOSTS: dict[str, float] = {}
BAD_CDN_LOCK = threading.Lock()

# Window lifecycle tracking (survives Edge process handoff on first launch)
LAST_ACTIVITY_TS: float = time.time()
CLIENT_CONNECTED: bool = False
CLIENT_CLOSED_EVENT = threading.Event()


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


def prefetch_media_prefix(url: str, max_bytes: int = 1572864) -> bool:
    if not url or not is_allowed_media_url(url):
        return False
    with SEG_CACHE_LOCK:
        if url in SEG_PREFIX_CACHE:
            SEG_PREFIX_CACHE.move_to_end(url)
            return True
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": WEB_UA,
            "Referer": "https://www.bilibili.com/",
            "Origin": "https://www.bilibili.com",
            "Range": f"bytes=0-{max_bytes - 1}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=12, context=MEDIA_SSL_CTX) as resp:
            data = resp.read()
            ctype = resp.headers.get("Content-Type") or "application/octet-stream"
            cr = resp.headers.get("Content-Range") or ""
            total = len(data)
            if "/" in cr:
                try:
                    total = int(cr.split("/", 1)[1])
                except Exception:
                    pass
            if data:
                with SEG_CACHE_LOCK:
                    SEG_PREFIX_CACHE[url] = (total, ctype, data)
                    if len(SEG_PREFIX_CACHE) > SEG_CACHE_MAX:
                        SEG_PREFIX_CACHE.popitem(last=False)
                return True
    except Exception:
        pass
    return False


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
                    req_end = (total - 1) if end is None else min(end, total - 1)
                    if start <= req_end < len(buf):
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
                            pass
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
        }
        range_hdr = self.headers.get("Range")
        if range_hdr:
            headers["Range"] = range_hdr

        resp = None
        first_chunk = b""
        last_err: Exception | None = None
        ordered_urls = sort_by_health(urls) if is_video else urls

        # Auto-failover: verify connection AND first data chunk BEFORE sending headers to client!
        for idx, cand_url in enumerate(ordered_urls):
            req = urllib.request.Request(cand_url, headers=headers)
            per_timeout = 2.8 if (is_video and idx < len(ordered_urls) - 1) else 10.0
            try:
                cand_resp = urllib.request.urlopen(req, timeout=per_timeout, context=MEDIA_SSL_CTX)
                if is_video:
                    chunk0 = cand_resp.read(65536)
                    if not chunk0:
                        try:
                            cand_resp.close()
                        except Exception:
                            pass
                        mark_bad_host(cand_url)
                        last_err = RuntimeError("Empty first chunk from CDN")
                        continue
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
                data = resp.read()
                ctype = resp.headers.get("Content-Type") or "image/jpeg"
                if len(data) <= 2 * 1024 * 1024:
                    with IMG_CACHE_LOCK:
                        IMG_CACHE[primary_url] = (ctype, data)
                        if len(IMG_CACHE) > IMG_CACHE_MAX:
                            IMG_CACHE.popitem(last=False)
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "public, max-age=86400")
                self.end_headers()
                self.wfile.write(data)
                return

            status = getattr(resp, "status", 200)
            self.send_response(status)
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

            chunk_size = 262144
            while True:
                chunk = resp.read(chunk_size)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        finally:
            try:
                resp.close()
            except Exception:
                pass

    def _proxy_hls(self, url: str) -> None:
        if not url or not is_allowed_media_url(url):
            self.send_error(HTTPStatus.BAD_REQUEST, "Invalid HLS URL")
            return
        headers = {
            "User-Agent": WEB_UA,
            "Referer": "https://live.bilibili.com/",
            "Origin": "https://live.bilibili.com",
        }
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=15, context=MEDIA_SSL_CTX) as resp:
                text = resp.read().decode("utf-8", errors="replace")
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
                    },
                }
            )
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

        if path == "/api/search":
            keyword = q("keyword", "").strip()
            page = int(q("page", "1") or 1)
            if not keyword:
                self._send_json({"code": 0, "data": {"items": []}})
                return
            self._send_json(client.search_videos(keyword=keyword, page=page))
            return

        if path == "/api/video":
            aid = q("aid", "")
            bvid = q("bvid", "")
            self._send_json(client.get_video_detail(aid=aid, bvid=bvid))
            return

        if path == "/api/playurl":
            aid = q("aid", "")
            cid = q("cid", "")
            qn = int(q("qn", "80") or 80)
            force_mp4 = q("force_mp4", "0") == "1"
            self._send_json(client.get_play_url(aid=aid, cid=cid, qn=qn, force_mp4=force_mp4))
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

        if path == "/api/watch_later":
            self._send_json(client.get_watch_later())
            return

        if path == "/api/history":
            self._send_json(client.get_history())
            return

        if path == "/api/danmaku":
            self._send_json(client.get_danmaku(cid=q("cid", "")))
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
            v_url = str(body.get("video_url", ""))
            a_url = str(body.get("audio_url", ""))
            if v_url:
                threading.Thread(
                    target=prefetch_media_prefix, args=(v_url, 1572864), daemon=True
                ).start()
            if a_url:
                threading.Thread(
                    target=prefetch_media_prefix, args=(a_url, 262144), daemon=True
                ).start()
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
            )
            self._send_json(res)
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
    no_window = "--no-window" in sys.argv
    port = find_free_port(22330)
    server = ThreadingHTTPServer(("127.0.0.1", port), BiliRequestHandler)
    url = f"http://127.0.0.1:{port}"
    print(f"[BiliPC] 服务已启动: {url}", flush=True)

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
        profile_dir.mkdir(exist_ok=True)
        proc = subprocess.Popen(
            [
                edge,
                f"--app={url}",
                f"--user-data-dir={profile_dir}",
                "--window-size=1440,900",
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-background-mode",
                "--disable-features=msEdgeSidebarV2",
                "--new-window",
            ]
        )
        start_ts = time.time()
        try:
            while True:
                if CLIENT_CLOSED_EVENT.wait(timeout=1.0):
                    # Give a brief moment in case of page reload; if no new ping arrives, exit cleanly
                    time.sleep(1.2)
                    if time.time() - LAST_ACTIVITY_TS >= 1.1:
                        break
                    CLIENT_CLOSED_EVENT.clear()
                now = time.time()
                proc_alive = proc.poll() is None
                if CLIENT_CONNECTED:
                    # Exit if both Edge stub exited AND no heartbeat for 18 seconds
                    if (not proc_alive) and (now - LAST_ACTIVITY_TS > 18.0):
                        break
                else:
                    # Never connected after 25s and Edge process already exited
                    if (not proc_alive) and (now - start_ts > 25.0):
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
