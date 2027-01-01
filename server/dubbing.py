"""Timed Persian/English Auto-Dubbing engine: cue TTS synthesis, gentle atempo fit, smooth ducking & video mux."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import re
import subprocess
import tempfile
import threading
import time
from math import gcd
from pathlib import Path
from typing import Any, Callable

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

from server.ffmpeg_util import require_ffmpeg_exe
from server.subtitles import probe_media

# ===== CONFIGURATION =====
DUB_SR = 48000
_HTML_STRIP_RE = re.compile(r"<[^>]+>")


def _to_48k_mono(wav: np.ndarray, orig_sr: int) -> np.ndarray:
    arr = np.asarray(wav, dtype=np.float32)
    if arr.ndim > 1:
        arr = np.mean(arr, axis=1).astype(np.float32)
    if arr.size == 0 or orig_sr == DUB_SR:
        return arr
    g = gcd(int(orig_sr), DUB_SR)
    return resample_poly(arr, DUB_SR // g, int(orig_sr) // g).astype(np.float32)


def _rms_normalize(wav: np.ndarray, target_rms: float = 0.16) -> np.ndarray:
    if wav.size == 0:
        return wav
    active = wav[np.abs(wav) > 0.01]
    rms = float(np.sqrt(np.mean(active ** 2))) if active.size > 200 else float(np.sqrt(np.mean(wav ** 2)))
    if rms < 1e-4:
        return wav
    gain = min(3.0, max(0.35, target_rms / rms))
    out = wav * gain
    peak = float(np.max(np.abs(out)))
    if peak > 0.94:
        out = out * (0.94 / peak)
    return out.astype(np.float32)


def _apply_atempo_mono(wav_48k: np.ndarray, factor: float) -> np.ndarray:
    """Apply pitch-preserving FFmpeg atempo (clamped to 1.0..1.5) to a 48kHz mono clip."""
    spd = max(1.0, min(1.5, float(factor)))
    if abs(spd - 1.0) < 0.02 or wav_48k.size < 480:
        return wav_48k
    ffmpeg = require_ffmpeg_exe()
    with tempfile.TemporaryDirectory(prefix="dub_tempo_") as td:
        in_p = Path(td) / "in.wav"
        out_p = Path(td) / "out.wav"
        sf.write(str(in_p), wav_48k, DUB_SR)
        proc = subprocess.run(
            [
                ffmpeg,
                "-nostdin",
                "-y",
                "-i",
                str(in_p),
                "-filter:a",
                f"atempo={spd:.4f}",
                "-ar",
                str(DUB_SR),
                "-ac",
                "1",
                "-c:a",
                "pcm_s16le",
                str(out_p),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        if proc.returncode != 0 or not out_p.is_file():
            return wav_48k
        data, sr = sf.read(str(out_p), dtype="float32")
        return _to_48k_mono(data, int(sr))


def _decode_original_audio_48k_stereo(media_path: Path) -> np.ndarray:
    ffmpeg = require_ffmpeg_exe()
    with tempfile.TemporaryDirectory(prefix="dub_orig_") as td:
        tmp_wav = Path(td) / "orig.wav"
        proc = subprocess.run(
            [
                ffmpeg,
                "-nostdin",
                "-y",
                "-i",
                str(media_path),
                "-vn",
                "-ar",
                str(DUB_SR),
                "-ac",
                "2",
                "-c:a",
                "pcm_s16le",
                str(tmp_wav),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        if proc.returncode != 0 or not tmp_wav.is_file():
            return np.zeros((0, 2), dtype=np.float32)
        data, _ = sf.read(str(tmp_wav), dtype="float32")
        if data.ndim == 1:
            data = np.column_stack([data, data])
        return data.astype(np.float32)


def build_ducking_envelope(
    total_samples: int,
    speech_windows: list[tuple[int, int]],
    duck_gain: float = 0.15,
    idle_gain: float = 0.62,
    ramp_samples: int = int(0.12 * DUB_SR),
) -> np.ndarray:
    """Create a smooth cosine-ramped gain envelope lowering original audio during dub speech."""
    if total_samples <= 0:
        return np.zeros(0, dtype=np.float32)
    duck_g = max(0.0, min(1.0, float(duck_gain)))
    if duck_g <= 0.001:
        return np.zeros(total_samples, dtype=np.float32)

    idle_g = max(duck_g, min(1.0, float(idle_gain)))
    env = np.full(total_samples, idle_g, dtype=np.float32)
    r = max(1, int(ramp_samples))
    down_ramp = 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, r, dtype=np.float32)))  # 1 -> 0
    up_ramp = 1.0 - down_ramp  # 0 -> 1

    for s0, s1 in speech_windows:
        a = max(0, min(total_samples, int(s0)))
        b = max(a, min(total_samples, int(s1)))
        if b <= a:
            continue
        env[a:b] = np.minimum(env[a:b], duck_g)
        pre_a = max(0, a - r)
        if a > pre_a:
            seg = duck_g + (idle_g - duck_g) * down_ramp[r - (a - pre_a) :]
            env[pre_a:a] = np.minimum(env[pre_a:a], seg)
        post_b = min(total_samples, b + r)
        if post_b > b:
            seg = duck_g + (idle_g - duck_g) * up_ramp[: post_b - b]
            env[b:post_b] = np.minimum(env[b:post_b], seg)

    return env


def mix_dub_timeline(
    placed_clips: list[tuple[float, float, np.ndarray]],
    original_stereo: np.ndarray | None,
    min_duration_s: float = 0.5,
    original_gain: float = 0.15,
    max_speed: float = 1.35,
) -> tuple[np.ndarray, np.ndarray, list[dict[str, float]]]:
    """
    Place timed mono 48kHz speech clips onto a timeline with gentle atempo fitting and collision avoidance.
    Returns (dub_voice_mono, mixed_stereo, placement_meta).
    """
    max_spd = max(1.0, min(1.5, float(max_speed)))
    fitted: list[tuple[int, np.ndarray]] = []
    placement_meta: list[dict[str, float]] = []
    cursor_end = 0

    for idx, (start_s, slot_end_s, raw_clip) in enumerate(placed_clips):
        clip = _rms_normalize(np.asarray(raw_clip, dtype=np.float32))
        if clip.size == 0:
            continue
        next_start_s = placed_clips[idx + 1][0] if idx + 1 < len(placed_clips) else max(slot_end_s + 0.5, start_s + 2.0)
        slot_dur = max(0.35, max(slot_end_s, min(next_start_s, slot_end_s + 0.35)) - start_s)
        clip_dur = clip.size / float(DUB_SR)

        applied_speed = 1.0
        overflow = False
        if clip_dur > slot_dur * 1.03 and max_spd > 1.01:
            needed = clip_dur / slot_dur
            overflow = needed > max_spd * 1.03
            applied_speed = min(max_spd, needed)
            clip = _apply_atempo_mono(clip, applied_speed)
        elif clip_dur > slot_dur * 1.05:
            overflow = True

        desired_sample = max(0, int(round(start_s * DUB_SR)))
        start_sample = max(desired_sample, cursor_end + int(0.035 * DUB_SR) if cursor_end > 0 else desired_sample)
        end_sample = start_sample + clip.size
        cursor_end = end_sample
        fitted.append((start_sample, clip))
        placement_meta.append(
            {
                "start": round(start_sample / float(DUB_SR), 3),
                "end": round(end_sample / float(DUB_SR), 3),
                "speed": round(applied_speed, 2),
                "overflow": overflow,
            }
        )

    orig_len = original_stereo.shape[0] if (original_stereo is not None and original_stereo.size) else 0
    total_samples = max(int(round(min_duration_s * DUB_SR)), orig_len, cursor_end + int(0.2 * DUB_SR))

    voice_mono = np.zeros(total_samples, dtype=np.float32)
    windows: list[tuple[int, int]] = []
    for s0, clip in fitted:
        s1 = min(total_samples, s0 + clip.size)
        n = s1 - s0
        if n > 0:
            voice_mono[s0:s1] += clip[:n]
            windows.append((s0, s1))

    voice_mono = np.clip(voice_mono, -0.96, 0.96)
    mixed = np.column_stack([voice_mono, voice_mono]).astype(np.float32)

    if original_stereo is not None and original_stereo.size and original_gain > 0.001:
        env = build_ducking_envelope(total_samples, windows, duck_gain=original_gain)
        n_orig = min(total_samples, original_stereo.shape[0])
        mixed[:n_orig, 0] += original_stereo[:n_orig, 0] * env[:n_orig]
        mixed[:n_orig, 1] += original_stereo[:n_orig, 1] * env[:n_orig]

    peak = float(np.max(np.abs(mixed))) if mixed.size else 0.0
    if peak > 0.96:
        mixed = mixed * (0.96 / peak)

    return voice_mono, mixed.astype(np.float32), placement_meta


def create_dubbed_media(
    media_path: Path,
    cues: list[dict[str, Any]],
    output_dir: Path,
    synthesizer: Callable[[str, str, dict[str, Any]], tuple[np.ndarray, int, dict[str, Any]]],
    engine: str = "pokka",
    voice: str = "fa",
    profile_id: str = "builtin-dub",
    target_lang: str = "fa",
    original_gain: float = 0.15,
    max_speed: float = 1.35,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """Synthesize translated cues into timed dub audio and mux onto video (or export WAV for audio-only)."""
    src_p = Path(media_path).resolve()
    if not src_p.is_file():
        raise FileNotFoundError("فایل رسانهٔ اصلی برای دوبله یافت نشد.")
    active_cues = [
        c for c in (cues or [])
        if _HTML_STRIP_RE.sub("", str(c.get("translatedText") or "")).strip()
    ]
    if not active_cues:
        raise ValueError("هیچ خط زیرنویس ترجمه‌شده‌ای برای دوبله وجود ندارد.")

    out_dir = Path(output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    meta = probe_media(src_p)
    is_video = meta.get("kind") == "video"
    duration_s = float(meta.get("duration") or 0.0)

    placed_inputs: list[tuple[float, float, np.ndarray]] = []
    total = len(active_cues)
    started = time.monotonic()

    tts_settings = {
        "lang": target_lang,
        "voice": voice,
        "profileId": profile_id,
        "normalizeNumbers": True,
    }

    for idx, cue in enumerate(active_cues):
        if cancel_event and cancel_event.is_set():
            raise RuntimeError("عملیات دوبلهٔ خودکار لغو شد.")
        text = _HTML_STRIP_RE.sub("", str(cue.get("translatedText") or "")).replace("\n", " ").strip()
        if not text:
            continue
        if on_progress:
            elapsed = max(0.01, time.monotonic() - started)
            eta = int(round((elapsed / max(1, idx)) * (total - idx))) if idx > 0 else None
            on_progress(
                {
                    "stage": f"تولید صدای دوبله خط {idx + 1} از {total} ({engine})...",
                    "progress": max(3, int((idx / total) * 80)),
                    "eta_s": eta,
                }
            )
        wav, sr, _ = synthesizer(text, engine, tts_settings)
        mono_48k = _to_48k_mono(wav, int(sr))
        placed_inputs.append((float(cue.get("start", 0.0)), float(cue.get("end", 0.0)), mono_48k))

    if cancel_event and cancel_event.is_set():
        raise RuntimeError("عملیات دوبلهٔ خودکار لغو شد.")

    if on_progress:
        on_progress({"stage": "تراز زمانی، Ducking و میکس صدای دوبله...", "progress": 84, "eta_s": None})

    orig_stereo = _decode_original_audio_48k_stereo(src_p) if original_gain > 0.001 else None
    voice_mono, mixed_stereo, placements = mix_dub_timeline(
        placed_inputs,
        orig_stereo,
        min_duration_s=max(duration_s, 0.5),
        original_gain=original_gain,
        max_speed=max_speed,
    )

    voice_wav = out_dir / "dubbed_voice.wav"
    mixed_wav = out_dir / "dubbed_mixed.wav"
    sf.write(str(voice_wav), voice_mono, DUB_SR)
    sf.write(str(mixed_wav), mixed_stereo, DUB_SR)

    result: dict[str, Any] = {
        "voiceFile": str(voice_wav),
        "voiceFilename": voice_wav.name,
        "mixedFile": str(mixed_wav),
        "mixedFilename": mixed_wav.name,
        "cuesDubbed": len(placements),
        "overflowCues": [i for i, pm in enumerate(placements) if pm.get("overflow")],
        "placements": placements,
        "duration_s": round(mixed_stereo.shape[0] / float(DUB_SR), 2),
        "engine": engine,
        "voice": voice,
        "videoFile": "",
        "videoFilename": "",
        "size_mb": round(mixed_wav.stat().st_size / (1024 * 1024), 2),
    }

    if is_video:
        if on_progress:
            on_progress({"stage": "ادغام صدای دوبله روی ویدیوی اصلی با FFmpeg...", "progress": 92, "eta_s": None})
        ffmpeg = require_ffmpeg_exe()
        out_mp4 = out_dir / "dubbed_video.mp4"
        proc = subprocess.run(
            [
                ffmpeg,
                "-nostdin",
                "-y",
                "-i",
                str(src_p),
                "-i",
                str(mixed_wav),
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-shortest",
                "-movflags",
                "+faststart",
                str(out_mp4),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        if proc.returncode != 0 or not out_mp4.is_file():
            err = proc.stderr.decode("utf-8", errors="replace")[-500:]
            raise RuntimeError(f"خطای FFmpeg هنگام ادغام صدای دوبله روی ویدیو: {err}")
        result["videoFile"] = str(out_mp4)
        result["videoFilename"] = out_mp4.name
        result["size_mb"] = round(out_mp4.stat().st_size / (1024 * 1024), 2)

    return result


def synthesize_single_cue_dub(
    text: str,
    slot_duration_s: float,
    output_path: Path,
    synthesizer: Callable[[str, str, dict[str, Any]], tuple[np.ndarray, int, dict[str, Any]]],
    engine: str = "pokka",
    voice: str = "fa",
    profile_id: str = "builtin-dub",
    target_lang: str = "fa",
    max_speed: float = 1.35,
) -> dict[str, Any]:
    """Synthesize and time-fit a single cue WAV for instant preview & per-cue dubbing."""
    clean = _HTML_STRIP_RE.sub("", str(text or "")).replace("\n", " ").strip()
    if not clean:
        raise ValueError("متن ترجمه برای تولید صدای این خط خالی است.")

    tts_settings = {
        "lang": target_lang,
        "voice": voice,
        "profileId": profile_id,
        "normalizeNumbers": True,
    }
    wav, sr, _ = synthesizer(clean, engine, tts_settings)
    clip = _rms_normalize(_to_48k_mono(wav, int(sr)))
    clip_dur = clip.size / float(DUB_SR)
    slot_dur = max(0.35, float(slot_duration_s or 1.5))
    max_spd = max(1.0, min(1.5, float(max_speed)))

    applied_speed = 1.0
    overflow = False
    if clip_dur > slot_dur * 1.03 and max_spd > 1.01:
        needed = clip_dur / slot_dur
        overflow = needed > max_spd * 1.03
        applied_speed = min(max_spd, needed)
        clip = _apply_atempo_mono(clip, applied_speed)
    elif clip_dur > slot_dur * 1.05:
        overflow = True

    out_p = Path(output_path).resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(out_p), np.clip(clip, -0.96, 0.96), DUB_SR)
    return {
        "file": str(out_p),
        "filename": out_p.name,
        "duration": round(clip.size / float(DUB_SR), 3),
        "speed": round(applied_speed, 2),
        "overflow": overflow,
    }
