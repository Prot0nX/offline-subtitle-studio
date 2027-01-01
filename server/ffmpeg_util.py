"""Centralized FFmpeg/FFprobe discovery (system PATH + bundled imageio-ffmpeg fallback) and media probing."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

_DURATION_RE = re.compile(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)")
_VIDEO_STREAM_RE = re.compile(r"Stream\s+#\d+:\d+.*?\bVideo:\s*(.+)")
_AUDIO_STREAM_RE = re.compile(r"Stream\s+#\d+:\d+.*?\bAudio:")
_RES_RE = re.compile(r"(?:^|[\s,])(\d{2,5})x(\d{2,5})(?:[\s,\[]|$)")

_COMMON_FFMPEG_PATHS = (
    Path(r"C:\ffmpeg\bin\ffmpeg.exe"),
    Path(r"C:\ProgramData\chocolatey\bin\ffmpeg.exe"),
)


def find_ffmpeg_exe() -> str | None:
    """Resolve an executable FFmpeg binary from PATH, standard Windows dirs, or bundled imageio-ffmpeg."""
    found = shutil.which("ffmpeg")
    if found:
        return found
    for cand in _COMMON_FFMPEG_PATHS:
        if cand.is_file():
            return str(cand)
    try:
        import imageio_ffmpeg  # type: ignore

        bundled = imageio_ffmpeg.get_ffmpeg_exe()
        if bundled and Path(bundled).is_file():
            return str(bundled)
    except Exception:
        pass
    return None


def require_ffmpeg_exe() -> str:
    exe = find_ffmpeg_exe()
    if not exe:
        raise FileNotFoundError(
            "ابزار FFmpeg روی سیستم یا محیط مجازی یافت نشد. برای نصب خودکار دستور uv pip install imageio-ffmpeg را اجرا کنید."
        )
    return exe


def find_ffprobe_exe() -> str | None:
    found = shutil.which("ffprobe")
    if found:
        return found
    ff = find_ffmpeg_exe()
    if ff:
        p = Path(ff)
        sibling = p.with_name("ffprobe.exe" if p.suffix.lower() == ".exe" else "ffprobe")
        if sibling.is_file():
            return str(sibling)
    return None


def probe_media_info(media_path: Path, video_exts: set[str] | frozenset[str] = frozenset()) -> dict[str, Any]:
    """Probe duration, resolution, and audio/video presence via ffprobe or ffmpeg -i fallback."""
    p = Path(media_path)
    fallback_kind = "video" if p.suffix.lower() in video_exts else "audio"
    if not p.is_file():
        return {"kind": fallback_kind, "duration": 0.0, "width": 0, "height": 0, "hasAudio": True}

    ffprobe = find_ffprobe_exe()
    if ffprobe:
        proc = subprocess.run(
            [
                ffprobe,
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type,width,height",
                "-show_entries",
                "format=duration",
                "-of",
                "json",
                str(p),
            ],
            capture_output=True,
            text=True,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            data = json.loads(proc.stdout)
            streams = data.get("streams") or []
            vid = next((s for s in streams if s.get("codec_type") == "video"), None)
            has_audio = any(s.get("codec_type") == "audio" for s in streams)
            dur = float((data.get("format") or {}).get("duration") or 0.0)
            return {
                "kind": "video" if vid else "audio",
                "duration": round(dur, 3),
                "width": int((vid or {}).get("width") or 0),
                "height": int((vid or {}).get("height") or 0),
                "hasAudio": has_audio,
            }

    # Fallback: parse `ffmpeg -i <file>` banner output (works cleanly with bundled imageio-ffmpeg!)
    ffmpeg = find_ffmpeg_exe()
    if not ffmpeg:
        return {"kind": fallback_kind, "duration": 0.0, "width": 0, "height": 0, "hasAudio": True}

    proc = subprocess.run([ffmpeg, "-hide_banner", "-i", str(p)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    info = proc.stderr.decode("utf-8", errors="replace")

    dur = 0.0
    m_dur = _DURATION_RE.search(info)
    if m_dur:
        dur = int(m_dur.group(1)) * 3600 + int(m_dur.group(2)) * 60 + float(m_dur.group(3))

    width = 0
    height = 0
    has_video = False
    for m_v in _VIDEO_STREAM_RE.finditer(info):
        v_desc = m_v.group(1)
        if "attached pic" in v_desc.lower():
            continue
        has_video = True
        m_res = _RES_RE.search(v_desc)
        if m_res:
            width = int(m_res.group(1))
            height = int(m_res.group(2))
            break

    has_audio = bool(_AUDIO_STREAM_RE.search(info))
    kind = "video" if has_video else ("audio" if has_audio else fallback_kind)
    return {
        "kind": kind,
        "duration": round(dur, 3),
        "width": width,
        "height": height,
        "hasAudio": has_audio or not has_video,
    }


def extract_waveform_peaks(media_path: Path, num_buckets: int = 1600) -> dict[str, Any]:
    """Stream-decode audio via FFmpeg at 4kHz mono and compute normalized peak amplitudes."""
    import numpy as np

    p = Path(media_path).resolve()
    if not p.is_file():
        raise FileNotFoundError("فایل رسانه برای استخراج شکل‌موج یافت نشد.")

    buckets = max(120, min(4000, int(num_buckets or 1600)))
    meta = probe_media_info(p)
    duration = float(meta.get("duration") or 0.0)
    ffmpeg = require_ffmpeg_exe()

    sr = 4000
    proc = subprocess.Popen(
        [
            ffmpeg,
            "-nostdin",
            "-v",
            "error",
            "-i",
            str(p),
            "-vn",
            "-ac",
            "1",
            "-ar",
            str(sr),
            "-f",
            "s16le",
            "pipe:1",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    assert proc.stdout is not None
    chunks: list[np.ndarray] = []
    # Stream in 256KB blocks and downsample on-the-fly if audio is very long
    est_samples = max(sr, int(duration * sr)) if duration > 0 else sr * 60
    block_step = max(1, est_samples // (buckets * 8))
    buf = b""
    try:
        while True:
            raw = proc.stdout.read(262144)
            if not raw:
                break
            data = buf + raw
            rem = len(data) % 2
            if rem:
                buf = data[-rem:]
                data = data[:-rem]
            else:
                buf = b""
            if not data:
                continue
            arr = np.abs(np.frombuffer(data, dtype="<i2").astype(np.float32)) / 32768.0
            if block_step > 1 and arr.size >= block_step:
                trim = (arr.size // block_step) * block_step
                chunks.append(arr[:trim].reshape(-1, block_step).max(axis=1))
            else:
                chunks.append(arr)
    finally:
        proc.stdout.close()
        proc.wait(timeout=30)

    if not chunks:
        return {"duration": round(duration, 3), "buckets": buckets, "peaks": [0.0] * buckets}

    flat = np.concatenate(chunks)
    if duration <= 0.0:
        duration = (flat.size * block_step) / float(sr)

    edges = np.linspace(0, flat.size, buckets + 1, dtype=np.int64)
    peaks: list[float] = []
    for i in range(buckets):
        a, b = int(edges[i]), int(edges[i + 1])
        if b <= a:
            b = min(flat.size, a + 1)
        val = float(flat[a:b].max()) if a < flat.size else 0.0
        peaks.append(round(min(1.0, max(0.0, val)), 3))

    max_p = max(peaks) if peaks else 0.0
    if max_p > 0.02:
        scale = 1.0 / max_p
        peaks = [round(min(1.0, v * scale), 3) for v in peaks]

    return {"duration": round(duration, 3), "buckets": buckets, "peaks": peaks}
