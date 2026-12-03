import { parseContestReferral } from './auth.js';
import { botCanVerifyChannel, isChatMember, normalizeChatId, normalizeInviteUrl } from './telegram.js';

export function captureContestFromStart(db, inviteeTelegramId, startParam) {
  const ref = parseContestReferral(startParam);
  if (!ref) return;
  const invitee = String(inviteeTelegramId);
  if (ref.inviterTelegramId === invitee) return;
  const inviter = db.prepare('SELECT id FROM users WHERE telegram_id = ?').get(ref.inviterTelegramId);
  if (!inviter) return;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO contest_referral_pending (contest_id, invitee_telegram_id, inviter_telegram_id, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(contest_id, invitee_telegram_id) DO UPDATE SET inviter_telegram_id = excluded.inviter_telegram_id`,
  ).run(ref.contestId, invitee, ref.inviterTelegramId, now);
}

export function listActiveContests(db) {
  return db.prepare(
    `SELECT * FROM contests WHERE active = 1 ORDER BY id DESC`,
  ).all();
}

export function ticketStats(db, contestId, userId) {
  const rows = db.prepare(
    `SELECT source, COUNT(*) AS n FROM contest_draw_tickets
     WHERE contest_id = ? AND user_id = ? GROUP BY source`,
  ).all(contestId, userId);
  let entry = 0;
  let referral = 0;
  for (const row of rows) {
    if (row.source === 'entry') entry = Number(row.n);
    if (row.source === 'referral') referral = Number(row.n);
  }
  return { total: entry + referral, entry, referral };
}

export function hasEntryTicket(db, contestId, userId) {
  const row = db.prepare(
    `SELECT id FROM contest_draw_tickets WHERE contest_id = ? AND user_id = ? AND source = 'entry' LIMIT 1`,
  ).get(contestId, userId);
  return Boolean(row);
}

export function grantEntryTicket(db, contestId, userId) {
  if (hasEntryTicket(db, contestId, userId)) return false;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO contest_draw_tickets (contest_id, user_id, source, related_user_id, created_at)
     VALUES (?, ?, 'entry', NULL, ?)`,
  ).run(contestId, userId, now);
  qualifyContestReferral(db, contestId, userId);
  return true;
}

export function grantReferralTicket(db, contestId, inviterUserId, inviteeUserId) {
  const row = db.prepare(
    `SELECT id FROM contest_draw_tickets
     WHERE contest_id = ? AND user_id = ? AND source = 'referral' AND related_user_id = ?`,
  ).get(contestId, inviterUserId, inviteeUserId);
  if (row) return false;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO contest_draw_tickets (contest_id, user_id, source, related_user_id, created_at)
     VALUES (?, ?, 'referral', ?, ?)`,
  ).run(contestId, inviterUserId, inviteeUserId, now);
  return true;
}

export function qualifyContestReferral(db, contestId, inviteeUserId) {
  const invitee = db.prepare('SELECT * FROM users WHERE id = ?').get(inviteeUserId);
  if (!invitee) return;
  const pending = db.prepare(
    `SELECT * FROM contest_referral_pending
     WHERE contest_id = ? AND invitee_telegram_id = ?`,
  ).get(contestId, String(invitee.telegram_id));
  if (!pending) return;
  const inviter = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(pending.inviter_telegram_id);
  if (!inviter || Number(inviter.id) === inviteeUserId) {
    db.prepare(
      `DELETE FROM contest_referral_pending WHERE contest_id = ? AND invitee_telegram_id = ?`,
    ).run(contestId, String(invitee.telegram_id));
    return;
  }
  grantReferralTicket(db, contestId, inviter.id, inviteeUserId);
  db.prepare(
    `DELETE FROM contest_referral_pending WHERE contest_id = ? AND invitee_telegram_id = ?`,
  ).run(contestId, String(invitee.telegram_id));
}

export function presentContest(row, stats) {
  return {
    id: Number(row.id),
    title: row.title,
    description: row.description || '',
    emoji: row.emoji || '🎰',
    prizeLabel: row.prize_label || '',
    channelTitle: row.channel_title || '',
    channelChatId: row.channel_chat_id,
    channelInviteUrl: row.channel_invite_url,
    active: Number(row.active) === 1,
    tickets: stats?.total ?? 0,
    entryTicket: stats?.entry > 0,
    referralTickets: stats?.referral ?? 0,
    participants: Number(row.participants || 0),
    winnerName: row.winner_name || '',
    winnerDrawnAt: row.winner_drawn_at || '',
  };
}

export async function verifyContestChannel(botToken, contest, telegramId) {
  if (!botToken) return { ok: false, error: 'bot_offline' };
  if (!/^\d+$/.test(String(telegramId))) {
    return { ok: false, error: 'telegram_only' };
  }
  const chatId = normalizeChatId(contest.channel_chat_id);
  if (!chatId) return { ok: false, error: 'bad_channel_config' };
  const botCheck = await botCanVerifyChannel(botToken, chatId);
  if (!botCheck.ok) {
    const map = {
      bot_not_admin: 'bot_not_admin',
      bot_not_in_chat: 'bot_not_admin',
      chat_not_found: 'chat_not_found',
    };
    return { ok: false, error: map[botCheck.reason] || 'bot_cannot_verify', detail: botCheck.detail };
  }
  const joined = await isChatMember(botToken, chatId, telegramId);
  if (!joined.ok) {
    const map = {
      not_subscribed: 'not_subscribed',
      bot_not_admin: 'bot_not_admin',
      chat_not_found: 'chat_not_found',
    };
    return { ok: false, error: map[joined.reason] || 'not_subscribed', detail: joined.detail };
  }
  return { ok: true };
}

export function normalizeContestChannelFields(body) {
  const chatId = normalizeChatId(body.channelChatId || body.channel_chat_id || '');
  const inviteUrl = normalizeInviteUrl(body.channelInviteUrl || body.channel_invite_url || '', chatId);
  return { chatId, inviteUrl };
}

export async function validateContestChannelForAdmin(botToken, channelChatId) {
  return botCanVerifyChannel(botToken, channelChatId);
}

export function contestReferralStartParam(contestId, inviterTelegramId) {
  return `c${contestId}_${inviterTelegramId}`;
}

export function pickRandomWinner(db, contestId) {
  const row = db.prepare(
    `SELECT user_id FROM contest_draw_tickets WHERE contest_id = ? ORDER BY RANDOM() LIMIT 1`,
  ).get(contestId);
  if (!row) return null;
  const user = db.prepare('SELECT id, name, username, telegram_id FROM users WHERE id = ?').get(row.user_id);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE contests SET winner_user_id = ?, winner_drawn_at = ? WHERE id = ?`,
  ).run(user.id, now, contestId);
  return user;
}

export function enrichContestCounts(db, contestId) {
  const parts = db.prepare(
    `SELECT COUNT(DISTINCT user_id) AS n FROM contest_draw_tickets
     WHERE contest_id = ? AND source = 'entry'`,
  ).get(contestId);
  return Number(parts?.n || 0);
}