"""Persistent JSON store for offline TinyTranslate & Subtitle sessions."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import json
import os
import re
import shutil
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from server.languages import best_asr_model_for_lang, default_target_for, normalize_lang_code

# ===== CONFIGURATION =====
_SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{4,64}$")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def new_translation_dict(
    title: str = "",
    input_type: str = "media",
    source_lang: str = "en",
    target_lang: str = "fa",
) -> dict[str, Any]:
    """Create a fresh persistent translation & subtitle session."""
    now = _utc_now_iso()
    tid = f"tr_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    itype = input_type if input_type in ("media", "subtitle", "text") else "media"
    src = normalize_lang_code(source_lang, default="en")
    tgt = normalize_lang_code(target_lang, default=default_target_for(src))
    if src == tgt:
        tgt = default_target_for(src)

    return {
        "id": tid,
        "title": title.strip() or "ترجمه و زیرنویس جدید",
        "inputType": itype,
        "sourceLang": src,
        "targetLang": tgt,
        "asrModel": best_asr_model_for_lang(src) or "",
        "beam": 4,
        "tone": "neutral",
        "preserveHtml": True,
        "useGlossary": True,
        "media": {
            "filename": "",
            "storedFile": "",
            "kind": "",
            "sizeBytes": 0,
            "duration": 0.0,
            "width": 0,
            "height": 0,
            "cleaned": False,
            "detectedLang": "",
            "detectedConfidence": 0.0,
            "detectedPercent": 0,
            "detectedTop": [],
        },
        "subtitleMeta": {
            "filename": "",
            "format": "",
        },
        "sourceText": "",
        "translatedText": "",
        "cues": [],
        "videoExportConfig": {
            "mode": "hardsub",
            "track": "translated",
            "fontSize": "medium",
            "style": "box",
            "position": "bottom",
        },
        "dubConfig": {
            "engine": "pokka",
            "voice": "fa",
            "profileId": "builtin-dub",
            "originalGain": 0.15,
            "maxSpeed": 1.35,
        },
        "outputs": {},
        "createdAt": now,
        "updatedAt": now,
    }


# ===== STORE =====
class TranslationStore:
    def __init__(self, root_dir: Path) -> None:
        self.root_dir = Path(root_dir).resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def session_dir(self, session_id: str) -> Path:
        sid = str(session_id).strip()
        if not _SAFE_ID_RE.match(sid):
            raise ValueError(f"Invalid translation session id: {session_id!r}")
        sdir = (self.root_dir / sid).resolve()
        if sdir.parent != self.root_dir:
            raise ValueError(f"Path traversal rejected: {session_id!r}")
        return sdir

    def _meta_path(self, session_id: str) -> Path:
        return self.session_dir(session_id) / "translation.json"

    def create(
        self,
        title: str = "",
        input_type: str = "media",
        source_lang: str = "en",
        target_lang: str = "fa",
    ) -> dict[str, Any]:
        sess = new_translation_dict(
            title=title,
            input_type=input_type,
            source_lang=source_lang,
            target_lang=target_lang,
        )
        return self.save(sess["id"], sess)

    def save(self, session_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        sdir = self.session_dir(session_id)
        sdir.mkdir(parents=True, exist_ok=True)
        (sdir / "outputs").mkdir(exist_ok=True)

        data = dict(payload)
        data["id"] = session_id
        data.setdefault("createdAt", _utc_now_iso())
        data["updatedAt"] = _utc_now_iso()

        target = sdir / "translation.json"
        tmp = sdir / f".translation.{uuid.uuid4().hex[:8]}.tmp"
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, target)
        return data

    def get(self, session_id: str) -> dict[str, Any] | None:
        try:
            meta = self._meta_path(session_id)
        except ValueError:
            return None
        if not meta.is_file():
            return None
        return json.loads(meta.read_text(encoding="utf-8"))

    def list_sessions(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        if not self.root_dir.is_dir():
            return items
        for child in self.root_dir.iterdir():
            meta = child / "translation.json"
            if not child.is_dir() or not meta.is_file():
                continue
            try:
                data = json.loads(meta.read_text(encoding="utf-8"))
                media = data.get("media") or {}
                cues = data.get("cues") or []
                translated_count = sum(1 for c in cues if str(c.get("translatedText") or "").strip())
                items.append(
                    {
                        "id": data.get("id", child.name),
                        "title": data.get("title", child.name),
                        "pinned": bool(data.get("pinned", False)),
                        "inputType": data.get("inputType", "media"),
                        "sourceLang": data.get("sourceLang", "en"),
                        "targetLang": data.get("targetLang", "fa"),
                        "cuesCount": len(cues),
                        "translatedCount": translated_count,
                        "duration": float(media.get("duration") or 0.0),
                        "mediaSizeMb": round(float(media.get("sizeBytes") or 0) / (1024 * 1024), 2),
                        "hasRawMedia": bool(media.get("storedFile")),
                        "hasOutputs": bool(data.get("outputs")),
                        "createdAt": data.get("createdAt", ""),
                        "updatedAt": data.get("updatedAt", ""),
                    }
                )
            except Exception:
                continue
        items.sort(key=lambda x: x.get("updatedAt", ""), reverse=True)
        return items

    def cleanup_raw_media(self, session_id: str) -> dict[str, Any]:
        """Remove stored raw video/audio file to reclaim disk space while keeping cues and exports."""
        sess = self.get(session_id)
        if sess is None:
            raise FileNotFoundError("جلسه ترجمه پیدا نشد")
        sdir = self.session_dir(session_id)
        media = sess.setdefault("media", {})
        stored = str(media.get("storedFile") or "").strip()
        freed_bytes = 0
        if stored:
            target = (sdir / stored).resolve()
            try:
                target.relative_to(sdir)
                if target.is_file():
                    freed_bytes = target.stat().st_size
                    target.unlink()
            except ValueError:
                pass
        media["storedFile"] = ""
        media["sizeBytes"] = 0
        media["cleaned"] = True
        saved = self.save(session_id, sess)
        return {"session": saved, "freed_mb": round(freed_bytes / (1024 * 1024), 2)}

    def reset_session(self, session_id: str) -> dict[str, Any]:
        """Completely clear raw media, exports, cues, and texts while keeping session preferences."""
        sess = self.get(session_id)
        if sess is None:
            raise FileNotFoundError("جلسه ترجمه پیدا نشد")
        sdir = self.session_dir(session_id)
        freed_bytes = 0

        for child in list(sdir.iterdir()):
            if child.name == "translation.json" or child.name.startswith(".translation."):
                continue
            if child.is_file():
                freed_bytes += child.stat().st_size
                child.unlink(missing_ok=True)
            elif child.is_dir():
                for sub in child.rglob("*"):
                    if sub.is_file():
                        freed_bytes += sub.stat().st_size
                shutil.rmtree(child, ignore_errors=True)
        (sdir / "outputs").mkdir(exist_ok=True)

        sess["title"] = "ترجمه و زیرنویس جدید"
        sess["media"] = {
            "filename": "",
            "storedFile": "",
            "kind": "",
            "sizeBytes": 0,
            "duration": 0.0,
            "width": 0,
            "height": 0,
            "cleaned": False,
        }
        sess["subtitleMeta"] = {"filename": "", "format": ""}
        sess["sourceText"] = ""
        sess["translatedText"] = ""
        sess["cues"] = []
        sess["outputs"] = {}
        saved = self.save(session_id, sess)
        return {"session": saved, "freed_mb": round(freed_bytes / (1024 * 1024), 2)}

    def delete(self, session_id: str) -> bool:
        sdir = self.session_dir(session_id)
        if not sdir.exists():
            return False
        shutil.rmtree(sdir)
        return True
