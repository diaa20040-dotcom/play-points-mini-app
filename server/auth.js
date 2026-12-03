import crypto from 'node:crypto';

/** @deprecated use parseReferralParam */
export function normalizeCode(value) {
  return parseReferralParam(value).key;
}

/** Contest referral: c{contestId}_{inviterTelegramId} */
export function parseContestReferral(value) {
  const match = String(value || '').trim().match(/^c(\d+)_(\d{4,20})$/);
  if (!match) return null;
  return { contestId: Number(match[1]), inviterTelegramId: match[2] };
}

/** Referral payload from start_param or ?ref= — prefers numeric Telegram user id. */
export function parseReferralParam(value) {
  if (!value) return { kind: '', key: '' };
  let text = String(value).trim();
  if (parseContestReferral(text)) return { kind: '', key: '' };
  if (text.startsWith('ref_')) text = text.slice(4).trim();
  if (/^\d{4,20}$/.test(text)) return { kind: 'telegram', key: text };
  const legacy = text.replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase();
  if (legacy) return { kind: 'code', key: legacy };
  return { kind: '', key: '' };
}

export function validateInitData(initData, botToken) {
  if (!initData || !botToken) return false;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return false;
  params.delete('hash');
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, val]) => `${key}=${val}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calculated = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  return safeEqual(calculated, hash);
}

export function parseInitData(initData) {
  const params = new URLSearchParams(initData);
  const user = JSON.parse(params.get('user') || '{}');
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || 'مستخدم';
  return {
    telegramId: String(user.id),
    name,
    username: user.username || '',
    startParam: params.get('start_param') || '',
  };
}

export function signSession(userId, secret) {
  const body = Buffer.from(JSON.stringify({
    id: userId,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 30,
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function readSession(cookieHeader, secret) {
  const raw = readCookie(cookieHeader, 'pp');
  if (!raw) return null;
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!data?.id || data.exp < Date.now()) return null;
    return Number(data.id);
  } catch {
    return null;
  }
}

export function cookieHeader(token, secure) {
  const sameSite = secure ? 'None' : 'Lax';
  const suffix = secure ? '; Secure' : '';
  return `pp=${token}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=2592000${suffix}`;
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function codeFor(telegramId) {
  return crypto.createHash('sha256').update(String(telegramId)).digest('hex').slice(0, 6).toUpperCase();
}

function readCookie(header, name) {
  if (!header) return '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return '';
}
