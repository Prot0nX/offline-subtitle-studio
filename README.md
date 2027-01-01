# ترجمه و زیرنویس آفلاین — Offline Subtitle Studio

پنل وب محلی و تمام‌فارسی (RTL) برای **استخراج زیرنویس از ویدیو و صوت**، **ترجمه ۱۰۰٪ آفلاین انگلیسی ⇄ فارسی**، **ویرایش حرفه‌ای خطوط زیرنویس**، **خروجی ویدیوی زیرنویس‌دار (Hardsub/Softsub)** و **دوبلهٔ خودکار صوتی**؛ بدون نیاز به اینترنت و بدون ارسال فایل‌ها به سرورهای ابری.

---

## قابلیت‌های کلیدی

- **ترجمه آفلاین انگلیسی ⇄ فارسی (`TinyTranslate`)**: موتور بومی Rust مبتنی بر [dkaraush/tinytranslate](https://github.com/dkaraush/tinytranslate) با پشتیبانی از Beam Search، تنظیم لحن (خنثی، رسمی، محاوره‌ای)، حفظ تگ‌های HTML و **واژه‌نامه اختصاصی (Glossary Brand-Locking)** با توکن بومی `<emoji>`.
- **استخراج زیرنویس از کلیپ، فیلم و صوت (`TinyASR`)**: تبدیل آفلاین گفتار به متن با زمان‌بندی دقیق کلمه‌به‌کلمه مبتنی بر [dkaraush/tinyasr](https://github.com/dkaraush/tinyasr) و `Silero VAD` (مدل‌های `fa` و `en-fa`).
- **ورودی‌های متنوع تا ۴ گیگابایت**:
  - بارگذاری استریمی ویدیو و صوت (`MP4`, `MKV`, `MOV`, `WEBM`, `MP3`, `WAV`, `M4A`, `OGG`, `FLAC`) بدون اشغال RAM.
  - دریافت مستقیم ویدیو و زیرنویس از لینک **YouTube** و آدرس‌های عمومی با `yt-dlp`.
  - ایمپورت و ویرایش مستقیم فایل‌های زیرنویس (`SRT`, `VTT`, `ASS/SSA`) و متن ساده.
- **ویرایشگر حرفه‌ای و صفحه‌بندی‌شده زیرنویس (۵۰ خط در صفحه)**:
  - اسکرول خودکار و هایلایت زنده همگام با پخش‌کننده ویدیو/صوت.
  - فیلترهای کنترل کیفیت (**QA**): خطوط ترجمه‌نشده، سرعت خوانش بالا (`CPS > 20`) و تداخل زمانی (`Overlap`).
  - ابزارهای دسته‌ای: **جستجو و جایگزینی**، **شیفت زمانی (± ثانیه)**، **ادغام و تفکیک خطوط**، بازترجمه تکی و Undo/Redo.
- **خروجی‌های استاندارد و FFmpeg با فونت وزیرمتن (`VazirmatnFD`)**:
  - دانلود فوری `SRT`، `VTT`، `SRT دوزبانه`، `SRT زبان مبدأ` و `TXT`.
  - چسباندن دائمی زیرنویس روی ویدیو (**Hardsub** با فونت وزیرمتن و تنظیم اندازه/کادر/جایگاه) یا افزودن ترک سریع بدون رندر مجدد (**Softsub**).
  - **دوبلهٔ خودکار صوتی (Auto-Dubbing)** با `Pokka` آفلاین یا `Gemini` آنلاین، تراز سرعت `atempo`، کاهش هوشمند صدای اصلی (`Ducking`) و دانلود مستقیم **MP4** و **WAV** (میکس کامل و صدای خالص دوبله).
- **رابط کاربری مدرن و دوزبانه**: تم گرافیتی تیره و روشن با کنتراست استاندارد WCAG AA، فونت یکدست وزیرمتن، آرشیو جلسات و کشوی تنظیمات/واژه‌نامه/مدیریت دیسک.

---

## پیش‌نیازها

- **Python 3.12+** (پیشنهادی: مدیریت با [`uv`](https://docs.astral.sh/uv/))
- **Rust / Cargo** (فقط برای ساخت اولیه باینری‌های بومی `tinytranslate-cli` و `tinyasr-cli`)
- **FFmpeg** (به‌صورت خودکار از طریق بسته `imageio-ffmpeg` تأمین می‌شود و نیازی به نصب دستی ندارد)

---

## نصب و اجرای سریع

### ۱) ساخت محیط مجازی و نصب وابستگی‌های پایتون

```powershell
uv venv --python 3.13 .venv
uv pip install --python .venv\Scripts\python.exe -e ".[dev]"
```

### ۲) ساخت ابزارهای بومی Rust (یک‌بار)

اسکریپت آماده، سورس `tinytranslate` و `tinyasr` را دریافت و هر دو ابزار CLI را در حالت Release کامپایل می‌کند:

```powershell
.\scripts\build_native.ps1
```

### ۳) اجرا

```powershell
.venv\Scripts\python.exe -m server.app
```

پنل به‌طور خودکار روی آدرس زیر باز می‌شود:

```text
http://127.0.0.1:7875
```

> برای تغییر پورت می‌توان از آرگومان `--port=8080` یا متغیر محیطی `SUBTITLE_STUDIO_PORT` استفاده کرد.
> در اولین اجرا، از طریق دکمه‌های **TinyASR** و **TinyTranslate** در نوار بالای صفحه می‌توانید مدل‌های آفلاین را به‌صورت خودکار در پوشه `data/models/` دانلود کنید.

---

## ساختار پروژه

```text
offline-subtitle-studio/
├── server/
│   ├── app.py                    # سرور HTTP + SSE محلی (پورت پیش‌فرض 7875)
│   ├── translation_service.py    # لایه سرویس ترجمه، استخراج ASR، زیرنویس و دوبله
│   ├── translations_store.py     # ذخیره‌سازی اتمی جلسات و پاک‌سازی رسانه
│   ├── tinytranslate_bridge.py   # پل ارتباطی با tinytranslate-cli و دانلود مدل‌ها
│   ├── tinyasr_bridge.py         # پل ارتباطی با tinyasr-cli و تبدیل صوت 16kHz
│   ├── subtitles.py              # پارسر/خروجی SRT, VTT, ASS و FFmpeg Hardsub/Softsub
│   ├── glossary.py               # قفل نام برندها با توکن بومی <emoji>
│   ├── url_importer.py           # دانلود لینک یوتیوب/عمومی با yt-dlp و محافظ SSRF
│   ├── dubbing.py                # موتور دوبله زمان‌بندی‌شده با atempo و Ducking
│   ├── pokka_bridge.py           # اتصال به Pokka آفلاین و Gemini آنلاین
│   ├── settings_store.py         # تنظیمات، واژه‌نامه، کلیدهای Gemini و گزارش دیسک
│   ├── ffmpeg_util.py            # شناسایی یکپارچه FFmpeg و آنالیز رسانه
│   └── jobs.py                   # صف اجرای کارهای پس‌زمینه با استریم SSE
├── web/
│   ├── index.html                # پوسته RTL پنل مستقل
│   ├── styles/                   # design tokens (Dark/Light) و استایل‌های پنل
│   └── js/                       # کنترلر اپلیکیشن، فضای ترجمه، آرشیو و تنظیمات
├── native/
│   ├── tinytranslate-cli/        # کلاینت Rust بومی برای TinyTranslate
│   └── tinyasr-cli/              # کلاینت Rust بومی برای TinyASR
├── assets/fonts/                 # فونت Vazirmatn FD (وزن‌های 400 تا 900)
├── scripts/build_native.ps1      # اسکریپت خودکار ساخت باینری‌های Rust
└── tests/                        # تست‌های واحد، API و یکپارچه‌سازی
```

---

## اجرای تست‌ها

```powershell
.venv\Scripts\python.exe -m pytest -v
```

---

## مجوز

این پروژه تحت مجوز **MIT** منتشر شده است. مدل‌ها و موتورهای بالادستی [`tinytranslate`](https://github.com/dkaraush/tinytranslate)، [`tinyasr`](https://github.com/dkaraush/tinyasr) و فونت `Vazirmatn` تابع مجوزهای رسمی خود هستند.
