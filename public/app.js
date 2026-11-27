const REASONS = {
  welcome: 'رصيد ترحيبي',
  invitee: 'هدية الدعوة',
  inviter: 'مكافأة دعوة',
  checkin: 'تسجيل يومي',
  redeem: 'استبدال من المتجر',
  adjust: 'تعديل من الأدمن',
};

const state = {
  tab: 'home',
  user: null,
  activity: [],
  products: [],
  orders: [],
  leaders: [],
  me: null,
  referrals: null,
  tickets: [],
  adminTickets: [],
  adminOrders: [],
  currency: 'points',
  editing: null,
};

const view = document.querySelector('#view');
const tier = document.querySelector('#tier');
const toast = document.querySelector('#toast');
const tg = window.Telegram?.WebApp;

try {
  tg?.ready();
  tg?.expand();
  tg?.setHeaderColor?.('#05060a');
  tg?.setBackgroundColor?.('#05060a');
} catch {
  /* outside Telegram */
}

document.querySelector('#tabs').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-tab]');
  if (!button) return;
  state.tab = button.dataset.tab;
  document.querySelectorAll('#tabs button').forEach((item) => {
    item.classList.toggle('on', item === button);
  });
  haptic('selection');
  render();
});

boot();

async function boot() {
  view.innerHTML = '<p class="empty">بنجهّز صفحتك…</p>';
  const params = new URLSearchParams(location.search);
  const fromLink = params.get('ref') || '';
  const startParam = tg?.initDataUnsafe?.start_param || (fromLink ? `ref_${fromLink.replace(/^ref_/, '')}` : '');
  try {
    const session = await call('/api/session', {
      method: 'POST',
      body: tg?.initData
        ? { initData: tg.initData, startParam }
        : { demo: true, startParam },
    });
    state.user = session.user;
    await refresh();
  } catch (error) {
    view.innerHTML = `<div class="panel"><h2>مش قادرين نفتح الحساب</h2><p>${esc(error.message)}</p></div>`;
  }
}

async function refresh() {
  const [me, products, orders, board, referrals, tickets] = await Promise.all([
    call('/api/me'),
    call('/api/products'),
    call('/api/orders'),
    call('/api/leaderboard'),
    call('/api/referrals'),
    call('/api/tickets'),
  ]);
  state.user = me.user;
  state.activity = me.activity || [];
  state.products = products.products;
  state.orders = orders.orders;
  state.leaders = board.leaders;
  state.me = board.me;
  state.referrals = referrals;
  state.tickets = tickets.tickets;
  if (state.user.isAdmin) {
    const [adminTickets, adminOrders] = await Promise.all([
      call('/api/admin/tickets'),
      call('/api/admin/orders'),
    ]);
    state.adminTickets = adminTickets.tickets;
    state.adminOrders = adminOrders.orders;
  }
  render();
}

function render() {
  if (!state.user) return;
  tier.textContent = state.user.tier.name;
  clearMain();
  const screens = { home, store, referrals, board, support, admin: adminScreen };
  const screen = screens[state.tab] || home;
  view.innerHTML = screen();
  view.classList.remove('view');
  void view.offsetWidth;
  view.classList.add('view');
  bind();
  const balance = view.querySelector('[data-count]');
  if (balance) countUp(balance, state.user.points);
  if (state.tab === 'support') {
    setMain('إرسال الرسالة', () => view.querySelector('#ticket-form')?.requestSubmit());
  }
}

function home() {
  const user = state.user;
  const span = user.tier.next ? user.tier.next - user.tier.floor : 1;
  const progress = user.tier.next
    ? Math.max(4, Math.min(100, ((user.points - user.tier.floor) / span) * 100))
    : 100;
  const nextLine = user.tier.next
    ? `${user.tier.next - user.points} نقطة للمستوى الجاي`
    : 'وصلت لأعلى مستوى';
  const featured = state.products.slice(0, 4).map(productCard).join('') || '<p class="empty">المتجر فاضي لسه</p>';
  const activity = state.activity.map((item) => `
    <div class="person">
      <div class="meta"><strong>${esc(REASONS[item.reason] || item.reason)}</strong></div>
      <span class="pts">${item.delta > 0 ? '+' : ''}${item.delta}</span>
    </div>`).join('');
  return `
    ${state.user.username === 'demo' ? '<div class="banner">دي معاينة بره تيليجرام. جوه البوت الاسم والنقاط هيبقوا بتوعك.</div>' : ''}
    <section class="hero">
      <p class="kicker">رصيدك</p>
      <h1 class="hello">أهلاً، ${esc(user.name)}</h1>
      <p class="balance" data-count>${user.points}</p>
      <p class="unit">نقطة</p>
      <div class="bar"><span style="width:${progress}%"></span></div>
      <p class="hint">${esc(user.tier.name)} · ${esc(nextLine)}</p>
    </section>
    <div class="grid">
      <button class="tile" type="button" data-go="store"><i>🛍️</i><b>المتجر</b><span>نقاط أو دولار</span></button>
      <button class="tile" type="button" data-go="referrals"><i>🎁</i><b>إحالات</b><span>+50 لكل صاحب</span></button>
      <button class="tile" type="button" data-checkin ${user.checkinAvailable ? '' : 'disabled'}><i>✨</i><b>تسجيل اليوم</b><span>${user.checkinAvailable ? '+15 نقطة' : 'ارجع بكرة'}</span></button>
      <button class="tile" type="button" data-go="support"><i>💬</i><b>الدعم</b><span>لو حصل مشكلة</span></button>
    </div>
    <div class="section-title"><h2>لمعة المتجر</h2><span>اسحب</span></div>
    <div class="rail">${featured}</div>
    <div class="section-title"><h2>آخر الحركة</h2></div>
    <div class="stack">${activity || '<p class="empty">لسه مفيش حركة</p>'}</div>
    ${user.isAdmin ? '<button class="btn" type="button" data-go="admin" style="margin-top:14px;width:100%">لوحة الأدمن</button>' : '<button class="ghost" type="button" data-go="admin" style="margin-top:14px;width:100%">دخول الأدمن</button>'}
  `;
}

function store() {
  const cards = state.products.map(productCard).join('') || '<p class="empty">مفيش منتجات دلوقتي</p>';
  const orders = state.orders.map((order) => `
    <div class="ticket">
      <div class="meta">
        <strong>${esc(order.productName)}</strong>
        <em>${esc(statusLabel(order.status))} · ${esc(priceText(order))}</em>
      </div>
    </div>`).join('');
  return `
    <div class="section-title"><h2>المتجر</h2><span>${state.products.length} منتج</span></div>
    <div class="stack">${cards}</div>
    <div class="section-title"><h2>طلباتي</h2></div>
    <div class="stack">${orders || '<p class="empty">لسه ما طلبتش حاجة</p>'}</div>
  `;
}

function productCard(product) {
  const afford = product.currency === 'points' && state.user.points < product.price;
  return `
    <article class="product">
      <div class="face">${esc(product.emoji || '🎁')}</div>
      <h3>${esc(product.name)}</h3>
      <p>${esc(product.description || '')}</p>
      <span class="price ${product.currency}">${esc(priceText(product))}</span>
      <button class="btn" type="button" data-buy="${product.id}" ${afford ? 'disabled' : ''}>
        ${product.currency === 'points' ? (afford ? 'نقاطك لا تكفي' : 'استبدل') : 'اطلب بالدولار'}
      </button>
    </article>`;
}

function referrals() {
  const data = state.referrals;
  const people = data.invited.map((person) => `
    <div class="person"><div class="meta"><strong>${esc(person.name)}</strong><em>انضم عن طريقك</em></div></div>
  `).join('');
  return `
    <section class="card sheen">
      <p class="kicker">كودك</p>
      <div class="code">${esc(data.code)}</div>
      <p class="link">${esc(data.link)}</p>
      <div class="row-actions" style="justify-content:center">
        <button class="btn" type="button" data-copy>انسخ الرابط</button>
        <button class="ghost" type="button" data-share>شارك في تيليجرام</button>
      </div>
      <p class="hint" style="text-align:center">صاحبك ياخد ${data.reward.invitee} وانت ${data.reward.inviter}. مرة واحدة.</p>
    </section>
    <div class="section-title"><h2>اللي دعوتهم</h2><span>${data.invited.length}</span></div>
    <div class="stack">${people || '<p class="empty">لسه محدش دخل من لينكك</p>'}</div>
  `;
}

function board() {
  const rows = state.leaders.map((person) => `
    <div class="person ${person.mine ? 'mine' : ''}">
      <span class="medal m${person.rank <= 3 ? person.rank : ''}">${person.rank}</span>
      <div class="meta"><strong>${esc(person.name)}</strong><em>${person.mine ? 'انت' : 'لاعب'}</em></div>
      <span class="pts">${person.points}</span>
    </div>`).join('');
  return `
    <section class="hero">
      <p class="kicker">ترتيبك</p>
      <p class="balance" data-count>${state.me.rank}</p>
      <p class="unit">من أصل القائمة</p>
    </section>
    <div class="stack" style="margin-top:14px">${rows}</div>
  `;
}

function support() {
  const tickets = state.tickets.map((ticket) => `
    <article class="ticket" style="display:block">
      <div class="meta">
        <strong>${esc(ticket.subject)}</strong>
        <em>${esc(ticketStatus(ticket.status))}</em>
        <p>${esc(ticket.message)}</p>
        ${ticket.reply ? `<div class="reply">${esc(ticket.reply)}</div>` : ''}
      </div>
    </article>`).join('');
  return `
    <form class="panel" id="ticket-form">
      <h2 style="margin:0 0 8px">في مشكلة؟</h2>
      <label>العنوان<input name="subject" maxlength="80" required placeholder="مثال: الطلب ما وصل"></label>
      <label>التفاصيل<textarea name="message" maxlength="1000" required placeholder="احكيلنا إيه اللي حصل"></textarea></label>
      <button class="btn" type="submit">إرسال</button>
    </form>
    <div class="section-title"><h2>تذاكرك</h2></div>
    <div class="stack">${tickets || '<p class="empty">مفيش تذاكر</p>'}</div>
  `;
}

function adminScreen() {
  if (!state.user.isAdmin) {
    return `
      <form class="panel" id="unlock-form">
        <h2 style="margin-top:0">لوحة الأدمن</h2>
        <p class="hint">اكتب رمز الأدمن عشان تضيف المنتجات وترد على الدعم.</p>
        <label>الرمز<input name="code" autocomplete="off" required></label>
        <button class="btn" type="submit">دخول</button>
      </form>`;
  }
  const editing = state.editing;
  const products = state.products.map((product) => `
    <div class="ticket">
      <div class="meta">
        <strong>${esc(product.emoji)} ${esc(product.name)}</strong>
        <em>${esc(priceText(product))}</em>
      </div>
      <div class="row-actions">
        <button class="ghost" type="button" data-edit="${product.id}">تعديل</button>
        <button class="ghost" type="button" data-hide="${product.id}">إخفاء</button>
      </div>
    </div>`).join('');
  const tickets = state.adminTickets.map((ticket) => `
    <form class="panel" data-reply="${ticket.id}">
      <strong>${esc(ticket.userName || '')} · ${esc(ticket.subject)}</strong>
      <p>${esc(ticket.message)}</p>
      <label>الرد<textarea name="reply" required>${esc(ticket.reply || '')}</textarea></label>
      <button class="btn" type="submit">إرسال الرد</button>
    </form>`).join('');
  const orders = state.adminOrders.filter((order) => order.status === 'pending').map((order) => `
    <div class="ticket">
      <div class="meta">
        <strong>${esc(order.userName)} · ${esc(order.productName)}</strong>
        <em>${esc(priceText(order))}</em>
      </div>
      <button class="btn" type="button" data-fulfill="${order.id}">تم التسليم</button>
    </div>`).join('');
  return `
    <form class="panel" id="product-form">
      <h2 style="margin-top:0">${editing ? 'تعديل منتج' : 'منتج جديد'}</h2>
      <label>الاسم<input name="name" required maxlength="80" value="${esc(editing?.name || '')}"></label>
      <label>الوصف<input name="description" maxlength="280" value="${esc(editing?.description || '')}"></label>
      <label>أيقونة<input name="emoji" maxlength="8" value="${esc(editing?.emoji || '🎁')}"></label>
      <label>السعر<input name="price" type="number" min="0.01" step="0.01" required value="${editing?.price ?? ''}"></label>
      <div class="seg">
        <button class="ghost" type="button" data-currency="points">بالنقاط</button>
        <button class="ghost" type="button" data-currency="usd">بالدولار</button>
      </div>
      <p class="hint" id="currency-label">السعر الحالي: ${state.currency === 'points' ? 'نقاط' : 'دولار'}</p>
      <button class="btn" type="submit">${editing ? 'حفظ التعديل' : 'إضافة المنتج'}</button>
    </form>
    <div class="section-title"><h2>المنتجات</h2></div>
    <div class="stack">${products || '<p class="empty">لسه مفيش</p>'}</div>
    <form class="panel" id="points-form" style="margin-top:12px">
      <h2 style="margin-top:0">تعديل نقاط</h2>
      <label>رقم المستخدم<input name="userId" type="number" required value="${state.me?.id || ''}"></label>
      <label>الفرق<input name="delta" type="number" required placeholder="50 أو -20"></label>
      <button class="btn" type="submit">تطبيق</button>
    </form>
    <div class="section-title"><h2>طلبات الدولار</h2></div>
    <div class="stack">${orders || '<p class="empty">مفيش طلبات معلّقة</p>'}</div>
    <div class="section-title"><h2>تذاكر الدعم</h2></div>
    <div class="stack">${tickets || '<p class="empty">مفيش تذاكر</p>'}</div>
  `;
}

function bind() {
  view.querySelectorAll('[data-go]').forEach((button) => {
    button.addEventListener('click', () => {
      const tab = button.dataset.go;
      if (tab === 'admin') {
        state.tab = 'admin';
        document.querySelectorAll('#tabs button').forEach((item) => item.classList.remove('on'));
        render();
        return;
      }
      document.querySelector(`#tabs button[data-tab="${tab}"]`)?.click();
    });
  });
  view.querySelector('[data-checkin]')?.addEventListener('click', async () => {
    try {
      const result = await call('/api/checkin', { method: 'POST', body: {} });
      state.user = result.user;
      note(result.already ? 'سجلت النهاردة خلاص' : 'زاد رصيدك 15 نقطة');
      haptic(result.already ? 'warning' : 'success');
      await refresh();
    } catch (error) {
      note(error.message);
    }
  });
  view.querySelectorAll('[data-buy]').forEach((button) => {
    button.addEventListener('click', () => buy(Number(button.dataset.buy)));
  });
  view.querySelector('[data-copy]')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.referrals.link);
      note('الرابط اتنسخ');
    } catch {
      note(state.referrals.link);
    }
  });
  view.querySelector('[data-share]')?.addEventListener('click', () => {
    const url = `https://t.me/share/url?url=${encodeURIComponent(state.referrals.link)}&text=${encodeURIComponent('ادخل بلاي بوينتس واكسب نقاط من لينكي')}`;
    if (tg?.openTelegramLink) tg.openTelegramLink(url);
    else window.open(url, '_blank', 'noopener');
  });
  view.querySelector('#ticket-form')?.addEventListener('submit', onTicket);
  view.querySelector('#unlock-form')?.addEventListener('submit', onUnlock);
  view.querySelector('#product-form')?.addEventListener('submit', onProduct);
  view.querySelector('#points-form')?.addEventListener('submit', onPoints);
  view.querySelectorAll('[data-currency]').forEach((button) => {
    button.addEventListener('click', () => {
      state.currency = button.dataset.currency;
      const label = view.querySelector('#currency-label');
      if (label) label.textContent = `السعر الحالي: ${state.currency === 'points' ? 'نقاط' : 'دولار'}`;
    });
  });
  view.querySelectorAll('[data-edit]').forEach((button) => {
    button.addEventListener('click', () => {
      state.editing = state.products.find((item) => item.id === Number(button.dataset.edit)) || null;
      state.currency = state.editing?.currency || 'points';
      render();
    });
  });
  view.querySelectorAll('[data-hide]').forEach((button) => {
    button.addEventListener('click', async () => {
      await call(`/api/products/${button.dataset.hide}`, { method: 'DELETE' });
      note('المنتج اختفى من المتجر');
      await refresh();
    });
  });
  view.querySelectorAll('[data-fulfill]').forEach((button) => {
    button.addEventListener('click', async () => {
      await call(`/api/admin/orders/${button.dataset.fulfill}`, {
        method: 'POST',
        body: { status: 'fulfilled' },
      });
      note('الطلب اتعلم عليه تم التسليم');
      await refresh();
    });
  });
  view.querySelectorAll('[data-reply]').forEach((form) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const reply = new FormData(form).get('reply');
      await call(`/api/tickets/${form.dataset.reply}/reply`, {
        method: 'POST',
        body: { reply, status: 'answered' },
      });
      note('الرد اتبعت');
      await refresh();
    });
  });
  if (state.tab === 'admin' && state.user.isAdmin) {
    const current = state.editing?.currency || state.currency;
    state.currency = current;
  }
}

async function buy(productId) {
  try {
    const result = await call('/api/orders', { method: 'POST', body: { productId } });
    state.user = result.user;
    note(result.order.currency === 'points' ? 'تم الخصم والطلب جاهز' : 'طلب الدولار وصل للأدمن');
    haptic('success');
    await refresh();
  } catch (error) {
    note(error.message);
    haptic('error');
  }
}

async function onTicket(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  try {
    await call('/api/tickets', {
      method: 'POST',
      body: { subject: data.get('subject'), message: data.get('message') },
    });
    form.reset();
    note('وصلنا رسالتك');
    haptic('success');
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

async function onUnlock(event) {
  event.preventDefault();
  const code = new FormData(event.currentTarget).get('code');
  try {
    const result = await call('/api/admin/unlock', { method: 'POST', body: { code } });
    state.user = result.user;
    note('أهلاً في لوحة الأدمن');
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

async function onProduct(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  const body = {
    name: data.name,
    description: data.description,
    emoji: data.emoji,
    price: Number(data.price),
    currency: state.currency,
  };
  try {
    if (state.editing) {
      await call(`/api/products/${state.editing.id}`, { method: 'PATCH', body });
    } else {
      await call('/api/products', { method: 'POST', body });
    }
    state.editing = null;
    note('المنتج اتحفظ');
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

async function onPoints(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    await call('/api/admin/points', {
      method: 'POST',
      body: { userId: Number(data.userId), delta: Number(data.delta) },
    });
    note('الرصيد اتحدث');
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

function priceText(item) {
  if (item.currency === 'usd') return `$${Number(item.price)}`;
  return `${Number(item.price)} نقطة`;
}

function statusLabel(status) {
  return { pending: 'قيد المراجعة', fulfilled: 'تم', rejected: 'مرفوض' }[status] || status;
}

function ticketStatus(status) {
  return { open: 'مفتوحة', answered: 'تم الرد', closed: 'مقفولة' }[status] || status;
}

async function call(path, { method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || 'حصل خطأ');
    error.data = data;
    throw error;
  }
  return data;
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

function note(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(note.timer);
  note.timer = setTimeout(() => toast.classList.remove('show'), 2400);
}

function countUp(node, target) {
  const start = performance.now();
  const from = 0;
  function frame(now) {
    const progress = Math.min(1, (now - start) / 700);
    const value = Math.round(from + (target - from) * (1 - (1 - progress) ** 3));
    node.textContent = value.toLocaleString('en-US');
    if (progress < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function haptic(kind) {
  try {
    if (kind === 'selection') tg?.HapticFeedback?.selectionChanged();
    else if (kind === 'success') tg?.HapticFeedback?.notificationOccurred('success');
    else if (kind === 'warning') tg?.HapticFeedback?.notificationOccurred('warning');
    else tg?.HapticFeedback?.notificationOccurred('error');
  } catch {
    /* no haptics */
  }
}

let mainHandler = null;

function setMain(text, handler) {
  if (!tg?.MainButton) return;
  if (mainHandler) tg.MainButton.offClick(mainHandler);
  mainHandler = () => {
    haptic('selection');
    handler();
  };
  tg.MainButton.setText(text);
  tg.MainButton.onClick(mainHandler);
  tg.MainButton.show();
}

function clearMain() {
  if (!tg?.MainButton) return;
  if (mainHandler) tg.MainButton.offClick(mainHandler);
  mainHandler = null;
  tg.MainButton.hide();
}
