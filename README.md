# قفسه — Ghafaseh

اپلیکیشن وب پیشرونده (PWA) و آفلاین‌اول برای خواندن کتاب‌های PDF روی یک قفسه چوبی گرم، همراه با ترجمه آفلاین انگلیسی به فارسی (بدون هوش مصنوعی)، دفترچه لغت با مرور فاصله‌دار (SM-2)، هدف‌گذاری روزانه تطبیقی و مدال‌های انگیزشی.

An offline-first bilingual (Persian RTL & English LTR) PDF Book Reader PWA with a warm wooden shelf, non-AI offline En→Fa dictionary, spaced-repetition vocabulary book (SM-2), adaptive daily goals, and motivational medals — powered by React, Dexie (IndexedDB), PDF.js, and Cloudflare Workers + D1.

---

## ویژگی‌ها / Features

- **قفسه چوبی و انیمیشن باز شدن کتاب**: استخراج خودکار رنگ جلد، ضخامت متناسب با تعداد صفحه، مرتب‌سازی دستی و چند قفسه.
- **خواننده PDF**: رندر تنبل `pdfjs-dist`، تک‌صفحه و دوصفحه، ۳ تم مطالعه (کاغذ، سپیا، شب)، نشانک، هایلایت چهاررنگ، یادداشت و جستجو.
- **ترجمه بدون هوش مصنوعی**: دیکشنری آفلاین شاردبندی‌شده از منبع متن‌باز (`Apache-2.0`) + ریشه‌یابی و تشخیص نقش دستوری + کمک آنلاین رایگان غیرهوش‌مصنوعی (`MyMemory` / `Free Dictionary API`) با کش خودکار در IndexedDB.
- **دفترچه لغت و مرور فاصله‌دار (SM-2)**: جلوگیری از تکرار بر اساس ریشه، پرش به صفحه دقیق در کتاب، خروجی CSV اکسل (با BOM) و Anki TSV.
- **هدف‌گذاری تطبیقی و گنجینه مدال‌ها**: تنظیم هدف بر اساس تعداد روز یا تاریخ، محاسبه هوشمند صفحه خوانده‌شده، تقویم میلادی (پیش‌فرض) و جلالی، و سپر استریک.
- **دوزبانه کامل**: فارسی (`RTL`) و انگلیسی (`LTR`) با تغییر زنده در تنظیمات.

---

## راه‌اندازی محلی / Local Development

```bash
npm install
npm test
npm run dev
```

بازسازی شاردهای دیکشنری از منبع اصلی (`scripts/build-dict.py`):

```bash
python scripts/build-dict.py
```

---

## استقرار روی Cloudflare / Deploy to Cloudflare

```bash
npm run build
npx wrangler d1 migrations apply ghafaseh-db --remote
npx wrangler deploy
```

> **نکته R2**: برای همگام‌سازی فایل‌های PDF در فضای ابری، پس از فعال‌سازی R2 در داشبورد Cloudflare یک باکت با نام `ghafaseh-books` بسازید و بخش `r2_buckets` در `wrangler.jsonc` را از حالت کامنت خارج کنید.
