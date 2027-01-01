"""Real-time System Audio Loopback (WASAPI) Live Captions & Offline Translation Engine.

Streams Windows default speaker/headphone output (or any chosen output/mic) into
`tinyasr-cli --stream` (tinyasr::Session 320ms live recognition + Silero VAD + EOU)
and pipes utterances through a warm persistent `tinytranslate-cli --stream` worker.
Broadcasts live partial/committed captions + audio VU level to SSE clients and the
native always-on-top desktop overlay (`server/live_overlay.py`).
"""

from __future__ import annotations

import json
import math
import os
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import wave
from fractions import Fraction
from pathlib import Path
from typing import Any

import numpy as np
from scipy.signal import resample_poly

from server.glossary import mask_text_with_glossary, unmask_text_with_glossary
from server.languages import best_asr_model_for_lang, default_target_for, get_lang_info, normalize_lang_code
from server.live_overlay import DEFAULT_OVERLAY_CONFIG, compute_reading_hold_sec
from server.settings_store import SettingsStore
from server.subtitles import format_srt
from server.tinyasr_bridge import (
    MODEL_SPECS as ASR_MODEL_SPECS,
    binary_path as asr_binary_path,
    detect_audio_language,
    get_asr_status,
    models_dir as asr_models_dir,
)
from server.tinytranslate_bridge import (
    binary_path as tr_binary_path,
    get_translate_status,
    models_dir as tr_models_dir,
)
from server.translation_service import TranslationService
from server.translations_store import TranslationStore


_ABBREV_SET = {"dr.", "mr.", "mrs.", "ms.", "prof.", "st.", "vs.", "etc.", "e.g.", "i.e.", "u.s.", "u.k.", "no."}
_CONJUNCTION_SET = {
    "and", "but", "so", "because", "which", "that", "then", "while", "or", "when", "if", "although", "however",
    "و", "اما", "ولی", "که", "چون", "اگر", "بعد", "بنابراین",
}
_PUNCT_STRIP_RE = re.compile(r"^[\W_]+|[\W_]+$", re.UNICODE)


def _norm_token(word: str) -> str:
    return _PUNCT_STRIP_RE.sub("", word).lower()


def strip_consumed_prefix(text: str, rolled_tokens: list[str]) -> str:
    """Remove leading words already rolled up from the current un-committed ASR turn."""
    words = str(text or "").split()
    if not words or not rolled_tokens:
        return " ".join(words)
    n_roll = len(rolled_tokens)
    # Direct prefix match (tolerating punctuation/case shifts on ASR re-decode)
    if len(words) >= n_roll:
        matches = sum(1 for i in range(n_roll) if _norm_token(words[i]) == rolled_tokens[i])
        if matches >= max(1, n_roll - max(1, n_roll // 5)):
            return " ".join(words[n_roll:])
    # Fallback anchor search using the last 3 rolled tokens in case ASR inserted/dropped 1 word earlier
    anchor = rolled_tokens[-min(3, n_roll) :]
    a_len = len(anchor)
    search_end = min(len(words), n_roll + 4)
    for pos in range(max(0, n_roll - 4), max(0, search_end - a_len + 1)):
        if all(_norm_token(words[pos + k]) == anchor[k] for k in range(a_len)):
            return " ".join(words[pos + a_len :])
    return " ".join(words)


def extract_ready_clause(
    open_text: str,
    *,
    min_words_punct: int = 4,
    min_words_comma: int = 7,
    force_words: int = 12,
) -> tuple[str, str] | None:
    """Split a completed sentence or natural 7-12 word clause off the stable ASR `open` region."""
    words = str(open_text or "").split()
    n = len(words)
    if n < min_words_punct:
        return None

    # 1. Strong sentence-ending punctuation (. ? ! ؟)
    for i in range(min_words_punct - 1, n):
        w = words[i]
        lw = w.lower()
        if lw in _ABBREV_SET:
            continue
        if len(w) == 2 and w[1] == "." and w[0].isalpha():
            continue
        if w.endswith((".", "?", "!", "؟")) and (i < n - 1 or i + 1 >= 6):
            return " ".join(words[: i + 1]), " ".join(words[i + 1 :])

    # 2. Natural clause punctuation (, ، ; ؛ : —) with >= 2 trailing words for context
    if n >= min_words_comma + 2:
        for i in range(n - 3, min_words_comma - 2, -1):
            if words[i].endswith((",", "،", ";", "؛", ":", "—")):
                return " ".join(words[: i + 1]), " ".join(words[i + 1 :])

    # 3. Continuous unpunctuated fast speech: split cleanly around 8-12 words
    if n >= force_words + 2:
        for i in range(min(force_words, n - 2), min_words_comma - 1, -1):
            if _norm_token(words[i]) in _CONJUNCTION_SET:
                return " ".join(words[:i]), " ".join(words[i:])
        cut = min(force_words - 1, n - 2)
        return " ".join(words[:cut]), " ".join(words[cut:])

    return None


def list_audio_devices() -> dict[str, Any]:
    """Enumerate Windows WASAPI Loopback outputs and microphones via PyAudioWPatch."""
    if os.name != "nt":
        return {"supported": False, "reason": "ضبط مستقیم صدای سیستم (WASAPI Loopback) فعلاً اختصاصی ویندوز است.", "devices": []}
    try:
        import pyaudiowpatch as pyaudio  # type: ignore
    except Exception:
        return {
            "supported": False,
            "reason": "بسته PyAudioWPatch نصب نیست. دستور uv pip install PyAudioWPatch را اجرا کنید.",
            "devices": [],
        }

    p = pyaudio.PyAudio()
    devices: list[dict[str, Any]] = []
    try:
        default_lb_idx: int | None = None
        try:
            def_lb = p.get_default_wasapi_loopback()
            default_lb_idx = int(def_lb["index"])
            devices.append(
                {
                    "id": "default_loopback",
                    "index": default_lb_idx,
                    "name": f"صدای در حال پخش سیستم — {def_lb['name']}",
                    "rawName": def_lb["name"],
                    "kind": "loopback",
                    "sampleRate": int(def_lb["defaultSampleRate"]),
                    "channels": int(def_lb["maxInputChannels"]),
                    "isDefault": True,
                }
            )
        except Exception:
            pass

        for idx in range(p.get_device_count()):
            info = p.get_device_info_by_index(idx)
            max_in = int(info.get("maxInputChannels") or 0)
            if max_in <= 0:
                continue
            is_lb = bool(info.get("isLoopbackDevice"))
            if is_lb and idx == default_lb_idx:
                continue
            if is_lb:
                devices.append(
                    {
                        "id": f"dev_{idx}",
                        "index": idx,
                        "name": f"خروجی سیستم — {info['name']}",
                        "rawName": info["name"],
                        "kind": "loopback",
                        "sampleRate": int(info["defaultSampleRate"]),
                        "channels": max_in,
                        "isDefault": False,
                    }
                )

        # Also list real microphones (WASAPI preferred, deduplicated by name)
        seen_mics: set[str] = set()
        wasapi_host_idx: int | None = None
        try:
            wasapi_host_idx = int(p.get_host_api_info_by_type(pyaudio.paWASAPI)["index"])
        except Exception:
            pass

        for idx in range(p.get_device_count()):
            info = p.get_device_info_by_index(idx)
            max_in = int(info.get("maxInputChannels") or 0)
            if max_in <= 0 or bool(info.get("isLoopbackDevice")):
                continue
            if wasapi_host_idx is not None and int(info.get("hostApi", -1)) != wasapi_host_idx:
                continue
            rname = str(info.get("name") or "").strip()
            if not rname or rname in seen_mics:
                continue
            seen_mics.add(rname)
            devices.append(
                {
                    "id": f"dev_{idx}",
                    "index": idx,
                    "name": f"میکروفون — {rname}",
                    "rawName": rname,
                    "kind": "mic",
                    "sampleRate": int(info["defaultSampleRate"]),
                    "channels": max_in,
                    "isDefault": False,
                }
            )
    finally:
        p.terminate()

    return {"supported": True, "reason": "", "devices": devices}


class _PersistentTranslator:
    """Keeps one `tinytranslate-cli --stream` process warm in RAM for sub-60ms live translation."""

    def __init__(
        self,
        root_dir: Path,
        src_lang: str,
        tgt_lang: str,
        tone: str = "neutral",
        threads: int = 4,
    ) -> None:
        self.root_dir = Path(root_dir)
        self.src_lang = src_lang
        self.tgt_lang = tgt_lang
        self.tone = tone
        self.threads = max(1, min(16, int(threads)))
        self._proc: subprocess.Popen[bytes] | None = None
        self._lock = threading.Lock()

    def start(self) -> None:
        if self.src_lang == self.tgt_lang:
            return
        bpath = tr_binary_path(self.root_dir)
        mdir = tr_models_dir(self.root_dir)
        if not bpath.is_file():
            raise FileNotFoundError("باینری tinytranslate-cli ساخته نشده است.")
        st = get_translate_status(self.root_dir)
        if not (st.get("pair_ready") or {}).get(f"{self.src_lang}->{self.tgt_lang}"):
            raise FileNotFoundError(f"مدل ترجمه برای جفت زبان {self.src_lang} → {self.tgt_lang} نصب نیست.")

        cmd = [
            str(bpath),
            "--models-dir",
            str(mdir),
            "--src",
            self.src_lang,
            "--tgt",
            self.tgt_lang,
            "--stream",
            "--beam",
            "2",
            "--tone",
            self.tone,
            "--threads",
            str(self.threads),
        ]
        self._proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        assert self._proc.stdout is not None
        ready_line = self._proc.stdout.readline().decode("utf-8", errors="replace").strip()
        if not ready_line or '"ready"' not in ready_line:
            err = self._proc.stderr.read().decode("utf-8", errors="replace").strip() if self._proc.stderr else ""
            self.stop()
            raise RuntimeError(f"خطا در آماده‌سازی مترجم زنده: {err or ready_line}")

    def translate(self, text: str, *, beam: int = 1, glossary: list[dict[str, Any]] | None = None) -> str:
        raw = str(text or "").strip()
        if not raw:
            return ""
        if self.src_lang == self.tgt_lang:
            return raw

        masked, tokens, needs_html = mask_text_with_glossary(raw, glossary)
        b_tag = "B1" if beam <= 1 else ("B2" if beam == 2 else "B4")
        prefix = f"{b_tag}H:" if needs_html else f"{b_tag}:"
        payload = f"{prefix}{json.dumps(masked, ensure_ascii=False)}\n".encode("utf-8")

        with self._lock:
            if not self._proc or self._proc.poll() is not None:
                return raw
            assert self._proc.stdin is not None and self._proc.stdout is not None
            try:
                self._proc.stdin.write(payload)
                self._proc.stdin.flush()
                out_line = self._proc.stdout.readline().decode("utf-8", errors="replace").strip()
                if not out_line:
                    return raw
                parsed = json.loads(out_line)
                tr_txt = str(parsed.get("text") or "").strip()
                return unmask_text_with_glossary(tr_txt, tokens) if tr_txt else raw
            except Exception:
                return raw

    def stop(self) -> None:
        proc = self._proc
        self._proc = None
        if proc is None:
            return
        try:
            if proc.stdin:
                proc.stdin.close()
        except Exception:
            pass
        try:
            proc.terminate()
            proc.wait(timeout=2.0)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


class LiveCaptionsManager:
    """Manages live system audio capture, streaming ASR/translation, SSE broadcast, and native overlay."""

    def __init__(
        self,
        root_dir: Path,
        settings: SettingsStore,
        store: TranslationStore,
        translator: TranslationService,
    ) -> None:
        self.root_dir = Path(root_dir).resolve()
        self.settings = settings
        self.store = store
        self.translator = translator

        self._lock = threading.Lock()
        self._running = False
        self._stop_ev = threading.Event()
        self._subscribers: list[queue.Queue[dict[str, Any]]] = []

        self._source_lang = "en"
        self._target_lang = "fa"
        self._device_id = "default_loopback"
        self._mode = "fast"  # fast | stable
        self._auto_detect_lang = False
        self._translate_enabled = True
        self._use_glossary = True
        self._tone = "neutral"
        self._level = 0
        self._status_text = "آماده"
        self._error = ""
        self._detected_lang = ""
        self._detected_percent = 0
        self._started_mono = 0.0

        self._partial_src = ""
        self._partial_tgt = ""
        self._cues: list[dict[str, Any]] = []
        self._last_partial_tr_ts = 0.0
        self._last_partial_tr_src = ""
        self._rolled_tokens: list[str] = []
        self._stage_seq = 0
        self._stage_prev: dict[str, Any] | None = None
        self._stage_active: dict[str, Any] | None = None

        # Workers
        self._asr_proc: subprocess.Popen[bytes] | None = None
        self._tr_worker: _PersistentTranslator | None = None
        self._capture_thread: threading.Thread | None = None
        self._asr_reader_thread: threading.Thread | None = None
        self._tr_queue: queue.Queue[tuple[str, dict[str, Any]] | None] = queue.Queue(maxsize=32)
        self._tr_thread: threading.Thread | None = None
        self._lid_buf_lock = threading.Lock()
        self._lid_pcm_chunks: list[bytes] = []
        self._lid_samples_collected = 0
        self._lid_triggered = False

        # Native overlay subprocess
        self._overlay_proc: subprocess.Popen[str] | None = None
        self._overlay_config: dict[str, Any] = self._load_overlay_config()

    def _load_overlay_config(self) -> dict[str, Any]:
        saved = self.settings.load()
        raw = saved.get("liveOverlay") if isinstance(saved.get("liveOverlay"), dict) else {}
        merged = {**DEFAULT_OVERLAY_CONFIG, **raw}
        if "displayMode" not in raw and "bilingual" in raw:
            merged["displayMode"] = "bilingual" if raw.get("bilingual") else "translated"
        if merged.get("displayMode") not in ("translated", "bilingual", "source"):
            merged["displayMode"] = "bilingual" if merged.get("bilingual", True) else "translated"
        merged["bilingual"] = merged["displayMode"] == "bilingual"
        merged["revealMode"] = "line" if str(merged.get("revealMode") or "").lower() == "line" else "word"
        merged["holdSec"] = round(max(2.0, min(8.0, float(merged.get("holdSec") or 4.5))), 1)
        return merged

    def _save_overlay_config(self) -> None:
        try:
            cur = self.settings.load()
            cur["liveOverlay"] = dict(self._overlay_config)
            self.settings.save(cur)
        except Exception:
            pass

    def _stage_payload_locked(self) -> dict[str, Any]:
        return {
            "prev": dict(self._stage_prev) if self._stage_prev else None,
            "active": dict(self._stage_active) if self._stage_active else None,
        }

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return {
                "running": self._running,
                "overlayOpen": self._overlay_proc is not None and self._overlay_proc.poll() is None,
                "sourceLang": self._source_lang,
                "targetLang": self._target_lang,
                "deviceId": self._device_id,
                "mode": self._mode,
                "autoDetectLang": self._auto_detect_lang,
                "translateEnabled": self._translate_enabled,
                "useGlossary": self._use_glossary,
                "tone": self._tone,
                "level": self._level,
                "statusText": self._status_text,
                "error": self._error,
                "detectedLang": self._detected_lang,
                "detectedPercent": self._detected_percent,
                "partialSource": self._partial_src,
                "partialTranslated": self._partial_tgt,
                "stage": self._stage_payload_locked(),
                "cues": list(self._cues[-200:]),
                "totalCues": len(self._cues),
                "overlayConfig": dict(self._overlay_config),
            }

    def subscribe(self) -> tuple[dict[str, Any], queue.Queue[dict[str, Any]]]:
        q: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=120)
        with self._lock:
            self._subscribers.append(q)
            snap = self._snapshot_locked()
        return snap, q

    def _snapshot_locked(self) -> dict[str, Any]:
        return {
            "type": "snapshot",
            "running": self._running,
            "overlayOpen": self._overlay_proc is not None and self._overlay_proc.poll() is None,
            "sourceLang": self._source_lang,
            "targetLang": self._target_lang,
            "deviceId": self._device_id,
            "mode": self._mode,
            "autoDetectLang": self._auto_detect_lang,
            "translateEnabled": self._translate_enabled,
            "useGlossary": self._use_glossary,
            "tone": self._tone,
            "level": self._level,
            "statusText": self._status_text,
            "error": self._error,
            "detectedLang": self._detected_lang,
            "detectedPercent": self._detected_percent,
            "partialSource": self._partial_src,
            "partialTranslated": self._partial_tgt,
            "stage": self._stage_payload_locked(),
            "cues": list(self._cues[-200:]),
            "totalCues": len(self._cues),
            "overlayConfig": dict(self._overlay_config),
        }

    def unsubscribe(self, q: queue.Queue[dict[str, Any]]) -> None:
        with self._lock:
            if q in self._subscribers:
                self._subscribers.remove(q)

    def _broadcast(self, event: dict[str, Any]) -> None:
        with self._lock:
            subs = list(self._subscribers)
        for q in subs:
            try:
                q.put_nowait(event)
            except queue.Full:
                try:
                    q.get_nowait()
                    q.put_nowait(event)
                except Exception:
                    pass

    # ===== NATIVE FLOATING OVERLAY CONTROL =====
    def _send_overlay(self, payload: dict[str, Any]) -> None:
        proc = self._overlay_proc
        if proc is None or proc.poll() is not None or proc.stdin is None:
            return
        try:
            proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
            proc.stdin.flush()
        except Exception:
            pass

    def open_overlay(self) -> dict[str, Any]:
        if os.name != "nt":
            raise RuntimeError("پنجره شناور بومی اختصاصی ویندوز است؛ در این سیستم از دکمه «پنجره شناور مرورگر (PiP)» استفاده کنید.")
        with self._lock:
            if self._overlay_proc is not None and self._overlay_proc.poll() is None:
                return self._snapshot_locked()
            proc = subprocess.Popen(
                [sys.executable, "-u", "-m", "server.live_overlay"],
                cwd=str(self.root_dir),
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
            )
            self._overlay_proc = proc
            cfg_copy = dict(self._overlay_config)

        def _watch_overlay() -> None:
            assert proc.stdout is not None
            for line in proc.stdout:
                s = line.strip()
                if not s:
                    continue
                try:
                    msg = json.loads(s)
                except Exception:
                    continue
                ev = msg.get("event")
                if ev == "moved":
                    with self._lock:
                        self._overlay_config["x"] = msg.get("x")
                        self._overlay_config["y"] = msg.get("y")
                    self._save_overlay_config()
                    self._broadcast({"type": "overlay_config", "overlayConfig": dict(self._overlay_config)})
                elif ev == "clickThrough":
                    with self._lock:
                        self._overlay_config["clickThrough"] = bool(msg.get("value"))
                    self._save_overlay_config()
                    self._broadcast({"type": "overlay_config", "overlayConfig": dict(self._overlay_config)})
                elif ev == "closed":
                    break
            with self._lock:
                if self._overlay_proc is proc:
                    self._overlay_proc = None
            self._broadcast({"type": "overlay_state", "overlayOpen": False})

        threading.Thread(target=_watch_overlay, daemon=True).start()
        self._send_overlay({"cmd": "config", "config": cfg_copy})
        with self._lock:
            stage_now = self._stage_payload_locked()
        if stage_now.get("prev") or stage_now.get("active"):
            self._send_overlay({"cmd": "stage", **stage_now})
        self._broadcast({"type": "overlay_state", "overlayOpen": True})
        return self.snapshot()

    def close_overlay(self) -> dict[str, Any]:
        with self._lock:
            proc = self._overlay_proc
            self._overlay_proc = None
        if proc is not None:
            try:
                if proc.stdin:
                    proc.stdin.write(json.dumps({"cmd": "quit"}) + "\n")
                    proc.stdin.flush()
                    proc.stdin.close()
            except Exception:
                pass
            try:
                proc.terminate()
                proc.wait(timeout=1.5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        self._broadcast({"type": "overlay_state", "overlayOpen": False})
        return self.snapshot()

    def update_overlay_config(self, patch: dict[str, Any]) -> dict[str, Any]:
        allowed = set(DEFAULT_OVERLAY_CONFIG.keys())
        clean = {k: v for k, v in (patch or {}).items() if k in allowed}
        if "displayMode" in clean:
            dm = str(clean["displayMode"] or "").strip().lower()
            clean["displayMode"] = dm if dm in ("translated", "bilingual", "source") else "bilingual"
            clean["bilingual"] = clean["displayMode"] == "bilingual"
        elif "bilingual" in clean:
            clean["bilingual"] = bool(clean["bilingual"])
            clean["displayMode"] = "bilingual" if clean["bilingual"] else "translated"
        if "revealMode" in clean:
            clean["revealMode"] = "line" if str(clean["revealMode"] or "").strip().lower() == "line" else "word"
        if "holdSec" in clean:
            try:
                clean["holdSec"] = round(max(2.0, min(8.0, float(clean["holdSec"]))), 1)
            except (TypeError, ValueError):
                clean["holdSec"] = 4.5
        with self._lock:
            self._overlay_config.update(clean)
            cfg_copy = dict(self._overlay_config)
        self._save_overlay_config()
        self._send_overlay({"cmd": "config", "config": cfg_copy})
        self._broadcast({"type": "overlay_config", "overlayConfig": cfg_copy})
        return cfg_copy

    # ===== LIVE STREAMING PIPELINE =====
    def start(
        self,
        *,
        source_lang: str = "en",
        target_lang: str = "fa",
        device_id: str = "default_loopback",
        mode: str = "fast",
        auto_detect_lang: bool = False,
        translate_enabled: bool = True,
        use_glossary: bool = True,
        tone: str = "neutral",
        open_native_overlay: bool = False,
    ) -> dict[str, Any]:
        self.stop(close_overlay=False)

        src = normalize_lang_code(source_lang, default="en")
        tgt = normalize_lang_code(target_lang, default=default_target_for(src))
        asr_st = get_asr_status(self.root_dir)
        model_key = best_asr_model_for_lang(src, asr_st.get("installed_models"))
        if not model_key:
            raise ValueError(f"مدل تشخیص گفتار (TinyASR) برای زبان «{get_lang_info(src)['faName']}» نصب نیست.")
        mfile = asr_models_dir(self.root_dir) / ASR_MODEL_SPECS[model_key]["filename"]
        vadfile = asr_models_dir(self.root_dir) / ASR_MODEL_SPECS["vad"]["filename"]
        bpath = asr_binary_path(self.root_dir)
        if not bpath.is_file() or not mfile.is_file() or not vadfile.is_file():
            raise FileNotFoundError("باینری یا فایل مدل TinyASR آماده نیست.")

        saved_settings = self.settings.load()
        threads = max(1, min(16, int(saved_settings.get("threads") or 4)))

        # Start persistent translator first if translation is enabled and src != tgt
        tr_worker: _PersistentTranslator | None = None
        if translate_enabled and src != tgt:
            tr_worker = _PersistentTranslator(
                self.root_dir,
                src_lang=src,
                tgt_lang=tgt,
                tone=tone,
                threads=max(1, min(4, threads)),
            )
            tr_worker.start()

        # Start streaming tinyasr-cli
        asr_cmd = [
            str(bpath),
            "--stream",
            "--model",
            str(mfile),
            "--vad",
            str(vadfile),
            "--lang",
            src,
            "--threads",
            str(threads),
            "--beam",
            "2",
        ]
        asr_proc = subprocess.Popen(
            asr_cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        assert asr_proc.stdout is not None
        ready_line = asr_proc.stdout.readline().decode("utf-8", errors="replace").strip()
        if not ready_line or '"ready"' not in ready_line:
            err = asr_proc.stderr.read().decode("utf-8", errors="replace").strip() if asr_proc.stderr else ""
            try:
                asr_proc.kill()
            except Exception:
                pass
            if tr_worker:
                tr_worker.stop()
            raise RuntimeError(f"خطا در راه‌اندازی TinyASR زنده: {err or ready_line}")

        with self._lock:
            self._stop_ev.clear()
            self._running = True
            self._source_lang = src
            self._target_lang = tgt
            self._device_id = device_id or "default_loopback"
            self._mode = "stable" if mode == "stable" else "fast"
            self._auto_detect_lang = bool(auto_detect_lang)
            self._translate_enabled = bool(translate_enabled)
            self._use_glossary = bool(use_glossary)
            self._tone = tone or "neutral"
            self._error = ""
            self._status_text = "در حال شنیدن صدای سیستم..."
            self._started_mono = time.monotonic()
            self._partial_src = ""
            self._partial_tgt = ""
            self._last_partial_tr_ts = 0.0
            self._last_partial_tr_src = ""
            self._rolled_tokens = []
            self._asr_proc = asr_proc
            self._tr_worker = tr_worker
            self._tr_queue = queue.Queue(maxsize=32)

        with self._lid_buf_lock:
            self._lid_pcm_chunks = []
            self._lid_samples_collected = 0
            self._lid_triggered = False

        if open_native_overlay and os.name == "nt":
            try:
                self.open_overlay()
            except Exception:
                pass

        self._tr_thread = threading.Thread(target=self._translation_loop, daemon=True)
        self._asr_reader_thread = threading.Thread(target=self._asr_reader_loop, args=(asr_proc,), daemon=True)
        self._capture_thread = threading.Thread(target=self._audio_capture_loop, args=(asr_proc,), daemon=True)
        self._tr_thread.start()
        self._asr_reader_thread.start()
        self._capture_thread.start()

        self._broadcast({"type": "status", "running": True, "statusText": self._status_text, "error": ""})
        return self.snapshot()

    def stop(self, *, close_overlay: bool = False) -> dict[str, Any]:
        self._stop_ev.set()
        with self._lock:
            asr_proc = self._asr_proc
            tr_worker = self._tr_worker
            self._asr_proc = None
            self._tr_worker = None
            self._running = False
            self._level = 0
            self._status_text = "متوقف شده"

        if asr_proc is not None:
            try:
                if asr_proc.stdin:
                    asr_proc.stdin.close()
            except Exception:
                pass
            try:
                asr_proc.terminate()
                asr_proc.wait(timeout=1.5)
            except Exception:
                try:
                    asr_proc.kill()
                except Exception:
                    pass

        try:
            self._tr_queue.put_nowait(None)
        except Exception:
            pass
        if tr_worker is not None:
            tr_worker.stop()

        if close_overlay:
            self.close_overlay()

        self._broadcast({"type": "status", "running": False, "level": 0, "statusText": "متوقف شده", "error": ""})
        return self.snapshot()

    def clear_transcript(self) -> dict[str, Any]:
        with self._lock:
            self._cues = []
            self._partial_src = ""
            self._partial_tgt = ""
            self._rolled_tokens = []
            self._stage_prev = None
            self._stage_active = None
        self._send_overlay({"cmd": "clear"})
        self._broadcast({"type": "cleared"})
        return self.snapshot()

    def update_live_options(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            if "mode" in patch:
                self._mode = "stable" if patch["mode"] == "stable" else "fast"
            if "translateEnabled" in patch:
                self._translate_enabled = bool(patch["translateEnabled"])
            if "useGlossary" in patch:
                self._use_glossary = bool(patch["useGlossary"])
        self._broadcast(
            {
                "type": "options",
                "mode": self._mode,
                "translateEnabled": self._translate_enabled,
                "useGlossary": self._use_glossary,
            }
        )
        return self.snapshot()

    def export_srt(self, mode: str = "translated") -> str:
        with self._lock:
            cues = list(self._cues)
        return format_srt(cues, mode=mode if mode in ("translated", "bilingual", "source") else "translated")

    def save_to_session(self, title: str = "") -> dict[str, Any]:
        with self._lock:
            cues = [dict(c) for c in self._cues]
            src = self._source_lang
            tgt = self._target_lang
        if not cues:
            raise ValueError("هنوز هیچ جمله ثبت‌شده‌ای برای ذخیره وجود ندارد.")
        created = self.store.create(
            title=title.strip() or f"زیرنویس زنده ({get_lang_info(src)['faName']} ← {get_lang_info(tgt)['faName']})",
            input_type="subtitle",
            source_lang=src,
            target_lang=tgt,
        )
        created["cues"] = cues
        created["translatedText"] = "\n".join(
            str(c.get("translatedText") or "").strip() for c in cues if str(c.get("translatedText") or "").strip()
        )
        created["sourceText"] = "\n".join(
            str(c.get("sourceText") or "").strip() for c in cues if str(c.get("sourceText") or "").strip()
        )
        saved = self.store.save(created["id"], created)
        exported = self.translator.export_text_and_subtitles(saved["id"], saved)
        return exported["session"]

    def trigger_detect_language_now(self) -> dict[str, Any]:
        """Run TinyLID on the buffered live audio chunks and auto-switch ASR if another language is detected."""
        with self._lid_buf_lock:
            raw_pcm = b"".join(self._lid_pcm_chunks)
        if len(raw_pcm) < 16_000 * 2 * 1.5:
            raise ValueError("حداقل ۲ ثانیه گفتار زنده برای تشخیص خودکار زبان لازم است.")

        with tempfile.TemporaryDirectory(prefix="live_lid_") as td:
            wav_p = Path(td) / "live_sample.wav"
            with wave.open(str(wav_p), "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(16000)
                wf.writeframes(raw_pcm)
            det = detect_audio_language(self.root_dir, wav_p, top_k=3, threads=4)

        lang = str(det.get("language") or "")
        pct = int(det.get("percent") or 0)
        with self._lock:
            self._detected_lang = lang
            self._detected_percent = pct
            cur_src = self._source_lang
            cur_tgt = self._target_lang
            was_running = self._running
            cur_dev = self._device_id
            cur_mode = self._mode
            cur_tr = self._translate_enabled
            cur_gl = self._use_glossary
            cur_tone = self._tone

        self._broadcast({"type": "detected_lang", "detectedLang": lang, "detectedPercent": pct, "detection": det})

        # Auto-switch live ASR to the detected language if installed and confident >= 55%
        if lang and lang != cur_src and pct >= 55 and was_running:
            asr_st = get_asr_status(self.root_dir)
            if best_asr_model_for_lang(lang, asr_st.get("installed_models")):
                next_tgt = default_target_for(lang) if lang == cur_tgt else cur_tgt
                self.start(
                    source_lang=lang,
                    target_lang=next_tgt,
                    device_id=cur_dev,
                    mode=cur_mode,
                    auto_detect_lang=False,
                    translate_enabled=cur_tr,
                    use_glossary=cur_gl,
                    tone=cur_tone,
                    open_native_overlay=False,
                )
        return det

    # ===== INTERNAL WORKER LOOPS =====
    def _audio_capture_loop(self, asr_proc: subprocess.Popen[bytes]) -> None:
        try:
            import pyaudiowpatch as pyaudio  # type: ignore
        except Exception as exc:
            self._fail_runtime(f"خطا در بارگذاری PyAudioWPatch: {exc}")
            return

        p = pyaudio.PyAudio()
        stream = None
        try:
            dev_info = self._resolve_pyaudio_device(p, self._device_id)
            sr = int(dev_info["defaultSampleRate"])
            ch = max(1, int(dev_info["maxInputChannels"]))
            # Read ~100ms native frames for responsive VU meter and smooth streaming
            frames_per_buf = max(256, int(round(sr * 0.1)))
            ratio = Fraction(16000, sr).limit_denominator(500)
            up, down = ratio.numerator, ratio.denominator

            stream = p.open(
                format=pyaudio.paInt16,
                channels=ch,
                rate=sr,
                input=True,
                input_device_index=int(dev_info["index"]),
                frames_per_buffer=frames_per_buf,
            )

            last_vu_ts = 0.0
            while not self._stop_ev.is_set() and asr_proc.poll() is None:
                try:
                    raw = stream.read(frames_per_buf, exception_on_overflow=False)
                except Exception:
                    if self._stop_ev.is_set():
                        break
                    time.sleep(0.05)
                    continue

                arr = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
                if ch > 1:
                    arr = arr.reshape(-1, ch).mean(axis=1)

                rms = float(np.sqrt(np.mean(arr * arr))) if arr.size else 0.0
                vu = min(100, int(round(min(1.0, math.sqrt(rms) * 1.9) * 100)))
                now = time.monotonic()
                if now - last_vu_ts >= 0.12:
                    last_vu_ts = now
                    with self._lock:
                        self._level = vu
                    self._broadcast({"type": "level", "level": vu})

                if sr != 16000:
                    mono16 = resample_poly(arr, up, down).astype(np.float32)
                else:
                    mono16 = arr
                pcm16 = np.clip(mono16 * 32767.0, -32768, 32767).astype("<i2").tobytes()

                # Keep rolling 6s buffer for TinyLID auto-detection
                if vu >= 4:
                    with self._lid_buf_lock:
                        self._lid_pcm_chunks.append(pcm16)
                        self._lid_samples_collected += len(pcm16) // 2
                        while self._lid_samples_collected > 16000 * 8 and len(self._lid_pcm_chunks) > 1:
                            dropped = self._lid_pcm_chunks.pop(0)
                            self._lid_samples_collected -= len(dropped) // 2
                        should_auto_lid = (
                            self._auto_detect_lang
                            and not self._lid_triggered
                            and self._lid_samples_collected >= 16000 * 4
                        )
                        if should_auto_lid:
                            self._lid_triggered = True
                    if should_auto_lid:
                        threading.Thread(target=self._safe_auto_lid, daemon=True).start()

                if asr_proc.stdin:
                    try:
                        asr_proc.stdin.write(pcm16)
                        asr_proc.stdin.flush()
                    except (BrokenPipeError, OSError):
                        break
        except Exception as exc:
            if not self._stop_ev.is_set():
                self._fail_runtime(f"خطا در ضبط صدای سیستم: {exc}")
        finally:
            try:
                if stream is not None:
                    stream.stop_stream()
                    stream.close()
            except Exception:
                pass
            p.terminate()

    def _safe_auto_lid(self) -> None:
        try:
            self.trigger_detect_language_now()
        except Exception:
            pass

    def _resolve_pyaudio_device(self, p: Any, device_id: str) -> dict[str, Any]:
        if not device_id or device_id == "default_loopback":
            return p.get_default_wasapi_loopback()
        if device_id.startswith("dev_"):
            idx = int(device_id[4:])
            return p.get_device_info_by_index(idx)
        return p.get_default_wasapi_loopback()

    def _asr_reader_loop(self, asr_proc: subprocess.Popen[bytes]) -> None:
        assert asr_proc.stdout is not None
        try:
            for raw_line in asr_proc.stdout:
                if self._stop_ev.is_set():
                    break
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                try:
                    ev = json.loads(line)
                except Exception:
                    continue
                etype = ev.get("type")
                if etype == "partial":
                    txt = str(ev.get("text") or "").strip()
                    open_txt = str(ev.get("open") or "").strip()
                    tail_txt = str(ev.get("tail") or "").strip()
                    # Drop stale pending partials so translation never falls behind
                    try:
                        self._tr_queue.put_nowait(("partial", {"text": txt, "open": open_txt, "tail": tail_txt}))
                    except queue.Full:
                        pass
                elif etype == "commit":
                    txt = str(ev.get("text") or "").strip()
                    if not txt:
                        continue
                    # Commits must never be dropped
                    self._tr_queue.put(("commit", {"text": txt, "start": ev.get("start"), "end": ev.get("end")}))
        except Exception:
            pass

    def _emit_finalized_clause(
        self,
        src_txt: str,
        *,
        tr_enabled: bool,
        tr_worker: _PersistentTranslator | None,
        glossary: list[dict[str, Any]],
        start_s: float | None = None,
        end_s: float | None = None,
        promote_to_prev: bool = False,
    ) -> None:
        clean_src = " ".join(str(src_txt or "").split()).strip()
        if not clean_src:
            return
        tgt_txt = (
            tr_worker.translate(clean_src, beam=2, glossary=glossary)
            if (tr_enabled and tr_worker is not None)
            else clean_src
        )
        elapsed = max(0.0, time.monotonic() - self._started_mono)
        st_s = float(start_s if start_s is not None else max(0.0, elapsed - 2.4))
        en_s = float(end_s if end_s is not None else max(st_s + 0.4, elapsed))

        with self._lock:
            base_hold = float(self._overlay_config.get("holdSec", 4.5))
            hold_s = compute_reading_hold_sec(tgt_txt or clean_src, base_hold)
            idx = len(self._cues) + 1
            cue = {
                "id": f"cue_{idx:04d}",
                "index": idx,
                "start": round(st_s, 3),
                "end": round(max(st_s + 0.25, en_s), 3),
                "sourceText": clean_src,
                "translatedText": tgt_txt,
            }
            self._cues.append(cue)

            self._stage_seq += 1
            finalized_slot = {
                "source": clean_src,
                "translated": tgt_txt,
                "partial": False,
                "holdSec": hold_s,
                "seq": self._stage_seq,
            }

            if promote_to_prev:
                # Mid-monologue auto-rollup: this clause goes straight to top reading slot!
                self._stage_prev = finalized_slot
                self._stage_active = None
            else:
                # If a different finalized sentence was sitting in active, roll it up to prev first
                if (
                    self._stage_active
                    and not self._stage_active.get("partial")
                    and (
                        self._stage_active.get("source") != clean_src
                        or self._stage_active.get("translated") != tgt_txt
                    )
                ):
                    prev_text = self._stage_active.get("translated") or self._stage_active.get("source") or ""
                    self._stage_prev = {
                        **self._stage_active,
                        "partial": False,
                        "holdSec": compute_reading_hold_sec(prev_text, base_hold),
                    }
                self._stage_active = finalized_slot

            self._partial_src = ""
            self._partial_tgt = ""
            self._last_partial_tr_src = ""
            self._last_partial_tr_ts = 0.0
            stage_payload = self._stage_payload_locked()

        self._broadcast({"type": "commit", "cue": cue, "totalCues": idx, "stage": stage_payload})
        self._send_overlay({"cmd": "stage", **stage_payload})

    def _translation_loop(self) -> None:
        while not self._stop_ev.is_set():
            try:
                item = self._tr_queue.get(timeout=0.3)
            except queue.Empty:
                continue
            if item is None:
                break
            kind, data = item
            # Coalesce consecutive partials so we always translate only the freshest text
            if kind == "partial":
                while True:
                    try:
                        nxt = self._tr_queue.get_nowait()
                    except queue.Empty:
                        break
                    if nxt is None:
                        return
                    if nxt[0] == "commit":
                        kind, data = nxt
                        break
                    data = nxt[1]

            with self._lock:
                mode = self._mode
                tr_enabled = self._translate_enabled
                use_glossary = self._use_glossary
                tr_worker = self._tr_worker
                display_mode = str(self._overlay_config.get("displayMode") or "bilingual")
                reveal_mode = str(self._overlay_config.get("revealMode") or "word")
                base_hold = float(self._overlay_config.get("holdSec", 4.5))

            glossary = (self.settings.load().get("glossary") or []) if use_glossary else []

            if kind == "partial":
                raw_full = str(data.get("text") or "").strip()
                raw_open = str(data.get("open") or "").strip()

                # 1. Strip any clauses we already auto-rolled up during this long continuous turn
                rem_open = strip_consumed_prefix(raw_open, self._rolled_tokens)
                # 2. Check if a complete sentence or natural 7-12 word clause is ready to roll up!
                while True:
                    split = extract_ready_clause(rem_open)
                    if not split:
                        break
                    clause_src, rem_open = split
                    self._rolled_tokens.extend(_norm_token(w) for w in clause_src.split() if _norm_token(w))
                    rem_after = strip_consumed_prefix(raw_full, self._rolled_tokens)
                    self._emit_finalized_clause(
                        clause_src,
                        tr_enabled=tr_enabled,
                        tr_worker=tr_worker,
                        glossary=glossary,
                        promote_to_prev=bool(rem_after.strip()),
                    )

                src_txt = strip_consumed_prefix(raw_full, self._rolled_tokens)
                tgt_txt = ""
                now = time.monotonic()

                if not src_txt:
                    with self._lock:
                        self._partial_src = ""
                        self._partial_tgt = ""
                    continue

                with self._lock:
                    self._partial_src = src_txt

                # In `line` mode, skip partial translation redraws; only finalized clauses & commits show
                if reveal_mode == "line":
                    self._broadcast({"type": "partial", "sourceText": src_txt, "translatedText": ""})
                    continue

                if mode == "fast" and tr_enabled and tr_worker is not None:
                    # Throttle partial translation to ~360ms to keep CPU cool and overlay silky
                    if src_txt != self._last_partial_tr_src and (now - self._last_partial_tr_ts >= 0.36):
                        tgt_txt = tr_worker.translate(src_txt, beam=1, glossary=glossary)
                        self._last_partial_tr_ts = time.monotonic()
                        self._last_partial_tr_src = src_txt
                        with self._lock:
                            self._partial_tgt = tgt_txt
                    else:
                        with self._lock:
                            tgt_txt = self._partial_tgt
                elif not tr_enabled:
                    tgt_txt = src_txt
                    with self._lock:
                        self._partial_tgt = tgt_txt
                else:
                    # Stable mode: keep translated empty until clause/commit finishes
                    tgt_txt = ""

                # Update live 2-line roll-up stage: roll previous finalized active sentence UP to prev
                # ONLY when the new partial actually has text ready for the chosen displayMode
                has_displayable_partial = bool(
                    src_txt if (display_mode == "source" or not tr_enabled) else (tgt_txt or display_mode == "bilingual")
                )
                stage_payload: dict[str, Any] | None = None
                if has_displayable_partial:
                    with self._lock:
                        if self._stage_active and not self._stage_active.get("partial"):
                            prev_txt = self._stage_active.get("translated") or self._stage_active.get("source") or ""
                            self._stage_prev = {
                                **self._stage_active,
                                "partial": False,
                                "holdSec": compute_reading_hold_sec(prev_txt, base_hold),
                            }
                            self._stage_seq += 1
                            active_seq = self._stage_seq
                        elif self._stage_active and self._stage_active.get("partial"):
                            active_seq = int(self._stage_active.get("seq") or self._stage_seq)
                        else:
                            self._stage_seq += 1
                            active_seq = self._stage_seq

                        tr_for_stage = tgt_txt if tr_enabled else src_txt
                        self._stage_active = {
                            "source": src_txt,
                            "translated": tr_for_stage,
                            "partial": True,
                            "holdSec": compute_reading_hold_sec(tr_for_stage or src_txt, base_hold),
                            "seq": active_seq,
                        }
                        stage_payload = self._stage_payload_locked()

                self._broadcast(
                    {
                        "type": "partial",
                        "sourceText": src_txt,
                        "translatedText": tgt_txt,
                        **({"stage": stage_payload} if stage_payload is not None else {}),
                    }
                )
                if stage_payload is not None:
                    self._send_overlay({"cmd": "stage", **stage_payload})

            elif kind == "commit":
                raw_commit = str(data.get("text") or "").strip()
                remainder = strip_consumed_prefix(raw_commit, self._rolled_tokens)
                self._rolled_tokens = []
                if remainder:
                    self._emit_finalized_clause(
                        remainder,
                        tr_enabled=tr_enabled,
                        tr_worker=tr_worker,
                        glossary=glossary,
                        start_s=data.get("start"),
                        end_s=data.get("end"),
                        promote_to_prev=False,
                    )
                else:
                    # Entire turn was already cleanly emitted via clause auto-rollup
                    with self._lock:
                        self._partial_src = ""
                        self._partial_tgt = ""
                        self._last_partial_tr_src = ""

    def _fail_runtime(self, message: str) -> None:
        with self._lock:
            self._error = message
            self._running = False
            self._status_text = "خطا"
            self._level = 0
        self._broadcast({"type": "status", "running": False, "level": 0, "statusText": "خطا", "error": message})
