export async function isChatMember(token, chatId, telegramUserId) {
  if (!token || !chatId || !telegramUserId) return false;
  const userId = Number(telegramUserId);
  if (!Number.isInteger(userId) || userId <= 0) return false;
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getChatMember`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, user_id: userId }),
    });
    const data = await response.json().catch(() => ({ ok: false }));
    if (!data.ok) return false;
    const status = data.result?.status;
    return status === 'member' || status === 'administrator' || status === 'creator';
  } catch {
    return false;
  }
}