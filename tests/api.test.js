import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { createApp } from '../server/app.js';

const TOKEN = '123456:TESTTOKEN';

function makeInitData(user, extra = {}, token = TOKEN) {
  const params = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify(user),
    ...extra,
  };
  const dataCheckString = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  return new URLSearchParams({ ...params, hash }).toString();
}

async function boot(extra = {}) {
  const app = createApp({
    dbPath: ':memory:',
    botToken: TOKEN,
    adminCode: 'admin-test',
    allowDemo: true,
    sessionSecret: 'test-secret',
    seed: false,
    ...extra,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    app,
    port: server.address().port,
    close() {
      server.close();
      app.db.close();
    },
  };
}

async function api(port, method, path, { body, cookie } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  const setCookie = response.headers.get('set-cookie') || '';
  const cookiePair = setCookie.split(';')[0];
  return { status: response.status, json, cookie: cookiePair };
}

async function demo(port, startParam) {
  return api(port, 'POST', '/api/session', { body: { demo: true, startParam } });
}

test('demo session starts without welcome bonus and stays stable', async () => {
  const ctx = await boot();
  try {
    const first = await demo(ctx.port);
    assert.equal(first.status, 200);
    assert.equal(first.json.user.name, 'ضيا');
    assert.equal(first.json.user.points, 0);
    assert.equal(first.json.user.isAdmin, false);
    const second = await api(ctx.port, 'POST', '/api/session', {
      body: { demo: true },
      cookie: first.cookie,
    });
    assert.equal(second.json.user.points, 0);
    assert.equal(second.json.user.id, first.json.user.id);
  } finally {
    ctx.close();
  }
});

test('telegram initData creates the named user and a bad hash is rejected', async () => {
  const ctx = await boot();
  try {
    const good = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 42, first_name: 'منى', username: 'mona' }) },
    });
    assert.equal(good.status, 200);
    assert.equal(good.json.user.name, 'منى');
    assert.equal(good.json.user.points, 0);

    const bad = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 7, first_name: 'مزيف' }, {}, '999:OTHER') },
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.json.error, 'invalid_init_data');

    const missing = await api(ctx.port, 'GET', '/api/me');
    assert.equal(missing.status, 401);
    assert.equal(missing.json.error, 'unauthorized');
  } finally {
    ctx.close();
  }
});

test('demo is refused when the preview switch is off', async () => {
  const ctx = await boot({ allowDemo: false });
  try {
    const result = await demo(ctx.port);
    assert.equal(result.status, 401);
    assert.equal(result.json.error, 'demo_disabled');
  } finally {
    ctx.close();
  }
});

test('a referral pays both people once and ignores self and repeat joins', async () => {
  const ctx = await boot();
  try {
    const inviter = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 1, first_name: 'أمير' }) },
    });
    const code = inviter.json.user.referralCode;

    const self = await api(ctx.port, 'POST', '/api/session', {
      body: {
        initData: makeInitData({ id: 1, first_name: 'أمير' }, { start_param: `ref_${code}` }),
      },
    });
    assert.equal(self.json.user.points, 0);

    const friend = await api(ctx.port, 'POST', '/api/session', {
      body: {
        initData: makeInitData({ id: 2, first_name: 'ليلى' }, { start_param: `ref_${code}` }),
      },
    });
    assert.equal(friend.json.user.points, 25);

    const inviterAfter = await api(ctx.port, 'GET', '/api/me', { cookie: inviter.cookie });
    assert.equal(inviterAfter.json.user.points, 50);

    const again = await api(ctx.port, 'POST', '/api/session', {
      body: {
        initData: makeInitData({ id: 2, first_name: 'ليلى' }, { start_param: `ref_${code}` }),
      },
    });
    assert.equal(again.json.user.points, 25);
    const inviterFinal = await api(ctx.port, 'GET', '/api/me', { cookie: inviter.cookie });
    assert.equal(inviterFinal.json.user.points, 50);

    const unknown = await api(ctx.port, 'POST', '/api/session', {
      body: {
        initData: makeInitData({ id: 3, first_name: 'سامي' }, { start_param: 'ref_NOPE00' }),
      },
    });
    assert.equal(unknown.json.user.points, 0);

    const list = await api(ctx.port, 'GET', '/api/referrals', { cookie: inviter.cookie });
    assert.equal(list.json.invited.length, 1);
    assert.equal(list.json.invited[0].name, 'ليلى');
    assert.match(list.json.link, /start=ref_1/);
    assert.doesNotMatch(list.json.link, /startapp=/);
    assert.equal(list.json.code, '1');
    assert.equal(list.json.telegramId, '1');
  } finally {
    ctx.close();
  }
});

test('leaderboard ranks by referral count', async () => {
  const ctx = await boot();
  try {
    const inviter = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 10, first_name: 'نادر' }) },
    });
    const code = inviter.json.user.referralCode;
    await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 11, first_name: 'هدى' }), startParam: `ref_${code}` },
    });
    await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 12, first_name: 'ليلى' }), startParam: `ref_${code}` },
    });
    await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 13, first_name: 'سامي' }) },
    });
    const board = await api(ctx.port, 'GET', '/api/leaderboard', { cookie: inviter.cookie });
    assert.equal(board.status, 200);
    assert.equal(board.json.me.referrals, 2);
    assert.equal(board.json.leaders[0].referrals, 2);
    assert.equal(board.json.leaders[0].name, 'نادر');
    const counts = board.json.leaders.map((row) => row.referrals);
    const sorted = [...counts].sort((a, b) => b - a);
    assert.deepEqual(counts, sorted);
  } finally {
    ctx.close();
  }
});

test('daily check-in adds 15 once per UTC day', async () => {
  const ctx = await boot();
  try {
    const session = await demo(ctx.port);
    const first = await api(ctx.port, 'POST', '/api/checkin', { cookie: session.cookie });
    assert.equal(first.status, 200);
    assert.equal(first.json.user.points, 15);
    assert.equal(first.json.granted, 15);
    const second = await api(ctx.port, 'POST', '/api/checkin', { cookie: session.cookie });
    assert.equal(second.status, 200);
    assert.equal(second.json.already, true);
    assert.equal(second.json.user.points, 15);
  } finally {
    ctx.close();
  }
});

test('only an admin can create a product and bad prices are rejected', async () => {
  const ctx = await boot();
  try {
    const session = await demo(ctx.port);
    const denied = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: { name: 'هدية', price: 10, currency: 'points' },
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.json.error, 'forbidden');

    const wrong = await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: session.cookie,
      body: { code: 'nope' },
    });
    assert.equal(wrong.status, 403);

    const unlocked = await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: session.cookie,
      body: { code: 'admin-test' },
    });
    assert.equal(unlocked.json.user.isAdmin, true);

    const fraction = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: { name: 'مكسور', price: 10.5, currency: 'points' },
    });
    assert.equal(fraction.status, 400);
    assert.equal(fraction.json.error, 'invalid_product');

    const zero = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: { name: 'صفر', price: 0, currency: 'usd' },
    });
    assert.equal(zero.status, 400);

    const created = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: { name: 'بطاقة لعب', description: 'فورية', emoji: '🎮', price: 80, currency: 'points' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.product.currency, 'points');
    assert.equal(created.json.product.price, 80);

    const dollar = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: { name: 'قسيمة', price: 5, currency: 'usd' },
    });
    assert.equal(dollar.status, 201);

    const list = await api(ctx.port, 'GET', '/api/products', { cookie: session.cookie });
    assert.equal(list.json.products.length, 2);
  } finally {
    ctx.close();
  }
});

test('points purchase deducts once and a short balance is left untouched', async () => {
  const ctx = await boot();
  try {
    const session = await demo(ctx.port);
    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: session.cookie,
      body: { code: 'admin-test' },
    });
    await api(ctx.port, 'POST', '/api/admin/points', {
      cookie: session.cookie,
      body: { userId: session.json.user.id, delta: 100 },
    });
    const cheap = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: { name: 'ملصق', price: 40, currency: 'points' },
    });
    const bought = await api(ctx.port, 'POST', '/api/orders', {
      cookie: session.cookie,
      body: { productId: cheap.json.product.id },
    });
    assert.equal(bought.status, 201);
    assert.equal(bought.json.order.status, 'fulfilled');
    assert.equal(bought.json.user.points, 60);

    const rich = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: { name: 'جهاز', price: 10000, currency: 'points' },
    });
    const broke = await api(ctx.port, 'POST', '/api/orders', {
      cookie: session.cookie,
      body: { productId: rich.json.product.id },
    });
    assert.equal(broke.status, 400);
    assert.equal(broke.json.error, 'insufficient_points');
    const me = await api(ctx.port, 'GET', '/api/me', { cookie: session.cookie });
    assert.equal(me.json.user.points, 60);
  } finally {
    ctx.close();
  }
});

test('order prompt requires buyer message and leaves points purchase pending', async () => {
  const ctx = await boot();
  try {
    const session = await demo(ctx.port);
    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: session.cookie,
      body: { code: 'admin-test' },
    });
    await api(ctx.port, 'POST', '/api/admin/points', {
      cookie: session.cookie,
      body: { userId: session.json.user.id, delta: 100 },
    });
    const item = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: {
        name: 'نجوم',
        price: 25,
        currency: 'points',
        orderPrompt: 'ابعت يوزر حسابك',
      },
    });
    const missing = await api(ctx.port, 'POST', '/api/orders', {
      cookie: session.cookie,
      body: { productId: item.json.product.id },
    });
    assert.equal(missing.status, 400);
    assert.equal(missing.json.error, 'missing_buyer_message');

    const order = await api(ctx.port, 'POST', '/api/orders', {
      cookie: session.cookie,
      body: { productId: item.json.product.id, buyerMessage: '@diaa_user' },
    });
    assert.equal(order.status, 201);
    assert.equal(order.json.order.status, 'pending');
    assert.equal(order.json.order.buyerMessage, '@diaa_user');
    assert.equal(order.json.user.points, 75);

    const adminList = await api(ctx.port, 'GET', '/api/admin/orders', { cookie: session.cookie });
    assert.equal(adminList.json.orders[0].buyerMessage, '@diaa_user');
  } finally {
    ctx.close();
  }
});

test('a dollar product opens a pending request and does not spend points', async () => {
  const ctx = await boot();
  try {
    const session = await demo(ctx.port);
    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: session.cookie,
      body: { code: 'admin-test' },
    });
    const item = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: { name: 'سماعة', price: 49.5, currency: 'usd' },
    });
    const order = await api(ctx.port, 'POST', '/api/orders', {
      cookie: session.cookie,
      body: { productId: item.json.product.id },
    });
    assert.equal(order.status, 201);
    assert.equal(order.json.order.status, 'pending');
    assert.equal(order.json.order.currency, 'usd');
    assert.equal(order.json.user.points, 0);

    const done = await api(ctx.port, 'POST', `/api/admin/orders/${order.json.order.id}`, {
      cookie: session.cookie,
      body: { status: 'fulfilled' },
    });
    assert.equal(done.status, 200);
    assert.equal(done.json.order.status, 'fulfilled');
    const mine = await api(ctx.port, 'GET', '/api/orders', { cookie: session.cookie });
    assert.equal(mine.json.orders[0].status, 'fulfilled');
    assert.equal(mine.json.orders[0].productName, 'سماعة');
  } finally {
    ctx.close();
  }
});

test('hiding a product removes it from the store and blocks new orders', async () => {
  const ctx = await boot();
  try {
    const session = await demo(ctx.port);
    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: session.cookie,
      body: { code: 'admin-test' },
    });
    const item = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: { name: 'مؤقت', price: 10, currency: 'points' },
    });
    const removed = await api(ctx.port, 'DELETE', `/api/products/${item.json.product.id}`, {
      cookie: session.cookie,
    });
    assert.equal(removed.status, 200);
    const list = await api(ctx.port, 'GET', '/api/products', { cookie: session.cookie });
    assert.equal(list.json.products.length, 0);
    const order = await api(ctx.port, 'POST', '/api/orders', {
      cookie: session.cookie,
      body: { productId: item.json.product.id },
    });
    assert.equal(order.status, 404);
    assert.equal(order.json.error, 'not_found');
  } finally {
    ctx.close();
  }
});

test('support tickets stay private and an admin reply is visible to the owner', async () => {
  const ctx = await boot();
  try {
    const owner = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 21, first_name: 'صاحب' }) },
    });
    const other = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 22, first_name: 'آخر' }) },
    });
    const empty = await api(ctx.port, 'POST', '/api/tickets', {
      cookie: owner.cookie,
      body: { subject: '   ', message: '' },
    });
    assert.equal(empty.status, 400);
    assert.equal(empty.json.error, 'invalid_ticket');

    const ticket = await api(ctx.port, 'POST', '/api/tickets', {
      cookie: owner.cookie,
      body: { subject: 'الطلب ما وصل', message: 'اشتريت بطاقة وما وصلتش' },
    });
    assert.equal(ticket.status, 201);
    assert.equal(ticket.json.ticket.status, 'open');

    const hidden = await api(ctx.port, 'GET', '/api/tickets', { cookie: other.cookie });
    assert.equal(hidden.json.tickets.length, 0);

    const forbidden = await api(ctx.port, 'POST', `/api/tickets/${ticket.json.ticket.id}/reply`, {
      cookie: other.cookie,
      body: { reply: 'لا', status: 'closed' },
    });
    assert.equal(forbidden.status, 403);

    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: other.cookie,
      body: { code: 'admin-test' },
    });
    const reply = await api(ctx.port, 'POST', `/api/tickets/${ticket.json.ticket.id}/reply`, {
      cookie: other.cookie,
      body: { reply: 'هتوصلك خلال ساعة', status: 'answered' },
    });
    assert.equal(reply.status, 200);

    const mine = await api(ctx.port, 'GET', '/api/tickets', { cookie: owner.cookie });
    assert.equal(mine.json.tickets.length, 1);
    assert.equal(mine.json.tickets[0].reply, 'هتوصلك خلال ساعة');
    assert.equal(mine.json.tickets[0].status, 'answered');
  } finally {
    ctx.close();
  }
});

test('admin point changes cannot drive a balance below zero', async () => {
  const ctx = await boot();
  try {
    const session = await demo(ctx.port);
    const denied = await api(ctx.port, 'POST', '/api/admin/points', {
      cookie: session.cookie,
      body: { userId: session.json.user.id, delta: 20 },
    });
    assert.equal(denied.status, 403);

    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: session.cookie,
      body: { code: 'admin-test' },
    });
    const added = await api(ctx.port, 'POST', '/api/admin/points', {
      cookie: session.cookie,
      body: { userId: session.json.user.id, delta: 25 },
    });
    assert.equal(added.json.user.points, 25);
    const wiped = await api(ctx.port, 'POST', '/api/admin/points', {
      cookie: session.cookie,
      body: { userId: session.json.user.id, delta: -9999 },
    });
    assert.equal(wiped.status, 400);
    assert.equal(wiped.json.error, 'invalid_points');
    const me = await api(ctx.port, 'GET', '/api/me', { cookie: session.cookie });
    assert.equal(me.json.user.points, 25);
  } finally {
    ctx.close();
  }
});

test('demo preview ignores referral codes', async () => {
  const ctx = await boot();
  try {
    const inviter = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 61, first_name: 'كريم' }) },
    });
    const code = inviter.json.user.referralCode;
    const friend = await demo(ctx.port, `ref_${code}`);
    assert.equal(friend.json.user.points, 0);
    const inviterAfter = await api(ctx.port, 'GET', '/api/me', { cookie: inviter.cookie });
    assert.equal(inviterAfter.json.user.points, 0);
  } finally {
    ctx.close();
  }
});

test('a username listed in admin usernames starts as admin', async () => {
  const ctx = await boot({ adminUsernames: 'Diaoeldeen' });
  try {
    const session = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 77, first_name: 'ضياء', username: 'Diaoeldeen' }) },
    });
    assert.equal(session.status, 200);
    assert.equal(session.json.user.isAdmin, true);
    const panel = await api(ctx.port, 'POST', '/api/products', {
      cookie: session.cookie,
      body: { name: 'إداري', price: 10, currency: 'points' },
    });
    assert.equal(panel.status, 201);
  } finally {
    ctx.close();
  }
});

test('admin can ban a user and blocked sessions stop working', async () => {
  const ctx = await boot();
  try {
    const victim = await api(ctx.port, 'POST', '/api/session', {
      body: { demo: true },
    });
    assert.equal(victim.status, 200);
    const admin = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 91, first_name: 'Admin', username: 'adm1n' }) },
    });
    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: admin.cookie,
      body: { code: 'admin-test' },
    });
    const banned = await api(ctx.port, 'POST', `/api/admin/users/${victim.json.user.id}/ban`, {
      cookie: admin.cookie,
      body: {},
    });
    assert.equal(banned.status, 200);
    assert.equal(banned.json.user.isBanned, true);
    const me = await api(ctx.port, 'GET', '/api/me', { cookie: victim.cookie });
    assert.equal(me.status, 403);
    assert.equal(me.json.error, 'banned');
  } finally {
    ctx.close();
  }
});

test('admin can change referral reward amounts', async () => {
  const ctx = await boot();
  try {
    const admin = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 93, first_name: 'Admin3', username: 'adm3n' }) },
    });
    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: admin.cookie,
      body: { code: 'admin-test' },
    });
    const saved = await api(ctx.port, 'POST', '/api/admin/settings/referrals', {
      cookie: admin.cookie,
      body: { inviter: 80, invitee: 40 },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.referralReward.inviter, 80);
    const inviter = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 94, first_name: 'داعي' }) },
    });
    const code = inviter.json.user.referralCode;
    const friend = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 95, first_name: 'صديق' }), startParam: `ref_${code}` },
    });
    assert.equal(friend.json.user.points, 40);
    const inviterAfter = await api(ctx.port, 'GET', '/api/me', { cookie: inviter.cookie });
    assert.equal(inviterAfter.json.user.points, 80);
  } finally {
    ctx.close();
  }
});

test('admin can add a required channel record', async () => {
  const ctx = await boot();
  try {
    const admin = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 92, first_name: 'Admin2', username: 'adm2n' }) },
    });
    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: admin.cookie,
      body: { code: 'admin-test' },
    });
    const created = await api(ctx.port, 'POST', '/api/admin/channels', {
      cookie: admin.cookie,
      body: {
        title: 'قناة تجريبية',
        chatId: 'demo_channel',
        inviteUrl: 't.me/demo_channel',
      },
    });
    assert.equal(created.status, 201);
    const list = await api(ctx.port, 'GET', '/api/admin/channels', { cookie: admin.cookie });
    assert.equal(list.json.channels.length, 1);
    assert.equal(list.json.channels[0].chatId, '@demo_channel');
    assert.equal(list.json.channels[0].inviteUrl, 'https://t.me/demo_channel');
  } finally {
    ctx.close();
  }
});

test('link task needs visit before claim', async () => {
  const ctx = await boot();
  try {
    const session = await demo(ctx.port);
    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: session.cookie,
      body: { code: 'admin-test' },
    });
    const created = await api(ctx.port, 'POST', '/api/admin/tasks', {
      cookie: session.cookie,
      body: {
        title: 'زيارة موقع',
        points: 12,
        verifyType: 'link',
        targetUrl: 'https://example.com/page',
      },
    });
    assert.equal(created.status, 201);
    const taskId = created.json.task.id;
    const denied = await api(ctx.port, 'POST', `/api/tasks/${taskId}/claim`, { cookie: session.cookie });
    assert.equal(denied.status, 400);
    assert.equal(denied.json.error, 'visit_required');
    await api(ctx.port, 'POST', `/api/tasks/${taskId}/visit`, { cookie: session.cookie });
    const claim = await api(ctx.port, 'POST', `/api/tasks/${taskId}/claim`, { cookie: session.cookie });
    assert.equal(claim.status, 200);
    assert.equal(claim.json.user.points, 12);
  } finally {
    ctx.close();
  }
});

test('admin tasks and check-in points work end to end', async () => {
  const ctx = await boot();
  try {
    const admin = await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 96, first_name: 'AdminT', username: 'adm6n' }) },
    });
    await api(ctx.port, 'POST', '/api/admin/unlock', {
      cookie: admin.cookie,
      body: { code: 'admin-test' },
    });
  const checkin = await api(ctx.port, 'POST', '/api/admin/settings/checkin', {
      cookie: admin.cookie,
      body: { points: 20 },
    });
    assert.equal(checkin.json.checkinPoints, 20);
    const created = await api(ctx.port, 'POST', '/api/admin/tasks', {
      cookie: admin.cookie,
      body: { title: 'تابع القناة', description: 'اشترك', emoji: '📣', points: 30 },
    });
    assert.equal(created.status, 201);
    const player = await demo(ctx.port);
    const list = await api(ctx.port, 'GET', '/api/tasks', { cookie: player.cookie });
    assert.equal(list.json.tasks.length, 1);
    const claim = await api(ctx.port, 'POST', `/api/tasks/${list.json.tasks[0].id}/claim`, {
      cookie: player.cookie,
      body: {},
    });
    assert.equal(claim.status, 200);
    assert.equal(claim.json.user.points, 30);
    const daily = await api(ctx.port, 'POST', '/api/checkin', { cookie: player.cookie });
    assert.equal(daily.json.granted, 20);
    assert.equal(daily.json.user.points, 50);
  } finally {
    ctx.close();
  }
});

test('contest referral grants inviter a ticket when invitee enters', async () => {
  const ctx = await boot({ seed: true });
  try {
    const contest = ctx.app.db.prepare('SELECT id FROM contests WHERE active = 1 LIMIT 1').get();
    assert.ok(contest);
    const contestId = Number(contest.id);
    await api(ctx.port, 'POST', '/api/session', {
      body: { initData: makeInitData({ id: 8801, first_name: 'Inviter', username: 'inviterc' }) },
    });
    const invitee = await api(ctx.port, 'POST', '/api/session', {
      body: {
        initData: makeInitData({ id: 8802, first_name: 'Guest', username: 'guestc' }),
        startParam: `c${contestId}_8801`,
      },
    });
    assert.equal(invitee.status, 200);
    const inviterRow = ctx.app.db.prepare('SELECT id FROM users WHERE telegram_id = ?').get('8801');
    const inviteeRow = ctx.app.db.prepare('SELECT id FROM users WHERE telegram_id = ?').get('8802');
    const { grantEntryTicket } = await import('../server/contests.js');
    grantEntryTicket(ctx.app.db, contestId, inviteeRow.id);
    const refTickets = ctx.app.db.prepare(
      `SELECT COUNT(*) AS n FROM contest_draw_tickets
       WHERE contest_id = ? AND user_id = ? AND source = 'referral'`,
    ).get(contestId, inviterRow.id);
    assert.equal(Number(refTickets.n), 1);
    const list = await api(ctx.port, 'GET', '/api/contests', { cookie: invitee.cookie });
    assert.ok(list.json.contests.length >= 1);
    const item = list.json.contests.find((row) => row.id === contestId);
    assert.equal(item.entryTicket, true);
    assert.equal(item.tickets, 1);
  } finally {
    ctx.close();
  }
});

test('home page is the mini app shell', async () => {
  const ctx = await boot();
  try {
    const response = await fetch(`http://127.0.0.1:${ctx.port}/`);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /بلاي بوينتس/);
    assert.match(html, /telegram-web-app\.js/);
    assert.match(html, /Daemon Omega/);
    assert.match(html, /data-tab="contests"/);
    assert.match(html, /dir="rtl"/);
  } finally {
    ctx.close();
  }
});

test('an empty store is seeded with points and dollar products', async () => {
  const ctx = await boot({ seed: true });
  try {
    const session = await demo(ctx.port);
    const list = await api(ctx.port, 'GET', '/api/products', { cookie: session.cookie });
    const currencies = list.json.products.map((item) => item.currency).sort();
    assert.ok(list.json.products.length >= 4);
    assert.ok(currencies.includes('points'));
    assert.ok(currencies.includes('usd'));
  } finally {
    ctx.close();
  }
});
