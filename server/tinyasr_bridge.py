"""Native Rust tinyasr-cli bridge: 38-model ASR catalog, TinyLID spoken language detection & FFmpeg resampling."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import gzip
import json
import os
import shutil
import subprocess
import tempfile
import threading
import urllib.request
import wave
from pathlib import Path
from typing import Any, Callable

from server.ffmpeg_util import require_ffmpeg_exe
from server.languages import ASR_MODELS, best_asr_model_for_lang, get_lang_info, normalize_lang_code

# ===== CONFIGURATION =====
HF_BASE = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models"


def _build_model_specs() -> dict[str, dict[str, str]]:
    specs: dict[str, dict[str, str]] = {
        "vad": {
            "filename": "silero_vad.onnx",
            "gz_name": "silero_vad.onnx.gz",
            "url": f"{HF_BASE}/silero_vad.onnx.gz",
        },
        "lid": {
            "filename": "tinylid.bin",
            "gz_name": "tinylid.bin.gz",
            "url": f"{HF_BASE}/tinylid.bin.gz",
        },
    }
    for key in ASR_MODELS:
        specs[key] = {
            "filename": f"{key}.tzf",
            "gz_name": f"{key}.tzf.gz",
            "url": f"{HF_BASE}/{key}.tzf.gz",
        }
    return specs


MODEL_SPECS: dict[str, dict[str, str]] = _build_model_specs()
MODEL_URLS: dict[str, str] = {k: v["url"] for k, v in MODEL_SPECS.items()}


# ===== PATH HELPERS =====
def binary_path(root: Path) -> Path:
    exe = "tinyasr-cli.exe" if os.name == "nt" else "tinyasr-cli"
    return Path(root) / "native" / "tinyasr-cli" / "target" / "release" / exe


def models_dir(root: Path) -> Path:
    return Path(root) / "data" / "models" / "tinyasr"


def _is_valid_file(path: Path, min_bytes: int = 100_000) -> bool:
    return path.is_file() and path.stat().st_size >= min_bytes


# ===== STATUS, DOWNLOAD & DELETE =====
def get_asr_status(root: Path) -> dict[str, Any]:
    root_p = Path(root)
    bpath = binary_path(root_p)
    mdir = models_dir(root_p)
    binary_ok = bpath.is_file()

    vad_ok = _is_valid_file(mdir / MODEL_SPECS["vad"]["filename"])
    lid_ok = _is_valid_file(mdir / MODEL_SPECS["lid"]["filename"])

    installed: list[str] = []
    model_sizes_mb: dict[str, float] = {}
    model_ready: dict[str, bool] = {}

    for key in ASR_MODELS:
        fpath = mdir / MODEL_SPECS[key]["filename"]
        ok = _is_valid_file(fpath)
        model_ready[key] = binary_ok and vad_ok and ok
        if ok:
            installed.append(key)
            model_sizes_mb[key] = round(fpath.stat().st_size / (1024 * 1024), 1)

    installed_langs: list[str] = []
    for key in installed:
        for lc in ASR_MODELS[key]["langs"]:
            if lc not in installed_langs:
                installed_langs.append(lc)

    missing_default: list[str] = []
    if not vad_ok:
        missing_default.append("silero_vad.onnx")
    if not lid_ok:
        missing_default.append("tinylid.bin")
    for k in ("fa", "en-fa"):
        if k not in installed:
            missing_default.append(MODEL_SPECS[k]["filename"])

    return {
        "binary_ready": binary_ok,
        "binary_path": str(bpath),
        "models_dir": str(mdir),
        "vad_ready": vad_ok,
        "lid_ready": binary_ok and lid_ok,
        "installed_models": installed,
        "installed_langs": installed_langs,
        "model_sizes_mb": model_sizes_mb,
        "model_ready": model_ready,
        "models_ready": binary_ok and vad_ok and len(installed) > 0,
        "missing_files": missing_default,
    }


def _gunzip_file(src_gz: Path, dst_path: Path) -> None:
    tmp = dst_path.with_suffix(dst_path.suffix + ".tmp")
    with gzip.open(src_gz, "rb") as fin, open(tmp, "wb") as fout:
        shutil.copyfileobj(fin, fout, length=1024 * 1024)
    os.replace(tmp, dst_path)


def download_models(
    root: Path,
    models: list[str] | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """Ensure requested tinyasr models + silero_vad.onnx (+ optional tinylid.bin) exist in data/models/tinyasr/."""
    root_p = Path(root)
    mdir = models_dir(root_p)
    mdir.mkdir(parents=True, exist_ok=True)
    local_repo_models = root_p / "native" / "tinyasr-src" / "models"

    keys = ["vad"]
    req_list = models if models is not None else ["lid", "fa", "en-fa"]
    for m in req_list:
        if m in MODEL_SPECS and m not in keys:
            keys.append(m)

    total_steps = len(keys)
    for idx, key in enumerate(keys):
        if cancel_event and cancel_event.is_set():
            raise RuntimeError("دانلود مدل‌های TinyASR لغو شد.")
        spec = MODEL_SPECS[key]
        dst = mdir / spec["filename"]
        if _is_valid_file(dst):
            if on_progress:
                on_progress({"stage": f"مدل {spec['filename']} آماده است", "progress": int(((idx + 1) / total_steps) * 100)})
            continue

        local_gz = local_repo_models / spec["gz_name"]
        if local_gz.is_file():
            if on_progress:
                on_progress({"stage": f"استخراج محلی {spec['filename']}...", "progress": int((idx / total_steps) * 100)})
            _gunzip_file(local_gz, dst)
            if on_progress:
                on_progress({"stage": f"آماده شد: {spec['filename']}", "progress": int(((idx + 1) / total_steps) * 100)})
            continue

        gz_tmp = mdir / (spec["gz_name"] + ".part")
        req = urllib.request.Request(spec["url"], headers={"User-Agent": "OfflineSubtitleStudio/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=90) as resp, open(gz_tmp, "wb") as fout:
                total_bytes = int(resp.headers.get("Content-Length") or 0)
                read_bytes = 0
                while True:
                    if cancel_event and cancel_event.is_set():
                        raise RuntimeError("دانلود مدل‌های TinyASR لغو شد.")
                    chunk = resp.read(256 * 1024)
                    if not chunk:
                        break
                    fout.write(chunk)
                    read_bytes += len(chunk)
                    if on_progress and total_bytes > 0:
                        frac = (idx + read_bytes / total_bytes) / total_steps
                        on_progress({"stage": f"دانلود {spec['filename']} ({idx + 1}/{total_steps})...", "progress": min(99, int(frac * 100))})
            _gunzip_file(gz_tmp, dst)
        finally:
            gz_tmp.unlink(missing_ok=True)

        if on_progress:
            on_progress({"stage": f"آماده شد: {spec['filename']}", "progress": int(((idx + 1) / total_steps) * 100)})

    return get_asr_status(root_p)


def delete_asr_model(root: Path, model_key: str) -> dict[str, Any]:
    """Delete an installed TinyASR .tzf model file (never deletes silero_vad.onnx or tinylid.bin)."""
    if model_key not in ASR_MODELS:
        raise ValueError(f"شناسه مدل ASR نامعتبر است: {model_key}")
    mdir = models_dir(Path(root))
    fp = mdir / MODEL_SPECS[model_key]["filename"]
    freed = 0
    removed = 0
    if fp.is_file():
        freed = fp.stat().st_size
        fp.unlink(missing_ok=True)
        removed = 1
    return {
        "model": model_key,
        "removedFiles": removed,
        "freed_mb": round(freed / (1024 * 1024), 2),
        "status": get_asr_status(Path(root)),
    }


# ===== AUDIO CONVERSION, LID & TRANSCRIPTION =====
def convert_to_16k_mono_wav(
    input_path: Path,
    output_wav: Path,
    max_seconds: float | None = None,
) -> float:
    """Extract and convert audio from any audio/video format to 16kHz mono PCM16 WAV via ffmpeg."""
    in_p = Path(input_path)
    out_p = Path(output_wav)
    if not in_p.is_file():
        raise FileNotFoundError(f"Audio input not found: {in_p}")
    out_p.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_exe = require_ffmpeg_exe()
    cmd = [ffmpeg_exe, "-nostdin", "-y", "-i", str(in_p)]
    if max_seconds is not None and max_seconds > 0:
        cmd.extend(["-t", f"{float(max_seconds):.2f}"])
    cmd.extend(["-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(out_p)])
    proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace")[-500:]
        raise RuntimeError(f"ffmpeg 16kHz conversion failed: {err}")
    with wave.open(str(out_p), "rb") as wf:
        return wf.getnframes() / float(wf.getframerate())


def detect_audio_language(
    root: Path,
    audio_path: Path,
    top_k: int = 4,
    threads: int = 4,
    auto_download_lid: bool = True,
) -> dict[str, Any]:
    """Identify the spoken language of any video/audio clip offline using TinyLID + Silero VAD."""
    root_p = Path(root)
    bpath = binary_path(root_p)
    if not bpath.is_file():
        raise FileNotFoundError(f"باینری tinyasr-cli ساخته نشده است: {bpath}")

    mdir = models_dir(root_p)
    lid_file = mdir / MODEL_SPECS["lid"]["filename"]
    vad_file = mdir / MODEL_SPECS["vad"]["filename"]
    if not _is_valid_file(lid_file) or not _is_valid_file(vad_file):
        if auto_download_lid:
            download_models(root_p, models=["lid"])
        else:
            raise FileNotFoundError("مدل تشخیص زبان صوتی (tinylid.bin) نصب نیست.")

    with tempfile.TemporaryDirectory(prefix="tinylid_") as td:
        wav16 = Path(td) / "sample_16k.wav"
        # First 90s is more than enough for VAD to capture 30s of clean speech even after long intros/music
        convert_to_16k_mono_wav(Path(audio_path), wav16, max_seconds=90.0)
        cmd = [
            str(bpath),
            "--detect-lang",
            "--lid",
            str(lid_file),
            "--wav",
            str(wav16),
            "--top",
            str(max(1, min(8, int(top_k)))),
            "--threads",
            str(max(1, min(16, int(threads)))),
        ]
        if _is_valid_file(vad_file):
            cmd.extend(["--vad", str(vad_file)])

        proc = subprocess.run(cmd, capture_output=True)
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"tinyasr-cli --detect-lang failed (rc={proc.returncode}): {err}")
        raw = json.loads(proc.stdout.decode("utf-8", errors="replace").strip())

    # Normalize detected language codes into our 82-language catalog (deduplicated)
    top_clean: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw.get("top") or []:
        raw_code = str(item.get("code") or "")
        norm = normalize_lang_code(raw_code, default="")
        if not norm or norm in seen:
            continue
        seen.add(norm)
        info = get_lang_info(norm)
        top_clean.append(
            {
                "code": norm,
                "rawCode": raw_code,
                "faName": info["faName"],
                "enName": info["enName"],
                "confidence": round(float(item.get("confidence") or 0.0), 4),
                "percent": int(round(float(item.get("confidence") or 0.0) * 100)),
            }
        )

    best = top_clean[0] if top_clean else None
    return {
        "language": best["code"] if best else "",
        "faName": best["faName"] if best else "",
        "enName": best["enName"] if best else "",
        "confidence": best["confidence"] if best else 0.0,
        "percent": best["percent"] if best else 0,
        "speech_s": round(float(raw.get("speech_s") or 0.0), 2),
        "duration_s": round(float(raw.get("duration_s") or 0.0), 2),
        "top": top_clean,
    }


def transcribe_audio(
    root: Path,
    audio_path: Path,
    lang: str = "fa",
    model_key: str | None = None,
    context_text: str = "",
    threads: int = 4,
    beam: int = 4,
) -> dict[str, Any]:
    """Run native tinyasr-cli on any audio or video file in any supported ASR language."""
    root_p = Path(root)
    bpath = binary_path(root_p)
    if not bpath.is_file():
        raise FileNotFoundError(f"tinyasr binary not built: {bpath}")

    lang_norm = normalize_lang_code(lang, default="fa")
    st = get_asr_status(root_p)

    # Resolve model key: explicit compatible override -> best installed model -> canonical default
    chosen_key: str | None = None
    if model_key and model_key in ASR_MODELS and lang_norm in ASR_MODELS[model_key]["langs"]:
        chosen_key = model_key
    else:
        chosen_key = best_asr_model_for_lang(lang_norm, st.get("installed_models"))

    if not chosen_key:
        raise ValueError(f"مدل تشخیص گفتار (ASR) برای زبان «{lang_norm}» در کاتالوگ TinyASR موجود نیست.")

    mdir = models_dir(root_p)
    mfile = mdir / MODEL_SPECS[chosen_key]["filename"]
    vadfile = mdir / MODEL_SPECS["vad"]["filename"]
    if not _is_valid_file(mfile) or not _is_valid_file(vadfile):
        raise FileNotFoundError(
            f"مدل ASR برای زبان {lang_norm} ({mfile.name}) نصب نیست. ابتدا از بخش مدیریت زبان‌ها آن را نصب کنید."
        )

    with tempfile.TemporaryDirectory(prefix="tinyasr_") as td:
        td_p = Path(td)
        wav16 = td_p / "input_16k.wav"
        convert_to_16k_mono_wav(Path(audio_path), wav16)
        cmd = [
            str(bpath),
            "--model",
            str(mfile),
            "--vad",
            str(vadfile),
            "--lang",
            lang_norm,
            "--wav",
            str(wav16),
            "--threads",
            str(max(1, int(threads))),
            "--beam",
            str(max(1, int(beam))),
        ]
        if context_text.strip():
            ctx_file = td_p / "context.txt"
            ctx_file.write_text(context_text, encoding="utf-8")
            cmd.extend(["--context", str(ctx_file)])

        proc = subprocess.run(cmd, capture_output=True)
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"tinyasr-cli failed (rc={proc.returncode}): {err}")
        raw_out = proc.stdout.decode("utf-8", errors="replace").strip()
        return json.loads(raw_out)
