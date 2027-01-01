/* Dedicated Pro Offline Translate, Subtitle, YouTube Import & Auto-Dubbing Workspace */
import { apiJson, sessionDownloadUrl, subscribeJob, uploadBinaryWithProgress } from "./api.js";

const PAGE_SIZE = 50;

function esc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtClock(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const ss = rem.toFixed(1).padStart(4, "0");
  return h > 0 ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${ss}` : `${String(m).padStart(2, "0")}:${ss}`;
}

function fmtMb(bytes) {
  const b = Number(bytes) || 0;
  if (b <= 0) return "";
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

const RTL_CODES = new Set(["fa", "ar", "he", "ur", "ps", "ku"]);

function findLangInfo(code, catalog) {
  const c = String(code || "en").toLowerCase();
  const list = (catalog && catalog.languages) || [];
  return list.find((l) => l.code === c) || {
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
  };
}

function langLabel(code, catalog = null) {
  const info = findLangInfo(code, catalog);
  return `${info.faName} (${info.code.toUpperCase()})`;
}

function langDir(code, catalog = null) {
  const info = findLangInfo(code, catalog);
  return info.rtl || RTL_CODES.has(info.code) ? "rtl" : "ltr";
}

function renderLangOptionsHtml(selectedCode, catalog) {
  const list = (catalog && catalog.languages) || [
    { code: "fa", faName: "فارسی", translateInstalled: true, asrInstalled: true },
    { code: "en", faName: "انگلیسی", translateInstalled: true, asrInstalled: true },
  ];
  const installed = list.filter((l) => l.translateInstalled);
  const others = list.filter((l) => !l.translateInstalled);
  const opt = (l) =>
    `<option value="${esc(l.code)}" ${l.code === selectedCode ? "selected" : ""}>${esc(l.faName)} (${esc(l.code.toUpperCase())})</option>`;
  let html = "";
  if (installed.length) {
    html += `<optgroup label="زبان‌های نصب‌شده (${installed.length})">${installed.map(opt).join("")}</optgroup>`;
  }
  if (others.length) {
    html += `<optgroup label="سایر زبان‌ها (نیاز به نصب)">${others.map(opt).join("")}</optgroup>`;
  }
  return html;
}

function stripTags(s) {
  return String(s || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function computeCueMetrics(cues) {
  const cps = [];
  const untranslated = new Set();
  const highCps = new Set();
  const overlaps = new Set();
  for (let i = 0; i < cues.length; i += 1) {
    const c = cues[i];
    const s = Number(c.start) || 0;
    const e = Math.max(s + 0.1, Number(c.end) || s + 0.5);
    const dur = Math.max(0.1, e - s);
    const tgt = String(c.translatedText || "").trim();
    const src = String(c.sourceText || "").trim();
    const txt = stripTags(tgt || src);
    const val = Number((txt.length / dur).toFixed(1));
    cps.push(val);
    if (src && !tgt) untranslated.add(i);
    if (val > 20.0) highCps.add(i);
    if (i + 1 < cues.length && e > (Number(cues[i + 1].start) || e) + 0.001) overlaps.add(i);
  }
  return { cps, untranslated, highCps, overlaps };
}

function reindexCues(cues) {
  cues.forEach((c, i) => {
    c.index = i + 1;
    c.id = `cue_${String(i + 1).padStart(4, "0")}`;
  });
}

function splitMidText(text) {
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

let activeCueQuery = "";
let activeQaFilter = "all"; // all | untranslated | high_cps | overlap
let currentPage = 1;
let autoScrollEnabled = true;
let showBatchTools = false;
let activeJobId = null;

export function resetTranslateViewState() {
  activeCueQuery = "";
  activeQaFilter = "all";
  currentPage = 1;
}

export function renderTranslateWorkspace(container, ctx) {
  const sess = ctx.translation;
  if (!sess) {
    container.innerHTML = `<div class="section"><p class="section-desc">در حال بارگذاری فضای ترجمه...</p></div>`;
    return;
  }

  const itype = sess.inputType || "media";
  const catalog = ctx.catalog || { languages: [] };
  const srcLang = String(sess.sourceLang || "en").toLowerCase();
  const tgtLang = String(sess.targetLang || (srcLang === "fa" ? "en" : "fa")).toLowerCase();
  const srcInfo = findLangInfo(srcLang, catalog);
  const tgtInfo = findLangInfo(tgtLang, catalog);
  const cues = sess.cues || [];
  const media = sess.media || {};
  const hasRawMedia = Boolean(media.storedFile);
  const isVideo = hasRawMedia && media.kind === "video";
  const mediaUrl = hasRawMedia ? `/tfiles/${encodeURIComponent(sess.id)}/${encodeURIComponent(media.storedFile)}` : "";
  const vcfg = sess.videoExportConfig || { mode: "hardsub", track: "translated", fontSize: "medium", style: "box", position: "bottom" };
  const defaultDubEng = (tgtLang === "fa" || tgtLang === "en") ? "pokka" : "gemini";
  const dcfg = sess.dubConfig || { engine: defaultDubEng, voice: defaultDubEng === "gemini" ? "Sadaltager" : tgtLang, profileId: "builtin-dub", originalGain: 0.15, maxSpeed: 1.35 };
  const outputs = sess.outputs || {};
  const trStatus = ctx.status?.tinytranslate || {};
  const asrStatus = ctx.status?.tinyasr || {};
  const pairKey = `${srcLang}->${tgtLang}`;
  const trReady = Boolean((trStatus.pair_ready || {})[pairKey]);
  const missingTrLangs = [srcLang, tgtLang].filter((c) => !(trStatus.installed_langs || []).includes(c));
  const asrSupported = Boolean(srcInfo.asrSupported);
  const neededAsrModel = srcInfo.asrInstalledModel || srcInfo.asrModel || "";
  const asrReady = Boolean(srcInfo.asrInstalled && neededAsrModel && (asrStatus.model_ready || {})[neededAsrModel]);
  const hasFfmpeg = Boolean(ctx.status?.ffmpeg);
  const hasYtdlp = Boolean(ctx.status?.ytdlp);
  const glossaryCount = Number((ctx.status?.settings?.glossary || []).length || ctx.status?.glossaryCount || 0);

  const missingModelBanners = [];
  const needsInstallForAction = !trReady || (itype === "media" && asrSupported && !asrReady);
  if (needsInstallForAction) {
    const missingParts = [];
    if (itype === "media" && asrSupported && !asrReady) {
      missingParts.push(`مدل گفتار ${srcInfo.faName} (${neededAsrModel} · ~${srcInfo.asrMb}MB)`);
    }
    if (!trReady) {
      const names = missingTrLangs.map((c) => findLangInfo(c, catalog).faName).join(" و ");
      missingParts.push(`مدل ترجمه ${names || pairKey}`);
    }
    missingModelBanners.push(`
      <div class="banner warn">
        <div>
          <strong>برای ادامه با «${esc(srcInfo.faName)} ← ${esc(tgtInfo.faName)}»، نصب این مدل‌ها لازم است:</strong>
          <div style="font-size:12.5px;color:var(--ink-2);margin-top:2px;">${esc(missingParts.join(" + "))} — پس از یک‌بار دانلود، کاملاً آفلاین اجرا می‌شوند.</div>
        </div>
        <div class="row" style="gap:6px;">
          <button type="button" class="btn sm primary" id="trQuickInstallNeededBtn">
            ${itype === "media" && hasRawMedia ? `نصب مدل‌های ${esc(srcInfo.faName)} و شروع استخراج` : `نصب خودکار مدل‌های موردنیاز`}
          </button>
          <button type="button" class="btn sm ghost" id="trOpenLangMgrBtn">مدیریت زبان‌ها</button>
        </div>
      </div>
    `);
  } else if (itype === "media" && !asrSupported) {
    missingModelBanners.push(`
      <div class="banner warn">
        <div>
          <strong>زبان «${esc(srcInfo.faName)} (${esc(srcLang)})» در TinyASR مدل گفتار ندارد.</strong>
          <div style="font-size:12.5px;color:var(--ink-2);margin-top:2px;">می‌توانید فایل زیرنویس SRT/VTT یا متن این زبان را به‌صورت آفلاین ترجمه کنید.</div>
        </div>
      </div>
    `);
  }

  container.innerHTML = `
    <div class="translate-container">
      <!-- STICKY TOP COMMAND BAR -->
      <section class="section tr-command-bar" id="trCommandBar">
        <div class="tr-toolbar">
          <div class="segmented" role="tablist" aria-label="نوع ورودی ترجمه">
            <button type="button" class="seg-btn ${itype === "media" ? "active" : ""}" data-tr-input="media">
              <svg class="ico" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><polygon points="10 9 15 12 10 15 10 9"/></svg>
              <span>ویدیو / صوت</span>
            </button>
            <button type="button" class="seg-btn ${itype === "subtitle" ? "active" : ""}" data-tr-input="subtitle">
              <svg class="ico" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 13h4M13 13h4M7 16h10"/></svg>
              <span>فایل زیرنویس</span>
            </button>
            <button type="button" class="seg-btn ${itype === "text" ? "active" : ""}" data-tr-input="text">
              <svg class="ico" viewBox="0 0 24 24"><path d="M4 6h16M4 12h12M4 18h14"/></svg>
              <span>متن خام</span>
            </button>
          </div>

          <div class="tr-lang-bar">
            <select id="trSourceLangSel" class="select lang-select" aria-label="زبان مبدأ">
              ${renderLangOptionsHtml(srcLang, catalog)}
            </select>
            <button type="button" class="btn icon-only sm" id="trSwapLangBtn" title="جابه‌جایی زبان مبدأ و مقصد" aria-label="جابه‌جایی زبان مبدأ و مقصد">
              <svg class="ico" viewBox="0 0 24 24"><path d="M7 16l-4-4 4-4M3 12h18M17 8l4 4-4 4"/></svg>
            </button>
            <select id="trTargetLangSel" class="select lang-select" aria-label="زبان مقصد">
              ${renderLangOptionsHtml(tgtLang, catalog)}
            </select>
            <button type="button" class="btn ghost sm" id="trManageLangsBtn" title="دانلود یا حذف مدل‌های ۸۲ زبان">+ زبان‌ها</button>
          </div>

          <div class="tr-controls-inline">
            <select id="trBeamSel" class="select tr-compact-sel" aria-label="کیفیت ترجمه">
              <option value="4" ${Number(sess.beam) === 4 ? "selected" : ""}>کیفیت دقیق (Beam 4)</option>
              <option value="2" ${Number(sess.beam) === 2 ? "selected" : ""}>متعادل (Beam 2)</option>
              <option value="1" ${Number(sess.beam) === 1 ? "selected" : ""}>سریع (Greedy)</option>
            </select>
            <select id="trToneSel" class="select tr-compact-sel" aria-label="لحن ترجمه">
              <option value="neutral" ${sess.tone === "neutral" || !sess.tone ? "selected" : ""}>لحن عادی</option>
              <option value="informal" ${sess.tone === "informal" ? "selected" : ""}>محاوره‌ای</option>
              <option value="formal" ${sess.tone === "formal" ? "selected" : ""}>رسمی</option>
            </select>
            ${itype === "media" && srcInfo.asrModels && srcInfo.asrModels.length > 1 ? `
              <select id="trAsrModelSel" class="select tr-compact-sel" aria-label="مدل استخراج صوت TinyASR">
                ${srcInfo.asrModels.map((mk) => `<option value="${esc(mk)}" ${(sess.asrModel || neededAsrModel) === mk ? "selected" : ""}>ASR: ${esc(mk)}</option>`).join("")}
              </select>
            ` : ""}
            <label class="row tr-check-label" title="حفظ تگ‌های ساده زیرنویس مثل ایتالیک و بولد">
              <input type="checkbox" id="trHtmlChk" ${sess.preserveHtml !== false ? "checked" : ""} />
              <span>حفظ تگ‌ها</span>
            </label>
            <label class="row tr-check-label" title="قفل کردن نام برندها و اصطلاحات واژه‌نامه هنگام ترجمه">
              <input type="checkbox" id="trGlossaryChk" ${sess.useGlossary !== false ? "checked" : ""} />
              <button type="button" class="tr-link-btn" id="trOpenGlossaryBtn">واژه‌نامه (${glossaryCount})</button>
            </label>
            <button type="button" class="btn sm danger" id="trResetAllBtn" title="حذف کامل فایل رسانه، تمام خطوط زیرنویس، ترجمه‌ها و خروجی‌های این جلسه">
              <svg class="ico" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/></svg>
              <span>پاک‌سازی کامل</span>
            </button>
          </div>
        </div>

        ${missingModelBanners.join("")}

        <div id="trProgWrap" class="prog-box" style="display:none;">
          <div class="row-between">
            <span id="trProgStage" style="font-size:13px;font-weight:600;"></span>
            <div class="row">
              <span class="mono" id="trProgMeta" style="font-size:12px;color:var(--ink-3);"></span>
              <button type="button" class="btn sm danger" id="trCancelJobBtn">لغو</button>
            </div>
          </div>
          <div class="prog-track"><div class="prog-fill" id="trProgFill"></div></div>
        </div>
      </section>

      ${itype === "text"
        ? renderTextModeHtml(sess, srcLang, tgtLang, outputs, catalog)
        : renderMediaSubModeHtml(sess, ctx, itype, srcLang, tgtLang, cues, media, hasRawMedia, isVideo, mediaUrl, vcfg, dcfg, outputs, hasFfmpeg, hasYtdlp, catalog)}
    </div>
  `;

  bindTopToolbarEvents(container, ctx, sess, { srcLang, tgtLang, missingTrLangs, asrSupported, asrReady, neededAsrModel, hasRawMedia, itype });
  if (itype === "text") {
    bindTextModeEvents(container, ctx, sess);
  } else {
    bindMediaSubModeEvents(container, ctx, sess, isVideo);
  }
}

function renderTextModeHtml(sess, srcLang, tgtLang, outputs, catalog) {
  const srcText = String(sess.sourceText || "");
  const trText = String(sess.translatedText || "");
  const srcLines = srcText.trim() ? srcText.trim().split(/\r?\n/).filter(Boolean).length : 0;

  return `
    <section class="section">
      <div class="tr-text-grid">
        <div class="field">
          <label for="trSourceTextArea">
            <span>متن مبدأ (${esc(langLabel(srcLang, catalog))})</span>
            <span class="row">
              <span style="font-size:11.5px;color:var(--ink-3);"><span class="mono">${srcText.length}</span> کاراکتر · <span class="mono">${srcLines}</span> خط</span>
              <button type="button" class="btn ghost sm" id="trAutoDetectBtn">تشخیص خودکار زبان</button>
            </span>
          </label>
          <textarea
            id="trSourceTextArea"
            class="textarea tr-dual-textarea"
            dir="${langDir(srcLang, catalog)}"
            placeholder="متن مبدأ را اینجا وارد یا پیست کنید..."
          >${esc(srcText)}</textarea>
        </div>

        <div class="field">
          <label for="trTargetTextArea">
            <span>متن ترجمه‌شده (${esc(langLabel(tgtLang, catalog))})</span>
            <span class="row">
              <button type="button" class="btn ghost sm" id="trCopyPlainBtn" ${trText.trim() ? "" : "disabled"}>کپی ترجمه</button>
              ${outputs.translatedTxt ? `<a class="btn ghost sm" href="${esc(outputs.translatedTxt)}" download="translated.txt">دانلود TXT</a>` : ""}
            </span>
          </label>
          <textarea
            id="trTargetTextArea"
            class="textarea tr-dual-textarea"
            dir="${langDir(tgtLang, catalog)}"
            placeholder="خروجی ترجمه آفلاین اینجا نمایش داده می‌شود و قابل ویرایش است..."
          >${esc(trText)}</textarea>
        </div>
      </div>

      <div class="row-between">
        <div class="row">
          <button type="button" class="btn primary" id="trRunPlainBtn">
            <svg class="ico" viewBox="0 0 24 24"><path d="M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/></svg>
            <span>ترجمه آفلاین متن</span>
          </button>
          <button type="button" class="btn sm ghost" id="trClearPlainBtn">پاک کردن</button>
        </div>

        <div class="row">
          ${sess.outputs?.translatedTxt ? `<a class="btn sm" href="${esc(sessionDownloadUrl(sess.outputs.translatedTxt, sess.title, "translated", ".txt").url)}" download="${esc(sessionDownloadUrl(sess.outputs.translatedTxt, sess.title, "translated", ".txt").filename)}">دانلود متن TXT</a>` : ""}
        </div>
      </div>
    </section>
  `;
}

function renderMediaSubModeHtml(
  sess,
  ctx,
  itype,
  srcLang,
  tgtLang,
  cues,
  media,
  hasRawMedia,
  isVideo,
  mediaUrl,
  vcfg,
  dcfg,
  outputs,
  hasFfmpeg,
  hasYtdlp,
  catalog
) {
  const translatedCount = cues.filter((c) => String(c.translatedText || "").trim()).length;
  const hasAnyTranslation = translatedCount > 0 || Boolean(String(sess.translatedText || "").trim());
  const tts = ctx.ttsInfo || { profiles: [], pokka_voices: [], gemini: { voices: [] } };
  const pokkaAllowed = tgtLang === "fa" || tgtLang === "en";
  const dubEngine = (!pokkaAllowed || dcfg.engine === "gemini") ? "gemini" : "pokka";
  const dubVoices = dubEngine === "gemini"
    ? (tts.gemini?.voices || [{ id: "Sadaltager", name: "Sadaltager" }])
    : (tts.pokka_voices || [{ id: "fa", name: "فارسی پیش‌فرض (Pokka)" }, { id: "en", name: "انگلیسی (Pokka)" }]);
  const detTop = Array.isArray(media.detectedTop) ? media.detectedTop : [];
  const detCode = media.detectedLang || "";
  const detInfo = detCode ? findLangInfo(detCode, catalog) : null;

  return `
    <div class="tr-workspace-grid">
      <!-- SIDE RAIL: INPUT + URL + LIVE PLAYER + EXPORTS + AUTO-DUB -->
      <div class="tr-side-rail">
        <section class="section">
          <div class="section-head">
            <h2 class="section-title">${itype === "media" ? "ورودی کلیپ، فیلم یا صوت" : "ورودی فایل زیرنویس"}</h2>
            ${hasRawMedia ? `
              <button type="button" class="btn sm ghost danger" id="trCleanupMediaBtn" title="حذف فایل ویدیو/صوت خام از دیسک با حفظ کامل متن‌ها و زیرنویس‌ها">
                پاک‌سازی فایل خام (${fmtMb(media.sizeBytes)})
              </button>
            ` : ""}
          </div>

          ${itype === "media" ? `
            <label class="tr-dropzone" id="trMediaDropzone" for="trMediaFileInput">
              <svg class="ico tr-drop-ico" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>
              <div class="tr-drop-title">${hasRawMedia ? esc(media.filename) : "فایل ویدیو یا صوت را بکشید یا انتخاب کنید"}</div>
              <div class="tr-drop-hint">MP4, MKV, MOV, WEBM, MP3, WAV, M4A, OGG — آپلود استریم مستقیم تا ۴ گیگابایت</div>
              <input type="file" id="trMediaFileInput" accept="video/*,audio/*,.mkv,.avi,.flv,.m4v,.opus" style="display:none;" />
            </label>

            ${hasYtdlp ? `
              <div class="tr-url-box">
                <div class="row" style="flex-wrap:nowrap;">
                  <input type="url" id="trUrlInput" class="input" dir="ltr" placeholder="https://youtube.com/watch?v=... لینک ویدیو" aria-label="لینک یوتیوب یا ویدیو" style="flex:1;padding:7px 10px;font-size:12.5px;" />
                  <button type="button" class="btn sm" id="trFetchUrlBtn">دریافت لینک</button>
                </div>
                <div class="row-between" style="font-size:12px;">
                  <label class="row tr-check-label">
                    <input type="checkbox" id="trUrlSubsChk" checked />
                    <span>دریافت زیرنویس آماده (در صورت وجود)</span>
                  </label>
                  <select id="trUrlQualitySel" class="select tr-compact-sel" aria-label="کیفیت دانلود لینک" style="padding:3px 8px;font-size:12px;">
                    <option value="720p" selected>۷۲۰p (سریع)</option>
                    <option value="1080p">۱۰۸۰p (عالی)</option>
                    <option value="audio">فقط صوت</option>
                  </select>
                </div>
              </div>
            ` : ""}

            <div id="trUploadProgWrap" class="prog-box" style="display:none;">
              <div class="row-between">
                <span style="font-size:12.5px;">در حال بارگذاری استریم فایل...</span>
                <span class="mono" id="trUploadPct" style="font-size:12px;">0%</span>
              </div>
              <div class="prog-track"><div class="prog-fill" id="trUploadFill"></div></div>
            </div>

            ${media.cleaned ? `<div class="banner">فایل رسانه خام برای آزادسازی فضا پاک‌سازی شده است؛ زیرنویس‌ها و خروجی‌ها همچنان در دسترس‌اند.</div>` : ""}

            ${hasRawMedia ? `
              <div class="tr-player-shell">
                ${isVideo ? `
                  <div class="tr-video-stage">
                    <video id="trMediaPlayer" class="tr-video-el" controls preload="metadata" src="${esc(mediaUrl)}"></video>
                    <div id="trSubOverlay" class="tr-sub-overlay pos-${esc(vcfg.position || "bottom")} style-${esc(vcfg.style || "box")} size-${esc(vcfg.fontSize || "medium")}" aria-live="polite"></div>
                  </div>
                ` : `
                  <audio id="trMediaPlayer" class="tr-audio-el" controls preload="metadata" src="${esc(mediaUrl)}"></audio>
                  <div id="trSubOverlay" class="tr-audio-sub-box" aria-live="polite"></div>
                `}
                <div class="tr-media-meta mono">
                  <span>${media.duration ? fmtClock(media.duration) : "--:--"}</span>
                  ${media.width && media.height ? `<span>${media.width}×${media.height}</span>` : ""}
                  <span>${fmtMb(media.sizeBytes)}</span>
                </div>
              </div>

              <div class="tr-detect-strip" id="trDetectStrip">
                <div class="row-between">
                  <div>
                    ${detInfo ? `
                      <span>زبان گفتار تشخیص‌داده‌شده: <strong>${esc(detInfo.faName)} (${esc(detInfo.code.toUpperCase())})</strong></span>
                      ${media.detectedPercent ? `<span class="lang-pill-tag ok" style="margin-inline-start:6px;">اطمینان ${media.detectedPercent}٪</span>` : ""}
                    ` : `<span style="color:var(--ink-2);">تشخیص هوشمند زبان گفتار (TinyLID + Silero VAD)</span>`}
                  </div>
                  <button type="button" class="btn ghost sm" id="trDetectAudioLangBtn" title="تحلیل هوشمند بخش گفتاری فایل با TinyLID">
                    ${detInfo ? "تشخیص مجدد" : "تشخیص خودکار زبان"}
                  </button>
                </div>
                ${detTop.length > 1 ? `
                  <div class="tr-detect-chips">
                    ${detTop.slice(0, 3).map((item) => `
                      <button type="button" class="tr-detect-chip ${item.code === srcLang ? "active" : ""}" data-pick-src-lang="${esc(item.code)}">
                        ${esc(item.faName || item.code)} (${item.percent || 0}٪)
                      </button>
                    `).join("")}
                  </div>
                ` : ""}
              </div>
            ` : ""}

            <div class="row">
              <button type="button" class="btn primary" style="flex:1;" id="trExtractAndTranslateBtn" ${hasRawMedia ? "" : "disabled"}>
                <svg class="ico" viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                <span>استخراج زیرنویس و ترجمه آفلاین</span>
              </button>
              <button type="button" class="btn sm" id="trExtractOnlyBtn" ${hasRawMedia ? "" : "disabled"} title="فقط استخراج زیرنویس با TinyASR قبل از ترجمه">
                فقط استخراج ASR
              </button>
            </div>
          ` : `
            <label class="tr-dropzone" id="trSubDropzone" for="trSubFileInput">
              <svg class="ico tr-drop-ico" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M8 13h8M8 17h6"/></svg>
              <div class="tr-drop-title">${sess.subtitleMeta?.filename ? esc(sess.subtitleMeta.filename) : "فایل زیرنویس را بکشید یا انتخاب کنید"}</div>
              <div class="tr-drop-hint">پشتیبانی کامل از فرمت‌های SRT، VTT و ASS/SSA با تشخیص خودکار زبان مبدأ</div>
              <input type="file" id="trSubFileInput" accept=".srt,.vtt,.ass,.ssa,text/plain" style="display:none;" />
            </label>

            <button type="button" class="btn primary" id="trRunAllCuesBtn" ${cues.length ? "" : "disabled"}>
              <svg class="ico" viewBox="0 0 24 24"><path d="M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/></svg>
              <span>ترجمه آفلاین تمام خطوط (${cues.length})</span>
            </button>
          `}
        </section>

        <!-- EXPORTS, FFMPEG SUBTITLING & AUTO-DUBBING -->
        <section class="section">
          <div class="section-head">
            <h2 class="section-title">خروجی‌ها و تحویل</h2>
            ${cues.length ? `<button type="button" class="btn ghost sm" id="trRefreshExportsBtn">بروزرسانی فایل‌ها</button>` : ""}
          </div>

          <div class="tr-export-chips">
            <a class="btn sm ${outputs.translatedSrt ? "primary" : "disabled-link"}" ${outputs.translatedSrt ? `href="${esc(outputs.translatedSrt)}" download="${esc(sess.title || "translated")}.srt"` : 'aria-disabled="true"'}>دانلود SRT ترجمه</a>
            <a class="btn sm ${outputs.translatedVtt ? "" : "disabled-link"}" ${outputs.translatedVtt ? `href="${esc(outputs.translatedVtt)}" download="${esc(sess.title || "translated")}.vtt"` : 'aria-disabled="true"'}>دانلود VTT</a>
            <a class="btn sm ${outputs.bilingualSrt ? "" : "disabled-link"}" ${outputs.bilingualSrt ? `href="${esc(outputs.bilingualSrt)}" download="${esc(sess.title || "bilingual")}.srt"` : 'aria-disabled="true"'}>SRT دوزبانه</a>
            <a class="btn sm ${outputs.sourceSrt ? "" : "disabled-link"}" ${outputs.sourceSrt ? `href="${esc(outputs.sourceSrt)}" download="${esc(sess.title || "source")}.srt"` : 'aria-disabled="true"'}>SRT زبان مبدأ</a>
            <a class="btn sm ${outputs.translatedTxt ? "" : "disabled-link"}" ${outputs.translatedTxt ? `href="${esc(outputs.translatedTxt)}" download="${esc(sess.title || "translated")}.txt"` : 'aria-disabled="true"'}>متن TXT</a>
            <button type="button" class="btn sm" id="trCopyAllTextBtn" ${hasAnyTranslation ? "" : "disabled"}>کپی متن ترجمه</button>
          </div>

          ${isVideo ? `
            <div class="tr-divider"></div>
            <div class="section-head">
              <div>
                <h3 class="tr-subhead">خروجی ویدیوی زیرنویس‌دار (FFmpeg)</h3>
                <p class="section-desc">چسباندن دائمی با فونت وزیرمتن (Hardsub) یا افزودن ترک زیرنویس بدون رندر مجدد (Softsub)</p>
              </div>
            </div>
            ${!hasFfmpeg ? `<div class="banner err">ابزار FFmpeg در سیستم شناسایی نشد؛ برای ساخت ویدیوی زیرنویس‌دار باید FFmpeg نصب باشد.</div>` : ""}
            <div class="grid-2">
              <div class="field">
                <label for="trVidModeSel">نوع خروجی ویدیو</label>
                <select id="trVidModeSel" class="select">
                  <option value="hardsub" ${vcfg.mode !== "softsub" ? "selected" : ""}>Hardsub (چسبیده)</option>
                  <option value="softsub" ${vcfg.mode === "softsub" ? "selected" : ""}>Softsub (ترک سریع)</option>
                </select>
              </div>
              <div class="field">
                <label for="trVidTrackSel">زبان زیرنویس ویدیو</label>
                <select id="trVidTrackSel" class="select">
                  <option value="translated" ${vcfg.track !== "bilingual" ? "selected" : ""}>فقط ترجمه (${tgtLang.toUpperCase()})</option>
                  <option value="bilingual" ${vcfg.track === "bilingual" ? "selected" : ""}>دوزبانه (ترجمه + مبدأ)</option>
                </select>
              </div>
            </div>
            ${vcfg.mode !== "softsub" ? `
              <div class="grid-3">
                <div class="field">
                  <label for="trVidSizeSel">اندازه فونت</label>
                  <select id="trVidSizeSel" class="select">
                    <option value="small" ${vcfg.fontSize === "small" ? "selected" : ""}>کوچک</option>
                    <option value="medium" ${!vcfg.fontSize || vcfg.fontSize === "medium" ? "selected" : ""}>متوسط</option>
                    <option value="large" ${vcfg.fontSize === "large" ? "selected" : ""}>بزرگ</option>
                  </select>
                </div>
                <div class="field">
                  <label for="trVidStyleSel">سبک نمایش</label>
                  <select id="trVidStyleSel" class="select">
                    <option value="box" ${vcfg.style !== "outline" ? "selected" : ""}>کادر نیمه‌شفاف</option>
                    <option value="outline" ${vcfg.style === "outline" ? "selected" : ""}>دورخط مشکی</option>
                  </select>
                </div>
                <div class="field">
                  <label for="trVidPosSel">جایگاه</label>
                  <select id="trVidPosSel" class="select">
                    <option value="bottom" ${!vcfg.position || vcfg.position === "bottom" ? "selected" : ""}>پایین</option>
                    <option value="middle" ${vcfg.position === "middle" ? "selected" : ""}>وسط</option>
                    <option value="top" ${vcfg.position === "top" ? "selected" : ""}>بالا</option>
                  </select>
                </div>
              </div>
            ` : ""}
            <div class="row-between">
              <button type="button" class="btn primary sm" id="trExportVideoBtn" ${cues.length && hasFfmpeg ? "" : "disabled"}>
                ساخت ویدیوی زیرنویس‌دار
              </button>
              ${outputs.video ? (() => {
                const vdl = sessionDownloadUrl(outputs.video, sess.title, vcfg.mode || "subtitled", ".mp4");
                return `<a class="btn sm" href="${esc(vdl.url)}" download="${esc(vdl.filename)}">دانلود ویدیو (${outputs.videoMeta?.size_mb || ""} MB)</a>`;
              })() : ""}
            </div>
          ` : ""}

          ${hasRawMedia ? `
            <div class="tr-divider"></div>
            <div class="section-head">
              <div>
                <h3 class="tr-subhead">دوبلهٔ خودکار صوتی (Auto-Dubbing)</h3>
                <p class="section-desc">تبدیل زیرنویس ترجمه‌شده به گفتار زمان‌بندی‌شده با تراز هوشمند سرعت و Ducking صدای اصلی</p>
              </div>
            </div>
            <div class="grid-2">
              <div class="field">
                <label for="trDubEngineSel">موتور دوبله</label>
                <select id="trDubEngineSel" class="select">
                  <option value="pokka" ${dubEngine === "pokka" ? "selected" : ""} ${pokkaAllowed ? "" : "disabled"}>Pokka آفلاین ${pokkaAllowed ? "" : "(فقط فارسی/انگلیسی)"}</option>
                  <option value="gemini" ${dubEngine === "gemini" ? "selected" : ""}>Gemini آنلاین (چندزبانه)</option>
                </select>
              </div>
              <div class="field">
                <label for="trDubVoiceSel">گوینده</label>
                <select id="trDubVoiceSel" class="select">
                  ${dubVoices.map((v) => `<option value="${esc(v.id)}" ${dcfg.voice === v.id ? "selected" : ""}>${esc(v.name || v.id)}</option>`).join("")}
                </select>
              </div>
            </div>
            <div class="grid-2">
              <div class="field">
                <label for="trDubOrigGainSel">صدای اصلی ویدیو</label>
                <select id="trDubOrigGainSel" class="select">
                  <option value="0.15" ${Number(dcfg.originalGain ?? 0.15) > 0.05 && Number(dcfg.originalGain ?? 0.15) <= 0.22 ? "selected" : ""}>کاهش هوشمند ۱۵٪ (Ducking)</option>
                  <option value="0.30" ${Number(dcfg.originalGain ?? 0.15) > 0.22 ? "selected" : ""}>صدای محیط ۳۰٪</option>
                  <option value="0" ${Number(dcfg.originalGain ?? 0.15) <= 0.05 ? "selected" : ""}>بی‌صدا کردن صدای اصلی</option>
                </select>
              </div>
              <div class="field">
                <label for="trDubMaxSpeedSel">سقف تراز سرعت (atempo)</label>
                <select id="trDubMaxSpeedSel" class="select">
                  <option value="1.35" ${Number(dcfg.maxSpeed ?? 1.35) >= 1.3 ? "selected" : ""}>تا ۱.۳۵× (پیشنهادی)</option>
                  <option value="1.20" ${Number(dcfg.maxSpeed ?? 1.35) > 1.05 && Number(dcfg.maxSpeed ?? 1.35) < 1.3 ? "selected" : ""}>تا ۱.۲۰× (ملایم)</option>
                  <option value="1.00" ${Number(dcfg.maxSpeed ?? 1.35) <= 1.05 ? "selected" : ""}>۱.۰۰× (بدون تغییر سرعت)</option>
                </select>
              </div>
            </div>
            <div class="row-between">
              <button type="button" class="btn primary sm" id="trRunDubBtn" ${hasAnyTranslation && hasFfmpeg ? "" : "disabled"}>
                ساخت دوبلهٔ خودکار
              </button>
              <div class="row">
                ${outputs.dubVideo ? (() => {
                  const dl = sessionDownloadUrl(outputs.dubVideo, sess.title, "dubbed", ".mp4");
                  return `<a class="btn sm" href="${esc(dl.url)}" download="${esc(dl.filename)}">ویدیو دوبله (${outputs.dubMeta?.size_mb || ""} MB)</a>`;
                })() : ""}
                ${outputs.dubAudio ? (() => {
                  const dl = sessionDownloadUrl(outputs.dubAudio, sess.title, "dubbed_mix", ".wav");
                  return `<a class="btn sm" href="${esc(dl.url)}" download="${esc(dl.filename)}">صوت میکس WAV</a>`;
                })() : ""}
                ${outputs.dubVoice ? (() => {
                  const dl = sessionDownloadUrl(outputs.dubVoice, sess.title, "dubbed_voice", ".wav");
                  return `<a class="btn sm ghost" href="${esc(dl.url)}" download="${esc(dl.filename)}">صدای خالص WAV</a>`;
                })() : ""}
              </div>
            </div>
            ${outputs.dubAudio ? `<audio controls preload="metadata" src="${esc(outputs.dubAudio)}?v=${encodeURIComponent(sess.updatedAt || "")}" style="width:100%;height:34px;"></audio>` : ""}
          ` : ""}
        </section>
      </div>

      <!-- MAIN COLUMN: PRO PAGINATED BILINGUAL CUE EDITOR -->
      <section class="section tr-cues-panel" id="trCueEditorPanel"></section>
    </div>
  `;
}

function renderCueEditorRegion(container, ctx, sess, onAfterMutate) {
  const panel = container.querySelector("#trCueEditorPanel");
  if (!panel) return;

  const catalog = ctx.catalog || { languages: [] };
  const itype = sess.inputType || "media";
  const srcLang = String(sess.sourceLang || "en").toLowerCase();
  const tgtLang = String(sess.targetLang || (srcLang === "fa" ? "en" : "fa")).toLowerCase();
  const hasRawMedia = Boolean(sess.media?.storedFile);
  const cues = sess.cues || [];
  const qa = computeCueMetrics(cues);
  const translatedCount = cues.length - qa.untranslated.size;

  const filtered = [];
  const q = activeCueQuery.trim().toLowerCase();
  for (let idx = 0; idx < cues.length; idx += 1) {
    const c = cues[idx];
    if (activeQaFilter === "untranslated" && !qa.untranslated.has(idx)) continue;
    if (activeQaFilter === "high_cps" && !qa.highCps.has(idx)) continue;
    if (activeQaFilter === "overlap" && !qa.overlaps.has(idx)) continue;
    if (q) {
      const mSrc = String(c.sourceText || "").toLowerCase().includes(q);
      const mTgt = String(c.translatedText || "").toLowerCase().includes(q);
      if (!mSrc && !mTgt) continue;
    }
    filtered.push({ cue: c, idx, cps: qa.cps[idx], isOverlap: qa.overlaps.has(idx), isHighCps: qa.highCps.has(idx) });
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  if (currentPage < 1) currentPage = 1;
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(pageStart, pageStart + PAGE_SIZE);

  const pagerHtml = totalPages > 1 ? `
    <div class="tr-pager">
      <button type="button" class="btn sm" data-page-nav="prev" ${currentPage <= 1 ? "disabled" : ""}>صفحه قبلی</button>
      <span class="mono" style="font-size:12.5px;color:var(--ink-2);">صفحه ${currentPage} از ${totalPages} (${filtered.length} خط)</span>
      <button type="button" class="btn sm" data-page-nav="next" ${currentPage >= totalPages ? "disabled" : ""}>صفحه بعدی</button>
    </div>
  ` : "";

  panel.innerHTML = `
    <div class="section-head">
      <div>
        <h2 class="section-title">ویرایشگر خط‌به‌خط زیرنویس</h2>
        <p class="section-desc">
          <span class="mono">${translatedCount}/${cues.length}</span> خط ترجمه‌شده
          ${hasRawMedia ? " · کلیک روی زمان هر خط پخش‌کننده را به همان لحظه می‌برد" : ""}
        </p>
      </div>
      <div class="row">
        ${hasRawMedia && cues.length ? `
          <label class="row tr-check-label" title="اسکرول و ورق‌زدن خودکار فهرست همگام با پخش فیلم یا صوت">
            <input type="checkbox" id="trAutoScrollChk" ${autoScrollEnabled ? "checked" : ""} />
            <span>اسکرول خودکار</span>
          </label>
        ` : ""}
        ${cues.length ? `<button type="button" class="btn sm ${showBatchTools ? "primary" : ""}" id="trToggleBatchToolsBtn">ابزارهای دسته‌ای</button>` : ""}
        ${cues.length && itype === "media" ? `<button type="button" class="btn sm" id="trRetranslateAllBtn">ترجمه مجدد همه</button>` : ""}
        <input type="search" id="trCueSearchInput" class="input tr-search-input" placeholder="جستجو در مبدأ یا ترجمه..." value="${esc(activeCueQuery)}" aria-label="جستجو در زیرنویس‌ها" />
        <button type="button" class="btn sm" id="trAddCueBtn">+ افزودن خط</button>
      </div>
    </div>

    ${cues.length ? `
      <div class="tr-qa-strip">
        <div class="row" style="gap:6px;">
          <button type="button" class="qa-pill ${activeQaFilter === "all" ? "active" : ""}" data-qa-filter="all">همه (${cues.length})</button>
          <button type="button" class="qa-pill ${activeQaFilter === "untranslated" ? "active" : ""} ${qa.untranslated.size ? "warn" : ""}" data-qa-filter="untranslated">ترجمه‌نشده (${qa.untranslated.size})</button>
          <button type="button" class="qa-pill ${activeQaFilter === "high_cps" ? "active" : ""} ${qa.highCps.size ? "warn" : ""}" data-qa-filter="high_cps">سریع CPS&gt;20 (${qa.highCps.size})</button>
          <button type="button" class="qa-pill ${activeQaFilter === "overlap" ? "active" : ""} ${qa.overlaps.size ? "err" : ""}" data-qa-filter="overlap">همپوشانی (${qa.overlaps.size})</button>
        </div>
        <div class="row" style="gap:6px;">
          ${qa.untranslated.size ? `<button type="button" class="btn sm" id="trTranslateMissingBtn">ترجمه فقط خطوط خالی (${qa.untranslated.size})</button>` : ""}
          ${qa.overlaps.size ? `<button type="button" class="btn sm" id="trFixOverlapsBtn">رفع خودکار همپوشانی‌ها</button>` : ""}
        </div>
      </div>
    ` : ""}

    ${cues.length && showBatchTools ? `
      <div class="tr-batch-panel">
        <div class="tr-batch-row">
          <strong style="font-size:12.5px;min-width:110px;">جستجو و جایگزینی:</strong>
          <input type="text" id="trFindInp" class="input" style="flex:1;min-width:130px;padding:6px 9px;font-size:12.5px;" placeholder="عبارت مورد جستجو..." />
          <input type="text" id="trReplaceInp" class="input" style="flex:1;min-width:130px;padding:6px 9px;font-size:12.5px;" placeholder="جایگزین شود با..." />
          <select id="trReplaceFieldSel" class="select tr-compact-sel">
            <option value="translated">در ترجمه</option>
            <option value="source">در متن مبدأ</option>
          </select>
          <button type="button" class="btn sm primary" id="trApplyReplaceBtn">جایگزینی همه</button>
        </div>
        <div class="tr-batch-row">
          <strong style="font-size:12.5px;min-width:110px;">شیفت زمانی کلی:</strong>
          <input type="number" step="0.1" id="trShiftSecInp" class="input mono" style="width:120px;padding:6px 9px;font-size:12.5px;" placeholder="+0.5 یا -1.2" value="0.0" />
          <span style="font-size:12px;color:var(--ink-3);">ثانیه (مثبت = تأخیر، منفی = جلو کشیدن کل زیرنویس)</span>
          <button type="button" class="btn sm" id="trApplyShiftBtn" style="margin-inline-start:auto;">اعمال شیفت</button>
        </div>
      </div>
    ` : ""}

    ${pagerHtml}

    ${!cues.length ? `
      <div class="tr-empty-state">
        <svg class="ico tr-empty-ico" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 13h4M13 13h4M7 16h10"/></svg>
        <div class="tr-empty-title">${itype === "media" ? "آمادهٔ استخراج و ترجمهٔ آفلاین" : "فایل زیرنویس را بارگذاری کنید"}</div>
        <p class="tr-empty-desc">
          ${itype === "media"
            ? "فایل ویدیو/صوت را آپلود کنید یا لینک یوتیوب را در ستون کناری وارد کنید، سپس «استخراج زیرنویس و ترجمه آفلاین» را بزنید."
            : "فایل SRT، VTT یا ASS خود را انتخاب کنید تا خطوط آن با زمان‌بندی دقیق اینجا باز شوند و با یک کلیک به‌صورت آفلاین ترجمه شوند."}
        </p>
      </div>
    ` : !pageItems.length ? `
      <div class="tr-empty-state">
        <div class="tr-empty-title">هیچ خط زیرنویسی با این فیلتر یا جستجو پیدا نشد</div>
        <button type="button" class="btn sm" id="trClearFiltersBtn">نمایش همه خطوط</button>
      </div>
    ` : `
      <div class="tr-cue-list" id="trCueList">
        ${pageItems.map(({ cue, idx, cps, isOverlap, isHighCps }) => `
          <div class="tr-cue-row" data-cue-row="${idx}">
            <div class="tr-cue-meta">
              <button type="button" class="tr-cue-time mono" data-seek-cue="${idx}" title="پرش به این لحظه در پخش‌کننده">
                <span class="tr-cue-num">#${idx + 1}</span>
                <span>${fmtClock(cue.start)} → ${fmtClock(cue.end)}</span>
              </button>
              <div class="row" style="gap:6px;">
                <input type="number" step="0.1" min="0" class="input mono tr-time-in" data-cue-start="${idx}" value="${Number(cue.start || 0).toFixed(2)}" aria-label="زمان شروع خط ${idx + 1}" />
                <span style="color:var(--ink-3);font-size:11.5px;">تا</span>
                <input type="number" step="0.1" min="0" class="input mono tr-time-in" data-cue-end="${idx}" value="${Number(cue.end || 0).toFixed(2)}" aria-label="زمان پایان خط ${idx + 1}" />
              </div>
              <span class="cps-badge ${isHighCps ? "warn" : ""}" title="تعداد کاراکتر در ثانیه (استاندارد زیر ۲۰)">${cps} CPS</span>
              ${isOverlap ? `<span class="cps-badge err">همپوشانی</span>` : ""}
              <div class="row" style="gap:4px;margin-inline-start:auto;">
                <button type="button" class="btn ghost sm" data-retranslate-cue="${idx}" title="بازترجمه همین خط با TinyTranslate">بازترجمه</button>
                <button type="button" class="btn ghost sm" data-split-cue="${idx}" title="تقسیم این خط به دو خط">تقسیم</button>
                ${idx + 1 < cues.length ? `<button type="button" class="btn ghost sm" data-merge-cue="${idx}" title="ادغام با خط بعدی">ادغام</button>` : ""}
                <button type="button" class="btn ghost sm danger" data-del-cue="${idx}" title="حذف این خط">حذف</button>
              </div>
            </div>
            <div class="tr-cue-inputs">
              <textarea class="textarea tr-cue-ta" rows="2" dir="${langDir(srcLang, catalog)}" data-cue-src="${idx}" placeholder="متن مبدأ (${srcLang.toUpperCase()})">${esc(cue.sourceText)}</textarea>
              <textarea class="textarea tr-cue-ta tr-cue-ta-tgt" rows="2" dir="${langDir(tgtLang, catalog)}" data-cue-tgt="${idx}" placeholder="متن ترجمه (${tgtLang.toUpperCase()})">${esc(cue.translatedText)}</textarea>
            </div>
          </div>
        `).join("")}
      </div>
      ${pagerHtml}
    `}
  `;

  // Bind Cue Editor Events (without touching the <video> player!)
  panel.querySelector("#trAutoScrollChk")?.addEventListener("change", (e) => {
    autoScrollEnabled = Boolean(e.target.checked);
  });

  panel.querySelector("#trToggleBatchToolsBtn")?.addEventListener("click", () => {
    showBatchTools = !showBatchTools;
    renderCueEditorRegion(container, ctx, sess, onAfterMutate);
  });

  panel.querySelectorAll("[data-qa-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeQaFilter = btn.dataset.qaFilter;
      currentPage = 1;
      renderCueEditorRegion(container, ctx, sess, onAfterMutate);
    });
  });

  panel.querySelector("#trClearFiltersBtn")?.addEventListener("click", () => {
    activeQaFilter = "all";
    activeCueQuery = "";
    currentPage = 1;
    renderCueEditorRegion(container, ctx, sess, onAfterMutate);
  });

  panel.querySelectorAll("[data-page-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentPage += btn.dataset.pageNav === "next" ? 1 : -1;
      renderCueEditorRegion(container, ctx, sess, onAfterMutate);
    });
  });

  const searchInp = panel.querySelector("#trCueSearchInput");
  searchInp?.addEventListener("input", () => {
    activeCueQuery = searchInp.value;
    currentPage = 1;
    const pos = searchInp.selectionStart;
    renderCueEditorRegion(container, ctx, sess, onAfterMutate);
    const fresh = panel.querySelector("#trCueSearchInput");
    if (fresh) {
      fresh.focus();
      if (pos != null) fresh.setSelectionRange(pos, pos);
    }
  });

  // Batch Find & Replace
  panel.querySelector("#trApplyReplaceBtn")?.addEventListener("click", () => {
    const findVal = panel.querySelector("#trFindInp")?.value || "";
    const repVal = panel.querySelector("#trReplaceInp")?.value || "";
    const field = panel.querySelector("#trReplaceFieldSel")?.value || "translated";
    if (!findVal) {
      ctx.toast("عبارت مورد جستجو را وارد کنید", "err");
      return;
    }
    ctx.pushTranslationUndo();
    const key = field === "source" ? "sourceText" : "translatedText";
    const re = new RegExp(findVal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    let count = 0;
    (sess.cues || []).forEach((c) => {
      const orig = String(c[key] || "");
      const matches = orig.match(re);
      if (matches && matches.length) {
        count += matches.length;
        c[key] = orig.replace(re, () => repVal);
      }
    });
    if (count === 0) {
      ctx.toast("هیچ موردی برای جایگزینی پیدا نشد", "");
      return;
    }
    sess.translatedText = (sess.cues || []).map((x) => String(x.translatedText || "").trim()).filter(Boolean).join("\n");
    ctx.markTranslationDirty();
    ctx.toast(`${count} مورد جایگزین شد (با Ctrl+Z قابل بازگشت)`, "ok");
    renderCueEditorRegion(container, ctx, sess, onAfterMutate);
    if (onAfterMutate) onAfterMutate();
  });

  // Global Time Shift
  panel.querySelector("#trApplyShiftBtn")?.addEventListener("click", () => {
    const delta = Number(panel.querySelector("#trShiftSecInp")?.value || 0);
    if (!delta) {
      ctx.toast("مقدار شیفت زمانی نباید صفر باشد", "err");
      return;
    }
    ctx.pushTranslationUndo();
    (sess.cues || []).forEach((c) => {
      const dur = Math.max(0.1, (Number(c.end) || 0) - (Number(c.start) || 0));
      c.start = Number(Math.max(0, (Number(c.start) || 0) + delta).toFixed(3));
      c.end = Number(Math.max(c.start + 0.1, (Number(c.end) || c.start + dur) + delta).toFixed(3));
    });
    ctx.markTranslationDirty();
    ctx.toast(`زمان تمام خطوط به میزان ${delta > 0 ? `+${delta}` : delta} ثانیه جابه‌جا شد`, "ok");
    renderCueEditorRegion(container, ctx, sess, onAfterMutate);
    if (onAfterMutate) onAfterMutate();
  });

  // Auto-fix overlaps
  panel.querySelector("#trFixOverlapsBtn")?.addEventListener("click", () => {
    ctx.pushTranslationUndo();
    let fixed = 0;
    const list = sess.cues || [];
    for (let i = 0; i < list.length - 1; i += 1) {
      const s = Number(list[i].start) || 0;
      const e = Number(list[i].end) || 0;
      const ns = Number(list[i + 1].start) || 0;
      if (e > ns) {
        const newE = Number(Math.max(s + 0.1, ns - 0.02).toFixed(3));
        list[i].end = newE;
        if (newE >= ns) {
          list[i + 1].start = Number((newE + 0.02).toFixed(3));
          if ((Number(list[i + 1].end) || 0) <= list[i + 1].start) {
            list[i + 1].end = Number((list[i + 1].start + 0.5).toFixed(3));
          }
        }
        fixed += 1;
      }
    }
    ctx.markTranslationDirty();
    ctx.toast(`${fixed} همپوشانی زمانی اصلاح شد`, "ok");
    renderCueEditorRegion(container, ctx, sess, onAfterMutate);
    if (onAfterMutate) onAfterMutate();
  });

  // Translate missing cues only
  panel.querySelector("#trTranslateMissingBtn")?.addEventListener("click", async () => {
    const missingIdxs = Array.from(qa.untranslated);
    if (!missingIdxs.length) return;
    await runTrackedJob(
      container,
      ctx,
      () =>
        apiJson(`/api/translations/${encodeURIComponent(sess.id)}/run`, {
          method: "POST",
          body: { session: sess, cueIndices: missingIdxs },
        }),
      (res) => {
        Object.assign(sess, res.session);
        ctx.toast(`${res.count} خط خالی ترجمه شد`, "ok");
        renderCueEditorRegion(container, ctx, sess, onAfterMutate);
        if (onAfterMutate) onAfterMutate();
      }
    );
  });

  panel.querySelector("#trRetranslateAllBtn")?.addEventListener("click", async () => {
    await runTrackedJob(
      container,
      ctx,
      () => apiJson(`/api/translations/${encodeURIComponent(sess.id)}/run`, { method: "POST", body: { session: sess } }),
      (res) => {
        Object.assign(sess, res.session);
        ctx.toast(`${res.count} خط زیرنویس ترجمه شد`, "ok");
        ctx.rerender();
      }
    );
  });

  panel.querySelector("#trAddCueBtn")?.addEventListener("click", () => {
    ctx.pushTranslationUndo();
    const list = sess.cues || [];
    const lastEnd = list.length ? Number(list[list.length - 1].end || 0) : 0;
    list.push({
      id: `cue_${String(list.length + 1).padStart(4, "0")}`,
      index: list.length + 1,
      start: Number((lastEnd + 0.1).toFixed(2)),
      end: Number((lastEnd + 3.1).toFixed(2)),
      sourceText: "",
      translatedText: "",
    });
    sess.cues = list;
    currentPage = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    ctx.markTranslationDirty();
    renderCueEditorRegion(container, ctx, sess, onAfterMutate);
  });

  // Per-cue actions
  const player = container.querySelector("#trMediaPlayer");
  panel.querySelectorAll("[data-seek-cue]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const c = sess.cues[Number(btn.dataset.seekCue)];
      if (!c || !player) return;
      player.currentTime = Math.max(0, Number(c.start) + 0.02);
      player.play().catch(() => {});
    });
  });

  panel.querySelectorAll("[data-cue-start]").forEach((inp) => {
    inp.addEventListener("change", () => {
      ctx.pushTranslationUndo();
      const c = sess.cues[Number(inp.dataset.cueStart)];
      if (!c) return;
      c.start = Math.max(0, Number(inp.value) || 0);
      if (c.end <= c.start) c.end = Number((c.start + 0.5).toFixed(2));
      ctx.markTranslationDirty();
      renderCueEditorRegion(container, ctx, sess, onAfterMutate);
    });
  });

  panel.querySelectorAll("[data-cue-end]").forEach((inp) => {
    inp.addEventListener("change", () => {
      ctx.pushTranslationUndo();
      const c = sess.cues[Number(inp.dataset.cueEnd)];
      if (!c) return;
      c.end = Math.max(Number(c.start) + 0.1, Number(inp.value) || 0.5);
      ctx.markTranslationDirty();
      renderCueEditorRegion(container, ctx, sess, onAfterMutate);
    });
  });

  panel.querySelectorAll("[data-cue-src]").forEach((ta) => {
    ta.addEventListener("focus", () => ctx.pushTranslationUndo());
    ta.addEventListener("input", () => {
      const c = sess.cues[Number(ta.dataset.cueSrc)];
      if (!c) return;
      c.sourceText = ta.value;
      ctx.markTranslationDirty();
    });
  });

  panel.querySelectorAll("[data-cue-tgt]").forEach((ta) => {
    ta.addEventListener("focus", () => ctx.pushTranslationUndo());
    ta.addEventListener("input", () => {
      const c = sess.cues[Number(ta.dataset.cueTgt)];
      if (!c) return;
      c.translatedText = ta.value;
      sess.translatedText = (sess.cues || []).map((x) => String(x.translatedText || "").trim()).filter(Boolean).join("\n");
      ctx.markTranslationDirty();
      if (onAfterMutate) onAfterMutate();
    });
  });

  panel.querySelectorAll("[data-retranslate-cue]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const idx = Number(btn.dataset.retranslateCue);
      btn.disabled = true;
      btn.textContent = "...";
      try {
        ctx.pushTranslationUndo();
        await ctx.saveTranslationNow();
        const res = await apiJson(`/api/translations/${encodeURIComponent(sess.id)}/translate-cue`, {
          method: "POST",
          body: { cueIndex: idx },
        });
        Object.assign(sess, res.session);
        ctx.toast(`خط #${idx + 1} بازترجمه شد`, "ok");
        renderCueEditorRegion(container, ctx, sess, onAfterMutate);
        if (onAfterMutate) onAfterMutate();
      } catch (err) {
        ctx.toast(err.message, "err");
        btn.disabled = false;
        btn.textContent = "بازترجمه";
      }
    });
  });

  panel.querySelectorAll("[data-split-cue]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.splitCue);
      const c = sess.cues[idx];
      if (!c) return;
      ctx.pushTranslationUndo();
      const s = Number(c.start) || 0;
      const e = Math.max(s + 0.2, Number(c.end) || s + 2.0);
      const midT = Number(((s + e) / 2).toFixed(3));
      const [sA, sB] = splitMidText(c.sourceText);
      const [tA, tB] = splitMidText(c.translatedText);
      const first = { ...c, start: s, end: Number(Math.max(s + 0.05, midT - 0.01).toFixed(3)), sourceText: sA, translatedText: tA };
      const second = { ...c, start: midT, end: e, sourceText: sB, translatedText: tB };
      sess.cues.splice(idx, 1, first, second);
      reindexCues(sess.cues);
      ctx.markTranslationDirty();
      renderCueEditorRegion(container, ctx, sess, onAfterMutate);
      if (onAfterMutate) onAfterMutate();
    });
  });

  panel.querySelectorAll("[data-merge-cue]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.mergeCue);
      if (idx < 0 || idx >= sess.cues.length - 1) return;
      ctx.pushTranslationUndo();
      const a = sess.cues[idx];
      const b = sess.cues[idx + 1];
      a.end = Number(Math.max(Number(a.end) || 0, Number(b.end) || 0).toFixed(3));
      a.sourceText = [a.sourceText, b.sourceText].map((x) => String(x || "").trim()).filter(Boolean).join(" ");
      a.translatedText = [a.translatedText, b.translatedText].map((x) => String(x || "").trim()).filter(Boolean).join(" ");
      sess.cues.splice(idx + 1, 1);
      reindexCues(sess.cues);
      ctx.markTranslationDirty();
      renderCueEditorRegion(container, ctx, sess, onAfterMutate);
      if (onAfterMutate) onAfterMutate();
    });
  });

  panel.querySelectorAll("[data-del-cue]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.delCue);
      ctx.pushTranslationUndo();
      sess.cues.splice(idx, 1);
      reindexCues(sess.cues);
      ctx.markTranslationDirty();
      renderCueEditorRegion(container, ctx, sess, onAfterMutate);
      if (onAfterMutate) onAfterMutate();
    });
  });
}

async function runTrackedJob(container, ctx, jobFactory, onDone) {
  const wrap = container.querySelector("#trProgWrap");
  const stageEl = container.querySelector("#trProgStage");
  const metaEl = container.querySelector("#trProgMeta");
  const fillEl = container.querySelector("#trProgFill");
  const cancelBtn = container.querySelector("#trCancelJobBtn");

  wrap.style.display = "flex";
  stageEl.textContent = "در حال آماده‌سازی...";
  fillEl.style.width = "3%";
  metaEl.textContent = "";

  try {
    await ctx.saveTranslationNow();
    const { jobId } = await jobFactory();
    activeJobId = jobId;
    cancelBtn.onclick = async () => {
      cancelBtn.disabled = true;
      await apiJson(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" }).catch(() => {});
    };
    const res = await subscribeJob(jobId, (u) => {
      stageEl.textContent = u.stage || "";
      const pct = Number(u.progress || 0);
      fillEl.style.width = `${pct}%`;
      metaEl.textContent = u.eta_s != null && u.eta_s > 0 ? `${pct}% · ~${u.eta_s}s` : `${pct}%`;
    });
    if (onDone) await onDone(res);
  } catch (err) {
    ctx.toast(err.message, "err");
  } finally {
    activeJobId = null;
    if (cancelBtn) cancelBtn.disabled = false;
    if (wrap) wrap.style.display = "none";
  }
}

function bindTopToolbarEvents(container, ctx, sess, info) {
  container.querySelectorAll("[data-tr-input]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.trInput;
      if (sess.inputType === next) return;
      sess.inputType = next;
      ctx.markTranslationDirty();
      ctx.rerender();
    });
  });

  const applySourceLang = (nextSrc) => {
    sess.sourceLang = nextSrc;
    if (sess.targetLang === nextSrc || !sess.targetLang) {
      sess.targetLang = nextSrc === "fa" ? "en" : "fa";
    }
    const li = findLangInfo(nextSrc, ctx.catalog);
    sess.asrModel = li.asrInstalledModel || li.asrModel || "";
    ctx.markTranslationDirty();
    ctx.rerender();
  };

  container.querySelector("#trSourceLangSel")?.addEventListener("change", (e) => {
    applySourceLang(e.target.value);
  });

  container.querySelector("#trTargetLangSel")?.addEventListener("change", (e) => {
    const nextTgt = e.target.value;
    if (nextTgt === sess.sourceLang) {
      sess.sourceLang = sess.targetLang || (nextTgt === "fa" ? "en" : "fa");
    }
    sess.targetLang = nextTgt;
    ctx.markTranslationDirty();
    ctx.rerender();
  });

  container.querySelector("#trSwapLangBtn")?.addEventListener("click", () => {
    const prevSrc = String(sess.sourceLang || "en");
    const prevTgt = String(sess.targetLang || (prevSrc === "fa" ? "en" : "fa"));
    sess.sourceLang = prevTgt;
    sess.targetLang = prevSrc;
    const li = findLangInfo(sess.sourceLang, ctx.catalog);
    sess.asrModel = li.asrInstalledModel || li.asrModel || "";
    ctx.markTranslationDirty();
    ctx.rerender();
  });

  container.querySelector("#trManageLangsBtn")?.addEventListener("click", () => ctx.openSettings("languages"));
  container.querySelector("#trOpenLangMgrBtn")?.addEventListener("click", () => ctx.openSettings("languages"));

  container.querySelector("#trQuickInstallNeededBtn")?.addEventListener("click", async () => {
    const langsToInstall = Array.from(new Set([...(info.missingTrLangs || [])]));
    const needAsr = Boolean(info.itype === "media" && info.asrSupported && !info.asrReady);
    if (needAsr && !langsToInstall.includes(info.srcLang)) langsToInstall.push(info.srcLang);
    await runTrackedJob(
      container,
      ctx,
      () =>
        apiJson("/api/languages/install", {
          method: "POST",
          body: {
            langs: langsToInstall.length ? langsToInstall : [info.srcLang, info.tgtLang],
            includeTranslate: (info.missingTrLangs || []).length > 0,
            includeAsr: needAsr,
          },
        }),
      async () => {
        await ctx.refreshCatalog();
        ctx.toast("مدل‌های موردنیاز با موفقیت نصب شدند", "ok");
        ctx.rerender();
        if (info.itype === "media" && info.hasRawMedia) {
          document.getElementById("trExtractAndTranslateBtn")?.click();
        }
      }
    );
  });

  container.querySelector("#trBeamSel")?.addEventListener("change", (e) => {
    sess.beam = Number(e.target.value) || 4;
    ctx.markTranslationDirty();
  });
  container.querySelector("#trToneSel")?.addEventListener("change", (e) => {
    sess.tone = e.target.value || "neutral";
    ctx.markTranslationDirty();
  });
  container.querySelector("#trAsrModelSel")?.addEventListener("change", (e) => {
    sess.asrModel = e.target.value;
    ctx.markTranslationDirty();
  });
  container.querySelector("#trHtmlChk")?.addEventListener("change", (e) => {
    sess.preserveHtml = Boolean(e.target.checked);
    ctx.markTranslationDirty();
  });
  container.querySelector("#trGlossaryChk")?.addEventListener("change", (e) => {
    sess.useGlossary = Boolean(e.target.checked);
    ctx.markTranslationDirty();
  });
  container.querySelector("#trOpenGlossaryBtn")?.addEventListener("click", (e) => {
    e.preventDefault();
    ctx.openSettings("glossary");
  });

  container.querySelector("#trResetAllBtn")?.addEventListener("click", async () => {
    const hasAnything =
      Boolean(sess.media?.storedFile) ||
      (sess.cues || []).length > 0 ||
      Boolean(String(sess.sourceText || "").trim()) ||
      Boolean(String(sess.translatedText || "").trim()) ||
      Object.keys(sess.outputs || {}).length > 0;
    if (!hasAnything) {
      ctx.toast("فضای ترجمه همین الان خالی است", "");
      return;
    }
    if (!window.confirm("آیا از پاک‌سازی کامل این بخش (فایل ویدیو/صوت، تمام خطوط زیرنویس، ترجمه‌ها و خروجی‌ها) مطمئن هستید؟")) {
      return;
    }
    const playerEl = container.querySelector("#trMediaPlayer");
    if (playerEl) {
      try { playerEl.pause(); } catch {}
    }
    try {
      const res = await apiJson(`/api/translations/${encodeURIComponent(sess.id)}/reset`, { method: "POST", body: {} });
      Object.assign(sess, res.session);
      resetTranslateViewState();
      const freedNote = res.freed_mb > 0 ? ` (${res.freed_mb} MB آزاد شد)` : "";
      ctx.toast(`پاک‌سازی کامل انجام شد${freedNote}`, "ok");
      ctx.rerender();
    } catch (err) {
      ctx.toast(err.message, "err");
    }
  });
}

function bindTextModeEvents(container, ctx, sess) {
  const srcArea = container.querySelector("#trSourceTextArea");
  const tgtArea = container.querySelector("#trTargetTextArea");

  srcArea?.addEventListener("focus", () => ctx.pushTranslationUndo());
  srcArea?.addEventListener("input", () => {
    sess.sourceText = srcArea.value;
    ctx.markTranslationDirty();
  });
  tgtArea?.addEventListener("focus", () => ctx.pushTranslationUndo());
  tgtArea?.addEventListener("input", () => {
    sess.translatedText = tgtArea.value;
    ctx.markTranslationDirty();
  });

  container.querySelector("#trAutoDetectBtn")?.addEventListener("click", async () => {
    if (!sess.sourceText.trim()) return;
    try {
      const res = await apiJson("/api/translate/detect", { method: "POST", body: { text: sess.sourceText } });
      sess.sourceLang = res.sourceLang;
      sess.targetLang = res.targetLang;
      ctx.markTranslationDirty();
      ctx.rerender();
      ctx.toast(`زبان تشخیص داده شد: ${langLabel(res.sourceLang, ctx.catalog)} → ${langLabel(res.targetLang, ctx.catalog)}`, "ok");
    } catch (err) {
      ctx.toast(err.message, "err");
    }
  });

  container.querySelector("#trRunPlainBtn")?.addEventListener("click", async () => {
    if (!sess.sourceText.trim()) {
      ctx.toast("ابتدا متن مبدأ را وارد کنید", "err");
      return;
    }
    await runTrackedJob(
      container,
      ctx,
      () => apiJson(`/api/translations/${encodeURIComponent(sess.id)}/run`, { method: "POST", body: { session: sess } }),
      (res) => {
        Object.assign(sess, res.session);
        ctx.toast("ترجمه آفلاین با موفقیت انجام شد", "ok");
        ctx.rerender();
      }
    );
  });

  container.querySelector("#trClearPlainBtn")?.addEventListener("click", () => {
    ctx.pushTranslationUndo();
    sess.sourceText = "";
    sess.translatedText = "";
    ctx.markTranslationDirty();
    ctx.rerender();
  });

  container.querySelector("#trCopyPlainBtn")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(sess.translatedText || "");
      ctx.toast("متن ترجمه‌شده کپی شد", "ok");
    } catch {
      ctx.toast("دسترسی کلیپ‌بورد در دسترس نیست", "err");
    }
  });
}

function bindMediaSubModeEvents(container, ctx, sess, isVideo) {
  // Live synced media player + subtitle overlay + paginated auto-scroll
  const player = container.querySelector("#trMediaPlayer");
  const overlay = container.querySelector("#trSubOverlay");
  let lastActiveCueIdx = -1;

  const scrollRowSmoothly = (rowEl) => {
    if (!autoScrollEnabled || !rowEl) return;
    const cueListEl = container.querySelector("#trCueList");
    if (cueListEl && cueListEl.contains(document.activeElement)) {
      const tag = document.activeElement?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT") return;
    }
    if (cueListEl && cueListEl.scrollHeight > cueListEl.clientHeight + 8) {
      const targetTop = Math.max(0, rowEl.offsetTop - Math.round(cueListEl.clientHeight * 0.28));
      cueListEl.scrollTo({ top: targetTop, behavior: "smooth" });
    } else {
      rowEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const updateOverlay = (forceScroll = false) => {
    if (!player || !overlay) return;
    const t = player.currentTime || 0;
    let activeIdx = -1;
    const list = sess.cues || [];
    for (let i = 0; i < list.length; i += 1) {
      const c = list[i];
      if (t >= Number(c.start) && t <= Number(c.end)) {
        activeIdx = i;
        break;
      }
    }
    const changed = activeIdx !== lastActiveCueIdx || forceScroll;
    if (changed) {
      container.querySelectorAll(".tr-cue-row.playing").forEach((el) => el.classList.remove("playing"));
    }
    if (activeIdx < 0) {
      lastActiveCueIdx = -1;
      overlay.innerHTML = "";
      overlay.style.opacity = "0";
      return;
    }

    // Auto-flip pagination page when playback crosses page boundary (without resetting <video>!)
    if (changed && autoScrollEnabled && activeQaFilter === "all" && !activeCueQuery.trim()) {
      const targetPage = Math.floor(activeIdx / PAGE_SIZE) + 1;
      if (targetPage !== currentPage) {
        const cueListEl = container.querySelector("#trCueList");
        const editing = cueListEl && cueListEl.contains(document.activeElement) && ["TEXTAREA", "INPUT"].includes(document.activeElement?.tagName);
        if (!editing) {
          currentPage = targetPage;
          renderCueEditorRegion(container, ctx, sess, () => updateOverlay(false));
        }
      }
    }

    const rowEl = container.querySelector(`[data-cue-row="${activeIdx}"]`);
    if (rowEl && changed) {
      rowEl.classList.add("playing");
      scrollRowSmoothly(rowEl);
    }
    lastActiveCueIdx = activeIdx;

    const cue = list[activeIdx];
    const tgtTxt = String(cue.translatedText || "").trim();
    const srcTxt = String(cue.sourceText || "").trim();
    const primary = tgtTxt || srcTxt;
    const vcfg = sess.videoExportConfig || {};
    const tgtDir = langDir(sess.targetLang || "fa", ctx.catalog);
    const srcDir = langDir(sess.sourceLang || "en", ctx.catalog);

    let html = `<div class="tr-sub-line main" dir="${tgtTxt ? tgtDir : srcDir}">${esc(primary)}</div>`;
    if (vcfg.track === "bilingual" && tgtTxt && srcTxt) {
      html += `<div class="tr-sub-line sub" dir="${srcDir}">${esc(srcTxt)}</div>`;
    }
    overlay.innerHTML = html;
    overlay.style.opacity = "1";
  };

  // Render the cue editor section independently so video never reloads on page/filter changes
  renderCueEditorRegion(container, ctx, sess, () => updateOverlay(false));

  if (player) {
    player.addEventListener("timeupdate", () => updateOverlay(false));
    player.addEventListener("seeked", () => updateOverlay(true));
  }

  // Smart Audio Language Detection (TinyLID + Silero VAD)
  const runAutoDetectAudioLang = async (quietIfFailed = false) => {
    if (!sess.media?.storedFile) return;
    await runTrackedJob(
      container,
      ctx,
      () =>
        apiJson(`/api/translations/${encodeURIComponent(sess.id)}/detect-language`, {
          method: "POST",
          body: { session: sess, autoApply: true },
        }),
      async (res) => {
        Object.assign(sess, res.session);
        await ctx.refreshCatalog();
        const det = res.detection || {};
        if (det.language) {
          ctx.toast(`زبان گفتار تشخیص داده شد: ${det.faName || det.language} (${det.percent || 0}٪)`, "ok");
        } else if (!quietIfFailed) {
          ctx.toast("گفتاری برای تشخیص زبان در فایل یافت نشد", "err");
        }
        ctx.rerender();
      }
    );
  };

  container.querySelector("#trDetectAudioLangBtn")?.addEventListener("click", () => runAutoDetectAudioLang(false));
  container.querySelectorAll("[data-pick-src-lang]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const code = btn.dataset.pickSrcLang;
      if (!code || code === sess.sourceLang) return;
      sess.sourceLang = code;
      if (sess.targetLang === code) sess.targetLang = code === "fa" ? "en" : "fa";
      const li = findLangInfo(code, ctx.catalog);
      sess.asrModel = li.asrInstalledModel || li.asrModel || "";
      ctx.markTranslationDirty();
      ctx.rerender();
    });
  });

  // URL import via yt-dlp
  container.querySelector("#trFetchUrlBtn")?.addEventListener("click", async () => {
    const url = (container.querySelector("#trUrlInput")?.value || "").trim();
    if (!url) {
      ctx.toast("لینک یوتیوب یا ویدیو را وارد کنید", "err");
      return;
    }
    const quality = container.querySelector("#trUrlQualitySel")?.value || "720p";
    const grabSubtitles = Boolean(container.querySelector("#trUrlSubsChk")?.checked);
    await runTrackedJob(
      container,
      ctx,
      () =>
        apiJson(`/api/translations/${encodeURIComponent(sess.id)}/import-url`, {
          method: "POST",
          body: { session: sess, url, quality, grabSubtitles },
        }),
      async (res) => {
        Object.assign(sess, res.session);
        currentPage = 1;
        const capNote = res.grabbedCues ? ` + ${res.grabbedCues} خط زیرنویس آماده دریافت شد` : "";
        ctx.toast(`ویدیو از لینک دریافت شد${capNote}`, "ok");
        ctx.rerender();
        if (!res.grabbedCues) {
          await runAutoDetectAudioLang(true);
        }
      }
    );
  });

  // Media file upload (click + drag-and-drop)
  const handleMediaUpload = async (file) => {
    if (!file) return;
    const progWrap = container.querySelector("#trUploadProgWrap");
    const pctEl = container.querySelector("#trUploadPct");
    const fillEl = container.querySelector("#trUploadFill");
    if (progWrap) progWrap.style.display = "flex";
    try {
      await ctx.saveTranslationNow();
      const res = await uploadBinaryWithProgress(
        `/api/translations/${encodeURIComponent(sess.id)}/upload-media`,
        file,
        (pct) => {
          if (pctEl) pctEl.textContent = `${pct}%`;
          if (fillEl) fillEl.style.width = `${pct}%`;
        }
      );
      Object.assign(sess, res.session);
      ctx.toast(`فایل «${file.name}» بارگذاری شد — در حال تشخیص هوشمند زبان گفتار...`, "ok");
      ctx.rerender();
      await runAutoDetectAudioLang(true);
    } catch (err) {
      ctx.toast(err.message, "err");
    } finally {
      if (progWrap) progWrap.style.display = "none";
    }
  };

  container.querySelector("#trMediaFileInput")?.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) handleMediaUpload(f);
    e.target.value = "";
  });

  const mediaDrop = container.querySelector("#trMediaDropzone");
  if (mediaDrop) {
    mediaDrop.addEventListener("dragover", (e) => { e.preventDefault(); mediaDrop.classList.add("drag-over"); });
    mediaDrop.addEventListener("dragleave", () => mediaDrop.classList.remove("drag-over"));
    mediaDrop.addEventListener("drop", (e) => {
      e.preventDefault();
      mediaDrop.classList.remove("drag-over");
      const f = e.dataTransfer?.files?.[0];
      if (f) handleMediaUpload(f);
    });
  }

  // Subtitle file import
  const handleSubImport = async (file) => {
    if (!file) return;
    try {
      const content = await file.text();
      await ctx.saveTranslationNow();
      const res = await apiJson(`/api/translations/${encodeURIComponent(sess.id)}/import-subtitle`, {
        method: "POST",
        body: { filename: file.name, content },
      });
      Object.assign(sess, res.session);
      currentPage = 1;
      ctx.toast(`${res.cuesCount} خط زیرنویس وارد شد (زبان مبدأ: ${langLabel(res.detectedLang, ctx.catalog)})`, "ok");
      ctx.rerender();
    } catch (err) {
      ctx.toast(err.message, "err");
    }
  };

  container.querySelector("#trSubFileInput")?.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) handleSubImport(f);
    e.target.value = "";
  });

  const subDrop = container.querySelector("#trSubDropzone");
  if (subDrop) {
    subDrop.addEventListener("dragover", (e) => { e.preventDefault(); subDrop.classList.add("drag-over"); });
    subDrop.addEventListener("dragleave", () => subDrop.classList.remove("drag-over"));
    subDrop.addEventListener("drop", (e) => {
      e.preventDefault();
      subDrop.classList.remove("drag-over");
      const f = e.dataTransfer?.files?.[0];
      if (f) handleSubImport(f);
    });
  }

  const runExtract = async (alsoTranslate) => {
    await runTrackedJob(
      container,
      ctx,
      () =>
        apiJson(`/api/translations/${encodeURIComponent(sess.id)}/extract-and-translate`, {
          method: "POST",
          body: { session: sess, alsoTranslate },
        }),
      (res) => {
        Object.assign(sess, res.session);
        currentPage = 1;
        ctx.toast(
          alsoTranslate
            ? `${res.cuesCount} خط زیرنویس استخراج و ترجمه شد`
            : `${res.cuesCount} خط زیرنویس با TinyASR استخراج شد`,
          "ok"
        );
        ctx.rerender();
      }
    );
  };

  container.querySelector("#trExtractAndTranslateBtn")?.addEventListener("click", () => runExtract(true));
  container.querySelector("#trExtractOnlyBtn")?.addEventListener("click", () => runExtract(false));

  container.querySelector("#trRunAllCuesBtn")?.addEventListener("click", async () => {
    await runTrackedJob(
      container,
      ctx,
      () => apiJson(`/api/translations/${encodeURIComponent(sess.id)}/run`, { method: "POST", body: { session: sess } }),
      (res) => {
        Object.assign(sess, res.session);
        ctx.toast(`${res.count} خط زیرنویس ترجمه شد`, "ok");
        ctx.rerender();
      }
    );
  });

  container.querySelector("#trCleanupMediaBtn")?.addEventListener("click", async () => {
    if (!window.confirm("فایل ویدیو/صوت خام حذف شود؟ تمام زیرنویس‌ها، متن ترجمه و خروجی‌های قبلی حفظ خواهند شد.")) return;
    try {
      const res = await apiJson(`/api/translations/${encodeURIComponent(sess.id)}/cleanup-media`, { method: "POST", body: {} });
      Object.assign(sess, res.session);
      ctx.toast(`${res.freed_mb} مگابایت فضا آزاد شد`, "ok");
      ctx.rerender();
    } catch (err) {
      ctx.toast(err.message, "err");
    }
  });

  container.querySelector("#trRefreshExportsBtn")?.addEventListener("click", async () => {
    try {
      await ctx.saveTranslationNow();
      const res = await apiJson(`/api/translations/${encodeURIComponent(sess.id)}/export-files`, { method: "POST", body: {} });
      Object.assign(sess, res.session);
      ctx.toast("فایل‌های SRT، VTT و TXT با آخرین ویرایش‌ها بروزرسانی شدند", "ok");
      ctx.rerender();
    } catch (err) {
      ctx.toast(err.message, "err");
    }
  });

  container.querySelector("#trCopyAllTextBtn")?.addEventListener("click", async () => {
    const joined =
      (sess.cues || []).map((c) => String(c.translatedText || "").trim()).filter(Boolean).join("\n") ||
      sess.translatedText ||
      "";
    try {
      await navigator.clipboard.writeText(joined);
      ctx.toast("کل متن ترجمه‌شده در کلیپ‌بورد کپی شد", "ok");
    } catch {
      ctx.toast("دسترسی کلیپ‌بورد در دسترس نیست", "err");
    }
  });

  // Video export controls
  const syncVcfg = (key, val, shouldRerender = false) => {
    sess.videoExportConfig = { ...(sess.videoExportConfig || {}), [key]: val };
    ctx.markTranslationDirty();
    if (shouldRerender) {
      ctx.rerender();
    } else if (overlay && isVideo) {
      const v = sess.videoExportConfig;
      overlay.className = `tr-sub-overlay pos-${v.position || "bottom"} style-${v.style || "box"} size-${v.fontSize || "medium"}`;
      updateOverlay(false);
    }
  };
  container.querySelector("#trVidModeSel")?.addEventListener("change", (e) => syncVcfg("mode", e.target.value, true));
  container.querySelector("#trVidTrackSel")?.addEventListener("change", (e) => syncVcfg("track", e.target.value, false));
  container.querySelector("#trVidSizeSel")?.addEventListener("change", (e) => syncVcfg("fontSize", e.target.value, false));
  container.querySelector("#trVidStyleSel")?.addEventListener("change", (e) => syncVcfg("style", e.target.value, false));
  container.querySelector("#trVidPosSel")?.addEventListener("change", (e) => syncVcfg("position", e.target.value, false));

  container.querySelector("#trExportVideoBtn")?.addEventListener("click", async () => {
    await runTrackedJob(
      container,
      ctx,
      () => apiJson(`/api/translations/${encodeURIComponent(sess.id)}/export-video`, { method: "POST", body: { session: sess } }),
      (res) => {
        Object.assign(sess, res.session);
        ctx.toast(`ویدیوی زیرنویس‌دار آماده شد (${res.video.size_mb} MB)`, "ok");
        ctx.rerender();
      }
    );
  });

  // Auto-Dubbing controls
  const syncDcfg = (key, val, shouldRerender = false) => {
    sess.dubConfig = { ...(sess.dubConfig || {}), [key]: val };
    ctx.markTranslationDirty();
    if (shouldRerender) ctx.rerender();
  };
  container.querySelector("#trDubEngineSel")?.addEventListener("change", (e) => {
    const eng = e.target.value;
    sess.dubConfig = {
      ...(sess.dubConfig || {}),
      engine: eng,
      voice: eng === "gemini" ? "Sadaltager" : (sess.targetLang === "en" ? "en" : "fa"),
    };
    ctx.markTranslationDirty();
    ctx.rerender();
  });
  container.querySelector("#trDubVoiceSel")?.addEventListener("change", (e) => syncDcfg("voice", e.target.value, false));
  container.querySelector("#trDubOrigGainSel")?.addEventListener("change", (e) => syncDcfg("originalGain", Number(e.target.value), false));
  container.querySelector("#trDubMaxSpeedSel")?.addEventListener("change", (e) => syncDcfg("maxSpeed", Number(e.target.value), false));

  container.querySelector("#trRunDubBtn")?.addEventListener("click", async () => {
    await runTrackedJob(
      container,
      ctx,
      () => apiJson(`/api/translations/${encodeURIComponent(sess.id)}/dub`, { method: "POST", body: { session: sess } }),
      (res) => {
        Object.assign(sess, res.session);
        ctx.toast(`دوبلهٔ خودکار ${res.dub.cuesDubbed} خط آماده شد (${res.dub.size_mb} MB)`, "ok");
        ctx.rerender();
      }
    );
  });
}
