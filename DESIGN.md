# Design System — Offline Subtitle Studio 2.0 (Tak Pulse Editorial Studio)

<!-- Approved visual direction: Superdesign draft 88c321c9-1f43-47d5-9d77-02cb4afcd207 -->

## 1. Visual World & Surface Mode

- **Surface Mode**: `Operate` — Desktop-first local NLE workstation built for multi-hour Persian/bilingual editing sessions. Scanability, spatial stability, zero-flicker state updates, and restrained brand expression outrank decoration.
- **Identity**: **Tak Pulse Editorial Studio** — deep Graphite Dark default paired with crisp Tak Pulse Alabaster Light mode. Signature **Tak Pulse Cobalt (`#1372cf`)** carries primary actions and active selections; restrained **Tak Pulse Gold (`#fdbc00`)** marks the active timeline playhead needle and subtle active telemetry cues.
- **Direction & Typography**: Strict RTL (`<html lang="fa" dir="rtl">`). Single unified bundled typeface **`VazirmatnFD`** (`assets/fonts/Vazirmatn-FD-*.ttf`, weights 400–900, zero external CDN dependency). Tabular numerals (`font-variant-numeric: tabular-nums; direction: ltr; unicode-bidi: isolate;`) for all timecodes, CPS metrics, percentages, resolutions, and file sizes.

## 2. Color Tokens (WCAG AA >= 4.5:1 Verified)

### Graphite Dark (Default `:root`, `color-scheme: dark`)
| Token | Value | Role |
| :--- | :--- | :--- |
| `--bg-chrome` | `#0f0f11` | Topbar, command strip, timeline toolbar chrome |
| `--bg-canvas` | `#141416` | Main workstation canvas, cue card inner backdrop, timeline tracks |
| `--bg-surface` | `#1a1a1d` | Primary panels (Player, Inspector, Cue Editor, Drawers, Modals) |
| `--bg-raised` | `#232327` | Buttons, segmented tracks, inactive tabs, pills, chips |
| `--bg-hover` | `#2b2b30` | Interactive hover elevation |
| `--bg-input` | `#121214` | Form fields, textareas, waveform track recessed well |
| `--line` | `rgba(240, 244, 250, 0.09)` | Hairline structural borders |
| `--line-strong` | `rgba(240, 244, 250, 0.17)` | Inputs, interactive outlines, focusable borders |
| `--ink-1` | `#f0f2f5` | Primary headings, active translated copy |
| `--ink-2` | `#b4bac4` | Secondary labels, source copy, toolbar text |
| `--ink-3` | `#8c939f` | Muted metadata, timecodes, hints |
| `--accent` | `#1372cf` | Primary CTA, active tab indicator, selected cue border |
| `--accent-hover` | `#1677d4` | Primary button hover |
| `--accent-text` | `#6cb8ff` | Active tab text, inline links, active cue numbers |
| `--accent-soft` | `rgba(19, 114, 207, 0.20)` | Active cue tint, selected pills, selection highlight |
| `--gold` | `#fdbc00` | Timeline playhead needle & active scrub marker |
| `--gold-soft` | `rgba(253, 188, 0, 0.14)` | Subtle playhead/highlight badge tint |
| `--ok` / `--ok-soft` | `#3ec98c` / `rgba(62, 201, 140, 0.14)` | Ready models, dub-ready cue badge, success toasts |
| `--warn` / `--warn-soft` | `#f5b324` / `rgba(245, 179, 36, 0.14)` | High CPS, untranslated count, `atempo` overflow warning |
| `--err` / `--err-soft` | `#f05a5e` / `rgba(240, 90, 94, 0.14)` | Overlaps, destructive actions, error banners |

### Tak Pulse Light (`:root[data-theme="light"]`, `color-scheme: light`)
| Token | Value | Role |
| :--- | :--- | :--- |
| `--bg-chrome` | `#ffffff` | Topbar & command chrome |
| `--bg-canvas` | `#f2f6fc` | Workstation canvas |
| `--bg-surface` | `#ffffff` | Panels, drawers, modals |
| `--bg-raised` | `#e8f0fa` | Controls, chips, inactive pills |
| `--bg-hover` | `#dde8f7` | Hover states |
| `--bg-input` | `#f8fbff` | Recessed inputs & waveform well |
| `--line` / `--line-strong` | `rgba(8, 41, 85, 0.10)` / `rgba(8, 41, 85, 0.19)` | Crisp navy-tinted hairline borders |
| `--ink-1` / `--ink-2` / `--ink-3` | `#082955` / `#3d526d` / `#5b6e87` | Primary / secondary / muted ink |
| `--accent` / `--accent-hover` / `--accent-text` | `#006fd6` / `#005eb8` / `#005bb5` | Brand cobalt light-mode calibrated |
| `--gold` | `#d99b00` | Timeline playhead needle |
| `--ok` / `--warn` / `--err` | `#058a58` / `#b4690e` / `#c82832` | Accessible light-mode semantics |

## 3. NLE Desktop Geometry & Responsive Rules

- **Full-Viewport Shell (`h-dvh flex flex-col overflow-hidden` on desktop `>= 1120px`)**:
  1. **Topbar (`54px`)**: `OS` cobalt mark + brand name, inline editable session title, save indicator, `TinyASR` & `TinyTranslate` pills, `جدید`, `آرشیو`, `Undo`/`Redo`, `تنظیمات`, Theme toggle.
  2. **Unified Command Strip (`46px`)**: 3-way mode switcher (`ویدیو / صوت` | `فایل زیرنویس` | `متن خام`), 82-language pair selector + swap + `+ زبان‌ها`, compact Beam / Tone / ASR Model / `حفظ تگ‌ها` / `واژه‌نامه` / `پاک‌سازی`. Inline SSE job progress strip renders directly beneath without shifting the player.
  3. **Main 2-Column NLE Stage (`flex-1 min-h-0 flex p-3 gap-3`)**:
     - **Media & Inspector Rail (`430px` fixed on desktop, RTL inline-start)**:
       - 16:9 Media Player + 1:1 Hardsub Overlay + Pro Transport (`1.25x` speed, `Loop Cue`, `±5s`, Play/Pause, instant `اصلی | دوبله` A/B toggle).
       - **5-Tab Inspector (`ورودی` | `استایل` | `دوبله` | `خروجی` | `صف دسته‌ای`)** with internal vertical scroll so nothing overflows below the viewport.
     - **Virtualized Bilingual Cue Editor (`flex-1 min-w-0`)**:
       - Header with live translated counter, Persian Typography Auto-Fix button, Batch Tools toggle, Debounced Search, and `+ افزودن خط`.
       - QA Filter Pills (`همه`, `ترجمه‌نشده`, `CPS>20`, `همپوشانی`, `طول/زمان`) + Multi-Select Bulk Action Bar + Auto-Scroll toggle.
       - `@tanstack/react-virtual` cue viewport rendering spacious bilingual rows (`#idx`, timecode seek pill, editable start/end, CPS/dub badges, per-cue actions, dual LTR/RTL textareas).
  4. **Docked Collapsible Waveform & Subtitle Timeline (`148px` expanded / `32px` collapsed)**:
     - Toolbar: collapse toggle, Zoom slider (`-`/`+`), Snap toggle, `[ Set In`, `] Set Out`.
     - 60fps `<canvas>` audio waveform + interactive draggable/resizable cue blocks + **Tak Pulse Gold (`#fdbc00`)** playhead needle.
- **Responsive (`< 1120px`)**: Switches cleanly to vertical flow with full-width player, tabbed inspector, cue editor, and compact collapsible timeline.

## 4. Motion, Interruptibility & Craft Floor Rules

- **Easing & Timing**: `cubic-bezier(0.23, 1, 0.32, 1)` (`140ms` presses/hovers, `200ms` overlays/drawers). Strict `prefers-reduced-motion` compliance.
- **Composited-Only Progress & Transitions**: Progress bars animate via `transform: scaleX(...)` (`transform-origin: inline-start`), never `width`. Drawers/modals animate `transform` + `opacity` and immediately apply `pointer-events: none` on exit so background clicks never stall.
- **Accessible Overlays**: Every modal (`AlertDialog` replacing all `window.confirm()`) and slide-over drawer (Archive, Settings) uses Radix UI with focus trapping, `aria-modal`, mutual exclusion (opening one drawer closes the other), `Escape` dismiss, and focus restoration to the opener.
- **Browser Surfaces**: Themed `::selection`, `caret-color`, `:focus-visible` ring, `scrollbar-color` / `scrollbar-width: thin`, and `accent-color: var(--accent)`.
- **Zero Slop**: Crisp Lucide SVG icons (uniform `1.6` stroke, zero emojis), zero gradient text, zero one-sided accent bars on rounded cards, zero full-DOM rebuilds during typing or video playback.
