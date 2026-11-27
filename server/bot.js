import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnv() {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
  }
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

export async function configureBot(token, publicUrl) {
  const me = await call(token, 'getMe');
  if (!me.ok) return null;
  await call(token, 'deleteWebhook', { drop_pending_updates: false });
  await call(token, 'setChatMenuButton', {
    menu_button: {
      type: 'web_app',
      text: 'بلاي بوينتس',
      web_app: { url: publicUrl },
    },
  });
  await call(token, 'setMyCommands', {
    commands: [{ command: 'start', description: 'افتح تطبيق النقاط' }],
  });
  const about = 'اجمع نقاط، ادعُ أصحابك، واستبدلها من المتجر.';
  await call(token, 'setMyDescription', { description: about });
  await call(token, 'setMyShortDescription', { short_description: 'نقاط، متجر، وإحالات' });
  return me.result.username;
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
        const message = update.message;
        if (!message?.text?.startsWith('/start')) continue;
        const payload = message.text.split(/\s+/)[1] || '';
        const code = payload.replace(/^ref_/, '');
        const url = code ? `${publicUrl}/?ref=${encodeURIComponent(code)}` : publicUrl;
        await call(token, 'sendMessage', {
          chat_id: message.chat.id,
          text: 'أهلاً بيك في بلاي بوينتس.\nشوف رصيدك، ادعُ أصحابك، واطلب من المتجر.',
          reply_markup: {
            inline_keyboard: [[{ text: 'افتح بلاي بوينتس', web_app: { url } }]],
          },
        });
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
