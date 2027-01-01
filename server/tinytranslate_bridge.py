"""Native Rust tinytranslate-cli bridge: modular pack management and offline EN <-> FA translation."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import gzip
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any, Callable

# ===== CONFIGURATION =====
SUPPORTED_LANGS: tuple[str, ...] = ("en", "fa")
SUPPORTED_TONES: tuple[str, ...] = ("neutral", "informal", "formal")
MIN_VALID_PACK_BYTES = 100_000
DEFAULT_BEAM = 4

MODEL_BASE_URL = "https://raw.githubusercontent.com/dkaraush/tinytranslate/main/models"

PACK_FILES: dict[str, list[str]] = {
    "core": ["core.ttpack"],
    "en": ["en.ttpack", "en_in.ttpack", "en_out.ttpack"],
    "fa": ["fa.ttpack", "fa_in.ttpack", "fa_out.ttpack"],
}


# ===== PATH HELPERS =====
def binary_path(root: Path) -> Path:
    exe = "tinytranslate-cli.exe" if os.name == "nt" else "tinytranslate-cli"
    return Path(root) / "native" / "tinytranslate-cli" / "target" / "release" / exe


def models_dir(root: Path) -> Path:
    return Path(root) / "data" / "models" / "tinytranslate"


def _default_threads() -> int:
    cpu = os.cpu_count() or 4
    return max(1, min(8, cpu))


def _pack_url(filename: str) -> str:
    return f"{MODEL_BASE_URL}/{filename}.gz"


def _required_files_for_pair(src: str, tgt: str) -> list[str]:
    return [
        "core.ttpack",
        f"{src}.ttpack",
        f"{src}_in.ttpack",
        f"{tgt}.ttpack",
        f"{tgt}_out.ttpack",
    ]


def _is_valid_pack(path: Path) -> bool:
    return path.is_file() and path.stat().st_size >= MIN_VALID_PACK_BYTES


# ===== STATUS & DOWNLOAD SERVICES =====
def get_translate_status(root: Path) -> dict[str, Any]:
    """Inspect binary and modular pack availability for EN <-> FA translation."""
    root_p = Path(root)
    bpath = binary_path(root_p)
    mdir = models_dir(root_p)
    binary_ok = bpath.is_file()
    core_ok = _is_valid_pack(mdir / "core.ttpack")

    missing: list[str] = []
    if not core_ok:
        missing.append("core.ttpack")

    installed_langs: list[str] = []
    for lang in SUPPORTED_LANGS:
        files = PACK_FILES[lang]
        lang_missing = [f for f in files if not _is_valid_pack(mdir / f)]
        missing.extend(lang_missing)
        if not lang_missing:
            installed_langs.append(lang)

    pair_ready: dict[str, bool] = {}
    for src in SUPPORTED_LANGS:
        for tgt in SUPPORTED_LANGS:
            if src == tgt:
                continue
            reqs = _required_files_for_pair(src, tgt)
            pair_ready[f"{src}->{tgt}"] = binary_ok and all(_is_valid_pack(mdir / f) for f in reqs)

    return {
        "binary_ready": binary_ok,
        "binary_path": str(bpath),
        "models_dir": str(mdir),
        "core_ready": core_ok,
        "supported_langs": list(SUPPORTED_LANGS),
        "installed_langs": installed_langs,
        "pair_ready": pair_ready,
        "models_ready": binary_ok and all(pair_ready.values()),
        "missing_files": missing,
    }


def _gunzip_file(src_gz: Path, dst_path: Path) -> None:
    tmp = dst_path.with_suffix(dst_path.suffix + ".tmp")
    with gzip.open(src_gz, "rb") as fin, open(tmp, "wb") as fout:
        shutil.copyfileobj(fin, fout, length=1024 * 1024)
    os.replace(tmp, dst_path)


def download_translate_models(
    root: Path,
    langs: list[str] | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """Ensure core.ttpack and requested language packs (en, fa) exist in data/models/tinytranslate/."""
    root_p = Path(root)
    mdir = models_dir(root_p)
    mdir.mkdir(parents=True, exist_ok=True)
    local_repo_models = root_p / "native" / "tinytranslate-src" / "models"

    selected = [l for l in (langs or list(SUPPORTED_LANGS)) if l in SUPPORTED_LANGS]
    if not selected:
        selected = list(SUPPORTED_LANGS)

    filenames: list[str] = list(PACK_FILES["core"])
    for lang in selected:
        for fname in PACK_FILES[lang]:
            if fname not in filenames:
                filenames.append(fname)

    total_steps = len(filenames)
    for idx, fname in enumerate(filenames):
        if cancel_event and cancel_event.is_set():
            raise RuntimeError("دانلود مدل‌های TinyTranslate لغو شد.")

        dst = mdir / fname
        if _is_valid_pack(dst):
            if on_progress:
                on_progress(
                    {
                        "stage": f"بسته {fname} آماده است",
                        "progress": int(((idx + 1) / total_steps) * 100),
                    }
                )
            continue

        gz_name = f"{fname}.gz"
        local_gz = local_repo_models / gz_name
        if local_gz.is_file():
            if on_progress:
                on_progress(
                    {
                        "stage": f"استخراج محلی {fname}...",
                        "progress": int((idx / total_steps) * 100),
                    }
                )
            _gunzip_file(local_gz, dst)
            if on_progress:
                on_progress(
                    {
                        "stage": f"آماده شد: {fname}",
                        "progress": int(((idx + 1) / total_steps) * 100),
                    }
                )
            continue

        gz_tmp = mdir / f"{gz_name}.part"
        req = urllib.request.Request(_pack_url(fname), headers={"User-Agent": "TakPulseStudio/0.1"})
        try:
            with urllib.request.urlopen(req, timeout=90) as resp, open(gz_tmp, "wb") as fout:
                total_bytes = int(resp.headers.get("Content-Length") or 0)
                read_bytes = 0
                while True:
                    if cancel_event and cancel_event.is_set():
                        raise RuntimeError("دانلود مدل‌های TinyTranslate لغو شد.")
                    chunk = resp.read(256 * 1024)
                    if not chunk:
                        break
                    fout.write(chunk)
                    read_bytes += len(chunk)
                    if on_progress and total_bytes > 0:
                        frac = (idx + read_bytes / total_bytes) / total_steps
                        on_progress(
                            {
                                "stage": f"دانلود {fname} ({idx + 1}/{total_steps})...",
                                "progress": min(99, int(frac * 100)),
                            }
                        )
            _gunzip_file(gz_tmp, dst)
        finally:
            gz_tmp.unlink(missing_ok=True)

        if on_progress:
            on_progress(
                {
                    "stage": f"آماده شد: {fname}",
                    "progress": int(((idx + 1) / total_steps) * 100),
                }
            )

    return get_translate_status(root_p)


# ===== CORE TRANSLATION LOGIC =====
def _validate_request(root: Path, src: str, tgt: str, beam: int, tone: str) -> tuple[Path, Path, str, str, int, str]:
    src_n = str(src or "").strip().lower()
    tgt_n = str(tgt or "").strip().lower()
    if src_n not in SUPPORTED_LANGS or tgt_n not in SUPPORTED_LANGS or src_n == tgt_n:
        raise ValueError(f"جفت زبان پشتیبانی نمی‌شود: {src_n} -> {tgt_n} (فقط en و fa مجاز است).")

    beam_n = max(1, min(8, int(beam)))
    tone_n = str(tone or "neutral").strip().lower()
    if tone_n not in SUPPORTED_TONES:
        tone_n = "neutral"

    root_p = Path(root)
    bpath = binary_path(root_p)
    if not bpath.is_file():
        raise FileNotFoundError(f"باینری tinytranslate-cli ساخته نشده است: {bpath}")

    mdir = models_dir(root_p)
    missing = [f for f in _required_files_for_pair(src_n, tgt_n) if not _is_valid_pack(mdir / f)]
    if missing:
        raise FileNotFoundError(
            f"فایل‌های مدل TinyTranslate در {mdir} ناقص است ({', '.join(missing)}). ابتدا مدل‌ها را دانلود کنید."
        )
    return bpath, mdir, src_n, tgt_n, beam_n, tone_n


def translate_text(
    root: Path,
    text: str,
    src: str = "en",
    tgt: str = "fa",
    beam: int = DEFAULT_BEAM,
    tone: str = "neutral",
    is_html: bool = False,
    threads: int | None = None,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """Translate a single text block using native tinytranslate-cli."""
    if not str(text or "").strip():
        return {"src": src, "tgt": tgt, "text": ""}

    bpath, mdir, src_n, tgt_n, beam_n, tone_n = _validate_request(root, src, tgt, beam, tone)
    th = max(1, min(16, int(threads if threads is not None else _default_threads())))

    with tempfile.TemporaryDirectory(prefix="tinytranslate_") as td:
        txt_file = Path(td) / "input.txt"
        txt_file.write_text(str(text), encoding="utf-8")
        cmd = [
            str(bpath),
            "--models-dir",
            str(mdir),
            "--src",
            src_n,
            "--tgt",
            tgt_n,
            "--text-file",
            str(txt_file),
            "--beam",
            str(beam_n),
            "--tone",
            tone_n,
            "--threads",
            str(th),
        ]
        if is_html:
            cmd.append("--html")

        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            while proc.poll() is None:
                if cancel_event and cancel_event.is_set():
                    proc.terminate()
                    try:
                        proc.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                    raise RuntimeError("عملیات ترجمه لغو شد.")
                time.sleep(0.05)
            out_b, err_b = proc.communicate()
        finally:
            if proc.poll() is None:
                proc.kill()

        if proc.returncode != 0:
            err = err_b.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"tinytranslate-cli failed (rc={proc.returncode}): {err}")
        raw = out_b.decode("utf-8", errors="replace").strip()
        return json.loads(raw)


def translate_batch(
    root: Path,
    texts: list[str],
    src: str = "en",
    tgt: str = "fa",
    beam: int = DEFAULT_BEAM,
    tone: str = "neutral",
    is_html: bool = False,
    threads: int | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> list[str]:
    """Translate a list of subtitle cues or paragraphs in one model load with live progress & cancel."""
    if not texts:
        return []

    bpath, mdir, src_n, tgt_n, beam_n, tone_n = _validate_request(root, src, tgt, beam, tone)
    th = max(1, min(16, int(threads if threads is not None else _default_threads())))
    total = len(texts)

    with tempfile.TemporaryDirectory(prefix="tinytranslate_batch_") as td:
        batch_file = Path(td) / "batch.jsonl"
        lines = [json.dumps(str(t or ""), ensure_ascii=False) for t in texts]
        batch_file.write_text("\n".join(lines) + "\n", encoding="utf-8")

        cmd = [
            str(bpath),
            "--models-dir",
            str(mdir),
            "--src",
            src_n,
            "--tgt",
            tgt_n,
            "--batch-file",
            str(batch_file),
            "--beam",
            str(beam_n),
            "--tone",
            tone_n,
            "--threads",
            str(th),
        ]
        if is_html:
            cmd.append("--html")

        if on_progress:
            on_progress({"stage": f"بارگذاری مدل آفلاین ({src_n} → {tgt_n})...", "progress": 2, "eta_s": None})

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=0,
        )
        results: list[str] = [""] * total
        started_t = time.monotonic()
        stderr_chunks: list[bytes] = []

        def _drain_stderr() -> None:
            if proc.stderr is None:
                return
            try:
                while True:
                    chunk = proc.stderr.read(4096)
                    if not chunk:
                        break
                    stderr_chunks.append(chunk)
                    if len(stderr_chunks) > 32:
                        del stderr_chunks[:16]
            except Exception:
                pass

        stderr_thread = threading.Thread(target=_drain_stderr, daemon=True)
        stderr_thread.start()

        def _cancel_watcher() -> None:
            if cancel_event is None:
                return
            while proc.poll() is None:
                if cancel_event.is_set():
                    proc.terminate()
                    break
                time.sleep(0.08)

        watcher: threading.Thread | None = None
        if cancel_event is not None:
            watcher = threading.Thread(target=_cancel_watcher, daemon=True)
            watcher.start()

        try:
            assert proc.stdout is not None
            for raw_line in iter(proc.stdout.readline, b""):
                if cancel_event and cancel_event.is_set():
                    proc.terminate()
                    raise RuntimeError("عملیات ترجمه لغو شد.")
                decoded = raw_line.decode("utf-8", errors="replace").strip()
                if not decoded:
                    continue
                rec = json.loads(decoded)
                idx = int(rec["index"])
                if 0 <= idx < total:
                    results[idx] = str(rec.get("text", ""))
                done_count = idx + 1
                elapsed = max(0.01, time.monotonic() - started_t)
                eta = int(round((elapsed / done_count) * (total - done_count))) if done_count < total else 0
                if on_progress:
                    pct = min(99, max(5, int((done_count / total) * 100)))
                    on_progress(
                        {
                            "stage": f"ترجمه خط {done_count} از {total} ({src_n} → {tgt_n})...",
                            "progress": pct,
                            "eta_s": eta,
                        }
                    )
            proc.wait()
            stderr_thread.join(timeout=2.0)
            stderr_txt = b"".join(stderr_chunks).decode("utf-8", errors="replace").strip()
        finally:
            if proc.poll() is None:
                proc.kill()
            stderr_thread.join(timeout=1.0)
            if watcher is not None:
                watcher.join(timeout=1.0)

        if cancel_event and cancel_event.is_set():
            raise RuntimeError("عملیات ترجمه لغو شد.")
        if proc.returncode != 0:
            raise RuntimeError(f"tinytranslate-cli batch failed (rc={proc.returncode}): {stderr_txt}")

    return results
