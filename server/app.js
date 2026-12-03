import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { getCheckinPoints, getReferralRewards, openDatabase, setSetting, todayStamp } from './db.js';
import { applyReferralOnSignup } from './referrals.js';
import {
  captureContestFromStart,
  contestReferralStartParam,
  enrichContestCounts,
  grantEntryTicket,
  listActiveContests,
  pickRandomWinner,
  presentContest,
  ticketStats,
  verifyContestChannel,
  normalizeContestChannelFields,
  validateContestChannelForAdmin,
} from './contests.js';
import { handleTelegramUpdate } from './bot.js';
import { isChatMember } from './telegram.js';
import {
  cookieHeader,
  parseInitData,
  readSession,
  safeEqual,
  signSession,
  validateInitData,
} from './auth.js';

const WELCOME = 0;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp(options) {
  const db = openDatabase(options.dbPath, { seed: options.seed !== false });
  const secret = options.sessionSecret || 'dev-secret';
  const adminCode = options.adminCode || '';
  const adminIds = new Set(
    String(options.adminTelegramIds || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
  const adminUsernames = new Set(
    String(options.adminUsernames || '')
      .split(',')
      .map((item) => item.trim().replace(/^@/, '').toLowerCase())
      .filter(Boolean),
  );
  const app = express();
  app.disable('x-powered-by');
  app.db = db;
  app.locals.botUsername = options.botUsername || '';
  app.use(express.json({ limit: '64kb' }));

  function currentUser(req) {
    const id = readSession(req.headers.cookie, secret);
    if (!id) return null;
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
  }

  function setSession(res, userId) {
    res.setHeader('Set-Cookie', cookieHeader(signSession(userId, secret), Boolean(options.cookieSecure)));
  }

  function present(row) {
    const points = Number(row.points);
    const loan = Number(row.loan_balance || 0);
    const referralCount = referralCountOf(db, row.id);
    return {
      id: Number(row.id),
      name: row.name,
      username: row.username || '',
      telegramId: row.telegram_id,
      points,
      loanBalance: loan,
      availablePoints: Math.max(0, points - loan),
      referralCount,
      referralCode: row.telegram_id,
      telegramId: row.telegram_id,
      isAdmin: Number(row.is_admin) === 1,
      isBanned: Number(row.is_banned) === 1,
      checkinAvailable: row.last_checkin !== todayStamp(),
    };
  }

  function requireUser(req, res) {
    const user = currentUser(req);
    if (!user) {
      res.status(401).json({ error: 'unauthorized', message: 'سجل دخولك من التطبيق' });
      return null;
    }
    if (Number(user.is_banned) === 1) {
      res.status(403).json({ error: 'banned', message: 'الحساب موقوف' });
      return null;
    }
    return user;
  }

  function requireAdmin(req, res) {
    const user = requireUser(req, res);
    if (!user) return null;
    if (Number(user.is_admin) !== 1) {
      res.status(403).json({ error: 'forbidden', message: 'الصفحة دي للأدمن' });
      return null;
    }
    return user;
  }

  app.post('/api/session', (req, res) => {
    const body = req.body || {};
    const initData = typeof body.initData === 'string' ? body.initData : '';
    let profile = null;
    let startParam = body.startParam || '';
    let viaTelegram = false;

    if (initData) {
      if (!validateInitData(initData, options.botToken || '')) {
        res.status(401).json({ error: 'invalid_init_data', message: 'جلسة تيليجرام غير موثوقة' });
        return;
      }
      profile = parseInitData(initData);
      startParam = profile.startParam || startParam;
      viaTelegram = true;
    } else if (body.demo === true) {
      if (!options.allowDemo) {
        res.status(401).json({ error: 'demo_disabled', message: 'التجربة متاحة جوه تيليجرام بس' });
        return;
      }
      profile = { telegramId: 'demo', name: 'ضيا', username: 'demo' };
    } else {
      res.status(401).json({ error: 'unauthorized', message: 'افتح التطبيق من تيليجرام' });
      return;
    }

    const user = upsertUser(db, profile, startParam, adminIds, adminUsernames, viaTelegram);
    if (Number(user.is_banned) === 1) {
      res.status(403).json({ error: 'banned', message: 'الحساب موقوف' });
      return;
    }
    setSession(res, user.id);
    res.json({ user: present(user) });
  });

  app.get('/api/me', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    res.json({ user: present(user), activity: activityOf(db, user.id) });
  });

  app.get('/api/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ ok: true, db: true });
    } catch {
      res.status(503).json({ ok: false, db: false });
    }
  });

  app.get('/api/config', (_req, res) => {
    const reward = getReferralRewards(db);
    res.json({
      botUsername: app.locals.botUsername || '',
      allowDemo: Boolean(options.allowDemo),
      referralReward: reward,
      checkinPoints: getCheckinPoints(db),
    });
  });

  app.post('/api/checkin', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const today = todayStamp();
    if (user.last_checkin === today) {
      res.json({ already: true, granted: 0, user: present(user) });
      return;
    }
    const bonus = getCheckinPoints(db);
    const now = new Date().toISOString();
    db.prepare('UPDATE users SET points = points + ?, last_checkin = ? WHERE id = ?').run(bonus, today, user.id);
    db.prepare('INSERT INTO ledger (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)').run(user.id, bonus, 'checkin', now);
    res.json({ already: false, granted: bonus, user: present(reload(db, user.id)) });
  });

  app.get('/api/tasks', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const rows = db.prepare(
      'SELECT * FROM tasks WHERE active = 1 ORDER BY id ASC',
    ).all();
    const done = new Set(
      db.prepare('SELECT task_id FROM task_completions WHERE user_id = ?').all(user.id)
        .map((row) => Number(row.task_id)),
    );
    res.json({
      tasks: rows.map((row) => ({
        ...presentTask(row),
        done: done.has(Number(row.id)),
      })),
    });
  });

  app.post('/api/tasks/:id/visit', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!task) {
      res.status(404).json({ error: 'not_found', message: 'المهمة مش موجودة' });
      return;
    }
    if ((task.verify_type || 'simple') !== 'link') {
      res.status(400).json({ error: 'invalid_task', message: 'المهمة دي مش رابط' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      'INSERT OR IGNORE INTO task_link_visits (user_id, task_id, created_at) VALUES (?, ?, ?)',
    ).run(user.id, task.id, now);
    res.json({ ok: true });
  });

  app.post('/api/tasks/:id/claim', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!task) {
      res.status(404).json({ error: 'not_found', message: 'المهمة مش موجودة' });
      return;
    }
    const existing = db.prepare(
      'SELECT id FROM task_completions WHERE user_id = ? AND task_id = ?',
    ).get(user.id, task.id);
    if (existing) {
      res.status(400).json({ error: 'task_done', message: 'المهمة اتعملت خلاص' });
      return;
    }
    const verify = task.verify_type || 'simple';
    if (verify === 'telegram') {
      if (!options.botToken) {
        res.status(503).json({ error: 'bot_offline', message: 'البوت مش متصل للتحقق' });
        return;
      }
      if (!/^\d+$/.test(String(user.telegram_id))) {
        res.status(400).json({ error: 'telegram_only', message: 'افتح المهمة من تيليجرام' });
        return;
      }
      const joined = await isChatMember(options.botToken, task.task_chat_id, user.telegram_id);
      if (!joined.ok) {
        res.status(400).json({ error: 'not_subscribed', message: 'اشترك في القناة أو الجروب وبعدين اضغط تحقق' });
        return;
      }
    } else if (verify === 'link') {
      const visit = db.prepare(
        'SELECT id FROM task_link_visits WHERE user_id = ? AND task_id = ?',
      ).get(user.id, task.id);
      if (!visit) {
        res.status(400).json({ error: 'visit_required', message: 'افتح الرابط الأول وبعدين اضغط تحقق' });
        return;
      }
    }
    const points = Number(task.points);
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO task_completions (user_id, task_id, created_at) VALUES (?, ?, ?)',
    ).run(user.id, task.id, now);
    db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(points, user.id);
    db.prepare('INSERT INTO ledger (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)').run(
      user.id,
      points,
      `task:${task.id}`,
      now,
    );
    res.json({ task: presentTask(task), user: present(reload(db, user.id)) });
  });

  app.get('/api/admin/tasks', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const rows = db.prepare('SELECT * FROM tasks ORDER BY id DESC').all();
    res.json({ tasks: rows.map(presentTask) });
  });

  app.post('/api/admin/tasks', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const parsed = parseTask(req.body || {});
    if (!parsed) {
      res.status(400).json({ error: 'invalid_task', message: 'راجع بيانات المهمة' });
      return;
    }
    const now = new Date().toISOString();
    const info = db.prepare(
      `INSERT INTO tasks (title, description, emoji, points, verify_type, task_chat_id, task_invite_url, task_target_url, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(
      parsed.title,
      parsed.description,
      parsed.emoji,
      parsed.points,
      parsed.verifyType,
      parsed.chatId,
      parsed.inviteUrl,
      parsed.targetUrl,
      now,
    );
    const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ task: presentTask(row) });
  });

  app.patch('/api/admin/tasks/:id', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(req.params.id));
    if (!existing) {
      res.status(404).json({ error: 'not_found', message: 'المهمة مش موجودة' });
      return;
    }
    const parsed = parseTask({ ...presentTask(existing), ...req.body });
    if (!parsed) {
      res.status(400).json({ error: 'invalid_task', message: 'راجع بيانات المهمة' });
      return;
    }
    db.prepare(
      `UPDATE tasks SET title = ?, description = ?, emoji = ?, points = ?, verify_type = ?,
       task_chat_id = ?, task_invite_url = ?, task_target_url = ? WHERE id = ?`,
    ).run(
      parsed.title,
      parsed.description,
      parsed.emoji,
      parsed.points,
      parsed.verifyType,
      parsed.chatId,
      parsed.inviteUrl,
      parsed.targetUrl,
      existing.id,
    );
    res.json({ task: presentTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(existing.id)) });
  });

  app.delete('/api/admin/tasks/:id', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const info = db.prepare('UPDATE tasks SET active = 0 WHERE id = ? AND active = 1').run(Number(req.params.id));
    if (Number(info.changes) !== 1) {
      res.status(404).json({ error: 'not_found', message: 'المهمة مش موجودة' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/leaderboard', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const rows = db.prepare(
      `SELECT u.id, u.name,
              (SELECT COUNT(*) FROM users i WHERE i.referred_by = u.id) AS referral_count
       FROM users u
       ORDER BY referral_count DESC, u.id ASC
       LIMIT 20`,
    ).all();
    res.json({
      leaders: rows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        referrals: Number(row.referral_count),
        rank: referralRankOf(db, Number(row.referral_count), row.id),
        mine: Number(row.id) === Number(user.id),
      })),
      me: {
        id: Number(user.id),
        name: user.name,
        referrals: referralCountOf(db, user.id),
        rank: referralRankOf(db, referralCountOf(db, user.id), user.id),
      },
    });
  });

  app.get('/api/referrals', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const invited = db.prepare(
      'SELECT name, created_at FROM users WHERE referred_by = ? ORDER BY id ASC',
    ).all(user.id);
    const username = app.locals.botUsername || 'bot';
    const refId = String(user.telegram_id);
    res.json({
      code: refId,
      telegramId: refId,
      link: `https://t.me/${username}?start=ref_${refId}`,
      reward: getReferralRewards(db),
      invited: invited.map((row) => ({ name: row.name, createdAt: row.created_at })),
    });
  });

  app.get('/api/products', (req, res) => {
    if (!requireUser(req, res)) return;
    const rows = db.prepare(
      'SELECT * FROM products WHERE active = 1 ORDER BY id ASC',
    ).all();
    res.json({ products: rows.map(presentProduct) });
  });

  app.post('/api/products', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const parsed = parseProduct(req.body || {});
    if (!parsed) {
      res.status(400).json({ error: 'invalid_product', message: 'راجع الاسم والسعر ونوعه' });
      return;
    }
    const now = new Date().toISOString();
    const info = db.prepare(
      `INSERT INTO products (name, description, emoji, price, currency, order_prompt, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(parsed.name, parsed.description, parsed.emoji, parsed.price, parsed.currency, parsed.orderPrompt, now);
    const row = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ product: presentProduct(row) });
  });

  app.patch('/api/products/:id', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const existing = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!existing) {
      res.status(404).json({ error: 'not_found', message: 'المنتج مش موجود' });
      return;
    }
    const parsed = parseProduct({ ...presentProduct(existing), ...req.body, price: req.body?.price ?? existing.price, currency: req.body?.currency ?? existing.currency, name: req.body?.name ?? existing.name });
    if (!parsed) {
      res.status(400).json({ error: 'invalid_product', message: 'راجع الاسم والسعر ونوعه' });
      return;
    }
    db.prepare(
      'UPDATE products SET name = ?, description = ?, emoji = ?, price = ?, currency = ?, order_prompt = ? WHERE id = ?',
    ).run(parsed.name, parsed.description, parsed.emoji, parsed.price, parsed.currency, parsed.orderPrompt, existing.id);
    res.json({ product: presentProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(existing.id)) });
  });

  app.delete('/api/products/:id', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const info = db.prepare('UPDATE products SET active = 0 WHERE id = ? AND active = 1').run(Number(req.params.id));
    if (Number(info.changes) !== 1) {
      res.status(404).json({ error: 'not_found', message: 'المنتج مش موجود' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/contests', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const botUsername = app.locals.botUsername || '';
    const contests = listActiveContests(db).map((row) => {
      const stats = ticketStats(db, row.id, user.id);
      const item = presentContest(row, stats);
      item.participants = enrichContestCounts(db, row.id);
      if (botUsername && /^\d+$/.test(String(user.telegram_id))) {
        const param = contestReferralStartParam(row.id, user.telegram_id);
        item.referralLink = `https://t.me/${botUsername}?start=${param}`;
      } else {
        item.referralLink = '';
      }
      if (row.winner_user_id) {
        const winner = db.prepare('SELECT name, username FROM users WHERE id = ?').get(row.winner_user_id);
        item.winnerName = winner?.name || '';
      }
      return item;
    });
    res.json({ contests, botUsername });
  });

  app.post('/api/contests/:id/enter', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const contest = db.prepare('SELECT * FROM contests WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!contest) {
      res.status(404).json({ error: 'not_found', message: 'المسابقة مش موجودة' });
      return;
    }
    const verify = await verifyContestChannel(options.botToken, contest, user.telegram_id);
    if (!verify.ok) {
      const messages = {
        bot_offline: 'البوت مش متصل للتحقق',
        telegram_only: 'افتح المسابقة من داخل تيليجرام (مش من المتصفح)',
        not_subscribed: '① اضغط «انضم للقناة» ② اشترك ③ ارجع واضغط «تحقق وادخل السحب»',
        bot_not_admin: 'البوت لازم يكون أدمن في القناة. اطلب مسؤول القناة يضيف البوت كأدمن',
        chat_not_found: 'معرّف القناة غلط. الأدمن يعدّله من لوحة الأدمن (@اسم القناة أو -100…)',
        bad_channel_config: 'إعداد القناة ناقص — تواصل مع الأدمن',
        bot_cannot_verify: 'مش قادرين نتحقق من القناة دلوقتي. جرّب بعد دقيقة',
      };
      res.status(400).json({
        error: verify.error,
        message: messages[verify.error] || verify.detail || 'مش قادرين نتحقق',
        inviteUrl: contest.channel_invite_url,
        step: verify.error === 'not_subscribed' ? 'join_first' : 'admin',
      });
      return;
    }
    const created = grantEntryTicket(db, Number(contest.id), user.id);
    const stats = ticketStats(db, contest.id, user.id);
    res.json({
      entered: created,
      alreadyEntered: !created,
      tickets: stats.total,
      contest: presentContest(contest, stats),
    });
  });

  app.get('/api/admin/contests', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const rows = db.prepare('SELECT * FROM contests ORDER BY id DESC').all();
    const contests = rows.map((row) => {
      const stats = { total: 0, entry: 0, referral: 0 };
      const item = presentContest(row, stats);
      item.participants = enrichContestCounts(db, row.id);
      const tickets = db.prepare(
        'SELECT COUNT(*) AS n FROM contest_draw_tickets WHERE contest_id = ?',
      ).get(row.id);
      item.totalTickets = Number(tickets?.n || 0);
      if (row.winner_user_id) {
        const winner = db.prepare('SELECT name, username FROM users WHERE id = ?').get(row.winner_user_id);
        item.winnerName = winner?.name || '';
      }
      return item;
    });
    res.json({ contests });
  });

  app.post('/api/admin/contests/validate-channel', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const chatId = String(req.body?.channelChatId || '').trim();
    if (!chatId) {
      res.status(400).json({ error: 'invalid', message: 'اكتب @القناة أو رابط t.me' });
      return;
    }
    if (!options.botToken) {
      res.status(503).json({ error: 'bot_offline', message: 'البوت مش متصل' });
      return;
    }
    const check = await validateContestChannelForAdmin(options.botToken, chatId);
    const hint = {
      bot_not_admin: 'أضف @Playppaoinbot كأدمن في القناة',
      bot_not_in_chat: 'ضيف البوت للقناة أو الجروب الأول',
      chat_not_found: 'تأكد من @username أو الـ Chat ID (-100…)',
    };
    if (!check.ok) {
      res.status(400).json({
        ok: false,
        error: check.reason,
        message: hint[check.reason] || check.detail || 'القناة مش جاهزة',
        normalizedChatId: check.chatId,
      });
      return;
    }
    res.json({
      ok: true,
      normalizedChatId: check.chatId,
      chatTitle: check.chatTitle,
      message: 'تمام — البوت يقدر يتحقق من المشتركين',
    });
  });

  app.post('/api/admin/contests', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = req.body || {};
    const title = String(body.title || '').trim();
    const { chatId, inviteUrl } = normalizeContestChannelFields(body);
    if (!title || !chatId || !inviteUrl) {
      res.status(400).json({ error: 'invalid', message: 'العنوان و @القناة مطلوبين' });
      return;
    }
    let channelTitle = String(body.channelTitle || '').trim();
    if (options.botToken && body.skipBotCheck !== true) {
      const check = await validateContestChannelForAdmin(options.botToken, chatId);
      if (!check.ok) {
        res.status(400).json({
          error: check.reason,
          message: 'البوت لازم يكون أدمن في القناة قبل ما تنشر المسابقة',
          normalizedChatId: check.chatId,
        });
        return;
      }
      if (!channelTitle && check.chatTitle) channelTitle = check.chatTitle;
    }
    const now = new Date().toISOString();
    const info = db.prepare(
      `INSERT INTO contests (title, description, emoji, prize_label, channel_chat_id, channel_title, channel_invite_url, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(
      title,
      String(body.description || '').trim(),
      String(body.emoji || '🎰').trim() || '🎰',
      String(body.prizeLabel || '').trim(),
      chatId,
      channelTitle,
      inviteUrl,
      now,
    );
    const row = db.prepare('SELECT * FROM contests WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ contest: presentContest(row, { total: 0, entry: 0, referral: 0 }) });
  });

  app.patch('/api/admin/contests/:id', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const existing = db.prepare('SELECT * FROM contests WHERE id = ?').get(Number(req.params.id));
    if (!existing) {
      res.status(404).json({ error: 'not_found', message: 'المسابقة مش موجودة' });
      return;
    }
    const body = req.body || {};
    const title = body.title !== undefined ? String(body.title).trim() : existing.title;
    const normalized = body.channelChatId !== undefined
      ? normalizeContestChannelFields(body)
      : { chatId: existing.channel_chat_id, inviteUrl: existing.channel_invite_url };
    db.prepare(
      `UPDATE contests SET title = ?, description = ?, emoji = ?, prize_label = ?,
       channel_chat_id = ?, channel_title = ?, channel_invite_url = ?, active = ? WHERE id = ?`,
    ).run(
      title,
      body.description !== undefined ? String(body.description).trim() : existing.description,
      body.emoji !== undefined ? String(body.emoji).trim() || '🎰' : existing.emoji,
      body.prizeLabel !== undefined ? String(body.prizeLabel).trim() : existing.prize_label,
      normalized.chatId,
      body.channelTitle !== undefined ? String(body.channelTitle).trim() : existing.channel_title,
      normalized.inviteUrl,
      body.active !== undefined ? (body.active ? 1 : 0) : existing.active,
      existing.id,
    );
    const row = db.prepare('SELECT * FROM contests WHERE id = ?').get(existing.id);
    res.json({ contest: presentContest(row, { total: 0, entry: 0, referral: 0 }) });
  });

  app.delete('/api/admin/contests/:id', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM contests WHERE id = ?').get(id);
    if (!row) {
      res.status(404).json({ error: 'not_found', message: 'المسابقة مش موجودة' });
      return;
    }
    db.prepare('UPDATE contests SET active = 0 WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  app.post('/api/admin/contests/:id/draw', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const id = Number(req.params.id);
    const contest = db.prepare('SELECT * FROM contests WHERE id = ?').get(id);
    if (!contest) {
      res.status(404).json({ error: 'not_found', message: 'المسابقة مش موجودة' });
      return;
    }
    const winner = pickRandomWinner(db, id);
    if (!winner) {
      res.status(400).json({ error: 'no_tickets', message: 'مفيش تذاكر في السحب' });
      return;
    }
    const row = db.prepare('SELECT * FROM contests WHERE id = ?').get(id);
    res.json({
      winner: {
        id: winner.id,
        name: winner.name,
        username: winner.username || '',
        telegramId: winner.telegram_id,
      },
      contest: presentContest(row, { total: 0, entry: 0, referral: 0 }),
    });
  });

  app.post('/api/orders', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(Number(req.body?.productId));
    if (!product) {
      res.status(404).json({ error: 'not_found', message: 'المنتج مش موجود' });
      return;
    }
    const prompt = String(product.order_prompt || '').trim();
    const buyerMessage = String(req.body?.buyerMessage || '').trim().slice(0, 500);
    if (prompt && !buyerMessage) {
      res.status(400).json({ error: 'missing_buyer_message', message: 'اكتب البيانات المطلوبة' });
      return;
    }
    const now = new Date().toISOString();
    const needsReview = Boolean(prompt && buyerMessage);
    if (product.currency === 'points') {
      const price = Number(product.price);
      const row = reload(db, user.id);
      const available = Number(row.points) - Number(row.loan_balance || 0);
      if (available < price) {
        res.status(400).json({ error: 'insufficient_points', message: 'نقاطك لا تكفي' });
        return;
      }
      const spent = db.prepare(
        'UPDATE users SET points = points - ? WHERE id = ? AND points >= ?',
      ).run(price, user.id, price);
      if (Number(spent.changes) !== 1) {
        res.status(400).json({ error: 'insufficient_points', message: 'نقاطك لا تكفي' });
        return;
      }
      db.prepare('INSERT INTO ledger (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)').run(user.id, -price, 'redeem', now);
      const order = insertOrder(db, user.id, product, needsReview ? 'pending' : 'fulfilled', now, buyerMessage);
      res.status(201).json({ order, user: present(reload(db, user.id)) });
      return;
    }
    const order = insertOrder(db, user.id, product, 'pending', now, buyerMessage);
    res.status(201).json({ order, user: present(reload(db, user.id)) });
  });

  app.get('/api/orders', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const rows = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC').all(user.id);
    res.json({ orders: rows.map(presentOrder) });
  });

  app.get('/api/admin/orders', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const rows = db.prepare(
      `SELECT orders.*, users.name AS user_name
       FROM orders JOIN users ON users.id = orders.user_id
       ORDER BY orders.id DESC LIMIT 50`,
    ).all();
    res.json({
      orders: rows.map((row) => ({ ...presentOrder(row), userName: row.user_name })),
    });
  });

  app.post('/api/admin/orders/:id', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const status = req.body?.status;
    if (status !== 'fulfilled' && status !== 'rejected' && status !== 'pending') {
      res.status(400).json({ error: 'invalid_points', message: 'حالة الطلب غير معروفة' });
      return;
    }
    const info = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, Number(req.params.id));
    if (Number(info.changes) !== 1) {
      res.status(404).json({ error: 'not_found', message: 'الطلب مش موجود' });
      return;
    }
    const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(req.params.id));
    res.json({ order: presentOrder(row) });
  });

  app.post('/api/tickets', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const subject = String(req.body?.subject || '').trim();
    const message = String(req.body?.message || '').trim();
    if (!subject || !message || subject.length > 80 || message.length > 1000) {
      res.status(400).json({ error: 'invalid_ticket', message: 'اكتب عنوان ورسالة واضحة' });
      return;
    }
    const now = new Date().toISOString();
    const info = db.prepare(
      'INSERT INTO tickets (user_id, subject, message, status, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(user.id, subject, message, 'open', now);
    const row = db.prepare('SELECT * FROM tickets WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ ticket: presentTicket(row) });
  });

  app.get('/api/tickets', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const rows = db.prepare('SELECT * FROM tickets WHERE user_id = ? ORDER BY id DESC').all(user.id);
    res.json({ tickets: rows.map(presentTicket) });
  });

  app.get('/api/admin/tickets', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const rows = db.prepare(
      `SELECT tickets.*, users.name AS user_name
       FROM tickets JOIN users ON users.id = tickets.user_id
       ORDER BY tickets.id DESC LIMIT 50`,
    ).all();
    res.json({
      tickets: rows.map((row) => ({ ...presentTicket(row), userName: row.user_name })),
    });
  });

  app.post('/api/tickets/:id/reply', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const reply = String(req.body?.reply || '').trim();
    const status = req.body?.status || 'answered';
    if (!reply || reply.length > 1000 || !['open', 'answered', 'closed'].includes(status)) {
      res.status(400).json({ error: 'invalid_ticket', message: 'اكتب الرد' });
      return;
    }
    const info = db.prepare('UPDATE tickets SET reply = ?, status = ? WHERE id = ?').run(reply, status, Number(req.params.id));
    if (Number(info.changes) !== 1) {
      res.status(404).json({ error: 'not_found', message: 'التذكرة مش موجودة' });
      return;
    }
    const row = db.prepare('SELECT * FROM tickets WHERE id = ?').get(Number(req.params.id));
    res.json({ ticket: presentTicket(row) });
  });

  app.post('/api/admin/unlock', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const code = String(req.body?.code || '');
    if (!adminCode || !safeEqual(code, adminCode)) {
      res.status(403).json({ error: 'forbidden', message: 'رمز الأدمن غير صحيح' });
      return;
    }
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(user.id);
    res.json({ user: present(reload(db, user.id)) });
  });

  app.post('/api/admin/points', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const userId = Number(req.body?.userId);
    const delta = Number(req.body?.delta);
    if (!Number.isInteger(userId) || !Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) {
      res.status(400).json({ error: 'invalid_points', message: 'القيمة غير مقبولة' });
      return;
    }
    const info = db.prepare(
      'UPDATE users SET points = points + ? WHERE id = ? AND points + ? >= 0',
    ).run(delta, userId, delta);
    if (Number(info.changes) !== 1) {
      res.status(400).json({ error: 'invalid_points', message: 'الرصيد ما ينفعش يبقى أقل من صفر' });
      return;
    }
    db.prepare('INSERT INTO ledger (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)').run(
      userId,
      delta,
      'adjust',
      new Date().toISOString(),
    );
    res.json({ user: present(reload(db, userId)) });
  });

  app.get('/api/admin/users', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const query = String(req.query.q || '').trim();
    if (!query) {
      res.status(400).json({ error: 'invalid_user', message: 'اكتب رقم المستخدم أو تيليجرام' });
      return;
    }
    let row = null;
    if (/^\d+$/.test(query)) {
      row = db.prepare('SELECT * FROM users WHERE id = ? OR telegram_id = ?').get(Number(query), query);
    } else {
      const username = query.replace(/^@/, '').toLowerCase();
      row = db.prepare('SELECT * FROM users WHERE LOWER(username) = ?').get(username);
    }
    if (!row) {
      res.status(404).json({ error: 'not_found', message: 'مفيش مستخدم بالبيانات دي' });
      return;
    }
    const invited = db.prepare(
      'SELECT id, name, username, created_at FROM users WHERE referred_by = ? ORDER BY id ASC',
    ).all(row.id);
    const referrer = row.referred_by
      ? db.prepare('SELECT id, name, username FROM users WHERE id = ?').get(row.referred_by)
      : null;
    res.json({
      user: present(row),
      referrals: {
        inviter: referrer,
        invited: invited.map((item) => ({
          id: Number(item.id),
          name: item.name,
          username: item.username,
          createdAt: item.created_at,
        })),
      },
    });
  });

  app.post('/api/admin/users/:id/ban', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const id = Number(req.params.id);
    const info = db.prepare('UPDATE users SET is_banned = 1 WHERE id = ?').run(id);
    if (Number(info.changes) !== 1) {
      res.status(404).json({ error: 'not_found', message: 'المستخدم مش موجود' });
      return;
    }
    res.json({ user: present(reload(db, id)) });
  });

  app.post('/api/admin/users/:id/unban', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const id = Number(req.params.id);
    const info = db.prepare('UPDATE users SET is_banned = 0 WHERE id = ?').run(id);
    if (Number(info.changes) !== 1) {
      res.status(404).json({ error: 'not_found', message: 'المستخدم مش موجود' });
      return;
    }
    res.json({ user: present(reload(db, id)) });
  });

  app.post('/api/admin/loan', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const userId = Number(req.body?.userId);
    const amount = Number(req.body?.amount);
    const mode = req.body?.mode;
    if (!Number.isInteger(userId) || !Number.isInteger(amount) || amount <= 0 || amount > 100000) {
      res.status(400).json({ error: 'invalid_loan', message: 'قيمة السلفة غير صالحة' });
      return;
    }
    const now = new Date().toISOString();
    if (mode === 'grant') {
      db.prepare(
        'UPDATE users SET points = points + ?, loan_balance = loan_balance + ? WHERE id = ?',
      ).run(amount, amount, userId);
      db.prepare('INSERT INTO ledger (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)').run(userId, amount, 'loan_grant', now);
      res.json({ user: present(reload(db, userId)) });
      return;
    }
    if (mode === 'forgive') {
      const target = reload(db, userId);
      if (!target) {
        res.status(404).json({ error: 'not_found', message: 'المستخدم مش موجود' });
        return;
      }
      const nextLoan = Math.max(0, Number(target.loan_balance || 0) - amount);
      if (nextLoan === Number(target.loan_balance || 0)) {
        res.status(400).json({ error: 'invalid_loan', message: 'مفيش سلفة كافية للخصم' });
        return;
      }
      db.prepare('UPDATE users SET loan_balance = ? WHERE id = ?').run(nextLoan, userId);
      db.prepare('INSERT INTO ledger (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)').run(userId, -amount, 'loan_forgive', now);
      res.json({ user: present(reload(db, userId)) });
      return;
    }
    if (mode === 'add_debt') {
      db.prepare('UPDATE users SET loan_balance = loan_balance + ? WHERE id = ?').run(amount, userId);
      res.json({ user: present(reload(db, userId)) });
      return;
    }
    if (mode === 'remove_debt') {
      const target = reload(db, userId);
      if (!target) {
        res.status(404).json({ error: 'not_found', message: 'المستخدم مش موجود' });
        return;
      }
      const nextLoan = Math.max(0, Number(target.loan_balance || 0) - amount);
      db.prepare('UPDATE users SET loan_balance = ? WHERE id = ?').run(nextLoan, userId);
      res.json({ user: present(reload(db, userId)) });
      return;
    }
    res.status(400).json({ error: 'invalid_loan', message: 'اختر نوع حركة السلفة' });
  });

  app.get('/api/admin/channels', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const rows = db.prepare(
      'SELECT * FROM required_channels ORDER BY id ASC',
    ).all();
    res.json({ channels: rows.map(presentChannel) });
  });

  app.post('/api/admin/channels', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const parsed = parseChannel(req.body || {});
    if (!parsed) {
      res.status(400).json({ error: 'invalid_channel', message: 'راجع بيانات القناة' });
      return;
    }
    const now = new Date().toISOString();
    const info = db.prepare(
      `INSERT INTO required_channels (chat_id, title, invite_url, active, created_at)
       VALUES (?, ?, ?, 1, ?)`,
    ).run(parsed.chatId, parsed.title, parsed.inviteUrl, now);
    const row = db.prepare('SELECT * FROM required_channels WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ channel: presentChannel(row) });
  });

  app.get('/api/admin/settings', (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json({
      referralReward: getReferralRewards(db),
      checkinPoints: getCheckinPoints(db),
    });
  });

  app.post('/api/admin/settings/checkin', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const points = Number(req.body?.points);
    if (!Number.isInteger(points) || points < 0 || points > 100000) {
      res.status(400).json({ error: 'invalid_settings', message: 'قيمة التسجيل غير صالحة' });
      return;
    }
    setSetting(db, 'checkin_points', points);
    res.json({ checkinPoints: getCheckinPoints(db) });
  });

  app.post('/api/admin/settings/referrals', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const inviter = Number(req.body?.inviter);
    const invitee = Number(req.body?.invitee);
    if (!Number.isInteger(inviter) || !Number.isInteger(invitee)) {
      res.status(400).json({ error: 'invalid_settings', message: 'قيم غير صالحة' });
      return;
    }
    if (inviter < 0 || inviter > 100000 || invitee < 0 || invitee > 100000) {
      res.status(400).json({ error: 'invalid_settings', message: 'المدى من 0 إلى 100000' });
      return;
    }
    setSetting(db, 'referral_inviter', inviter);
    setSetting(db, 'referral_invitee', invitee);
    res.json({ referralReward: getReferralRewards(db) });
  });

  app.delete('/api/admin/channels/:id', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const info = db.prepare('UPDATE required_channels SET active = 0 WHERE id = ? AND active = 1').run(Number(req.params.id));
    if (Number(info.changes) !== 1) {
      res.status(404).json({ error: 'not_found', message: 'القناة مش موجودة' });
      return;
    }
    res.json({ ok: true });
  });

  if (options.botToken && options.publicUrl) {
    app.get('/api/telegram/status', async (req, res) => {
      try {
        const response = await fetch(
          `https://api.telegram.org/bot${options.botToken}/getWebhookInfo`,
        );
        const data = await response.json();
        const info = data.result || {};
        const expected = `${options.publicUrl.replace(/\/$/, '')}/api/telegram/webhook`;
        res.json({
          ok: Boolean(data.ok),
          expectedWebhook: expected,
          telegramUrl: info.url || '',
          pendingUpdates: info.pending_update_count ?? null,
          lastErrorDate: info.last_error_date ?? null,
          lastErrorMessage: info.last_error_message || null,
          urlMatches: info.url === expected,
        });
      } catch {
        res.status(502).json({ ok: false, message: 'تعذر الاتصال بتيليجرام' });
      }
    });
    app.get('/api/telegram/webhook', (req, res) => {
      res.json({
        ok: true,
        message: 'مسار الـ webhook شغال — تيليجرام بيبعت POST هنا',
        publicUrl: options.publicUrl,
      });
    });
    app.post('/api/telegram/webhook', (req, res) => {
      res.status(200).send('ok');
      const update = req.body;
      if (!update || typeof update !== 'object') return;
      handleTelegramUpdate(update, {
        token: options.botToken,
        publicUrl: options.publicUrl,
        dbPath: options.dbPath,
      }).catch(() => {
        /* logged inside bot */
      });
    });
  }

  app.use(express.static(path.join(__dirname, '../public'), {
    etag: false,
    maxAge: 0,
    setHeaders(res) {
      res.setHeader('Cache-Control', 'no-store');
    },
  }));

  return app;
}

function upsertUser(db, profile, startParam, adminIds, adminUsernames, viaTelegram) {
  if (viaTelegram && startParam) {
    captureContestFromStart(db, profile.telegramId, startParam);
  }
  const admin = isAdminUser(profile, adminIds, adminUsernames);
  const existing = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(profile.telegramId);
  if (existing) {
    const promote = admin ? 1 : Number(existing.is_admin);
    db.prepare('UPDATE users SET name = ?, username = ?, is_admin = ? WHERE id = ?').run(
      profile.name,
      profile.username || '',
      promote,
      existing.id,
    );
    return reload(db, existing.id);
  }
  return createUser(db, profile, startParam, admin, viaTelegram);
}

function isAdminUser(profile, adminIds, adminUsernames) {
  if (adminIds.has(profile.telegramId)) return true;
  const username = String(profile.username || '').toLowerCase();
  return Boolean(username && adminUsernames.has(username));
}

function createUser(db, profile, startParam, admin, viaTelegram) {
  const now = new Date().toISOString();
  const referral = String(profile.telegramId);
  const info = db.prepare(
    `INSERT INTO users (telegram_id, name, username, points, referral_code, is_admin, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(profile.telegramId, profile.name, profile.username || '', WELCOME, referral, admin ? 1 : 0, now);
  const id = Number(info.lastInsertRowid);
  if (WELCOME > 0) {
    db.prepare('INSERT INTO ledger (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)').run(id, WELCOME, 'welcome', now);
  }

  applyReferralOnSignup(db, id, profile, viaTelegram, startParam);
  return reload(db, id);
}

function reload(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function referralCountOf(db, userId) {
  const row = db.prepare('SELECT COUNT(*) AS n FROM users WHERE referred_by = ?').get(userId);
  return Number(row.n);
}

function referralRankOf(db, count, id) {
  const row = db.prepare(
    `SELECT COUNT(*) AS n FROM users u
     WHERE (SELECT COUNT(*) FROM users i WHERE i.referred_by = u.id) > ?
        OR (
          (SELECT COUNT(*) FROM users i WHERE i.referred_by = u.id) = ?
          AND u.id < ?
        )`,
  ).get(count, count, id);
  return Number(row.n) + 1;
}

function activityOf(db, userId) {
  return db.prepare(
    'SELECT delta, reason, created_at FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT 6',
  ).all(userId).map((row) => ({
    delta: Number(row.delta),
    reason: row.reason,
    createdAt: row.created_at,
  }));
}

function presentProduct(row) {
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description || '',
    emoji: row.emoji || '🎁',
    price: Number(row.price),
    currency: row.currency,
    orderPrompt: row.order_prompt || '',
  };
}

function presentOrder(row) {
  return {
    id: Number(row.id),
    productId: Number(row.product_id),
    productName: row.product_name,
    price: Number(row.price),
    currency: row.currency,
    status: row.status,
    buyerMessage: row.buyer_message || '',
    createdAt: row.created_at,
  };
}

function presentTicket(row) {
  return {
    id: Number(row.id),
    subject: row.subject,
    message: row.message,
    reply: row.reply || '',
    status: row.status,
    createdAt: row.created_at,
  };
}

function insertOrder(db, userId, product, status, now, buyerMessage = '') {
  const info = db.prepare(
    `INSERT INTO orders (user_id, product_id, product_name, price, currency, status, buyer_message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(userId, product.id, product.name, product.price, product.currency, status, buyerMessage, now);
  return presentOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(info.lastInsertRowid)));
}

function presentTask(row) {
  return {
    id: Number(row.id),
    title: row.title,
    description: row.description || '',
    emoji: row.emoji || '✅',
    points: Number(row.points),
    verifyType: row.verify_type || 'simple',
    chatId: row.task_chat_id || '',
    inviteUrl: row.task_invite_url || '',
    targetUrl: row.task_target_url || '',
    active: Number(row.active) === 1,
    createdAt: row.created_at,
  };
}

function normalizeExternalUrl(raw) {
  let value = String(raw || '').trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) {
    if (/^(t\.me|telegram\.me)\//i.test(value)) value = `https://${value}`;
    else return null;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function parseTask(body) {
  const title = String(body.title || '').trim();
  const description = String(body.description || '').trim().slice(0, 280);
  const emoji = String(body.emoji || '✅').trim().slice(0, 8) || '✅';
  const points = Number(body.points);
  const verifyType = body.verifyType === 'telegram' ? 'telegram' : body.verifyType === 'link' ? 'link' : 'simple';
  if (!title || title.length > 80) return null;
  if (!Number.isInteger(points) || points <= 0 || points > 100000) return null;
  if (verifyType === 'telegram') {
    const channel = parseChannel({
      title: title.slice(0, 80),
      chatId: body.chatId || body.chat_id,
      inviteUrl: body.inviteUrl || body.invite_url || body.link,
    });
    if (!channel) return null;
    return {
      title,
      description,
      emoji,
      points,
      verifyType,
      chatId: channel.chatId,
      inviteUrl: channel.inviteUrl,
      targetUrl: '',
    };
  }
  if (verifyType === 'link') {
    const targetUrl = normalizeExternalUrl(body.targetUrl || body.target_url || body.link);
    if (!targetUrl) return null;
    return {
      title,
      description,
      emoji,
      points,
      verifyType,
      chatId: '',
      inviteUrl: '',
      targetUrl,
    };
  }
  return {
    title,
    description,
    emoji,
    points,
    verifyType: 'simple',
    chatId: '',
    inviteUrl: '',
    targetUrl: '',
  };
}

function presentChannel(row) {
  return {
    id: Number(row.id),
    chatId: row.chat_id,
    title: row.title,
    inviteUrl: row.invite_url,
    active: Number(row.active) === 1,
    createdAt: row.created_at,
  };
}

function normalizeInviteUrl(raw) {
  let value = String(raw || '').trim();
  if (!value) return null;
  if (/^@[A-Za-z0-9_]{4,}$/.test(value)) value = `https://t.me/${value.slice(1)}`;
  if (!/^https?:\/\//i.test(value)) {
    if (/^(t\.me|telegram\.me)\//i.test(value)) value = `https://${value}`;
    else if (/^\+?[A-Za-z0-9_-]+$/.test(value) && !value.startsWith('@')) value = `https://t.me/${value}`;
    else value = `https://${value.replace(/^\/+/, '')}`;
  }
  value = value.replace(/^http:\/\//i, 'https://');
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (host !== 't.me' && host !== 'telegram.me' && host !== 'www.t.me') return null;
    const path = url.pathname + url.search;
    if (!path || path === '/') return null;
    const cleanHost = host === 'www.t.me' ? 't.me' : host;
    return `https://${cleanHost}${path}`;
  } catch {
    return null;
  }
}

function normalizeChannelChatId(raw, inviteUrl) {
  let chatId = String(raw || '').trim();
  if (!chatId && inviteUrl) {
    const publicMatch = inviteUrl.match(/^https:\/\/t\.me\/([A-Za-z0-9_]{4,32})(?:\/)?$/);
    if (publicMatch) chatId = `@${publicMatch[1]}`;
  }
  if (!chatId) return '';
  if (/^-?\d+$/.test(chatId)) return chatId;
  if (!chatId.startsWith('@')) chatId = `@${chatId.replace(/^@/, '')}`;
  return chatId;
}

function parseChannel(body) {
  const title = String(body.title || '').trim();
  const inviteUrl = normalizeInviteUrl(body.inviteUrl || body.invite_url || body.link);
  const chatId = normalizeChannelChatId(body.chatId || body.chat_id, inviteUrl);
  if (!title || title.length > 80) return null;
  if (!inviteUrl) return null;
  if (!chatId || chatId.length > 64) return null;
  return { chatId, title, inviteUrl };
}

function parseProduct(body) {
  const name = String(body.name || '').trim();
  const description = String(body.description || '').trim().slice(0, 280);
  const emoji = String(body.emoji || '🎁').trim().slice(0, 8) || '🎁';
  const currency = body.currency === 'usd' ? 'usd' : body.currency === 'points' ? 'points' : '';
  const price = Number(body.price);
  if (!name || name.length > 80 || !currency) return null;
  if (!Number.isFinite(price) || price <= 0 || price > 1000000) return null;
  if (currency === 'points' && !Number.isInteger(price)) return null;
  const rounded = currency === 'usd' ? Math.round(price * 100) / 100 : price;
  const orderPrompt = String(body.orderPrompt || body.order_prompt || '').trim().slice(0, 280);
  return { name, description, emoji, currency, price: rounded, orderPrompt };
}
