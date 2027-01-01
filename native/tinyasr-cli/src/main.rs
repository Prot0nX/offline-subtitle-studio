use std::env;
use std::fs;
use std::io::{self, Read, Write};
use std::path::PathBuf;
use std::process;

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn read_wav_pcm16_mono_16k(path: &PathBuf) -> Result<Vec<f32>, String> {
    let bytes = fs::read(path).map_err(|e| format!("failed to read wav: {e}"))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("invalid WAV header".into());
    }
    let mut pos = 12usize;
    let mut audio_format = 0u16;
    let mut channels = 0u16;
    let mut sample_rate = 0u32;
    let mut bits_per_sample = 0u16;
    let mut pcm_bytes: Option<&[u8]> = None;

    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let sz = u32::from_le_bytes([bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]]) as usize;
        let data_start = pos + 8;
        let data_end = data_start.saturating_add(sz).min(bytes.len());
        if id == b"fmt " && sz >= 16 && data_end >= data_start + 16 {
            audio_format = u16::from_le_bytes([bytes[data_start], bytes[data_start + 1]]);
            channels = u16::from_le_bytes([bytes[data_start + 2], bytes[data_start + 3]]);
            sample_rate = u32::from_le_bytes([
                bytes[data_start + 4],
                bytes[data_start + 5],
                bytes[data_start + 6],
                bytes[data_start + 7],
            ]);
            bits_per_sample = u16::from_le_bytes([bytes[data_start + 14], bytes[data_start + 15]]);
        } else if id == b"data" {
            pcm_bytes = Some(&bytes[data_start..data_end]);
            break;
        }
        pos = data_start + sz + (sz & 1);
    }

    if audio_format != 1 || channels != 1 || sample_rate != 16_000 || bits_per_sample != 16 {
        return Err(format!(
            "expected 16kHz mono PCM16 WAV (got fmt={audio_format}, ch={channels}, sr={sample_rate}, bits={bits_per_sample})"
        ));
    }
    let raw = pcm_bytes.ok_or_else(|| "missing data chunk in WAV".to_string())?;
    let mut samples = Vec::with_capacity(raw.len() / 2);
    for chunk in raw.chunks_exact(2) {
        let s = i16::from_le_bytes([chunk[0], chunk[1]]);
        samples.push(s as f32 / 32768.0);
    }
    Ok(samples)
}

fn words_to_text(words: &[tinyasr::Word]) -> String {
    let mut out = String::new();
    for w in words {
        if !out.is_empty() && !w.join {
            out.push(' ');
        }
        out.push_str(&w.text);
    }
    out
}

fn emit_stream_events(events: Vec<tinyasr::Event>, out: &mut impl Write) {
    for ev in events {
        match ev {
            tinyasr::Event::Partial { open, tail } => {
                let open_txt = words_to_text(&open);
                let tail_txt = words_to_text(&tail);
                let full_txt = if !open_txt.is_empty() && !tail_txt.is_empty() {
                    format!("{open_txt} {tail_txt}")
                } else if !open_txt.is_empty() {
                    open_txt.clone()
                } else {
                    tail_txt.clone()
                };
                let _ = writeln!(
                    out,
                    "{{\"type\":\"partial\",\"open\":\"{}\",\"tail\":\"{}\",\"text\":\"{}\"}}",
                    json_escape(&open_txt),
                    json_escape(&tail_txt),
                    json_escape(&full_txt)
                );
                let _ = out.flush();
            }
            tinyasr::Event::Commit(words) => {
                let txt = words_to_text(&words);
                if txt.trim().is_empty() {
                    continue;
                }
                let start = words.first().map(|w| w.start).unwrap_or(0.0);
                let end = words.last().map(|w| w.end).unwrap_or(start);
                let _ = writeln!(
                    out,
                    "{{\"type\":\"commit\",\"text\":\"{}\",\"start\":{start:.3},\"end\":{end:.3}}}",
                    json_escape(&txt)
                );
                let _ = out.flush();
            }
            tinyasr::Event::Replace(words) => {
                let txt = words_to_text(&words);
                if !txt.trim().is_empty() {
                    let _ = writeln!(out, "{{\"type\":\"replace\",\"text\":\"{}\"}}", json_escape(&txt));
                    let _ = out.flush();
                }
            }
            tinyasr::Event::Eou { .. } => {}
        }
    }
}

fn run_stream_mode(
    model_p: &PathBuf,
    vad_p: &PathBuf,
    lang: &str,
    context_path: Option<&PathBuf>,
    threads: usize,
    beam: usize,
    low_cpu: bool,
) {
    let mut models = match tinyasr::Models::load_file(model_p, vad_p) {
        Ok(m) => m,
        Err(e) => {
            eprintln!("tinyasr load failed: {e}");
            process::exit(1);
        }
    };
    if threads > 1 {
        models.set_threads(threads);
    }
    let opts = tinyasr::Options {
        beam,
        low_cpu,
        ..Default::default()
    };
    let mut session = match tinyasr::Session::new(&models, lang, opts) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("tinyasr live session init failed: {e}");
            process::exit(1);
        }
    };
    let ctx_text = context_path
        .and_then(|p| fs::read_to_string(p).ok())
        .unwrap_or_default();
    if !ctx_text.trim().is_empty() {
        session.set_context(&[(ctx_text.as_str(), 1.0)], tinyasr::DEFAULT_CONTEXT_SCORE);
    }

    let stdout = io::stdout();
    let mut out = stdout.lock();
    let _ = writeln!(
        out,
        "{{\"type\":\"ready\",\"lang\":\"{}\"}}",
        json_escape(session.lang())
    );
    let _ = out.flush();

    let stdin = io::stdin();
    let mut reader = stdin.lock();
    // 3200 samples = 200ms @ 16kHz PCM16 mono = 6400 bytes
    let mut raw_buf = [0u8; 6400];
    let mut carry: Option<u8> = None;
    let mut f32_buf: Vec<f32> = Vec::with_capacity(3202);

    loop {
        match reader.read(&mut raw_buf) {
            Ok(0) => break,
            Ok(n) => {
                f32_buf.clear();
                let mut offset = 0usize;
                if let Some(prev_b) = carry.take() {
                    let s = i16::from_le_bytes([prev_b, raw_buf[0]]);
                    f32_buf.push(s as f32 / 32768.0);
                    offset = 1;
                }
                let slice = &raw_buf[offset..n];
                for pair in slice.chunks_exact(2) {
                    let s = i16::from_le_bytes([pair[0], pair[1]]);
                    f32_buf.push(s as f32 / 32768.0);
                }
                if slice.len() % 2 == 1 {
                    carry = Some(slice[slice.len() - 1]);
                }
                if !f32_buf.is_empty() {
                    let evs = session.push(&f32_buf);
                    if !evs.is_empty() {
                        emit_stream_events(evs, &mut out);
                    }
                }
            }
            Err(e) => {
                eprintln!("stdin read error: {e}");
                break;
            }
        }
    }

    let final_evs = session.finish();
    if !final_evs.is_empty() {
        emit_stream_events(final_evs, &mut out);
    }
}

fn print_usage() {
    println!(
        "Usage:\n  \
         Transcribe:  tinyasr-cli --model <file.tzf> --vad <silero_vad.onnx> --lang <code> --wav <16k_mono.wav> [--context <txt>] [--threads <n>] [--beam <n>]\n  \
         Live Stream: tinyasr-cli --stream --model <file.tzf> --vad <silero_vad.onnx> --lang <code> [--context <txt>] [--threads <n>] [--beam <n>] [--low-cpu]\n  \
         Detect Lang: tinyasr-cli --detect-lang --lid <tinylid.bin> [--vad <silero_vad.onnx>] --wav <16k_mono.wav> [--top <k>] [--threads <n>]"
    );
}

fn run_detect_lang(
    lid_path: &PathBuf,
    vad_path: Option<&PathBuf>,
    wav_path: &PathBuf,
    top_k: usize,
    threads: usize,
) {
    let samples = match read_wav_pcm16_mono_16k(wav_path) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("{e}");
            process::exit(1);
        }
    };
    let duration_s = samples.len() as f64 / tinyasr::SAMPLE_RATE as f64;

    let mut lid = match tinyasr::lid::Model::from_file(lid_path) {
        Ok(m) => m,
        Err(e) => {
            eprintln!("tinylid load failed: {e}");
            process::exit(1);
        }
    };
    if threads > 1 {
        lid.set_threads(threads);
    }
    if let Some(vp) = vad_path {
        if let Ok(vbytes) = fs::read(vp) {
            if let Err(e) = lid.set_vad(&vbytes) {
                eprintln!("tinylid vad load warning: {e}");
            }
        }
    }

    let speech_buf = lid.speech(&samples);
    let (audio_slice, speech_s): (&[f32], f64) = match speech_buf.as_deref() {
        Some(sp) if sp.len() >= 4_000 => (sp, sp.len() as f64 / tinyasr::SAMPLE_RATE as f64),
        _ => (&samples, duration_s),
    };

    if audio_slice.is_empty() {
        println!(
            "{{\"language\":\"\",\"confidence\":0.0,\"speech_s\":0.0,\"duration_s\":{duration_s:.3},\"top\":[]}}"
        );
        return;
    }

    let probs = lid.predict_parallel(audio_slice, tinyasr::lid::Mode::Fast);
    let raw_top = lid.top(&probs, top_k.saturating_add(2).max(5));

    let mut filtered: Vec<(&str, f32)> = Vec::new();
    for (code, p) in raw_top {
        if code == "other" || code == "nospeech" {
            continue;
        }
        filtered.push((code, p));
        if filtered.len() >= top_k {
            break;
        }
    }

    let (best_lang, best_conf) = filtered.first().copied().unwrap_or(("", 0.0));
    let mut json = String::with_capacity(256);
    json.push_str("{\"language\":\"");
    json.push_str(&json_escape(best_lang));
    json.push_str(&format!(
        "\",\"confidence\":{best_conf:.4},\"speech_s\":{speech_s:.3},\"duration_s\":{duration_s:.3},\"top\":["
    ));
    for (idx, (code, conf)) in filtered.iter().enumerate() {
        if idx > 0 {
            json.push(',');
        }
        json.push_str(&format!(
            "{{\"code\":\"{}\",\"confidence\":{:.4}}}",
            json_escape(code),
            conf
        ));
    }
    json.push_str("]}");
    println!("{json}");
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() <= 1 || args.iter().any(|a| a == "--help" || a == "-h") {
        print_usage();
        return;
    }

    let mut detect_mode = false;
    let mut stream_mode = false;
    let mut low_cpu = false;
    let mut lid_path: Option<PathBuf> = None;
    let mut model_path: Option<PathBuf> = None;
    let mut vad_path: Option<PathBuf> = None;
    let mut wav_path: Option<PathBuf> = None;
    let mut context_path: Option<PathBuf> = None;
    let mut lang = String::from("fa");
    let mut threads: usize = 4;
    let mut beam: usize = tinyasr::DEFAULT_BEAM;
    let mut top_k: usize = 5;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--detect-lang" => {
                detect_mode = true;
                i += 1;
            }
            "--stream" => {
                stream_mode = true;
                i += 1;
            }
            "--low-cpu" => {
                low_cpu = true;
                i += 1;
            }
            "--lid" if i + 1 < args.len() => {
                lid_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--top" if i + 1 < args.len() => {
                top_k = args[i + 1].parse().unwrap_or(5).clamp(1, 10);
                i += 2;
            }
            "--model" if i + 1 < args.len() => {
                model_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--vad" if i + 1 < args.len() => {
                vad_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--wav" if i + 1 < args.len() => {
                wav_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--context" if i + 1 < args.len() => {
                context_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--lang" if i + 1 < args.len() => {
                lang = args[i + 1].clone();
                i += 2;
            }
            "--threads" if i + 1 < args.len() => {
                threads = args[i + 1].parse().unwrap_or(4).clamp(1, 16);
                i += 2;
            }
            "--beam" if i + 1 < args.len() => {
                beam = args[i + 1].parse().unwrap_or(tinyasr::DEFAULT_BEAM);
                i += 2;
            }
            other => {
                eprintln!("Unknown or incomplete argument: {other}");
                process::exit(2);
            }
        }
    }

    if detect_mode {
        let (Some(lp), Some(wp)) = (lid_path, wav_path) else {
            eprintln!("Missing required --lid or --wav for --detect-lang");
            process::exit(2);
        };
        run_detect_lang(&lp, vad_path.as_ref(), &wp, top_k, threads);
        return;
    }

    if stream_mode {
        let (Some(model_p), Some(vad_p)) = (model_path, vad_path) else {
            eprintln!("Missing required --model or --vad for --stream");
            process::exit(2);
        };
        run_stream_mode(&model_p, &vad_p, &lang, context_path.as_ref(), threads, beam, low_cpu);
        return;
    }

    let (Some(model_p), Some(vad_p), Some(wav_p)) = (model_path, vad_path, wav_path) else {
        eprintln!("Missing required --model, --vad, or --wav");
        process::exit(2);
    };

    let samples = match read_wav_pcm16_mono_16k(&wav_p) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("{e}");
            process::exit(1);
        }
    };
    let duration_s = samples.len() as f64 / tinyasr::SAMPLE_RATE as f64;

    let mut models = match tinyasr::Models::load_file(&model_p, &vad_p) {
        Ok(m) => m,
        Err(e) => {
            eprintln!("tinyasr load failed: {e}");
            process::exit(1);
        }
    };
    if threads > 1 {
        models.set_threads(threads);
    }

    let mut tr = match tinyasr::Transcription::new(&models, &lang, beam) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("tinyasr transcription init failed: {e}");
            process::exit(1);
        }
    };

    let ctx_text = context_path
        .as_ref()
        .and_then(|p| fs::read_to_string(p).ok())
        .unwrap_or_default();
    if !ctx_text.trim().is_empty() {
        tr.set_context(&[(ctx_text.as_str(), 1.0)], tinyasr::DEFAULT_CONTEXT_SCORE);
    }

    let mut all_words: Vec<tinyasr::Word> = Vec::new();
    for chunk in samples.chunks(16_000) {
        tr.push(chunk);
        for piece in tr.by_ref() {
            all_words.extend(piece);
        }
    }
    tr.finish();
    for piece in tr {
        all_words.extend(piece);
    }

    let mut full_text = String::new();
    for w in &all_words {
        if !full_text.is_empty() && !w.join {
            full_text.push(' ');
        }
        full_text.push_str(&w.text);
    }

    let mut json = String::with_capacity(all_words.len() * 48 + 128);
    json.push_str("{\"lang\":\"");
    json.push_str(&json_escape(&lang));
    json.push_str(&format!("\",\"duration_s\":{duration_s:.3},\"text\":\""));
    json.push_str(&json_escape(&full_text));
    json.push_str("\",\"words\":[");
    for (idx, w) in all_words.iter().enumerate() {
        if idx > 0 {
            json.push(',');
        }
        json.push_str(&format!(
            "{{\"text\":\"{}\",\"start\":{:.3},\"end\":{:.3}}}",
            json_escape(&w.text),
            w.start,
            w.end
        ));
    }
    json.push_str("]}");
    println!("{json}");
}
