import { parseReferralParam } from './auth.js';
import { getReferralRewards, listActiveChannels } from './db.js';

function resolveInviter(db, ref) {
  if (!ref?.key) return null;
  if (ref.kind === 'telegram') {
    return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(ref.key) || null;
  }
  return db.prepare('SELECT * FROM users WHERE referral_code = ?').get(ref.key) || null;
}

function grantReferral(db, inviteeId, inviterId) {
  const invitee = db.prepare('SELECT id, referred_by FROM users WHERE id = ?').get(inviteeId);
  const inviter = db.prepare('SELECT id FROM users WHERE id = ?').get(inviterId);
  if (!invitee || !inviter || Number(inviter.id) === Number(invitee.id)) return false;
  if (invitee.referred_by) return false;

  const reward = getReferralRewards(db);
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET referred_by = ?, points = points + ? WHERE id = ?').run(
    inviterId,
    reward.invitee,
    inviteeId,
  );
  db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(reward.inviter, inviterId);
  db.prepare('INSERT INTO ledger (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)').run(
    inviteeId,
    reward.invitee,
    'invitee',
    now,
  );
  db.prepare('INSERT INTO ledger (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)').run(
    inviterId,
    reward.inviter,
    'inviter',
    now,
  );
  return true;
}

export function captureReferralIntent(db, inviteeTelegramId, startPayload) {
  const ref = parseReferralParam(startPayload);
  if (!ref.key) return;
  const inviteeId = String(inviteeTelegramId);
  if (ref.key === inviteeId) return;
  const inviter = resolveInviter(db, ref);
  if (!inviter) return;
  if (String(inviter.telegram_id) === inviteeId) return;

  const now = new Date().toISOString();
  const existing = db.prepare('SELECT channels_ok FROM referral_pending WHERE telegram_id = ?').get(inviteeId);
  if (existing?.channels_ok === 1) return;
  if (existing) {
    db.prepare(
      'UPDATE referral_pending SET inviter_telegram_id = ?, channels_ok = 0, created_at = ? WHERE telegram_id = ?',
    ).run(String(inviter.telegram_id), now, inviteeId);
    return;
  }
  db.prepare(
    'INSERT INTO referral_pending (telegram_id, inviter_telegram_id, channels_ok, created_at) VALUES (?, ?, 0, ?)',
  ).run(inviteeId, String(inviter.telegram_id), now);
}

export function qualifyReferralIntent(db, inviteeTelegramId) {
  const inviteeId = String(inviteeTelegramId);
  const info = db.prepare(
    'UPDATE referral_pending SET channels_ok = 1 WHERE telegram_id = ? AND channels_ok = 0',
  ).run(inviteeId);
  if (Number(info.changes) < 1) return;

  const row = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(inviteeId);
  if (!row || row.referred_by) return;

  const pending = db.prepare(
    'SELECT * FROM referral_pending WHERE telegram_id = ? AND channels_ok = 1',
  ).get(inviteeId);
  if (!pending) return;

  const inviter = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(pending.inviter_telegram_id);
  if (!inviter) return;

  if (grantReferral(db, row.id, inviter.id)) {
    db.prepare('DELETE FROM referral_pending WHERE telegram_id = ?').run(inviteeId);
  }
}

export function applyReferralOnSignup(db, userId, profile, viaTelegram, startParam) {
  if (!viaTelegram) return;

  const channels = listActiveChannels(db);
  const telegramId = String(profile.telegramId);

  const pending = db.prepare(
    'SELECT * FROM referral_pending WHERE telegram_id = ? AND channels_ok = 1',
  ).get(telegramId);
  if (pending) {
    const inviter = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(pending.inviter_telegram_id);
    if (inviter && Number(inviter.id) !== userId && grantReferral(db, userId, inviter.id)) {
      db.prepare('DELETE FROM referral_pending WHERE telegram_id = ?').run(telegramId);
    }
    return;
  }

  if (channels.length > 0) return;

  const ref = parseReferralParam(startParam);
  const selfCode = telegramId;
  if (!ref.key || ref.key === selfCode) return;
  const inviter = resolveInviter(db, ref);
  if (!inviter || Number(inviter.id) === userId) return;
  grantReferral(db, userId, inviter.id);
}