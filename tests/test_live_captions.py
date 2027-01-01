"""Tests for Live System Audio Captions, Rust --stream CLIs, and Overlay API."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import urllib.request
from pathlib import Path

from server.app import create_server
from server.live_captions import (
    _PersistentTranslator,
    _norm_token,
    extract_ready_clause,
    list_audio_devices,
    strip_consumed_prefix,
)
from server.live_overlay import _blend_hex, _step_word_reveal, compute_reading_hold_sec
from server.tinyasr_bridge import MODEL_SPECS as ASR_MODEL_SPECS, binary_path as asr_bin, models_dir as asr_mdir
from server.tinytranslate_bridge import get_translate_status


def test_clause_auto_rollup_and_reading_hold() -> None:
    # 1. Sentence-ending punctuation splits cleanly
    s = extract_ready_clause("Today we build a fast caption engine. Now let us test it")
    assert s is not None
    assert s[0] == "Today we build a fast caption engine."
    assert s[1] == "Now let us test it"

    # 2. Abbreviation must NOT split prematurely
    assert extract_ready_clause("Dr. Smith spoke") is None

    # 3. Clause punctuation splits long continuous speech
    c = extract_ready_clause("When a YouTube video plays continuously on Chrome, our live engine rolls up clauses cleanly")
    assert c is not None
    assert c[0].endswith(",")
    assert "live engine" in c[1]

    # 4. Unpunctuated fast speech splits near a natural conjunction
    u = extract_ready_clause(
        "we are building an offline real time caption engine and it runs completely locally on your laptop"
    )
    assert u is not None
    assert u[1].startswith("and ")

    # 5. Consumed prefix stripping ignores punctuation/case drift on ASR re-decode
    rolled = [_norm_token(w) for w in s[0].split() if _norm_token(w)]
    rem = strip_consumed_prefix("today we build a fast caption engine, now let us test it cleanly.", rolled)
    assert rem == "now let us test it cleanly."

    # 6. Reading hold scales with sentence length and base slider
    short_h = compute_reading_hold_sec("سلام دوستان!", base_hold_sec=4.5)
    long_h = compute_reading_hold_sec("امروز می‌خواهیم درباره ساخت سیستم زیرنویس زنده کاملاً آفلاین برای ویدیوهای یوتیوب صحبت کنیم.", base_hold_sec=4.5)
    assert 2.5 <= short_h < long_h <= 7.5
    assert compute_reading_hold_sec("جمله نمونه", base_hold_sec=7.0) > short_h

    # 7. Word-by-word reveal locks common prefix and advances smoothly
    assert _step_word_reveal(["سلام"], ["سلام", "به", "شما"]) == ["سلام", "به"]
    assert _step_word_reveal(["سلام", "به"], ["سلام", "به", "شما"]) == ["سلام", "به", "شما"]
    assert _blend_hex("#ffffff", "#000000", 0.5) == "#808080"


def test_list_audio_devices_has_wasapi_loopback_on_windows() -> None:
    res = list_audio_devices()
    assert isinstance(res, dict)
    assert "devices" in res
    if res["supported"]:
        assert any(d["kind"] == "loopback" for d in res["devices"])


def test_tinytranslate_stream_mode_persistent_worker() -> None:
    root = Path(__file__).resolve().parent.parent
    st = get_translate_status(root)
    if not (st.get("pair_ready") or {}).get("en->fa"):
        return
    worker = _PersistentTranslator(root, src_lang="en", tgt_lang="fa", threads=2)
    worker.start()
    try:
        out1 = worker.translate("Hello world", beam=1)
        out2 = worker.translate("Welcome to Offline Subtitle Studio", beam=2)
        out3 = worker.translate(
            "Welcome to Tak Pulse Studio today",
            beam=2,
            glossary=[{"source": "Tak Pulse Studio", "target": "تک پالس استودیو", "mode": "replace"}],
        )
        assert out1.strip() != ""
        assert out2.strip() != ""
        assert "تک پالس استودیو" in out3
        assert any("\u0600" <= c <= "\u06FF" for c in out1 + out2)
    finally:
        worker.stop()


def test_live_overlay_subprocess_smoke() -> None:
    root = Path(__file__).resolve().parent.parent
    proc = subprocess.Popen(
        [sys.executable, "-m", "server.live_overlay"],
        cwd=str(root),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    assert proc.stdin is not None and proc.stdout is not None
    try:
        ready_line = proc.stdout.readline().strip()
        assert ready_line, f"Overlay produced no ready event; stderr={proc.stderr.read() if proc.stderr else ''}"
        ready = json.loads(ready_line)
        assert ready.get("event") == "ready"
        proc.stdin.write(
            json.dumps(
                {
                    "cmd": "config",
                    "config": {
                        "fontSize": 22,
                        "opacity": 0.85,
                        "displayMode": "translated",
                        "revealMode": "word",
                        "holdSec": 3.5,
                    },
                }
            )
            + "\n"
        )
        proc.stdin.write(
            json.dumps(
                {
                    "cmd": "stage",
                    "prev": {"source": "First sentence done.", "translated": "جمله اول تمام شد.", "holdSec": 3.2, "seq": 1},
                    "active": {"source": "Second sentence live", "translated": "جمله دوم زنده است", "partial": True, "seq": 2},
                }
            )
            + "\n"
        )
        proc.stdin.write(json.dumps({"cmd": "config", "config": {"displayMode": "bilingual", "revealMode": "line"}}) + "\n")
        proc.stdin.write(json.dumps({"cmd": "config", "config": {"displayMode": "source"}}) + "\n")
        proc.stdin.write(json.dumps({"cmd": "quit"}) + "\n")
        proc.stdin.flush()
        rc = proc.wait(timeout=10)
        assert rc == 0
    finally:
        if proc.poll() is None:
            proc.kill()


def test_tinyasr_stream_mode_ready_and_clean_eof() -> None:
    root = Path(__file__).resolve().parent.parent
    bp = asr_bin(root)
    mdir = asr_mdir(root)
    mfile = mdir / ASR_MODEL_SPECS["en-fa"]["filename"]
    vadfile = mdir / ASR_MODEL_SPECS["vad"]["filename"]
    if not (bp.is_file() and mfile.is_file() and vadfile.is_file()):
        return

    proc = subprocess.Popen(
        [str(bp), "--stream", "--model", str(mfile), "--vad", str(vadfile), "--lang", "en", "--threads", "2", "--beam", "1"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    assert proc.stdin is not None and proc.stdout is not None
    try:
        ready = json.loads(proc.stdout.readline().decode("utf-8"))
        assert ready["type"] == "ready"
        assert ready["lang"] == "en"
        # Feed 0.4s of silence (6400 samples = 12800 bytes) then close stdin cleanly
        proc.stdin.write(b"\x00" * 12800)
        proc.stdin.flush()
        proc.stdin.close()
        rc = proc.wait(timeout=15)
        assert rc == 0
    finally:
        if proc.poll() is None:
            proc.kill()


def test_live_http_endpoints_and_overlay_config_persistence(tmp_path: Path) -> None:
    root = Path(__file__).resolve().parent.parent
    srv = create_server(host="127.0.0.1", port=0, root_dir=root, data_root=tmp_path / "data")
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/live/status") as resp:
            snap = json.loads(resp.read().decode("utf-8"))
            assert resp.status == 200
            assert snap["running"] is False
            assert snap["overlayConfig"]["fontSize"] == 24

        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/live/overlay/config",
            data=json.dumps(
                {
                    "fontSize": 30,
                    "textColor": "#ffd43b",
                    "clickThrough": True,
                    "displayMode": "translated",
                    "revealMode": "line",
                    "holdSec": 6.0,
                }
            ).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="PUT",
        )
        with urllib.request.urlopen(req) as resp:
            updated = json.loads(resp.read().decode("utf-8"))
            assert updated["overlayConfig"]["fontSize"] == 30
            assert updated["overlayConfig"]["textColor"] == "#ffd43b"
            assert updated["overlayConfig"]["clickThrough"] is True
            assert updated["overlayConfig"]["displayMode"] == "translated"
            assert updated["overlayConfig"]["bilingual"] is False
            assert updated["overlayConfig"]["revealMode"] == "line"
            assert updated["overlayConfig"]["holdSec"] == 6.0

        # Verify persisted in settings.json
        saved_json = json.loads((tmp_path / "data" / "settings.json").read_text(encoding="utf-8"))
        assert saved_json["liveOverlay"]["fontSize"] == 30
        assert saved_json["liveOverlay"]["clickThrough"] is True
        assert saved_json["liveOverlay"]["displayMode"] == "translated"
        assert saved_json["liveOverlay"]["bilingual"] is False
        assert saved_json["liveOverlay"]["revealMode"] == "line"
        assert saved_json["liveOverlay"]["holdSec"] == 6.0

        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/live/export.srt") as resp:
            assert resp.status == 200
    finally:
        srv.shutdown()
        srv.server_close()
