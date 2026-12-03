import { DatabaseSync } from 'node:sqlite';
import { normalizeChatId, normalizeInviteUrl } from './telegram.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  points INTEGER NOT NULL DEFAULT 0,
  referral_code TEXT UNIQUE NOT NULL,
  referred_by INTEGER,
  last_checkin TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '🎁',
  price REAL NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('points', 'usd')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  product_name TEXT NOT NULL,
  price REAL NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  reply TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS required_channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  title TEXT NOT NULL,
  invite_url TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '✅',
  points INTEGER NOT NULL,
  verify_type TEXT NOT NULL DEFAULT 'simple',
  task_chat_id TEXT NOT NULL DEFAULT '',
  task_invite_url TEXT NOT NULL DEFAULT '',
  task_target_url TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS task_link_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, task_id)
);
CREATE TABLE IF NOT EXISTS task_completions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, task_id)
);
CREATE TABLE IF NOT EXISTS referral_pending (
  telegram_id TEXT PRIMARY KEY NOT NULL,
  inviter_telegram_id TEXT NOT NULL,
  channels_ok INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '🎰',
  prize_label TEXT NOT NULL DEFAULT '',
  channel_chat_id TEXT NOT NULL,
  channel_title TEXT NOT NULL DEFAULT '',
  channel_invite_url TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  winner_user_id INTEGER,
  winner_drawn_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contest_draw_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('entry', 'referral')),
  related_user_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contest_referral_pending (
  contest_id INTEGER NOT NULL,
  invitee_telegram_id TEXT NOT NULL,
  inviter_telegram_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (contest_id, invitee_telegram_id)
);
`;

const DEFAULT_REFERRAL_INVITER = 50;
const DEFAULT_REFERRAL_INVITEE = 25;
const DEFAULT_CHECKIN_POINTS = 15;

function migrate(db) {
  const columns = db.prepare('PRAGMA table_info(users)').all();
  const names = new Set(columns.map((column) => column.name));
  if (!names.has('is_banned')) {
    db.exec('ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0');
  }
  if (!names.has('loan_balance')) {
    db.exec('ALTER TABLE users ADD COLUMN loan_balance INTEGER NOT NULL DEFAULT 0');
  }
  const productCols = db.prepare('PRAGMA table_info(products)').all();
  const productNames = new Set(productCols.map((column) => column.name));
  if (!productNames.has('order_prompt')) {
    db.exec("ALTER TABLE products ADD COLUMN order_prompt TEXT NOT NULL DEFAULT ''");
  }
  const orderCols = db.prepare('PRAGMA table_info(orders)').all();
  const orderNames = new Set(orderCols.map((column) => column.name));
  if (!orderNames.has('buyer_message')) {
    db.exec("ALTER TABLE orders ADD COLUMN buyer_message TEXT NOT NULL DEFAULT ''");
  }
  db.exec(`
    UPDATE users
    SET referral_code = telegram_id
    WHERE telegram_id GLOB '[0-9]*'
      AND referral_code != telegram_id
  `);
  const taskCols = db.prepare('PRAGMA table_info(tasks)').all();
  const taskNames = new Set(taskCols.map((column) => column.name));
  if (!taskNames.has('verify_type')) {
    db.exec("ALTER TABLE tasks ADD COLUMN verify_type TEXT NOT NULL DEFAULT 'simple'");
  }
  if (!taskNames.has('task_chat_id')) {
    db.exec("ALTER TABLE tasks ADD COLUMN task_chat_id TEXT NOT NULL DEFAULT ''");
  }
  if (!taskNames.has('task_invite_url')) {
    db.exec("ALTER TABLE tasks ADD COLUMN task_invite_url TEXT NOT NULL DEFAULT ''");
  }
  if (!taskNames.has('task_target_url')) {
    db.exec("ALTER TABLE tasks ADD COLUMN task_target_url TEXT NOT NULL DEFAULT ''");
  }
  const contestRows = db.prepare('SELECT id, channel_chat_id, channel_invite_url FROM contests').all();
  for (const row of contestRows) {
    const chatId = normalizeChatId(row.channel_chat_id);
    const invite = normalizeInviteUrl(row.channel_invite_url || '', chatId);
    if (chatId && (chatId !== row.channel_chat_id || invite !== row.channel_invite_url)) {
      db.prepare(
        'UPDATE contests SET channel_chat_id = ?, channel_invite_url = ? WHERE id = ?',
      ).run(chatId, invite || row.channel_invite_url, row.id);
    }
  }
  db.exec(
    "UPDATE contests SET active = 0 WHERE lower(channel_chat_id) IN ('@playppaoinbot', '@playppaionbot')",
  );
}

const CONTEST_SEED = [
  ['سحب 50 نجمة', 'اشترك في القناة وشارك الرابط لزيادة فرصك', '🎰', '50 نجمة', '@playppaoinbot', 'قناة المسابقة', 'https://t.me/playppaoinbot'],
];

const SEED = [
  ['بطاقة بلاي 10$', 'رصيد متجر رقمي يوصلك بعد المراجعة', '🎮', 2500, 'points'],
  ['شحن داخل لعبة', 'طلب جاهز يخصم من نقاطك فورًا', '⚡', 900, 'points'],
  ['قسيمة 5 دولار', 'تدفع بالدولار والأدمن يأكد الطلب', '💵', 5, 'usd'],
  ['سماعة لاسلكية', 'طلب شراء بالدولار من غير ما يخصم نقاط', '🎧', 49, 'usd'],
];

function seedSettings(db) {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)',
  );
  insert.run('referral_inviter', String(DEFAULT_REFERRAL_INVITER));
  insert.run('referral_invitee', String(DEFAULT_REFERRAL_INVITEE));
  insert.run('checkin_points', String(DEFAULT_CHECKIN_POINTS));
}

export function getCheckinPoints(db) {
  return getSettingInt(db, 'checkin_points', DEFAULT_CHECKIN_POINTS);
}

export function getSettingInt(db, key, fallback) {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
  if (!row) return fallback;
  const value = Number(row.value);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

export function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, String(value));
}

export function getReferralRewards(db) {
  return {
    inviter: getSettingInt(db, 'referral_inviter', DEFAULT_REFERRAL_INVITER),
    invitee: getSettingInt(db, 'referral_invitee', DEFAULT_REFERRAL_INVITEE),
  };
}

export function listActiveChannels(db) {
  return db.prepare(
    'SELECT id, chat_id, title, invite_url FROM required_channels WHERE active = 1 ORDER BY id ASC',
  ).all();
}

export function openDatabase(dbPath, { seed = true } = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(SCHEMA);
  migrate(db);
  seedSettings(db);
  if (seed) {
    const count = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
    if (Number(count) === 0) {
      const insert = db.prepare(
        `INSERT INTO products (name, description, emoji, price, currency, active, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
      );
      const now = new Date().toISOString();
      for (const row of SEED) insert.run(...row, now);
    }
    const contestCount = db.prepare('SELECT COUNT(*) AS n FROM contests').get().n;
    if (Number(contestCount) === 0) {
      const insertContest = db.prepare(
        `INSERT INTO contests (title, description, emoji, prize_label, channel_chat_id, channel_title, channel_invite_url, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      );
      const now = new Date().toISOString();
      for (const row of CONTEST_SEED) insertContest.run(...row, now);
    }
  }
  return db;
}

export function todayStamp() {
  return new Date().toISOString().slice(0, 10);
}
