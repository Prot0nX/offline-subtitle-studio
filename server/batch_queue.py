"""Sequential background Batch Queue for multi-file and multi-URL subtitle/translation/export processing."""

from __future__ import annotations

import threading
import uuid
from typing import Any

from server.translation_service import TranslationService
from server.translations_store import TranslationStore


class BatchQueueManager:
    """Processes queued video/subtitle sessions and URLs sequentially on a background worker thread."""

    def __init__(self, store: TranslationStore, translator: TranslationService) -> None:
        self.store = store
        self.translator = translator
        self._lock = threading.Lock()
        self._items: list[dict[str, Any]] = []
        self._running = False
        self._cancel_event = threading.Event()
        self._worker: threading.Thread | None = None

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return {
                "running": self._running,
                "items": [
                    {
                        "id": it["id"],
                        "label": it["label"],
                        "kind": it["kind"],
                        "sessionId": it.get("sessionId", ""),
                        "status": it["status"],
                        "progress": it["progress"],
                        "stage": it["stage"],
                        "error": it.get("error", ""),
                    }
                    for it in self._items
                ],
            }

    def enqueue(
        self,
        items: list[dict[str, Any]],
        *,
        source_lang: str = "en",
        target_lang: str = "fa",
        export_video: bool = False,
        run_dub: bool = False,
        video_export_config: dict[str, Any] | None = None,
        dub_config: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if not items:
            raise ValueError("هیچ فایل یا لینکی برای افزودن به صف ارسال نشده است.")

        with self._lock:
            for raw in items:
                kind = "url" if str(raw.get("kind")) == "url" else "file"
                label = str(raw.get("label") or raw.get("url") or "آیتم صف").strip()
                self._items.append(
                    {
                        "id": f"bq_{uuid.uuid4().hex[:8]}",
                        "kind": kind,
                        "label": label,
                        "url": str(raw.get("url") or "").strip(),
                        "quality": str(raw.get("quality") or "720p"),
                        "sessionId": str(raw.get("sessionId") or "").strip(),
                        "isSubtitle": bool(raw.get("isSubtitle", False)),
                        "sourceLang": source_lang,
                        "targetLang": target_lang,
                        "exportVideo": bool(export_video),
                        "runDub": bool(run_dub),
                        "videoExportConfig": dict(video_export_config or {}),
                        "dubConfig": dict(dub_config or {}),
                        "status": "queued",
                        "progress": 0,
                        "stage": "در انتظار شروع...",
                        "error": "",
                    }
                )
            if not self._running:
                self._running = True
                self._cancel_event.clear()
                self._worker = threading.Thread(target=self._run_loop, daemon=True)
                self._worker.start()

        return self.snapshot()

    def cancel(self) -> dict[str, Any]:
        with self._lock:
            self._cancel_event.set()
            for it in self._items:
                if it["status"] == "queued":
                    it["status"] = "cancelled"
                    it["stage"] = "لغو شد"
        return self.snapshot()

    def clear_finished(self) -> dict[str, Any]:
        with self._lock:
            self._items = [it for it in self._items if it["status"] in ("queued", "running")]
        return self.snapshot()

    def _update_item(self, item_id: str, **patch: Any) -> None:
        with self._lock:
            for it in self._items:
                if it["id"] == item_id:
                    it.update(patch)
                    break

    def _next_queued(self) -> dict[str, Any] | None:
        with self._lock:
            for it in self._items:
                if it["status"] == "queued":
                    it["status"] = "running"
                    it["progress"] = 2
                    it["stage"] = "شروع پردازش..."
                    return dict(it)
            self._running = False
            return None

    def _run_loop(self) -> None:
        while True:
            if self._cancel_event.is_set():
                with self._lock:
                    for it in self._items:
                        if it["status"] == "queued":
                            it["status"] = "cancelled"
                            it["stage"] = "لغو شد"
                    self._running = False
                return

            item = self._next_queued()
            if item is None:
                return

            item_id = item["id"]
            try:
                self._process_one(item)
                if self._cancel_event.is_set():
                    self._update_item(item_id, status="cancelled", stage="لغو شد")
                else:
                    self._update_item(item_id, status="done", progress=100, stage="تکمیل شد")
            except Exception as exc:
                st = "cancelled" if self._cancel_event.is_set() else "error"
                self._update_item(item_id, status=st, stage="لغو شد" if st == "cancelled" else "خطا", error=str(exc))

    def _process_one(self, item: dict[str, Any]) -> None:
        item_id = item["id"]
        sid = item.get("sessionId") or ""

        def _scaled_emit(base: int, span: int):
            def _cb(u: dict[str, Any]) -> None:
                p = int(base + (float(u.get("progress") or 0) / 100.0) * span)
                self._update_item(item_id, progress=min(99, max(1, p)), stage=str(u.get("stage") or ""))

            return _cb

        if item["kind"] == "url":
            created = self.store.create(
                title=item["label"][:60],
                input_type="media",
                source_lang=item["sourceLang"],
                target_lang=item["targetLang"],
            )
            sid = created["id"]
            self._update_item(item_id, sessionId=sid)
            url_res = self.translator.import_from_url(
                sid,
                url=item["url"],
                quality=item["quality"],
                grab_subtitles=True,
                emit=_scaled_emit(2, 25),
                cancel_ev=self._cancel_event,
            )
            if url_res.get("grabbedCues"):
                self.translator.run_translation(sid, emit=_scaled_emit(30, 35), cancel_ev=self._cancel_event)
            else:
                self.translator.extract_and_translate(
                    sid, also_translate=True, emit=_scaled_emit(28, 38), cancel_ev=self._cancel_event
                )
        else:
            if not sid:
                raise ValueError("شناسه جلسه برای آیتم صف مشخص نیست.")
            if item.get("isSubtitle"):
                self.translator.run_translation(sid, emit=_scaled_emit(5, 65), cancel_ev=self._cancel_event)
            else:
                self.translator.extract_and_translate(
                    sid, also_translate=True, emit=_scaled_emit(5, 60), cancel_ev=self._cancel_event
                )

        # Apply optional Hardsub / Auto-Dub preferences onto the session
        sess = self.store.get(sid)
        if sess is None:
            return
        if item.get("videoExportConfig"):
            sess["videoExportConfig"] = {**(sess.get("videoExportConfig") or {}), **item["videoExportConfig"]}
        if item.get("dubConfig"):
            sess["dubConfig"] = {**(sess.get("dubConfig") or {}), **item["dubConfig"]}
        self.store.save(sid, sess)

        if item.get("exportVideo") and (sess.get("media") or {}).get("kind") == "video":
            self.translator.export_video(sid, emit=_scaled_emit(68, 16), cancel_ev=self._cancel_event)

        if item.get("runDub") and (sess.get("media") or {}).get("storedFile"):
            self.translator.dub_session(sid, emit=_scaled_emit(84, 15), cancel_ev=self._cancel_event)
