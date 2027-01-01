"""Direct bridge to pokka-voice-studio modules, shared gui_data/, and segmented TTS stitcher."""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import io
import json
import os
import re
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

DEFAULT_POKKA_DIR = Path(
    os.environ.get(
        "POKKA_STUDIO_DIR",
        str(Path(__file__).resolve().parents[2] / "pokka-voice-studio"),
    )
)

STANDALONE_PROFILES: list[dict[str, Any]] = [
    {
        "id": "builtin-news",
        "name": "گوینده خبری (شفاف و پرانرژی)",
        "settings": {"temp": 0.25, "speed": 1.0, "pause_seconds": 0.18, "paragraph_pause_seconds": 0.38},
        "geminiStyle": "Speak clearly in natural, engaging Persian news narrator style with crisp pacing.",
    },
    {
        "id": "builtin-dub",
        "name": "دوبله روان و طبیعی (کلیپ و ویدیو)",
        "settings": {"temp": 0.3, "speed": 1.0, "pause_seconds": 0.12, "paragraph_pause_seconds": 0.25},
        "geminiStyle": "Speak in natural, conversational Persian voiceover dubbing style with clear diction.",
    },
    {
        "id": "builtin-story",
        "name": "استوری سریع و صمیمی",
        "settings": {"temp": 0.35, "speed": 1.04, "pause_seconds": 0.14, "paragraph_pause_seconds": 0.28},
        "geminiStyle": "Speak in upbeat, friendly Persian social-media short video style.",
    },
]

STANDALONE_GEMINI_VOICES: list[dict[str, str]] = [
    {"id": "Sadaltager", "name": "Sadaltager", "desc": "خبری و رسا"},
    {"id": "Puck", "name": "Puck", "desc": "پرانرژی و صمیمی"},
    {"id": "Kore", "name": "Kore", "desc": "شفاف و متعادل"},
    {"id": "Aoede", "name": "Aoede", "desc": "نرم و روایی"},
    {"id": "Fenrir", "name": "Fenrir", "desc": "عمیق و مستند"},
    {"id": "Zephyr", "name": "Zephyr", "desc": "مدرن و روان"},
    {"id": "Charon", "name": "Charon", "desc": "جدی و تحلیلی"},
    {"id": "Orus", "name": "Orus", "desc": "محکم و استودیویی"},
]

STANDALONE_GEMINI_TTS_MODEL = "gemini-2.5-flash-preview-tts"

_FA_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩٫", "01234567890123456789.")
_PAUSE_TAG_RE = re.compile(
    r"\[\s*(?:مکث|pause)\s*[:：]\s*([0-9۰-۹٠-٩]+(?:[.,٫][0-9۰-۹٠-٩]+)?)\s*(?:s|ثانیه)?\s*\]",
    re.IGNORECASE,
)


def _load_module(name: str, file_path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, file_path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Unable to load {file_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _split_inline_pauses(text: str) -> list[tuple[str, float]]:
    segments: list[tuple[str, float]] = []
    pos = 0
    for m in _PAUSE_TAG_RE.finditer(text):
        chunk = text[pos : m.start()].strip()
        raw_sec = m.group(1).translate(_FA_DIGITS).replace(",", ".")
        try:
            pause_sec = max(0.05, min(10.0, float(raw_sec)))
        except ValueError:
            pause_sec = 0.5
        segments.append((chunk, pause_sec))
        pos = m.end()
    tail = text[pos:].strip()
    if tail or not segments:
        segments.append((tail, 0.0))
    return segments


def segment_content_hash(
    text: str,
    engine: str,
    voice: str,
    profile_id: str,
    speed: float = 1.0,
    model: str = "",
) -> str:
    raw = f"{engine}|{voice}|{profile_id}|{model}|{speed:.3f}|{text.strip()}".encode("utf-8")
    return hashlib.sha1(raw).hexdigest()[:16]


def _resample_mono(wav: np.ndarray, orig_sr: int, target_sr: int) -> np.ndarray:
    arr = np.asarray(wav, dtype=np.float32)
    if arr.ndim > 1:
        arr = np.mean(arr, axis=1).astype(np.float32)
    if orig_sr == target_sr or arr.size == 0:
        return arr
    from math import gcd

    g = gcd(orig_sr, target_sr)
    up, down = target_sr // g, orig_sr // g
    return resample_poly(arr, up, down).astype(np.float32)


def _rms_match_clip(wav: np.ndarray, target_rms: float = 0.14) -> np.ndarray:
    if wav.size == 0:
        return wav
    # Measure RMS over active speech frames (> 0.01) so silences don't skew loudness
    active = wav[np.abs(wav) > 0.01]
    cur_rms = float(np.sqrt(np.mean(active ** 2))) if active.size > 200 else float(np.sqrt(np.mean(wav ** 2)))
    if cur_rms < 1e-4:
        return wav
    gain = min(3.0, max(0.35, target_rms / cur_rms))
    out = wav * gain
    peak = float(np.max(np.abs(out)))
    if peak > 0.95:
        out = out * (0.95 / peak)
    return out.astype(np.float32)


class PokkaBridge:
    """Thread-safe bridge importing pokka-voice-studio modules with built-in standalone TTS fallback."""

    def __init__(self, pokka_dir: Path | None = None, settings_store: Any | None = None) -> None:
        self._lock = threading.Lock()
        self._tts: Any = None
        self._variant = "mini"
        self._backend_req = "auto"
        self._settings_store = settings_store
        self._cloned_voices: dict[str, dict[str, Any]] = {}
        self._norm_mod: Any = None
        self._dsp_mod: Any = None
        self._prof_mod: Any = None
        self._gem_mod: Any = None
        self.available = False
        self.pokka_dir = Path(pokka_dir or DEFAULT_POKKA_DIR).resolve()
        self.reload_pokka_dir(self.pokka_dir)

    def reload_pokka_dir(self, pokka_dir: Path | str) -> dict[str, Any]:
        """Re-bind external pokka-voice-studio directory at runtime without restarting the server."""
        self.pokka_dir = Path(pokka_dir).resolve()
        self.available = (self.pokka_dir / "gemini_tts.py").is_file()
        self._norm_mod = _load_module("pokka_fa_normalizer", self.pokka_dir / "fa_normalizer.py") if self.available else None
        self._dsp_mod = _load_module("pokka_studio_dsp", self.pokka_dir / "studio_dsp.py") if self.available else None
        self._prof_mod = _load_module("pokka_studio_profiles", self.pokka_dir / "studio_profiles.py") if self.available else None
        self._gem_mod = _load_module("pokka_gemini_tts", self.pokka_dir / "gemini_tts.py") if self.available else None
        self._cloned_voices = self._prof_mod.load_saved_voices() if self._prof_mod else {}
        return self.status()

    def _standalone_keys(self) -> list[dict[str, str]]:
        if self._settings_store is not None:
            return list((self._settings_store.load().get("geminiKeys") or []))
        env_key = os.environ.get("GEMINI_API_KEY", "").strip()
        return [{"id": "env", "label": "GEMINI_API_KEY", "key": env_key}] if env_key else []

    def _synthesize_gemini_standalone(
        self,
        text: str,
        voice_name: str,
        style_prompt: str,
        model: str | None = None,
    ) -> tuple[np.ndarray, int, str, str]:
        keys = self._standalone_keys()
        if not keys:
            raise RuntimeError("کلید Gemini API تنظیم نشده است. در مرحله ۲ یا بخش تنظیمات یک کلید اضافه کنید یا از موتور Pokka آفلاین استفاده کنید.")
        mdl = (model or "").strip() or STANDALONE_GEMINI_TTS_MODEL
        prompt_text = f"{style_prompt}\n\n{text}" if style_prompt else text
        body = json.dumps(
            {
                "contents": [{"parts": [{"text": prompt_text}]}],
                "generationConfig": {
                    "responseModalities": ["AUDIO"],
                    "speechConfig": {
                        "voiceConfig": {
                            "prebuiltVoiceConfig": {"voiceName": voice_name or "Sadaltager"}
                        }
                    },
                },
            },
            ensure_ascii=False,
        ).encode("utf-8")

        last_err = "خطای ناشناخته در ارتباط با Gemini TTS"
        for entry in keys:
            key = entry["key"]
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{mdl}:generateContent?key={key}"
            req = urllib.request.Request(url, data=body, method="POST", headers={"Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=45) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                cand = (data.get("candidates") or [{}])[0]
                parts = (cand.get("content") or {}).get("parts") or []
                inline = next((p.get("inlineData") for p in parts if isinstance(p, dict) and p.get("inlineData")), None)
                if not inline or not inline.get("data"):
                    last_err = "پاسخ صوتی از Gemini دریافت نشد."
                    continue
                raw_pcm = base64.b64decode(inline["data"])
                mime = str(inline.get("mimeType") or "audio/L16;rate=24000")
                if "wav" in mime.lower():
                    wav, sr = sf.read(io.BytesIO(raw_pcm), dtype="float32")
                    if wav.ndim > 1:
                        wav = np.mean(wav, axis=1).astype(np.float32)
                    return wav.astype(np.float32), int(sr), mdl, entry.get("label") or entry["id"]
                m_rate = re.search(r"rate=(\d+)", mime)
                sr = int(m_rate.group(1)) if m_rate else 24000
                arr = np.frombuffer(raw_pcm, dtype=np.int16).astype(np.float32) / 32768.0
                return arr, sr, mdl, entry.get("label") or entry["id"]
            except urllib.error.HTTPError as exc:
                last_err = f"Gemini HTTP {exc.code}: {exc.read().decode('utf-8', errors='replace')[:220]}"
                if exc.code in (429, 503):
                    continue
            except Exception as exc:
                last_err = str(exc)
        raise RuntimeError(last_err)

    def _ensure_pokka(self, variant: str = "mini", backend: str = "auto") -> Any:
        with self._lock:
            if self._tts is not None and self._variant == variant and self._backend_req == backend:
                return self._tts
            from pokka import PokkaTTS

            self._tts = PokkaTTS.from_pretrained("bgub/pokka", variant=variant, backend=backend)
            self._variant = variant
            self._backend_req = backend
            return self._tts

    def status(self) -> dict[str, Any]:
        if self._gem_mod:
            gem_info = self._gem_mod.get_gemini_info()
            gem_count = len(gem_info.get("keys") or [])
            gem_cfg = bool(gem_info.get("configured"))
        else:
            skeys = self._standalone_keys()
            gem_count = len(skeys)
            gem_cfg = gem_count > 0
        return {
            "available": self.available,
            "standalone_ready": True,
            "mode": "pokka-repo" if self.available else "standalone",
            "pokka_dir": str(self.pokka_dir),
            "pokka_loaded": self._tts is not None,
            "variant": self._variant,
            "backend": getattr(self._tts, "backend", "lazy") if self._tts else "lazy",
            "gemini_keys_count": gem_count,
            "gemini_configured": gem_cfg,
        }

    def get_gemini_raw_keys(self) -> list[dict[str, str]]:
        """Read configured Gemini API keys (pokka gui_data or standalone settings)."""
        if self._gem_mod:
            cfg = self._gem_mod._read_config()
            saved = list(cfg.get("api_keys") or [])
            sess = list(getattr(self._gem_mod, "_SESSION_KEYS", []) or [])
            return [*sess, *saved]
        return self._standalone_keys()

    def normalize_text(self, text: str, lang: str = "fa") -> str:
        if self._norm_mod:
            return str(self._norm_mod.normalize_persian_numbers(text, lang))
        return text

    def get_tts_info(self) -> dict[str, Any]:
        profiles = self._prof_mod.list_profiles() if self._prof_mod else STANDALONE_PROFILES
        if self._gem_mod:
            gemini = self._gem_mod.get_gemini_info()
        else:
            skeys = self._standalone_keys()
            gemini = {
                "configured": len(skeys) > 0,
                "voices": STANDALONE_GEMINI_VOICES,
                "models": [STANDALONE_GEMINI_TTS_MODEL],
                "keys": [
                    {
                        "id": k["id"],
                        "label": k.get("label") or k["id"],
                        "masked": (k["key"][:6] + "…" + k["key"][-4:]) if len(k["key"]) > 12 else "***",
                    }
                    for k in skeys
                ],
            }
        pokka_voices: list[dict[str, Any]] = [
            {"id": "fa", "name": "فارسی پیش‌فرض (Pokka)", "lang": "fa", "custom": False},
            {"id": "en", "name": "انگلیسی (Pokka)", "lang": "en", "custom": False},
        ]
        if self._tts is not None:
            pokka_voices = []
            for vid in self._tts.list_voices():
                info = self._tts.voice_info(vid) or {}
                pokka_voices.append(
                    {"id": vid, "name": info.get("name", vid), "lang": info.get("lang", ""), "custom": False}
                )
        for cid, entry in self._cloned_voices.items():
            pokka_voices.insert(
                0,
                {
                    "id": cid,
                    "name": f"کلون: {entry['name']}",
                    "lang": "custom",
                    "custom": True,
                    "frames": entry["frames"],
                },
            )
        return {
            "status": self.status(),
            "profiles": profiles,
            "pokka_voices": pokka_voices,
            "gemini": gemini,
        }

    def _profile_settings(self, profile_id: str) -> dict[str, Any]:
        src_profiles = self._prof_mod.list_profiles() if self._prof_mod else STANDALONE_PROFILES
        for p in src_profiles:
            if p.get("id") == profile_id:
                return dict(p.get("settings") or {})
        return {}

    def _standalone_profile_style(self, profile_id: str) -> str:
        for p in STANDALONE_PROFILES:
            if p.get("id") == profile_id:
                return str(p.get("geminiStyle") or "")
        return STANDALONE_PROFILES[0]["geminiStyle"]

    def synthesize_text(self, text: str, engine: str, settings: dict[str, Any]) -> tuple[np.ndarray, int, dict[str, Any]]:
        """Synthesize a single narration section via Gemini (online) or Pokka (offline)."""
        eng = (engine or "gemini").strip().lower()
        lang = str(settings.get("lang", "fa"))
        voice_id = str(settings.get("voice") or ("Sadaltager" if eng == "gemini" else "fa"))
        profile_id = str(settings.get("profileId") or "builtin-news")
        normalize_numbers = bool(settings.get("normalizeNumbers", True))
        segments = _split_inline_pauses(text)

        if eng == "gemini":
            if self._gem_mod is not None:
                gem_cfg = self._gem_mod.PROFILE_TO_GEMINI_CONFIG.get(profile_id, {})
                style_prompt = str(settings.get("geminiStyle") or gem_cfg.get("style") or "")
                temp = float(settings.get("temp") if settings.get("temp") is not None else gem_cfg.get("temperature", 0.6))
                model = str(settings.get("model") or "").strip() or None
                parts: list[np.ndarray] = []
                used_model = model or self._gem_mod.DEFAULT_MODEL
                used_key = ""
                sr = 24000
                for seg_txt, pause_after in segments:
                    if seg_txt:
                        clean_txt = self.normalize_text(seg_txt, lang) if normalize_numbers else seg_txt
                        wav_seg, sr, used_model, used_key = self._gem_mod.synthesize_gemini_tts(
                            clean_txt,
                            voice_name=voice_id,
                            model=model,
                            style_prompt=style_prompt,
                            temperature=temp,
                            target_sr=24000,
                        )
                        if wav_seg.size:
                            parts.append(wav_seg)
                    if pause_after > 0:
                        parts.append(np.zeros(int(round(pause_after * sr)), dtype=np.float32))
                wav = np.concatenate(parts) if parts else np.zeros(0, dtype=np.float32)
                return np.clip(wav, -0.99, 0.99).astype(np.float32), sr, {
                    "engine": "gemini",
                    "model": used_model,
                    "used_key": used_key,
                }

            # Standalone direct Gemini REST TTS fallback
            style_prompt = str(settings.get("geminiStyle") or self._standalone_profile_style(profile_id))
            model = str(settings.get("model") or "").strip() or STANDALONE_GEMINI_TTS_MODEL
            parts_g: list[np.ndarray] = []
            used_model = model
            used_key = ""
            sr = 24000
            for seg_txt, pause_after in segments:
                if seg_txt:
                    clean_txt = self.normalize_text(seg_txt, lang) if normalize_numbers else seg_txt
                    wav_seg, sr, used_model, used_key = self._synthesize_gemini_standalone(
                        clean_txt, voice_name=voice_id, style_prompt=style_prompt, model=model
                    )
                    if wav_seg.size:
                        parts_g.append(wav_seg)
                if pause_after > 0:
                    parts_g.append(np.zeros(int(round(pause_after * sr)), dtype=np.float32))
            wav = np.concatenate(parts_g) if parts_g else np.zeros(0, dtype=np.float32)
            return np.clip(wav, -0.99, 0.99).astype(np.float32), sr, {
                "engine": "gemini",
                "model": used_model,
                "used_key": used_key,
            }

        # Offline Pokka TTS (works both with pokka-voice-studio AND standalone!)
        variant = str(settings.get("variant") or self._variant or "mini")
        backend = str(settings.get("backend") or self._backend_req or "auto")
        tts = self._ensure_pokka(variant=variant, backend=backend)
        prof = self._profile_settings(profile_id)
        voice_arg: Any = self._cloned_voices[voice_id]["latent"] if voice_id in self._cloned_voices else voice_id

        with self._lock:
            parts_p: list[np.ndarray] = []
            for idx, (seg_txt, pause_after) in enumerate(segments):
                if seg_txt:
                    clean_txt = self.normalize_text(seg_txt, lang) if normalize_numbers else seg_txt
                    seg_wav, _ = tts.generate(
                        clean_txt,
                        lang=lang,
                        voice=voice_arg,
                        temp=float(settings.get("temp", prof.get("temp", 0.2))),
                        seed=int(settings.get("seed", 470)) + idx * 17,
                        pause_seconds=float(prof.get("pause_seconds", 0.2)),
                        paragraph_pause_seconds=float(prof.get("paragraph_pause_seconds", 0.42)),
                        fade_ms=float(prof.get("fade_ms", 5.0)),
                    )
                    if seg_wav.size:
                        parts_p.append(seg_wav)
                if pause_after > 0:
                    parts_p.append(np.zeros(int(round(pause_after * tts.SAMPLE_RATE)), dtype=np.float32))
            wav_p = np.concatenate(parts_p) if parts_p else np.zeros(0, dtype=np.float32)
            if self._dsp_mod is not None:
                wav_p = self._dsp_mod.apply_studio_dsp(
                    wav_p,
                    tts.SAMPLE_RATE,
                    speed=float(settings.get("pokkaSpeed", prof.get("speed", 1.0))),
                    pitch_semitones=float(prof.get("pitch_semitones", 0.0)),
                    warmth_db=float(prof.get("warmth_db", 0.5)),
                    presence_db=float(prof.get("presence_db", 2.0)),
                    compression=float(prof.get("compression", 0.45)),
                    gain=float(prof.get("gain", 1.0)),
                    normalize=True,
                )
            else:
                wav_p = _rms_match_clip(wav_p)
            return wav_p.astype(np.float32), int(tts.SAMPLE_RATE), {
                "engine": "pokka",
                "variant": variant,
                "backend": tts.backend,
            }

    def stitch_segments(
        self,
        project_dir: Path,
        segment_specs: list[dict[str, Any]],
        section_pause_ms: int = 320,
        target_sr: int = 24000,
    ) -> dict[str, Any]:
        """Load cached segment WAVs, RMS-match loudness, stitch with pause, write voiceover.wav."""
        seg_dir = Path(project_dir) / "segments"
        pause_n = int(round((max(0, section_pause_ms) / 1000.0) * target_sr))
        pause_buf = np.zeros(pause_n, dtype=np.float32)

        stitched_parts: list[np.ndarray] = []
        boundaries: dict[str, dict[str, Any]] = {}
        cursor_samples = 0

        for i, spec in enumerate(segment_specs):
            sid = str(spec["id"])
            wav_path = seg_dir / f"seg_{sid}.wav"
            if not wav_path.is_file():
                continue
            data, sr = sf.read(str(wav_path), dtype="float32")
            mono = _rms_match_clip(_resample_mono(data, int(sr), target_sr))
            start_s = cursor_samples / float(target_sr)
            stitched_parts.append(mono)
            cursor_samples += mono.size
            end_s = cursor_samples / float(target_sr)

            boundaries[sid] = {
                "start": round(start_s, 3),
                "end": round(end_s, 3),
                "duration": round(end_s - start_s, 3),
                "hash": spec.get("hash", ""),
                "file": f"segments/seg_{sid}.wav",
            }
            if i < len(segment_specs) - 1 and pause_n > 0:
                stitched_parts.append(pause_buf)
                cursor_samples += pause_n

        full_wav = np.concatenate(stitched_parts) if stitched_parts else np.zeros(target_sr // 2, dtype=np.float32)
        vo_path = Path(project_dir) / "voiceover.wav"
        sf.write(str(vo_path), full_wav, target_sr)
        duration_s = round(full_wav.size / float(target_sr), 3)
        return {
            "voiceover_path": str(vo_path),
            "duration_s": duration_s,
            "boundaries": boundaries,
        }

    def generate_project_segments(
        self,
        project: dict[str, Any],
        project_dir: Path,
        segment_ids: list[str] | None = None,
        force: bool = False,
        on_progress: Callable[[dict[str, Any]], None] | None = None,
        cancel_event: threading.Event | None = None,
    ) -> dict[str, Any]:
        """Generate only dirty (or explicitly requested) sections and stitch voiceover.wav."""
        pdir = Path(project_dir)
        seg_dir = pdir / "segments"
        seg_dir.mkdir(parents=True, exist_ok=True)

        acfg = project.get("audioConfig") or {}
        engine = str(acfg.get("engine") or "gemini")
        voice = str(acfg.get("voice") or ("Sadaltager" if engine == "gemini" else "fa"))
        profile_id = str(acfg.get("profileId") or "builtin-news")
        model = str(acfg.get("model") or "")
        section_pause_ms = int(acfg.get("sectionPauseMs", 320))
        cached_meta = acfg.get("segments") or {}

        # Ordered list of narrative sections
        ordered: list[tuple[str, str]] = []
        intro_txt = ((project.get("intro") or {}).get("narration") or "").strip()
        if intro_txt and project.get("mode", "reel") == "reel":
            ordered.append(("intro", intro_txt))
        for sl in project.get("slides") or []:
            ntxt = (sl.get("narration") or "").strip()
            if ntxt:
                ordered.append((str(sl["id"]), ntxt))
        outro_txt = ((project.get("outro") or {}).get("narration") or "").strip()
        if outro_txt and project.get("mode", "reel") == "reel":
            ordered.append(("outro", outro_txt))

        target_set = set(segment_ids) if segment_ids else None
        specs: list[dict[str, Any]] = []
        generated_ids: list[str] = []

        for idx, (sid, ntxt) in enumerate(ordered):
            if cancel_event and cancel_event.is_set():
                raise RuntimeError("TTS generation cancelled")
            h = segment_content_hash(ntxt, engine, voice, profile_id, 1.0, model)
            wav_path = seg_dir / f"seg_{sid}.wav"
            prev_hash = (cached_meta.get(sid) or {}).get("hash", "")
            needs_gen = force or (not wav_path.is_file()) or (prev_hash != h)
            if target_set is not None:
                needs_gen = sid in target_set or (not wav_path.is_file())

            if needs_gen:
                if on_progress:
                    on_progress(
                        {
                            "stage": f"تولید صدای بخش {sid} ({idx + 1}/{len(ordered)})...",
                            "progress": int((idx / max(1, len(ordered))) * 92),
                        }
                    )
                wav, sr, _ = self.synthesize_text(ntxt, engine, acfg)
                sf.write(str(wav_path), wav, sr)
                generated_ids.append(sid)
                specs.append({"id": sid, "hash": h})
            else:
                # Preserve previous hash so untouched edited slides stay dirty!
                specs.append({"id": sid, "hash": prev_hash})

        if on_progress:
            on_progress({"stage": "اتصال و هم‌ترازی ولوم بخش‌ها...", "progress": 95})
        stitched = self.stitch_segments(pdir, specs, section_pause_ms=section_pause_ms)
        stitched["generated_ids"] = generated_ids
        if on_progress:
            on_progress({"stage": "صدا آماده شد", "progress": 100})
        return stitched

    # --- Proxy helpers to pokka-voice-studio shared gui_data (with standalone settings fallback) ---
    def add_gemini_keys(self, raw_keys: str, label: str = "", persist: bool = True) -> dict[str, Any]:
        if self._gem_mod is not None:
            return self._gem_mod.add_gemini_keys(raw_keys=raw_keys, label=label, persist=persist)
        if self._settings_store is not None:
            self._settings_store.add_gemini_keys(raw_keys, label=label)
        return self.get_tts_info()["gemini"]

    def remove_gemini_key(self, key_id: str) -> dict[str, Any]:
        if self._gem_mod is not None:
            return self._gem_mod.remove_gemini_key(key_id)
        if self._settings_store is not None:
            self._settings_store.remove_gemini_key(key_id)
        return self.get_tts_info()["gemini"]

    def reset_gemini_key_health(self) -> dict[str, Any]:
        if self._gem_mod is not None:
            return self._gem_mod.reset_gemini_key_health()
        return self.get_tts_info()["gemini"]

    def set_gemini_config(self, **kwargs: Any) -> dict[str, Any]:
        assert self._gem_mod is not None
        return self._gem_mod.set_gemini_config(**kwargs)

    def get_voice_preview_path(self, voice_id: str, model: str | None = None) -> Path:
        assert self._gem_mod is not None
        return self._gem_mod.get_or_create_voice_preview(voice_id, model=model)

    def clone_voice(self, name: str, audio_base64: str, max_seconds: float = 5.0) -> dict[str, Any]:
        assert self._prof_mod is not None
        b64 = audio_base64.split(",", 1)[1] if "," in audio_base64 else audio_base64
        raw = base64.b64decode(b64)
        wav, sr = sf.read(io.BytesIO(raw), dtype="float32")
        tts = self._ensure_pokka()
        with self._lock:
            latent = tts.encode_voice(wav, max_seconds=max(1.0, min(15.0, max_seconds)), sample_rate=sr)
            meta = self._prof_mod.save_cloned_voice(name, latent)
            self._cloned_voices[meta["id"]] = {"name": name, "latent": latent, "frames": int(latent.shape[0])}
            return meta

    def save_custom_profile(self, payload: dict[str, Any]) -> dict[str, Any]:
        assert self._prof_mod is not None
        return self._prof_mod.save_custom_profile(payload)

    def delete_custom_profile(self, profile_id: str) -> bool:
        assert self._prof_mod is not None
        return bool(self._prof_mod.delete_custom_profile(profile_id))
