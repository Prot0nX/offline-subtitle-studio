"""Unit & integration tests for Offline Subtitle Studio 2.0 backend capabilities."""

from __future__ import annotations

import json
import threading
import urllib.request
from pathlib import Path

import numpy as np
import soundfile as sf

from server.app import create_server
from server.batch_queue import BatchQueueManager
from server.dubbing import synthesize_single_cue_dub
from server.ffmpeg_util import extract_waveform_peaks, find_ffmpeg_exe
from server.subtitles import _hex_to_ass_color, format_ass_for_hardsub


def test_hex_to_ass_color_and_style_studio_ass() -> None:
    # #FFD43B opaque -> &H003BD4FF (ASS is AABBGGRR)
    assert _hex_to_ass_color("#ffd43b", 1.0) == "&H003BD4FF"
    # 50% opacity black -> &H80000000 (128 = 0x80)
    assert _hex_to_ass_color("#000000", 0.5) == "&H80000000"

    cues = [{"start": 1.0, "end": 3.5, "sourceText": "Hello world", "translatedText": "سلام دنیا"}]
    ass = format_ass_for_hardsub(
        cues,
        track="bilingual",
        target_lang="fa",
        style_cfg={
            "style": "outline",
            "fontSizePx": 62,
            "fontWeight": "regular",
            "position": "top",
            "textColor": "#ffd43b",
            "outlineColor": "#112233",
            "outlineWidth": 4,
            "shadowDepth": 2,
            "marginV": 12,
        },
        play_res=(1920, 1080),
    )
    assert "&H003BD4FF" in ass  # yellow text color
    assert "&H00332211" in ass  # custom outline color
    assert ",62," in ass  # custom px size at 1080p
    assert ",0,0,0,0,100,100,0,0,1,4,2,8," in ass  # regular weight, outline style=1, align=8 (top)
    assert "سلام دنیا" in ass
    assert "Hello world" in ass


def test_waveform_extraction_on_wav(tmp_path: Path) -> None:
    if not find_ffmpeg_exe():
        return
    wav_path = tmp_path / "sample.wav"
    sr = 16000
    t = np.linspace(0, 2.0, sr * 2, endpoint=False, dtype=np.float32)
    # Silence in first half, 440Hz sine in second half
    audio = np.where(t > 1.0, 0.5 * np.sin(2 * np.pi * 440.0 * t), 0.0).astype(np.float32)
    sf.write(str(wav_path), audio, sr)

    wf = extract_waveform_peaks(wav_path, num_buckets=200)
    assert wf["buckets"] == 200
    assert wf["duration"] >= 1.8
    assert len(wf["peaks"]) == 200
    assert max(wf["peaks"][:80]) < 0.05
    assert max(wf["peaks"][120:]) > 0.8


def test_single_cue_dub_preview_and_overflow(tmp_path: Path) -> None:
    def fake_synth(text: str, engine: str, settings: dict) -> tuple[np.ndarray, int, dict]:
        # Return 3.0 seconds of sine audio at 24kHz
        sr = 24000
        t = np.linspace(0, 3.0, sr * 3, endpoint=False, dtype=np.float32)
        return (0.3 * np.sin(2 * np.pi * 300.0 * t)).astype(np.float32), sr, {}

    out_wav = tmp_path / "cue_0001.wav"
    res = synthesize_single_cue_dub(
        text="متن آزمایشی نسبتاً طولانی برای تست سرعت",
        slot_duration_s=1.0,  # 3s audio into 1s slot -> exceeds max_speed=1.35 -> overflow=True
        output_path=out_wav,
        synthesizer=fake_synth,
        max_speed=1.35,
    )
    assert out_wav.is_file()
    assert res["overflow"] is True
    assert res["speed"] == 1.35
    assert res["duration"] > 1.0


def test_http_dist_serving_waveform_and_batch_routes(tmp_path: Path) -> None:
    root = Path(__file__).resolve().parent.parent
    srv = create_server(host="127.0.0.1", port=0, root_dir=root, data_root=tmp_path / "data")
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    try:
        # 1. Root serves built React app (web/dist/index.html)
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/") as resp:
            html = resp.read().decode("utf-8")
            assert resp.status == 200
            assert '<div id="root"></div>' in html

        # 2. Bundled font still served from /assets/fonts/ without colliding with Vite /assets/
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/assets/fonts/Vazirmatn-FD-Regular.ttf") as resp:
            assert resp.status == 200
            assert len(resp.read()) > 10000

        # 3. Batch queue snapshot route works
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/batch") as resp:
            bdata = json.loads(resp.read().decode("utf-8"))
            assert bdata["running"] is False
            assert bdata["items"] == []

        # 4. Creating a session and exporting files writes styled.ass
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/translations",
            data=json.dumps({"title": "تست ۲", "inputType": "subtitle", "sourceLang": "en", "targetLang": "fa"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req) as resp:
            sess = json.loads(resp.read().decode("utf-8"))

        imp_req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/translations/{sess['id']}/import-subtitle",
            data=json.dumps({
                "filename": "test.srt",
                "content": "1\n00:00:01,000 --> 00:00:03,000\nHello studio\n",
            }).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(imp_req) as resp:
            imp = json.loads(resp.read().decode("utf-8"))
            assert imp["session"]["outputs"].get("translatedAss")
    finally:
        srv.shutdown()
        srv.server_close()
