<div dir="rtl">

# Offline Subtitle Studio — استودیوی آفلاین زیرنویس، ترجمه و زیرنویس زنده

**استودیوی محلی، سریع و تمام‌فارسی (RTL)** برای **زیرنویس زندهٔ صدای سیستم (یوتیوب، فیلم و کورس‌های آنلاین)**، **استخراج خودکار زیرنویس از ویدیو و صوت**، **ترجمهٔ ۱۰۰٪ آفلاین ۸۲ زبان**، **ویرایش حرفه‌ای با تایم‌لاین موج صدا**، **ساخت ویدیوی Hardsub / Softsub** و **دوبلهٔ صوتی** — تماماً روی سیستم خودتان، بدون نیاز به اینترنت، بدون کلید API پولی و بدون ارسال هیچ فایلی به سرور ابری.

</div>

<p align="center">
  <img alt="Offline 100%" src="https://img.shields.io/badge/Offline-100%25%20Local-22c55e?style=flat-square" />
  <img alt="Native Rust" src="https://img.shields.io/badge/Engine-Rust%20(TinyASR%20%2B%20TinyTranslate)-f97316?style=flat-square" />
  <img alt="Languages" src="https://img.shields.io/badge/Languages-82%20Translate%20%7C%2038%20ASR-3b82f6?style=flat-square" />
  <img alt="Live Captions" src="https://img.shields.io/badge/Windows-Live%20WASAPI%20Overlay-eab308?style=flat-square" />
  <img alt="License MIT" src="https://img.shields.io/badge/License-MIT-94a3b8?style=flat-square" />
</p>

---

<div dir="rtl">

## تصاویر محیط پنل

### ۱. نمای ویرایشگر استودیو ۲ (ویرایشگر دوزبانه، تایم‌لاین موج صدا و کنترل کیفیت)

</div>

![Offline Subtitle Studio 2.0 — Editorial Workspace & Waveform Timeline](docs/screenshots/studio-editor.png)

<div dir="rtl">

> محیط ویرایشگر خطوط دوزبانه با فیلترهای کنترل کیفیت فارسی (`CPS`، طول خط، هم‌پوشانی)، تایم‌لاین صوتی پایین صفحه، استودیوی استایل Hardsub، دوبله و صف پردازش دسته‌ای.

### ۲. نمای زیرنویس زندهٔ صدای سیستم + پیش‌نمایش پنجرهٔ شناور رول‌آپ

</div>

![Offline Subtitle Studio — Live System Audio Captions & Smart 2-Line Roll-up](docs/screenshots/live-captions.png)

<div dir="rtl">

> دریافت مستقیم صدای در حال پخش ویندوز (`WASAPI Loopback`) با پیش‌نمایش ۱:۱ رول‌آپ دوسطری، انتخاب حالت **فقط ترجمه / دوزبانه / فقط اصلی**، ریتم **کلمه‌به‌کلمه / خط‌به‌خط**، اسلایدر **فرصت خواندن هوشمند** و قفل عبور کلیک (`Ctrl+Shift+L`).

---

## امکانات و قابلیت‌های اصلی

### 🎙️ زیرنویس زندهٔ صدای سیستم و پنجرهٔ شناور (Windows Live Captions)
- **شنود مستقیم صدای در حال پخش سیستم (`WASAPI Loopback`)**: بدون نیاز به کابل مجازی یا تنظیمات پیچیده؛ صدای خروجی پیش‌فرض ویندوز (یوتیوب در کروم، فیلم، پادکست، جلسات و کورس‌های آموزشی) یا هر میکروفون دیگری را زنده دریافت می‌کند.
- **رول‌آپ دوسطری هوشمند + برش خودکار عبارات طولانی**:
  - در گفتار پیوستهٔ بدون مکث، عبارات ۸ تا ۱۲ کلمه‌ای (روی نقطه/ویرگول یا حرف ربط) خودکار تثبیت و به **خط بالا** منتقل می‌شوند تا هیچ جمله‌ای وسط خواندن نپرد.
  - مدت ماندگاری خط قبلی متناسب با طول جمله محاسبه می‌شود (**اسلایدر فرصت خواندن ۲ تا ۸ ثانیه**) و در پایان با **محو نرم رنگ** ناپدید می‌گردد.
- **کنترل کامل سبک و زبان نمایش**:
  - حالت نمایش متن: **فقط ترجمه** (بدون نمایش متن زبان مبدا)، **دوزبانه** یا **فقط اصلی**.
  - سبک ریتم نمایش: **کلمه‌به‌کلمه** (تدریجی و روان با قفل پیشوند) یا **خط‌به‌خط** (نمایش یک‌باره پس از پایان هر عبارت).
- **دو نوع پنجرهٔ شناور همگام**:
  - **پنجرهٔ شناور بومی ویندوز (Always-on-Top)**: بدون حاشیه، با فونت داخلی `Vazirmatn FD`، جابه‌جایی با درگ و ذخیرهٔ موقعیت، مخفی‌شدن خودکار در سکوت، و **قفل عبور کلیک سراسری (`Ctrl+Shift+L`)** برای تماشای تمام‌صفحهٔ ویدیو.
  - **پنجرهٔ شناور مرورگر (Chrome Document PiP)**: هماهنگ با تمام تنظیمات رنگ، فونت، شفافیت و رول‌آپ دوسطری.
- **تبدیل به پروژه در یک کلیک**: دانلود فوری `.srt` (مطابق حالت نمایش انتخاب‌شده) یا کلیک روی **«باز کردن در ویرایشگر»** برای اصلاح و خروجی گرفتن از کل گفتار زنده.

### 🧠 موتورهای بومی آفلاین Rust (`TinyTranslate` + `TinyASR` + `TinyLID`)
- **ترجمهٔ ۱۰۰٪ آفلاین ۸۲ زبان (`TinyTranslate`)**: مبتنی بر [dkaraush/tinytranslate](https://github.com/dkaraush/tinytranslate) با پشتیبانی از Beam Search، انتخاب لحن (عادی، رسمی، محاوره‌ای)، حفظ تگ‌های HTML و **قفل اصطلاحات و نام برندها (Glossary)**.
- **تبدیل گفتار به متن استریمی و فایلی (`TinyASR`)**: پشتیبانی از ۳۸ مدل گفتار به همراه حذف خودکار سکوت و موسیقی با `Silero VAD`؛ حالت `--stream` کم‌تأخیر برای زیرنویس زنده و پردازش دقیق برای فایل‌ها.
- **تشخیص خودکار زبان صوت (`TinyLID`)**: مدل فوق‌سبک ۳٫۸ مگابایتی برای تشخیص زبان ویدیو/صوت (یا گفتار زنده) با درصد اطمینان و نصب یک‌کلیک مدل‌های موردنیاز از تب **«زبان‌ها و مدل‌ها»**.

### 🎬 استودیوی ویرایش زیرنویس، Hardsub و دوبله
- **ورودی‌های منعطف تا ۴ گیگابایت**: بارگذاری استریمی فایل‌های ویدیویی و صوتی (`MP4`, `MKV`, `MOV`, `WEBM`, `MP3`, `WAV`, `M4A`, `OGG`, `FLAC`)، دانلود مستقیم از لینک **یوتیوب** (`yt-dlp`)، ایمپورت `SRT` / `VTT` / `ASS` و متن خام.
- **ویرایشگر سریع با لیست مجازی و تایم‌لاین موج صدا (FFmpeg Waveform)**:
  - نمایش موج صدا با زوم، Snap و تنظیم دقیق زمان شروع/پایان خطوط با کلیدهای `[` و `]`.
  - **کنترل کیفیت و اصلاح خودکار فارسی**: تشخیص و اصلاح خودکار نیم‌فاصله، علائم نگارشی، خطوط سریع (`CPS > 20`)، خطوط بلند (`> 42` کاراکتر) و هم‌پوشانی زمانی + جستجو و جایگزینی، شیفت زمانی، ادغام/تقسیم و Undo/Redo.
- **استودیوی استایل Hardsub و خروجی استاندارد**:
  - خروجی فوری `SRT` (فارسی، دوزبانه، مبدا)، `VTT`، `ASS` و `TXT`.
  - چسباندن زیرنویس روی ویدیو (**Hardsub**) با پیش‌نمایش زنده ۱:۱ و فونت **وزیرمتن (`Vazirmatn FD`)**، تنظیم رنگ، سایز، ضخامت فونت، حاشیه، سایه و جایگاه، یا افزودن زیرنویس نرم (**Softsub**) بدون رندر مجدد.
- **دوبلهٔ خودکار صوتی و صف دسته‌ای (Batch Queue)**:
  - دوبلهٔ تک‌خطی (برای پیش‌شنود و مقایسه A/B) یا دوبلهٔ کامل ویدیو با موتور آفلاین **Pokka** یا آنلاین **Gemini** به همراه تراز سرعت هوشمند (`atempo`) و کاهش خودکار صدای پس‌زمینه (`Ducking`).
  - **صف دسته‌ای پایدار**: صف‌بندی چند فایل یا لینک یوتیوب برای استخراج و ترجمهٔ خودکار پشت‌سرهم.

---

## پیش‌نیازها

| ابزار | وضعیت | توضیح |
| :--- | :--- | :--- |
| **Python 3.12+** | الزامی | برای اجرای سرور محلی و لانچر خودکار |
| **Git + Rust (Cargo)** | فقط بار اول | برای ساخت خودکار باینری‌های بومی `tinytranslate-cli` و `tinyasr-cli` از [rustup.rs](https://rustup.rs/) |
| **uv** | پیشنهادی | نصب بسیار سریع بسته‌ها (در نبود آن، خودکار از `venv` و `pip` استفاده می‌شود) |
| **FFmpeg** | خودکار | همراه بستهٔ `imageio-ffmpeg` نصب می‌شود (نیازی به نصب دستی نیست) |
| **Node.js** | لازم نیست | بیلد آمادهٔ فرانت‌اند داخل `web/dist/` قرار دارد (فقط برای توسعهٔ UI لازم است) |

---

## راه‌اندازی سریع (یک کلیک یا یک دستور)

لانچر هوشمند (`scripts/smart_launch.py`) در اولین اجرا همه‌چیز را خودکار انجام می‌دهد:
1. ساخت محیط مجازی `.venv` و نصب بسته‌ها (از جمله `PyAudioWPatch` برای صدای سیستم ویندوز).
2. دریافت سورس و کامپایل خودکار باینری‌های Rust (و بازسازی خودکار در صورت تغییر سورس پس از آپدیت).
3. دانلود خودکار مدل‌های پایهٔ آفلاین (`TinyTranslate en ⇄ fa`، `TinyASR fa / en-fa` و `TinyLID`) در پوشهٔ `data/models/`.
4. انتخاب خودکار پورت آزاد (شروع از `7875`) و باز کردن پنل در مرورگر.

### ویندوز (Windows)

روی **`run.bat`** دوبار کلیک کنید یا در PowerShell دستور زیر را اجرا کنید:

</div>

<div dir="ltr">

```powershell
git clone https://github.com/Prot0nX/offline-subtitle-studio.git
cd offline-subtitle-studio
.\start.ps1
```

</div>

<div dir="rtl">

### لینوکس و مک (Linux / macOS)

</div>

<div dir="ltr">

```bash
git clone https://github.com/Prot0nX/offline-subtitle-studio.git
cd offline-subtitle-studio
chmod +x start.sh scripts/build_native.sh
./start.sh
```

</div>

<div dir="rtl">

### پرچم‌های کاربردی لانچر

| پرچم | کاربرد |
| :--- | :--- |
| `--port 8080` | اجرا روی پورت دلخواه (پیش‌فرض `7875` یا متغیر `SUBTITLE_STUDIO_PORT`) |
| `--no-browser` | اجرا بدون باز کردن خودکار تب مرورگر |
| `--skip-models` | عبور از دانلود مدل‌ها در استارت (قابل نصب از داخل پنل وب) |
| `--rebuild-native` | کامپایل مجدد باینری‌های Rust در حالت Release |
| `--dev` | نصب ابزارهای توسعه و تست (`pytest`) |
| `--check` | بررسی سلامت محیط و تکمیل نصب‌ها بدون اجرای سرور |

---

## راهنمای سریع زیرنویس زنده روی یوتیوب

1. برنامه را اجرا کنید و از نوار بالا وارد تب **«زیرنویس زنده»** شوید.
2. منبع ورودی به‌صورت پیش‌فرض روی **«صدای پیش‌فرض سیستم (Loopback)»** است. زبان مبدأ (مثلاً انگلیسی) و مقصد (فارسی) را در نوار بالا بررسی کنید.
3. ویدیوی یوتیوب (یا هر فیلم و کورس آموزشی) را پخش کنید و دکمهٔ **«شروع زیرنویس زنده صدای سیستم»** را بزنید.
4. برای نمایش روی تمام پنجره‌ها دکمهٔ **«پنجره شناور ویندوز»** (یا **«شناور مرورگر PiP»**) را بزنید:
   - پنجره را با ماوس به جای دلخواه بکشید (موقعیت آن ذخیره می‌شود).
   - حالت **فقط ترجمه / دوزبانه**، ریتم **کلمه‌به‌کلمه / خط‌به‌خط** و اسلایدر **فرصت خواندن** را مطابق سلیقه تنظیم کنید.
   - کلید **`Ctrl + Shift + L`** را بزنید تا حالت **قفل عبور کلیک** فعال شود و روی ویدیوی تمام‌صفحهٔ یوتیوب بدون مزاحمت کلیک کنید.

---

## کلیدهای میانبر پرکاربرد

| کلید میانبر | عملکرد |
| :--- | :--- |
| `Ctrl + Shift + L` | قفل / بازکردن عبور کلیک (Click-Through) پنجرهٔ شناور در سراسر ویندوز |
| `Space` | پخش / توقف ویدیو یا صوت در ویرایشگر |
| `[` و `]` | تنظیم لحظه‌ای زمان شروع (`Set In`) و پایان (`Set Out`) خط انتخاب‌شده روی تایم‌لاین |
| `Ctrl + Z` / `Ctrl + Y` | بازگردانی و تکرار تغییرات ویرایشگر (Undo / Redo) |
| `Ctrl + F` | باز کردن نوار جستجو و جایگزینی در خطوط زیرنویس |

---

## ساختار پروژه

</div>

<div dir="ltr">

```text
offline-subtitle-studio/
├── run.bat / start.ps1 / start.sh   # One-click smart launchers
├── scripts/
│   ├── smart_launch.py              # Cross-platform bootstrapper & freshness check
│   ├── build_native.ps1 / .sh       # Native Rust CLI build scripts
├── server/
│   ├── app.py                       # Local HTTP + SSE server (default port 7875)
│   ├── live_captions.py             # WASAPI Loopback capture, clause roll-up & SSE
│   ├── live_overlay.py              # Native Win32 Always-on-Top floating overlay
│   ├── translation_service.py       # ASR, LID, translation, Hardsub & dubbing pipeline
│   ├── languages.py                 # 82-language + 38-ASR catalog & text LID
│   ├── subtitles.py                 # SRT/VTT/ASS parser, Persian QA & FFmpeg render
│   ├── glossary.py                  # Brand & terminology locking via atomic tokens
│   ├── batch_queue.py               # Persistent multi-file / URL batch queue
│   ├── dubbing.py / pokka_bridge.py # Timed Auto-Dubbing (offline Pokka + Gemini TTS)
│   ├── ffmpeg_util.py               # FFmpeg discovery, probing & waveform extraction
│   ├── url_importer.py              # yt-dlp YouTube/URL importer with SSRF guard
│   ├── settings_store.py            # Local settings, glossary, API keys & disk usage
│   └── translations_store.py        # Atomic session store
├── frontend/                        # React 19 + TypeScript + Vite + Tailwind v4 source
├── web/dist/                        # Prebuilt static UI served by server/app.py
├── native/
│   ├── tinyasr-cli/                 # Rust CLI (file + --stream 320ms live ASR + LID)
│   └── tinytranslate-cli/           # Rust CLI (batch + --stream warm translator)
├── assets/fonts/                    # Bundled Vazirmatn FD fonts (400..900)
├── docs/screenshots/                # Studio & Live Captions UI screenshots
└── tests/                           # Unit, API, Studio 2.0 & Live Captions tests
```

</div>

<div dir="rtl">

---

## توسعه و اجرای تست‌ها

### بیلد فرانت‌اند (فقط در صورت ویرایش کدهای `frontend/src/`)

</div>

<div dir="ltr">

```bash
cd frontend
npm install
npm run build
```

</div>

<div dir="rtl">

خروجی تولیدی به‌صورت خودکار در `web/dist/` قرار می‌گیرد و سرور پایتون مستقیم آن را سرو می‌کند.

### اجرای تست‌ها

</div>

<div dir="ltr">

```powershell
# With pytest installed (via .\start.ps1 --dev --check):
.venv\Scripts\python.exe -m pytest -v
```

</div>

<div dir="rtl">

---

## حریم خصوصی و عیب‌یابی سریع

- **حریم خصوصی کامل**: تمام داده‌ها، مدل‌ها و جلسات فقط در پوشهٔ محلی `data/` (مستثنی‌شده در `.gitignore`) نگهداری می‌شوند. هیچ کلید یا فایل رسانه‌ای از سیستم شما خارج نمی‌شود (به‌جز در صورت فعال‌سازی اختیاری موتور دوبلهٔ آنلاین Gemini توسط خود شما در تنظیمات).
- **به‌روزرسانی پس از `git pull`**: کافی است دوباره `run.bat` یا `.\start.ps1` را اجرا کنید؛ وابستگی‌های جدید (مثل `PyAudioWPatch`) و تغییرات کد Rust به‌صورت خودکار تشخیص داده و بازسازی می‌شوند.
- **پورت `7875` اشغال است**: لانچر هوشمند خودکار پورت آزاد بعدی (`7876..7895`) را انتخاب می‌کند.
- **اجرا روی لینوکس/مک در حالت زیرنویس زنده**: ضبط سیستم `WASAPI Loopback` و پنجره شناور Win32 اختصاصی ویندوز است؛ در سایر سیستم‌عامل‌ها می‌توانید از **«شناور مرورگر PiP»** همراه با ورودی میکروفون یا دستگاه مجازی استفاده کنید.

---

## مجوز

این پروژه تحت مجوز **MIT** منتشر شده است. موتورهای [`tinytranslate`](https://github.com/dkaraush/tinytranslate)، [`tinyasr`](https://github.com/dkaraush/tinyasr) و فونت **وزیرمتن (`Vazirmatn`)** تابع مجوزهای رسمی خود هستند.

</div>
