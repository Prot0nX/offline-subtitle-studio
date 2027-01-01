/* Subtitle QA metrics, Persian typography auto-fix, smart wrapping & cue utilities */
import type { Cue, LanguageCatalog, LanguageEntry } from "@/types";

export const RTL_CODES = new Set(["fa", "ar", "he", "ur", "ps", "ku"]);
export const MAX_LINE_CHARS = 42;
export const MAX_LINES = 2;
export const MIN_CUE_DUR = 0.7;
export const MAX_CUE_DUR = 7.0;
export const MAX_CPS = 20.0;

const ARABIC_CHARS_RE = /[\u064A\u0643\u0629\u0649]/;
const BAD_SPACE_ZWNJ_RE = /(?:^|\s)(ن?می)\s+([آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی]{2,})|([آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی])\s+(ها(?:ی|یی|یم|یت|یش|یمان|یتان|یشان)?|تر(?:ین)?)(?=$|[\s،؛.؟!…,:;)\]])/;

export function fmtClock(sec: number | undefined | null, withMs = false): string {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const ss = withMs
    ? rem.toFixed(3).padStart(6, "0")
    : rem.toFixed(1).padStart(4, "0");
  return h > 0
    ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${ss}`
    : `${String(m).padStart(2, "0")}:${ss}`;
}

export function fmtMb(bytes: number | undefined | null): string {
  const b = Number(bytes) || 0;
  if (b <= 0) return "";
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

export function findLangInfo(code: string | undefined, catalog: LanguageCatalog | null): LanguageEntry {
  const c = String(code || "en").toLowerCase();
  const list = catalog?.languages || [];
  return (
    list.find((l) => l.code === c) || {
      code: c,
      faName: c === "fa" ? "فارسی" : c === "en" ? "انگلیسی" : c.toUpperCase(),
      enName: c.toUpperCase(),
      native: c.toUpperCase(),
      rtl: RTL_CODES.has(c),
      translateInstalled: false,
      asrSupported: false,
      asrInstalled: false,
      asrModel: null,
      asrModels: [],
    }
  );
}

export function langLabel(code: string | undefined, catalog: LanguageCatalog | null): string {
  const info = findLangInfo(code, catalog);
  return `${info.faName} (${info.code.toUpperCase()})`;
}

export function langDir(code: string | undefined, catalog: LanguageCatalog | null): "rtl" | "ltr" {
  const info = findLangInfo(code, catalog);
  return info.rtl || RTL_CODES.has(info.code) ? "rtl" : "ltr";
}

export function stripTags(s: string): string {
  return String(s || "").replace(/<[^>]+>/g, "").trim();
}

export function hasPersianTypographyIssue(text: string): boolean {
  const s = stripTags(text);
  if (!s) return false;
  if (ARABIC_CHARS_RE.test(s)) return true;
  if (BAD_SPACE_ZWNJ_RE.test(s)) return true;
  if (/[ ]{2,}/.test(s)) return true;
  if (/\s+[،؛؟!.]/.test(s)) return true;
  return false;
}

/** Smart balanced wrap into at most 2 readable broadcast lines (<= 42 chars/line when feasible). */
export function smartWrapSubtitle(text: string, maxChars = MAX_LINE_CHARS): string {
  const clean = text.replace(/\r\n?/g, "\n").trim();
  if (!clean) return "";
  const flat = clean.replace(/\s*\n+\s*/g, " ").replace(/[ \t]{2,}/g, " ").trim();
  if (flat.length <= maxChars) return flat;

  const words = flat.split(" ");
  if (words.length < 2) return flat;

  // Find split index that keeps both halves balanced and within maxChars if possible
  const target = flat.length / 2;
  let bestIdx = 1;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let i = 1; i < words.length; i += 1) {
    const left = words.slice(0, i).join(" ");
    const right = words.slice(i).join(" ");
    const over = Math.max(0, left.length - maxChars) + Math.max(0, right.length - maxChars);
    const diff = Math.abs(left.length - target);
    const score = over * 10 + diff;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  const firstLine = words.slice(0, bestIdx).join(" ");
  const secondLine = words.slice(bestIdx).join(" ");
  if (secondLine.length <= maxChars * 1.15) {
    return `${firstLine}\n${secondLine}`;
  }
  return `${firstLine}\n${secondLine}`;
}

/** Normalize Persian subtitle typography (ک/ی, ZWNJ, punctuation spacing, optional 2-line wrap). */
export function normalizePersianSubtitle(text: string, wrapLines = true): string {
  if (!text) return "";
  let out = text
    .replace(/\r\n?/g, "\n")
    .replace(/\u064A/g, "\u06CC") // ي -> ی
    .replace(/\u0643/g, "\u06A9") // ك -> ک
    .replace(/\u0649/g, "\u06CC") // ى -> ی
    .replace(/[\u200E\u200F\u202A-\u202E]/g, "")
    .replace(/\u200C{2,}/g, "\u200C")
    .replace(/[ \t]+\u200C/g, "\u200C")
    .replace(/\u200C[ \t]+/g, "\u200C")
    .replace(/[ \t]{2,}/g, " ");

  // Fix common ZWNJ prefixes (می‌ / نمی‌) and suffixes (‌ها / ‌های / ‌هایی / ‌تر / ‌ترین)
  out = out.replace(
    /(^|[\s،؛(«])(ن?می)[ ]+([آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی]{2,})/g,
    "$1$2\u200C$3",
  );
  out = out.replace(
    /([آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی])[ ]+(ها(?:ی|یی|یم|یت|یش|یمان|یتان|یشان)?|تر(?:ین)?)(?=$|[\s،؛.؟!…,:;)\]])/g,
    "$1\u200C$2",
  );

  // Clean spacing around Persian punctuation
  out = out
    .replace(/[ ]+([،؛؟!.])/g, "$1")
    .replace(/([،؛])([^\s\d»)\]])/g, "$1 $2")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();

  if (wrapLines) {
    out = smartWrapSubtitle(out, MAX_LINE_CHARS);
  }
  return out;
}

export interface CueMetricsResult {
  cps: number[];
  durations: number[];
  maxLineLens: number[];
  lineCounts: number[];
  untranslated: Set<number>;
  highCps: Set<number>;
  overlaps: Set<number>;
  badDuration: Set<number>;
  tooLongLine: Set<number>;
  persianIssues: Set<number>;
}

export function computeCueMetrics(cues: Cue[], targetLang = "fa"): CueMetricsResult {
  const cps: number[] = [];
  const durations: number[] = [];
  const maxLineLens: number[] = [];
  const lineCounts: number[] = [];
  const untranslated = new Set<number>();
  const highCps = new Set<number>();
  const overlaps = new Set<number>();
  const badDuration = new Set<number>();
  const tooLongLine = new Set<number>();
  const persianIssues = new Set<number>();
  const isFa = targetLang.toLowerCase() === "fa";

  for (let i = 0; i < cues.length; i += 1) {
    const c = cues[i];
    const s = Number(c.start) || 0;
    const e = Math.max(s + 0.05, Number(c.end) || s + 0.5);
    const dur = Math.max(0.05, e - s);
    durations.push(Number(dur.toFixed(2)));

    const tgt = String(c.translatedText || "").trim();
    const src = String(c.sourceText || "").trim();
    const rawDisplay = stripTags(tgt || src);
    const flatLen = rawDisplay.replace(/\s+/g, " ").length;
    const val = Number((flatLen / dur).toFixed(1));
    cps.push(val);

    const lines = rawDisplay ? rawDisplay.split(/\r?\n/) : [];
    const maxLen = lines.reduce((acc, l) => Math.max(acc, l.trim().length), 0);
    maxLineLens.push(maxLen);
    lineCounts.push(lines.length);

    if (!tgt) untranslated.add(i);
    if (val > MAX_CPS) highCps.add(i);
    if (i + 1 < cues.length && e > (Number(cues[i + 1].start) || e) + 0.001) overlaps.add(i);
    if (dur < MIN_CUE_DUR || dur > MAX_CUE_DUR) badDuration.add(i);
    if (maxLen > MAX_LINE_CHARS || lines.length > MAX_LINES) tooLongLine.add(i);
    if (isFa && tgt && hasPersianTypographyIssue(tgt)) persianIssues.add(i);
  }

  return {
    cps,
    durations,
    maxLineLens,
    lineCounts,
    untranslated,
    highCps,
    overlaps,
    badDuration,
    tooLongLine,
    persianIssues,
  };
}

export function reindexCues(cues: Cue[]): Cue[] {
  return cues.map((c, i) => ({
    ...c,
    index: i + 1,
    id: `cue_${String(i + 1).padStart(4, "0")}`,
  }));
}

export function splitMidText(text: string): [string, string] {
  const s = String(text || "").trim();
  if (!s) return ["", ""];
  if (s.includes("\n")) {
    const parts = s.split("\n").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const m = Math.floor(parts.length / 2);
      return [parts.slice(0, m).join("\n"), parts.slice(m).join("\n")];
    }
  }
  const words = s.split(/\s+/);
  if (words.length < 2) return [s, ""];
  const m = Math.floor(words.length / 2);
  return [words.slice(0, m).join(" "), words.slice(m).join(" ")];
}

export function splitTextAtOffset(text: string, offset: number): [string, string] {
  const s = String(text || "");
  if (offset <= 0 || offset >= s.length) return splitMidText(s);
  return [s.slice(0, offset).trim(), s.slice(offset).trim()];
}
