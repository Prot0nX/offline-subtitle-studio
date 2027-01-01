"""Service layer for offline TinyTranslate, TinyASR subtitle extraction, FFmpeg subtitling, and Auto-Dubbing."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import json
import re
import threading
import uuid
from pathlib import Path
from typing import Any, BinaryIO, Callable
from urllib.parse import unquote

from server.dubbing import create_dubbed_media, synthesize_single_cue_dub
from server.ffmpeg_util import extract_waveform_peaks
from server.glossary import (
    mask_batch_with_glossary,
    mask_text_with_glossary,
    unmask_batch_with_glossary,
    unmask_text_with_glossary,
)
from server.languages import (
    ASR_MODELS,
    best_asr_model_for_lang,
    default_target_for,
    get_lang_info,
    list_all_languages,
    normalize_lang_code,
)
from server.pokka_bridge import PokkaBridge
from server.settings_store import SettingsStore
from server.subtitles import (
    SUPPORTED_MEDIA_EXTS,
    SUPPORTED_SUBTITLE_EXTS,
    detect_language,
    export_subtitled_video,
    format_ass_for_hardsub,
    format_plain_text,
    format_srt,
    format_vtt,
    parse_subtitle,
    probe_media,
    words_to_cues,
)
from server.tinyasr_bridge import (
    delete_asr_model,
    detect_audio_language,
    download_models,
    get_asr_status,
    transcribe_audio,
)
from server.tinytranslate_bridge import (
    delete_translate_lang,
    download_translate_models,
    get_translate_status,
    translate_batch,
    translate_text,
)
from server.translations_store import TranslationStore
from server.url_importer import download_url_into_session

# ===== CONFIGURATION =====
MAX_MEDIA_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024  # 4 GiB streaming cap
STREAM_CHUNK_BYTES = 256 * 1024


# ===== HELPERS =====
def _safe_filename(name: str) -> str:
    decoded = unquote(str(name or "")).strip()
    leaf = Path(decoded).name
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", leaf).strip(" ._")
    return cleaned or "media"


def _split_paragraphs_preserving_gaps(text: str) -> tuple[list[str], list[str]]:
    """Split text into non-empty lines and preserve exact separators between them."""
    normalized = str(text or "").replace("\r\n", "\n").replace("\r", "\n")
    lines = normalized.split("\n")
    payloads: list[str] = [ln for ln in lines if ln.strip()]
    return lines, payloads


# ===== SERVICE =====
class TranslationService:
    def __init__(
        self,
        root_dir: Path,
        store: TranslationStore,
        fonts_dir: Path,
        settings: SettingsStore | None = None,
        pokka: PokkaBridge | None = None,
    ) -> None:
        self.root_dir = Path(root_dir).resolve()
        self.store = store
        self.fonts_dir = Path(fonts_dir).resolve()
        self.settings = settings
        self.pokka = pokka

    def _active_threads(self) -> int | None:
        if self.settings is None:
            return None
        return int(self.settings.load().get("threads") or 4)

    def _active_glossary(self, sess: dict[str, Any]) -> list[dict[str, Any]]:
        if not sess.get("useGlossary", True) or self.settings is None:
            return []
        return list(self.settings.load().get("glossary") or [])

    def _require_session(self, session_id: str) -> dict[str, Any]:
        sess = self.store.get(session_id)
        if sess is None:
            raise LookupError("جلسه ترجمه پیدا نشد")
        return sess

    # ===== MULTI-LANGUAGE CATALOG & MODEL MANAGEMENT =====
    def get_language_catalog(self) -> dict[str, Any]:
        """Return all 82 languages enriched with live TinyTranslate, TinyASR & TinyLID install states."""
        tr_st = get_translate_status(self.root_dir)
        asr_st = get_asr_status(self.root_dir)
        tr_inst = set(tr_st.get("installed_langs") or [])
        asr_inst = set(asr_st.get("installed_models") or [])
        tr_sizes = tr_st.get("lang_sizes_mb") or {}
        asr_sizes = asr_st.get("model_sizes_mb") or {}

        items: list[dict[str, Any]] = []
        for info in list_all_languages():
            code = info["code"]
            tr_ok = code in tr_inst
            installed_asr_model = next((m for m in info["asrModels"] if m in asr_inst), None)
            asr_ok = installed_asr_model is not None
            items.append(
                {
                    **info,
                    "translateInstalled": tr_ok,
                    "translateDiskMb": tr_sizes.get(code, 0.0),
                    "asrInstalled": asr_ok,
                    "asrInstalledModel": installed_asr_model,
                    "asrDiskMb": asr_sizes.get(installed_asr_model, 0.0) if installed_asr_model else 0.0,
                    "asrSharedWith": ASR_MODELS[installed_asr_model]["langs"] if installed_asr_model else (
                        ASR_MODELS[info["asrModel"]]["langs"] if info["asrModel"] else []
                    ),
                }
            )
        return {
            "languages": items,
            "coreReady": bool(tr_st.get("core_ready")),
            "vadReady": bool(asr_st.get("vad_ready")),
            "lidReady": bool(asr_st.get("lid_ready")),
            "translateBinaryReady": bool(tr_st.get("binary_ready")),
            "asrBinaryReady": bool(asr_st.get("binary_ready")),
            "installedTranslateCount": len(tr_inst),
            "installedAsrModelCount": len(asr_inst),
        }

    def install_language_packs(
        self,
        langs: list[str],
        include_translate: bool = True,
        include_asr: bool = True,
        include_lid: bool = False,
        emit: Callable[[dict[str, Any]], None] | None = None,
        cancel_ev: threading.Event | None = None,
    ) -> dict[str, Any]:
        """Install TinyTranslate language packs and/or matching TinyASR models in a single tracked job."""
        clean_langs: list[str] = []
        for raw in langs or []:
            code = normalize_lang_code(raw, default="")
            if code and code not in clean_langs:
                clean_langs.append(code)

        asr_st = get_asr_status(self.root_dir)
        asr_keys: list[str] = []
        if include_lid:
            asr_keys.append("lid")
        if include_asr:
            for code in clean_langs:
                mk = best_asr_model_for_lang(code, asr_st.get("installed_models"))
                if mk and mk not in asr_keys:
                    asr_keys.append(mk)

        do_tr = include_translate and len(clean_langs) > 0
        do_asr = len(asr_keys) > 0
        if not do_tr and not do_asr:
            return {"catalog": self.get_language_catalog()}

        if do_tr:
            def _tr_emit(u: dict[str, Any]) -> None:
                if emit:
                    p = int(u.get("progress") or 0)
                    scaled = int(p * 0.5) if do_asr else p
                    emit({"stage": f"مدل ترجمه: {u.get('stage', '')}", "progress": scaled})

            download_translate_models(
                self.root_dir,
                langs=clean_langs,
                on_progress=_tr_emit,
                cancel_event=cancel_ev,
            )

        if do_asr:
            def _asr_emit(u: dict[str, Any]) -> None:
                if emit:
                    p = int(u.get("progress") or 0)
                    scaled = (50 + int(p * 0.5)) if do_tr else p
                    emit({"stage": f"مدل گفتار (ASR): {u.get('stage', '')}", "progress": scaled})

            download_models(
                self.root_dir,
                models=asr_keys,
                on_progress=_asr_emit,
                cancel_event=cancel_ev,
            )

        if emit:
            emit({"stage": "نصب مدل‌ها کامل شد", "progress": 100})
        return {"catalog": self.get_language_catalog()}

    def delete_language_packs(self, lang: str, kind: str = "all") -> dict[str, Any]:
        """Remove installed Translate pack and/or ASR model for `lang` to reclaim disk space."""
        code = normalize_lang_code(lang, default="")
        if not code:
            raise ValueError(f"کد زبان نامعتبر است: {lang}")

        freed_mb = 0.0
        removed_files = 0
        kind_l = str(kind or "all").lower()

        if kind_l in ("all", "translate"):
            r_tr = delete_translate_lang(self.root_dir, code)
            freed_mb += float(r_tr["freed_mb"])
            removed_files += int(r_tr["removedFiles"])

        if kind_l in ("all", "asr"):
            asr_st = get_asr_status(self.root_dir)
            inst_set = set(asr_st.get("installed_models") or [])
            info = get_lang_info(code)
            for mk in info["asrModels"]:
                if mk in inst_set:
                    r_asr = delete_asr_model(self.root_dir, mk)
                    freed_mb += float(r_asr["freed_mb"])
                    removed_files += int(r_asr["removedFiles"])

        return {
            "lang": code,
            "kind": kind_l,
            "removedFiles": removed_files,
            "freed_mb": round(freed_mb, 2),
            "catalog": self.get_language_catalog(),
        }

    def detect_media_language(self, session_id: str, auto_apply: bool = True) -> dict[str, Any]:
        """Run TinyLID + Silero VAD on the session's uploaded video/audio and return readiness state."""
        sess = self._require_session(session_id)
        media = sess.get("media") or {}
        stored = str(media.get("storedFile") or "").strip()
        if not stored:
            raise ValueError("ابتدا یک فایل ویدیو یا صوت بارگذاری کنید.")
        sdir = self.store.session_dir(session_id)
        media_path = (sdir / stored).resolve()
        media_path.relative_to(sdir)
        if not media_path.is_file():
            raise FileNotFoundError("فایل رسانه روی دیسک یافت نشد.")

        det = detect_audio_language(
            self.root_dir,
            media_path,
            top_k=4,
            threads=self._active_threads() or 4,
            auto_download_lid=True,
        )
        detected_code = det.get("language") or ""

        sess = self._require_session(session_id)
        sess.setdefault("media", {})
        sess["media"]["detectedLang"] = detected_code
        sess["media"]["detectedConfidence"] = det.get("confidence", 0.0)
        sess["media"]["detectedPercent"] = det.get("percent", 0)
        sess["media"]["detectedTop"] = det.get("top") or []

        if auto_apply and detected_code:
            sess["sourceLang"] = detected_code
            if sess.get("targetLang") == detected_code or not sess.get("targetLang"):
                sess["targetLang"] = default_target_for(detected_code)
            asr_st_now = get_asr_status(self.root_dir)
            sess["asrModel"] = best_asr_model_for_lang(detected_code, asr_st_now.get("installed_models")) or ""

        saved = self.store.save(session_id, sess)

        src = normalize_lang_code(saved.get("sourceLang"), default="en")
        tgt = normalize_lang_code(saved.get("targetLang"), default=default_target_for(src))
        asr_st = get_asr_status(self.root_dir)
        tr_st = get_translate_status(self.root_dir)
        asr_model = best_asr_model_for_lang(src, asr_st.get("installed_models"))
        asr_ready = bool(asr_model and (asr_st.get("model_ready") or {}).get(asr_model, False))
        tr_ready = bool((tr_st.get("pair_ready") or {}).get(f"{src}->{tgt}", False))
        missing_tr_langs = [l for l in (src, tgt) if l not in set(tr_st.get("installed_langs") or [])]

        return {
            "session": saved,
            "detection": det,
            "readiness": {
                "sourceLang": src,
                "targetLang": tgt,
                "asrSupported": asr_model is not None,
                "asrModel": asr_model,
                "asrReady": asr_ready,
                "translateReady": tr_ready,
                "missingTranslateLangs": missing_tr_langs,
            },
        }

    def save_streamed_media(
        self,
        session_id: str,
        raw_filename: str,
        stream: BinaryIO,
        content_length: int,
    ) -> dict[str, Any]:
        """Stream-write an uploaded video/audio file directly to disk without buffering in RAM."""
        sess = self._require_session(session_id)
        if content_length <= 0:
            raise ValueError("فایل ارسالی خالی است.")
        if content_length > MAX_MEDIA_UPLOAD_BYTES:
            raise ValueError("حجم فایل از سقف مجاز ۴ گیگابایت بیشتر است.")

        safe_name = _safe_filename(raw_filename)
        ext = Path(safe_name).suffix.lower()
        if ext not in SUPPORTED_MEDIA_EXTS:
            allowed = ", ".join(sorted(SUPPORTED_MEDIA_EXTS))
            raise ValueError(f"فرمت فایل پشتیبانی نمی‌شود ({ext or 'نامشخص'}). فرمت‌های مجاز: {allowed}")

        sdir = self.store.session_dir(session_id)
        sdir.mkdir(parents=True, exist_ok=True)
        tmp_path = sdir / f".upload_{uuid.uuid4().hex[:8]}{ext}"
        stored_name = f"source{ext}"
        dst_path = sdir / stored_name

        remaining = content_length
        written = 0
        try:
            with open(tmp_path, "wb") as fout:
                while remaining > 0:
                    chunk = stream.read(min(STREAM_CHUNK_BYTES, remaining))
                    if not chunk:
                        break
                    fout.write(chunk)
                    written += len(chunk)
                    remaining -= len(chunk)
            if written == 0:
                raise ValueError("داده‌ای از فایل دریافت نشد.")
            for old in sdir.glob("source.*"):
                if old.is_file() and old.name != stored_name:
                    old.unlink(missing_ok=True)
            tmp_path.replace(dst_path)
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise

        meta = probe_media(dst_path)
        sess["inputType"] = "media"
        sess["media"] = {
            "filename": safe_name,
            "storedFile": stored_name,
            "kind": meta["kind"],
            "sizeBytes": written,
            "duration": meta["duration"],
            "width": meta["width"],
            "height": meta["height"],
            "cleaned": False,
        }
        if not sess.get("title") or sess["title"] == "ترجمه و زیرنویس جدید":
            sess["title"] = Path(safe_name).stem[:80]
        outputs = dict(sess.get("outputs") or {})
        outputs.pop("video", None)
        outputs.pop("videoMeta", None)
        outputs.pop("dubVideo", None)
        outputs.pop("dubAudio", None)
        outputs.pop("dubVoice", None)
        outputs.pop("dubMeta", None)
        sess["outputs"] = outputs
        saved = self.store.save(session_id, sess)
        return {
            "session": saved,
            "mediaUrl": f"/tfiles/{session_id}/{stored_name}",
        }

    def import_subtitle_content(self, session_id: str, filename: str, content: str) -> dict[str, Any]:
        """Parse an uploaded SRT/VTT/ASS file and populate cues + auto-detected language direction."""
        sess = self._require_session(session_id)
        safe_name = _safe_filename(filename or "subtitle.srt")
        ext = Path(safe_name).suffix.lower() or ".srt"
        if ext not in SUPPORTED_SUBTITLE_EXTS:
            raise ValueError("فرمت زیرنویس فقط باید SRT، VTT یا ASS/SSA باشد.")

        cues = parse_subtitle(content, ext)
        if not cues:
            raise ValueError("هیچ خط زیرنویس معتبری در فایل یافت نشد.")

        sample_text = "\n".join(c["sourceText"] for c in cues[:30])
        detected = normalize_lang_code(detect_language(sample_text), default="en")
        target = default_target_for(detected)

        sess["inputType"] = "subtitle"
        sess["sourceLang"] = detected
        sess["targetLang"] = target
        sess["cues"] = cues
        sess["sourceText"] = format_plain_text(cues, mode="source")
        sess["translatedText"] = ""
        sess["subtitleMeta"] = {"filename": safe_name, "format": ext.lstrip(".")}
        if not sess.get("title") or sess["title"] == "ترجمه و زیرنویس جدید":
            sess["title"] = Path(safe_name).stem[:80]

        saved = self.store.save(session_id, sess)
        saved = self.export_text_and_subtitles(session_id, saved)["session"]
        return {"session": saved, "detectedLang": detected, "cuesCount": len(cues)}

    def export_text_and_subtitles(
        self,
        session_id: str,
        sess_override: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Write current cues/texts into outputs/*.srt, *.vtt, *.txt and return download URLs."""
        sess = sess_override if sess_override is not None else self._require_session(session_id)
        sdir = self.store.session_dir(session_id)
        out_dir = sdir / "outputs"
        out_dir.mkdir(parents=True, exist_ok=True)

        cues = sess.get("cues") or []
        outputs = dict(sess.get("outputs") or {})
        base_url = f"/tfiles/{session_id}/outputs"

        translated_plain = (
            format_plain_text(cues, mode="translated")
            if cues
            else str(sess.get("translatedText") or "").strip()
        )
        source_plain = (
            format_plain_text(cues, mode="source")
            if cues
            else str(sess.get("sourceText") or "").strip()
        )

        if translated_plain:
            (out_dir / "translated.txt").write_text(translated_plain + "\n", encoding="utf-8")
            outputs["translatedTxt"] = f"{base_url}/translated.txt"
        if source_plain:
            (out_dir / "source.txt").write_text(source_plain + "\n", encoding="utf-8")
            outputs["sourceTxt"] = f"{base_url}/source.txt"

        if cues:
            (out_dir / "source.srt").write_text(format_srt(cues, mode="source"), encoding="utf-8")
            outputs["sourceSrt"] = f"{base_url}/source.srt"

            has_translated = any(str(c.get("translatedText") or "").strip() for c in cues)
            if has_translated:
                (out_dir / "translated.srt").write_text(format_srt(cues, mode="translated"), encoding="utf-8")
                (out_dir / "translated.vtt").write_text(format_vtt(cues, mode="translated"), encoding="utf-8")
                (out_dir / "bilingual.srt").write_text(format_srt(cues, mode="bilingual"), encoding="utf-8")
                (out_dir / "bilingual.vtt").write_text(format_vtt(cues, mode="bilingual"), encoding="utf-8")
                outputs["translatedSrt"] = f"{base_url}/translated.srt"
                outputs["translatedVtt"] = f"{base_url}/translated.vtt"
                outputs["bilingualSrt"] = f"{base_url}/bilingual.srt"
                outputs["bilingualVtt"] = f"{base_url}/bilingual.vtt"

            vcfg = sess.get("videoExportConfig") or {}
            media = sess.get("media") or {}
            play_res = (int(media.get("width") or 1920), int(media.get("height") or 1080))
            ass_track = "bilingual" if vcfg.get("track") == "bilingual" else "translated"
            ass_text = format_ass_for_hardsub(
                cues,
                track=ass_track,
                target_lang=normalize_lang_code(sess.get("targetLang"), default="fa"),
                style_cfg=vcfg,
                play_res=play_res,
            )
            (out_dir / "styled.ass").write_text(ass_text, encoding="utf-8")
            outputs["translatedAss"] = f"{base_url}/styled.ass"

        sess["outputs"] = outputs
        saved = self.store.save(session_id, sess)
        return {"session": saved, "outputs": outputs}

    def extract_and_translate(
        self,
        session_id: str,
        also_translate: bool = True,
        emit: Callable[[dict[str, Any]], None] | None = None,
        cancel_ev: threading.Event | None = None,
    ) -> dict[str, Any]:
        """Extract timed subtitles from uploaded video/audio via TinyASR, then optionally translate with TinyTranslate."""
        sess = self._require_session(session_id)
        media = sess.get("media") or {}
        stored = str(media.get("storedFile") or "").strip()
        if not stored:
            raise ValueError("ابتدا یک فایل ویدیو یا صوت بارگذاری کنید.")
        sdir = self.store.session_dir(session_id)
        media_path = (sdir / stored).resolve()
        media_path.relative_to(sdir)
        if not media_path.is_file():
            raise FileNotFoundError("فایل رسانه روی دیسک یافت نشد (ممکن است پاک‌سازی شده باشد).")

        src_lang = normalize_lang_code(sess.get("sourceLang"), default="en")
        tgt_lang = normalize_lang_code(sess.get("targetLang"), default=default_target_for(src_lang))
        if src_lang == tgt_lang:
            tgt_lang = default_target_for(src_lang)

        asr_st = get_asr_status(self.root_dir)
        req_model = str(sess.get("asrModel") or "").strip()
        if req_model in ASR_MODELS and src_lang in ASR_MODELS[req_model]["langs"] and (asr_st.get("model_ready") or {}).get(req_model, False):
            asr_model = req_model
        else:
            asr_model = best_asr_model_for_lang(src_lang, asr_st.get("installed_models"))

        if not asr_model:
            info = get_lang_info(src_lang)
            raise RuntimeError(f"مدل تشخیص گفتار (TinyASR) برای زبان «{info['faName']} ({src_lang})» موجود نیست.")

        if not (asr_st.get("model_ready") or {}).get(asr_model, False):
            info = get_lang_info(src_lang)
            raise RuntimeError(
                f"مدل آفلاین گفتار برای «{info['faName']}» ({asr_model}.tzf) نصب نیست. از بخش مدیریت زبان‌ها آن را نصب کنید."
            )

        if also_translate:
            tr_st = get_translate_status(self.root_dir)
            pair_key = f"{src_lang}->{tgt_lang}"
            if not (tr_st.get("pair_ready") or {}).get(pair_key, False):
                s_info = get_lang_info(src_lang)
                t_info = get_lang_info(tgt_lang)
                raise RuntimeError(
                    f"مدل آفلاین ترجمه برای «{s_info['faName']} ← {t_info['faName']}» نصب نیست. ابتدا از بخش مدیریت زبان‌ها آن را نصب کنید."
                )

        if emit:
            emit({"stage": f"استخراج صدا و تبدیل گفتار به متن با TinyASR ({asr_model})...", "progress": 12, "eta_s": None})
        if cancel_ev and cancel_ev.is_set():
            raise RuntimeError("عملیات لغو شد.")

        asr_res = transcribe_audio(
            self.root_dir,
            media_path,
            lang=src_lang,
            model_key=asr_model,
            threads=self._active_threads() or 4,
        )
        if cancel_ev and cancel_ev.is_set():
            raise RuntimeError("عملیات لغو شد.")

        words = asr_res.get("words") or []
        cues = words_to_cues(words)
        if not cues and str(asr_res.get("text") or "").strip():
            dur = float(asr_res.get("duration_s") or media.get("duration") or 5.0)
            cues = [
                {
                    "id": "cue_0001",
                    "index": 1,
                    "start": 0.0,
                    "end": round(max(0.5, dur), 3),
                    "sourceText": str(asr_res["text"]).strip(),
                    "translatedText": "",
                }
            ]

        sess = self._require_session(session_id)
        sess["cues"] = cues
        sess["sourceText"] = format_plain_text(cues, mode="source")
        sess["translatedText"] = ""
        if asr_res.get("duration_s") and not sess["media"].get("duration"):
            sess["media"]["duration"] = round(float(asr_res["duration_s"]), 3)
        sess = self.export_text_and_subtitles(session_id, sess)["session"]

        if not cues:
            raise RuntimeError("گفتاری در فایل صوتی/ویدیویی شناسایی نشد.")

        if not also_translate:
            return {"session": sess, "cuesCount": len(cues), "translated": False}

        if emit:
            emit({"stage": f"استخراج {len(cues)} خط زیرنویس انجام شد؛ شروع ترجمه آفلاین...", "progress": 40, "eta_s": None})

        def _scaled_emit(u: dict[str, Any]) -> None:
            if emit:
                sub_p = int(u.get("progress") or 0)
                emit(
                    {
                        "stage": u.get("stage", ""),
                        "progress": 40 + int(sub_p * 0.58),
                        "eta_s": u.get("eta_s"),
                    }
                )

        preserve_html = bool(sess.get("preserveHtml", True))
        raw_sources = [c["sourceText"] for c in cues]
        masked_sources, token_maps, used_glossary = mask_batch_with_glossary(
            raw_sources, self._active_glossary(sess), preserve_html=preserve_html
        )
        translated_raw = translate_batch(
            self.root_dir,
            masked_sources,
            src=src_lang,
            tgt=tgt_lang,
            beam=int(sess.get("beam") or 4),
            tone=str(sess.get("tone") or "neutral"),
            is_html=preserve_html or used_glossary,
            threads=self._active_threads(),
            on_progress=_scaled_emit,
            cancel_event=cancel_ev,
        )
        translated_lines = unmask_batch_with_glossary(translated_raw, token_maps)

        sess = self._require_session(session_id)
        for idx, tr_txt in enumerate(translated_lines):
            if idx < len(sess["cues"]):
                sess["cues"][idx]["translatedText"] = tr_txt
        sess["translatedText"] = format_plain_text(sess["cues"], mode="translated")
        saved = self.export_text_and_subtitles(session_id, sess)["session"]
        return {"session": saved, "cuesCount": len(saved["cues"]), "translated": True}

    def run_translation(
        self,
        session_id: str,
        cue_indices: list[int] | None = None,
        emit: Callable[[dict[str, Any]], None] | None = None,
        cancel_ev: threading.Event | None = None,
    ) -> dict[str, Any]:
        """Translate all cues, a subset of cues, or plain text in one model load."""
        sess = self._require_session(session_id)
        src_lang = normalize_lang_code(sess.get("sourceLang"), default="en")
        tgt_lang = normalize_lang_code(sess.get("targetLang"), default=default_target_for(src_lang))
        if src_lang == tgt_lang:
            tgt_lang = default_target_for(src_lang)
        beam = int(sess.get("beam") or 4)
        tone = str(sess.get("tone") or "neutral")
        is_html = bool(sess.get("preserveHtml", True))

        tr_st = get_translate_status(self.root_dir)
        pair_key = f"{src_lang}->{tgt_lang}"
        if not (tr_st.get("pair_ready") or {}).get(pair_key, False):
            s_info = get_lang_info(src_lang)
            t_info = get_lang_info(tgt_lang)
            raise RuntimeError(
                f"مدل آفلاین ترجمه برای «{s_info['faName']} ← {t_info['faName']}» نصب نیست. ابتدا از مدیریت زبان‌ها نصب کنید."
            )

        cues = sess.get("cues") or []
        if sess.get("inputType") != "text" and cues:
            if cue_indices is not None:
                target_idxs = [i for i in cue_indices if 0 <= int(i) < len(cues)]
            else:
                target_idxs = list(range(len(cues)))
            if not target_idxs:
                return {"session": sess, "count": 0}
            texts = [str(cues[i].get("sourceText") or "") for i in target_idxs]
            masked_texts, token_maps, used_glossary = mask_batch_with_glossary(
                texts, self._active_glossary(sess), preserve_html=is_html
            )
            translated_raw = translate_batch(
                self.root_dir,
                masked_texts,
                src=src_lang,
                tgt=tgt_lang,
                beam=beam,
                tone=tone,
                is_html=is_html or used_glossary,
                threads=self._active_threads(),
                on_progress=emit,
                cancel_event=cancel_ev,
            )
            translated = unmask_batch_with_glossary(translated_raw, token_maps)
            latest = self._require_session(session_id)
            for pos, cue_idx in enumerate(target_idxs):
                if cue_idx < len(latest["cues"]):
                    latest["cues"][cue_idx]["translatedText"] = translated[pos]
            latest["translatedText"] = format_plain_text(latest["cues"], mode="translated")
            saved = self.export_text_and_subtitles(session_id, latest)["session"]
            return {"session": saved, "count": len(target_idxs)}

        raw_text = str(sess.get("sourceText") or "")
        if not raw_text.strip():
            raise ValueError("متن مبدأ برای ترجمه خالی است.")
        all_lines, payloads = _split_paragraphs_preserving_gaps(raw_text)
        masked_payloads, token_maps, used_glossary = mask_batch_with_glossary(
            payloads, self._active_glossary(sess), preserve_html=is_html
        )
        translated_raw = translate_batch(
            self.root_dir,
            masked_payloads,
            src=src_lang,
            tgt=tgt_lang,
            beam=beam,
            tone=tone,
            is_html=is_html or used_glossary,
            threads=self._active_threads(),
            on_progress=emit,
            cancel_event=cancel_ev,
        )
        translated_payloads = unmask_batch_with_glossary(translated_raw, token_maps)
        rebuilt: list[str] = []
        p_cursor = 0
        for ln in all_lines:
            if ln.strip():
                rebuilt.append(translated_payloads[p_cursor])
                p_cursor += 1
            else:
                rebuilt.append("")
        latest = self._require_session(session_id)
        latest["translatedText"] = "\n".join(rebuilt)
        saved = self.export_text_and_subtitles(session_id, latest)["session"]
        return {"session": saved, "count": len(payloads)}

    def translate_single_cue(self, session_id: str, cue_index: int) -> dict[str, Any]:
        """Re-translate a single subtitle cue on demand."""
        sess = self._require_session(session_id)
        cues = sess.get("cues") or []
        if cue_index < 0 or cue_index >= len(cues):
            raise IndexError("شماره خط زیرنویس نامعتبر است.")

        src_lang = normalize_lang_code(sess.get("sourceLang"), default="en")
        tgt_lang = normalize_lang_code(sess.get("targetLang"), default=default_target_for(src_lang))
        if src_lang == tgt_lang:
            tgt_lang = default_target_for(src_lang)
        preserve_html = bool(sess.get("preserveHtml", True))
        masked_txt, token_map, used_glossary = mask_text_with_glossary(
            str(cues[cue_index].get("sourceText") or ""),
            self._active_glossary(sess),
            preserve_html=preserve_html,
        )
        res = translate_text(
            self.root_dir,
            masked_txt,
            src=src_lang,
            tgt=tgt_lang,
            beam=int(sess.get("beam") or 4),
            tone=str(sess.get("tone") or "neutral"),
            is_html=preserve_html or used_glossary,
            threads=self._active_threads(),
        )
        cues[cue_index]["translatedText"] = unmask_text_with_glossary(res["text"], token_map)
        sess["translatedText"] = format_plain_text(cues, mode="translated")
        saved = self.export_text_and_subtitles(session_id, sess)["session"]
        return {"session": saved, "cue": saved["cues"][cue_index]}

    def export_video(
        self,
        session_id: str,
        emit: Callable[[dict[str, Any]], None] | None = None,
        cancel_ev: threading.Event | None = None,
    ) -> dict[str, Any]:
        """Burn Hardsub or mux Softsub onto the session's uploaded video."""
        sess = self._require_session(session_id)
        media = sess.get("media") or {}
        stored = str(media.get("storedFile") or "").strip()
        if not stored or media.get("kind") != "video":
            raise ValueError("برای خروجی ویدیوی زیرنویس‌دار، ابتدا یک فایل ویدیو بارگذاری کنید.")
        cues = sess.get("cues") or []
        if not cues:
            raise ValueError("هیچ خط زیرنویسی برای قرار دادن روی ویدیو موجود نیست.")

        sdir = self.store.session_dir(session_id)
        video_path = (sdir / stored).resolve()
        video_path.relative_to(sdir)
        if not video_path.is_file():
            raise FileNotFoundError("فایل ویدیوی خام دیگر روی دیسک موجود نیست.")

        vcfg = sess.get("videoExportConfig") or {}
        tgt_lang = normalize_lang_code(sess.get("targetLang"), default="fa")
        res = export_subtitled_video(
            video_path=video_path,
            cues=cues,
            output_dir=sdir / "outputs",
            fonts_dir=self.fonts_dir,
            mode=str(vcfg.get("mode") or "hardsub"),
            track=str(vcfg.get("track") or "translated"),
            target_lang=tgt_lang,
            style_cfg=vcfg,
            on_progress=emit,
            cancel_event=cancel_ev,
        )
        latest = self._require_session(session_id)
        outputs = dict(latest.get("outputs") or {})
        outputs["video"] = f"/tfiles/{session_id}/outputs/{res['filename']}"
        outputs["videoMeta"] = {
            "filename": res["filename"],
            "mode": res["mode"],
            "track": res["track"],
            "size_mb": res["size_mb"],
            "duration_s": res["duration_s"],
            "path": res["file"],
        }
        latest["outputs"] = outputs
        saved = self.store.save(session_id, latest)
        return {"session": saved, "video": res}

    def import_from_url(
        self,
        session_id: str,
        url: str,
        quality: str = "720p",
        grab_subtitles: bool = True,
        emit: Callable[[dict[str, Any]], None] | None = None,
        cancel_ev: threading.Event | None = None,
    ) -> dict[str, Any]:
        """Download video/audio (and optional existing captions) from YouTube or public URL via yt-dlp."""
        sess = self._require_session(session_id)
        sdir = self.store.session_dir(session_id)
        res = download_url_into_session(
            url=url,
            session_dir=sdir,
            quality=quality,
            grab_subtitles=grab_subtitles,
            preferred_lang=str(sess.get("sourceLang") or "en"),
            on_progress=emit,
            cancel_event=cancel_ev,
        )
        latest = self._require_session(session_id)
        latest["inputType"] = "media"
        latest["title"] = res["title"]
        meta = res["meta"]
        latest["media"] = {
            "filename": res["filename"],
            "storedFile": res["storedFile"],
            "kind": meta["kind"],
            "sizeBytes": res["sizeBytes"],
            "duration": meta["duration"],
            "width": meta["width"],
            "height": meta["height"],
            "cleaned": False,
        }
        outputs = dict(latest.get("outputs") or {})
        for k in ("video", "videoMeta", "dubVideo", "dubAudio", "dubVoice", "dubMeta"):
            outputs.pop(k, None)
        latest["outputs"] = outputs

        grabbed_cues = res.get("cues") or []
        if grabbed_cues:
            det = normalize_lang_code(res.get("detectedLang"), default="en")
            latest["sourceLang"] = det
            latest["targetLang"] = default_target_for(det)
            latest["cues"] = grabbed_cues
            latest["sourceText"] = format_plain_text(grabbed_cues, mode="source")
            latest["translatedText"] = ""
            latest["subtitleMeta"] = {"filename": res.get("subtitleFilename") or "url_captions.vtt", "format": "vtt"}

        saved = self.export_text_and_subtitles(session_id, latest)["session"]
        return {
            "session": saved,
            "mediaUrl": f"/tfiles/{session_id}/{res['storedFile']}",
            "grabbedCues": len(grabbed_cues),
        }

    def dub_session(
        self,
        session_id: str,
        emit: Callable[[dict[str, Any]], None] | None = None,
        cancel_ev: threading.Event | None = None,
    ) -> dict[str, Any]:
        """Generate timed Persian/English voice dubbing via Pokka/Gemini and mux onto the session's video/audio."""
        if self.pokka is None:
            raise RuntimeError("موتور صدای Pokka/Gemini در سرویس پیکربندی نشده است.")
        sess = self._require_session(session_id)
        media = sess.get("media") or {}
        stored = str(media.get("storedFile") or "").strip()
        if not stored:
            raise ValueError("برای دوبلهٔ خودکار ابتدا یک فایل ویدیو یا صوت بارگذاری کنید.")
        sdir = self.store.session_dir(session_id)
        media_path = (sdir / stored).resolve()
        media_path.relative_to(sdir)
        if not media_path.is_file():
            raise FileNotFoundError("فایل رسانهٔ خام روی دیسک یافت نشد.")

        cues = sess.get("cues") or []
        dcfg = sess.get("dubConfig") or {}
        tgt_lang = normalize_lang_code(sess.get("targetLang"), default="fa")
        req_engine = str(dcfg.get("engine") or ("pokka" if tgt_lang in ("fa", "en") else "gemini")).lower()
        if req_engine == "pokka" and tgt_lang not in ("fa", "en"):
            raise ValueError(
                f"موتور آفلاین Pokka فقط زبان‌های فارسی و انگلیسی را پشتیبانی می‌کند. برای دوبله به «{get_lang_info(tgt_lang)['faName']}» موتور Gemini آنلاین را انتخاب کنید."
            )
        engine = "gemini" if req_engine == "gemini" else "pokka"
        voice = str(dcfg.get("voice") or ("Sadaltager" if engine == "gemini" else tgt_lang))
        profile_id = str(dcfg.get("profileId") or "builtin-dub")
        original_gain = max(0.0, min(0.8, float(dcfg.get("originalGain", 0.15))))
        max_speed = max(1.0, min(1.5, float(dcfg.get("maxSpeed", 1.35))))

        res = create_dubbed_media(
            media_path=media_path,
            cues=cues,
            output_dir=sdir / "outputs",
            synthesizer=self.pokka.synthesize_text,
            engine=engine,
            voice=voice,
            profile_id=profile_id,
            target_lang=tgt_lang,
            original_gain=original_gain,
            max_speed=max_speed,
            on_progress=emit,
            cancel_event=cancel_ev,
        )
        latest = self._require_session(session_id)
        outputs = dict(latest.get("outputs") or {})
        base_url = f"/tfiles/{session_id}/outputs"
        outputs["dubVoice"] = f"{base_url}/{res['voiceFilename']}"
        outputs["dubAudio"] = f"{base_url}/{res['mixedFilename']}"
        if res.get("videoFilename"):
            outputs["dubVideo"] = f"{base_url}/{res['videoFilename']}"
        outputs["dubMeta"] = {
            "cuesDubbed": res["cuesDubbed"],
            "overflowCues": res.get("overflowCues") or [],
            "duration_s": res["duration_s"],
            "size_mb": res["size_mb"],
            "engine": res["engine"],
            "voice": res["voice"],
            "videoFilename": res.get("videoFilename") or "",
        }
        placements = res.get("placements") or []
        p_idx = 0
        for cue in latest.get("cues") or []:
            if str(cue.get("translatedText") or "").strip() and p_idx < len(placements):
                cue["dubSpeed"] = placements[p_idx].get("speed", 1.0)
                cue["dubOverflow"] = bool(placements[p_idx].get("overflow", False))
                p_idx += 1
        latest["outputs"] = outputs
        saved = self.store.save(session_id, latest)
        return {"session": saved, "dub": res}

    def get_session_waveform(self, session_id: str, buckets: int = 1600) -> dict[str, Any]:
        """Return cached normalized audio waveform peaks for the session's raw media file."""
        sess = self._require_session(session_id)
        media = sess.get("media") or {}
        stored = str(media.get("storedFile") or "").strip()
        if not stored:
            raise ValueError("هیچ فایل رسانه‌ای برای این جلسه ثبت نشده است.")
        sdir = self.store.session_dir(session_id)
        media_path = (sdir / stored).resolve()
        media_path.relative_to(sdir)
        if not media_path.is_file():
            raise FileNotFoundError("فایل رسانه روی دیسک یافت نشد.")

        buckets_clamped = max(120, min(4000, int(buckets or 1600)))
        cache_key = f"{stored}:{media_path.stat().st_size}:{buckets_clamped}"
        cache_file = sdir / "waveform.json"
        if cache_file.is_file():
            try:
                cached = json.loads(cache_file.read_text(encoding="utf-8"))
                if cached.get("cacheKey") == cache_key and isinstance(cached.get("peaks"), list):
                    return {
                        "duration": cached.get("duration", 0.0),
                        "buckets": cached.get("buckets", buckets_clamped),
                        "peaks": cached["peaks"],
                    }
            except Exception:
                pass

        wf = extract_waveform_peaks(media_path, num_buckets=buckets_clamped)
        cache_payload = {"cacheKey": cache_key, **wf}
        cache_file.write_text(json.dumps(cache_payload), encoding="utf-8")
        return wf

    def dub_single_cue(
        self,
        session_id: str,
        cue_index: int,
        dub_cfg_override: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Synthesize and cache a single cue WAV preview with atempo speed & overflow metadata."""
        if self.pokka is None:
            raise RuntimeError("موتور صدای Pokka/Gemini در سرویس پیکربندی نشده است.")
        sess = self._require_session(session_id)
        cues = sess.get("cues") or []
        if cue_index < 0 or cue_index >= len(cues):
            raise IndexError("شماره خط زیرنویس معتبر نیست.")
        cue = cues[cue_index]
        text = str(cue.get("translatedText") or "").strip()
        if not text:
            raise ValueError("متن ترجمه این خط خالی است.")

        dcfg = {**(sess.get("dubConfig") or {}), **(dub_cfg_override or {})}
        tgt_lang = normalize_lang_code(sess.get("targetLang"), default="fa")
        req_engine = str(dcfg.get("engine") or ("pokka" if tgt_lang in ("fa", "en") else "gemini")).lower()
        if req_engine == "pokka" and tgt_lang not in ("fa", "en"):
            raise ValueError(
                f"موتور آفلاین Pokka فقط زبان‌های فارسی و انگلیسی را پشتیبانی می‌کند. برای زبان «{get_lang_info(tgt_lang)['faName']}» موتور Gemini را انتخاب کنید."
            )
        engine = "gemini" if req_engine == "gemini" else "pokka"
        voice = str(dcfg.get("voice") or ("Sadaltager" if engine == "gemini" else tgt_lang))
        profile_id = str(dcfg.get("profileId") or "builtin-dub")
        max_speed = max(1.0, min(1.5, float(dcfg.get("maxSpeed", 1.35))))
        slot_dur = max(0.35, float(cue.get("end", 0.0)) - float(cue.get("start", 0.0)))

        sdir = self.store.session_dir(session_id)
        out_path = sdir / "outputs" / "cue_dubs" / f"cue_{cue_index + 1:04d}.wav"
        res = synthesize_single_cue_dub(
            text=text,
            slot_duration_s=slot_dur,
            output_path=out_path,
            synthesizer=self.pokka.synthesize_text,
            engine=engine,
            voice=voice,
            profile_id=profile_id,
            target_lang=tgt_lang,
            max_speed=max_speed,
        )
        audio_url = f"/tfiles/{session_id}/outputs/cue_dubs/{res['filename']}"
        cue["dubAudioUrl"] = audio_url
        cue["dubDuration"] = res["duration"]
        cue["dubSpeed"] = res["speed"]
        cue["dubOverflow"] = res["overflow"]
        saved = self.store.save(session_id, sess)
        return {
            "session": saved,
            "audioUrl": audio_url,
            "duration": res["duration"],
            "speed": res["speed"],
            "overflow": res["overflow"],
        }
