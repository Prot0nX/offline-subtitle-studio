/* Collapsible Full-Width Docked 60fps Audio Waveform + Interactive Subtitle Timeline */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Magnet, ZoomIn, ZoomOut } from "lucide-react";
import type { Cue, WaveformData } from "@/types";
import { fmtClock } from "@/lib/persian-qa";

interface WaveformTimelineProps {
  cues: Cue[];
  waveform: WaveformData | null;
  loadingWaveform: boolean;
  duration: number;
  currentTime: number;
  activeCueIndex: number;
  selectedCueIndex: number | null;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onSeek: (timeSec: number) => void;
  onSelectCue: (idx: number) => void;
  onUpdateCueTiming: (idx: number, start: number, end: number, commitUndo?: boolean) => void;
  onSetInAtPlayhead: () => void;
  onSetOutAtPlayhead: () => void;
}

type DragMode = "scrub" | "move" | "resize-start" | "resize-end";

export function WaveformTimeline({
  cues,
  waveform,
  loadingWaveform,
  duration,
  currentTime,
  activeCueIndex,
  selectedCueIndex,
  collapsed,
  onToggleCollapsed,
  onSeek,
  onSelectCue,
  onUpdateCueTiming,
  onSetInAtPlayhead,
  onSetOutAtPlayhead,
}: WaveformTimelineProps) {
  const [zoom, setZoom] = useState(2); // 1x..16x
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [viewStart, setViewStart] = useState(0);
  const trackAreaRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{
    mode: DragMode;
    cueIdx: number;
    pointerStartX: number;
    origStart: number;
    origEnd: number;
    pushedUndo: boolean;
  } | null>(null);

  const totalDur = Math.max(10, duration || waveform?.duration || (cues.length ? cues[cues.length - 1].end + 5 : 60));
  const visibleDur = Math.max(4, totalDur / zoom);

  // Follow playhead smoothly when it exits the current visible window
  useEffect(() => {
    if (dragRef.current) return;
    if (currentTime < viewStart || currentTime > viewStart + visibleDur * 0.92) {
      const next = Math.max(0, Math.min(totalDur - visibleDur, currentTime - visibleDur * 0.25));
      setViewStart(next);
    }
  }, [currentTime, visibleDur, totalDur, viewStart]);

  const timeToPct = (t: number) => ((t - viewStart) / visibleDur) * 100;

  const clientXToTime = (clientX: number): number => {
    const rect = trackAreaRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return currentTime;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.max(0, Math.min(totalDur, viewStart + ratio * visibleDur));
  };

  // Draw 60fps audio waveform on <canvas>
  useEffect(() => {
    if (collapsed) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.floor(rect.width * dpr);
    const h = Math.floor(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);

    const peaks = waveform?.peaks || [];
    const midY = h / 2;
    const style = getComputedStyle(document.documentElement);
    const waveColor = style.getPropertyValue("--ink-3").trim() || "#8c939f";
    const accentColor = style.getPropertyValue("--accent").trim() || "#1372cf";

    // Center baseline
    ctx.fillStyle = "rgba(180, 186, 196, 0.14)";
    ctx.fillRect(0, midY - 0.5 * dpr, w, 1 * dpr);

    if (!peaks.length) return;

    const wfDur = Math.max(1, waveform?.duration || totalDur);
    const barStep = Math.max(2, Math.round(3 * dpr));
    const barW = Math.max(1.5, Math.round(1.8 * dpr));
    const numBars = Math.floor(w / barStep);

    for (let i = 0; i < numBars; i += 1) {
      const t0 = viewStart + (i / numBars) * visibleDur;
      const t1 = viewStart + ((i + 1) / numBars) * visibleDur;
      const idx0 = Math.max(0, Math.floor((t0 / wfDur) * peaks.length));
      const idx1 = Math.min(peaks.length - 1, Math.max(idx0, Math.ceil((t1 / wfDur) * peaks.length)));
      let peak = 0;
      for (let k = idx0; k <= idx1; k += 1) {
        if (peaks[k] > peak) peak = peaks[k];
      }
      const barH = Math.max(2 * dpr, peak * (h * 0.86));
      const x = i * barStep;
      const isBeforePlayhead = t0 <= currentTime;
      ctx.fillStyle = isBeforePlayhead ? accentColor : waveColor;
      ctx.globalAlpha = isBeforePlayhead ? 0.65 : 0.42;
      ctx.fillRect(x, midY - barH / 2, barW, barH);
    }
    ctx.globalAlpha = 1;
  }, [collapsed, waveform, viewStart, visibleDur, totalDur, currentTime]);

  // Global pointer drag handling for scrubbing / dragging / edge-resizing cues
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const rect = trackAreaRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;

      if (d.mode === "scrub") {
        onSeek(clientXToTime(e.clientX));
        return;
      }

      const deltaPx = e.clientX - d.pointerStartX;
      const deltaSec = (deltaPx / rect.width) * visibleDur;
      const cue = cues[d.cueIdx];
      if (!cue) return;

      const prevEnd = d.cueIdx > 0 ? cues[d.cueIdx - 1].end : 0;
      const nextStart = d.cueIdx + 1 < cues.length ? cues[d.cueIdx + 1].start : totalDur;
      const snap = (val: number, targets: number[]) => {
        if (!snapEnabled) return val;
        const threshold = Math.max(0.06, visibleDur * 0.008);
        for (const t of targets) {
          if (Math.abs(val - t) <= threshold) return t;
        }
        return Math.round(val * 20) / 20; // 50ms snap grid
      };

      const shouldCommit = !d.pushedUndo;
      d.pushedUndo = true;

      if (d.mode === "move") {
        const dur = Math.max(0.2, d.origEnd - d.origStart);
        let ns = Math.max(0, Math.min(totalDur - dur, d.origStart + deltaSec));
        ns = snap(ns, [prevEnd + 0.02, currentTime]);
        const ne = Number((ns + dur).toFixed(3));
        onUpdateCueTiming(d.cueIdx, Number(ns.toFixed(3)), ne, shouldCommit);
      } else if (d.mode === "resize-start") {
        let ns = Math.max(0, Math.min(d.origEnd - 0.15, d.origStart + deltaSec));
        ns = snap(ns, [prevEnd + 0.02, currentTime]);
        onUpdateCueTiming(d.cueIdx, Number(ns.toFixed(3)), d.origEnd, shouldCommit);
      } else if (d.mode === "resize-end") {
        let ne = Math.max(d.origStart + 0.15, Math.min(totalDur, d.origEnd + deltaSec));
        ne = snap(ne, [nextStart - 0.02, currentTime]);
        onUpdateCueTiming(d.cueIdx, d.origStart, Number(ne.toFixed(3)), shouldCommit);
      }
    };

    const onUp = () => {
      dragRef.current = null;
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [cues, visibleDur, totalDur, snapEnabled, currentTime, onSeek, onUpdateCueTiming]);

  const rulerTicks = useMemo(() => {
    const count = 8;
    return Array.from({ length: count + 1 }, (_, i) => viewStart + (i / count) * visibleDur);
  }, [viewStart, visibleDur]);

  const visibleCues = useMemo(() => {
    const out: { cue: Cue; idx: number }[] = [];
    for (let i = 0; i < cues.length; i += 1) {
      const c = cues[i];
      if (c.end >= viewStart && c.start <= viewStart + visibleDur) {
        out.push({ cue: c, idx: i });
      }
    }
    return out;
  }, [cues, viewStart, visibleDur]);

  const playheadPct = timeToPct(currentTime);

  return (
    <footer
      className={`relative flex shrink-0 flex-col overflow-hidden border-t border-line bg-surface ${
        collapsed ? "h-8" : "h-[148px]"
      }`}
    >
      {/* Timeline Toolbar */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-3 border-b border-line bg-chrome px-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            className="pressable inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-extrabold text-ink1 hover:bg-raised"
          >
            {collapsed ? (
              <ChevronUp className="h-3.5 w-3.5 text-ink2" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-ink2" aria-hidden="true" />
            )}
            <span>تایم‌لاین صوتی</span>
          </button>

          {!collapsed && (
            <>
              <div className="flex items-center gap-1" dir="ltr">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(1, Number((z / 1.4).toFixed(2))))}
                  aria-label="کوچک‌نمایی تایم‌لاین"
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-ink2 hover:bg-raised hover:text-ink1"
                >
                  <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <input
                  type="range"
                  min={1}
                  max={16}
                  step={0.25}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  aria-label="بزرگ‌نمایی تایم‌لاین"
                  className="h-1 w-24"
                />
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(16, Number((z * 1.4).toFixed(2))))}
                  aria-label="بزرگ‌نمایی تایم‌لاین"
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-ink2 hover:bg-raised hover:text-ink1"
                >
                  <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span className="mono ms-1 text-[10.5px] text-ink3">{zoom.toFixed(1)}x</span>
              </div>

              <button
                type="button"
                onClick={() => setSnapEnabled((s) => !s)}
                aria-pressed={snapEnabled}
                title="چسبندگی هوشمند (Snap به خطوط و پلی‌هد)"
                className={`pressable inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-bold ${
                  snapEnabled
                    ? "border-accent/40 bg-accentsoft text-accenttext"
                    : "border-line bg-raised text-ink3"
                }`}
              >
                <Magnet className="h-3 w-3" aria-hidden="true" />
                <span>Snap</span>
              </button>

              {loadingWaveform && (
                <span className="text-[11px] text-ink3">استخراج شکل‌موج صوتی...</span>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onSetInAtPlayhead}
            title="ثبت زمان شروع خط فعال در موقعیت پلی‌هد (کلید [)"
            className="pressable mono rounded border border-line bg-raised px-2 py-0.5 text-[10.5px] font-bold text-ink2 hover:border-accent hover:text-ink1"
          >
            [ Set In
          </button>
          <button
            type="button"
            onClick={onSetOutAtPlayhead}
            title="ثبت زمان پایان خط فعال در موقعیت پلی‌هد (کلید ])"
            className="pressable mono rounded border border-line bg-raised px-2 py-0.5 text-[10.5px] font-bold text-ink2 hover:border-accent hover:text-ink1"
          >
            ] Set Out
          </button>
        </div>
      </div>

      {/* Interactive Tracks Viewport (Always LTR for time axis!) */}
      {!collapsed && (
        <div
          ref={trackAreaRef}
          dir="ltr"
          onWheel={(e) => {
            if (e.ctrlKey) {
              e.preventDefault();
              setZoom((z) =>
                Math.max(1, Math.min(16, Number((z * (e.deltaY < 0 ? 1.2 : 0.84)).toFixed(2)))),
              );
            } else {
              const delta = (e.deltaY + e.deltaX) * 0.002 * visibleDur;
              setViewStart((vs) => Math.max(0, Math.min(totalDur - visibleDur, vs + delta)));
            }
          }}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest("[data-cue-block]")) return;
            if (!waveform?.peaks?.length && cues.length === 0 && duration <= 0) return;
            dragRef.current = {
              mode: "scrub",
              cueIdx: -1,
              pointerStartX: e.clientX,
              origStart: 0,
              origEnd: 0,
              pushedUndo: false,
            };
            onSeek(clientXToTime(e.clientX));
          }}
          className="relative flex-1 select-none overflow-hidden bg-canvas"
        >
          {/* Time Ruler */}
          <div className="flex h-5 items-center justify-between border-b border-line bg-surface px-2 text-[9.5px] font-medium text-ink3 mono">
            {rulerTicks.map((t, i) => (
              <span key={i}>{fmtClock(t)}</span>
            ))}
          </div>

          {/* Tracks Stack */}
          <div className="absolute inset-x-0 top-5 bottom-0 flex flex-col gap-1.5 px-1 py-1.5">
            {/* Audio Waveform Canvas */}
            <div className="relative h-12 overflow-hidden rounded border border-line bg-input">
              <canvas ref={canvasRef} className="block h-full w-full" />
              {!waveform?.peaks?.length && !loadingWaveform && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-ink3">
                  پس از بارگذاری ویدیو یا صوت، شکل‌موج صوتی اینجا نمایش داده می‌شود
                </div>
              )}
            </div>

            {/* Interactive Draggable/Resizable Subtitle Track */}
            <div className="relative h-7 overflow-hidden rounded bg-input/50">
              {visibleCues.map(({ cue, idx }) => {
                const leftPct = Math.max(-2, timeToPct(cue.start));
                const rightPct = Math.min(102, timeToPct(cue.end));
                const widthPct = Math.max(0.6, rightPct - leftPct);
                const isActive = idx === activeCueIndex || idx === selectedCueIndex;
                const label = (cue.translatedText || cue.sourceText || `#${idx + 1}`).replace(/\n/g, " ");
                return (
                  <div
                    key={cue.id}
                    data-cue-block={idx}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onSelectCue(idx);
                      dragRef.current = {
                        mode: "move",
                        cueIdx: idx,
                        pointerStartX: e.clientX,
                        origStart: cue.start,
                        origEnd: cue.end,
                        pushedUndo: false,
                      };
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onSeek(cue.start + 0.02);
                    }}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    className={`group absolute top-0 bottom-0 flex cursor-grab items-center overflow-hidden rounded border px-1.5 active:cursor-grabbing ${
                      isActive
                        ? "z-[5] border-accenthover bg-accent text-accentink shadow-xs"
                        : "z-[2] border-linestrong bg-raised text-ink2 hover:border-accent/60 hover:text-ink1"
                    }`}
                  >
                    {/* Start edge resize handle */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onSelectCue(idx);
                        dragRef.current = {
                          mode: "resize-start",
                          cueIdx: idx,
                          pointerStartX: e.clientX,
                          origStart: cue.start,
                          origEnd: cue.end,
                          pushedUndo: false,
                        };
                      }}
                      className="absolute top-0 bottom-0 left-0 w-1.5 cursor-ew-resize bg-gold/0 group-hover:bg-gold/60"
                    />
                    <span dir="auto" className="pointer-events-none truncate text-[10px] font-semibold">
                      #{idx + 1} {label}
                    </span>
                    {/* End edge resize handle */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onSelectCue(idx);
                        dragRef.current = {
                          mode: "resize-end",
                          cueIdx: idx,
                          pointerStartX: e.clientX,
                          origStart: cue.start,
                          origEnd: cue.end,
                          pushedUndo: false,
                        };
                      }}
                      className="absolute top-0 right-0 bottom-0 w-1.5 cursor-ew-resize bg-gold/0 group-hover:bg-gold/60"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tak Pulse Gold Playhead Needle */}
          {playheadPct >= 0 && playheadPct <= 100 && (
            <div
              style={{ left: `${playheadPct}%` }}
              className="pointer-events-none absolute top-0 bottom-0 z-10 w-[1.5px] bg-gold"
            >
              <div className="absolute top-0 -translate-x-[4.5px] border-x-[5px] border-t-[6px] border-x-transparent border-t-gold" />
            </div>
          )}
        </div>
      )}
    </footer>
  );
}
