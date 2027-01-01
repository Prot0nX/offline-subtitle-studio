/* Hardsub Style Studio Presets — 1:1 synced between live player overlay and server/subtitles.py ASS */
import type { HardsubPresetId, VideoExportConfig } from "@/types";

export interface StylePreset {
  id: Exclude<HardsubPresetId, "custom">;
  name: string;
  desc: string;
  config: Partial<VideoExportConfig>;
}

export const HARDSUB_PRESETS: StylePreset[] = [
  {
    id: "box",
    name: "کادر نیمه‌شفاف",
    desc: "خوانایی مطمئن روی هر پس‌زمینه (پیش‌فرض استودیو)",
    config: {
      preset: "box",
      style: "box",
      fontSize: "medium",
      fontSizePx: 48,
      fontWeight: "bold",
      position: "bottom",
      textColor: "#ffffff",
      secondaryColor: "#dce6f2",
      outlineColor: "#10141a",
      boxColor: "#0c0e12",
      boxOpacity: 0.78,
      outlineWidth: 2,
      shadowDepth: 0,
      marginV: 6,
    },
  },
  {
    id: "cinematic",
    name: "سینمایی (Netflix)",
    desc: "دورخط تمیز با سایه نرم و بدون کادر",
    config: {
      preset: "cinematic",
      style: "outline",
      fontSize: "medium",
      fontSizePx: 50,
      fontWeight: "semibold",
      position: "bottom",
      textColor: "#ffffff",
      secondaryColor: "#d6e0ec",
      outlineColor: "#0b0d10",
      boxColor: "#000000",
      boxOpacity: 0,
      outlineWidth: 3,
      shadowDepth: 2,
      marginV: 7,
    },
  },
  {
    id: "reels",
    name: "ریلز / شورتس",
    desc: "فونت درشت طلایی/زرد با کنتراست بالا در یک‌سوم پایین",
    config: {
      preset: "reels",
      style: "outline",
      fontSize: "large",
      fontSizePx: 62,
      fontWeight: "extrabold",
      position: "bottom",
      textColor: "#ffd43b",
      secondaryColor: "#ffffff",
      outlineColor: "#000000",
      boxColor: "#000000",
      boxOpacity: 0,
      outlineWidth: 4,
      shadowDepth: 2,
      marginV: 14,
    },
  },
  {
    id: "documentary",
    name: "مستند و آموزشی",
    desc: "کادر مات مینیمال با متن روشن خوانا برای ویدیوهای طولانی",
    config: {
      preset: "documentary",
      style: "box",
      fontSize: "small",
      fontSizePx: 40,
      fontWeight: "semibold",
      position: "bottom",
      textColor: "#f8fafc",
      secondaryColor: "#cbd5e1",
      outlineColor: "#0f172a",
      boxColor: "#0f172a",
      boxOpacity: 0.86,
      outlineWidth: 1,
      shadowDepth: 0,
      marginV: 5,
    },
  },
];

export function resolveVideoConfig(raw?: Partial<VideoExportConfig>): VideoExportConfig {
  const base = HARDSUB_PRESETS[0].config;
  const fontSize = raw?.fontSize || "medium";
  const defaultPx = fontSize === "small" ? 40 : fontSize === "large" ? 62 : 48;
  return {
    mode: raw?.mode === "softsub" ? "softsub" : "hardsub",
    track: raw?.track === "bilingual" ? "bilingual" : "translated",
    preset: raw?.preset || (raw?.style === "outline" ? "cinematic" : "box"),
    fontSize,
    fontSizePx: raw?.fontSizePx ?? defaultPx,
    fontWeight: raw?.fontWeight || "bold",
    style: raw?.style === "outline" ? "outline" : "box",
    position: raw?.position || "bottom",
    textColor: raw?.textColor || base.textColor!,
    secondaryColor: raw?.secondaryColor || base.secondaryColor!,
    outlineColor: raw?.outlineColor || base.outlineColor!,
    boxColor: raw?.boxColor || base.boxColor!,
    boxOpacity: raw?.boxOpacity ?? (raw?.style === "outline" ? 0 : base.boxOpacity!),
    outlineWidth: raw?.outlineWidth ?? (raw?.style === "outline" ? 3 : 2),
    shadowDepth: raw?.shadowDepth ?? (raw?.style === "outline" ? 2 : 0),
    marginV: raw?.marginV ?? 6,
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(12, 14, 18, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export function fontWeightNumber(w?: VideoExportConfig["fontWeight"]): number {
  switch (w) {
    case "regular":
      return 400;
    case "semibold":
      return 600;
    case "extrabold":
      return 800;
    default:
      return 700;
  }
}
