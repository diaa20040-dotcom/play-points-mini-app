import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { configureBot } from './bot.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnv() {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
  }
}

loadEnv();

const dataDir = path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });

const publicUrl = process.env.PUBLIC_URL || '';

const app = createApp({
  dbPath: process.env.DB_PATH || path.join(dataDir, 'play.db'),
  publicUrl,
  botToken: process.env.BOT_TOKEN || '',
  adminCode: process.env.ADMIN_CODE || '',
  adminTelegramIds: process.env.ADMIN_TELEGRAM_IDS || '',
  adminUsernames: process.env.ADMIN_USERNAMES || '',
  allowDemo: process.env.ALLOW_DEMO !== '0',
  sessionSecret: process.env.SESSION_SECRET || 'play-points-dev',
  cookieSecure: process.env.COOKIE_SECURE === '1',
  seed: true,
});

const port = Number(process.env.PORT || 8787);
app.listen(port, '0.0.0.0', () => {
  console.log(`play-points listening on ${port}`);
  if (process.env.BOT_TOKEN && publicUrl) {
    configureBot(process.env.BOT_TOKEN, publicUrl, { useWebhook: true })
      .then((username) => {
        if (username) {
          app.locals.botUsername = username;
          console.log(`bot @${username} webhook ready`);
        } else {
          console.log('bot webhook configure failed');
        }
      })
      .catch(() => {
        console.log('bot webhook configure error');
      });
  } else if (process.env.BOT_TOKEN) {
    fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/getMe`)
      .then((response) => response.json())
      .then((data) => {
        if (data?.ok && data.result?.username) {
          app.locals.botUsername = data.result.username;
        }
      })
      .catch(() => {});
  }
});
