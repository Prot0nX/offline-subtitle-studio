/* Full-Height Virtualized Bilingual Cue Editor with Pro Persian QA, Regex Preview, Multi-Select & Inline Dub Preview */
import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  CheckSquare,
  Combine,
  Languages,
  Loader2,
  Plus,
  Scissors,
  Search,
  SlidersHorizontal,
  Subtitles,
  Trash2,
  Volume2,
  Wand2,
} from "lucide-react";
import type { Cue, LanguageCatalog, QaFilter, TranslationSession } from "@/types";
import {
  computeCueMetrics,
  fmtClock,
  langDir,
  normalizePersianSubtitle,
  splitMidText,
  splitTextAtOffset,
} from "@/lib/persian-qa";

interface CueEditorProps {
  session: TranslationSession;
  catalog: LanguageCatalog | null;
  activeCueIndex: number;
  selectedCueIndex: number | null;
  busy: boolean;
  retranslatingIdx: number | null;
  dubbingCueIdx: number | null;
  onSelectCue: (idx: number) => void;
  onSeekCue: (idx: number) => void;
  onPushUndo: () => void;
  onMutateCues: (updater: (prev: Cue[]) => Cue[], options?: { commitUndo?: boolean }) => void;
  onRetranslateCue: (idx: number) => void;
  onRetranslateIndices: (indices: number[]) => void;
  onRetranslateAll: () => void;
  onPreviewOrDubCue: (idx: number) => void;
  onToast: (msg: string, kind?: "ok" | "err" | "info", action?: { label: string; onClick: () => void }) => void;
}

export function CueEditor({
  session,
  catalog,
  activeCueIndex,
  selectedCueIndex,
  busy,
  retranslatingIdx,
  dubbingCueIdx,
  onSelectCue,
  onSeekCue,
  onPushUndo,
  onMutateCues,
  onRetranslateCue,
  onRetranslateIndices,
  onRetranslateAll,
  onPreviewOrDubCue,
  onToast,
}: CueEditorProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [qaFilter, setQaFilter] = useState<QaFilter>("all");
  const [autoScroll, setAutoScroll] = useState(true);
  const [showBatchTools, setShowBatchTools] = useState(false);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedSet, setSelectedSet] = useState<Set<number>>(new Set());

  // Batch tools state (Regex Find & Replace with live preview + Time Shift)
  const [findVal, setFindVal] = useState("");
  const [replaceVal, setReplaceVal] = useState("");
  const [replaceField, setReplaceField] = useState<"translated" | "source">("translated");
  const [useRegex, setUseRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [shiftDelta, setShiftDelta] = useState("0.0");

  const scrollParentRef = useRef<HTMLDivElement | null>(null);
  const cues = session.cues || [];
  const srcLang = String(session.sourceLang || "en").toLowerCase();
  const tgtLang = String(session.targetLang || "fa").toLowerCase();
  const srcDir = langDir(srcLang, catalog);
  const tgtDir = langDir(tgtLang, catalog);
  const hasRawMedia = Boolean(session.media?.storedFile);

  // Clear multi-select when switching session
  useEffect(() => {
    setSelectedSet(new Set());
    setSearchQuery("");
    setQaFilter("all");
  }, [session.id]);

  const metrics = useMemo(() => computeCueMetrics(cues, tgtLang), [cues, tgtLang]);
  const translatedCount = useMemo(
    () => cues.filter((c) => Boolean(String(c.translatedText || "").trim())).length,
    [cues],
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const out: { cue: Cue; idx: number }[] = [];
    for (let idx = 0; idx < cues.length; idx += 1) {
      const c = cues[idx];
      if (qaFilter === "untranslated" && !metrics.untranslated.has(idx)) continue;
      if (qaFilter === "high_cps" && !metrics.highCps.has(idx)) continue;
      if (qaFilter === "overlap" && !metrics.overlaps.has(idx)) continue;
      if (qaFilter === "duration" && !metrics.badDuration.has(idx)) continue;
      if (qaFilter === "length" && !metrics.tooLongLine.has(idx)) continue;
      if (qaFilter === "persian" && !metrics.persianIssues.has(idx)) continue;
      if (q) {
        const hitSrc = String(c.sourceText || "").toLowerCase().includes(q);
        const hitTgt = String(c.translatedText || "").toLowerCase().includes(q);
        if (!hitSrc && !hitTgt) continue;
      }
      out.push({ cue: c, idx });
    }
    return out;
  }, [cues, metrics, qaFilter, searchQuery]);

  const virtualizer = useVirtualizer({
    count: filteredRows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 126,
    overscan: 6,
  });

  // Smoothly auto-scroll to active playing cue without hijacking active textarea typing
  useEffect(() => {
    if (!autoScroll || activeCueIndex < 0) return;
    const parent = scrollParentRef.current;
    if (parent && parent.contains(document.activeElement)) {
      const tag = document.activeElement?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT") return;
    }
    const pos = filteredRows.findIndex((r) => r.idx === activeCueIndex);
    if (pos >= 0) {
      virtualizer.scrollToIndex(pos, { align: "center", behavior: "smooth" });
    }
  }, [activeCueIndex, autoScroll, filteredRows, virtualizer]);

  // Compile Regex Find & Replace preview safely
  const replacePreview = useMemo(() => {
    if (!findVal) return { regex: null as RegExp | null, error: "", count: 0, samples: [] as { idx: number; before: string; after: string }[] };
    try {
      const flags = caseSensitive ? "g" : "gi";
      const pattern = useRegex
        ? findVal
        : findVal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(pattern, flags);
      const key = replaceField === "source" ? "sourceText" : "translatedText";
      let count = 0;
      const samples: { idx: number; before: string; after: string }[] = [];
      for (let i = 0; i < cues.length; i += 1) {
        const orig = String(cues[i][key] || "");
        const matches = orig.match(re);
        if (matches && matches.length) {
          count += matches.length;
          if (samples.length < 2) {
            samples.push({
              idx: i,
              before: orig,
              after: orig.replace(re, replaceVal),
            });
          }
        }
      }
      return { regex: re, error: "", count, samples };
    } catch (err) {
      return {
        regex: null,
        error: err instanceof Error ? err.message : "الگوی Regex نامعتبر است",
        count: 0,
        samples: [],
      };
    }
  }, [findVal, replaceVal, replaceField, useRegex, caseSensitive, cues]);

  const applyReplace = () => {
    if (!replacePreview.regex || replacePreview.count === 0) {
      onToast(replacePreview.error || "موردی برای جایگزینی پیدا نشد", "err");
      return;
    }
    const re = replacePreview.regex;
    const key = replaceField === "source" ? "sourceText" : "translatedText";
    const totalMatches = replacePreview.count;
    onMutateCues(
      (prev) =>
        prev.map((c) => ({
          ...c,
          [key]: String(c[key] || "").replace(re, replaceVal),
        })),
      { commitUndo: true },
    );
    onToast(`${totalMatches} مورد جایگزین شد (Ctrl+Z برای بازگشت)`, "ok");
  };

  const applyShift = (indices?: Set<number>) => {
    const delta = Number(shiftDelta || 0);
    if (!delta) {
      onToast("مقدار شیفت زمانی نباید صفر باشد", "err");
      return;
    }
    onMutateCues(
      (prev) =>
        prev.map((c, idx) => {
          if (indices && !indices.has(idx)) return c;
          const dur = Math.max(0.1, (Number(c.end) || 0) - (Number(c.start) || 0));
          const ns = Number(Math.max(0, (Number(c.start) || 0) + delta).toFixed(3));
          const ne = Number(Math.max(ns + 0.1, (Number(c.end) || ns + dur) + delta).toFixed(3));
          return { ...c, start: ns, end: ne };
        }),
      { commitUndo: true },
    );
    onToast(
      `زمان ${indices ? `${indices.size} خط انتخاب‌شده` : "تمام خطوط"} به میزان ${delta > 0 ? `+${delta}` : delta} ثانیه جابه‌جا شد`,
      "ok",
    );
  };

  const applyPersianAutoFix = (indices?: Set<number>) => {
    let changed = 0;
    onMutateCues(
      (prev) =>
        prev.map((c, idx) => {
          if (indices && !indices.has(idx)) return c;
          if (!c.translatedText?.trim()) return c;
          const fixed = normalizePersianSubtitle(c.translatedText, true);
          if (fixed !== c.translatedText) {
            changed += 1;
            return { ...c, translatedText: fixed };
          }
          return c;
        }),
      { commitUndo: true },
    );
    onToast(
      changed > 0
        ? `تایپوگرافی و شکست سطر ${changed} خط اصلاح شد (Ctrl+Z برای بازگشت)`
        : "همه خطوط از نظر تایپوگرافی فارسی و طول سطر استاندارد هستند",
      changed > 0 ? "ok" : "info",
    );
  };

  const fixOverlaps = () => {
    let fixed = 0;
    onMutateCues(
      (prev) => {
        const next = prev.map((c) => ({ ...c }));
        for (let i = 0; i < next.length - 1; i += 1) {
          const s = Number(next[i].start) || 0;
          const e = Number(next[i].end) || 0;
          const ns = Number(next[i + 1].start) || 0;
          if (e > ns) {
            const newE = Number(Math.max(s + 0.1, ns - 0.02).toFixed(3));
            next[i].end = newE;
            if (newE >= ns) {
              next[i + 1].start = Number((newE + 0.02).toFixed(3));
              if (next[i + 1].end <= next[i + 1].start) {
                next[i + 1].end = Number((next[i + 1].start + 0.5).toFixed(3));
              }
            }
            fixed += 1;
          }
        }
        return next;
      },
      { commitUndo: true },
    );
    onToast(`${fixed} همپوشانی زمانی اصلاح شد`, "ok");
  };

  const splitCue = (idx: number, cursorOffset?: number) => {
    onMutateCues(
      (prev) => {
        const c = prev[idx];
        if (!c) return prev;
        const s = Number(c.start) || 0;
        const e = Math.max(s + 0.2, Number(c.end) || s + 2);
        const midT = Number(((s + e) / 2).toFixed(3));
        const [sA, sB] = splitMidText(c.sourceText);
        const [tA, tB] =
          cursorOffset !== undefined
            ? splitTextAtOffset(c.translatedText, cursorOffset)
            : splitMidText(c.translatedText);
        const first: Cue = {
          ...c,
          start: s,
          end: Number(Math.max(s + 0.05, midT - 0.01).toFixed(3)),
          sourceText: sA,
          translatedText: tA,
        };
        const second: Cue = {
          ...c,
          start: midT,
          end: e,
          sourceText: sB,
          translatedText: tB,
          dubAudioUrl: undefined,
        };
        const copy = [...prev];
        copy.splice(idx, 1, first, second);
        return copy;
      },
      { commitUndo: true },
    );
  };

  const mergeCue = (idx: number) => {
    if (idx < 0 || idx >= cues.length - 1) return;
    onMutateCues(
      (prev) => {
        const a = prev[idx];
        const b = prev[idx + 1];
        if (!a || !b) return prev;
        const merged: Cue = {
          ...a,
          end: Number(Math.max(Number(a.end) || 0, Number(b.end) || 0).toFixed(3)),
          sourceText: [a.sourceText, b.sourceText].map((x) => x.trim()).filter(Boolean).join(" "),
          translatedText: [a.translatedText, b.translatedText].map((x) => x.trim()).filter(Boolean).join(" "),
          dubAudioUrl: undefined,
        };
        const copy = [...prev];
        copy.splice(idx, 2, merged);
        return copy;
      },
      { commitUndo: true },
    );
  };

  const deleteCues = (indices: Set<number>) => {
    if (!indices.size) return;
    onMutateCues((prev) => prev.filter((_, i) => !indices.has(i)), { commitUndo: true });
    setSelectedSet(new Set());
    onToast(`${indices.size} خط حذف شد (Ctrl+Z برای بازگشت)`, "ok");
  };

  const addCueAtEnd = () => {
    onMutateCues(
      (prev) => {
        const lastEnd = prev.length ? Number(prev[prev.length - 1].end || 0) : 0;
        return [
          ...prev,
          {
            id: `cue_${String(prev.length + 1).padStart(4, "0")}`,
            index: prev.length + 1,
            start: Number((lastEnd + 0.1).toFixed(2)),
            end: Number((lastEnd + 3.1).toFixed(2)),
            sourceText: "",
            translatedText: "",
          },
        ];
      },
      { commitUndo: true },
    );
    window.setTimeout(() => {
      virtualizer.scrollToIndex(filteredRows.length, { align: "end" });
    }, 50);
  };

  const toggleSelectRow = (idx: number) => {
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const focusCueTextarea = (targetIdx: number, field: "src" | "tgt") => {
    const pos = filteredRows.findIndex((r) => r.idx === targetIdx);
    if (pos < 0) return;
    virtualizer.scrollToIndex(pos, { align: "center" });
    window.setTimeout(() => {
      const el = scrollParentRef.current?.querySelector<HTMLTextAreaElement>(
        `[data-cue-${field}="${targetIdx}"]`,
      );
      el?.focus();
    }, 40);
  };

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface">
      {/* Header & Controls */}
      <div className="flex shrink-0 flex-col gap-2.5 border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 className="m-0 text-[14.5px] font-extrabold text-ink1">ویرایشگر خطوط</h2>
            <div className="h-4 w-px bg-linestrong" aria-hidden="true" />
            <span className="text-[12px] text-ink2">
              <span className="mono font-bold text-ink1">
                {translatedCount}/{cues.length}
              </span>{" "}
              ترجمه‌شده
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {cues.length > 0 && tgtLang === "fa" && (
              <button
                type="button"
                onClick={() => applyPersianAutoFix()}
                title="اصلاح یک‌کلیک ی/ک، نیم‌فاصله، علائم نگارشی و شکست استاندارد ۲ سطری (≤۴۲ کاراکتر)"
                className="pressable inline-flex items-center gap-1.5 rounded-lg border border-linestrong bg-raised px-2.5 py-1 text-[12px] font-semibold text-ink1 hover:bg-hover"
              >
                <Wand2 className="h-3.5 w-3.5 text-accenttext" aria-hidden="true" />
                <span>اصلاح تایپوگرافی</span>
              </button>
            )}

            {cues.length > 0 && (
              <button
                type="button"
                onClick={() => setShowBatchTools((v) => !v)}
                aria-expanded={showBatchTools}
                className={`pressable inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-semibold ${
                  showBatchTools
                    ? "border-accent bg-accent text-accentink"
                    : "border-linestrong bg-raised text-ink1 hover:bg-hover"
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>جستجو و شیفت</span>
              </button>
            )}

            {cues.length > 0 && session.inputType === "media" && (
              <button
                type="button"
                disabled={busy}
                onClick={onRetranslateAll}
                className="pressable inline-flex items-center gap-1 rounded-lg border border-linestrong bg-raised px-2.5 py-1 text-[12px] font-semibold text-ink1 hover:bg-hover disabled:opacity-45"
              >
                <Languages className="h-3.5 w-3.5 text-ink2" aria-hidden="true" />
                <span>ترجمه مجدد همه</span>
              </button>
            )}

            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 inset-inline-start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink3"
                aria-hidden="true"
              />
              <input
                id="trCueSearchInput"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجو (Ctrl+F)..."
                aria-label="جستجو در زیرنویس‌ها"
                className="w-[175px] rounded-lg border border-linestrong bg-input py-1 ps-8 pe-2.5 text-[12px] text-ink1 focus:border-accent focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={addCueAtEnd}
              className="pressable inline-flex items-center gap-1 rounded-lg border border-linestrong bg-raised px-2.5 py-1 text-[12px] font-semibold text-ink1 hover:bg-hover"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>افزودن خط</span>
            </button>
          </div>
        </div>

        {/* QA Filter Strip */}
        {cues.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <QaPill active={qaFilter === "all"} onClick={() => setQaFilter("all")} label={`همه (${cues.length})`} />
              <QaPill
                active={qaFilter === "untranslated"}
                tone={metrics.untranslated.size ? "warn" : undefined}
                onClick={() => setQaFilter("untranslated")}
                label={`ترجمه‌نشده (${metrics.untranslated.size})`}
              />
              <QaPill
                active={qaFilter === "high_cps"}
                tone={metrics.highCps.size ? "warn" : undefined}
                onClick={() => setQaFilter("high_cps")}
                label={`سریع CPS>20 (${metrics.highCps.size})`}
              />
              <QaPill
                active={qaFilter === "overlap"}
                tone={metrics.overlaps.size ? "err" : undefined}
                onClick={() => setQaFilter("overlap")}
                label={`همپوشانی (${metrics.overlaps.size})`}
              />
              <QaPill
                active={qaFilter === "length"}
                tone={metrics.tooLongLine.size ? "warn" : undefined}
                onClick={() => setQaFilter("length")}
                label={`طول >42 (${metrics.tooLongLine.size})`}
              />
              <QaPill
                active={qaFilter === "duration"}
                tone={metrics.badDuration.size ? "warn" : undefined}
                onClick={() => setQaFilter("duration")}
                label={`مدت نامناسب (${metrics.badDuration.size})`}
              />
              {tgtLang === "fa" && (
                <QaPill
                  active={qaFilter === "persian"}
                  tone={metrics.persianIssues.size ? "warn" : undefined}
                  onClick={() => setQaFilter("persian")}
                  label={`نگارش فارسی (${metrics.persianIssues.size})`}
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              {metrics.untranslated.size > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRetranslateIndices(Array.from(metrics.untranslated))}
                  className="pressable rounded-md border border-linestrong bg-raised px-2 py-0.5 font-semibold text-accenttext hover:bg-hover disabled:opacity-45"
                >
                  ترجمه خالی‌ها ({metrics.untranslated.size})
                </button>
              )}
              {metrics.overlaps.size > 0 && (
                <button
                  type="button"
                  onClick={fixOverlaps}
                  className="pressable rounded-md border border-err/35 bg-errsoft px-2 py-0.5 font-semibold text-err hover:bg-err/20"
                >
                  رفع همپوشانی‌ها
                </button>
              )}
              {hasRawMedia && (
                <label className="inline-flex cursor-pointer items-center gap-1 text-ink2">
                  <input
                    type="checkbox"
                    checked={autoScroll}
                    onChange={(e) => setAutoScroll(e.target.checked)}
                  />
                  <span>اسکرول خودکار</span>
                </label>
              )}
              <label className="inline-flex cursor-pointer items-center gap-1 text-ink2">
                <input
                  type="checkbox"
                  checked={multiSelectMode}
                  onChange={(e) => {
                    setMultiSelectMode(e.target.checked);
                    if (!e.target.checked) setSelectedSet(new Set());
                  }}
                />
                <span>انتخاب گروهی</span>
              </label>
            </div>
          </div>
        )}

        {/* Contextual Multi-Select Bulk Action Bar */}
        {multiSelectMode && cues.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/35 bg-accentsoft/30 px-3 py-1.5 text-[12px]">
            <div className="flex items-center gap-2">
              <CheckSquare className="h-3.5 w-3.5 text-accenttext" aria-hidden="true" />
              <span className="font-bold text-ink1">{selectedSet.size} خط انتخاب‌شده</span>
              <button
                type="button"
                onClick={() => setSelectedSet(new Set(filteredRows.map((r) => r.idx)))}
                className="text-accenttext hover:underline"
              >
                انتخاب همه ({filteredRows.length})
              </button>
              {selectedSet.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedSet(new Set())}
                  className="text-ink3 hover:text-ink1"
                >
                  پاک کردن انتخاب
                </button>
              )}
            </div>

            {selectedSet.size > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRetranslateIndices(Array.from(selectedSet))}
                  className="pressable rounded-md border border-linestrong bg-surface px-2 py-0.5 font-semibold text-ink1 hover:bg-hover disabled:opacity-45"
                >
                  بازترجمه انتخابی
                </button>
                {tgtLang === "fa" && (
                  <button
                    type="button"
                    onClick={() => applyPersianAutoFix(selectedSet)}
                    className="pressable rounded-md border border-linestrong bg-surface px-2 py-0.5 font-semibold text-ink1 hover:bg-hover"
                  >
                    اصلاح فارسی
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => applyShift(selectedSet)}
                  title="اعمال مقدار شیفت زمانی فعلی روی خطوط انتخاب‌شده"
                  className="pressable rounded-md border border-linestrong bg-surface px-2 py-0.5 font-semibold text-ink1 hover:bg-hover"
                >
                  شیفت ({shiftDelta}s)
                </button>
                <button
                  type="button"
                  onClick={() => deleteCues(selectedSet)}
                  className="pressable rounded-md border border-err/40 bg-errsoft px-2 py-0.5 font-bold text-err hover:bg-err/20"
                >
                  حذف انتخابی
                </button>
              </div>
            )}
          </div>
        )}

        {/* Collapsible Batch Tools (Regex Find & Replace + Live Preview + Time Shift) */}
        {cues.length > 0 && showBatchTools && (
          <div className="flex flex-col gap-2.5 rounded-lg border border-linestrong bg-raised/70 p-3 text-[12px]">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="min-w-[96px] text-ink1">جستجو و جایگزینی:</strong>
              <input
                type="text"
                value={findVal}
                onChange={(e) => setFindVal(e.target.value)}
                placeholder="عبارت جستجو..."
                className="min-w-[130px] flex-1 rounded-md border border-linestrong bg-input px-2.5 py-1 text-[12px] focus:border-accent focus:outline-none"
              />
              <input
                type="text"
                value={replaceVal}
                onChange={(e) => setReplaceVal(e.target.value)}
                placeholder="جایگزین شود با..."
                className="min-w-[130px] flex-1 rounded-md border border-linestrong bg-input px-2.5 py-1 text-[12px] focus:border-accent focus:outline-none"
              />
              <select
                value={replaceField}
                onChange={(e) => setReplaceField(e.target.value as "translated" | "source")}
                className="rounded-md border border-linestrong bg-input px-2 py-1 text-[12px]"
              >
                <option value="translated">در ترجمه</option>
                <option value="source">در مبدأ</option>
              </select>
              <label className="inline-flex cursor-pointer items-center gap-1 text-ink2">
                <input type="checkbox" checked={useRegex} onChange={(e) => setUseRegex(e.target.checked)} />
                <span className="mono">Regex</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1 text-ink2">
                <input
                  type="checkbox"
                  checked={caseSensitive}
                  onChange={(e) => setCaseSensitive(e.target.checked)}
                />
                <span className="mono">Aa</span>
              </label>
              <button
                type="button"
                disabled={!replacePreview.count}
                onClick={applyReplace}
                className="pressable rounded-md bg-accent px-2.5 py-1 font-bold text-accentink hover:bg-accenthover disabled:opacity-45"
              >
                جایگزینی ({replacePreview.count})
              </button>
            </div>

            {findVal && (
              <div className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-[11.5px]">
                {replacePreview.error ? (
                  <span className="text-err">{replacePreview.error}</span>
                ) : replacePreview.samples.length === 0 ? (
                  <span className="text-ink3">موردی یافت نشد.</span>
                ) : (
                  <div className="flex flex-col gap-1">
                    <span className="font-bold text-ink2">
                      پیش‌نمایش زنده ({replacePreview.count} تطابق):
                    </span>
                    {replacePreview.samples.map((s) => (
                      <div key={s.idx} className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="mono font-bold text-accenttext">#{s.idx + 1}</span>
                        <span className="text-err line-through opacity-80">{s.before}</span>
                        <span className="text-ink3">←</span>
                        <span className="font-semibold text-ok">{s.after}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
              <strong className="min-w-[96px] text-ink1">شیفت زمانی:</strong>
              <input
                type="number"
                step="0.1"
                value={shiftDelta}
                onChange={(e) => setShiftDelta(e.target.value)}
                className="mono w-[96px] rounded-md border border-linestrong bg-input px-2 py-1 text-[12px]"
              />
              <span className="text-[11.5px] text-ink3">ثانیه (مثبت = تأخیر، منفی = جلو کشیدن)</span>
              <button
                type="button"
                onClick={() => applyShift()}
                className="pressable ms-auto rounded-md border border-linestrong bg-surface px-2.5 py-1 font-semibold text-ink1 hover:bg-hover"
              >
                اعمال روی همه
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Empty States or Virtualized Cue Viewport */}
      {!cues.length ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-linestrong bg-raised text-ink3">
            <Subtitles className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="text-[15px] font-extrabold text-ink1">
            {session.inputType === "media"
              ? "آمادهٔ استخراج و ترجمهٔ آفلاین"
              : "فایل زیرنویس را بارگذاری کنید"}
          </div>
          <p className="m-0 max-w-[52ch] text-[13px] leading-relaxed text-ink2">
            {session.inputType === "media"
              ? "فایل ویدیو یا صوت را روی پلیر بکشید یا لینک یوتیوب را در تب «ورودی» وارد کنید، سپس «استخراج و ترجمه آفلاین» را بزنید."
              : "فایل SRT، VTT یا ASS را از تب «ورودی» انتخاب کنید تا خطوط آن با زمان‌بندی دقیق و اسکرول روان اینجا باز شوند."}
          </p>
        </div>
      ) : !filteredRows.length ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2.5 p-8 text-center">
          <div className="text-[14px] font-extrabold text-ink1">
            هیچ خط زیرنویسی با این فیلتر یا جستجو پیدا نشد
          </div>
          <button
            type="button"
            onClick={() => {
              setQaFilter("all");
              setSearchQuery("");
            }}
            className="pressable rounded-lg border border-linestrong bg-raised px-3 py-1.5 text-[12.5px] font-semibold text-ink1 hover:bg-hover"
          >
            نمایش همه خطوط
          </button>
        </div>
      ) : (
        <div
          ref={scrollParentRef}
          className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5"
        >
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const item = filteredRows[vRow.index];
              if (!item) return null;
              const { cue, idx } = item;
              const isPlaying = idx === activeCueIndex;
              const isSelected = idx === selectedCueIndex;
              const isChecked = selectedSet.has(idx);
              const cps = metrics.cps[idx] || 0;
              const isHighCps = metrics.highCps.has(idx);
              const isOverlap = metrics.overlaps.has(idx);
              const isBadDur = metrics.badDuration.has(idx);
              const isTooLong = metrics.tooLongLine.has(idx);

              return (
                <div
                  key={cue.id}
                  data-index={vRow.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${vRow.start}px)`,
                  }}
                  className="pb-2.5"
                >
                  <div
                    onClick={() => onSelectCue(idx)}
                    className={`group flex flex-col gap-2 rounded-xl border p-3 transition-colors ${
                      isPlaying
                        ? "border-accent bg-accentsoft/25 shadow-[inset_0_0_0_1px_rgba(19,114,207,0.22)]"
                        : isSelected || isChecked
                          ? "border-accent/60 bg-canvas"
                          : "border-line bg-canvas hover:border-linestrong"
                    }`}
                  >
                    {/* Cue Header Row */}
                    <div className="flex flex-wrap items-center gap-2">
                      {multiSelectMode && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectRow(idx)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`انتخاب خط ${idx + 1}`}
                          className="h-3.5 w-3.5"
                        />
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSeekCue(idx);
                        }}
                        title="پرش به این لحظه در پخش‌کننده"
                        className="pressable mono inline-flex items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-0.5 text-[11.5px] font-semibold text-ink1 hover:border-accent"
                      >
                        <span className={`font-extrabold ${isPlaying ? "text-accenttext" : "text-ink2"}`}>
                          #{idx + 1}
                        </span>
                        <span>
                          {fmtClock(cue.start)} → {fmtClock(cue.end)}
                        </span>
                      </button>

                      {/* Precise Numeric Start/End Inputs */}
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={Number(cue.start || 0).toFixed(2)}
                          aria-label={`زمان شروع خط ${idx + 1}`}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            onMutateCues(
                              (prev) =>
                                prev.map((x, i) =>
                                  i === idx
                                    ? {
                                        ...x,
                                        start: val,
                                        end: x.end <= val ? Number((val + 0.5).toFixed(2)) : x.end,
                                      }
                                    : x,
                                ),
                              { commitUndo: true },
                            );
                          }}
                          className="mono w-[66px] rounded border border-line bg-input px-1.5 py-0.5 text-[11px] text-ink2 focus:border-accent focus:text-ink1 focus:outline-none"
                        />
                        <span className="text-[10.5px] text-ink3">تا</span>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={Number(cue.end || 0).toFixed(2)}
                          aria-label={`زمان پایان خط ${idx + 1}`}
                          onChange={(e) => {
                            const val = Math.max((cue.start || 0) + 0.1, Number(e.target.value) || 0.5);
                            onMutateCues(
                              (prev) => prev.map((x, i) => (i === idx ? { ...x, end: val } : x)),
                              { commitUndo: true },
                            );
                          }}
                          className="mono w-[66px] rounded border border-line bg-input px-1.5 py-0.5 text-[11px] text-ink2 focus:border-accent focus:text-ink1 focus:outline-none"
                        />
                      </div>

                      {/* Telemetry Badges */}
                      <span
                        title="تعداد کاراکتر در ثانیه (استاندارد زیر ۲۰)"
                        className={`mono rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                          isHighCps
                            ? "border-warn/40 bg-warnsoft text-warn"
                            : "border-line bg-raised text-ink3"
                        }`}
                      >
                        {cps} CPS
                      </span>

                      {isOverlap && (
                        <span className="rounded-full border border-err/40 bg-errsoft px-2 py-0.5 text-[10px] font-bold text-err">
                          همپوشانی
                        </span>
                      )}
                      {isBadDur && (
                        <span className="rounded-full border border-warn/40 bg-warnsoft px-2 py-0.5 text-[10px] font-bold text-warn">
                          {metrics.durations[idx]}s
                        </span>
                      )}
                      {isTooLong && (
                        <span className="rounded-full border border-warn/40 bg-warnsoft px-2 py-0.5 text-[10px] font-bold text-warn">
                          سطر طولانی ({metrics.maxLineLens[idx]})
                        </span>
                      )}
                      {cue.dubOverflow && (
                        <span className="rounded-full border border-warn/40 bg-warnsoft px-2 py-0.5 text-[10px] font-bold text-warn">
                          سقف سرعت دوبله ({cue.dubSpeed}×)
                        </span>
                      )}
                      {cue.dubAudioUrl && !cue.dubOverflow && (
                        <span className="rounded border border-ok/30 bg-oksoft px-1.5 py-0.5 text-[10px] font-bold text-ok">
                          دوبله آماده
                        </span>
                      )}

                      {/* Per-Cue Action Strip */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="ms-auto flex items-center gap-1 opacity-75 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
                      >
                        <button
                          type="button"
                          disabled={retranslatingIdx === idx || busy}
                          onClick={() => onRetranslateCue(idx)}
                          title="بازترجمه این خط با TinyTranslate"
                          className="pressable inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-semibold text-ink2 hover:bg-raised hover:text-ink1 disabled:opacity-45"
                        >
                          {retranslatingIdx === idx ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Languages className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span className="hidden xl:inline">بازترجمه</span>
                        </button>

                        {cue.translatedText?.trim() && (
                          <button
                            type="button"
                            disabled={dubbingCueIdx === idx || busy}
                            onClick={() => onPreviewOrDubCue(idx)}
                            title="تولید و پیش‌شنود صدای دوبله این خط"
                            className={`pressable inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-semibold disabled:opacity-45 ${
                              cue.dubAudioUrl
                                ? "border border-accent/25 bg-accentsoft text-accenttext hover:bg-accent/25"
                                : "text-ink2 hover:bg-raised hover:text-ink1"
                            }`}
                          >
                            {dubbingCueIdx === idx ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span className="hidden xl:inline">
                              {cue.dubAudioUrl ? "پخش دوبله" : "تست دوبله"}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => splitCue(idx)}
                          title="تقسیم خط به دو بخش (یا Ctrl+Shift+S روی مکان‌نما)"
                          aria-label="تقسیم خط"
                          className="pressable rounded p-1 text-ink2 hover:bg-raised hover:text-ink1"
                        >
                          <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>

                        {idx + 1 < cues.length && (
                          <button
                            type="button"
                            onClick={() => mergeCue(idx)}
                            title="ادغام با خط بعدی"
                            aria-label="ادغام با خط بعدی"
                            className="pressable rounded p-1 text-ink2 hover:bg-raised hover:text-ink1"
                          >
                            <Combine className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => deleteCues(new Set([idx]))}
                          title="حذف این خط"
                          aria-label="حذف خط"
                          className="pressable rounded p-1 text-err hover:bg-errsoft"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {/* Dual Bilingual Textareas */}
                    <div
                      className="grid grid-cols-1 gap-2.5 md:grid-cols-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <textarea
                        rows={2}
                        dir={srcDir}
                        data-cue-src={idx}
                        value={cue.sourceText || ""}
                        onFocus={() => {
                          onSelectCue(idx);
                          onPushUndo();
                        }}
                        onChange={(e) => {
                          const val = e.target.value;
                          onMutateCues((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, sourceText: val } : x)),
                          );
                        }}
                        onKeyDown={(e) => {
                          if (e.altKey && e.key === "ArrowDown") {
                            e.preventDefault();
                            focusCueTextarea(idx + 1, "src");
                          } else if (e.altKey && e.key === "ArrowUp") {
                            e.preventDefault();
                            focusCueTextarea(idx - 1, "src");
                          }
                        }}
                        placeholder={`متن مبدأ (${srcLang.toUpperCase()})`}
                        className="min-h-[54px] rounded-lg border border-line bg-input px-2.5 py-1.5 text-[13px] leading-relaxed text-ink2 focus:border-accent focus:text-ink1 focus:outline-none"
                      />

                      <textarea
                        rows={2}
                        dir={tgtDir}
                        data-cue-tgt={idx}
                        value={cue.translatedText || ""}
                        onFocus={() => {
                          onSelectCue(idx);
                          onPushUndo();
                        }}
                        onChange={(e) => {
                          const val = e.target.value;
                          onMutateCues((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, translatedText: val, dubAudioUrl: undefined } : x,
                            ),
                          );
                        }}
                        onKeyDown={(e) => {
                          if (e.altKey && e.key === "Enter") {
                            e.preventDefault();
                            const nextIdx = Math.min(cues.length - 1, idx + 1);
                            onSeekCue(nextIdx);
                            focusCueTextarea(nextIdx, "tgt");
                          } else if (e.altKey && e.key === "ArrowDown") {
                            e.preventDefault();
                            focusCueTextarea(idx + 1, "tgt");
                          } else if (e.altKey && e.key === "ArrowUp") {
                            e.preventDefault();
                            focusCueTextarea(idx - 1, "tgt");
                          } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
                            e.preventDefault();
                            splitCue(idx, e.currentTarget.selectionStart);
                            onToast("خط در موقعیت مکان‌نما تقسیم شد", "ok");
                          }
                        }}
                        placeholder={`متن ترجمه (${tgtLang.toUpperCase()}) — Alt+Enter: خط بعدی و پخش`}
                        className={`min-h-[54px] rounded-lg border bg-input px-2.5 py-1.5 text-[13px] leading-relaxed text-ink1 focus:border-accent focus:outline-none ${
                          isPlaying ? "border-accent" : "border-accent/30"
                        }`}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function QaPill({
  active,
  tone,
  label,
  onClick,
}: {
  active: boolean;
  tone?: "warn" | "err";
  label: string;
  onClick: () => void;
}) {
  const cls = active
    ? "border-accent bg-accent text-accentink"
    : tone === "err"
      ? "border-err/45 bg-raised text-err hover:border-err"
      : tone === "warn"
        ? "border-warn/45 bg-raised text-warn hover:border-warn"
        : "border-line bg-raised text-ink2 hover:border-linestrong hover:text-ink1";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`pressable rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${cls}`}
    >
      {label}
    </button>
  );
}
