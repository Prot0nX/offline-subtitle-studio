"""Thread-safe background job runner with SSE progress streaming and cooperative cancel."""

from __future__ import annotations

import queue
import threading
import time
import uuid
from typing import Any, Callable


class JobManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: dict[str, dict[str, Any]] = {}
        self._cancels: dict[str, threading.Event] = {}
        self._listeners: dict[str, list[queue.Queue[dict[str, Any] | None]]] = {}

    def submit(
        self,
        kind: str,
        fn: Callable[[Callable[[dict[str, Any]], None], threading.Event], Any],
    ) -> str:
        jid = f"{kind}_{uuid.uuid4().hex[:8]}"
        cancel_ev = threading.Event()
        state = {
            "id": jid,
            "kind": kind,
            "status": "running",
            "progress": 0,
            "stage": "در حال آماده‌سازی...",
            "eta_s": None,
            "result": None,
            "error": None,
            "created_at": time.time(),
        }
        with self._lock:
            self._jobs[jid] = state
            self._cancels[jid] = cancel_ev
            self._listeners[jid] = []

        def emit(update: dict[str, Any]) -> None:
            with self._lock:
                cur = self._jobs[jid]
                cur.update(update)
                snap = dict(cur)
                subs = list(self._listeners.get(jid) or [])
            for q in subs:
                try:
                    q.put_nowait(snap)
                except queue.Full:
                    pass

        def worker() -> None:
            try:
                res = fn(emit, cancel_ev)
                if cancel_ev.is_set():
                    emit({"status": "cancelled", "stage": "لغو شد"})
                else:
                    emit({"status": "done", "progress": 100, "stage": "انجام شد", "result": res})
            except Exception as exc:
                st = "cancelled" if cancel_ev.is_set() else "error"
                emit({"status": st, "error": str(exc), "stage": "لغو شد" if st == "cancelled" else "خطا"})
            finally:
                with self._lock:
                    subs = list(self._listeners.get(jid) or [])
                for q in subs:
                    try:
                        q.put_nowait(None)
                    except queue.Full:
                        pass

        threading.Thread(target=worker, daemon=True).start()
        return jid

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            j = self._jobs.get(job_id)
            return dict(j) if j else None

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            ev = self._cancels.get(job_id)
            if ev is None:
                return False
            ev.set()
            return True

    def subscribe(self, job_id: str) -> tuple[dict[str, Any] | None, queue.Queue[dict[str, Any] | None] | None]:
        with self._lock:
            j = self._jobs.get(job_id)
            if j is None:
                return None, None
            snap = dict(j)
            if snap["status"] in ("done", "error", "cancelled"):
                return snap, None
            q: queue.Queue[dict[str, Any] | None] = queue.Queue(maxsize=64)
            self._listeners.setdefault(job_id, []).append(q)
            return snap, q

    def unsubscribe(self, job_id: str, q: queue.Queue[dict[str, Any] | None]) -> None:
        with self._lock:
            lst = self._listeners.get(job_id)
            if lst and q in lst:
                lst.remove(q)
