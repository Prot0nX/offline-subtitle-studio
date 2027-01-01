/* Live System Audio Captions Workspace + Native Win32 Overlay + Chrome Document PiP */
import { useEffect, useRef, useState } from "react";
import {
  AppWindow,
  Copy,
  Download,
  ExternalLink,
  Lock,
  Mic,
  PictureInPicture2,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  Volume2,
} from "lucide-react";
import type {
  Cue,
  LanguageCatalog,
  LiveAudioDevice,
  LiveCaptionsSnapshot,
  LiveOverlayConfig,
  LiveStageSlot,
  LiveStageState,
  ToneMode,
  TranslationSession,
} from "@/types";
import { apiJson } from "@/lib/api";
import { findLangInfo, fmtClock, langDir } from "@/lib/persian-qa";
import { hexToRgba } from "@/lib/presets";

const OVERLAY_PRESETS: {
  id: Exclude<LiveOverlayConfig["preset"], "custom">;
  name: string;
  config: Partial<LiveOverlayConfig>;
}[] = [
  {
    id: "cinema",
    name: "کادر سینمایی",
    config: {
      preset: "cinema",
      fontSize: 24,
      textColor: "#ffffff",
      secondaryColor: "#cbd5e1",
      bgColor: "#0f0f11",
      opacity: 0.88,
      maxLines: 2,
      bilingual: true,
      displayMode: "bilingual",
    },
  },
  {
    id: "reels",
    name: "طلایی پرکنتراست",
    config: {
      preset: "reels",
      fontSize: 28,
      textColor: "#ffd43b",
      secondaryColor: "#f8fafc",
      bgColor: "#08090c",
      opacity: 0.92,
      maxLines: 2,
      bilingual: false,
      displayMode: "translated",
    },
  },
  {
    id: "minimal",
    name: "مینیمال شفاف",
    config: {
      preset: "minimal",
      fontSize: 22,
      textColor: "#f0f2f5",
      secondaryColor: "#9ca3af",
      bgColor: "#141416",
      opacity: 0.68,
      maxLines: 2,
      bilingual: true,
      displayMode: "bilingual",
    },
  },
  {
    id: "contrast",
    name: "کنتراست بالا",
    config: {
      preset: "contrast",
      fontSize: 26,
      textColor: "#ffffff",
      secondaryColor: "#fdbc00",
      bgColor: "#000000",
      opacity: 0.96,
      maxLines: 3,
      bilingual: true,
      displayMode: "bilingual",
    },
  },
];

const DEFAULT_CFG: LiveOverlayConfig = {
  preset: "cinema",
  fontSize: 24,
  textColor: "#ffffff",
  secondaryColor: "#cbd5e1",
  bgColor: "#0f0f11",
  opacity: 0.88,
  maxLines: 2,
  bilingual: true,
  displayMode: "bilingual",
  revealMode: "word",
  holdSec: 4.5,
  width: 860,
  x: null,
  y: null,
  clickThrough: false,
  autoHideSec: 6,
};

function computeReadingHoldMs(text: string, baseHoldSec: number): number {
  const base = Math.max(2.0, Math.min(8.0, Number(baseHoldSec || 4.5)));
  const chars = text.trim().replace(/\s+/g, " ").length;
  if (!chars) return Math.round(base * 1000);
  const scale = base / 4.5;
  const raw = (1.8 + chars / 18.0) * scale;
  const lo = Math.max(2.0, base * 0.65);
  const hi = Math.max(7.5, base * 1.55);
  return Math.round(Math.max(lo, Math.min(hi, raw)) * 1000);
}

function stepWordReveal(shown: string[], target: string[], fastCatchup: boolean): string[] {
  if (!target.length) return [];
  if (shown.length === target.length && shown.every((w, i) => w === target[i])) return target;
  let lcp = 0;
  const lim = Math.min(shown.length, target.length);
  while (lcp < lim && shown[lcp] === target[lcp]) lcp++;
  if (lcp === shown.length) {
    const step = fastCatchup && target.length - shown.length > 5 ? 2 : 1;
    return target.slice(0, Math.min(target.length, shown.length + step));
  }
  if (target.length <= shown.length) return target;
  return target.slice(0, Math.max(lcp + 1, Math.min(target.length, shown.length)));
}

interface LiveCaptionsWorkspaceProps {
  sourceLang: string;
  targetLang: string;
  tone: ToneMode;
  useGlossary: boolean;
  catalog: LanguageCatalog | null;
  onDetectedSourceLang: (code: string) => void;
  onOpenSavedSession: (session: TranslationSession) => void;
  onToast: (msg: string, kind?: "ok" | "err" | "info") => void;
}

export function LiveCaptionsWorkspace({
  sourceLang,
  targetLang,
  tone,
  useGlossary,
  catalog,
  onDetectedSourceLang,
  onOpenSavedSession,
  onToast,
}: LiveCaptionsWorkspaceProps) {
  const [devices, setDevices] = useState<LiveAudioDevice[]>([]);
  const [devicesSupported, setDevicesSupported] = useState(true);
  const [devicesReason, setDevicesReason] = useState("");
  const [selectedDevice, setSelectedDevice] = useState("default_loopback");

  const [running, setRunning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [mode, setMode] = useState<"fast" | "stable">("fast");
  const [translateEnabled, setTranslateEnabled] = useState(true);
  const [autoDetectLang, setAutoDetectLang] = useState(false);
  const [openNativeOnStart, setOpenNativeOnStart] = useState(true);

  const [level, setLevel] = useState(0);
  const [statusText, setStatusText] = useState("آماده");
  const [errorText, setErrorText] = useState("");
  const [detectedLang, setDetectedLang] = useState("");
  const [detectedPercent, setDetectedPercent] = useState(0);
  const [partialSrc, setPartialSrc] = useState("");
  const [partialTgt, setPartialTgt] = useState("");
  const [cues, setCues] = useState<Cue[]>([]);
  const [overlayCfg, setOverlayCfg] = useState<LiveOverlayConfig>(DEFAULT_CFG);
  const [pipOpen, setPipOpen] = useState(false);

  // 2-line Roll-up Stage state for 1:1 preview & Chrome PiP (mirrors native overlay)
  const [stagePrev, setStagePrev] = useState<(LiveStageSlot & { expiresAt: number }) | null>(null);
  const [stageActive, setStageActive] = useState<LiveStageSlot | null>(null);
  const [shownActiveWords, setShownActiveWords] = useState<string[]>([]);
  const [prevOpacity, setPrevOpacity] = useState(0);

  const pipWindowRef = useRef<Window | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const holdSecRef = useRef<number>(DEFAULT_CFG.holdSec);
  const revealModeRef = useRef<LiveOverlayConfig["revealMode"]>(DEFAULT_CFG.revealMode);

  useEffect(() => {
    holdSecRef.current = overlayCfg.holdSec;
    revealModeRef.current = overlayCfg.revealMode || "word";
  }, [overlayCfg.holdSec, overlayCfg.revealMode]);

  const applyIncomingStage = (st?: LiveStageState | null) => {
    if (!st) return;
    const now = performance.now();
    if (st.prev && (st.prev.source || st.prev.translated)) {
      const incomingPrev = st.prev;
      setStagePrev((cur) => {
        if (cur && cur.seq === incomingPrev.seq) return cur;
        const holdMs = incomingPrev.holdSec
          ? Math.round(incomingPrev.holdSec * 1000)
          : computeReadingHoldMs(incomingPrev.translated || incomingPrev.source, holdSecRef.current);
        return { ...incomingPrev, expiresAt: now + Math.max(1800, holdMs) };
      });
    } else if (st.prev === null) {
      setStagePrev(null);
    }

    if (st.active) {
      const incomingActive = st.active;
      if (incomingActive.partial && revealModeRef.current === "line") {
        return;
      }
      setStageActive((cur) => {
        if (cur && cur.seq !== incomingActive.seq) {
          setShownActiveWords([]);
        }
        return incomingActive;
      });
    } else if (st.active === null) {
      setStageActive(null);
      setShownActiveWords([]);
    }
  };

  const srcDir = langDir(sourceLang, catalog);
  const tgtDir = langDir(targetLang, catalog);

  // Load audio devices
  const fetchDevices = async () => {
    try {
      const res = await apiJson<{
        supported: boolean;
        reason?: string;
        devices: LiveAudioDevice[];
      }>("/api/live/devices");
      setDevicesSupported(Boolean(res.supported));
      setDevicesReason(res.reason || "");
      setDevices(res.devices || []);
    } catch (err) {
      onToast((err as Error).message, "err");
    }
  };

  useEffect(() => {
    void fetchDevices();
  }, []);

  // Subscribe to real-time SSE stream (/api/live/events)
  useEffect(() => {
    const es = new EventSource("/api/live/events");
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as Record<string, unknown>;
        const t = msg.type;
        if (t === "snapshot") {
          const s = msg as unknown as LiveCaptionsSnapshot;
          setRunning(Boolean(s.running));
          setOverlayOpen(Boolean(s.overlayOpen));
          setMode(s.mode === "stable" ? "stable" : "fast");
          setTranslateEnabled(Boolean(s.translateEnabled));
          setAutoDetectLang(Boolean(s.autoDetectLang));
          if (s.deviceId) setSelectedDevice(s.deviceId);
          setLevel(Number(s.level || 0));
          setStatusText(String(s.statusText || "آماده"));
          setErrorText(String(s.error || ""));
          setDetectedLang(String(s.detectedLang || ""));
          setDetectedPercent(Number(s.detectedPercent || 0));
          setPartialSrc(String(s.partialSource || ""));
          setPartialTgt(String(s.partialTranslated || ""));
          setCues(Array.isArray(s.cues) ? s.cues : []);
          if (s.overlayConfig) setOverlayCfg({ ...DEFAULT_CFG, ...s.overlayConfig });
          if (s.stage) applyIncomingStage(s.stage);
        } else if (t === "level") {
          setLevel(Number(msg.level || 0));
        } else if (t === "status") {
          setRunning(Boolean(msg.running));
          setStatusText(String(msg.statusText || ""));
          setErrorText(String(msg.error || ""));
          if (msg.level !== undefined) setLevel(Number(msg.level || 0));
        } else if (t === "partial") {
          setPartialSrc(String(msg.sourceText || ""));
          setPartialTgt(String(msg.translatedText || ""));
          if (msg.stage) applyIncomingStage(msg.stage as LiveStageState);
        } else if (t === "commit") {
          const cue = msg.cue as Cue | undefined;
          if (cue) {
            setCues((prev) => [...prev.slice(-249), cue]);
          }
          setPartialSrc("");
          setPartialTgt("");
          if (msg.stage) applyIncomingStage(msg.stage as LiveStageState);
        } else if (t === "cleared") {
          setCues([]);
          setPartialSrc("");
          setPartialTgt("");
          setStagePrev(null);
          setStageActive(null);
          setShownActiveWords([]);
        } else if (t === "overlay_state") {
          setOverlayOpen(Boolean(msg.overlayOpen));
        } else if (t === "overlay_config") {
          if (msg.overlayConfig) {
            setOverlayCfg({ ...DEFAULT_CFG, ...(msg.overlayConfig as Partial<LiveOverlayConfig>) });
          }
        } else if (t === "detected_lang") {
          const lang = String(msg.detectedLang || "");
          const pct = Number(msg.detectedPercent || 0);
          setDetectedLang(lang);
          setDetectedPercent(pct);
          if (lang) {
            onDetectedSourceLang(lang);
            const info = findLangInfo(lang, catalog);
            onToast(`زبان گفتار زنده تشخیص داده شد: ${info.faName} (${pct}٪)`, "ok");
          }
        }
      } catch {
        // ignore malformed SSE chunk
      }
    };
    return () => es.close();
  }, [catalog, onDetectedSourceLang, onToast]);

  // Auto-scroll transcript list smoothly when new sentences commit
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [cues.length]);

  // Resolve 2-line Roll-up slots (prev + active + optional bilingual source)
  const displayMode: LiveOverlayConfig["displayMode"] =
    overlayCfg.displayMode || (overlayCfg.bilingual ? "bilingual" : "translated");
  const revealMode: LiveOverlayConfig["revealMode"] = overlayCfg.revealMode || "word";

  const pickSlotText = (slot: { source?: string; translated?: string } | null): string => {
    if (!slot) return "";
    const src = (slot.source || "").trim();
    const tr = (slot.translated || "").trim();
    if (displayMode === "source" || !translateEnabled) return src;
    if (displayMode === "translated") return tr;
    return tr || src;
  };

  const lastCue = cues.length > 0 ? cues[cues.length - 1] : null;
  const effectiveActiveSlot: LiveStageSlot | null =
    stageActive ??
    (lastCue
      ? { source: lastCue.sourceText, translated: lastCue.translatedText, partial: false, seq: lastCue.index }
      : null);

  const targetActiveText = pickSlotText(effectiveActiveSlot);
  const targetActiveWords = targetActiveText ? targetActiveText.split(/\s+/) : [];
  const prevDisplayText = pickSlotText(stagePrev);
  const primaryDir = displayMode === "source" || !translateEnabled ? srcDir : tgtDir;

  // Smooth word-by-word reveal ticker for preview & Chrome PiP
  useEffect(() => {
    if (revealMode === "line" || !targetActiveWords.length) {
      setShownActiveWords(targetActiveWords);
      return;
    }
    const isExactMatch =
      shownActiveWords.length === targetActiveWords.length &&
      shownActiveWords.every((w, i) => w === targetActiveWords[i]);
    if (isExactMatch) return;

    const fastCatchup = !effectiveActiveSlot?.partial;
    const delayMs = fastCatchup ? 38 : 52;
    const timer = window.setTimeout(() => {
      setShownActiveWords((cur) => stepWordReveal(cur, targetActiveWords, fastCatchup));
    }, delayMs);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetActiveText, revealMode, shownActiveWords, effectiveActiveSlot?.partial]);

  // Smooth fade-out countdown for previous rolled-up line
  useEffect(() => {
    if (!stagePrev || !prevDisplayText) {
      setPrevOpacity(0);
      return;
    }
    const updateFade = () => {
      const rem = stagePrev.expiresAt - performance.now();
      if (rem <= 0) {
        setPrevOpacity(0);
        setStagePrev(null);
        return false;
      }
      if (rem < 850) {
        const t = Math.max(0, rem / 850);
        setPrevOpacity(0.74 * t * t);
      } else {
        setPrevOpacity(0.74);
      }
      return true;
    };
    if (!updateFade()) return;
    const id = window.setInterval(() => {
      if (!updateFade()) window.clearInterval(id);
    }, 60);
    return () => window.clearInterval(id);
  }, [stagePrev, prevDisplayText]);

  const displayPrimary = (revealMode === "line" ? targetActiveText : shownActiveWords.join(" ")).trim();
  const activeSourceRaw = (effectiveActiveSlot?.source || "").trim();
  const displaySecondary =
    displayMode === "bilingual" && translateEnabled && activeSourceRaw && activeSourceRaw !== displayPrimary
      ? activeSourceRaw
      : "";

  // Sync live 2-line Roll-up captions & fade style to Chrome Document Picture-in-Picture window
  useEffect(() => {
    const win = pipWindowRef.current;
    if (!win || win.closed) {
      if (pipOpen) setPipOpen(false);
      return;
    }
    const doc = win.document;
    const root = doc.getElementById("pipRoot");
    const prevEl = doc.getElementById("pipPrev");
    const pri = doc.getElementById("pipPrimary");
    const sec = doc.getElementById("pipSecondary");
    if (root) {
      root.style.background = hexToRgba(overlayCfg.bgColor, overlayCfg.opacity);
    }
    if (prevEl) {
      const showPrev = Boolean(prevDisplayText) && prevOpacity > 0.02;
      prevEl.textContent = showPrev ? prevDisplayText : "";
      prevEl.style.display = showPrev ? "block" : "none";
      prevEl.style.opacity = String(prevOpacity.toFixed(2));
      prevEl.style.fontSize = `${Math.max(12, Math.round(overlayCfg.fontSize * 0.84))}px`;
      prevEl.style.color = overlayCfg.textColor;
      prevEl.setAttribute("dir", primaryDir);
    }
    if (pri) {
      pri.textContent = displayPrimary || "در انتظار دریافت گفتار از صدای سیستم...";
      pri.style.fontSize = `${overlayCfg.fontSize}px`;
      pri.style.color = overlayCfg.textColor;
      pri.setAttribute("dir", primaryDir);
    }
    if (sec) {
      sec.textContent = displayMode === "bilingual" && displaySecondary ? displaySecondary : "";
      sec.style.display = sec.textContent ? "block" : "none";
      sec.style.fontSize = `${Math.max(12, Math.round(overlayCfg.fontSize * 0.64))}px`;
      sec.style.color = overlayCfg.secondaryColor;
      sec.setAttribute("dir", srcDir);
    }
  }, [pipOpen, overlayCfg, displayMode, prevDisplayText, prevOpacity, displayPrimary, displaySecondary, primaryDir, srcDir]);

  const openBrowserPip = async () => {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      setPipOpen(false);
      return;
    }
    try {
      const pipApi = (window as unknown as { documentPictureInPicture?: { requestWindow: (opts: { width: number; height: number }) => Promise<Window> } }).documentPictureInPicture;
      let win: Window | null = null;
      if (pipApi && typeof pipApi.requestWindow === "function") {
        win = await pipApi.requestWindow({
          width: Math.min(960, Math.max(460, overlayCfg.width)),
          height: 185,
        });
      } else {
        win = window.open("", "oss_live_pip", `width=${Math.min(960, overlayCfg.width)},height=190,popup=yes`);
      }
      if (!win) {
        onToast("مرورگر بازکردن پنجره شناور را مسدود کرد", "err");
        return;
      }
      pipWindowRef.current = win;
      setPipOpen(true);

      const doc = win.document;
      doc.documentElement.lang = "fa";
      doc.documentElement.dir = "rtl";
      doc.title = "زیرنویس زنده — Offline Subtitle Studio";
      doc.head.innerHTML = `
        <style>
          @font-face { font-family: "VazirmatnFD"; src: url("${window.location.origin}/assets/fonts/Vazirmatn-FD-Bold.ttf") format("truetype"); font-weight: 700; }
          @font-face { font-family: "VazirmatnFD"; src: url("${window.location.origin}/assets/fonts/Vazirmatn-FD-Regular.ttf") format("truetype"); font-weight: 400; }
          html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #0f0f11; overflow: hidden; font-family: "VazirmatnFD", Tahoma, sans-serif; }
          #pipRoot { box-sizing: border-box; width: 100%; height: 100%; padding: 12px 20px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 5px; text-align: center; }
          #pipPrev { font-weight: 400; line-height: 1.4; transition: opacity 120ms linear; }
          #pipPrimary { font-weight: 700; line-height: 1.45; }
          #pipSecondary { font-weight: 400; line-height: 1.35; opacity: 0.92; }
        </style>
      `;
      doc.body.innerHTML = `<div id="pipRoot"><div id="pipPrev"></div><div id="pipPrimary"></div><div id="pipSecondary"></div></div>`;
      win.addEventListener("pagehide", () => {
        pipWindowRef.current = null;
        setPipOpen(false);
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : "خطا در بازکردن پنجره PiP مرورگر", "err");
    }
  };

  const patchOverlayConfig = async (patch: Partial<LiveOverlayConfig>) => {
    setOverlayCfg((prev) => ({ ...prev, ...patch }));
    try {
      await apiJson("/api/live/overlay/config", { method: "PUT", body: patch });
    } catch {
      // keep optimistic UI
    }
  };

  const toggleLive = async () => {
    if (running) {
      try {
        await apiJson("/api/live/stop", { method: "POST", body: { closeOverlay: false } });
        setRunning(false);
      } catch (err) {
        onToast((err as Error).message, "err");
      }
      return;
    }

    setStarting(true);
    try {
      await apiJson("/api/live/start", {
        method: "POST",
        body: {
          sourceLang,
          targetLang,
          deviceId: selectedDevice,
          mode,
          autoDetectLang,
          translateEnabled,
          useGlossary,
          tone,
          openNativeOverlay: openNativeOnStart,
        },
      });
      onToast("شنود و زیرنویس زنده صدای سیستم شروع شد", "ok");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "خطا در شروع زیرنویس زنده", "err");
    } finally {
      setStarting(false);
    }
  };

  return (
    <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 lg:flex-row lg:overflow-hidden">
      {/* Right Column (RTL start): Audio Capture Controller & Overlay Customizer */}
      <aside className="flex shrink-0 flex-col gap-3 overflow-y-auto lg:w-[440px]">
        {/* Primary Live Control Card */}
        <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  running ? "bg-ok ring-4 ring-ok/20" : "bg-ink3"
                }`}
              />
              <h2 className="m-0 text-[14.5px] font-extrabold text-ink1">زیرنویس زنده صدای سیستم</h2>
            </div>
            <span className="text-[11.5px] font-semibold text-ink2">{statusText}</span>
          </div>

          {!devicesSupported && devicesReason && (
            <div className="rounded-lg border border-warn/40 bg-warnsoft px-3 py-2 text-[12px] text-ink1">
              {devicesReason}
            </div>
          )}

          {errorText && (
            <div className="rounded-lg border border-err/40 bg-errsoft px-3 py-2 text-[12px] text-err">
              {errorText}
            </div>
          )}

          {/* Audio Source Picker */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11.5px] text-ink2">
              <label htmlFor="liveDevSel" className="font-semibold">منبع صدای ورودی (WASAPI Loopback / میکروفون)</label>
              <button
                type="button"
                onClick={() => void fetchDevices()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-accenttext hover:underline"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>بروزرسانی</span>
              </button>
            </div>
            <select
              id="liveDevSel"
              value={selectedDevice}
              disabled={running}
              onChange={(e) => setSelectedDevice(e.target.value)}
              className="rounded-lg border border-linestrong bg-input px-2.5 py-2 text-[12px] text-ink1 focus:border-accent focus:outline-none disabled:opacity-55"
            >
              {devices.length === 0 ? (
                <option value="default_loopback">صدای پیش‌فرض سیستم (Loopback)</option>
              ) : (
                devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({Math.round(d.sampleRate / 1000)}kHz)
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Live Audio VU Meter */}
          <div className="flex items-center gap-2.5 rounded-lg border border-line bg-input px-3 py-2">
            <Volume2 className={`h-4 w-4 shrink-0 ${level > 5 ? "text-ok" : "text-ink3"}`} aria-hidden="true" />
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-raised">
              <div
                className="prog-fill-scale h-full w-full rounded-full"
                style={{
                  transform: `scaleX(${Math.max(0.01, Math.min(1, level / 100))})`,
                  background: level > 82 ? "var(--warn)" : "var(--ok)",
                }}
              />
            </div>
            <span className="mono w-8 text-end text-[11px] font-bold text-ink3">{level}%</span>
          </div>

          {/* Latency Mode & Auto-Detect Controls */}
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-ink2">حالت ترجمه لحظه‌ای</span>
              <div className="inline-flex rounded-lg border border-line bg-raised p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setMode("fast");
                    if (running) void apiJson("/api/live/options", { method: "POST", body: { mode: "fast" } });
                  }}
                  className={`flex-1 rounded-md py-1 text-[11.5px] font-bold ${
                    mode === "fast" ? "bg-accent text-accentink" : "text-ink2 hover:text-ink1"
                  }`}
                >
                  فوق‌سریع
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("stable");
                    if (running) void apiJson("/api/live/options", { method: "POST", body: { mode: "stable" } });
                  }}
                  className={`flex-1 rounded-md py-1 text-[11.5px] font-bold ${
                    mode === "stable" ? "bg-accent text-accentink" : "text-ink2 hover:text-ink1"
                  }`}
                >
                  پایدار
                </button>
              </div>
            </div>

            <div className="flex flex-col justify-end gap-1.5 text-[11.5px]">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink2">
                <input
                  type="checkbox"
                  checked={translateEnabled}
                  onChange={(e) => {
                    setTranslateEnabled(e.target.checked);
                    if (running) {
                      void apiJson("/api/live/options", {
                        method: "POST",
                        body: { translateEnabled: e.target.checked },
                      });
                    }
                  }}
                />
                <span>ترجمه هم‌زمان ({targetLang.toUpperCase()})</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink2">
                <input
                  type="checkbox"
                  checked={autoDetectLang}
                  disabled={running}
                  onChange={(e) => setAutoDetectLang(e.target.checked)}
                />
                <span>تشخیص خودکار زبان (TinyLID)</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink2">
              <input
                type="checkbox"
                checked={openNativeOnStart}
                onChange={(e) => setOpenNativeOnStart(e.target.checked)}
              />
              <span>بازکردن خودکار پنجره شناور ویندوز هنگام شروع</span>
            </label>
            {running && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiJson("/api/live/detect-language", { method: "POST", body: {} });
                  } catch (err) {
                    onToast((err as Error).message, "err");
                  }
                }}
                className="pressable inline-flex items-center gap-1 rounded-md border border-line bg-raised px-2 py-0.5 text-[11px] font-semibold text-accenttext hover:bg-hover"
              >
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                <span>تشخیص زبان الان</span>
              </button>
            )}
          </div>

          {detectedLang && (
            <div className="flex items-center justify-between rounded-lg border border-ok/30 bg-oksoft px-2.5 py-1 text-[11.5px] text-ink1">
              <span>زبان تشخیص‌داده‌شده (TinyLID): <strong>{findLangInfo(detectedLang, catalog).faName}</strong></span>
              <span className="mono font-bold text-ok">{detectedPercent}٪</span>
            </div>
          )}

          {/* Primary Start / Stop CTA */}
          <button
            type="button"
            disabled={starting || !devicesSupported}
            onClick={() => void toggleLive()}
            className={`pressable inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-[13.5px] font-extrabold disabled:opacity-45 ${
              running
                ? "border border-err/50 bg-err text-white hover:opacity-90"
                : "bg-accent text-accentink hover:bg-accenthover"
            }`}
          >
            {running ? (
              <>
                <Square className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>توقف زیرنویس زنده</span>
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>{starting ? "در حال آماده‌سازی مدل‌ها..." : "شروع زیرنویس زنده صدای سیستم"}</span>
              </>
            )}
          </button>

          {/* Overlay Window Launchers + Click-Through Lock */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={async () => {
                try {
                  if (overlayOpen) {
                    await apiJson("/api/live/overlay/close", { method: "POST", body: {} });
                  } else {
                    await apiJson("/api/live/overlay/open", { method: "POST", body: {} });
                  }
                } catch (err) {
                  onToast((err as Error).message, "err");
                }
              }}
              className={`pressable inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-[12px] font-bold ${
                overlayOpen
                  ? "border-accent bg-accentsoft text-accenttext"
                  : "border-linestrong bg-raised text-ink1 hover:bg-hover"
              }`}
            >
              <AppWindow className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{overlayOpen ? "بستن شناور ویندوز" : "پنجره شناور ویندوز"}</span>
            </button>

            <button
              type="button"
              onClick={() => void openBrowserPip()}
              className={`pressable inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-[12px] font-bold ${
                pipOpen
                  ? "border-accent bg-accentsoft text-accenttext"
                  : "border-linestrong bg-raised text-ink1 hover:bg-hover"
              }`}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{pipOpen ? "بستن شناور مرورگر" : "شناور مرورگر (PiP)"}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void patchOverlayConfig({ clickThrough: !overlayCfg.clickThrough })}
            className={`pressable inline-flex w-full items-center justify-between rounded-lg border px-3 py-1.5 text-[12px] font-semibold ${
              overlayCfg.clickThrough
                ? "border-gold/50 bg-goldsoft text-ink1"
                : "border-line bg-raised/70 text-ink2 hover:text-ink1"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              {overlayCfg.clickThrough ? (
                <Lock className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
              ) : (
                <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {overlayCfg.clickThrough
                  ? "قفل عبور کلیک فعال است (کلیک به یوتیوب می‌رسد)"
                  : "قفل عبور کلیک غیرفعال (پنجره قابل جابه‌جایی)"}
              </span>
            </span>
            <kbd className="mono rounded border border-linestrong bg-surface px-1.5 py-0.5 text-[10px]">
              Ctrl+Shift+L
            </kbd>
          </button>
        </section>

        {/* Floating Overlay Personalization Card */}
        <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <h3 className="m-0 text-[13.5px] font-extrabold text-ink1">شخصی‌سازی پنجره شناور</h3>
            <button
              type="button"
              onClick={() => void patchOverlayConfig({ x: null, y: null })}
              title="برگرداندن موقعیت پنجره شناور به وسط پایین صفحه"
              className="pressable inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold text-ink3 hover:bg-raised hover:text-ink1"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>ریست موقعیت</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {OVERLAY_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => void patchOverlayConfig(p.config)}
                className={`pressable rounded-lg border px-2.5 py-1.5 text-[12px] font-bold ${
                  overlayCfg.preset === p.id
                    ? "border-accent bg-accentsoft text-ink1"
                    : "border-line bg-raised/60 text-ink2 hover:text-ink1"
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 text-[11.5px] text-ink2">
            <label className="flex flex-col gap-1">
              <span className="flex justify-between">
                <span>اندازه فونت</span>
                <span className="mono text-ink1">{overlayCfg.fontSize}px</span>
              </span>
              <input
                type="range"
                min={14}
                max={44}
                step={1}
                value={overlayCfg.fontSize}
                onChange={(e) =>
                  void patchOverlayConfig({ preset: "custom", fontSize: Number(e.target.value) })
                }
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="flex justify-between">
                <span>شفافیت کادر</span>
                <span className="mono text-ink1">{Math.round(overlayCfg.opacity * 100)}%</span>
              </span>
              <input
                type="range"
                min={0.25}
                max={1}
                step={0.05}
                value={overlayCfg.opacity}
                onChange={(e) =>
                  void patchOverlayConfig({ preset: "custom", opacity: Number(e.target.value) })
                }
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="flex justify-between">
                <span>عرض کادر</span>
                <span className="mono text-ink1">{overlayCfg.width}px</span>
              </span>
              <input
                type="range"
                min={460}
                max={1360}
                step={20}
                value={overlayCfg.width}
                onChange={(e) => void patchOverlayConfig({ width: Number(e.target.value) })}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span>مخفی‌شدن در سکوت</span>
              <select
                value={String(overlayCfg.autoHideSec)}
                onChange={(e) => void patchOverlayConfig({ autoHideSec: Number(e.target.value) })}
                className="rounded-lg border border-linestrong bg-input px-2 py-1 text-[11.5px]"
              >
                <option value="0">هرگز مخفی نشود</option>
                <option value="4">پس از ۴ ثانیه</option>
                <option value="6">پس از ۶ ثانیه</option>
                <option value="10">پس از ۱۰ ثانیه</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2 text-[11px] text-ink2">
            <label className="flex items-center justify-between rounded-lg border border-line bg-raised/60 px-2 py-1.5">
              <span>متن</span>
              <input
                type="color"
                value={overlayCfg.textColor}
                onChange={(e) => void patchOverlayConfig({ preset: "custom", textColor: e.target.value })}
                className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
              />
            </label>
            <label className="flex items-center justify-between rounded-lg border border-line bg-raised/60 px-2 py-1.5">
              <span>خط دوم</span>
              <input
                type="color"
                value={overlayCfg.secondaryColor}
                onChange={(e) => void patchOverlayConfig({ preset: "custom", secondaryColor: e.target.value })}
                className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
              />
            </label>
            <label className="flex items-center justify-between rounded-lg border border-line bg-raised/60 px-2 py-1.5">
              <span>کادر</span>
              <input
                type="color"
                value={overlayCfg.bgColor}
                onChange={(e) => void patchOverlayConfig({ preset: "custom", bgColor: e.target.value })}
                className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
              />
            </label>
          </div>

          <div className="flex flex-col gap-2 text-[11.5px] text-ink2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">حالت نمایش متن:</span>
              <div className="inline-flex rounded-lg border border-line bg-raised p-0.5">
                {(
                  [
                    { id: "translated", label: "فقط ترجمه" },
                    { id: "bilingual", label: "دوزبانه" },
                    { id: "source", label: "فقط اصلی" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      void patchOverlayConfig({
                        displayMode: opt.id,
                        bilingual: opt.id === "bilingual",
                      })
                    }
                    className={`rounded-md px-2.5 py-1 text-[11.5px] font-bold transition-colors ${
                      displayMode === opt.id
                        ? "bg-accent text-accentink"
                        : "text-ink2 hover:text-ink1"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">سبک ریتم نمایش:</span>
              <div className="inline-flex rounded-lg border border-line bg-raised p-0.5">
                {(
                  [
                    { id: "word", label: "کلمه‌به‌کلمه" },
                    { id: "line", label: "خط‌به‌خط" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void patchOverlayConfig({ revealMode: opt.id })}
                    className={`rounded-md px-2.5 py-1 text-[11.5px] font-bold transition-colors ${
                      revealMode === opt.id
                        ? "bg-accent text-accentink"
                        : "text-ink2 hover:text-ink1"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-1">
              <span className="flex justify-between">
                <span className="font-semibold">فرصت خواندن خط قبلی (هوشمند)</span>
                <span className="mono text-ink1">{Number(overlayCfg.holdSec || 4.5).toFixed(1)}s</span>
              </span>
              <input
                type="range"
                min={2}
                max={8}
                step={0.5}
                value={overlayCfg.holdSec ?? 4.5}
                onChange={(e) => void patchOverlayConfig({ holdSec: Number(e.target.value) })}
              />
            </label>

            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">حداکثر خط قابل نمایش:</span>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => void patchOverlayConfig({ maxLines: n })}
                    className={`mono h-6 w-6 rounded border text-[11px] font-bold ${
                      overlayCfg.maxLines === n
                        ? "border-accent bg-accent text-accentink"
                        : "border-line bg-raised text-ink2"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      </aside>

      {/* Left Column (RTL end): 1:1 Live Preview + Real-Time Bilingual Transcript */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface">
        {/* Live 1:1 Overlay Preview Stage */}
        <div className="flex shrink-0 flex-col gap-2 border-b border-line bg-chrome/60 p-4">
          <div className="flex items-center justify-between text-[12px] text-ink3">
            <span className="inline-flex items-center gap-1.5 font-bold text-ink2">
              <Radio className={`h-3.5 w-3.5 ${running ? "text-ok" : "text-ink3"}`} aria-hidden="true" />
              <span>پیش‌نمایش زنده پنجره شناور</span>
            </span>
            <span className="mono text-[11px]">
              {sourceLang.toUpperCase()} → {targetLang.toUpperCase()} · {revealMode === "word" ? "کلمه‌به‌کلمه" : "خط‌به‌خط"} · ماندگاری {Number(overlayCfg.holdSec || 4.5).toFixed(1)}s
            </span>
          </div>

          <div
            className="flex min-h-[124px] w-full flex-col items-center justify-end gap-1.5 rounded-xl border border-linestrong px-5 py-4 text-center transition-colors"
            style={{ backgroundColor: hexToRgba(overlayCfg.bgColor, overlayCfg.opacity) }}
          >
            {prevDisplayText && prevOpacity > 0.02 && (
              <div
                dir={primaryDir}
                style={{
                  color: overlayCfg.textColor,
                  opacity: prevOpacity,
                  fontSize: `${Math.max(12, Math.round(Math.min(34, overlayCfg.fontSize) * 0.84))}px`,
                }}
                className="max-w-full leading-snug transition-opacity duration-150"
              >
                {prevDisplayText}
              </div>
            )}
            <div
              dir={primaryDir}
              style={{
                color: overlayCfg.textColor,
                fontSize: `${Math.min(34, overlayCfg.fontSize)}px`,
              }}
              className="max-w-full font-bold leading-snug"
            >
              {displayPrimary || "ویدیو یا صوتی را در کروم/ویندوز پخش کنید و دکمه «شروع زیرنویس زنده» را بزنید..."}
            </div>
            {displayMode === "bilingual" && displaySecondary && (
              <div
                dir={srcDir}
                style={{
                  color: overlayCfg.secondaryColor,
                  fontSize: `${Math.max(12, Math.round(Math.min(34, overlayCfg.fontSize) * 0.64))}px`,
                }}
                className="max-w-full leading-snug opacity-90"
              >
                {displaySecondary}
              </div>
            )}
          </div>
        </div>

        {/* Transcript Toolbar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <div className="flex items-center gap-2">
            <h3 className="m-0 text-[13.5px] font-extrabold text-ink1">تاریخچه زنده جملات</h3>
            <span className="mono rounded-full border border-line bg-raised px-2 py-0.5 text-[11px] font-bold text-ink2">
              {cues.length} جمله
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!cues.length}
              onClick={async () => {
                try {
                  const res = await apiJson<{ session: TranslationSession }>("/api/live/save-session", {
                    method: "POST",
                    body: {},
                  });
                  onToast("جلسه زیرنویس ساخته شد و در ویرایشگر باز شد", "ok");
                  onOpenSavedSession(res.session);
                } catch (err) {
                  onToast((err as Error).message, "err");
                }
              }}
              className="pressable inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[12px] font-bold text-accentink hover:bg-accenthover disabled:opacity-40"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>باز کردن در ویرایشگر</span>
            </button>

            <a
              href={cues.length ? `/api/live/export.srt?mode=${displayMode}` : undefined}
              download="live_captions.srt"
              aria-disabled={!cues.length}
              className={`pressable inline-flex items-center gap-1 rounded-lg border border-linestrong bg-raised px-2.5 py-1 text-[12px] font-semibold text-ink1 hover:bg-hover ${
                !cues.length ? "pointer-events-none opacity-40" : ""
              }`}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>دانلود SRT</span>
            </a>

            <button
              type="button"
              disabled={!cues.length}
              onClick={async () => {
                const txt = cues.map((c) => c.translatedText || c.sourceText).join("\n");
                try {
                  await navigator.clipboard.writeText(txt);
                  onToast("متن جملات زنده کپی شد", "ok");
                } catch {
                  onToast("دسترسی کلیپ‌بورد در دسترس نیست", "err");
                }
              }}
              className="pressable inline-flex items-center gap-1 rounded-lg border border-linestrong bg-raised px-2.5 py-1 text-[12px] font-semibold text-ink1 hover:bg-hover disabled:opacity-40"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>کپی</span>
            </button>

            <button
              type="button"
              disabled={!cues.length && !partialSrc}
              onClick={async () => {
                await apiJson("/api/live/clear", { method: "POST", body: {} });
              }}
              className="pressable inline-flex items-center gap-1 rounded-lg border border-err/35 bg-errsoft px-2 py-1 text-[12px] font-semibold text-err disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>پاک کردن</span>
            </button>
          </div>
        </div>

        {/* Scrolling Live Transcript List */}
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3.5">
          {!cues.length && !partialSrc ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-ink3">
              <Mic className="h-7 w-7 opacity-60" aria-hidden="true" />
              <div className="text-[13.5px] font-bold text-ink2">هنوز جمله‌ای ثبت نشده است</div>
              <p className="m-0 max-w-[46ch] text-[12px] leading-relaxed">
                روی یوتیوب یا هر ویدیویی در سیستم Play بزنید و اینجا «شروع زیرنویس زنده» را کلیک کنید؛ متن و ترجمه فارسی به‌صورت لحظه‌ای هم اینجا و هم در پنجره شناور روی صفحه نمایش داده می‌شوند.
              </p>
            </div>
          ) : (
            <>
              {cues.map((c) => (
                <div
                  key={c.id}
                  className="flex flex-col gap-1 rounded-xl border border-line bg-canvas px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between text-[11px] text-ink3">
                    <span className="mono font-bold text-accenttext">#{c.index}</span>
                    <span className="mono">
                      {fmtClock(c.start)} → {fmtClock(c.end)}
                    </span>
                  </div>
                  {c.translatedText && (
                    <div dir={tgtDir} className="text-[13.5px] font-semibold text-ink1">
                      {c.translatedText}
                    </div>
                  )}
                  {c.sourceText && c.sourceText !== c.translatedText && (
                    <div dir={srcDir} className="text-[12px] text-ink3">
                      {c.sourceText}
                    </div>
                  )}
                </div>
              ))}

              {partialSrc && (
                <div className="flex flex-col gap-1 rounded-xl border border-accent/45 bg-accentsoft/20 px-3.5 py-2.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-accenttext">
                    <span>در حال دریافت گفتار...</span>
                  </div>
                  {partialTgt && (
                    <div dir={tgtDir} className="text-[13.5px] font-semibold text-ink1">
                      {partialTgt}
                    </div>
                  )}
                  <div dir={srcDir} className="text-[12px] text-ink2">
                    {partialSrc}
                  </div>
                </div>
              )}
              <div ref={transcriptEndRef} />
            </>
          )}
        </div>
      </section>
    </main>
  );
}
