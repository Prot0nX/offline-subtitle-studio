# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Migration approved from zero-build Vanilla HTML/CSS/ES Modules to **React + TypeScript + Vite** (`frontend/` compiling static production assets to `web/dist/` served directly by the existing Python HTTP/SSE server `server/app.py`), styled with **Tailwind CSS v4** + semantic Dark/Light CSS tokens, **Radix UI** headless accessible primitives, and **@tanstack/react-virtual**. End users continue to launch the studio via `run.bat` / `start.ps1` / `start.sh` using Python only (zero Node.js runtime required for end users).

## Users

Primary users are **multipurpose Persian content creators and subtitle translators**:
- Content creators producing YouTube videos, Instagram Reels/Shorts, and educational tutorials (prioritizing fast extraction, eye-catching Hardsub presets, YouTube URL import, and quick Auto-Dubbing).
- Subtitle translators working on long-form movies, series, and documentaries (1–2+ hours, 1,000–2,000+ cues; prioritizing strict CPS/line-length QA, Persian typography standards, precise timeline timing, and sequential batch processing).

## Product Purpose

Offline Subtitle Studio is a local, privacy-first Persian (RTL) studio for **speech-to-subtitle extraction, 100% offline 82-language translation, professional subtitle editing & QA, FFmpeg Hardsub/Softsub video rendering, and timed Auto-Dubbing**—all running locally on the user's machine without cloud uploads or mandatory subscriptions.

Success means an operator can import a 4GB video or YouTube URL, auto-detect its spoken language, extract and translate subtitles offline, fine-tune timing on an audio waveform, polish Persian typography and Hardsub styling with 1:1 preview, preview/regenerate dubbed lines with instant A/B audio comparison, and export finished files without friction, lag, or leaving the workspace.

## Positioning

A fully offline, one-click local NLE subtitle & dubbing studio purpose-built for **Persian/RTL workflows**: native Rust `TinyTranslate` (82 languages, glossary brand-locking, beam search, tone control) + `TinyASR` (38 speech models) + `TinyLID` (3.8MB speech language detection with Silero VAD) + local `Pokka` offline TTS (with optional online Gemini TTS), delivering broadcast-grade `VazirmatnFD` Hardsub rendering and timed Auto-Dubbing on consumer hardware with zero cloud lock-in.

## Operating Context

- Runs locally in a desktop browser (`http://127.0.0.1:7875`, auto-opened by `scripts/smart_launch.py`), primarily on Windows (plus Linux/macOS).
- Long focused desktop editing sessions (often 30 minutes to 4+ hours), keyboard-heavy workflows alongside video playback, large media files up to 4GB, and frequent switching between Persian (RTL) and foreign source languages (LTR/RTL).
- Single-page **Operate** workstation where scanability, zero-flicker partial updates, interruptible interactions, and never losing `<video>` playback position or typed text are critical.

## Capabilities and Constraints

### Existing Backend & Engine Capabilities (Preserved)
- Local Python HTTP + SSE server (`server/app.py`) with background job cancellation (`server/jobs.py`) and atomic session persistence (`server/translations_store.py`).
- Native Rust `tinytranslate-cli` (82 languages, Beam 1/2/4, neutral/informal/formal tone, HTML tag preservation, brand-locking glossary) and `tinyasr-cli` (38 ASR models + `TinyLID` + `Silero VAD`).
- Streaming binary upload up to 4GB, `yt-dlp` URL/YouTube importer with subtitle grabbing, SRT/VTT/ASS parser & exporter, FFmpeg Hardsub/Softsub export with bundled `VazirmatnFD` fonts (`assets/fonts/`), and Auto-Dubbing (`Pokka` offline + `Gemini` online) with `atempo` alignment and audio ducking.
- Language manager (install/remove individual language packs), disk usage diagnostics & temp cleanup, Gemini API key vault (never leaked to frontend), and global glossary with presets.

### Target 2.0 Capabilities (Confirmed Scope)
1. **Classic NLE Studio Layout**: Unified sleek topbar/command bar, two-column center stage (Media Player + Tabbed Inspector: `ورودی`, `استایل`, `دوبله`, `خروجی`, `صف دسته‌ای` alongside Full-Height Virtualized Bilingual Cue Editor), and a collapsible full-width docked Waveform/Timeline strip at the bottom.
2. **Interactive Audio Waveform & Subtitle Timeline**: Fast cached backend peak extraction (`FFmpeg`, safe for 4GB files), 60fps `<canvas>` zoom/scrub/drag/resize/snap timeline, `[` / `]` Set In/Out shortcuts, Cue Loop, playback speed (`0.5x..2x`), `J/K/L` & `±2s/±5s` skip, and in-textarea editing shortcuts (`Alt+Enter`, `Alt+Up/Down`, `Ctrl+Shift+S` split at cursor).
3. **Hardsub Style Studio & ASS Export**: Ready-made presets (Cinematic, Reels/Shorts, Documentary, Semi-Opaque Box), text/outline/box colors, opacity, exact font size, weight, vertical margin, shadow, direct `.ass` download, and 1:1 sync between live player overlay and `server/subtitles.py`.
4. **Pro Persian QA, Auto-Fix & Bulk Editing**: Duration checks (`<0.7s` / `>7s`), line-length/line-count checks (`>42 chars/line`, `>2 lines`), one-click Persian typography auto-fix (Arabic `ي`/`ك` → `ی`/`ک`, ZWNJ cleanup, smart 2-line wrap), multi-select bulk actions (delete/shift/retranslate), and Regex Find & Replace with live preview.
5. **Virtualized Cue List & Pro Archive**: Smooth virtual scrolling for 1,500+ cues (replacing 50-cue pagination) plus Archive search, type filter, pinning, and quick rename.
6. **Pro Auto-Dubbing**: Per-cue preview & regeneration, `atempo` overflow warnings per cue, and instant A/B toggle (`صدای اصلی` ↔ `صدای دوبله`) synced on the main video player.
7. **Batch Queue**: Sequential background queue for multiple video/subtitle files or URLs with live SSE progress inside the Inspector.

### Technical Constraints
- End users must never need Node.js/npm to run the application (`web/dist/` static output served by Python).
- All interactive UI must be fully interruptible, never reset `<video>` playback state on unrelated setting changes, preserve Persian IME composition during search/typing, and replace all native `window.confirm()` dialogs with themed accessible modals or undo toasts.

## Brand Commitments

- Name: **ترجمه و زیرنویس آفلاین — Offline Subtitle Studio** (compact badge mark `OS`).
- Language: Full Persian (**RTL**, `dir="rtl"`, `lang="fa"`) UI with bundled local `VazirmatnFD` font family (`assets/fonts/Vazirmatn-FD-*.ttf`, weights 400–900).
- Both Dark (default) and Light themes must remain supported and meet WCAG AA contrast (`>= 4.5:1`).
- Visual world is currently open pending comparison of 3 design directions (Obsidian NLE Pro, Tak Pulse Editorial, Warm Broadcast Studio) on the Superdesign canvas before writing `DESIGN.md`.

## Evidence on Hand

- Live backend and legacy frontend in repository (`server/`, `web/`, `assets/fonts/`, `scripts/`, `tests/`).
- No fabricated metrics, testimonials, user counts, or cloud claims may be added to the interface.

## Product Principles

1. **Operate-Mode Precision**: Every pixel serves editing speed, clarity, and multi-hour eye comfort—never decorative clutter.
2. **Never Interrupt the Operator's Flow**: Playback position, scroll position, Persian IME composition, and background download progress must survive every UI interaction.
3. **1:1 Visual Truth**: What the user sees in the player subtitle overlay, waveform timing, and A/B dub preview must faithfully match the exported FFmpeg/ASS/WAV deliverables.
4. **RTL-First Craft**: Logical CSS properties, clean BiDi isolation for timecodes/URLs/LTR source text, and native Persian typography tooling are first-class citizens—not afterthoughts.
5. **Offline Self-Sufficiency**: Zero external CDN fonts, zero cloud lock-in, and zero Node.js runtime requirement for end users.

## Accessibility & Inclusion

- WCAG AA contrast (`>= 4.5:1` for text) in both Dark and Light themes.
- Full keyboard operability across player, timeline, cue editor, modals, and drawers; proper focus trapping, `aria-modal`, `inert` background handling, visible `:focus-visible` rings, and focus return on `Escape`.
- Strict `prefers-reduced-motion` compliance.
