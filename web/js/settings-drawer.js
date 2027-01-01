/* Slide-over System Settings, Diagnostics, Gemini Keys, Global Glossary & Shortcuts Drawer */
import { apiJson } from "./api.js";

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
    this.activeTab = ["system", "glossary", "shortcuts"].includes(tab) ? tab : "system";
    this._updateTabButtons();
    this.bodyEl.innerHTML = `<div class="section-desc">در حال بارگذاری تنظیمات...</div>`;
    try {
      const [settings, storage, ttsInfo] = await Promise.all([
        apiJson("/api/settings"),
        apiJson("/api/system/storage"),
        apiJson("/api/tts/info"),
      ]);
      this.settings = settings;
      this.storage = storage;
      this.ttsInfo = ttsInfo;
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
    if (this.activeTab === "glossary") {
      this._renderGlossary();
    } else if (this.activeTab === "shortcuts") {
      this._renderShortcuts();
    } else {
      this._renderSystem();
    }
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
