/* Core domain types shared between frontend and Python backend */

export type InputType = "media" | "subtitle" | "text";
export type ToneMode = "neutral" | "informal" | "formal";
export type InspectorTab = "input" | "style" | "dub" | "export" | "batch";
export type SettingsTab = "system" | "languages" | "glossary" | "shortcuts";
export type QaFilter = "all" | "untranslated" | "high_cps" | "overlap" | "duration" | "length" | "persian";

export interface Cue {
  id: string;
  index: number;
  start: number;
  end: number;
  sourceText: string;
  translatedText: string;
  dubAudioUrl?: string;
  dubDuration?: number;
  dubSpeed?: number;
  dubOverflow?: boolean;
}

export interface DetectedLangItem {
  code: string;
  faName?: string;
  percent?: number;
  prob?: number;
}

export interface MediaInfo {
  filename?: string;
  storedFile?: string;
  kind?: "video" | "audio";
  sizeBytes?: number;
  duration?: number;
  width?: number;
  height?: number;
  cleaned?: boolean;
  detectedLang?: string;
  detectedPercent?: number;
  detectedTop?: DetectedLangItem[];
}

export type HardsubPresetId = "cinematic" | "reels" | "documentary" | "box" | "custom";

export interface VideoExportConfig {
  mode: "hardsub" | "softsub";
  track: "translated" | "bilingual";
  preset?: HardsubPresetId;
  fontSize: "small" | "medium" | "large";
  fontSizePx?: number;
  fontWeight?: "regular" | "semibold" | "bold" | "extrabold";
  style: "box" | "outline";
  position: "bottom" | "middle" | "top";
  textColor?: string;
  secondaryColor?: string;
  outlineColor?: string;
  boxColor?: string;
  boxOpacity?: number;
  outlineWidth?: number;
  shadowDepth?: number;
  marginV?: number;
}

export interface DubConfig {
  engine: "pokka" | "gemini";
  voice: string;
  profileId?: string;
  originalGain: number;
  maxSpeed: number;
}

export interface SessionOutputs {
  translatedSrt?: string;
  translatedVtt?: string;
  translatedAss?: string;
  bilingualSrt?: string;
  sourceSrt?: string;
  translatedTxt?: string;
  video?: string;
  videoMeta?: { size_mb?: number; mode?: string };
  dubVideo?: string;
  dubAudio?: string;
  dubVoice?: string;
  dubMeta?: { size_mb?: number; cuesDubbed?: number; overflowCues?: number[] };
}

export interface TranslationSession {
  id: string;
  title: string;
  pinned?: boolean;
  inputType: InputType;
  sourceLang: string;
  targetLang: string;
  asrModel?: string;
  beam: number;
  tone: ToneMode;
  preserveHtml?: boolean;
  useGlossary?: boolean;
  sourceText: string;
  translatedText: string;
  cues: Cue[];
  media?: MediaInfo;
  subtitleMeta?: { filename?: string; format?: string };
  videoExportConfig?: VideoExportConfig;
  dubConfig?: DubConfig;
  outputs?: SessionOutputs;
  createdAt?: string;
  updatedAt?: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  pinned?: boolean;
  inputType: InputType;
  sourceLang: string;
  targetLang: string;
  cuesCount: number;
  translatedCount: number;
  hasRawMedia: boolean;
  mediaSizeMb?: number;
  duration?: number;
  updatedAt?: string;
}

export interface LanguageEntry {
  code: string;
  faName: string;
  enName: string;
  native: string;
  rtl?: boolean;
  popular?: boolean;
  translateMb?: number;
  translateInstalled: boolean;
  translateDiskMb?: number;
  asrSupported: boolean;
  asrInstalled: boolean;
  asrModel?: string | null;
  asrModels?: string[];
  asrInstalledModel?: string | null;
  asrMb?: number;
  asrDiskMb?: number;
  asrSharedWith?: string[];
}

export interface LanguageCatalog {
  languages: LanguageEntry[];
  coreReady: boolean;
  vadReady: boolean;
  lidReady: boolean;
}

export interface GlossaryEntry {
  source: string;
  target: string;
  mode: "replace" | "keep";
  caseSensitive?: boolean;
}

export interface SystemSettings {
  threads: number;
  cpuCount: number;
  pokkaDir: string;
  glossary: GlossaryEntry[];
  glossaryPresets?: GlossaryEntry[];
}

export interface StorageBucket {
  size_mb: number;
  files?: number;
}

export interface StorageInfo {
  total_mb: number;
  buckets: {
    translations?: StorageBucket;
    tinyasrModels?: StorageBucket;
    tinytranslateModels?: StorageBucket;
    [k: string]: StorageBucket | undefined;
  };
}

export interface VoiceOption {
  id: string;
  name?: string;
}

export interface GeminiKeyInfo {
  id: string;
  label?: string;
  masked?: string;
}

export interface TtsInfo {
  profiles?: { id: string; name: string }[];
  pokka_voices?: VoiceOption[];
  gemini?: {
    voices?: VoiceOption[];
    keys?: GeminiKeyInfo[];
  };
}

export interface StudioStatus {
  ffmpeg: boolean;
  ytdlp: boolean;
  glossaryCount?: number;
  settings?: SystemSettings;
  pokka?: { available?: boolean };
  tinyasr?: {
    models_ready?: boolean;
    lid_ready?: boolean;
    installed_models?: string[];
    model_ready?: Record<string, boolean>;
  };
  tinytranslate?: {
    binary_ready?: boolean;
    models_ready?: boolean;
    installed_langs?: string[];
    pair_ready?: Record<string, boolean>;
  };
}

export interface JobUpdate {
  id?: string;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  progress?: number;
  stage?: string;
  eta_s?: number | null;
  error?: string;
  result?: unknown;
}

export interface WaveformData {
  duration: number;
  buckets: number;
  peaks: number[];
}

export interface BatchQueueItem {
  id: string;
  label: string;
  kind: "file" | "url";
  sessionId?: string;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  progress: number;
  stage: string;
  error?: string;
}

export interface BatchQueueState {
  running: boolean;
  items: BatchQueueItem[];
}

export interface LiveAudioDevice {
  id: string;
  index: number;
  name: string;
  rawName: string;
  kind: "loopback" | "mic";
  sampleRate: number;
  channels: number;
  isDefault?: boolean;
}

export interface LiveStageSlot {
  source: string;
  translated: string;
  partial?: boolean;
  holdSec?: number;
  seq: number;
}

export interface LiveStageState {
  prev: LiveStageSlot | null;
  active: LiveStageSlot | null;
}

export interface LiveOverlayConfig {
  preset: "cinema" | "reels" | "minimal" | "contrast" | "custom";
  fontSize: number;
  textColor: string;
  secondaryColor: string;
  bgColor: string;
  opacity: number;
  maxLines: number;
  bilingual: boolean;
  displayMode: "bilingual" | "translated" | "source";
  revealMode: "word" | "line";
  holdSec: number;
  width: number;
  x?: number | null;
  y?: number | null;
  clickThrough: boolean;
  autoHideSec: number;
}

export interface LiveCaptionsSnapshot {
  running: boolean;
  overlayOpen: boolean;
  sourceLang: string;
  targetLang: string;
  deviceId: string;
  mode: "fast" | "stable";
  autoDetectLang: boolean;
  translateEnabled: boolean;
  useGlossary: boolean;
  tone: ToneMode;
  level: number;
  statusText: string;
  error: string;
  detectedLang: string;
  detectedPercent: number;
  partialSource: string;
  partialTranslated: string;
  stage?: LiveStageState;
  cues: Cue[];
  totalCues: number;
  overlayConfig: LiveOverlayConfig;
}
