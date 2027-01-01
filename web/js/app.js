/* Offline Subtitle Studio — Standalone App Controller */
import { apiJson, subscribeJob } from "./api.js";
import { ArchiveDrawer } from "./archive-drawer.js";
import { HistoryStack } from "./history.js";
import { SettingsDrawer } from "./settings-drawer.js";
import { renderTranslateWorkspace, resetTranslateViewState } from "./translate-workspace.js";

const state = {
  translation: null,
  status: null,
  ttsInfo: null,
  saveTimer: null,
};

const trHistory = new HistoryStack(40);

const translateShell = document.getElementById("translateShell");
const titleInput = document.getElementById("sessionTitleInput");
const saveState = document.getElementById("saveState");
const toastStack = document.getElementById("toastStack");
const undoBtn = document.getElementById("undoBtn");
const redoBtn = document.getElementById("redoBtn");

function toast(msg, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  toastStack.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

function updateUndoButtons() {
  if (undoBtn) undoBtn.disabled = !trHistory.canUndo();
  if (redoBtn) redoBtn.disabled = !trHistory.canRedo();
}

function pushTranslationUndo() {
  if (!state.translation) return;
  trHistory.push(state.translation);
  updateUndoButtons();
}

function performUndo() {
  if (!state.translation || !trHistory.canUndo()) return;
  const prev = trHistory.undo(state.translation);
  if (!prev) return;
  state.translation = prev;
  markTranslationDirty();
  rerender();
  toast("بازگشت (Undo) انجام شد", "");
}

function performRedo() {
  if (!state.translation || !trHistory.canRedo()) return;
  const next = trHistory.redo(state.translation);
  if (!next) return;
  state.translation = next;
  markTranslationDirty();
  rerender();
  toast("تکرار (Redo) انجام شد", "");
}

async function saveTranslationNow() {
  if (!state.translation) return;
  clearTimeout(state.saveTimer);
  saveState.textContent = "در حال ذخیره...";
  try {
    const saved = await apiJson(`/api/translations/${encodeURIComponent(state.translation.id)}`, {
      method: "PUT",
      body: state.translation,
    });
    state.translation.updatedAt = saved.updatedAt;
    saveState.textContent = "ذخیره شد";
  } catch {
    saveState.textContent = "خطای ذخیره";
  }
}

function markTranslationDirty() {
  saveState.textContent = "تغییر ذخیره نشده...";
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => {
    saveTranslationNow();
  }, 600);
}

function rerender() {
  titleInput.value = state.translation?.title || "";
  updateUndoButtons();
  const trCtx = {
    get translation() { return state.translation; },
    get status() { return state.status; },
    get ttsInfo() { return state.ttsInfo; },
    toast,
    markTranslationDirty,
    saveTranslationNow,
    pushTranslationUndo,
    rerender,
    installTranslateModels,
    installAsrModels,
    openSettings: (tab) => settingsDrawer.open(tab),
  };
  renderTranslateWorkspace(translateShell, trCtx);
}

async function refreshStatus() {
  state.status = await apiJson("/api/status");

  const asr = state.status.tinyasr || {};
  const dot = document.getElementById("asrDot");
  const lbl = document.getElementById("asrStatusLabel");
  if (asr.models_ready) {
    dot.className = "dot ok";
    lbl.textContent = `TinyASR (${(asr.installed_models || []).join(", ")})`;
  } else {
    dot.className = "dot warn";
    lbl.textContent = "نصب TinyASR";
  }

  const tr = state.status.tinytranslate || {};
  const trDot = document.getElementById("translateDot");
  const trLbl = document.getElementById("translateStatusLabel");
  if (tr.models_ready) {
    trDot.className = "dot ok";
    trLbl.textContent = "TinyTranslate (en ⇄ fa)";
  } else {
    trDot.className = "dot warn";
    trLbl.textContent = tr.binary_ready ? "نصب TinyTranslate" : "TinyTranslate (نیاز به ساخت)";
  }
}

async function refreshTtsInfo() {
  state.ttsInfo = await apiJson("/api/tts/info");
}

async function installAsrModels() {
  if (state.status?.tinyasr?.models_ready) {
    toast(`مدل‌های آفلاین TinyASR آماده هستند: ${(state.status.tinyasr.installed_models || []).join(" و ")}`, "ok");
    return;
  }
  try {
    toast("شروع دانلود مدل‌های TinyASR (fa و en-fa)...", "");
    const { jobId } = await apiJson("/api/asr/models/download", { method: "POST", body: { models: ["fa", "en-fa"] } });
    await subscribeJob(jobId, (u) => {
      document.getElementById("asrStatusLabel").textContent = `${u.progress || 0}%`;
    });
    await refreshStatus();
    toast("مدل‌های TinyASR با موفقیت آماده شدند", "ok");
    rerender();
  } catch (err) {
    toast(err.message, "err");
  }
}

async function installTranslateModels() {
  if (state.status?.tinytranslate?.models_ready) {
    toast("مدل‌های آفلاین TinyTranslate برای انگلیسی و فارسی آماده هستند (en ⇄ fa)", "ok");
    return;
  }
  try {
    toast("شروع دانلود بسته‌های آفلاین TinyTranslate (en و fa)...", "");
    const { jobId } = await apiJson("/api/translate/models/download", { method: "POST", body: { langs: ["en", "fa"] } });
    await subscribeJob(jobId, (u) => {
      document.getElementById("translateStatusLabel").textContent = `${u.progress || 0}%`;
    });
    await refreshStatus();
    toast("مدل‌های آفلاین TinyTranslate آماده شدند", "ok");
    rerender();
  } catch (err) {
    toast(err.message, "err");
  }
}

async function createAndOpenSession(inputType = "media") {
  const created = await apiJson("/api/translations", {
    method: "POST",
    body: { inputType, sourceLang: "en", targetLang: "fa" },
  });
  state.translation = created;
  trHistory.clear();
  resetTranslateViewState();
  rerender();
  return created;
}

async function openSessionById(tid) {
  state.translation = await apiJson(`/api/translations/${encodeURIComponent(tid)}`);
  trHistory.clear();
  resetTranslateViewState();
  rerender();
}

const archiveDrawer = new ArchiveDrawer({
  onOpen: openSessionById,
  onDeletedActive: async () => {
    const { sessions } = await apiJson("/api/translations");
    if (sessions.length) await openSessionById(sessions[0].id);
    else await createAndOpenSession("media");
  },
  onToast: toast,
});

const settingsDrawer = new SettingsDrawer({
  getStatus: () => state.status,
  onSettingsUpdated: async () => {
    await Promise.all([refreshStatus(), refreshTtsInfo()]);
    rerender();
  },
  onToast: toast,
});

// Topbar bindings
titleInput.addEventListener("input", () => {
  if (!state.translation) return;
  state.translation.title = titleInput.value;
  markTranslationDirty();
});

document.getElementById("asrStatusBtn").addEventListener("click", installAsrModels);
document.getElementById("translateStatusBtn").addEventListener("click", installTranslateModels);

document.getElementById("newSessionBtn").addEventListener("click", async () => {
  await saveTranslationNow();
  await createAndOpenSession(state.translation?.inputType || "media");
  toast("جلسه ترجمه و زیرنویس جدید ایجاد شد", "ok");
});

document.getElementById("archiveBtn").addEventListener("click", () => {
  archiveDrawer.open(state.translation?.id || null);
});

undoBtn?.addEventListener("click", performUndo);
redoBtn?.addEventListener("click", performRedo);
document.getElementById("settingsBtn")?.addEventListener("click", () => settingsDrawer.open("system"));

// Global keyboard shortcuts
window.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "s") {
    e.preventDefault();
    saveTranslationNow().then(() => toast("ذخیره شد", "ok"));
    return;
  }
  const tag = (document.activeElement && document.activeElement.tagName) || "";
  const inText = ["INPUT", "TEXTAREA", "SELECT"].includes(tag);
  if (mod && !inText && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) performRedo();
    else performUndo();
    return;
  }
  if (mod && e.key.toLowerCase() === "f") {
    const searchEl = document.getElementById("trCueSearch");
    if (searchEl) {
      e.preventDefault();
      searchEl.focus();
      searchEl.select();
    }
    return;
  }
  if (e.code === "Space" && !inText && tag !== "BUTTON") {
    const mediaEl = document.getElementById("trMediaPlayer");
    if (mediaEl) {
      e.preventDefault();
      if (mediaEl.paused) mediaEl.play().catch(() => {});
      else mediaEl.pause();
    }
  }
});

// Theme toggle (Graphite Dark default / Light)
const savedTheme = localStorage.getItem("oss_theme") || "dark";
if (savedTheme === "light") document.documentElement.setAttribute("data-theme", "light");
document.getElementById("themeToggleBtn").addEventListener("click", () => {
  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  if (isLight) {
    document.documentElement.removeAttribute("data-theme");
    localStorage.setItem("oss_theme", "dark");
  } else {
    document.documentElement.setAttribute("data-theme", "light");
    localStorage.setItem("oss_theme", "light");
  }
});

// Bootstrap
async function init() {
  try {
    await Promise.all([refreshStatus(), refreshTtsInfo()]);
    const { sessions } = await apiJson("/api/translations");
    if (sessions.length) {
      await openSessionById(sessions[0].id);
    } else {
      await createAndOpenSession("media");
    }
  } catch (err) {
    toast("خطا در اتصال به سرور محلی: " + err.message, "err");
  }
}

init();
