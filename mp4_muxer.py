"""Zero-dependency lossless MP4 muxer for Bilibili DASH (fMP4 / m4s) streams.

Uses system ffmpeg when available (`-c copy -movflags +faststart`), and falls back
to a pure-Python ISO/IEC 14496-12 fragmented MP4 muxer that combines video.m4s
and audio.m4s with zero transcoding and low memory overhead.
"""

from __future__ import annotations

import os
import shutil
import struct
import subprocess
from pathlib import Path
from typing import BinaryIO


def _iter_boxes_bytes(data: bytes | bytearray, start: int = 0, end: int | None = None):
    """Yield (box_type, box_start, header_size, box_end) for ISO-BMFF boxes in memory."""
    if end is None:
        end = len(data)
    pos = start
    while pos + 8 <= end:
        size = struct.unpack_from(">I", data, pos)[0]
        btype = bytes(data[pos + 4 : pos + 8])
        hdr = 8
        if size == 1:
            if pos + 16 > end:
                break
            size = struct.unpack_from(">Q", data, pos + 8)[0]
            hdr = 16
        elif size == 0:
            size = end - pos
        if size < hdr or pos + size > end:
            break
        yield btype, pos, hdr, pos + size
        pos += size


def _iter_boxes_file(f: BinaryIO, file_size: int):
    """Yield (box_type, box_start, header_size, box_size) for top-level boxes in a file."""
    pos = 0
    while pos + 8 <= file_size:
        f.seek(pos)
        head = f.read(16)
        if len(head) < 8:
            break
        size = struct.unpack_from(">I", head, 0)[0]
        btype = head[4:8]
        hdr = 8
        if size == 1:
            if len(head) < 16:
                break
            size = struct.unpack_from(">Q", head, 8)[0]
            hdr = 16
        elif size == 0:
            size = file_size - pos
        if size < hdr or pos + size > file_size:
            break
        yield btype, pos, hdr, size
        pos += size


def _make_box(btype: bytes, payload: bytes) -> bytes:
    total = 8 + len(payload)
    if total <= 0xFFFFFFFF:
        return struct.pack(">I", total) + btype + payload
    return struct.pack(">I", 1) + btype + struct.pack(">Q", 16 + len(payload)) + payload


def _parse_mvhd_info(mvhd_box: bytes) -> tuple[int, int]:
    """Return (timescale, duration) from an mvhd box."""
    for _, s, h, e in _iter_boxes_bytes(mvhd_box):
        p = s + h
        version = mvhd_box[p]
        if version == 1 and p + 36 <= e:
            timescale = struct.unpack_from(">I", mvhd_box, p + 20)[0]
            duration = struct.unpack_from(">Q", mvhd_box, p + 24)[0]
            return timescale or 1000, duration
        if version == 0 and p + 24 <= e:
            timescale = struct.unpack_from(">I", mvhd_box, p + 12)[0]
            duration = struct.unpack_from(">I", mvhd_box, p + 16)[0]
            return timescale or 1000, duration
    return 1000, 0


def _patch_mvhd(mvhd_box: bytes, duration_sec: float, next_track_id: int = 3) -> bytes:
    buf = bytearray(mvhd_box)
    for _, s, h, e in _iter_boxes_bytes(buf):
        p = s + h
        version = buf[p]
        if version == 1 and p + 112 <= e:
            ts = struct.unpack_from(">I", buf, p + 20)[0] or 1000
            if duration_sec > 0:
                struct.pack_into(">Q", buf, p + 24, int(round(duration_sec * ts)))
            struct.pack_into(">I", buf, p + 108, next_track_id)
        elif version == 0 and p + 100 <= e:
            ts = struct.unpack_from(">I", buf, p + 12)[0] or 1000
            if duration_sec > 0:
                struct.pack_into(">I", buf, p + 16, min(0xFFFFFFFF, int(round(duration_sec * ts))))
            struct.pack_into(">I", buf, p + 96, next_track_id)
        break
    return bytes(buf)


def _extract_trak_timescale(trak_box: bytes) -> int:
    for _, s, h, e in _iter_boxes_bytes(trak_box):
        for btype, cs, ch, ce in _iter_boxes_bytes(trak_box, s + h, e):
            if btype == b"mdia":
                for mb, ms, mh, me in _iter_boxes_bytes(trak_box, cs + ch, ce):
                    if mb == b"mdhd":
                        p = ms + mh
                        version = trak_box[p]
                        if version == 1 and p + 24 <= me:
                            return struct.unpack_from(">I", trak_box, p + 20)[0] or 1000
                        if version == 0 and p + 16 <= me:
                            return struct.unpack_from(">I", trak_box, p + 12)[0] or 1000
    return 1000


def _patch_trak_id(trak_box: bytes, new_track_id: int) -> bytes:
    buf = bytearray(trak_box)
    for _, s, h, e in _iter_boxes_bytes(buf):
        for btype, cs, ch, ce in _iter_boxes_bytes(buf, s + h, e):
            if btype == b"tkhd":
                p = cs + ch
                version = buf[p]
                id_off = p + (20 if version == 1 else 12)
                if id_off + 4 <= ce:
                    struct.pack_into(">I", buf, id_off, new_track_id)
                break
        break
    return bytes(buf)


def _patch_trex_id(trex_box: bytes, new_track_id: int) -> bytes:
    buf = bytearray(trex_box)
    for _, s, h, e in _iter_boxes_bytes(buf):
        p = s + h
        if p + 8 <= e:
            struct.pack_into(">I", buf, p + 4, new_track_id)
        break
    return bytes(buf)


def _parse_moov_parts(moov_box: bytes) -> dict[str, bytes]:
    parts: dict[str, bytes] = {}
    for _, s, h, e in _iter_boxes_bytes(moov_box):
        for btype, cs, ch, ce in _iter_boxes_bytes(moov_box, s + h, e):
            key = btype.decode("latin1")
            if key == "mvex":
                parts["mvex"] = moov_box[cs:ce]
                for mb, ms, mh, me in _iter_boxes_bytes(moov_box, cs + ch, ce):
                    mkey = mb.decode("latin1")
                    if mkey not in parts:
                        parts[mkey] = moov_box[ms:me]
            elif key not in parts:
                parts[key] = moov_box[cs:ce]
    return parts


def _inspect_moof_tfdt(moof_bytes: bytes, timescale: int) -> float:
    """Return the fragment's baseMediaDecodeTime in seconds (0.0 if absent)."""
    for _, s, h, e in _iter_boxes_bytes(moof_bytes):
        for btype, cs, ch, ce in _iter_boxes_bytes(moof_bytes, s + h, e):
            if btype == b"traf":
                for tb, ts, th, te in _iter_boxes_bytes(moof_bytes, cs + ch, ce):
                    if tb == b"tfdt":
                        p = ts + th
                        version = moof_bytes[p]
                        if version == 1 and p + 12 <= te:
                            val = struct.unpack_from(">Q", moof_bytes, p + 4)[0]
                            return val / float(timescale or 1000)
                        if version == 0 and p + 8 <= te:
                            val = struct.unpack_from(">I", moof_bytes, p + 4)[0]
                            return val / float(timescale or 1000)
    return 0.0


def _patch_moof(moof_bytes: bytes, seq_num: int, new_track_id: int | None = None) -> bytes:
    """Patch mfhd.sequence_number and (optionally) traf->tfhd.track_ID in place without changing box sizes."""
    buf = bytearray(moof_bytes)
    for _, s, h, e in _iter_boxes_bytes(buf):
        for btype, cs, ch, ce in _iter_boxes_bytes(buf, s + h, e):
            if btype == b"mfhd":
                p = cs + ch
                if p + 8 <= ce:
                    struct.pack_into(">I", buf, p + 4, seq_num)
            elif btype == b"traf" and new_track_id is not None:
                for tb, ts, th, te in _iter_boxes_bytes(buf, cs + ch, ce):
                    if tb == b"tfhd":
                        p = ts + th
                        if p + 8 <= te:
                            struct.pack_into(">I", buf, p + 4, new_track_id)
                        break
        break
    return bytes(buf)


def _scan_fmp4(path: Path) -> tuple[bytes, bytes, int, list[tuple[float, int, int, int, int]]]:
    """Scan an fMP4 file and return (ftyp, moov, timescale, [(pts_sec, moof_off, moof_len, mdat_off, mdat_len)])."""
    file_size = path.stat().st_size
    ftyp = b""
    moov = b""
    timescale = 1000
    frags: list[tuple[float, int, int, int, int]] = []
    pending_moof: tuple[float, int, int] | None = None

    with open(path, "rb") as f:
        for btype, pos, _hdr, size in _iter_boxes_file(f, file_size):
            if btype == b"ftyp" and not ftyp:
                f.seek(pos)
                ftyp = f.read(size)
            elif btype == b"moov" and not moov:
                f.seek(pos)
                moov = f.read(size)
                parts = _parse_moov_parts(moov)
                if "trak" in parts:
                    timescale = _extract_trak_timescale(parts["trak"])
            elif btype == b"moof":
                f.seek(pos)
                moof_data = f.read(size)
                pts = _inspect_moof_tfdt(moof_data, timescale)
                pending_moof = (pts, pos, size)
            elif btype == b"mdat" and pending_moof is not None:
                pts, m_off, m_len = pending_moof
                frags.append((pts, m_off, m_len, pos, size))
                pending_moof = None

    if not moov:
        raise ValueError(f"Invalid MP4/m4s file (missing moov): {path}")
    return ftyp, moov, timescale, frags


def _build_tfra(track_id: int, entries: list[tuple[int, int]]) -> bytes:
    """Build a version-1 Track Fragment Random Access (tfra) box for instant seeking."""
    # version=1 (64-bit time & moof_offset), flags=0, track_id, lengths=0 (1-byte traf/trun/sample indices), count
    payload = bytearray(struct.pack(">IIII", 0x01000000, track_id, 0, len(entries)))
    for time_val, moof_off in entries:
        payload.extend(struct.pack(">QQBBB", time_val, moof_off, 1, 1, 1))
    return _make_box(b"tfra", bytes(payload))


def _build_mfra(v_entries: list[tuple[int, int]], a_entries: list[tuple[int, int]]) -> bytes:
    """Build an ISO-BMFF Movie Fragment Random Access (mfra) box containing tfra + mfro."""
    body = bytearray()
    if v_entries:
        body.extend(_build_tfra(1, v_entries))
    if a_entries:
        body.extend(_build_tfra(2, a_entries))
    # mfro is always 16 bytes: 8-byte header + 4-byte version/flags + 4-byte mfra_size
    mfra_size = 8 + len(body) + 16
    mfro = _make_box(b"mfro", struct.pack(">II", 0, mfra_size))
    body.extend(mfro)
    return _make_box(b"mfra", bytes(body))


def _inspect_moof_tfdt_raw(moof_bytes: bytes) -> int:
    for _, s, h, e in _iter_boxes_bytes(moof_bytes):
        for btype, cs, ch, ce in _iter_boxes_bytes(moof_bytes, s + h, e):
            if btype == b"traf":
                for tb, ts, th, te in _iter_boxes_bytes(moof_bytes, cs + ch, ce):
                    if tb == b"tfdt":
                        p = ts + th
                        version = moof_bytes[p]
                        if version == 1 and p + 12 <= te:
                            return struct.unpack_from(">Q", moof_bytes, p + 4)[0]
                        if version == 0 and p + 8 <= te:
                            return struct.unpack_from(">I", moof_bytes, p + 4)[0]
    return 0


def mux_fmp4_pure(video_path: Path, audio_path: Path, output_path: Path) -> None:
    """Losslessly mux Bilibili DASH video.m4s + audio.m4s into a standard interleaved fMP4 with mfra seek index."""
    v_ftyp, v_moov, v_ts, v_frags = _scan_fmp4(video_path)
    _a_ftyp, a_moov, a_ts, a_frags = _scan_fmp4(audio_path)

    v_parts = _parse_moov_parts(v_moov)
    a_parts = _parse_moov_parts(a_moov)
    if "mvhd" not in v_parts or "trak" not in v_parts or "trak" not in a_parts:
        raise ValueError("Missing required mvhd/trak atoms in DASH streams")

    v_mvhd_ts, v_mvhd_dur = _parse_mvhd_info(v_parts["mvhd"])
    a_mvhd_ts, a_mvhd_dur = _parse_mvhd_info(a_parts.get("mvhd", v_parts["mvhd"]))
    dur_sec = max(
        v_mvhd_dur / float(v_mvhd_ts or 1000),
        a_mvhd_dur / float(a_mvhd_ts or 1000),
        v_frags[-1][0] if v_frags else 0.0,
        a_frags[-1][0] if a_frags else 0.0,
    )

    merged_mvhd = _patch_mvhd(v_parts["mvhd"], dur_sec, next_track_id=3)
    v_trak = _patch_trak_id(v_parts["trak"], 1)
    a_trak = _patch_trak_id(a_parts["trak"], 2)

    mvex_children = bytearray()
    if "mehd" in v_parts:
        mvex_children.extend(v_parts["mehd"])
    elif dur_sec > 0:
        mvex_children.extend(_make_box(b"mehd", struct.pack(">II", 0, min(0xFFFFFFFF, int(round(dur_sec * (v_mvhd_ts or 1000)))))))
    if "trex" in v_parts:
        mvex_children.extend(_patch_trex_id(v_parts["trex"], 1))
    else:
        mvex_children.extend(_make_box(b"trex", struct.pack(">I5I", 0, 1, 1, 0, 0, 0)))
    if "trex" in a_parts:
        mvex_children.extend(_patch_trex_id(a_parts["trex"], 2))
    else:
        mvex_children.extend(_make_box(b"trex", struct.pack(">I5I", 0, 2, 1, 0, 0, 0)))

    merged_mvex = _make_box(b"mvex", bytes(mvex_children))
    merged_moov = _make_box(b"moov", merged_mvhd + v_trak + a_trak + merged_mvex)

    # Standard compatible ftyp header
    ftyp_out = v_ftyp or _make_box(b"ftyp", b"iso5" + struct.pack(">I", 512) + b"iso5iso6mp41dash")

    # Interleave video and audio fragments chronologically by decode timestamp
    schedule: list[tuple[float, int, int, int, int, int]] = []
    for pts, moof_off, moof_len, mdat_off, mdat_len in v_frags:
        schedule.append((pts, 0, moof_off, moof_len, mdat_off, mdat_len))
    for pts, moof_off, moof_len, mdat_off, mdat_len in a_frags:
        schedule.append((pts, 1, moof_off, moof_len, mdat_off, mdat_len))
    schedule.sort(key=lambda item: (item[0], item[1]))

    tmp_out = output_path.with_suffix(output_path.suffix + ".mux.tmp")
    v_tfra: list[tuple[int, int]] = []
    a_tfra: list[tuple[int, int]] = []
    try:
        with open(video_path, "rb") as vf, open(audio_path, "rb") as af, open(tmp_out, "wb") as out:
            out.write(ftyp_out)
            out.write(merged_moov)
            for seq, (_pts, is_audio, moof_off, moof_len, mdat_off, mdat_len) in enumerate(schedule, start=1):
                out_moof_pos = out.tell()
                src = af if is_audio else vf
                src.seek(moof_off)
                moof_raw = src.read(moof_len)
                raw_tfdt = _inspect_moof_tfdt_raw(moof_raw)
                if is_audio:
                    a_tfra.append((raw_tfdt, out_moof_pos))
                else:
                    v_tfra.append((raw_tfdt, out_moof_pos))
                patched_moof = _patch_moof(moof_raw, seq_num=seq, new_track_id=(2 if is_audio else 1))
                out.write(patched_moof)
                src.seek(mdat_off)
                remaining = mdat_len
                while remaining > 0:
                    chunk = src.read(min(262144, remaining))
                    if not chunk:
                        break
                    out.write(chunk)
                    remaining -= len(chunk)
            if v_tfra or a_tfra:
                out.write(_build_mfra(v_tfra, a_tfra))
        os.replace(tmp_out, output_path)
    except Exception:
        try:
            if tmp_out.exists():
                tmp_out.unlink()
        except OSError:
            pass
        raise


def find_ffmpeg() -> str:
    return shutil.which("ffmpeg") or ""


def mux_dash_to_mp4(video_path: Path, audio_path: Path, output_path: Path) -> str:
    """Mux DASH video + audio tracks into an MP4 file. Returns engine used ('ffmpeg' or 'builtin')."""
    ffmpeg_bin = find_ffmpeg()
    if ffmpeg_bin:
        tmp_out = output_path.with_suffix(".ffmpeg.mp4")
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            proc = subprocess.run(
                [
                    ffmpeg_bin,
                    "-y",
                    "-loglevel",
                    "error",
                    "-i",
                    str(video_path),
                    "-i",
                    str(audio_path),
                    "-c",
                    "copy",
                    "-movflags",
                    "+faststart",
                    str(tmp_out),
                ],
                capture_output=True,
                timeout=300,
                creationflags=creation_flags,
            )
            if proc.returncode == 0 and tmp_out.exists() and tmp_out.stat().st_size > 0:
                os.replace(tmp_out, output_path)
                return "ffmpeg"
        except Exception:
            pass
        finally:
            try:
                if tmp_out.exists():
                    tmp_out.unlink()
            except OSError:
                pass

    mux_fmp4_pure(video_path, audio_path, output_path)
    return "builtin"
