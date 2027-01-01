/* Slide-over System Settings, Language Model Manager, Diagnostics, Gemini Keys, Global Glossary & Shortcuts Drawer */
import { apiJson, subscribeJob } from "./api.js";

function esc(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function statusBadge(ok, okTxt, warnTxt) {
  return `<span class="sys-badge ${ok ? "ok" : "warn"}"><span class="dot ${ok ? "ok" : "warn"}"></span><span>${ok ? okTxt : warnTxt}</span></span>`;
}

export class SettingsDrawer {
  constructor(handlers) {
    this.backdrop = document.getElementById("settingsBackdrop");
    this.drawer = document.getElementById("settingsDrawer");
    this.bodyEl = document.getElementById("settingsBody");
    this.tabs = document.querySelectorAll("[data-settings-tab]");
    this.handlers = handlers;
    this.activeTab = "system";
    this.settings = null;
    this.storage = null;
    this.ttsInfo = null;
    this.catalog = null;
    this.langQuery = "";
    this.langFilter = "popular"; // popular | installed | all
    this.installing = false;

    document.getElementById("closeSettingsBtn").addEventListener("click", () => this.close());
    this.backdrop.addEventListener("click", () => this.close());
    this.tabs.forEach((btn) => {
      btn.addEventListener("click", () => this.switchTab(btn.dataset.settingsTab));
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.drawer.classList.contains("open")) this.close();
    });
  }

  async open(tab = "system") {
    this.backdrop.classList.add("open");
    this.drawer.classList.add("open");
    this.activeTab = ["system", "languages", "glossary", "shortcuts"].includes(tab) ? tab : "system";
    this._updateTabButtons();
    this.bodyEl.innerHTML = `<div class="section-desc">در حال بارگذاری...</div>`;
    try {
      const [settings, storage, ttsInfo, catalog] = await Promise.all([
        apiJson("/api/settings"),
        apiJson("/api/system/storage"),
        apiJson("/api/tts/info"),
        apiJson("/api/languages"),
      ]);
      this.settings = settings;
      this.storage = storage;
      this.ttsInfo = ttsInfo;
      this.catalog = catalog;
      this._render();
    } catch (err) {
      this.bodyEl.innerHTML = `<div class="banner err">${esc(err.message)}</div>`;
    }
  }

  switchTab(tab) {
    this.activeTab = tab;
    this._updateTabButtons();
    this._render();
  }

  _updateTabButtons() {
    this.tabs.forEach((b) => b.classList.toggle("active", b.dataset.settingsTab === this.activeTab));
  }

  _render() {
    if (!this.settings) return;
    if (this.activeTab === "languages") {
      this._renderLanguages();
    } else if (this.activeTab === "glossary") {
      this._renderGlossary();
    } else if (this.activeTab === "shortcuts") {
      this._renderShortcuts();
    } else {
      this._renderSystem();
    }
  }

  _renderLanguages() {
    const cat = this.catalog || { languages: [], coreReady: false, vadReady: false, lidReady: false };
    const allLangs = cat.languages || [];
    const installedList = allLangs.filter((l) => l.translateInstalled || l.asrInstalled);
    const popularList = allLangs.filter((l) => l.popular);
    const q = this.langQuery.trim().toLowerCase();

    let visible = allLangs;
    if (q) {
      visible = allLangs.filter(
        (l) =>
          l.faName.toLowerCase().includes(q) ||
          l.enName.toLowerCase().includes(q) ||
          l.native.toLowerCase().includes(q) ||
          l.code.toLowerCase().includes(q)
      );
    } else if (this.langFilter === "installed") {
      visible = installedList;
    } else if (this.langFilter === "popular") {
      visible = popularList;
    }

    this.bodyEl.innerHTML = `
      <div class="settings-stack">
        <div class="settings-group">
          <div class="row-between">
            <div>
              <h3 class="tr-subhead">مدیریت مدل‌های زبانی آفلاین (${allLangs.length} زبان)</h3>
              <p class="section-desc">هر زبان با یک کلیک شامل مدل ترجمه (~۱۸MB) و مدل گفتار ASR (~۳۲MB) نصب یا حذف می‌شود.</p>
            </div>
          </div>

          <div class="sys-grid">
            <div class="sys-row">
              <span>هسته مشترک TinyTranslate + Silero VAD</span>
              ${statusBadge(Boolean(cat.coreReady && cat.vadReady), "آماده", "نصب خودکار با اولین زبان")}
            </div>
            <div class="sys-row">
              <span>تشخیص خودکار زبان صوت (TinyLID · 3.8MB)</span>
              <div class="row" style="gap:6px;">
                ${statusBadge(Boolean(cat.lidReady), "آماده", "نصب‌نشده")}
                ${!cat.lidReady ? `<button type="button" class="btn sm primary" id="installLidBtn" ${this.installing ? "disabled" : ""}>نصب TinyLID</button>` : ""}
              </div>
            </div>
          </div>
        </div>

        <div id="langMgrProgWrap" class="prog-box" style="display:none;">
          <div class="row-between">
            <span id="langMgrProgStage" style="font-size:12.5px;font-weight:600;"></span>
            <div class="row">
              <span class="mono" id="langMgrProgPct" style="font-size:12px;color:var(--ink-3);">0%</span>
              <button type="button" class="btn sm danger" id="langMgrCancelBtn">لغو</button>
            </div>
          </div>
          <div class="prog-track"><div class="prog-fill" id="langMgrProgFill"></div></div>
        </div>

        <div class="settings-group">
          <input type="search" id="langSearchInp" class="input" placeholder="جستجوی زبان (مثلاً آلمانی، عربی، ترکی، German، de)..." value="${esc(this.langQuery)}" />
          <div class="row" style="gap:6px;">
            <button type="button" class="qa-pill ${!q && this.langFilter === "popular" ? "active" : ""}" data-lang-filter="popular">پرکاربرد (${popularList.length})</button>
            <button type="button" class="qa-pill ${!q && this.langFilter === "installed" ? "active" : ""}" data-lang-filter="installed">نصب‌شده (${installedList.length})</button>
            <button type="button" class="qa-pill ${!q && this.langFilter === "all" ? "active" : ""}" data-lang-filter="all">همه زبان‌ها (${allLangs.length})</button>
          </div>
        </div>

        <div class="lang-mgr-list">
          ${!visible.length ? `<div class="section-desc">زبانی با این فیلتر یافت نشد.</div>` : visible.map((l) => {
            const fullyReady = l.translateInstalled && (!l.asrSupported || l.asrInstalled);
            const anyInstalled = l.translateInstalled || l.asrInstalled;
            const asrTag = !l.asrSupported
              ? `<span class="lang-pill-tag">فقط ترجمه متن/زیرنویس</span>`
              : l.asrInstalled
                ? `<span class="lang-pill-tag ok">گفتار ASR: ${esc(l.asrInstalledModel)} (${l.asrDiskMb} MB)</span>`
                : `<span class="lang-pill-tag">گفتار ASR: ${esc(l.asrModel)} (~${l.asrMb} MB)</span>`;
            const trTag = l.translateInstalled
              ? `<span class="lang-pill-tag ok">ترجمه: آماده (${l.translateDiskMb} MB)</span>`
              : `<span class="lang-pill-tag">ترجمه: ~${l.translateMb} MB</span>`;
            return `
              <div class="lang-mgr-row ${fullyReady ? "installed" : ""}">
                <div class="lang-mgr-info">
                  <div class="lang-mgr-title">
                    <span>${esc(l.faName)}</span>
                    <span style="font-size:12px;color:var(--ink-3);font-weight:500;">${esc(l.native !== l.faName ? l.native : l.enName)}</span>
                    <span class="lang-code-badge">${esc(l.code)}</span>
                    ${l.rtl ? `<span class="lang-code-badge">RTL</span>` : ""}
                  </div>
                  <div class="lang-mgr-badges">${trTag}${asrTag}</div>
                </div>
                <div class="lang-mgr-actions">
                  ${!l.translateInstalled && l.asrSupported && !l.asrInstalled ? `
                    <button type="button" class="btn sm primary" data-inst-full="${esc(l.code)}" ${this.installing ? "disabled" : ""}>نصب کامل</button>
                    <button type="button" class="btn sm ghost" data-inst-tr="${esc(l.code)}" ${this.installing ? "disabled" : ""}>فقط ترجمه</button>
                  ` : ""}
                  ${!l.translateInstalled && (!l.asrSupported || l.asrInstalled) ? `
                    <button type="button" class="btn sm primary" data-inst-tr="${esc(l.code)}" ${this.installing ? "disabled" : ""}>+ ترجمه</button>
                  ` : ""}
                  ${l.translateInstalled && l.asrSupported && !l.asrInstalled ? `
                    <button type="button" class="btn sm" data-inst-asr="${esc(l.code)}" ${this.installing ? "disabled" : ""}>+ گفتار ASR</button>
                  ` : ""}
                  ${anyInstalled ? `
                    <button type="button" class="btn sm ghost danger" data-del-lang="${esc(l.code)}" ${this.installing ? "disabled" : ""} title="حذف فایل‌های مدل این زبان برای آزادسازی فضا">حذف</button>
                  ` : ""}
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;

    const runInstall = async (payload, okMsg) => {
      if (this.installing) return;
      this.installing = true;
      const wrap = this.bodyEl.querySelector("#langMgrProgWrap");
      const stageEl = this.bodyEl.querySelector("#langMgrProgStage");
      const pctEl = this.bodyEl.querySelector("#langMgrProgPct");
      const fillEl = this.bodyEl.querySelector("#langMgrProgFill");
      const cancelBtn = this.bodyEl.querySelector("#langMgrCancelBtn");
      if (wrap) wrap.style.display = "flex";
      if (stageEl) stageEl.textContent = "در حال شروع دانلود...";
      if (fillEl) fillEl.style.width = "3%";
      try {
        const { jobId } = await apiJson("/api/languages/install", { method: "POST", body: payload });
        if (cancelBtn) {
          cancelBtn.onclick = () => apiJson(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" }).catch(() => {});
        }
        const res = await subscribeJob(jobId, (u) => {
          const p = Number(u.progress || 0);
          if (stageEl) stageEl.textContent = u.stage || "";
          if (pctEl) pctEl.textContent = `${p}%`;
          if (fillEl) fillEl.style.width = `${p}%`;
        });
        this.catalog = res.catalog || (await apiJson("/api/languages"));
        this.storage = await apiJson("/api/system/storage");
        await this.handlers.onSettingsUpdated();
        this.handlers.onToast(okMsg, "ok");
      } catch (err) {
        this.handlers.onToast(err.message, "err");
      } finally {
        this.installing = false;
        this._renderLanguages();
      }
    };

    const searchInp = this.bodyEl.querySelector("#langSearchInp");
    searchInp?.addEventListener("input", () => {
      const pos = searchInp.selectionStart || searchInp.value.length;
      this.langQuery = searchInp.value;
      this._renderLanguages();
      const refreshed = this.bodyEl.querySelector("#langSearchInp");
      if (refreshed) {
        refreshed.focus();
        refreshed.setSelectionRange(pos, pos);
      }
    });

    this.bodyEl.querySelectorAll("[data-lang-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.langQuery = "";
        this.langFilter = btn.dataset.langFilter;
        this._renderLanguages();
      });
    });

    this.bodyEl.querySelector("#installLidBtn")?.addEventListener("click", () => {
      runInstall({ langs: [], includeTranslate: false, includeAsr: false, includeLid: true }, "مدل تشخیص خودکار زبان صوت (TinyLID) نصب شد");
    });

    this.bodyEl.querySelectorAll("[data-inst-full]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.dataset.instFull;
        runInstall({ langs: [code], includeTranslate: true, includeAsr: true }, `مدل‌های کامل زبان «${code}» نصب شدند`);
      });
    });
    this.bodyEl.querySelectorAll("[data-inst-tr]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.dataset.instTr;
        runInstall({ langs: [code], includeTranslate: true, includeAsr: false }, `مدل ترجمه زبان «${code}» نصب شد`);
      });
    });
    this.bodyEl.querySelectorAll("[data-inst-asr]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.dataset.instAsr;
        runInstall({ langs: [code], includeTranslate: false, includeAsr: true }, `مدل گفتار (ASR) زبان «${code}» نصب شد`);
      });
    });
    this.bodyEl.querySelectorAll("[data-del-lang]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const code = btn.dataset.delLang;
        const info = allLangs.find((x) => x.code === code);
        const shared = info && info.asrInstalledModel && (info.asrSharedWith || []).length > 1
          ? `\nتوجه: مدل گفتار ${info.asrInstalledModel} بین زبان‌های (${info.asrSharedWith.join(", ")}) مشترک است و حذف خواهد شد.`
          : "";
        if (!window.confirm(`آیا از حذف فایل‌های مدل «${info?.faName || code}» برای آزادسازی فضا مطمئن هستید؟${shared}`)) return;
        try {
          const res = await apiJson(`/api/languages/${encodeURIComponent(code)}?kind=all`, { method: "DELETE" });
          this.catalog = res.catalog;
          this.storage = await apiJson("/api/system/storage");
          await this.handlers.onSettingsUpdated();
          this.handlers.onToast(`مدل‌های «${info?.faName || code}» حذف شدند (${res.freed_mb} MB آزاد شد)`, "ok");
          this._renderLanguages();
        } catch (err) {
          this.handlers.onToast(err.message, "err");
        }
      });
    });
  }

  _renderSystem() {
    const s = this.settings;
    const st = this.handlers.getStatus() || {};
    const stor = this.storage || { total_mb: 0, buckets: {} };
    const b = stor.buckets || {};
    const gemKeys = (this.ttsInfo && this.ttsInfo.gemini && this.ttsInfo.gemini.keys) || [];

    this.bodyEl.innerHTML = `
      <div class="settings-stack">
        <div class="settings-group">
          <h3 class="tr-subhead">سلامت ابزارها و موتورهای محلی</h3>
          <div class="sys-grid">
            <div class="sys-row"><span>FFmpeg (زیرنویس Hardsub/Softsub و دوبله)</span>${statusBadge(Boolean(st.ffmpeg), "آماده", "یافت نشد")}</div>
            <div class="sys-row"><span>yt-dlp (دریافت لینک یوتیوب)</span>${statusBadge(Boolean(st.ytdlp), "آماده", "نصب نیست")}</div>
            <div class="sys-row"><span>TinyASR (صوت به زیرنویس)</span>${statusBadge(Boolean(st.tinyasr?.models_ready), "آماده", "نیاز به نصب")}</div>
            <div class="sys-row"><span>TinyTranslate (en ⇄ fa)</span>${statusBadge(Boolean(st.tinytranslate?.models_ready), "آماده", "نیاز به نصب")}</div>
            <div class="sys-row"><span>موتور دوبله (Pokka / Gemini)</span>${statusBadge(true, st.pokka?.available ? "متصل به ریپوی پوکا" : "حالت مستقل فعال", "")}</div>
          </div>
        </div>

        <div class="tr-divider"></div>

        <div class="settings-group">
          <h3 class="tr-subhead">تنظیمات پردازش و اتصال Pokka</h3>
          <div class="field">
            <label for="setThreadsInp"><span>تعداد هسته‌های CPU برای TinyASR و TinyTranslate</span><span class="mono">حداکثر: ${s.cpuCount || 4}</span></label>
            <input id="setThreadsInp" class="input mono" type="number" min="1" max="16" value="${Number(s.threads || 4)}" />
          </div>
          <div class="field">
            <label for="setPokkaDirInp">مسیر مخزن pokka-voice-studio (اختیاری — در صورت نبود، حالت مستقل فعال است)</label>
            <input id="setPokkaDirInp" class="input" dir="ltr" value="${esc(s.pokkaDir || "")}" placeholder="C:\\Users\\...\\pokka-voice-studio" />
          </div>
          <button type="button" class="btn primary sm" id="saveSysSettingsBtn">ذخیره و اعمال تنظیمات</button>
        </div>

        <div class="tr-divider"></div>

        <div class="settings-group">
          <div class="row-between">
            <h3 class="tr-subhead">کلیدهای Gemini API (برای دوبله آنلاین — ${gemKeys.length} کلید)</h3>
            ${gemKeys.length ? `<button type="button" class="btn sm ghost" id="resetGemKeysBtn">ریست سلامت</button>` : ""}
          </div>
          <div class="row">
            <input id="newGemKeyInp" class="input mono" style="flex:1;" type="password" placeholder="افزودن کلید Gemini API..." />
            <button type="button" class="btn sm primary" id="addGemKeyBtn">افزودن</button>
          </div>
          ${gemKeys.length ? `
            <div class="glossary-list">
              ${gemKeys.map((k) => `
                <div class="glossary-item">
                  <div style="min-width:0;flex:1;">
                    <strong style="font-size:12.5px;">${esc(k.label || k.id)}</strong>
                    <span class="mono" style="font-size:11.5px;color:var(--ink-3);margin-inline-start:8px;">${esc(k.masked || "***")}</span>
                  </div>
                  <button type="button" class="btn sm ghost danger" data-del-key="${esc(k.id)}">حذف</button>
                </div>
              `).join("")}
            </div>
          ` : `<div class="section-desc">برای دوبله آفلاین با Pokka نیازی به کلید API نیست.</div>`}
        </div>

        <div class="tr-divider"></div>

        <div class="settings-group">
          <div class="row-between">
            <h3 class="tr-subhead">مدیریت فضای دیسک (<span class="mono">${stor.total_mb || 0} MB</span>)</h3>
            <button type="button" class="btn sm" id="cleanTempBtn">پاک‌سازی فایل‌های موقت</button>
          </div>
          <div class="sys-grid">
            <div class="sys-row"><span>جلسات ترجمه و ویدیوها</span><span class="mono">${b.translations?.size_mb ?? 0} MB (${b.translations?.files ?? 0} فایل)</span></div>
            <div class="sys-row"><span>مدل‌های TinyASR</span><span class="mono">${b.tinyasrModels?.size_mb ?? 0} MB</span></div>
            <div class="sys-row"><span>مدل‌های TinyTranslate</span><span class="mono">${b.tinytranslateModels?.size_mb ?? 0} MB</span></div>
          </div>
        </div>
      </div>
    `;

    this.bodyEl.querySelector("#saveSysSettingsBtn").addEventListener("click", async () => {
      const threads = Number(this.bodyEl.querySelector("#setThreadsInp").value) || 4;
      const pokkaDir = this.bodyEl.querySelector("#setPokkaDirInp").value.trim();
      try {
        const res = await apiJson("/api/settings", { method: "PUT", body: { threads, pokkaDir } });
        this.settings = res.settings;
        this.ttsInfo = await apiJson("/api/tts/info");
        await this.handlers.onSettingsUpdated();
        this.handlers.onToast("تنظیمات ذخیره و بلافاصله اعمال شد", "ok");
        this._renderSystem();
      } catch (err) {
        this.handlers.onToast(err.message, "err");
      }
    });

    this.bodyEl.querySelector("#addGemKeyBtn").addEventListener("click", async () => {
      const inp = this.bodyEl.querySelector("#newGemKeyInp");
      const val = (inp.value || "").trim();
      if (!val) return;
      try {
        await apiJson("/api/tts/gemini/keys", { method: "POST", body: { keys: val, persist: true } });
        inp.value = "";
        this.ttsInfo = await apiJson("/api/tts/info");
        await this.handlers.onSettingsUpdated();
        this.handlers.onToast("کلید Gemini ذخیره شد", "ok");
        this._renderSystem();
      } catch (err) {
        this.handlers.onToast(err.message, "err");
      }
    });

    this.bodyEl.querySelector("#resetGemKeysBtn")?.addEventListener("click", async () => {
      await apiJson("/api/tts/gemini/keys/reset", { method: "POST", body: {} });
      this.ttsInfo = await apiJson("/api/tts/info");
      this.handlers.onToast("سلامت کلیدهای Gemini بازنشانی شد", "ok");
    });

    this.bodyEl.querySelectorAll("[data-del-key]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await apiJson(`/api/tts/gemini/keys/${encodeURIComponent(btn.dataset.delKey)}`, { method: "DELETE" });
          this.ttsInfo = await apiJson("/api/tts/info");
          await this.handlers.onSettingsUpdated();
          this.handlers.onToast("کلید Gemini حذف شد", "ok");
          this._renderSystem();
        } catch (err) {
          this.handlers.onToast(err.message, "err");
        }
      });
    });

    this.bodyEl.querySelector("#cleanTempBtn").addEventListener("click", async () => {
      try {
        const res = await apiJson("/api/system/cleanup-temp", { method: "POST", body: {} });
        this.storage = res.storage;
        this.handlers.onToast(`${res.removedFiles} فایل موقت حذف شد (${res.freed_mb} MB آزاد شد)`, "ok");
        this._renderSystem();
      } catch (err) {
        this.handlers.onToast(err.message, "err");
      }
    });
  }

  _renderGlossary() {
    const items = this.settings.glossary || [];
    this.bodyEl.innerHTML = `
      <div class="settings-stack">
        <div class="settings-group">
          <div class="row-between">
            <div>
              <h3 class="tr-subhead">واژه‌نامه اختصاصی و قفل نام برندها</h3>
              <p class="section-desc">اصطلاحات این فهرست با توکن بومی TinyTranslate محافظت می‌شوند تا هرگز غلط ترجمه نشوند.</p>
            </div>
            <button type="button" class="btn sm" id="loadGlossaryPresetsBtn">افزودن بسته پیش‌فرض تک</button>
          </div>

          <div class="glossary-add-box">
            <div class="grid-2">
              <input id="glSrcInp" class="input" placeholder="عبارت مبدأ (مثلاً OpenAI)" />
              <input id="glTgtInp" class="input" placeholder="معادل قفل‌شده (مثلاً اپن‌ای‌آی)" />
            </div>
            <div class="row-between">
              <select id="glModeSel" class="select tr-compact-sel">
                <option value="replace">جایگزین با معادل دلخواه</option>
                <option value="keep">حفظ عین عبارت بدون ترجمه</option>
              </select>
              <button type="button" class="btn primary sm" id="glAddBtn">+ افزودن به واژه‌نامه</button>
            </div>
          </div>
        </div>

        <div class="tr-divider"></div>

        <div class="glossary-list">
          ${!items.length ? `<div class="section-desc">هنوز عبارتی ثبت نشده است. می‌توانید «بسته پیش‌فرض تک» را اضافه کنید یا واژه‌های دلخواهتان را وارد کنید.</div>` : items.map((g, idx) => `
            <div class="glossary-item">
              <div style="min-width:0;flex:1;">
                <div style="font-weight:700;font-size:13px;">${esc(g.source)} <span style="color:var(--ink-3);">←</span> <span style="color:var(--accent-text);">${esc(g.mode === "keep" ? g.source : g.target)}</span></div>
                <div style="font-size:11.5px;color:var(--ink-3);">${g.mode === "keep" ? "حفظ عین واژه" : "معادل ثابت"}</div>
              </div>
              <button type="button" class="btn ghost sm danger" data-del-gl="${idx}">حذف</button>
            </div>
          `).join("")}
        </div>
      </div>
    `;

    const persistGlossary = async (nextList, msg) => {
      try {
        const res = await apiJson("/api/settings", { method: "PUT", body: { glossary: nextList } });
        this.settings = res.settings;
        await this.handlers.onSettingsUpdated();
        this.handlers.onToast(msg, "ok");
        this._renderGlossary();
      } catch (err) {
        this.handlers.onToast(err.message, "err");
      }
    };

    const modeSel = this.bodyEl.querySelector("#glModeSel");
    const tgtInp = this.bodyEl.querySelector("#glTgtInp");
    modeSel.addEventListener("change", () => {
      tgtInp.disabled = modeSel.value === "keep";
      if (modeSel.value === "keep") tgtInp.value = "";
    });

    this.bodyEl.querySelector("#glAddBtn").addEventListener("click", () => {
      const src = (this.bodyEl.querySelector("#glSrcInp").value || "").trim();
      const mode = modeSel.value;
      const tgt = mode === "keep" ? src : (tgtInp.value || "").trim();
      if (!src || (mode === "replace" && !tgt)) {
        this.handlers.onToast("عبارت مبدأ و معادل آن را وارد کنید", "err");
        return;
      }
      persistGlossary([...items, { source: src, target: tgt, mode, caseSensitive: false }], "به واژه‌نامه اضافه شد");
    });

    this.bodyEl.querySelector("#loadGlossaryPresetsBtn").addEventListener("click", () => {
      const presets = this.settings.glossaryPresets || [];
      persistGlossary([...items, ...presets], "اصطلاحات پرکاربرد تکنولوژی به واژه‌نامه اضافه شد");
    });

    this.bodyEl.querySelectorAll("[data-del-gl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = items.filter((_, i) => i !== Number(btn.dataset.delGl));
        persistGlossary(next, "عبارت از واژه‌نامه حذف شد");
      });
    });
  }

  _renderShortcuts() {
    const rows = [
      { keys: "Space", desc: "پخش یا توقف پخش‌کننده ویدیو و صوت" },
      { keys: "Ctrl + S", desc: "ذخیره فوری جلسه ترجمه فعال" },
      { keys: "Ctrl + Z", desc: "بازگشت به تغییر قبلی (Undo)" },
      { keys: "Ctrl + Shift + Z", desc: "تکرار تغییر بازگردانده‌شده (Redo)" },
      { keys: "Ctrl + F", desc: "پرش سریع به کادر جستجوی خطوط زیرنویس" },
      { keys: "Esc", desc: "بستن کشوی آرشیو یا تنظیمات" },
    ];
    this.bodyEl.innerHTML = `
      <div class="settings-stack">
        <div class="settings-group">
          <h3 class="tr-subhead">کلیدهای میانبر</h3>
          <div class="sys-grid">
            ${rows.map((r) => `
              <div class="sys-row">
                <span>${esc(r.desc)}</span>
                <kbd class="kbd-chip mono">${esc(r.keys)}</kbd>
              </div>
            `).join("")}
          </div>
        </div>
      </div>
    `;
  }

  close() {
    this.backdrop.classList.remove("open");
    this.drawer.classList.remove("open");
  }
}
