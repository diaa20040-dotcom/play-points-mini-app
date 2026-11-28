# استضافة بلاي بوينتس (إنتاج)

## المتطلبات

- سيرفر (VPS) مع Docker و Docker Compose **أو** Node 22+
- دومين مع **HTTPS** (إجباري لتيليجرام: WebApp + Webhook)
- توكن البوت من تيليجرام

## 1) قاعدة البيانات

- التطبيق يستخدم **SQLite** في ملف واحد (`data/play.db`).
- على السيرفر الملف يُحفظ في volume اسمه `play-data` (Docker) أو مجلد `data/` (تشغيل يدوي).
- النسخ الاحتياطي:

```bash
npm run db:backup
# أو مع Docker:
docker compose exec play-points node scripts/backup-db.mjs
```

- عند التشغيل تُطبَّق migrations تلقائيًا (جداول الإحالات، المهام، القنوات، إلخ).

## 2) متغيرات البيئة (`.env`)

انسخ من `.env.example` وعدّل:

| المتغير | الإنتاج |
|---------|---------|
| `BOT_TOKEN` | توكن البوت |
| `PUBLIC_URL` | `https://your-domain.com` بدون `/` في الآخر |
| `SESSION_SECRET` | سلسلة عشوائية طويلة |
| `ADMIN_CODE` | رمز دخول الأدمن |
| `ADMIN_USERNAMES` | يوزرات الأدمن |
| `COOKIE_SECURE` | `1` |
| `ALLOW_DEMO` | `0` |
| `DB_PATH` | `/app/data/play.db` في Docker |

## 3) Docker (موصى به)

```bash
git clone <repo> play-points && cd play-points
cp .env.example .env
# عدّل .env ثم:
docker compose up -d --build
curl -s https://your-domain.com/api/health
```

ضع **Nginx/Caddy** أمام المنفذ `8787` مع شهادة SSL، ووجّه الدومين إلى التطبيق.

## 4) ربط البوت

بعد ما `PUBLIC_URL` يبقى شغال على HTTPS:

```bash
docker compose exec play-points node server/bot.js configure-only
```

أو على السيرفر بدون Docker:

```bash
export $(grep -v '^#' .env | xargs)
node server/bot.js configure-only
```

يُسجَّل الـ webhook على: `PUBLIC_URL/api/telegram/webhook`

في BotFather اضبط **Menu Button → Web App** على نفس `PUBLIC_URL`.

## 5) تحديث الإصدار

```bash
git pull
docker compose up -d --build
```

قاعدة البيانات في volume تبقى كما هي.

---

Built with [BrainDaemon](https://braindaemon.com)