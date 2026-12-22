"""Video download manager for BiliPC with multi-quality DASH lossless MP4 muxing."""

from __future__ import annotations

import json
import os
import re
import subprocess
import threading
import time
import urllib.parse
import uuid
from pathlib import Path
from typing import Any, Callable

import mp4_muxer

QN_LABELS: dict[int, str] = {
    127: "8K 超高清",
    126: "杜比视界",
    125: "HDR 真彩",
    120: "4K 超清",
    116: "1080P 60帧",
    112: "1080P 高码率",
    80: "1080P 高清",
    74: "720P 60帧",
    64: "720P 高清",
    32: "480P 清晰",
    16: "360P 流畅",
}

_WIN_RESERVED = {
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


def sanitize_filename(name: str, max_len: int = 80) -> str:
    text = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", str(name or "")).strip()
    text = re.sub(r"\s+", " ", text).strip(" .")
    if len(text) > max_len:
        text = text[:max_len].strip(" .")
    if not text or text.upper() in _WIN_RESERVED:
        text = "BiliPC_Video"
    return text


def unique_output_path(directory: Path, stem: str, ext: str) -> Path:
    candidate = directory / f"{stem}{ext}"
    if not candidate.exists():
        return candidate
    for idx in range(1, 1000):
        cand = directory / f"{stem} ({idx}){ext}"
        if not cand.exists():
            return cand
    return directory / f"{stem}_{int(time.time())}{ext}"


def default_download_dir() -> Path:
    home = Path.home()
    dl = home / "Downloads"
    if dl.exists():
        return dl / "BiliPC"
    return home / "BiliPC_Downloads"


class DownloadManager:
    """Thread-safe video download queue with progress tracking, history persistence & lossless muxing."""

    def __init__(
        self,
        root_dir: Path,
        client: Any,
        media_http_get: Callable[..., Any],
        sort_by_health: Callable[[list[str]], list[str]],
        mark_bad_host: Callable[..., None],
        web_ua: str,
    ) -> None:
        self.root_dir = root_dir
        self.config_file = root_dir / "download_config.json"
        self.history_file = root_dir / "downloads_history.json"
        self.client = client
        self.media_http_get = media_http_get
        self.sort_by_health = sort_by_health
        self.mark_bad_host = mark_bad_host
        self.web_ua = web_ua

        self._lock = threading.Lock()
        self._sem = threading.Semaphore(2)
        self._cancel_flags: dict[str, threading.Event] = {}
        self._tasks: list[dict[str, Any]] = []
        self._download_dir: Path = self._load_download_dir()
        self._load_history()

    def _load_download_dir(self) -> Path:
        try:
            data = json.loads(self.config_file.read_text(encoding="utf-8"))
            raw = str((data or {}).get("download_dir") or "").strip()
            if raw:
                p = Path(raw).expanduser()
                if p.is_absolute():
                    return p
        except (OSError, ValueError):
            pass
        return default_download_dir()

    def get_download_dir(self) -> str:
        with self._lock:
            return str(self._download_dir)

    def set_download_dir(self, path_str: str) -> dict[str, Any]:
        raw = str(path_str or "").strip()
        if not raw:
            return {"code": -400, "message": "下载目录不能为空"}
        try:
            p = Path(raw).expanduser().resolve()
            p.mkdir(parents=True, exist_ok=True)
            with self._lock:
                self._download_dir = p
                tmp = self.config_file.with_suffix(".json.tmp")
                tmp.write_text(json.dumps({"download_dir": str(p)}, ensure_ascii=False, indent=2), encoding="utf-8")
                tmp.replace(self.config_file)
            return {"code": 0, "data": {"download_dir": str(p)}}
        except Exception as e:
            return {"code": -500, "message": f"无法设置下载目录: {e}"}

    def choose_download_dir_dialog(self) -> dict[str, Any]:
        """Open native Windows folder picker via PowerShell (no tkinter dependency)."""
        if os.name != "nt":
            return {"code": -400, "message": "仅支持在 Windows 弹出原生文件夹选择器"}
        cur = self.get_download_dir()
        try:
            Path(cur).mkdir(parents=True, exist_ok=True)
        except OSError:
            pass
        ps_script = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$dlg = New-Object System.Windows.Forms.FolderBrowserDialog; "
            "$dlg.Description = '选择 BiliPC 视频保存目录'; "
            f"$dlg.SelectedPath = {json.dumps(cur)}; "
            "$dlg.ShowNewFolderButton = $true; "
            "$top = New-Object System.Windows.Forms.Form; $top.TopMost = $true; "
            "if ($dlg.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { "
            "  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
            "  Write-Output $dlg.SelectedPath "
            "}"
        )
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-STA", "-Command", ps_script],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=120,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            chosen = (proc.stdout or "").strip()
            if not chosen:
                return {"code": 0, "data": {"cancelled": True, "download_dir": cur}}
            return self.set_download_dir(chosen)
        except Exception as e:
            return {"code": -500, "message": f"打开目录选择器失败: {e}"}

    def _load_history(self) -> None:
        try:
            raw = json.loads(self.history_file.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                cleaned: list[dict[str, Any]] = []
                for item in raw[:100]:
                    if not isinstance(item, dict) or not item.get("id"):
                        continue
                    status = str(item.get("status") or "done")
                    if status in ("queued", "downloading", "muxing"):
                        status = "cancelled"
                        item["stage"] = "上次未完成"
                    item["status"] = status
                    item["speed_bps"] = 0
                    cleaned.append(item)
                self._tasks = cleaned
        except (OSError, ValueError):
            self._tasks = []

    def _save_history_locked(self) -> None:
        try:
            snap = [dict(t) for t in self._tasks[:100]]
            tmp = self.history_file.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(snap, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(self.history_file)
        except OSError:
            pass

    def get_options(self, aid: str, cid: str = "", ep_id: str = "") -> dict[str, Any]:
        if not aid and not ep_id:
            return {"code": -400, "message": "缺少视频标识"}
        res = self.client.get_play_url(
            aid=str(aid),
            cid=str(cid),
            qn=127,
            prefer_codecs="7,12,13",
            aqn=30280,
            ep_id=str(ep_id),
        )
        if res.get("code") != 0 or not res.get("data"):
            return {"code": res.get("code", -1), "message": res.get("message") or "获取画质列表失败"}
        d = res["data"]
        avail = d.get("available_qualities") or []
        accept_q = d.get("accept_quality") or []
        accept_desc = d.get("accept_description") or []
        desc_map = {int(q): str(desc) for q, desc in zip(accept_q, accept_desc)}
        if not avail and d.get("quality"):
            avail = [int(d["quality"])]
        options: list[dict[str, Any]] = []
        seen: set[int] = set()
        for q in sorted((int(x) for x in avail), reverse=True):
            if q in seen:
                continue
            seen.add(q)
            options.append({
                "qn": q,
                "label": desc_map.get(q) or QN_LABELS.get(q) or f"{q}P",
                "mode": "video",
            })
        has_audio = bool(d.get("mode") == "dash" and d.get("mpd_key"))
        return {
            "code": 0,
            "data": {
                "aid": str(d.get("aid") or aid),
                "cid": str(d.get("cid") or cid),
                "ep_id": str(d.get("ep_id") or ep_id),
                "default_qn": int(d.get("quality") or (options[0]["qn"] if options else 80)),
                "options": options,
                "supports_audio_only": has_audio,
                "download_dir": self.get_download_dir(),
                "mux_engine": "ffmpeg" if mp4_muxer.find_ffmpeg() else "builtin",
            },
        }

    def list_tasks(self) -> dict[str, Any]:
        with self._lock:
            items = []
            active_count = 0
            for t in self._tasks:
                row = dict(t)
                fp = row.get("file_path") or ""
                row["file_exists"] = bool(fp and os.path.exists(fp)) if row.get("status") == "done" else False
                if row.get("status") in ("queued", "downloading", "muxing"):
                    active_count += 1
                items.append(row)
            return {
                "code": 0,
                "data": {
                    "download_dir": str(self._download_dir),
                    "active_count": active_count,
                    "mux_engine": "ffmpeg" if mp4_muxer.find_ffmpeg() else "builtin",
                    "tasks": items,
                },
            }

    def start_download(self, payload: dict[str, Any]) -> dict[str, Any]:
        aid = str(payload.get("aid") or "").strip()
        cid = str(payload.get("cid") or "").strip()
        bvid = str(payload.get("bvid") or "").strip()
        ep_id = str(payload.get("ep_id") or "").strip()
        title = str(payload.get("title") or "").strip() or (bvid or f"av{aid}")
        cover = str(payload.get("cover") or "").strip()
        up_name = str(payload.get("up_name") or "").strip()
        mode = "audio" if str(payload.get("mode") or "video") == "audio" else "video"
        try:
            qn = int(payload.get("qn") or 80)
        except (TypeError, ValueError):
            qn = 80
        qn_label = "仅音频 (M4A)" if mode == "audio" else (str(payload.get("qn_label") or "").strip() or QN_LABELS.get(qn) or f"{qn}P")

        if not aid and not ep_id:
            return {"code": -400, "message": "缺少视频信息，无法开始下载"}

        task_id = uuid.uuid4().hex[:12]
        cancel_ev = threading.Event()
        task: dict[str, Any] = {
            "id": task_id,
            "aid": aid,
            "cid": cid,
            "bvid": bvid,
            "ep_id": ep_id,
            "title": title,
            "cover": cover,
            "up_name": up_name,
            "qn": qn,
            "qn_label": qn_label,
            "mode": mode,
            "status": "queued",  # queued | downloading | muxing | done | cancelled | error
            "stage": "排队等待中...",
            "downloaded": 0,
            "total": 0,
            "percent": 0,
            "speed_bps": 0,
            "file_path": "",
            "file_name": "",
            "mux_engine": "",
            "error": "",
            "created_at": int(time.time()),
            "finished_at": 0,
        }
        with self._lock:
            self._tasks.insert(0, task)
            self._cancel_flags[task_id] = cancel_ev
            if len(self._tasks) > 120:
                self._tasks = self._tasks[:120]
            self._save_history_locked()

        threading.Thread(target=self._run_task, args=(task_id, cancel_ev), daemon=True).start()
        return {"code": 0, "data": dict(task)}

    def cancel_task(self, task_id: str) -> dict[str, Any]:
        tid = str(task_id or "").strip()
        with self._lock:
            ev = self._cancel_flags.get(tid)
            if ev:
                ev.set()
            for t in self._tasks:
                if t["id"] == tid and t["status"] in ("queued", "downloading", "muxing"):
                    t["status"] = "cancelled"
                    t["stage"] = "已取消"
                    t["speed_bps"] = 0
                    self._save_history_locked()
                    return {"code": 0, "data": dict(t)}
        return {"code": 0, "data": {"id": tid}}

    def delete_task(self, task_id: str, delete_file: bool = False) -> dict[str, Any]:
        tid = str(task_id or "").strip()
        target_file = ""
        with self._lock:
            ev = self._cancel_flags.pop(tid, None)
            if ev:
                ev.set()
            kept = []
            for t in self._tasks:
                if t["id"] == tid:
                    target_file = str(t.get("file_path") or "")
                    continue
                kept.append(t)
            self._tasks = kept
            self._save_history_locked()
        if delete_file and target_file:
            try:
                p = Path(target_file)
                if p.exists() and p.is_file():
                    p.unlink()
            except OSError:
                pass
        return {"code": 0}

    def clear_finished(self) -> dict[str, Any]:
        with self._lock:
            self._tasks = [t for t in self._tasks if t["status"] in ("queued", "downloading", "muxing")]
            self._save_history_locked()
        return {"code": 0}

    def open_target(self, task_id: str = "", action: str = "folder") -> dict[str, Any]:
        if action == "dir":
            d = Path(self.get_download_dir())
            try:
                d.mkdir(parents=True, exist_ok=True)
                if os.name == "nt":
                    os.startfile(str(d))  # type: ignore[attr-defined]
                return {"code": 0}
            except Exception as e:
                return {"code": -500, "message": f"无法打开下载目录: {e}"}

        file_path = ""
        with self._lock:
            for t in self._tasks:
                if t["id"] == str(task_id or "").strip():
                    file_path = str(t.get("file_path") or "")
                    break
        if not file_path:
            return {"code": -404, "message": "未找到对应的下载文件记录"}
        p = Path(file_path)
        if not p.exists():
            return {"code": -404, "message": "本地文件已被移动或删除"}
        try:
            if os.name == "nt":
                if action == "file":
                    os.startfile(str(p))  # type: ignore[attr-defined]
                else:
                    subprocess.Popen(["explorer", "/select,", str(p)])
            return {"code": 0}
        except Exception as e:
            return {"code": -500, "message": f"打开失败: {e}"}

    def _update(self, task_id: str, persist: bool = False, **fields: Any) -> None:
        with self._lock:
            for t in self._tasks:
                if t["id"] == task_id:
                    t.update(fields)
                    break
            if persist:
                self._save_history_locked()

    def _get_task_copy(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            for t in self._tasks:
                if t["id"] == task_id:
                    return dict(t)
        return None

    def _download_track(
        self,
        urls: list[str],
        dest: Path,
        cancel_ev: threading.Event,
        on_progress: Callable[[int, int, int], None],
    ) -> int:
        """Download a single track with mirror failover and live progress callback(done, total, speed_bps)."""
        ordered = self.sort_by_health([u for u in urls if u])
        if not ordered:
            raise RuntimeError("没有可用的视频源地址")
        headers = {
            "User-Agent": self.web_ua,
            "Referer": "https://www.bilibili.com/",
            "Origin": "https://www.bilibili.com",
            "Accept-Encoding": "identity",
        }
        last_err: Exception | None = None
        for cand in ordered:
            if cancel_ev.is_set():
                raise InterruptedError("cancelled")
            resp = None
            try:
                resp = self.media_http_get(cand, headers=headers, timeout=(5.0, 25.0), stream=True)
                if resp.status_code >= 400:
                    if resp.status_code >= 500:
                        self.mark_bad_host(cand, ttl=180.0)
                    last_err = RuntimeError(f"CDN 返回 HTTP {resp.status_code}")
                    continue
                total = int(resp.headers.get("Content-Length") or 0)
                downloaded = 0
                last_tick = time.perf_counter()
                last_bytes = 0
                speed_bps = 0
                with open(dest, "wb") as f:
                    for chunk in resp.iter_content(chunk_size=131072):
                        if cancel_ev.is_set():
                            raise InterruptedError("cancelled")
                        if not chunk:
                            continue
                        f.write(chunk)
                        downloaded += len(chunk)
                        now = time.perf_counter()
                        dt = now - last_tick
                        if dt >= 0.25:
                            speed_bps = int((downloaded - last_bytes) / dt)
                            last_tick = now
                            last_bytes = downloaded
                            on_progress(downloaded, total, speed_bps)
                if downloaded <= 0:
                    self.mark_bad_host(cand, ttl=180.0)
                    last_err = RuntimeError("上游返回空数据")
                    continue
                if total > 0 and downloaded < total:
                    last_err = RuntimeError(f"下载不完整 ({downloaded}/{total})")
                    continue
                on_progress(downloaded, total or downloaded, speed_bps)
                return downloaded
            except InterruptedError:
                raise
            except Exception as e:
                self.mark_bad_host(cand, ttl=120.0)
                last_err = e
                continue
            finally:
                if resp is not None:
                    try:
                        resp.close()
                    except Exception:
                        pass
        raise RuntimeError(str(last_err or "下载失败"))

    def _run_task(self, task_id: str, cancel_ev: threading.Event) -> None:
        self._sem.acquire()
        temp_files: list[Path] = []
        try:
            if cancel_ev.is_set():
                self._update(task_id, persist=True, status="cancelled", stage="已取消", speed_bps=0)
                return
            snap = self._get_task_copy(task_id)
            if not snap or snap["status"] == "cancelled":
                return

            self._update(task_id, status="downloading", stage="正在解析下载地址...")
            # Prefer AVC -> HEVC -> AV1 and AAC 192K for maximum local player compatibility
            res = self.client.get_play_url(
                aid=snap["aid"],
                cid=snap["cid"],
                qn=int(snap["qn"]),
                prefer_codecs="7,12,13",
                aqn=30280,
                ep_id=snap["ep_id"],
            )
            if cancel_ev.is_set():
                raise InterruptedError("cancelled")
            if res.get("code") != 0 or not res.get("data"):
                raise RuntimeError(res.get("message") or "解析视频地址失败")
            play_data = res["data"]

            out_dir = Path(self.get_download_dir())
            out_dir.mkdir(parents=True, exist_ok=True)
            safe_title = sanitize_filename(snap["title"])
            actual_qn = int(play_data.get("quality") or snap["qn"])
            actual_label = "仅音频" if snap["mode"] == "audio" else (QN_LABELS.get(actual_qn) or snap["qn_label"] or f"{actual_qn}P")

            mpd_key = str(play_data.get("mpd_key") or "")
            is_dash = play_data.get("mode") == "dash" and bool(mpd_key)

            if snap["mode"] == "audio":
                audio_urls = []
                if mpd_key:
                    audio_urls = self.client.get_dash_track(mpd_key, "recog") or self.client.get_dash_track(mpd_key, "audio")
                if not audio_urls and play_data.get("audio_url"):
                    audio_urls = [play_data["audio_url"]]
                if not audio_urls:
                    raise RuntimeError("该视频未提供独立音频轨")
                final_path = unique_output_path(out_dir, f"{safe_title} [音频]", ".m4a")
                part_path = final_path.with_suffix(".m4a.part")
                temp_files.append(part_path)
                self._update(task_id, stage="正在下载音频...", qn_label="仅音频 (M4A)")

                def on_aud(done: int, tot: int, spd: int) -> None:
                    pct = min(99, int(done * 100 / tot)) if tot > 0 else 0
                    self._update(task_id, downloaded=done, total=tot, percent=pct, speed_bps=spd)

                size = self._download_track(audio_urls, part_path, cancel_ev, on_aud)
                os.replace(part_path, final_path)
                self._update(
                    task_id,
                    persist=True,
                    status="done",
                    stage="下载完成",
                    downloaded=size,
                    total=size,
                    percent=100,
                    speed_bps=0,
                    file_path=str(final_path),
                    file_name=final_path.name,
                    finished_at=int(time.time()),
                )
                return

            final_path = unique_output_path(out_dir, f"{safe_title} [{actual_label}]", ".mp4")
            self._update(task_id, qn=actual_qn, qn_label=actual_label)

            if is_dash:
                v_urls = self.client.get_dash_track(mpd_key, "video")
                a_urls = self.client.get_dash_track(mpd_key, "recog") or self.client.get_dash_track(mpd_key, "audio")
                if not v_urls or not a_urls:
                    raise RuntimeError("DASH 音视频轨不完整")

                v_part = out_dir / f".bilipc_{task_id}_v.m4s.part"
                a_part = out_dir / f".bilipc_{task_id}_a.m4s.part"
                temp_files.extend([v_part, a_part])

                self._update(task_id, stage="正在下载视频流...")

                def on_vid(done: int, tot: int, spd: int) -> None:
                    pct = min(84, int(done * 85 / tot)) if tot > 0 else 0
                    self._update(task_id, downloaded=done, total=tot, percent=pct, speed_bps=spd)

                v_size = self._download_track(v_urls, v_part, cancel_ev, on_vid)

                self._update(task_id, stage="正在下载音频流...", percent=85)

                def on_aud2(done: int, tot: int, spd: int) -> None:
                    pct = 85 + (min(10, int(done * 10 / tot)) if tot > 0 else 5)
                    self._update(task_id, downloaded=v_size + done, total=v_size + (tot or done), percent=pct, speed_bps=spd)

                a_size = self._download_track(a_urls, a_part, cancel_ev, on_aud2)

                if cancel_ev.is_set():
                    raise InterruptedError("cancelled")
                self._update(task_id, status="muxing", stage="正在无损合并音视频...", percent=96, speed_bps=0)
                engine = mp4_muxer.mux_dash_to_mp4(v_part, a_part, final_path)
                final_size = final_path.stat().st_size if final_path.exists() else (v_size + a_size)
                self._update(
                    task_id,
                    persist=True,
                    status="done",
                    stage="已完成" + (" (FFmpeg)" if engine == "ffmpeg" else " (无损合成)"),
                    downloaded=final_size,
                    total=final_size,
                    percent=100,
                    speed_bps=0,
                    file_path=str(final_path),
                    file_name=final_path.name,
                    mux_engine=engine,
                    finished_at=int(time.time()),
                )
            else:
                mp4_urls = self.client.get_dash_track(mpd_key, "video") if mpd_key else []
                if not mp4_urls and play_data.get("url"):
                    mp4_urls = [play_data["url"]]
                part_path = final_path.with_suffix(".mp4.part")
                temp_files.append(part_path)
                self._update(task_id, stage="正在下载 MP4 视频...")

                def on_mp4(done: int, tot: int, spd: int) -> None:
                    pct = min(99, int(done * 100 / tot)) if tot > 0 else 0
                    self._update(task_id, downloaded=done, total=tot, percent=pct, speed_bps=spd)

                size = self._download_track(mp4_urls, part_path, cancel_ev, on_mp4)
                os.replace(part_path, final_path)
                self._update(
                    task_id,
                    persist=True,
                    status="done",
                    stage="已完成",
                    downloaded=size,
                    total=size,
                    percent=100,
                    speed_bps=0,
                    file_path=str(final_path),
                    file_name=final_path.name,
                    mux_engine="direct",
                    finished_at=int(time.time()),
                )
        except InterruptedError:
            self._update(task_id, persist=True, status="cancelled", stage="已取消", speed_bps=0)
        except Exception as e:
            self._update(task_id, persist=True, status="error", stage="下载失败", error=str(e), speed_bps=0)
        finally:
            for tf in temp_files:
                try:
                    if tf.exists():
                        tf.unlink()
                except OSError:
                    pass
            with self._lock:
                self._cancel_flags.pop(task_id, None)
            self._sem.release()
