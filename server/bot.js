import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listActiveChannels, openDatabase } from './db.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnv() {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
  }
}

function dbPath() {
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  return process.env.DB_PATH || path.join(dataDir, 'play.db');
}

function endpoint(token, method) {
  return `https://api.telegram.org/bot${token}/${method}`;
}

async function call(token, method, body) {
  const response = await fetch(endpoint(token, method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : '{}',
  });
  const data = await response.json().catch(() => ({ ok: false }));
  if (!data.ok) {
    console.log(`${method} failed (${response.status})`);
  }
  return data;
}

function welcomeHtml(profile) {
  const name = profile?.first_name || profile?.name || 'صديقي';
  const user = profile?.username ? `@${escapeHtml(profile.username)}` : '';
  const who = user ? `<b>${escapeHtml(name)}</b> · ${user}` : `<b>${escapeHtml(name)}</b>`;
  return [
    '✨💎⭐️',
    '',
    `👋 مرحباً ${who}`,
    '',
    '<b>كل ما تحتاجه لنقاط التشغيل موجود هنا</b>',
    '<i>Everything you need for operating points is here</i>',
    '',
    '🎮 رصيدك · نقاطك',
    '🎁 إحالات بمكافآت',
    '🛍️ متجر · مهام',
    '🏅 متصدّرو الدعوات',
    '',
    '〰️〰️〰️',
  ].join('\n');
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

async function memberOk(token, chatId, userId) {
  const data = await call(token, 'getChatMember', { chat_id: chatId, user_id: userId });
  if (!data.ok) return false;
  const status = data.result?.status;
  return status === 'member' || status === 'administrator' || status === 'creator';
}

async function missingChannels(token, userId, channels) {
  const missing = [];
  for (const channel of channels) {
    const ok = await memberOk(token, channel.chat_id, userId);
    if (!ok) missing.push(channel);
  }
  return missing;
}

function joinKeyboard(missing, startPayload = '') {
  const rows = missing.map((channel) => [{
    text: `📣 ${channel.title}`,
    url: channel.invite_url,
  }]);
  const suffix = startPayload ? `:${startPayload.slice(0, 40)}` : '';
  rows.push([{ text: '✅ تحقق من الاشتراك', callback_data: `check_subs${suffix}`.slice(0, 64) }]);
  return { inline_keyboard: rows };
}

function openKeyboard(url) {
  return {
    inline_keyboard: [[{
      text: 'Open',
      web_app: { url },
    }]],
  };
}

async function sendGateOrWelcome(token, chatId, userId, profile, publicUrl, startPayload) {
  const code = startPayload.replace(/^ref_/, '');
  const appUrl = code ? `${publicUrl}/?ref=${encodeURIComponent(code)}` : publicUrl;
  const db = openDatabase(dbPath(), { seed: false });
  const channels = listActiveChannels(db);
  if (channels.length > 0) {
    const missing = await missingChannels(token, userId, channels);
    if (missing.length > 0) {
      await call(token, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: [
          '🔒 <b>خطوة سريعة قبل الدخول</b>',
          '',
          'اشترك في القنوات التالية ثم اضغط تحقق 👇',
        ].join('\n'),
        reply_markup: joinKeyboard(missing, startPayload),
        disable_web_page_preview: true,
      });
      return;
    }
  }
  await call(token, 'sendMessage', {
    chat_id: chatId,
    parse_mode: 'HTML',
    text: welcomeHtml(profile),
    reply_markup: openKeyboard(appUrl),
    disable_web_page_preview: true,
  });
}

export async function configureBot(token, publicUrl, { useWebhook = true } = {}) {
  const me = await call(token, 'getMe');
  if (!me.ok) return null;
  if (useWebhook) {
    const hook = `${publicUrl.replace(/\/$/, '')}/api/telegram/webhook`;
    await call(token, 'setWebhook', {
      url: hook,
      allowed_updates: ['message', 'callback_query'],
      drop_pending_updates: true,
    });
  } else {
    await call(token, 'deleteWebhook', { drop_pending_updates: false });
  }
  await call(token, 'setChatMenuButton', {
    menu_button: {
      type: 'web_app',
      text: 'Open',
      web_app: { url: publicUrl },
    },
  });
  await call(token, 'setMyCommands', {
    commands: [{ command: 'start', description: 'Open Play Points' }],
  });
  const about = '✨ نقاط · إحالات · متجر · ترتيب يومي';
  await call(token, 'setMyDescription', { description: about });
  await call(token, 'setMyShortDescription', { short_description: 'Play Points mini app' });
  return me.result.username;
}

export async function handleTelegramUpdate(update, { token, publicUrl, dbPath: databasePath }) {
  const dbFile = databasePath || dbPath();

  if (update.callback_query?.data?.startsWith('check_subs')) {
    const query = update.callback_query;
    const userId = query.from.id;
    const chatId = query.message.chat.id;
    const payload = query.data.includes(':') ? query.data.split(':').slice(1).join(':') : '';
    const db = openDatabase(dbFile, { seed: false });
    const channels = listActiveChannels(db);
    const missing = await missingChannels(token, userId, channels);
    if (missing.length > 0) {
      await call(token, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'لسه محتاج تشترك في كل القنوات',
        show_alert: true,
      });
      await call(token, 'editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: query.message.message_id,
        reply_markup: joinKeyboard(missing, payload),
      });
      return;
    }
    await call(token, 'answerCallbackQuery', {
      callback_query_id: query.id,
      text: 'تمام — افتح التطبيق',
    });
    const code = payload.replace(/^ref_/, '');
    const appUrl = code ? `${publicUrl}/?ref=${encodeURIComponent(code)}` : publicUrl;
    await call(token, 'editMessageText', {
      chat_id: chatId,
      message_id: query.message.message_id,
      parse_mode: 'HTML',
      text: welcomeHtml(query.from),
      reply_markup: openKeyboard(appUrl),
      disable_web_page_preview: true,
    });
    return;
  }

  const message = update.message;
  if (!message?.text?.startsWith('/start')) return;
  const payload = message.text.split(/\s+/)[1] || '';
  await sendGateOrWelcome(
    token,
    message.chat.id,
    message.from.id,
    message.from,
    publicUrl,
    payload,
  );
}

export async function pollBot(token, publicUrl) {
  let offset = 0;
  for (;;) {
    try {
      const response = await fetch(`${endpoint(token, 'getUpdates')}?timeout=25&offset=${offset}`);
      const data = await response.json();
      if (!data.ok) {
        await delay(3000);
        continue;
      }
      for (const update of data.result || []) {
        offset = update.update_id + 1;
        await handleTelegramUpdate(update, { token, publicUrl });
      }
    } catch {
      await delay(3000);
    }
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const runningDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (runningDirect) {
  loadEnv();
  const token = process.env.BOT_TOKEN || '';
  const publicUrl = process.env.PUBLIC_URL || '';
  if (!token || !publicUrl) {
    console.log('BOT_TOKEN and PUBLIC_URL are required');
    process.exit(1);
  }
  const mode = process.argv[2] || 'configure';
  if (mode === 'poll') {
    pollBot(token, publicUrl);
  } else {
    configureBot(token, publicUrl).then((username) => {
      console.log(username ? `configured @${username}` : 'configure failed');
      if (mode !== 'configure-only') pollBot(token, publicUrl);
    });
  }
}