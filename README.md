<div dir="rtl">

# ترجمه و زیرنویس آفلاین — Offline Subtitle Studio

پنل وب محلی، سریع و تمام‌فارسی (**RTL**) برای **استخراج زیرنویس از کلیپ، فیلم و صوت**، **ترجمه ۱۰۰٪ آفلاین انگلیسی ⇄ فارسی**، **ویرایش حرفه‌ای خطوط زیرنویس**، **خروجی ویدیوی زیرنویس‌دار (Hardsub / Softsub)** و **دوبلهٔ خودکار صوتی** — بدون نیاز به اینترنت و بدون ارسال فایل‌های شما به هیچ سرور ابری.

---

## قابلیت‌های کلیدی

- **ترجمه ۱۰۰٪ آفلاین برای ۸۲ زبان (`TinyTranslate`)**: موتور بومی Rust مبتنی بر [dkaraush/tinytranslate](https://github.com/dkaraush/tinytranslate) با پشتیبانی از انتخاب آزاد هر جفت زبان (`مبدأ ⇄ مقصد` مانند آلمانی، عربی، ترکی، فرانسوی، اسپانیایی، روسی، چینی، ژاپنی، کره‌ای و فارسی)، Beam Search، انتخاب لحن، حفظ تگ‌های HTML و **واژه‌نامه اختصاصی (Glossary Brand-Locking)**.
- **تشخیص خودکار و هوشمند زبان کلیپ، فیلم یا صوت (`TinyLID`)**: مدل عصبی فوق‌سبک **۳.۸ مگابایتی** مبتنی بر انکودر Whisper-tiny به همراه `Silero VAD` (حذف خودکار موسیقی و سکوت) که بلافاصله پس از بارگذاری ویدیو یا صوت، زبان گفتار را با درصد اطمینان و ۳ گزینه برتر تشخیص می‌دهد و در صورت نبود مدل آن زبان، دکمه نصب یک‌کلیک ارائه می‌کند.
- **مدیریت کامل ۸۲ زبان و ۳۸ مدل گفتار (`TinyASR`)**: تب اختصاصی **«زبان‌ها و مدل‌ها»** با جستجو، فیلتر زبان‌های پرکاربرد/نصب‌شده، نصب یک‌کلیک هم‌زمان «مدل ترجمه (~۱۸MB) + مدل گفتار ASR (~۳۲MB)» و حذف تکی هر زبان برای آزادسازی فضای دیسک.
- **ورودی‌های حرفه‌ای تا ۴ گیگابایت**:
  - بارگذاری استریمی فایل‌های ویدیویی و صوتی (`MP4`, `MKV`, `MOV`, `WEBM`, `MP3`, `WAV`, `M4A`, `OGG`, `FLAC`) بدون اشغال RAM.
  - دریافت مستقیم ویدیو و زیرنویس از لینک **YouTube** و آدرس‌های عمومی با `yt-dlp`.
  - ایمپورت و ویرایش مستقیم فایل‌های زیرنویس (`SRT`, `VTT`, `ASS/SSA`) و متن ساده.
- **ویرایشگر حرفه‌ای و صفحه‌بندی‌شده زیرنویس (۵۰ خط در صفحه)**:
  - پخش‌کننده ویدیو/صوت با **اسکرول خودکار** و هایلایت زنده خط در حال پخش.
  - فیلترهای کنترل کیفیت (**QA**): شناسایی خطوط ترجمه‌نشده، سرعت خوانش بالا (`CPS > 20`) و هم‌پوشانی زمانی (`Overlap`).
  - ابزارهای دسته‌ای: **جستجو و جایگزینی**، **شیفت زمانی (± ثانیه)**، **ادغام و تقسیم خطوط**، بازترجمه تکی و Undo/Redo.
- **خروجی‌های استاندارد و FFmpeg با فونت وزیرمتن (`VazirmatnFD`)**:
  - دانلود فوری `SRT`، `VTT`، `SRT دوزبانه`، `SRT زبان مبدأ` و `TXT`.
  - ساخت ویدیوی زیرنویس‌دار **Hardsub** (چسبیده با فونت وزیرمتن و تنظیم اندازه، کادر و جایگاه) یا **Softsub** (افزودن ترک سریع بدون رندر مجدد).
  - **دوبلهٔ خودکار صوتی (Auto-Dubbing)** با موتور آفلاین **Pokka** یا آنلاین **Gemini**، تراز سرعت هوشمند (`atempo`)، کاهش خودکار صدای پس‌زمینه (`Ducking`) و دانلود مستقیم **MP4** و **WAV** (میکس کامل و صدای خالص دوبله).
- **رابط کاربری مدرن و یکپارچه**: تم گرافیتی تیره و روشن با کنتراست استاندارد WCAG AA، فونت یکدست وزیرمتن، آرشیو جلسات و کشوی تنظیمات، کلیدهای API، واژه‌نامه و مدیریت فضای دیسک.

---

## پیش‌نیازها

| ابزار | وضعیت | توضیح |
| :--- | :--- | :--- |
| **Python 3.12+** | الزامی | برای اجرای سرور محلی و لانچر هوشمند |
| **Git + Rust (Cargo)** | فقط بار اول | برای کامپایل خودکار باینری‌های بومی `tinytranslate-cli` و `tinyasr-cli` از [rustup.rs](https://rustup.rs/) |
| **uv** | پیشنهادی | نصب فوق‌سریع بسته‌ها (در صورت نبود، به‌طور خودکار از `venv` و `pip` استاندارد استفاده می‌شود) |
| **FFmpeg** | خودکار | به‌صورت داخلی از طریق بسته `imageio-ffmpeg` نصب می‌شود و نیازی به نصب دستی نیست |

---

## اجرای خودکار و هوشمند (پیشنهادی — یک دستور یا یک کلیک)

این پروژه دارای **لانچر هوشمند (`scripts/smart_launch.py`)** است که تمام مراحل آماده‌سازی را به‌صورت خودکار، مرحله‌به‌مرحله و هوشمند انجام می‌دهد:

1. **بررسی و ساخت خودکار محیط مجازی (`.venv`)**: در صورت وجود `uv` از آن استفاده می‌کند و در غیر این صورت از `python -m venv` کمک می‌گیرد؛ اثر انگشت فایل `pyproject.toml` را ذخیره می‌کند تا در اجراهای بعدی بدون معطلی بالا بیاید.
2. **ساخت خودکار باینری‌های بومی Rust**: اگر `tinytranslate-cli` یا `tinyasr-cli` ساخته نشده باشند، به‌صورت خودکار سورس آن‌ها را دریافت و در حالت `Release` کامپایل می‌کند.
3. **بررسی و دانلود خودکار مدل‌های آفلاین**: در اولین اجرا، بسته‌های پایه `TinyTranslate (en ⇄ fa)`، `TinyASR (fa, en-fa)` و موتور تشخیص زبان صوتی `TinyLID (3.8MB)` را به‌طور خودکار در پوشه `data/models/` آماده می‌کند و در اجراهای بعدی بلافاصله عبور می‌کند. سایر ۸۰ زبان نیز با یک کلیک از داخل پنل وب قابل نصب و حذف هستند.
4. **انتخاب هوشمند پورت آزاد و باز کردن مرورگر**: سرور را روی پورت `7875` اجرا می‌کند و اگر این پورت اشغال باشد، به‌صورت خودکار نزدیک‌ترین پورت آزاد (`7876..7895`) را انتخاب و آدرس آن را نمایش می‌دهد.

### ویندوز (Windows)

کافی است روی فایل **`run.bat`** دوبار کلیک کنید، یا در PowerShell دستور زیر را اجرا کنید:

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

### گزینه‌های کاربردی لانچر هوشمند

می‌توانید پرچم‌های زیر را مستقیماً به `start.ps1`، `start.sh` یا `scripts/smart_launch.py` بدهید:

| پرچم | کاربرد |
| :--- | :--- |
| `--port 8080` | تعیین پورت دلخواه (پیش‌فرض: `7875` یا متغیر محیطی `SUBTITLE_STUDIO_PORT`) |
| `--no-browser` | اجرا بدون باز کردن خودکار مرورگر |
| `--skip-models` | رد کردن بررسی/دانلود خودکار مدل‌ها هنگام اجرا (قابل نصب از داخل پنل وب) |
| `--rebuild-native` | کامپایل مجدد باینری‌های بومی Rust در حالت Release |
| `--dev` | نصب ابزارهای توسعه و تست (`pytest`) در کنار وابستگی‌های اصلی |
| `--check` | بررسی سلامت محیط و تکمیل نصب‌ها بدون استارت کردن سرور |

مثال بررسی سلامت و آماده‌سازی کامل قبل از اجرا:

</div>

<div dir="ltr">

```powershell
.\start.ps1 --dev --check
```

</div>

<div dir="rtl">

---

## نصب و اجرای دستی (گام‌به‌گام)

در صورتی که بخواهید مراحل را به‌صورت دستی کنترل کنید:

### ۱) ساخت محیط مجازی و نصب وابستگی‌ها

</div>

<div dir="ltr">

```powershell
uv venv --python 3.13 .venv
uv pip install --python .venv\Scripts\python.exe -e ".[dev]"
```

</div>

<div dir="rtl">

### ۲) ساخت باینری‌های بومی Rust (یک‌بار)

</div>

<div dir="ltr">

```powershell
# Windows:
.\scripts\build_native.ps1

# Linux / macOS:
./scripts/build_native.sh
```

</div>

<div dir="rtl">

### ۳) اجرای مستقیم سرور

</div>

<div dir="ltr">

```powershell
.venv\Scripts\python.exe -m server.app --port=7875
```

</div>

<div dir="rtl">

پس از اجرا، پنل وب در آدرس `http://127.0.0.1:7875` در دسترس خواهد بود.

---

## ساختار پروژه

</div>

<div dir="ltr">

```text
offline-subtitle-studio/
├── start.ps1                     # Windows smart one-command launcher
├── run.bat                       # Windows double-click launcher
├── start.sh                      # Linux/macOS smart launcher
├── scripts/
│   ├── smart_launch.py           # Cross-platform intelligent bootstrapper
│   ├── build_native.ps1          # Windows Rust CLI builder
│   └── build_native.sh           # Linux/macOS Rust CLI builder
├── server/
│   ├── app.py                    # Local HTTP + SSE server (default port 7875)
│   ├── languages.py              # Unified 82-language + 38-ASR catalog & text LID
│   ├── translation_service.py    # ASR, LID, translation, subtitling & dubbing service
│   ├── translations_store.py     # Atomic session store & media cleanup
│   ├── tinytranslate_bridge.py   # Native tinytranslate-cli bridge & model downloader
│   ├── tinyasr_bridge.py         # Native tinyasr-cli bridge & 16kHz WAV converter
│   ├── subtitles.py              # SRT/VTT/ASS parser, QA & FFmpeg Hardsub/Softsub
│   ├── glossary.py               # Brand-locking via native <emoji> tokens
│   ├── url_importer.py           # yt-dlp YouTube/URL importer with SSRF guard
│   ├── dubbing.py                # Timed Auto-Dubbing with atempo & ducking
│   ├── pokka_bridge.py           # Standalone Pokka offline + Gemini online TTS
│   ├── settings_store.py         # Settings, glossary, API keys & disk diagnostics
│   ├── ffmpeg_util.py            # Unified FFmpeg discovery & media probing
│   └── jobs.py                   # Background job manager with SSE progress
├── web/
│   ├── index.html                # Dedicated RTL web panel shell
│   ├── styles/                   # Dark/Light WCAG AA tokens & layout styles
│   └── js/                       # App controller, cue editor, archive & settings
├── native/
│   ├── tinytranslate-cli/        # Native Rust CLI wrapper for TinyTranslate
│   └── tinyasr-cli/              # Native Rust CLI wrapper for TinyASR
├── assets/fonts/                 # Vazirmatn FD font family (weights 400..900)
└── tests/                        # Unit, API, FFmpeg, Dubbing & live tests
```

</div>

<div dir="rtl">

---

## اجرای تست‌ها

</div>

<div dir="ltr">

```powershell
.venv\Scripts\python.exe -m pytest -v
```

</div>

<div dir="rtl">

---

## نکات عیب‌یابی سریع

- **پورت `7875` اشغال است**: لانچر هوشمند (`start.ps1` / `start.sh`) به‌طور خودکار پورت آزاد بعدی را انتخاب می‌کند؛ در اجرای دستی نیز می‌توانید از `--port=7880` استفاده کنید.
- **دانلود مدل‌ها بدون اینترنت**: پس از یک‌بار دانلود، تمام مدل‌ها در مسیر `data/models/` ذخیره می‌شوند و از آن پس تمام قابلیت‌های استخراج زیرنویس، ترجمه، Hardsub/Softsub و دوبله با Pokka کاملاً بدون اینترنت اجرا می‌شوند.
- **دوبله آنلاین با Gemini**: برای استفاده از موتور دوبله Gemini، از آیکون چرخ‌دنده (تنظیمات) در نوار بالای صفحه، کلید Gemini API خود را اضافه کنید (کلیدها به‌صورت محلی ذخیره می‌شوند و هرگز به فرانت‌اند افشا نمی‌شوند).

---

## مجوز

این پروژه تحت مجوز **MIT** منتشر شده است. موتورهای بالادستی [`tinytranslate`](https://github.com/dkaraush/tinytranslate)، [`tinyasr`](https://github.com/dkaraush/tinyasr) و فونت فارسی **وزیرمتن (`Vazirmatn`)** تابع مجوزهای رسمی خود هستند.

</div>
