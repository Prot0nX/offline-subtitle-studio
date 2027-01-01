"""Service layer for offline TinyTranslate, TinyASR subtitle extraction, FFmpeg subtitling, and Auto-Dubbing."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import re
import threading
import uuid
from pathlib import Path
from typing import Any, BinaryIO, Callable
from urllib.parse import unquote

from server.dubbing import create_dubbed_media
from server.glossary import (
    mask_batch_with_glossary,
    mask_text_with_glossary,
    unmask_batch_with_glossary,
    unmask_text_with_glossary,
)
from server.pokka_bridge import PokkaBridge
from server.settings_store import SettingsStore
from server.subtitles import (
    SUPPORTED_MEDIA_EXTS,
    SUPPORTED_SUBTITLE_EXTS,
    detect_language,
    export_subtitled_video,
    format_plain_text,
    format_srt,
    format_vtt,
    parse_subtitle,
    probe_media,
    words_to_cues,
)
from server.tinyasr_bridge import get_asr_status, transcribe_audio
from server.tinytranslate_bridge import get_translate_status, translate_batch, translate_text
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
        detected = detect_language(sample_text)
        target = "en" if detected == "fa" else "fa"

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

        src_lang = "fa" if sess.get("sourceLang") == "fa" else "en"
        tgt_lang = "en" if src_lang == "fa" else "fa"
        asr_model = "en-fa" if src_lang == "en" else (sess.get("asrModel") if sess.get("asrModel") in ("fa", "en-fa") else "fa")

        asr_st = get_asr_status(self.root_dir)
        if not (asr_st.get("model_ready") or {}).get(asr_model, False):
            raise RuntimeError(
                f"مدل آفلاین TinyASR ({asr_model}) آماده نیست. ابتدا از نوار بالا دکمه TinyASR را برای نصب مدل بزنید."
            )

        if also_translate:
            tr_st = get_translate_status(self.root_dir)
            pair_key = f"{src_lang}->{tgt_lang}"
            if not (tr_st.get("pair_ready") or {}).get(pair_key, False):
                raise RuntimeError(
                    f"مدل آفلاین TinyTranslate ({pair_key}) آماده نیست. ابتدا از نوار بالا مدل‌های TinyTranslate را نصب کنید."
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
        src_lang = "fa" if sess.get("sourceLang") == "fa" else "en"
        tgt_lang = "en" if src_lang == "fa" else "fa"
        beam = int(sess.get("beam") or 4)
        tone = str(sess.get("tone") or "neutral")
        is_html = bool(sess.get("preserveHtml", True))

        tr_st = get_translate_status(self.root_dir)
        pair_key = f"{src_lang}->{tgt_lang}"
        if not (tr_st.get("pair_ready") or {}).get(pair_key, False):
            raise RuntimeError(
                f"مدل آفلاین TinyTranslate ({pair_key}) آماده نیست. ابتدا مدل‌ها را از نوار بالا نصب کنید."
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

        src_lang = "fa" if sess.get("sourceLang") == "fa" else "en"
        tgt_lang = "en" if src_lang == "fa" else "fa"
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
        tgt_lang = "fa" if sess.get("targetLang") != "en" else "en"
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
            det = res.get("detectedLang") or "en"
            latest["sourceLang"] = "fa" if det == "fa" else "en"
            latest["targetLang"] = "en" if latest["sourceLang"] == "fa" else "fa"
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
        tgt_lang = "en" if sess.get("targetLang") == "en" else "fa"
        engine = "gemini" if str(dcfg.get("engine") or "pokka").lower() == "gemini" else "pokka"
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
            "duration_s": res["duration_s"],
            "size_mb": res["size_mb"],
            "engine": res["engine"],
            "voice": res["voice"],
            "videoFilename": res.get("videoFilename") or "",
        }
        latest["outputs"] = outputs
        saved = self.store.save(session_id, latest)
        return {"session": saved, "dub": res}
