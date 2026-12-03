const state = {
  tab: 'home',
  user: null,
  activity: [],
  products: [],
  contests: [],
  adminContests: [],
  orders: [],
  leaders: [],
  me: null,
  referrals: null,
  tickets: [],
  adminTickets: [],
  adminOrders: [],
  adminChannels: [],
  adminMember: null,
  adminReferrals: null,
  currency: 'points',
  editing: null,
  referralReward: { inviter: 50, invitee: 25 },
  checkinPoints: 15,
  tasks: [],
  adminTasks: [],
  buyModal: null,
};

const view = document.querySelector('#view');
const headerStat = document.querySelector('#headerStat');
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

document.querySelector('#langSwitch')?.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-lang]');
  if (!button) return;
  setLang(button.dataset.lang);
  updateChrome();
  render();
});

boot();

function updateChrome() {
  document.title = t('app.title');
  document.querySelector('#brandTitle').textContent = t('app.name');
  document.querySelector('#brandSub').textContent = t('app.sub');
  document.querySelectorAll('#tabs button').forEach((button) => {
    button.textContent = t(`tabs.${button.dataset.tab}`);
  });
  document.querySelectorAll('#langSwitch button').forEach((button) => {
    button.classList.toggle('on', button.dataset.lang === getLang());
  });
}

async function boot() {
  updateChrome();
  view.innerHTML = `<p class="empty">${esc(t('boot.loading'))}</p>`;
  try {
    const config = await call('/api/config');
    if (config.referralReward) state.referralReward = config.referralReward;
    if (config.checkinPoints != null) state.checkinPoints = config.checkinPoints;
  } catch {
    /* use defaults */
  }
  const startParam = tg?.initDataUnsafe?.start_param || '';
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
    view.innerHTML = `<div class="panel"><h2>${esc(t('boot.fail'))}</h2><p>${esc(error.message)}</p></div>`;
  }
}

async function refresh() {
  const [me, contests, orders, board, referrals, tickets, taskList] = await Promise.all([
    call('/api/me'),
    call('/api/contests'),
    call('/api/orders'),
    call('/api/leaderboard'),
    call('/api/referrals'),
    call('/api/tickets'),
    call('/api/tasks'),
  ]);
  state.tasks = taskList.tasks || [];
  state.user = me.user;
  state.activity = me.activity || [];
  state.contests = contests.contests || [];
  state.orders = orders.orders;
  state.leaders = board.leaders;
  state.me = board.me;
  state.referrals = referrals;
  state.tickets = tickets.tickets;
  if (state.user.isAdmin) {
    const [adminTickets, adminOrders, adminChannels, adminSettings, adminTasks, adminContests] = await Promise.all([
      call('/api/admin/tickets'),
      call('/api/admin/orders'),
      call('/api/admin/channels'),
      call('/api/admin/settings'),
      call('/api/admin/tasks'),
      call('/api/admin/contests'),
    ]);
    state.adminContests = adminContests.contests || [];
    state.adminTasks = (adminTasks.tasks || []).filter((item) => item.active);
    state.adminTickets = adminTickets.tickets;
    state.adminOrders = adminOrders.orders;
    state.adminChannels = (adminChannels.channels || []).filter((item) => item.active);
    state.referralReward = adminSettings.referralReward || state.referralReward;
    if (adminSettings.checkinPoints != null) state.checkinPoints = adminSettings.checkinPoints;
  }
  render();
}

function render() {
  if (!state.user) return;
  headerStat.textContent = t('header.invites', { n: state.user.referralCount ?? 0 });
  updateChrome();
  clearMain();
  const screens = { home, contests, tasks, referrals, board, support, admin: adminScreen };
  const screen = screens[state.tab] || home;
  view.innerHTML = screen();
  view.classList.remove('view');
  void view.offsetWidth;
  view.classList.add('view');
  bind();
  const balance = view.querySelector('[data-count]');
  if (balance) {
    countUp(balance, state.tab === 'board' ? state.me.referrals : state.user.points);
  }
}

function home() {
  const user = state.user;
  const featured = state.contests.slice(0, 4).map((c) => contestCardMini(c)).join('')
    || `<p class="empty">${esc(t('empty.contests'))}</p>`;
  const activity = state.activity.map((item) => `
    <div class="person">
      <div class="meta"><strong>${esc(reasonLabel(item.reason))}</strong></div>
      <span class="pts">${item.delta > 0 ? '+' : ''}${item.delta}</span>
    </div>`).join('');
  return `
    ${state.user.username === 'demo' ? `<div class="banner">${esc(t('demo.banner'))}</div>` : ''}
    <section class="hero">
      <p class="kicker">${esc(t('home.balance'))}</p>
      <h1 class="hello">${esc(t('home.hello', { name: user.name }))}</h1>
      <p class="balance" data-count>${user.points}</p>
      <p class="unit">${esc(t('home.point'))}</p>
      <p class="hint">${esc(t('home.tagline'))}</p>
      ${user.loanBalance > 0
    ? `<p class="hint" style="margin-top:8px">${esc(t('home.loan', { n: user.loanBalance }))} · ${esc(t('home.available', { n: user.availablePoints ?? user.points }))}</p>`
    : ''}
    </section>
    <div class="grid">
      <button class="tile" type="button" data-go="contests"><i>🎰</i><b>${esc(t('home.tile.contests'))}</b><span>${esc(t('home.tile.contestsHint'))}</span></button>
      <button class="tile" type="button" data-go="referrals"><i>🎁</i><b>${esc(t('home.tile.referrals'))}</b><span>${esc(t('home.tile.referralsHint'))}</span></button>
      <button class="tile" type="button" data-checkin ${user.checkinAvailable ? '' : 'disabled'}><i>✨</i><b>${esc(t('home.tile.checkin'))}</b><span>${esc(user.checkinAvailable ? t('home.tile.checkinOn', { n: state.checkinPoints }) : t('home.tile.checkinOff'))}</span></button>
      <button class="tile" type="button" data-go="tasks"><i>📋</i><b>${esc(t('home.tile.tasks'))}</b><span>${esc(t('home.tile.tasksHint'))}</span></button>
      <button class="tile" type="button" data-go="support"><i>💬</i><b>${esc(t('home.tile.support'))}</b><span>${esc(t('home.tile.supportHint'))}</span></button>
    </div>
    <div class="section-title"><h2>${esc(t('home.featured'))}</h2><span>${esc(t('home.swipe'))}</span></div>
    <div class="rail">${featured}</div>
    <div class="section-title"><h2>${esc(t('home.activity'))}</h2></div>
    <div class="stack">${activity || `<p class="empty">${esc(t('empty.activity'))}</p>`}</div>
    ${user.isAdmin
    ? `<button class="btn" type="button" data-go="admin" style="margin-top:14px;width:100%">${esc(t('home.admin'))}</button>`
    : `<button class="ghost" type="button" data-go="admin" style="margin-top:14px;width:100%">${esc(t('home.adminUnlock'))}</button>`}
  `;
}

function contests() {
  const cards = state.contests.map((contest) => contestCard(contest)).join('')
    || `<p class="empty">${esc(t('empty.contests'))}</p>`;
  return `
    <div class="roulette-hero" aria-hidden="true">
      <div class="roulette-pointer"></div>
      <div class="roulette-wheel"></div>
    </div>
    <p class="hint" style="text-align:center;margin-top:0">${esc(t('contests.spinHint'))}</p>
    <div class="section-title"><h2>${esc(t('contests.title'))}</h2><span>${esc(t('contests.count', { n: state.contests.length }))}</span></div>
    <p class="hint">${esc(t('contests.sub'))}</p>
    <div class="stack">${cards}</div>
  `;
}

function contestCardMini(contest) {
  return `
    <article class="product contest-card" style="min-width:200px">
      <div class="face">${esc(contest.emoji || '🎰')}</div>
      <h3>${esc(contest.title)}</h3>
      <span class="price points">${esc(t('contests.prize', { prize: contest.prizeLabel || '—' }))}</span>
    </article>`;
}

function contestCard(contest) {
  const entered = contest.entryTicket;
  const refBlock = contest.referralLink ? `
    <div class="section-title" style="margin-top:14px"><h2 style="font-size:15px">${esc(t('contests.referralTitle'))}</h2></div>
    <p class="hint">${esc(t('contests.referralHint'))}</p>
    <div class="row-actions">
      <button class="ghost" type="button" data-copy-contest="${contest.id}">${esc(t('contests.copyLink'))}</button>
      <button class="ghost" type="button" data-share-contest="${contest.id}">${esc(t('contests.shareLink'))}</button>
    </div>
  ` : `<p class="hint">${esc(t('contests.needTelegram'))}</p>`;
  const winner = contest.winnerName
    ? `<p class="hint" style="color:var(--green)">${esc(t('contests.winner', { name: contest.winnerName }))}</p>`
    : '';
  return `
    <article class="product contest-card">
      <div class="face">${esc(contest.emoji || '🎰')}</div>
      <h3>${esc(contest.title)}</h3>
      <p>${esc(contest.description || '')}</p>
      <span class="price points">${esc(t('contests.prize', { prize: contest.prizeLabel || '—' }))}</span>
      <p class="hint">${esc(t('contests.players', { n: contest.participants || 0 }))}</p>
      <div class="ticket-badge">🎟️ ${esc(t('contests.tickets', { n: contest.tickets || 0 }))}
        <span style="font-weight:600;opacity:.85">· ${esc(t('contests.ticketBreakdown', { entry: entered ? 1 : 0, ref: contest.referralTickets || 0 }))}</span>
      </div>
      ${winner}
      ${entered ? '' : `<ol class="contest-steps hint">
        <li>${esc(t('contests.step1'))}</li>
        <li>${esc(t('contests.step2'))}</li>
        <li>${esc(t('contests.step3'))}</li>
      </ol>`}
      <div class="row-actions">
        <button class="ghost" type="button" data-open-contest-channel="${contest.id}" data-url="${esc(contest.channelInviteUrl)}">${esc(t('contests.joinChannel'))}${contest.channelTitle ? ` · ${esc(contest.channelTitle)}` : ''}</button>
        <button class="btn" type="button" data-enter-contest="${contest.id}" ${entered ? 'disabled' : ''}>
          ${esc(entered ? t('contests.entered') : t('contests.verify'))}
        </button>
      </div>
      ${entered ? refBlock : ''}
    </article>`;
}

function buyModalMarkup() {
  const product = state.buyModal;
  if (!product) return '';
  return `
    <div class="buy-modal" id="buy-modal" role="dialog">
      <form class="panel buy-sheet" id="buy-form">
        <h2 style="margin-top:0">${esc(product.name)}</h2>
        <p class="hint">${esc(product.orderPrompt || t('store.buyerDefault'))}</p>
        <label>${esc(t('store.yourDetails'))}
          <textarea name="buyerMessage" required maxlength="500" placeholder="${esc(t('store.buyerPh'))}"></textarea>
        </label>
        <div class="row-actions">
          <button class="ghost" type="button" data-close-buy>${esc(t('store.cancelBuy'))}</button>
          <button class="btn" type="submit">${esc(t('store.confirmBuy'))}</button>
        </div>
      </form>
    </div>`;
}

function productCard(product) {
  const spendable = state.user.availablePoints ?? state.user.points;
  const afford = product.currency === 'points' && spendable < product.price;
  return `
    <article class="product">
      <div class="face">${esc(product.emoji || '🎁')}</div>
      <h3>${esc(product.name)}</h3>
      <p>${esc(product.description || '')}</p>
      <span class="price ${product.currency}">${esc(priceText(product))}</span>
      <button class="btn" type="button" data-buy="${product.id}" ${afford ? 'disabled' : ''}>
        ${esc(product.currency === 'points'
    ? (afford ? t('product.shortPoints') : t('product.redeem'))
    : t('product.usd'))}
      </button>
    </article>`;
}

function tasks() {
  const cards = state.tasks.map((task) => {
    const openUrl = task.verifyType === 'telegram' ? task.inviteUrl : task.targetUrl;
  const openBtn = !task.done && openUrl
      ? `<button class="ghost" type="button" data-open-task="${task.id}" data-url="${esc(openUrl)}">${esc(task.verifyType === 'telegram' ? t('tasks.join') : t('tasks.openLink'))}</button>`
      : '';
    return `
    <article class="product task-card">
      <div class="face">${esc(task.emoji || '✅')}</div>
      <h3>${esc(task.title)}</h3>
      <p>${esc(task.description || '')}</p>
      <p class="hint">${esc(task.verifyType === 'telegram' ? t('tasks.kindTelegram') : task.verifyType === 'link' ? t('tasks.kindLink') : '')}</p>
      <span class="price points">${esc(t('tasks.points', { n: task.points }))}</span>
      <div class="row-actions" style="margin-top:10px">
        ${openBtn}
        <button class="btn" type="button" data-claim-task="${task.id}" ${task.done ? 'disabled' : ''}>
          ${esc(task.done ? t('tasks.done') : t('tasks.verify'))}
        </button>
      </div>
    </article>`;
  }).join('');
  return `
    <section class="hero compact">
      <p class="kicker">${esc(t('tasks.title'))}</p>
      <p class="hint">${esc(t('tasks.sub'))}</p>
    </section>
    <div class="stack">${cards || `<p class="empty">${esc(t('empty.tasks'))}</p>`}</div>
  `;
}

function referrals() {
  const data = state.referrals;
  const people = data.invited.map((person) => `
    <div class="person"><div class="meta"><strong>${esc(person.name)}</strong><em>${esc(t('referrals.joined'))}</em></div></div>
  `).join('');
  return `
    <section class="card sheen">
      <p class="kicker">${esc(t('referrals.code'))}</p>
      <div class="code">${esc(data.code)}</div>
      <p class="link">${esc(data.link)}</p>
      <div class="row-actions" style="justify-content:center">
        <button class="btn" type="button" data-share>${esc(t('referrals.share'))}</button>
        <button class="ghost" type="button" data-copy>${esc(t('referrals.copy'))}</button>
      </div>
    </section>
    <div class="section-title"><h2>${esc(t('referrals.list'))}</h2><span>${data.invited.length}</span></div>
    <div class="stack">${people || `<p class="empty">${esc(t('empty.invited'))}</p>`}</div>
  `;
}

function board() {
  const rows = state.leaders.map((person) => `
    <div class="person ${person.mine ? 'mine' : ''}">
      <span class="medal m${person.rank <= 3 ? person.rank : ''}">${person.rank}</span>
      <div class="meta"><strong>${esc(person.name)}</strong><em>${esc(person.mine ? t('board.you') : t('board.player'))}</em></div>
      <span class="pts">${person.referrals} ${esc(t('board.inviteUnit'))}</span>
    </div>`).join('');
  return `
    <section class="hero">
      <p class="kicker">${esc(t('board.rank'))}</p>
      <p class="balance" data-count>${state.me.referrals}</p>
      <p class="unit">${esc(t('board.ofList'))} · #${state.me.rank}</p>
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
      <h2 style="margin:0 0 8px">${esc(t('support.title'))}</h2>
      <label>${esc(t('support.subject'))}<input name="subject" maxlength="80" required placeholder="${esc(t('support.subjectPh'))}"></label>
      <label>${esc(t('support.message'))}<textarea name="message" maxlength="1000" required placeholder="${esc(t('support.messagePh'))}"></textarea></label>
      <button class="btn" type="submit">${esc(t('support.send'))}</button>
    </form>
    <div class="section-title"><h2>${esc(t('support.yours'))}</h2></div>
    <div class="stack">${tickets || `<p class="empty">${esc(t('empty.tickets'))}</p>`}</div>
  `;
}

function adminScreen() {
  if (!state.user.isAdmin) {
    return `
      <form class="panel" id="unlock-form">
        <h2 style="margin-top:0">${esc(t('admin.panel'))}</h2>
        <p class="hint">${esc(t('admin.hint'))}</p>
        <label>${esc(t('admin.pin'))}<input name="code" autocomplete="off" required></label>
        <button class="btn" type="submit">${esc(t('admin.enter'))}</button>
      </form>`;
  }
  const tickets = state.adminTickets.map((ticket) => `
    <form class="panel" data-reply="${ticket.id}">
      <strong>${esc(ticket.userName || '')} · ${esc(ticket.subject)}</strong>
      <p>${esc(ticket.message)}</p>
      <label>${esc(t('admin.reply'))}<textarea name="reply" required>${esc(ticket.reply || '')}</textarea></label>
      <button class="btn" type="submit">${esc(t('admin.sendReply'))}</button>
    </form>`).join('');
  const orders = state.adminOrders.filter((order) => order.status === 'pending' || order.buyerMessage).map((order) => `
    <div class="ticket">
      <div class="meta">
        <strong>${esc(order.userName)} · ${esc(order.productName)}</strong>
        <em>${esc(statusLabel(order.status))} · ${esc(priceText(order))}</em>
        ${order.buyerMessage ? `<p class="buyer-note">${esc(order.buyerMessage)}</p>` : ''}
      </div>
      ${order.status === 'pending' ? `<button class="btn" type="button" data-fulfill="${order.id}">${esc(t('admin.fulfill'))}</button>` : ''}
    </div>`).join('');
  const member = state.adminMember;
  const refs = state.adminReferrals;
  const memberCard = member ? `
    <div class="panel admin-member">
      <h3 style="margin:0 0 6px">${esc(member.name)} ${member.username ? `(@${esc(member.username)})` : ''}</h3>
      <p class="hint">#${member.id} · ${esc(member.telegramId || '')}</p>
      <p class="hint">${esc(t('home.available', { n: member.availablePoints ?? member.points }))} / ${member.points} · ${esc(t('home.loan', { n: member.loanBalance || 0 }))}</p>
      ${member.isBanned ? `<p class="banner">${esc(t('errors.banned'))}</p>` : ''}
      <div class="row-actions" style="flex-wrap:wrap">
        <button class="ghost" type="button" data-ban="${member.id}" ${member.isBanned ? 'disabled' : ''}>🚫 ${esc(t('admin.ban'))}</button>
        <button class="ghost" type="button" data-unban="${member.id}" ${member.isBanned ? '' : 'disabled'}>✅ ${esc(t('admin.unban'))}</button>
      </div>
      <form class="mini-grid" id="points-quick-form">
        <input type="hidden" name="userId" value="${member.id}">
        <label>${esc(t('admin.amount'))}<input name="amount" type="number" min="1" required placeholder="50"></label>
        <button class="btn" type="submit" data-points-mode="add">${esc(t('admin.addPts'))}</button>
        <button class="ghost" type="submit" data-points-mode="remove">${esc(t('admin.removePts'))}</button>
      </form>
      <form class="mini-grid" id="loan-form">
        <input type="hidden" name="userId" value="${member.id}">
        <label>${esc(t('admin.amount'))}<input name="amount" type="number" min="1" required></label>
        <button class="ghost" type="submit" data-loan="grant">${esc(t('admin.loanGrant'))}</button>
        <button class="ghost" type="submit" data-loan="forgive">${esc(t('admin.loanForgive'))}</button>
        <button class="ghost" type="submit" data-loan="add_debt">${esc(t('admin.loanAdd'))}</button>
        <button class="ghost" type="submit" data-loan="remove_debt">${esc(t('admin.loanCut'))}</button>
      </form>
      ${refs ? `
        <div class="section-title"><h2>${esc(t('admin.refTitle'))}</h2><span>${esc(t('admin.refCount', { n: refs.invited.length }))}</span></div>
        <p class="hint">${esc(t('admin.refInviter'))}: ${refs.inviter ? esc(refs.inviter.name) : esc(t('admin.refNone'))}</p>
        <div class="stack">${refs.invited.map((person) => `
          <div class="person"><div class="meta"><strong>${esc(person.name)}</strong><em>#${person.id}</em></div></div>
        `).join('') || `<p class="empty">${esc(t('empty.invited'))}</p>`}</div>
      ` : ''}
    </div>` : '';
  const channelRows = state.adminChannels.map((channel) => `
    <div class="ticket">
      <div class="meta">
        <strong>${esc(channel.title)}</strong>
        <em>${esc(channel.chatId)}</em>
      </div>
      <button class="ghost" type="button" data-drop-channel="${channel.id}">${esc(t('admin.chRemove'))}</button>
    </div>`).join('');
  return `
    <form class="panel" id="user-search-form">
      <h2 style="margin-top:0">${esc(t('admin.users'))}</h2>
      <label>${esc(t('admin.search'))}
        <input name="q" required placeholder="${esc(t('admin.searchPh'))}" value="">
      </label>
      <button class="btn" type="submit">${esc(t('admin.search'))}</button>
    </form>
    ${memberCard}
    <form class="panel" id="checkin-settings-form">
      <h2 style="margin-top:0">${esc(t('admin.checkinPts'))}</h2>
      <label>${esc(t('admin.checkinAmount'))}<input name="points" type="number" min="0" max="100000" required value="${state.checkinPoints}"></label>
      <button class="btn" type="submit">${esc(t('admin.checkinSave'))}</button>
    </form>
    <form class="panel" id="referral-reward-form">
      <h2 style="margin-top:0">${esc(t('admin.refRewards'))}</h2>
      <p class="hint">${esc(t('admin.refRewardsHint'))}</p>
      <label>${esc(t('admin.refInviterPts'))}<input name="inviter" type="number" min="0" max="100000" required value="${state.referralReward.inviter}"></label>
      <label>${esc(t('admin.refInviteePts'))}<input name="invitee" type="number" min="0" max="100000" required value="${state.referralReward.invitee}"></label>
      <button class="btn" type="submit">${esc(t('admin.refSave'))}</button>
    </form>
    <form class="panel" id="task-form">
      <h2 style="margin-top:0">${esc(t('admin.newTask'))}</h2>
      <label>${esc(t('admin.taskTitle'))}<input name="title" required maxlength="80"></label>
      <label>${esc(t('admin.taskDesc'))}<input name="description" maxlength="280"></label>
      <label>${esc(t('admin.emoji'))}<input name="emoji" maxlength="8" value="✅"></label>
      <label>${esc(t('admin.taskPoints'))}<input name="points" type="number" min="1" required></label>
      <label>${esc(t('admin.taskType'))}
        <select name="verifyType" id="task-verify-type">
          <option value="telegram">${esc(t('admin.taskTypeTelegram'))}</option>
          <option value="link">${esc(t('admin.taskTypeLink'))}</option>
        </select>
      </label>
      <div id="task-fields-telegram">
        <label>${esc(t('admin.chChatId'))}<input name="chatId" placeholder="@mychannel"></label>
        <label>${esc(t('admin.chLink'))}<input name="inviteUrl" placeholder="t.me/mychannel"></label>
        <p class="hint">${esc(t('admin.taskTelegramHint'))}</p>
      </div>
      <div id="task-fields-link" hidden>
        <label>${esc(t('admin.taskLinkUrl'))}<input name="targetUrl" placeholder="https://example.com"></label>
        <p class="hint">${esc(t('admin.taskLinkHint'))}</p>
      </div>
      <button class="btn" type="submit">${esc(t('admin.saveTask'))}</button>
    </form>
    <div class="section-title"><h2>${esc(t('admin.tasksList'))}</h2></div>
    <div class="stack">${state.adminTasks.map((task) => `
      <div class="ticket">
        <div class="meta">
          <strong>${esc(task.emoji)} ${esc(task.title)}</strong>
          <em>${esc(t('tasks.points', { n: task.points }))} · ${esc(task.verifyType === 'telegram' ? t('admin.taskTypeTelegram') : task.verifyType === 'link' ? t('admin.taskTypeLink') : '—')}</em>
        </div>
        <button class="ghost" type="button" data-hide-task="${task.id}">${esc(t('admin.hide'))}</button>
      </div>`).join('') || `<p class="empty">${esc(t('empty.adminTasks'))}</p>`}</div>
    <form class="panel" id="contest-form">
      <h2 style="margin-top:0">${esc(t('admin.newContest'))}</h2>
      <label>${esc(t('admin.name'))}<input name="title" required maxlength="80"></label>
      <label>${esc(t('admin.desc'))}<input name="description" maxlength="280"></label>
      <label>${esc(t('admin.emoji'))}<input name="emoji" maxlength="8" value="🎰"></label>
      <label>${esc(t('admin.contestPrize'))}<input name="prizeLabel" required maxlength="80" placeholder="50 نجمة"></label>
      <p class="hint">${esc(t('admin.contestChannel'))}</p>
      <label>${esc(t('admin.chTitle'))}<input name="channelTitle" required maxlength="80"></label>
      <label>${esc(t('admin.chChatId'))}<input name="channelChatId" required placeholder="@Cryptxaa"></label>
      <p class="hint">${esc(t('contests.channelIdHint'))}</p>
      <label>${esc(t('admin.chLink'))}<input name="channelInviteUrl" required placeholder="https://t.me/Cryptxaa"></label>
      <button class="ghost" type="button" id="validate-channel-btn">${esc(t('admin.validateChannel'))}</button>
      <button class="btn" type="submit">${esc(t('admin.saveContest'))}</button>
    </form>
    <div class="section-title"><h2>${esc(t('admin.contests'))}</h2></div>
    <div class="stack">${(state.adminContests || []).map((contest) => `
      <div class="ticket">
        <div class="meta">
          <strong>${esc(contest.emoji)} ${esc(contest.title)}</strong>
          <em>${esc(contest.prizeLabel)} · ${esc(t('admin.contestTickets', { n: contest.totalTickets || 0 }))}</em>
          ${contest.winnerName ? `<p class="hint">${esc(t('contests.winner', { name: contest.winnerName }))}</p>` : ''}
        </div>
        <div class="row-actions">
          ${contest.active ? `<button class="btn" type="button" data-draw-contest="${contest.id}">${esc(t('admin.drawWinner'))}</button>` : ''}
          <button class="ghost" type="button" data-hide-contest="${contest.id}">${esc(t('admin.hide'))}</button>
        </div>
      </div>`).join('') || `<p class="empty">${esc(t('empty.contests'))}</p>`}</div>
    <form class="panel" id="points-form" style="margin-top:12px">
      <h2 style="margin-top:0">${esc(t('admin.points'))}</h2>
      <label>${esc(t('admin.userId'))}<input name="userId" type="number" required value="${state.me?.id || ''}"></label>
      <label>${esc(t('admin.delta'))}<input name="delta" type="number" required placeholder="${esc(t('admin.deltaPh'))}"></label>
      <button class="btn" type="submit">${esc(t('admin.apply'))}</button>
    </form>
    <div class="section-title"><h2>${esc(t('admin.usdOrders'))}</h2></div>
    <div class="stack">${orders || `<p class="empty">${esc(t('empty.pendingOrders'))}</p>`}</div>
    <div class="section-title"><h2>${esc(t('admin.tickets'))}</h2></div>
    <div class="stack">${tickets || `<p class="empty">${esc(t('empty.tickets'))}</p>`}</div>
    <form class="panel" id="channel-form" style="margin-top:12px">
      <h2 style="margin-top:0">${esc(t('admin.channels'))}</h2>
      <p class="hint">${esc(t('admin.channelHint'))}</p>
      <label>${esc(t('admin.chTitle'))}<input name="title" required maxlength="80"></label>
      <label>${esc(t('admin.chChatId'))}<input name="chatId" required placeholder="@mychannel"></label>
      <label>${esc(t('admin.chLink'))}<input name="inviteUrl" required placeholder="https://t.me/..."></label>
      <button class="btn" type="submit">${esc(t('admin.chAdd'))}</button>
    </form>
    <div class="stack">${channelRows || `<p class="empty">${esc(t('admin.channels'))}</p>`}</div>
  `;
}

function currencyKindLabel(currency) {
  return t('admin.priceKind', {
    kind: currency === 'points' ? t('admin.kindPoints') : t('admin.kindUsd'),
  });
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
      note(result.already ? t('toast.checkinDone') : t('toast.checkinOk', { n: result.granted || state.checkinPoints }));
      haptic(result.already ? 'warning' : 'success');
      await refresh();
    } catch (error) {
      note(error.message);
    }
  });
  view.querySelectorAll('[data-buy]').forEach((button) => {
    button.addEventListener('click', () => startBuy(Number(button.dataset.buy)));
  });
  view.querySelector('#buy-form')?.addEventListener('submit', onBuySubmit);
  view.querySelector('[data-close-buy]')?.addEventListener('click', () => {
    state.buyModal = null;
    render();
  });
  view.querySelector('[data-copy]')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.referrals.link);
      note(t('toast.copied'));
    } catch {
      note(state.referrals.link);
    }
  });
  view.querySelector('[data-share]')?.addEventListener('click', () => {
    const link = state.referrals.link;
    const text = t('referrals.shareText');
    if (tg?.shareUrl) tg.shareUrl(link, text);
    else if (tg?.openTelegramLink) tg.openTelegramLink(link);
    else {
      const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
      window.open(url, '_blank', 'noopener');
    }
  });
  view.querySelector('#ticket-form')?.addEventListener('submit', onTicket);
  view.querySelector('#unlock-form')?.addEventListener('submit', onUnlock);
  view.querySelector('#contest-form')?.addEventListener('submit', onContestCreate);
  view.querySelectorAll('[data-enter-contest]').forEach((button) => {
    button.addEventListener('click', () => enterContest(Number(button.dataset.enterContest)));
  });
  view.querySelectorAll('[data-open-contest-channel]').forEach((button) => {
    button.addEventListener('click', () => openContestChannel(button.dataset.url));
  });
  view.querySelector('#validate-channel-btn')?.addEventListener('click', validateContestChannel);
  view.querySelectorAll('[data-copy-contest]').forEach((button) => {
    button.addEventListener('click', () => copyContestLink(Number(button.dataset.copyContest)));
  });
  view.querySelectorAll('[data-share-contest]').forEach((button) => {
    button.addEventListener('click', () => shareContestLink(Number(button.dataset.shareContest)));
  });
  view.querySelectorAll('[data-draw-contest]').forEach((button) => {
    button.addEventListener('click', () => drawContest(Number(button.dataset.drawContest)));
  });
  view.querySelectorAll('[data-hide-contest]').forEach((button) => {
    button.addEventListener('click', () => hideContest(Number(button.dataset.hideContest)));
  });
  view.querySelector('#points-form')?.addEventListener('submit', onPoints);
  view.querySelector('#user-search-form')?.addEventListener('submit', onUserSearch);
  view.querySelector('#points-quick-form')?.addEventListener('submit', onQuickPoints);
  view.querySelector('#loan-form')?.addEventListener('submit', onLoan);
  view.querySelector('#channel-form')?.addEventListener('submit', onChannelAdd);
  view.querySelector('#referral-reward-form')?.addEventListener('submit', onReferralSettings);
  view.querySelector('#checkin-settings-form')?.addEventListener('submit', onCheckinSettings);
  view.querySelector('#task-form')?.addEventListener('submit', onTaskCreate);
  view.querySelector('#task-verify-type')?.addEventListener('change', syncTaskTypeFields);
  syncTaskTypeFields();
  view.querySelectorAll('[data-open-task]').forEach((button) => {
    button.addEventListener('click', () => openTask(Number(button.dataset.openTask), button.dataset.url));
  });
  view.querySelectorAll('[data-claim-task]').forEach((button) => {
    button.addEventListener('click', () => claimTask(Number(button.dataset.claimTask)));
  });
  view.querySelectorAll('[data-hide-task]').forEach((button) => {
    button.addEventListener('click', () => hideTask(Number(button.dataset.hideTask)));
  });
  view.querySelector('[data-ban]')?.addEventListener('click', () => modBan(state.adminMember?.id, true));
  view.querySelector('[data-unban]')?.addEventListener('click', () => modBan(state.adminMember?.id, false));
  view.querySelectorAll('[data-drop-channel]').forEach((button) => {
    button.addEventListener('click', () => dropChannel(Number(button.dataset.dropChannel)));
  });
  view.querySelectorAll('[data-currency]').forEach((button) => {
    button.addEventListener('click', () => {
      state.currency = button.dataset.currency;
      const label = view.querySelector('#currency-label');
      if (label) label.textContent = currencyKindLabel(state.currency);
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
      note(t('toast.productHidden'));
      await refresh();
    });
  });
  view.querySelectorAll('[data-fulfill]').forEach((button) => {
    button.addEventListener('click', async () => {
      await call(`/api/admin/orders/${button.dataset.fulfill}`, {
        method: 'POST',
        body: { status: 'fulfilled' },
      });
      note(t('toast.orderDone'));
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
      note(t('toast.replySent'));
      await refresh();
    });
  });
  if (state.tab === 'admin' && state.user.isAdmin) {
    state.currency = state.editing?.currency || state.currency;
  }
}

function startBuy(productId) {
  const product = state.products.find((item) => item.id === productId);
  if (!product) return;
  if (product.orderPrompt) {
    state.buyModal = product;
    if (state.tab !== 'store') state.tab = 'store';
    render();
    return;
  }
  submitBuy(productId, '');
}

async function onBuySubmit(event) {
  event.preventDefault();
  const product = state.buyModal;
  if (!product) return;
  const message = String(new FormData(event.currentTarget).get('buyerMessage') || '').trim();
  await submitBuy(product.id, message);
}

async function submitBuy(productId, buyerMessage) {
  try {
    const result = await call('/api/orders', {
      method: 'POST',
      body: { productId, buyerMessage },
    });
    state.user = result.user;
    state.buyModal = null;
    note(result.order.buyerMessage ? t('toast.orderDetailsSent') : (result.order.currency === 'points' ? t('toast.boughtPoints') : t('toast.boughtUsd')));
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
    note(t('toast.ticketSent'));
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
    note(t('toast.adminHi'));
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
    orderPrompt: data.orderPrompt || '',
  };
  try {
    if (state.editing) {
      await call(`/api/products/${state.editing.id}`, { method: 'PATCH', body });
    } else {
      await call('/api/products', { method: 'POST', body });
    }
    state.editing = null;
    note(t('toast.productSaved'));
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

async function onUserSearch(event) {
  event.preventDefault();
  const q = new FormData(event.currentTarget).get('q');
  try {
    const data = await call(`/api/admin/users?q=${encodeURIComponent(String(q))}`);
    state.adminMember = data.user;
    state.adminReferrals = data.referrals;
    note(t('toast.userFound'));
    render();
  } catch (error) {
    note(error.message);
  }
}

async function modBan(userId, ban) {
  if (!userId) return;
  try {
    await call(`/api/admin/users/${userId}/${ban ? 'ban' : 'unban'}`, { method: 'POST', body: {} });
    note(ban ? t('toast.banned') : t('toast.unbanned'));
    const data = await call(`/api/admin/users?q=${userId}`);
    state.adminMember = data.user;
    state.adminReferrals = data.referrals;
    render();
  } catch (error) {
    note(error.message);
  }
}

async function onQuickPoints(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submitter = event.submitter;
  const mode = submitter?.dataset?.pointsMode;
  const data = new FormData(form);
  const amount = Number(data.get('amount'));
  const userId = Number(data.get('userId'));
  const delta = mode === 'remove' ? -Math.abs(amount) : Math.abs(amount);
  try {
    await call('/api/admin/points', { method: 'POST', body: { userId, delta } });
    note(t('toast.pointsUpdated'));
    const lookup = await call(`/api/admin/users?q=${userId}`);
    state.adminMember = lookup.user;
    state.adminReferrals = lookup.referrals;
    render();
  } catch (error) {
    note(error.message);
  }
}

async function onLoan(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const mode = event.submitter?.dataset?.loan;
  const data = new FormData(form);
  try {
    await call('/api/admin/loan', {
      method: 'POST',
      body: {
        userId: Number(data.get('userId')),
        amount: Number(data.get('amount')),
        mode,
      },
    });
    note(t('toast.loanDone'));
    const lookup = await call(`/api/admin/users?q=${data.get('userId')}`);
    state.adminMember = lookup.user;
    state.adminReferrals = lookup.referrals;
    render();
  } catch (error) {
    note(error.message);
  }
}

async function onCheckinSettings(event) {
  event.preventDefault();
  const points = Number(new FormData(event.currentTarget).get('points'));
  try {
    const result = await call('/api/admin/settings/checkin', {
      method: 'POST',
      body: { points },
    });
    state.checkinPoints = result.checkinPoints;
    note(t('toast.checkinSettingsSaved'));
    render();
  } catch (error) {
    note(error.message);
  }
}

function syncTaskTypeFields() {
  const select = document.querySelector('#task-verify-type');
  const tgFields = document.querySelector('#task-fields-telegram');
  const linkFields = document.querySelector('#task-fields-link');
  if (!select || !tgFields || !linkFields) return;
  const link = select.value === 'link';
  tgFields.hidden = link;
  linkFields.hidden = !link;
  tgFields.querySelectorAll('input').forEach((input) => { input.required = !link; });
  const target = linkFields.querySelector('input[name="targetUrl"]');
  if (target) target.required = link;
}

async function openTask(taskId, url) {
  const task = state.tasks.find((item) => item.id === taskId);
  try {
    if (task?.verifyType === 'link') {
      await call(`/api/tasks/${taskId}/visit`, { method: 'POST', body: {} });
    }
    if (url) {
      if (tg?.openTelegramLink && /t\.me|telegram\.me/i.test(url)) tg.openTelegramLink(url);
      else if (tg?.openLink) tg.openLink(url);
      else window.open(url, '_blank', 'noopener');
    }
    note(t('toast.taskOpened'));
  } catch (error) {
    note(error.message);
  }
}

async function claimTask(taskId) {
  try {
    const result = await call(`/api/tasks/${taskId}/claim`, { method: 'POST', body: {} });
    state.user = result.user;
    note(t('toast.taskClaimed', { n: result.task.points }));
    haptic('success');
    await refresh();
  } catch (error) {
    note(error.message);
    haptic('error');
  }
}

async function onTaskCreate(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  const verifyType = data.verifyType === 'link' ? 'link' : 'telegram';
  const body = {
    title: data.title,
    description: data.description,
    emoji: data.emoji,
    points: Number(data.points),
    verifyType,
  };
  if (verifyType === 'telegram') {
    body.chatId = data.chatId;
    body.inviteUrl = data.inviteUrl;
  } else {
    body.targetUrl = data.targetUrl;
  }
  try {
    await call('/api/admin/tasks', {
      method: 'POST',
      body,
    });
    event.currentTarget.reset();
    note(t('toast.taskSaved'));
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

async function hideTask(id) {
  try {
    await call(`/api/admin/tasks/${id}`, { method: 'DELETE' });
    note(t('toast.taskHidden'));
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

async function onReferralSettings(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    const result = await call('/api/admin/settings/referrals', {
      method: 'POST',
      body: { inviter: Number(data.inviter), invitee: Number(data.invitee) },
    });
    state.referralReward = result.referralReward;
    note(t('toast.refRewardsSaved'));
    render();
  } catch (error) {
    note(error.message);
  }
}

function normalizeChannelForm(data) {
  let inviteUrl = String(data.inviteUrl || '').trim();
  if (inviteUrl && !/^https?:\/\//i.test(inviteUrl)) {
    if (/^(t\.me|telegram\.me)\//i.test(inviteUrl)) inviteUrl = `https://${inviteUrl}`;
    else if (inviteUrl.startsWith('@')) inviteUrl = `https://t.me/${inviteUrl.slice(1)}`;
    else inviteUrl = `https://t.me/${inviteUrl.replace(/^\/+/, '')}`;
  }
  let chatId = String(data.chatId || '').trim();
  if (chatId && !chatId.startsWith('@') && !/^-?\d+$/.test(chatId)) chatId = `@${chatId.replace(/^@/, '')}`;
  return { title: String(data.title || '').trim(), chatId, inviteUrl };
}

async function onChannelAdd(event) {
  event.preventDefault();
  const raw = Object.fromEntries(new FormData(event.currentTarget).entries());
  const data = normalizeChannelForm(raw);
  if (!data.title || !data.inviteUrl) {
    note(t('errors.invalid_channel'));
    return;
  }
  try {
    await call('/api/admin/channels', { method: 'POST', body: data });
    note(t('toast.channelAdded'));
    event.currentTarget.reset();
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

async function dropChannel(id) {
  try {
    await call(`/api/admin/channels/${id}`, { method: 'DELETE' });
    note(t('toast.channelRemoved'));
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

function contestById(id) {
  return state.contests.find((item) => item.id === id)
    || (state.adminContests || []).find((item) => item.id === id);
}

function openContestChannel(url) {
  const link = String(url || '').trim();
  if (!link) return;
  try {
    if (tg?.openTelegramLink) tg.openTelegramLink(link);
    else if (tg?.openLink) tg.openLink(link);
    else window.open(link, '_blank', 'noopener');
  } catch {
    window.open(link, '_blank', 'noopener');
  }
  note(t('toast.contestOpenedChannel'));
  haptic('selection');
}

async function enterContest(id) {
  try {
    const result = await call(`/api/contests/${id}/enter`, { method: 'POST', body: {} });
    note(result.alreadyEntered
      ? t('toast.contestAlready')
      : t('toast.contestEntered', { n: result.tickets }));
    haptic(result.alreadyEntered ? 'warning' : 'success');
    await refresh();
  } catch (error) {
    const msg = error.data?.message || error.message;
    note(msg);
    if (error.data?.step === 'join_first' && error.data?.inviteUrl) {
      openContestChannel(error.data.inviteUrl);
    }
    haptic('error');
  }
}

async function validateContestChannel() {
  const input = view.querySelector('#contest-form input[name="channelChatId"]');
  if (!input?.value?.trim()) {
    note(t('contests.channelIdHint'));
    return;
  }
  try {
    const result = await call('/api/admin/contests/validate-channel', {
      method: 'POST',
      body: { channelChatId: input.value.trim() },
    });
    if (input && result.normalizedChatId) input.value = result.normalizedChatId;
    note(result.message || t('toast.channelOk'));
  } catch (error) {
    note(error.data?.message || error.message);
    if (error.data?.normalizedChatId && input) input.value = error.data.normalizedChatId;
  }
}

async function copyContestLink(id) {
  const contest = contestById(id);
  if (!contest?.referralLink) {
    note(t('contests.needTelegram'));
    return;
  }
  try {
    await navigator.clipboard.writeText(contest.referralLink);
    note(t('toast.contestCopied'));
  } catch {
    note(contest.referralLink);
  }
}

async function shareContestLink(id) {
  const contest = contestById(id);
  if (!contest?.referralLink) {
    note(t('contests.needTelegram'));
    return;
  }
  const text = t('contests.referralHint');
  if (tg?.shareUrl) tg.shareUrl(contest.referralLink, text);
  else if (tg?.openTelegramLink) tg.openTelegramLink(contest.referralLink);
  else {
    const url = `https://t.me/share/url?url=${encodeURIComponent(contest.referralLink)}&text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener');
  }
}

async function onContestCreate(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    await call('/api/admin/contests', {
      method: 'POST',
      body: {
        title: data.title,
        description: data.description,
        emoji: data.emoji,
        prizeLabel: data.prizeLabel,
        channelTitle: data.channelTitle,
        channelChatId: data.channelChatId,
        channelInviteUrl: data.channelInviteUrl,
      },
    });
    event.currentTarget.reset();
    note(t('toast.contestSaved'));
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

async function drawContest(id) {
  try {
    const result = await call(`/api/admin/contests/${id}/draw`, { method: 'POST', body: {} });
    note(t('toast.contestDrawn', { name: result.winner.name }));
    haptic('success');
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

async function hideContest(id) {
  try {
    await call(`/api/admin/contests/${id}`, { method: 'DELETE' });
    note(t('toast.contestSaved'));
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
    note(t('toast.pointsUpdated'));
    await refresh();
  } catch (error) {
    note(error.message);
  }
}

function priceText(item) {
  if (item.currency === 'usd') return `$${Number(item.price)}`;
  return t('price.points', { n: Number(item.price) });
}

function statusLabel(status) {
  return t(`status.${status}`) || status;
}

function ticketStatus(status) {
  return t(`ticket.${status}`) || status;
}

async function call(path, { method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'accept-language': getLang() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error ? t(`errors.${data.error}`) : (data.message || t('errors.generic')));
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