export function normalizeChatId(raw) {
  let id = String(raw || '').trim();
  if (!id) return '';
  if (/^-?\d+$/.test(id)) return id;
  const linkMatch = id.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/\+?([A-Za-z0-9_]+)/i);
  if (linkMatch) {
    const slug = linkMatch[1];
    return slug.startsWith('@') ? slug : `@${slug}`;
  }
  if (id.includes('t.me/') || id.includes('telegram.me/')) {
    const part = id.split('/').pop()?.split('?')[0] || '';
    if (part && part !== '+' && !part.startsWith('+')) {
      return part.startsWith('@') ? part : `@${part}`;
    }
  }
  if (!id.startsWith('@') && /^[A-Za-z][A-Za-z0-9_]{3,}$/.test(id)) {
    return `@${id}`;
  }
  return id;
}

export function normalizeInviteUrl(raw, chatId) {
  const url = String(raw || '').trim();
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  const id = normalizeChatId(chatId || url);
  if (id.startsWith('@')) return `https://t.me/${id.slice(1)}`;
  return url || (id ? `https://t.me/${id.replace(/^@/, '')}` : '');
}

async function callTelegram(token, method, body) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return response.json().catch(() => ({ ok: false }));
}

export async function isChatMember(token, chatId, telegramUserId) {
  const normalized = normalizeChatId(chatId);
  if (!token || !normalized || !telegramUserId) {
    return { ok: false, reason: 'missing_params' };
  }
  const userId = Number(telegramUserId);
  if (!Number.isInteger(userId) || userId <= 0) {
    return { ok: false, reason: 'invalid_user' };
  }
  try {
    const data = await callTelegram(token, 'getChatMember', {
      chat_id: normalized,
      user_id: userId,
    });
    if (!data.ok) {
      const desc = String(data.description || '').toLowerCase();
      if (desc.includes('member list is inaccessible') || desc.includes('not enough rights')) {
        return { ok: false, reason: 'bot_not_admin', detail: data.description };
      }
      if (desc.includes('chat not found') || desc.includes('user not found')) {
        return { ok: false, reason: 'chat_not_found', detail: data.description };
      }
      return { ok: false, reason: 'telegram_error', detail: data.description };
    }
    const status = data.result?.status;
    const joined = status === 'member' || status === 'administrator' || status === 'creator'
      || status === 'restricted';
    return joined
      ? { ok: true, status }
      : { ok: false, reason: 'not_subscribed', status };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

/** Returns whether the bot can call getChatMember on this chat (bot is admin). */
export async function botCanVerifyChannel(token, chatId) {
  const normalized = normalizeChatId(chatId);
  if (!token || !normalized) {
    return { ok: false, reason: 'missing_params', chatId: normalized };
  }
  const me = await callTelegram(token, 'getMe', {});
  if (!me.ok) return { ok: false, reason: 'bot_offline', chatId: normalized };
  const botId = me.result?.id;
  const chat = await callTelegram(token, 'getChat', { chat_id: normalized });
  if (!chat.ok) {
    return {
      ok: false,
      reason: 'chat_not_found',
      chatId: normalized,
      detail: chat.description,
    };
  }
  const member = await callTelegram(token, 'getChatMember', {
    chat_id: normalized,
    user_id: botId,
  });
  if (!member.ok) {
    return {
      ok: false,
      reason: 'bot_not_in_chat',
      chatId: normalized,
      detail: member.description,
    };
  }
  const status = member.result?.status;
  const isAdmin = status === 'administrator' || status === 'creator';
  if (!isAdmin) {
    return {
      ok: false,
      reason: 'bot_not_admin',
      chatId: normalized,
      chatTitle: chat.result?.title || '',
    };
  }
  return {
    ok: true,
    chatId: normalized,
    chatTitle: chat.result?.title || '',
    chatType: chat.result?.type || '',
  };
}