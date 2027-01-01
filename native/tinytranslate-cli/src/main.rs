use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process;

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 16);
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

/// Minimal RFC 8259 JSON string literal parser (expects `"..."`).
fn parse_json_string(line: &str) -> Result<String, String> {
    let s = line.trim();
    if s.len() < 2 || !s.starts_with('"') || !s.ends_with('"') {
        return Err("expected JSON string literal".into());
    }
    let inner = &s[1..s.len() - 1];
    let mut out = String::with_capacity(inner.len());
    let mut chars = inner.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        let esc = chars.next().ok_or_else(|| "truncated escape sequence".to_string())?;
        match esc {
            '"' => out.push('"'),
            '\\' => out.push('\\'),
            '/' => out.push('/'),
            'b' => out.push('\u{0008}'),
            'f' => out.push('\u{000C}'),
            'n' => out.push('\n'),
            'r' => out.push('\r'),
            't' => out.push('\t'),
            'u' => {
                let code = read_hex4(&mut chars)?;
                if (0xD800..=0xDBFF).contains(&code) {
                    if chars.next() != Some('\\') || chars.next() != Some('u') {
                        return Err("unpaired high surrogate in JSON string".into());
                    }
                    let low = read_hex4(&mut chars)?;
                    if !(0xDC00..=0xDFFF).contains(&low) {
                        return Err("invalid low surrogate in JSON string".into());
                    }
                    let combined = 0x10000 + (((code as u32 - 0xD800) << 10) | (low as u32 - 0xDC00));
                    let ch = char::from_u32(combined).ok_or_else(|| "invalid unicode scalar".to_string())?;
                    out.push(ch);
                } else {
                    let ch = char::from_u32(code as u32).ok_or_else(|| "invalid unicode scalar".to_string())?;
                    out.push(ch);
                }
            }
            other => return Err(format!("invalid escape \\{other}")),
        }
    }
    Ok(out)
}

fn read_hex4<I: Iterator<Item = char>>(chars: &mut I) -> Result<u16, String> {
    let mut val = 0u16;
    for _ in 0..4 {
        let ch = chars.next().ok_or_else(|| "short \\uXXXX escape".to_string())?;
        let d = ch.to_digit(16).ok_or_else(|| format!("invalid hex char '{ch}'"))? as u16;
        val = (val << 4) | d;
    }
    Ok(val)
}

fn print_usage() {
    println!(
        "Usage: tinytranslate-cli --models-dir <dir> --src <en|fa> --tgt <fa|en> \
         [--text <str> | --text-file <path> | --batch-file <jsonl_strings_path> | --stream] \
         [--beam <1|2|4>] [--tone <neutral|informal|formal>] [--html] [--threads <n>]"
    );
}

fn parse_tone_mask(tone: &str) -> u16 {
    match tone.trim().to_ascii_lowercase().as_str() {
        "informal" | "casual" => 1 << 1,
        "formal" => 1 << 2,
        _ => 0,
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() <= 1 || args.iter().any(|a| a == "--help" || a == "-h") {
        print_usage();
        return;
    }

    let mut models_dir: Option<PathBuf> = None;
    let mut src_lang = String::from("en");
    let mut tgt_lang = String::from("fa");
    let mut text_arg: Option<String> = None;
    let mut text_file: Option<PathBuf> = None;
    let mut batch_file: Option<PathBuf> = None;
    let mut stream_mode = false;
    let mut beam: usize = tinytranslate::DEFAULT_BEAM;
    let mut tone = String::from("neutral");
    let mut is_html = false;
    let mut threads: usize = 4;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--models-dir" if i + 1 < args.len() => {
                models_dir = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--src" if i + 1 < args.len() => {
                src_lang = args[i + 1].trim().to_ascii_lowercase();
                i += 2;
            }
            "--tgt" if i + 1 < args.len() => {
                tgt_lang = args[i + 1].trim().to_ascii_lowercase();
                i += 2;
            }
            "--text" if i + 1 < args.len() => {
                text_arg = Some(args[i + 1].clone());
                i += 2;
            }
            "--text-file" if i + 1 < args.len() => {
                text_file = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--batch-file" if i + 1 < args.len() => {
                batch_file = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--stream" => {
                stream_mode = true;
                i += 1;
            }
            "--beam" if i + 1 < args.len() => {
                beam = args[i + 1].parse().unwrap_or(tinytranslate::DEFAULT_BEAM).clamp(1, 8);
                i += 2;
            }
            "--tone" if i + 1 < args.len() => {
                tone = args[i + 1].clone();
                i += 2;
            }
            "--html" => {
                is_html = true;
                i += 1;
            }
            "--threads" if i + 1 < args.len() => {
                threads = args[i + 1].parse().unwrap_or(4).clamp(1, 16);
                i += 2;
            }
            other => {
                eprintln!("Unknown or incomplete argument: {other}");
                process::exit(2);
            }
        }
    }

    let Some(mdir) = models_dir else {
        eprintln!("Missing required --models-dir");
        process::exit(2);
    };

    if src_lang.is_empty() || tgt_lang.is_empty() || src_lang == tgt_lang {
        eprintln!("Invalid language pair: {src_lang} -> {tgt_lang}");
        process::exit(2);
    }

    let core_path = mdir.join("core.ttpack");
    let src_emb_path = mdir.join(format!("{src_lang}.ttpack"));
    let src_in_path = mdir.join(format!("{src_lang}_in.ttpack"));
    let tgt_emb_path = mdir.join(format!("{tgt_lang}.ttpack"));
    let tgt_out_path = mdir.join(format!("{tgt_lang}_out.ttpack"));

    let mut tr = match tinytranslate::Translator::load_files(
        &core_path,
        &src_emb_path,
        &src_in_path,
        &tgt_emb_path,
        &tgt_out_path,
    ) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("tinytranslate load failed: {e}");
            process::exit(1);
        }
    };
    if threads > 1 {
        tr.set_threads(threads);
    }

    let opt = tinytranslate::TranslateOptions {
        is_html,
        beam,
        length_penalty: tinytranslate::DEFAULT_LENGTH_PENALTY,
        max_tokens_per_chunk: 0,
        ctrl_mask: parse_tone_mask(&tone),
    };

    let stdout = io::stdout();
    let mut out = stdout.lock();

    if stream_mode {
        let _ = writeln!(
            out,
            "{{\"type\":\"ready\",\"src\":\"{}\",\"tgt\":\"{}\"}}",
            json_escape(&src_lang),
            json_escape(&tgt_lang)
        );
        let _ = out.flush();
        let stdin = io::stdin();
        for line_res in stdin.lock().lines() {
            let line = match line_res {
                Ok(l) => l,
                Err(_) => break,
            };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let (line_beam, line_html, json_part) = if trimmed.starts_with("B1H:") {
                (1usize, true, trimmed[4..].trim())
            } else if trimmed.starts_with("B2H:") {
                (2usize, true, trimmed[4..].trim())
            } else if trimmed.starts_with("B4H:") {
                (4usize, true, trimmed[4..].trim())
            } else if trimmed.starts_with("B1:") {
                (1usize, false, trimmed[3..].trim())
            } else if trimmed.starts_with("B2:") {
                (2usize, false, trimmed[3..].trim())
            } else if trimmed.starts_with("B4:") {
                (4usize, false, trimmed[3..].trim())
            } else if trimmed.starts_with("H:") {
                (beam, true, trimmed[2..].trim())
            } else {
                (beam, false, trimmed)
            };
            let text_in = match parse_json_string(json_part) {
                Ok(s) => s,
                Err(e) => {
                    let _ = writeln!(out, "{{\"error\":\"{}\"}}", json_escape(&e));
                    let _ = out.flush();
                    continue;
                }
            };
            let mut line_opt = opt;
            line_opt.beam = line_beam;
            line_opt.is_html = is_html || line_html;
            let translated = if text_in.trim().is_empty() {
                String::new()
            } else {
                tr.translate_with_options(&text_in, line_opt)
            };
            let _ = writeln!(out, "{{\"text\":\"{}\"}}", json_escape(&translated));
            let _ = out.flush();
        }
        return;
    }

    if let Some(bpath) = batch_file {
        let file = match fs::File::open(&bpath) {
            Ok(f) => f,
            Err(e) => {
                eprintln!("failed to open batch file: {e}");
                process::exit(1);
            }
        };
        let reader = BufReader::new(file);
        let mut items: Vec<String> = Vec::new();
        for (line_no, line_res) in reader.lines().enumerate() {
            let line = match line_res {
                Ok(l) => l,
                Err(e) => {
                    eprintln!("failed reading batch line {}: {e}", line_no + 1);
                    process::exit(1);
                }
            };
            if line.trim().is_empty() {
                continue;
            }
            match parse_json_string(&line) {
                Ok(s) => items.push(s),
                Err(e) => {
                    eprintln!("invalid JSON string at line {}: {e}", line_no + 1);
                    process::exit(2);
                }
            }
        }
        let total = items.len();
        for (idx, item) in items.iter().enumerate() {
            let translated = if item.trim().is_empty() {
                String::new()
            } else {
                tr.translate_with_options(item, opt)
            };
            let _ = writeln!(
                out,
                "{{\"index\":{idx},\"total\":{total},\"text\":\"{}\"}}",
                json_escape(&translated)
            );
            let _ = out.flush();
        }
        return;
    }

    let input_text = if let Some(tf) = text_file {
        match fs::read_to_string(&tf) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("failed to read text file: {e}");
                process::exit(1);
            }
        }
    } else if let Some(t) = text_arg {
        t
    } else {
        let mut buf = String::new();
        if let Err(e) = io::Read::read_to_string(&mut io::stdin(), &mut buf) {
            eprintln!("failed reading stdin: {e}");
            process::exit(1);
        }
        buf
    };

    let translated = if input_text.trim().is_empty() {
        String::new()
    } else {
        tr.translate_with_options(&input_text, opt)
    };
    let _ = writeln!(
        out,
        "{{\"src\":\"{}\",\"tgt\":\"{}\",\"text\":\"{}\"}}",
        json_escape(&src_lang),
        json_escape(&tgt_lang),
        json_escape(&translated)
    );
    let _ = out.flush();
}
