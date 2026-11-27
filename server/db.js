import { DatabaseSync } from 'node:sqlite';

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
`;

function migrate(db) {
  const columns = db.prepare('PRAGMA table_info(users)').all();
  const names = new Set(columns.map((column) => column.name));
  if (!names.has('is_banned')) {
    db.exec('ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0');
  }
  if (!names.has('loan_balance')) {
    db.exec('ALTER TABLE users ADD COLUMN loan_balance INTEGER NOT NULL DEFAULT 0');
  }
}

const SEED = [
  ['بطاقة بلاي 10$', 'رصيد متجر رقمي يوصلك بعد المراجعة', '🎮', 2500, 'points'],
  ['شحن داخل لعبة', 'طلب جاهز يخصم من نقاطك فورًا', '⚡', 900, 'points'],
  ['قسيمة 5 دولار', 'تدفع بالدولار والأدمن يأكد الطلب', '💵', 5, 'usd'],
  ['سماعة لاسلكية', 'طلب شراء بالدولار من غير ما يخصم نقاط', '🎧', 49, 'usd'],
];

export function listActiveChannels(db) {
  return db.prepare(
    'SELECT id, chat_id, title, invite_url FROM required_channels WHERE active = 1 ORDER BY id ASC',
  ).all();
}

export function openDatabase(dbPath, { seed = true } = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  migrate(db);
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
  }
  return db;
}

export function todayStamp() {
  return new Date().toISOString().slice(0, 10);
}
