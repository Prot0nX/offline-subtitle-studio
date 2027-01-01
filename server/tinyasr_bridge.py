"""Native Rust tinyasr-cli bridge: model management, FFmpeg resampling, and offline ASR."""

from __future__ import annotations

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

HF_BASE = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models"

MODEL_SPECS: dict[str, dict[str, str]] = {
    "vad": {
        "filename": "silero_vad.onnx",
        "gz_name": "silero_vad.onnx.gz",
        "url": f"{HF_BASE}/silero_vad.onnx.gz",
    },
    "fa": {
        "filename": "fa.tzf",
        "gz_name": "fa.tzf.gz",
        "url": f"{HF_BASE}/fa.tzf.gz",
    },
    "en-fa": {
        "filename": "en-fa.tzf",
        "gz_name": "en-fa.tzf.gz",
        "url": f"{HF_BASE}/en-fa.tzf.gz",
    },
}

MODEL_URLS: dict[str, str] = {k: v["url"] for k, v in MODEL_SPECS.items()}


def binary_path(root: Path) -> Path:
    exe = "tinyasr-cli.exe" if os.name == "nt" else "tinyasr-cli"
    return Path(root) / "native" / "tinyasr-cli" / "target" / "release" / exe


def models_dir(root: Path) -> Path:
    return Path(root) / "data" / "models" / "tinyasr"


def get_asr_status(root: Path) -> dict[str, Any]:
    root_p = Path(root)
    bpath = binary_path(root_p)
    mdir = models_dir(root_p)
    installed: list[str] = []
    missing: list[str] = []

    vad_ok = (mdir / "silero_vad.onnx").is_file()
    if not vad_ok:
        missing.append("silero_vad.onnx")

    model_ready: dict[str, bool] = {}
    for key in ("fa", "en-fa"):
        fname = MODEL_SPECS[key]["filename"]
        ok = (mdir / fname).is_file()
        model_ready[key] = bpath.is_file() and vad_ok and ok
        if ok:
            installed.append(key)
        else:
            missing.append(fname)

    return {
        "binary_ready": bpath.is_file(),
        "binary_path": str(bpath),
        "models_dir": str(mdir),
        "vad_ready": vad_ok,
        "installed_models": installed,
        "model_ready": model_ready,
        "models_ready": bpath.is_file() and vad_ok and len(installed) > 0,
        "missing_files": missing,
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
    """Ensure requested tinyasr models + silero_vad.onnx exist in data/models/tinyasr/."""
    root_p = Path(root)
    mdir = models_dir(root_p)
    mdir.mkdir(parents=True, exist_ok=True)
    local_repo_models = root_p / "native" / "tinyasr-src" / "models"

    keys = ["vad"]
    for m in models or ["fa", "en-fa"]:
        if m in MODEL_SPECS and m not in keys:
            keys.append(m)

    total_steps = len(keys)
    for idx, key in enumerate(keys):
        if cancel_event and cancel_event.is_set():
            raise RuntimeError("Download cancelled")
        spec = MODEL_SPECS[key]
        dst = mdir / spec["filename"]
        if dst.is_file() and dst.stat().st_size > 100_000:
            if on_progress:
                on_progress({"stage": f"مدل {spec['filename']} آماده است", "progress": int(((idx + 1) / total_steps) * 100)})
            continue

        # Fast path: extract from cloned tinyasr-src/models/*.gz if already present locally
        local_gz = local_repo_models / spec["gz_name"]
        if local_gz.is_file():
            if on_progress:
                on_progress({"stage": f"استخراج محلی {spec['filename']}...", "progress": int((idx / total_steps) * 100)})
            _gunzip_file(local_gz, dst)
            if on_progress:
                on_progress({"stage": f"آماده شد: {spec['filename']}", "progress": int(((idx + 1) / total_steps) * 100)})
            continue

        # Network download from HuggingFace
        gz_tmp = mdir / (spec["gz_name"] + ".part")
        req = urllib.request.Request(spec["url"], headers={"User-Agent": "TakPulseStudio/0.1"})
        with urllib.request.urlopen(req, timeout=60) as resp, open(gz_tmp, "wb") as fout:
            total_bytes = int(resp.headers.get("Content-Length") or 0)
            read_bytes = 0
            while True:
                if cancel_event and cancel_event.is_set():
                    gz_tmp.unlink(missing_ok=True)
                    raise RuntimeError("Download cancelled")
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                fout.write(chunk)
                read_bytes += len(chunk)
                if on_progress and total_bytes > 0:
                    frac = (idx + read_bytes / total_bytes) / total_steps
                    on_progress({"stage": f"دانلود {spec['filename']}...", "progress": int(frac * 100)})
        _gunzip_file(gz_tmp, dst)
        gz_tmp.unlink(missing_ok=True)

    return get_asr_status(root_p)


def convert_to_16k_mono_wav(input_path: Path, output_wav: Path) -> float:
    """Extract and convert audio from any audio/video format to 16kHz mono PCM16 WAV via ffmpeg."""
    in_p = Path(input_path)
    out_p = Path(output_wav)
    if not in_p.is_file():
        raise FileNotFoundError(f"Audio input not found: {in_p}")
    out_p.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_exe = require_ffmpeg_exe()
    cmd = [
        ffmpeg_exe,
        "-y",
        "-i",
        str(in_p),
        "-vn",
        "-ar",
        "16000",
        "-ac",
        "1",
        "-c:a",
        "pcm_s16le",
        str(out_p),
    ]
    proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace")[-500:]
        raise RuntimeError(f"ffmpeg 16kHz conversion failed: {err}")
    with wave.open(str(out_p), "rb") as wf:
        return wf.getnframes() / float(wf.getframerate())


def transcribe_audio(
    root: Path,
    audio_path: Path,
    lang: str = "fa",
    model_key: str = "fa",
    context_text: str = "",
    threads: int = 4,
    beam: int = 4,
) -> dict[str, Any]:
    """Run native tinyasr-cli.exe on any audio or video file and return JSON with word timestamps."""
    root_p = Path(root)
    bpath = binary_path(root_p)
    if not bpath.is_file():
        raise FileNotFoundError(f"tinyasr binary not built: {bpath}")

    lang_norm = "en" if str(lang).strip().lower() == "en" else "fa"
    if lang_norm == "en":
        key = "en-fa"
    else:
        key = model_key if model_key in ("fa", "en-fa") else "fa"
    mdir = models_dir(root_p)
    mfile = mdir / MODEL_SPECS[key]["filename"]
    vadfile = mdir / MODEL_SPECS["vad"]["filename"]
    if not mfile.is_file() or not vadfile.is_file():
        raise FileNotFoundError(
            f"tinyasr model files missing in {mdir} (need {mfile.name} and {vadfile.name}). Download models first."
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
