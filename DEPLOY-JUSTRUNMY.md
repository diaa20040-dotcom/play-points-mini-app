# النشر على JustRunMy.App

المشروع جاهز: يوجد **`Dockerfile` في جذر المستودع** ومناسب لـ **Git Push** على [JustRunMy.App](https://justrunmy.app/).

## 1) إنشاء التطبيق

1. سجّل في JustRunMy.App وافتح **Create application**.
2. اختر **Git Push** (لأن عندك Dockerfile).
3. اربط مستودع GitHub **`play-points-mini-app`** وفرع **`main`** (أو ارفع Zip من **Download workspace** بدون `node_modules` إن فضّلت الـ Zip).

## 2) المنفذ (Ports)

- أضف منفذ HTTPS للتطبيق.
- **Container port:** `8787`
- احفظ الرابط اللي هيطلع (مثال: `https://اسم-تطبيقك.justrunmy.app`) — ده هيبقى `PUBLIC_URL`.

## 3) Volume (مهم جدًا — قاعدة البيانات)

بدون volume البيانات هتتمسح مع كل إعادة تشغيل.

- أضف **Volume** واربطه بمسار: **`/app/data`**

## 4) متغيرات البيئة (Env Vars)

| الاسم | القيمة |
|--------|--------|
| `BOT_TOKEN` | توكن البوت (سري) |
| `PUBLIC_URL` | رابط HTTPS اللي ظهر في Ports **بدون** `/` في الآخر |
| `SESSION_SECRET` | نص عشوائي طويل |
| `ADMIN_CODE` | رمز الأدمن |
| `ADMIN_USERNAMES` | مثال: `Diaoeldeen` |
| `PORT` | `8787` |
| `DB_PATH` | `/app/data/play.db` |
| `COOKIE_SECURE` | `1` |
| `ALLOW_DEMO` | `0` |
| `NODE_ENV` | `production` |

احفظ كل الإعدادات مرة واحدة (كل تغيير بيعيد تشغيل التطبيق).

## 5) ربط البوت

من **Shell** في لوحة JustRunMy.App (بعد ما `PUBLIC_URL` صح):

```bash
node server/bot.js configure-only
```

في BotFather: **Menu Button → Web App** = نفس `PUBLIC_URL`.

## 6) التحقق

- افتح `PUBLIC_URL` في المتصفح — لازم تظهر واجهة بلاي بوينتس.
- `PUBLIC_URL/api/health` لازم يرجع `{"ok":true,"db":true}`.
- `PUBLIC_URL/api/telegram/webhook` في المتصفح (GET) لازم يرجع `ok: true` — **مش** 404. لو 404: `BOT_TOKEN` أو `PUBLIC_URL` فاضيين وقت التشغيل → راجع Env واحفظ وأعد التشغيل.
- من تيليجرام: `/start` ثم **Open**.

### من غير Shell (لو المنصة طالبة كريديت)

التطبيق **يسجّل الـ webhook تلقائياً** عند كل تشغيل إذا `BOT_TOKEN` و `PUBLIC_URL` موجودين:

1. صحّح المتغيرات في **Configuration** → **Save changes**
2. من الصفحة الرئيسية للتطبيق اضغط **Restart** (مش لازم Shell)
3. افتح في المتصفح: `PUBLIC_URL/api/telegram/status` — لازم `urlMatches: true`
4. جرّب `/start` في تيليجرام

### البوت ساكت أو webhook «404»

1. من **Shell**:

```bash
node server/bot.js configure-only
```

2. تأكد إن الرابط القديم (trycloudflare أو Preview) **مش** لسه مسجّل — نفس الأمر فوق بيحدّث الـ webhook على `PUBLIC_URL/api/telegram/webhook`.

3. فحص تيليجرام (اطبع النتيجة في Shell، متبعتش التوكن في الشات):

```bash
node -e "fetch('https://api.telegram.org/bot'+process.env.BOT_TOKEN+'/getWebhookInfo').then(r=>r.json()).then(j=>console.log(j.result))"
```

لازم `url` يطابق `PUBLIC_URL/api/telegram/webhook`. لو `last_error_message` فيها 404، راجع `PUBLIC_URL` والمنفذ 8787.

4. من داخل الحاوية:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:8787/api/telegram/webhook
```

لازم يرجع `200`.

## موارد مقترحة

- **RAM:** 512 MB فأكثر
- **CPU:** 0.5 vCPU أو أكثر

---

Built with [BrainDaemon](https://braindaemon.com)