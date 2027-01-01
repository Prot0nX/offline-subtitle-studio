"""Standalone local HTTP + SSE server for Offline Subtitle Studio (default port 7875)."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import json
import mimetypes
import os
import queue
import re
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urlparse

from server.batch_queue import BatchQueueManager
from server.ffmpeg_util import find_ffmpeg_exe
from server.jobs import JobManager
from server.languages import default_target_for, normalize_lang_code
from server.live_captions import LiveCaptionsManager, list_audio_devices
from server.pokka_bridge import PokkaBridge
from server.settings_store import SettingsStore
from server.subtitles import detect_language
from server.tinyasr_bridge import download_models, get_asr_status
from server.tinytranslate_bridge import download_translate_models, get_translate_status, translate_text
from server.translation_service import TranslationService
from server.translations_store import TranslationStore
from server.url_importer import is_ytdlp_available

# ===== CONFIGURATION =====
ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = int(os.environ.get("SUBTITLE_STUDIO_PORT", "7875"))


# ===== HELPERS =====
def _safe_filename(name: str) -> str:
    base = Path(name).name
    cleaned = re.sub(r"[^A-Za-z0-9._\-\u0600-\u06FF ]+", "_", base).strip(" .")
    return cleaned or "file.bin"


# ===== CONTEXT =====
class StudioContext:
    def __init__(self, root_dir: Path, data_root: Path | None = None) -> None:
        self.root_dir = Path(root_dir).resolve()
        self.data_root = Path(data_root).resolve() if data_root else (self.root_dir / "data")
        self.web_dir = self.root_dir / "web"
        self.web_dist_dir = self.web_dir / "dist"
        self.assets_dir = self.root_dir / "assets"
        self.fonts_dir = self.assets_dir / "fonts"

        self.settings = SettingsStore(self.root_dir, self.data_root)
        saved_settings = self.settings.load()
        self.translations = TranslationStore(self.data_root / "translations")
        self.jobs = JobManager()
        self.pokka = PokkaBridge(pokka_dir=saved_settings.get("pokkaDir"), settings_store=self.settings)
        self.translator = TranslationService(
            self.root_dir,
            self.translations,
            self.fonts_dir,
            settings=self.settings,
            pokka=self.pokka,
        )
        self.batch = BatchQueueManager(self.translations, self.translator)
        self.live = LiveCaptionsManager(self.root_dir, self.settings, self.translations, self.translator)


# ===== HTTP HANDLER =====
def _make_handler(ctx: StudioContext):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt: str, *args: Any) -> None:
            return

        def _send_json(self, data: Any, status: int = 200) -> None:
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 80 * 1024 * 1024:
                raise ValueError("Payload exceeds 80 MB limit")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            return json.loads(raw.decode("utf-8"))

        def _serve_file(self, fpath: Path, allowed_root: Path) -> None:
            try:
                resolved = fpath.resolve()
                resolved.relative_to(allowed_root.resolve())
            except Exception:
                self.send_error(HTTPStatus.FORBIDDEN)
                return
            if not resolved.is_file():
                self.send_error(HTTPStatus.NOT_FOUND)
                return

            ctype = mimetypes.guess_type(str(resolved))[0] or "application/octet-stream"
            ext_low = resolved.suffix.lower()
            if ext_low == ".js":
                ctype = "application/javascript; charset=utf-8"
            elif ext_low == ".css":
                ctype = "text/css; charset=utf-8"
            elif ext_low == ".html":
                ctype = "text/html; charset=utf-8"
            elif ext_low == ".wav":
                ctype = "audio/wav"

            qs = parse_qs(urlparse(self.path).query)
            force_download = (qs.get("download") or ["0"])[0] in ("1", "true", "yes")
            disp_header: str | None = None
            if force_download:
                req_name = (qs.get("name") or [""])[0].strip()
                clean_name = _safe_filename(req_name) if req_name else resolved.name
                if resolved.suffix and not clean_name.lower().endswith(resolved.suffix.lower()):
                    clean_name = f"{Path(clean_name).stem}{resolved.suffix}"
                ascii_fallback = re.sub(r"[^A-Za-z0-9._-]+", "_", clean_name).strip("._") or resolved.name
                if resolved.suffix and not ascii_fallback.lower().endswith(resolved.suffix.lower()):
                    ascii_fallback = f"{Path(ascii_fallback).stem}{resolved.suffix}"
                disp_header = f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quote(clean_name)}'

            total = resolved.stat().st_size
            range_hdr = self.headers.get("Range")
            if range_hdr and range_hdr.startswith("bytes=") and not force_download:
                spec = range_hdr[6:].split(",")[0].strip()
                s_str, e_str = (spec.split("-", 1) + [""])[:2]
                start = int(s_str) if s_str else 0
                end = int(e_str) if e_str else total - 1
                start = max(0, min(start, total - 1))
                end = max(start, min(end, total - 1))
                length = end - start + 1
                with open(resolved, "rb") as fh:
                    fh.seek(start)
                    chunk = fh.read(length)
                self.send_response(HTTPStatus.PARTIAL_CONTENT)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(len(chunk)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(chunk)
                return

            data = resolved.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", ctype)
            if disp_header:
                self.send_header("Content-Disposition", disp_header)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def _handle_sse(self, job_id: str) -> None:
            snap, q = ctx.jobs.subscribe(job_id)
            if snap is None:
                self._send_json({"error": "Job not found"}, status=404)
                return
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            try:
                self.wfile.write(f"data: {json.dumps(snap, ensure_ascii=False)}\n\n".encode("utf-8"))
                self.wfile.flush()
                if q is None:
                    return
                while True:
                    try:
                        item = q.get(timeout=15.0)
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
                        continue
                    if item is None:
                        break
                    self.wfile.write(f"data: {json.dumps(item, ensure_ascii=False)}\n\n".encode("utf-8"))
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            finally:
                if q is not None:
                    ctx.jobs.unsubscribe(job_id, q)

        def _handle_live_sse(self) -> None:
            snap, q = ctx.live.subscribe()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            try:
                self.wfile.write(f"data: {json.dumps(snap, ensure_ascii=False)}\n\n".encode("utf-8"))
                self.wfile.flush()
                while True:
                    try:
                        item = q.get(timeout=12.0)
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
                        continue
                    self.wfile.write(f"data: {json.dumps(item, ensure_ascii=False)}\n\n".encode("utf-8"))
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            finally:
                ctx.live.unsubscribe(q)

        def do_GET(self) -> None:
            path = unquote(urlparse(self.path).path)

            if path in ("/", "/index.html"):
                if (ctx.web_dist_dir / "index.html").is_file():
                    self._serve_file(ctx.web_dist_dir / "index.html", ctx.web_dist_dir)
                else:
                    self._serve_file(ctx.web_dir / "index.html", ctx.web_dir)
                return
            if path.startswith("/styles/") or path.startswith("/js/"):
                self._serve_file(ctx.web_dir / path.lstrip("/"), ctx.web_dir)
                return
            if path.startswith("/assets/"):
                rel_asset = path[len("/assets/") :]
                # Bundled Vazirmatn fonts & static project assets first; Vite build bundles in web/dist/assets/ next
                if (ctx.assets_dir / rel_asset).is_file():
                    self._serve_file(ctx.assets_dir / rel_asset, ctx.assets_dir)
                else:
                    self._serve_file(ctx.web_dist_dir / "assets" / rel_asset, ctx.web_dist_dir)
                return
            if path.startswith("/tfiles/"):
                rel = path[len("/tfiles/") :]
                parts = rel.split("/", 1)
                if len(parts) != 2:
                    self.send_error(HTTPStatus.NOT_FOUND)
                    return
                try:
                    sdir = ctx.translations.session_dir(parts[0])
                except ValueError:
                    self.send_error(HTTPStatus.FORBIDDEN)
                    return
                self._serve_file(sdir / parts[1], sdir)
                return

            if path == "/api/status":
                self._send_json(
                    {
                        "ok": True,
                        "app": "offline-subtitle-studio",
                        "pokka": ctx.pokka.status(),
                        "tinyasr": get_asr_status(ctx.root_dir),
                        "tinytranslate": get_translate_status(ctx.root_dir),
                        "ffmpeg": find_ffmpeg_exe() is not None,
                        "ytdlp": is_ytdlp_available(),
                        "settings": ctx.settings.public_view(),
                    }
                )
                return

            if path == "/api/settings":
                self._send_json(ctx.settings.public_view())
                return

            if path == "/api/system/storage":
                self._send_json(ctx.settings.storage_report())
                return

            if path == "/api/tts/info":
                self._send_json(ctx.pokka.get_tts_info())
                return

            if path == "/api/asr/status":
                self._send_json(get_asr_status(ctx.root_dir))
                return

            if path == "/api/translate/status":
                self._send_json(get_translate_status(ctx.root_dir))
                return

            if path == "/api/languages":
                self._send_json(ctx.translator.get_language_catalog())
                return

            if path == "/api/batch":
                self._send_json(ctx.batch.snapshot())
                return

            if path == "/api/live/devices":
                self._send_json(list_audio_devices())
                return

            if path == "/api/live/status":
                self._send_json(ctx.live.snapshot())
                return

            if path == "/api/live/events":
                self._handle_live_sse()
                return

            if path == "/api/live/export.srt":
                qs = parse_qs(urlparse(self.path).query)
                mode = (qs.get("mode") or ["translated"])[0]
                srt_body = ctx.live.export_srt(mode=mode).encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/x-subrip; charset=utf-8")
                self.send_header("Content-Disposition", f'attachment; filename="live_captions_{mode}.srt"')
                self.send_header("Content-Length", str(len(srt_body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(srt_body)
                return

            if path == "/api/translations":
                self._send_json({"sessions": ctx.translations.list_sessions()})
                return

            if path.startswith("/api/translations/") and path.endswith("/waveform"):
                tid = path[len("/api/translations/") : -len("/waveform")].strip("/")
                qs = parse_qs(urlparse(self.path).query)
                buckets = int((qs.get("buckets") or ["1600"])[0])
                try:
                    wf = ctx.translator.get_session_waveform(tid, buckets=buckets)
                    self._send_json(wf)
                except LookupError as exc:
                    self._send_json({"error": str(exc)}, status=404)
                except (ValueError, FileNotFoundError) as exc:
                    self._send_json({"error": str(exc)}, status=400)
                return

            if path.startswith("/api/translations/"):
                tid = path[len("/api/translations/") :].strip("/")
                try:
                    sess = ctx.translations.get(tid)
                except ValueError as exc:
                    self._send_json({"error": str(exc)}, status=400)
                    return
                if not sess:
                    self._send_json({"error": "جلسه ترجمه پیدا نشد"}, status=404)
                    return
                self._send_json(sess)
                return

            if path.startswith("/api/jobs/") and path.endswith("/events"):
                jid = path[len("/api/jobs/") : -len("/events")].strip("/")
                self._handle_sse(jid)
                return

            if path.startswith("/api/jobs/"):
                jid = path[len("/api/jobs/") :].strip("/")
                snap = ctx.jobs.get(jid)
                if not snap:
                    self._send_json({"error": "Job not found"}, status=404)
                    return
                self._send_json(snap)
                return

            self.send_error(HTTPStatus.NOT_FOUND)

        def do_PUT(self) -> None:
            path = unquote(urlparse(self.path).path)
            try:
                if path == "/api/settings":
                    payload = self._read_json()
                    saved = ctx.settings.save(payload)
                    if "pokkaDir" in payload:
                        ctx.pokka.reload_pokka_dir(saved["pokkaDir"])
                    self._send_json({"settings": ctx.settings.public_view(), "pokka": ctx.pokka.status()})
                    return
                if path == "/api/live/overlay/config":
                    payload = self._read_json()
                    cfg = ctx.live.update_overlay_config(payload)
                    self._send_json({"overlayConfig": cfg})
                    return
                if path.startswith("/api/languages/"):
                    lang_code = path[len("/api/languages/") :].strip("/")
                    qs = parse_qs(urlparse(self.path).query)
                    kind = (qs.get("kind") or ["all"])[0]
                    res = ctx.translator.delete_language_packs(lang_code, kind=kind)
                    self._send_json(res)
                    return
                if path.startswith("/api/translations/"):
                    tid = path[len("/api/translations/") :].strip("/")
                    payload = self._read_json()
                    saved = ctx.translations.save(tid, payload)
                    self._send_json(saved)
                    return
                self.send_error(HTTPStatus.NOT_FOUND)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=400)

        def do_DELETE(self) -> None:
            path = unquote(urlparse(self.path).path)
            try:
                if path.startswith("/api/languages/"):
                    lang_code = path[len("/api/languages/") :].strip("/")
                    qs = parse_qs(urlparse(self.path).query)
                    kind = (qs.get("kind") or ["all"])[0]
                    res = ctx.translator.delete_language_packs(lang_code, kind=kind)
                    self._send_json(res)
                    return
                if path.startswith("/api/translations/"):
                    tid = path[len("/api/translations/") :].strip("/")
                    ok = ctx.translations.delete(tid)
                    self._send_json({"deleted": ok}, status=200 if ok else 404)
                    return
                if path.startswith("/api/tts/gemini/keys/"):
                    kid = path[len("/api/tts/gemini/keys/") :].strip("/")
                    self._send_json({"gemini": ctx.pokka.remove_gemini_key(kid)})
                    return
                self.send_error(HTTPStatus.NOT_FOUND)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=400)

        def do_POST(self) -> None:
            path = unquote(urlparse(self.path).path)
            try:
                if path == "/api/system/cleanup-temp":
                    self._read_json()
                    self._send_json(ctx.settings.cleanup_temp_files())
                    return

                if path == "/api/tts/gemini/keys":
                    p = self._read_json()
                    info = ctx.pokka.add_gemini_keys(
                        raw_keys=str(p.get("keys", "")),
                        label=str(p.get("label", "")),
                        persist=bool(p.get("persist", True)),
                    )
                    self._send_json({"gemini": info})
                    return

                if path == "/api/tts/gemini/keys/reset":
                    self._read_json()
                    self._send_json({"gemini": ctx.pokka.reset_gemini_key_health()})
                    return

                if path == "/api/asr/models/download":
                    p = self._read_json()
                    models = p.get("models") or ["fa", "en-fa"]

                    def _run_dl(emit: Any, cancel_ev: threading.Event) -> dict[str, Any]:
                        return download_models(ctx.root_dir, models=models, on_progress=emit, cancel_event=cancel_ev)

                    jid = ctx.jobs.submit("asr_download", _run_dl)
                    self._send_json({"jobId": jid})
                    return

                if path == "/api/translate/models/download":
                    p = self._read_json()
                    langs = p.get("langs") or ["en", "fa"]

                    def _run_tr_dl(emit: Any, cancel_ev: threading.Event) -> dict[str, Any]:
                        return download_translate_models(
                            ctx.root_dir, langs=langs, on_progress=emit, cancel_event=cancel_ev
                        )

                    jid = ctx.jobs.submit("translate_download", _run_tr_dl)
                    self._send_json({"jobId": jid})
                    return

                if path == "/api/languages/install":
                    p = self._read_json()
                    langs = p.get("langs") or []
                    inc_tr = bool(p.get("includeTranslate", True))
                    inc_asr = bool(p.get("includeAsr", True))
                    inc_lid = bool(p.get("includeLid", False))

                    def _run_lang_install(emit: Any, cancel_ev: threading.Event) -> dict[str, Any]:
                        return ctx.translator.install_language_packs(
                            langs=langs,
                            include_translate=inc_tr,
                            include_asr=inc_asr,
                            include_lid=inc_lid,
                            emit=emit,
                            cancel_ev=cancel_ev,
                        )

                    jid = ctx.jobs.submit("language_install", _run_lang_install)
                    self._send_json({"jobId": jid})
                    return

                if path == "/api/translate/detect":
                    p = self._read_json()
                    lang = normalize_lang_code(detect_language(str(p.get("text", ""))), default="en")
                    self._send_json({"sourceLang": lang, "targetLang": default_target_for(lang)})
                    return

                if path == "/api/translate/text":
                    p = self._read_json()
                    src = normalize_lang_code(str(p.get("src") or "en"), default="en")
                    tgt = normalize_lang_code(str(p.get("tgt") or default_target_for(src)), default=default_target_for(src))
                    st = get_translate_status(ctx.root_dir)
                    if not (st.get("pair_ready") or {}).get(f"{src}->{tgt}", False):
                        self._send_json(
                            {"error": f"مدل آفلاین TinyTranslate ({src}→{tgt}) هنوز آماده نیست.", "code": "MODELS_MISSING"},
                            status=400,
                        )
                        return
                    res = translate_text(
                        ctx.root_dir,
                        str(p.get("text", "")),
                        src=src,
                        tgt=tgt,
                        beam=int(p.get("beam", 4)),
                        tone=str(p.get("tone", "neutral")),
                        is_html=bool(p.get("isHtml", False)),
                    )
                    self._send_json(res)
                    return

                if path == "/api/batch":
                    p = self._read_json()
                    res = ctx.batch.enqueue(
                        list(p.get("items") or []),
                        source_lang=str(p.get("sourceLang", "en")),
                        target_lang=str(p.get("targetLang", "fa")),
                        export_video=bool(p.get("exportVideo", False)),
                        run_dub=bool(p.get("runDub", False)),
                        video_export_config=p.get("videoExportConfig") if isinstance(p.get("videoExportConfig"), dict) else None,
                        dub_config=p.get("dubConfig") if isinstance(p.get("dubConfig"), dict) else None,
                    )
                    self._send_json(res)
                    return

                if path == "/api/batch/cancel":
                    self._send_json(ctx.batch.cancel())
                    return

                if path == "/api/batch/clear":
                    self._send_json(ctx.batch.clear_finished())
                    return

                if path == "/api/live/start":
                    p = self._read_json()
                    try:
                        snap = ctx.live.start(
                            source_lang=str(p.get("sourceLang", "en")),
                            target_lang=str(p.get("targetLang", "fa")),
                            device_id=str(p.get("deviceId", "default_loopback")),
                            mode=str(p.get("mode", "fast")),
                            auto_detect_lang=bool(p.get("autoDetectLang", False)),
                            translate_enabled=bool(p.get("translateEnabled", True)),
                            use_glossary=bool(p.get("useGlossary", True)),
                            tone=str(p.get("tone", "neutral")),
                            open_native_overlay=bool(p.get("openNativeOverlay", False)),
                        )
                        self._send_json(snap)
                    except (ValueError, FileNotFoundError, RuntimeError) as exc:
                        self._send_json({"error": str(exc)}, status=400)
                    return

                if path == "/api/live/stop":
                    p = self._read_json()
                    self._send_json(ctx.live.stop(close_overlay=bool(p.get("closeOverlay", False))))
                    return

                if path == "/api/live/options":
                    p = self._read_json()
                    self._send_json(ctx.live.update_live_options(p))
                    return

                if path == "/api/live/detect-language":
                    try:
                        det = ctx.live.trigger_detect_language_now()
                        self._send_json({"detection": det, "live": ctx.live.snapshot()})
                    except (ValueError, FileNotFoundError, RuntimeError) as exc:
                        self._send_json({"error": str(exc)}, status=400)
                    return

                if path == "/api/live/clear":
                    self._send_json(ctx.live.clear_transcript())
                    return

                if path == "/api/live/save-session":
                    p = self._read_json()
                    try:
                        saved = ctx.live.save_to_session(title=str(p.get("title", "")))
                        self._send_json({"session": saved})
                    except ValueError as exc:
                        self._send_json({"error": str(exc)}, status=400)
                    return

                if path == "/api/live/overlay/open":
                    try:
                        self._send_json(ctx.live.open_overlay())
                    except RuntimeError as exc:
                        self._send_json({"error": str(exc)}, status=400)
                    return

                if path == "/api/live/overlay/close":
                    self._send_json(ctx.live.close_overlay())
                    return

                if path == "/api/translations":
                    p = self._read_json()
                    created = ctx.translations.create(
                        title=str(p.get("title", "")),
                        input_type=str(p.get("inputType", "media")),
                        source_lang=str(p.get("sourceLang", "en")),
                        target_lang=str(p.get("targetLang", "fa")),
                    )
                    self._send_json(created)
                    return

                if path.startswith("/api/languages/"):
                    lang_code = path[len("/api/languages/") :].strip("/")
                    qs = parse_qs(urlparse(self.path).query)
                    kind = (qs.get("kind") or ["all"])[0]
                    res = ctx.translator.delete_language_packs(lang_code, kind=kind)
                    self._send_json(res)
                    return
                if path.startswith("/api/translations/"):
                    rest = path[len("/api/translations/") :].strip("/")
                    parts = rest.split("/", 1)
                    tid = parts[0]
                    action = parts[1] if len(parts) > 1 else ""

                    if action == "upload-media":
                        qs = parse_qs(urlparse(self.path).query)
                        fname = self.headers.get("X-Filename") or (qs.get("filename") or ["media.mp4"])[0]
                        clen = int(self.headers.get("Content-Length", "0"))
                        try:
                            res = ctx.translator.save_streamed_media(tid, fname, self.rfile, clen)
                            self._send_json(res)
                        except LookupError as exc:
                            if 0 < clen <= 1024 * 1024:
                                self.rfile.read(clen)
                            self._send_json({"error": str(exc)}, status=404)
                        except ValueError as exc:
                            if 0 < clen <= 1024 * 1024:
                                self.rfile.read(clen)
                            self._send_json({"error": str(exc), "code": "INVALID_MEDIA"}, status=400)
                        return

                    p = self._read_json()
                    if isinstance(p.get("session"), dict):
                        ctx.translations.save(tid, p["session"])

                    if action == "import-subtitle":
                        try:
                            res = ctx.translator.import_subtitle_content(
                                tid,
                                str(p.get("filename", "subtitle.srt")),
                                str(p.get("content", "")),
                            )
                            self._send_json(res)
                        except LookupError as exc:
                            self._send_json({"error": str(exc)}, status=404)
                        except ValueError as exc:
                            self._send_json({"error": str(exc), "code": "INVALID_SUBTITLE"}, status=400)
                        return

                    if action == "detect-language":
                        if ctx.translations.get(tid) is None:
                            self._send_json({"error": "جلسه ترجمه پیدا نشد"}, status=404)
                            return
                        auto_apply = bool(p.get("autoApply", True))

                        def _run_detect(emit: Any, cancel_ev: threading.Event) -> dict[str, Any]:
                            emit({"stage": "در حال تشخیص هوشمند زبان گفتار با TinyLID...", "progress": 30})
                            out = ctx.translator.detect_media_language(tid, auto_apply=auto_apply)
                            emit({"stage": "تشخیص زبان انجام شد", "progress": 100})
                            return out

                        jid = ctx.jobs.submit("detect_lang", _run_detect)
                        self._send_json({"jobId": jid})
                        return

                    if action == "extract-and-translate":
                        also_tr = bool(p.get("alsoTranslate", True))
                        if ctx.translations.get(tid) is None:
                            self._send_json({"error": "جلسه ترجمه پیدا نشد"}, status=404)
                            return

                        def _run_ext_tr(emit: Any, cancel_ev: threading.Event) -> dict[str, Any]:
                            return ctx.translator.extract_and_translate(
                                tid, also_translate=also_tr, emit=emit, cancel_ev=cancel_ev
                            )

                        jid = ctx.jobs.submit("extract_translate", _run_ext_tr)
                        self._send_json({"jobId": jid})
                        return

                    if action == "run":
                        if ctx.translations.get(tid) is None:
                            self._send_json({"error": "جلسه ترجمه پیدا نشد"}, status=404)
                            return
                        cue_indices = p.get("cueIndices")

                        def _run_tr(emit: Any, cancel_ev: threading.Event) -> dict[str, Any]:
                            return ctx.translator.run_translation(
                                tid, cue_indices=cue_indices, emit=emit, cancel_ev=cancel_ev
                            )

                        jid = ctx.jobs.submit("translate", _run_tr)
                        self._send_json({"jobId": jid})
                        return

                    if action == "translate-cue":
                        try:
                            cue_idx = int(p.get("cueIndex", -1))
                            res = ctx.translator.translate_single_cue(tid, cue_idx)
                            self._send_json(res)
                        except LookupError as exc:
                            self._send_json({"error": str(exc)}, status=404)
                        except (IndexError, ValueError, FileNotFoundError) as exc:
                            self._send_json({"error": str(exc)}, status=400)
                        return

                    if action == "export-files":
                        try:
                            res = ctx.translator.export_text_and_subtitles(tid)
                            self._send_json(res)
                        except LookupError as exc:
                            self._send_json({"error": str(exc)}, status=404)
                        return

                    if action == "import-url":
                        if ctx.translations.get(tid) is None:
                            self._send_json({"error": "جلسه ترجمه پیدا نشد"}, status=404)
                            return
                        url_str = str(p.get("url") or "").strip()
                        quality = str(p.get("quality") or "720p")
                        grab_subs = bool(p.get("grabSubtitles", True))

                        def _run_url(emit: Any, cancel_ev: threading.Event) -> dict[str, Any]:
                            return ctx.translator.import_from_url(
                                tid,
                                url=url_str,
                                quality=quality,
                                grab_subtitles=grab_subs,
                                emit=emit,
                                cancel_ev=cancel_ev,
                            )

                        jid = ctx.jobs.submit("import_url", _run_url)
                        self._send_json({"jobId": jid})
                        return

                    if action == "dub":
                        if ctx.translations.get(tid) is None:
                            self._send_json({"error": "جلسه ترجمه پیدا نشد"}, status=404)
                            return

                        def _run_dub(emit: Any, cancel_ev: threading.Event) -> dict[str, Any]:
                            return ctx.translator.dub_session(tid, emit=emit, cancel_ev=cancel_ev)

                        jid = ctx.jobs.submit("dub_media", _run_dub)
                        self._send_json({"jobId": jid})
                        return

                    if action == "dub-cue":
                        try:
                            cue_idx = int(p.get("cueIndex", -1))
                            d_override = p.get("dubConfig") if isinstance(p.get("dubConfig"), dict) else None
                            res = ctx.translator.dub_single_cue(tid, cue_idx, dub_cfg_override=d_override)
                            self._send_json(res)
                        except LookupError as exc:
                            self._send_json({"error": str(exc)}, status=404)
                        except (IndexError, ValueError, FileNotFoundError) as exc:
                            self._send_json({"error": str(exc)}, status=400)
                        return

                    if action == "export-video":
                        if ctx.translations.get(tid) is None:
                            self._send_json({"error": "جلسه ترجمه پیدا نشد"}, status=404)
                            return

                        def _run_vid(emit: Any, cancel_ev: threading.Event) -> dict[str, Any]:
                            return ctx.translator.export_video(tid, emit=emit, cancel_ev=cancel_ev)

                        jid = ctx.jobs.submit("export_subtitled_video", _run_vid)
                        self._send_json({"jobId": jid})
                        return

                    if action == "cleanup-media":
                        try:
                            res = ctx.translations.cleanup_raw_media(tid)
                            self._send_json(res)
                        except FileNotFoundError as exc:
                            self._send_json({"error": str(exc)}, status=404)
                        return

                    if action == "reset":
                        try:
                            res = ctx.translations.reset_session(tid)
                            self._send_json(res)
                        except FileNotFoundError as exc:
                            self._send_json({"error": str(exc)}, status=404)
                        return

                if path.startswith("/api/jobs/") and path.endswith("/cancel"):
                    jid = path[len("/api/jobs/") : -len("/cancel")].strip("/")
                    ok = ctx.jobs.cancel(jid)
                    self._send_json({"cancelled": ok})
                    return

                self.send_error(HTTPStatus.NOT_FOUND)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=500)

    return Handler


def create_server(
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
    root_dir: Path | None = None,
    data_root: Path | None = None,
) -> ThreadingHTTPServer:
    ctx = StudioContext(root_dir or ROOT_DIR, data_root=data_root)
    srv = ThreadingHTTPServer((host, port), _make_handler(ctx))
    srv.studio_ctx = ctx  # type: ignore[attr-defined]
    return srv


def main() -> None:
    port = DEFAULT_PORT
    no_browser = False
    for arg in sys.argv[1:]:
        if arg == "--no-browser":
            no_browser = True
        elif arg.startswith("--port="):
            port = int(arg.split("=", 1)[1])

    srv = create_server(DEFAULT_HOST, port)
    url = f"http://{DEFAULT_HOST}:{port}"
    print(f"Offline Subtitle Studio running at {url}", flush=True)
    if not no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Offline Subtitle Studio...")
        try:
            srv.studio_ctx.live.stop(close_overlay=True)  # type: ignore[attr-defined]
        except Exception:
            pass
        srv.shutdown()


if __name__ == "__main__":
    main()
