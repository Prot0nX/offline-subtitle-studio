/* Slide-over Archive Drawer for Offline Translation & Subtitle Sessions */
import { apiJson } from "./api.js";

function esc(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fmtLangPair(src, tgt, catalog) {
  const byCode = new Map(((catalog && catalog.languages) || []).map((l) => [l.code, l.faName]));
  const nameOf = (c) => byCode.get(c) || ({ en: "انگلیسی", fa: "فارسی" }[c] || String(c || "").toUpperCase());
  return `${nameOf(src)} به ${nameOf(tgt)}`;
}

function fmtInputType(t) {
  if (t === "media") return "ویدیو/صوت";
  if (t === "subtitle") return "زیرنویس";
  return "متن";
}

export class ArchiveDrawer {
  constructor(handlers) {
    this.backdrop = document.getElementById("drawerBackdrop");
    this.drawer = document.getElementById("archiveDrawer");
    this.listEl = document.getElementById("archiveList");
    this.handlers = handlers;
    this.activeId = null;

    document.getElementById("closeDrawerBtn").addEventListener("click", () => this.close());
    this.backdrop.addEventListener("click", () => this.close());
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.drawer.classList.contains("open")) this.close();
    });
  }

  async open(activeId = null) {
    this.activeId = activeId;
    this.backdrop.classList.add("open");
    this.drawer.classList.add("open");
    await this._loadList();
  }

  async _loadList() {
    this.listEl.innerHTML = `<div class="section-desc">در حال بارگذاری...</div>`;
    try {
      const { sessions } = await apiJson("/api/translations");
      if (!sessions.length) {
        this.listEl.innerHTML = `<div class="section-desc">هنوز جلسه ترجمه یا زیرنویسی ذخیره نشده است.</div>`;
        return;
      }
      this.listEl.innerHTML = sessions
        .map(
          (s) => `
          <div class="archive-item ${s.id === this.activeId ? "active" : ""}">
            <div style="min-width:0;flex:1;cursor:pointer;" data-open-tr="${esc(s.id)}">
              <div style="font-weight:700;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(s.title)}</div>
              <div style="font-size:11.5px;color:var(--ink-3);display:flex;gap:6px;flex-wrap:wrap;">
                <span>${fmtInputType(s.inputType)}</span>
                <span>· ${fmtLangPair(s.sourceLang, s.targetLang, this.handlers.getCatalog?.())}</span>
                ${s.cuesCount ? `<span>· ${s.translatedCount}/${s.cuesCount} خط</span>` : ""}
                ${s.hasRawMedia && s.mediaSizeMb ? `<span class="mono">· ${s.mediaSizeMb} MB</span>` : ""}
              </div>
            </div>
            <button type="button" class="btn sm ghost danger" data-del-tr="${esc(s.id)}">حذف</button>
          </div>`
        )
        .join("");

      this.listEl.querySelectorAll("[data-open-tr]").forEach((el) => {
        el.addEventListener("click", async () => {
          await this.handlers.onOpen(el.dataset.openTr);
          this.close();
        });
      });
      this.listEl.querySelectorAll("[data-del-tr]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const delId = btn.dataset.delTr;
          if (!window.confirm("آیا از حذف کامل این جلسه ترجمه و فایل‌های آن مطمئن هستید؟")) return;
          await apiJson(`/api/translations/${encodeURIComponent(delId)}`, { method: "DELETE" });
          this.handlers.onToast("جلسه ترجمه حذف شد", "ok");
          if (delId === this.activeId) {
            await this.handlers.onDeletedActive();
            this.close();
          } else {
            this._loadList();
          }
        });
      });
    } catch (err) {
      this.listEl.innerHTML = `<div class="banner err">${esc(err.message)}</div>`;
    }
  }

  close() {
    this.backdrop.classList.remove("open");
    this.drawer.classList.remove("open");
  }
}
