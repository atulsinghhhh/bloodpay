import { h, setKids, clear, icon, badge, providerName, money, parseMinor, minorText, fmtTime, initials, toast, confirmBox, newKey, STATUS, memoText } from './util.js';
import * as api from './api.js';
import { hooks } from './bus.js';
import { openDrawer, refreshDrawer, closeDrawer, drawerId } from './drawer.js';

let root = null, all = [], filter = 'all', query = '', provider = 'all', shown = 100, attempt = null, loadErr = null;
const FILTERS = [['all', 'All'], ['captured', 'Captured'], ['authorized', 'Authorized'], ['pending', 'Pending'], ['created', 'Created'], ['failed', 'Failed'], ['partially_refunded', 'Partially refunded'], ['refunded', 'Refunded'], ['cancelled', 'Cancelled']];

export function paymentsTable(list, compactMode) {
  if (!list.length) return h('div', { class: 'empty' }, 'No payments match these filters.');
  const rows = list.map(p => {
    const who = p.customer_name || p.reference || p.id;
    const sub = p.customer_email || (p.customer_name ? p.reference : '');
    const open = () => { location.hash = '#/payments/' + encodeURIComponent(p.id); };
    return h('tr', { class: 'click' + (drawerId() === p.id ? ' sel' : ''), tabindex: 0, 'data-pay': p.id, on: { click: open, keydown: e => { if (e.key === 'Enter') open(); } } },
      h('td', { 'data-l': 'Payment' }, h('span', { class: 'mono' }, p.id)),
      h('td', { 'data-l': 'Customer' }, h('div', { class: 'cust' }, h('span', { class: 'av' }, initials(p.customer_name || '#')), h('div', {}, h('div', { class: 'nm' }, who), compactMode || !sub ? null : h('div', { class: 'e' }, sub)))),
      h('td', { class: 'amt', 'data-l': 'Amount' }, money(p.amount, p.currency)),
      compactMode ? null : h('td', { 'data-l': 'Method' }, p.method),
      compactMode ? null : h('td', { 'data-l': 'Provider' }, providerName(p.provider)),
      h('td', { 'data-l': 'Status' }, badge(p.state)),
      h('td', { class: 'muted', 'data-l': 'Created' }, fmtTime(p.created_at)));
  });
  return h('table', { class: 'cards' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Payment'), h('th', {}, 'Customer'), h('th', { class: 'r' }, 'Amount'), compactMode ? null : h('th', {}, 'Method'), compactMode ? null : h('th', {}, 'Provider'), h('th', {}, 'Status'), h('th', {}, 'Created'))),
    h('tbody', {}, rows));
}

export async function mount(el, params, sub) {
  root = el; shown = 100;
  el.appendChild(h('div', { class: 'phead' },
    h('div', {}, h('h1', {}, 'Payments'), h('div', { class: 'desc' }, 'Every payment and its state. Select a row to see the timeline, refunds, ledger entries and events.')),
    h('div', { class: 'acts' }, h('a', { class: 'btn primary', href: '#/checkout' }, icon('checkout'), 'New test payment'))));
  el.appendChild(h('div', { class: 'toolbar' },
    h('div', { class: 'search' }, icon('search'), h('input', { id: 'search', placeholder: 'Search id, customer, reference…  ( / )', 'aria-label': 'Search payments', value: query, on: { input: e => { query = e.target.value; paintList(); } } })),
    h('select', { class: 'sel', id: 'provSel', 'aria-label': 'Provider', on: { change: e => { provider = e.target.value; paintList(); } } })));
  el.appendChild(h('div', { class: 'chips', id: 'chips', role: 'group', 'aria-label': 'Filter by state' }));
  el.appendChild(h('div', { class: 'panel' }, h('div', { class: 'tw', id: 'payTable' }, h('div', { class: 'skeleton' })), h('div', { class: 'tfoot', id: 'payFoot' })));
  await refresh();
  if (sub) await onSub(sub);
}
export function unmount() { root = null; }

export async function onSub(sub) {
  if (!sub) { closeDrawer(); return; }
  await openPayment(decodeURIComponent(sub));
}

export async function refresh() {
  if (!root) return;
  try { all = await api.getAll('/payments', 2000); loadErr = null; } catch (e) { loadErr = e; if (e instanceof api.ApiFail && e.status === 401) throw e; }
  paintList();
  if (drawerId()) { try { await renderDrawer(drawerId(), true); } catch (e) { /* keep what is shown */ } }
}

function matches(p) {
  const q = query.trim().toLowerCase();
  return (filter === 'all' || p.state === filter) && (provider === 'all' || p.provider === provider) &&
    (!q || [p.id, p.provider_id, p.reference, p.customer_name, p.customer_email, p.method].join(' ').toLowerCase().includes(q));
}
function paintList() {
  if (!root) return;
  const sel = root.querySelector('#provSel');
  const provs = [...new Set(all.map(p => p.provider))].sort();
  setKids(sel, h('option', { value: 'all' }, 'All providers'), provs.map(p => h('option', { value: p, selected: p === provider }, providerName(p))));
  setKids(root.querySelector('#chips'), FILTERS.map(([k, l]) => {
    const n = k === 'all' ? all.length : all.filter(p => p.state === k).length;
    return h('button', { type: 'button', class: 'chip' + (filter === k ? ' on' : ''), 'aria-pressed': filter === k ? 'true' : 'false', on: { click: () => { filter = k; shown = 100; paintList(); } } }, l, h('span', { class: 'c' }, String(n)));
  }));
  const list = all.filter(matches).sort((a, b) => b.created_at - a.created_at);
  const box = root.querySelector('#payTable');
  if (loadErr) setKids(box, h('div', { class: 'errbox' }, api.describe(loadErr)), h('div', { class: 'row-actions' }, h('button', { class: 'btn', type: 'button', on: { click: refresh } }, 'Try again')));
  else if (!all.length) setKids(box, h('div', { class: 'empty' }, 'No payments yet. Create one in the demo shop, with the simulator, or through the API.'));
  else setKids(box, paymentsTable(list.slice(0, shown), false));
  setKids(root.querySelector('#payFoot'), h('span', {}, 'Showing ' + Math.min(shown, list.length) + ' of ' + list.length + ' payments'),
    list.length > shown ? h('button', { class: 'btn sm', type: 'button', on: { click: () => { shown += 100; paintList(); } } }, 'Show more') : null);
}

// ---- the detail drawer -------------------------------------------------------------------------------------------
async function openPayment(id) {
  if (drawerId() === id) return;
  attempt = null;
  const p = all.find(x => x.id === id) || await api.get('/payments/' + encodeURIComponent(id));
  const body = await loadParts(p);
  openDrawer(id, 'drawerTitle', () => buildDrawer(p, body), () => { attempt = null; if (location.hash.startsWith('#/payments/')) history.replaceState(null, '', '#/payments'); if (root) paintList(); });
  if (root) paintList();
}
async function loadParts(p) {
  const [tl, led] = await Promise.all([api.get('/payments/' + encodeURIComponent(p.id) + '/timeline'), api.get('/payments/' + encodeURIComponent(p.id) + '/ledger')]);
  return { tl: tl.data, led: led.data };
}
async function renderDrawer(id, live) {
  const p = all.find(x => x.id === id); if (!p) return;
  const body = await loadParts(p);
  refreshDrawer(() => buildDrawer(p, body));
}

function buildDrawer(p, parts) {
  const demo = api.session.me && api.session.me.demo;
  const canRefund = (p.state === 'captured' || p.state === 'partially_refunded') && p.refundable > 0;
  const canCapture = p.state === 'authorized';
  const canCancel = ['created', 'pending', 'authorized'].includes(p.state);
  const ldgTable = parts.led.length === 0 ? null : parts.led.map(tx => h('div', { class: 'sec-sub' },
    h('table', { class: 'mini ldg' }, h('thead', {}, h('tr', {}, h('th', {}, 'Account'), h('th', { class: 'r' }, 'Debit'), h('th', { class: 'r' }, 'Credit'))),
      h('tbody', {}, tx.entries.map(e => h('tr', {}, h('td', { class: 'mono' }, e.account), h('td', { class: 'r num dr' }, e.amount > 0 ? money(e.amount, p.currency) : ''), h('td', { class: 'r num cr' }, e.amount < 0 ? money(-e.amount, p.currency) : ''))))),
    h('div', { class: 'muted small' }, 'Transaction ' + tx.id + ' · ' + memoText(tx.memo))));
  const evCount = parts.tl.filter(i => i.kind === 'event').length;
  return h('div', { class: 'drawer-in' },
    h('div', { class: 'dh' },
      h('div', {}, h('div', { class: 'pills' }, h('span', { class: 'pill test' }, h('span', { class: 'dot' }), 'Test mode'), demo ? h('span', { class: 'pill example' }, 'Demo data') : null),
        h('div', { class: 'mono did', id: 'drawerTitle' }, p.id), h('div', { class: 'big-amt' }, money(p.amount, p.currency)), h('div', { class: 'dstat' }, badge(p.state))),
      h('button', { class: 'x', type: 'button', 'aria-label': 'Close', id: 'closeDrawer', on: { click: () => { history.replaceState(null, '', '#/payments'); closeDrawer(); } } }, icon('x'))),
    h('div', { class: 'db' },
      h('dl', { class: 'kv' },
        h('dt', {}, 'Customer'), h('dd', {}, p.customer_name || '—', p.customer_email ? h('span', { class: 'muted' }, ' · ' + p.customer_email) : null),
        h('dt', {}, 'Method'), h('dd', {}, p.method),
        h('dt', {}, 'Provider'), h('dd', {}, providerName(p.provider) + ' · test mode'),
        h('dt', {}, 'Reference'), h('dd', { class: 'mono' }, p.reference),
        h('dt', {}, 'Provider id'), h('dd', { class: 'mono' }, p.provider_id || '—'),
        h('dt', {}, 'Created'), h('dd', {}, fmtTime(p.created_at)),
        p.description ? [h('dt', {}, 'Description'), h('dd', {}, p.description)] : null,
        p.refunded ? [h('dt', {}, 'Refunded'), h('dd', {}, money(p.refunded, p.currency), h('span', { class: 'muted' }, ' · ' + money(p.refundable, p.currency) + ' left'))] : null,
        p.late_success ? [h('dt', {}, 'Note'), h('dd', {}, 'A late success: the provider confirmed after it had failed.')] : null,
        p.paid_twice ? [h('dt', {}, 'Note'), h('dd', {}, 'The customer paid twice: one payment must be refunded.')] : null),
      h('div', { class: 'sec' }, h('h3', {}, 'Timeline'),
        parts.tl.length === 0 ? h('div', { class: 'muted' }, 'Nothing has happened yet.') :
          h('ul', { class: 'timeline' }, parts.tl.map(i => h('li', { class: i.tone === 'ok' ? 'ok' : i.tone === 'bad' ? 'bad' : i.tone === 'cur' ? 'cur' : '' },
            h('div', {}, h('b', {}, i.title)), h('div', { class: 'muted small2' }, i.detail), h('div', { class: 't' }, fmtTime(i.at)))))),
      h('div', { class: 'sec' }, h('h3', {}, 'Ledger entries'), ldgTable || h('div', { class: 'muted' }, 'Nothing posted yet: money is posted when the provider confirms the capture.'),
        h('div', { class: 'row-actions sec-sub' }, h('a', { class: 'btn sm', href: '#/ledger?payment=' + encodeURIComponent(p.id) }, 'Open in ledger'), h('a', { class: 'btn sm', href: '#/events?payment=' + encodeURIComponent(p.id) }, 'Events (' + evCount + ')'))),
      canRefund ? h('div', { class: 'sec', id: 'refundBox' }, h('h3', {}, 'Refund'),
        h('div', { class: 'refund-row' }, h('label', { class: 'muted', for: 'refundAmt' }, '₹'),
          h('input', { class: 'inp num', id: 'refundAmt', inputmode: 'decimal', value: minorText(p.refundable), 'aria-label': 'Refund amount', 'aria-describedby': 'refundHelp' }),
          h('button', { class: 'btn danger', type: 'button', id: 'doRefund', on: { click: () => doRefund(p) } }, 'Refund…')),
        h('div', { class: 'muted small', id: 'refundHelp' }, 'Up to ' + money(p.refundable, p.currency) + '. Partial refunds are fine. Refunds never exceed what was captured.'),
        h('div', { class: 'err-inline', id: 'refundErr', role: 'alert' })) : null),
    h('div', { class: 'df' },
      canCapture ? h('button', { class: 'btn primary', type: 'button', id: 'doCapture', on: { click: () => doChange(p, 'capture', 'Capture ' + money(p.authorized || p.amount, p.currency) + '?') } }, 'Capture ' + money(p.authorized || p.amount, p.currency)) : null,
      canCancel ? h('button', { class: 'btn danger', type: 'button', id: 'doCancel', on: { click: () => doChange(p, 'cancel', 'Cancel this payment?') } }, 'Cancel payment') : null,
      h('button', { class: 'btn', type: 'button', on: { click: () => { history.replaceState(null, '', '#/payments'); closeDrawer(); } } }, 'Close')));
}

let refundBusy = false;
async function doRefund(p) {
  if (refundBusy) return;
  refundBusy = true;
  try { await doRefundInner(p); } finally { refundBusy = false; }
}
async function doRefundInner(p) {
  const err = document.getElementById('refundErr'); err.textContent = '';
  const btn = document.getElementById('doRefund');
  const minor = parseMinor(document.getElementById('refundAmt').value);
  if (minor === null || minor <= 0) { err.textContent = 'Enter an amount like 250.00'; return; }
  if (minor > p.refundable) { err.textContent = 'Refunds never exceed the captured amount. The most you can refund is ' + money(p.refundable, p.currency) + '.'; return; }
  const full = minor === p.refundable;
  const yes = await confirmBox('Refund ' + money(minor, p.currency) + '?',
    [(full ? 'This refunds everything that is left of ' : 'This is a partial refund of ') + money(p.amount, p.currency) + ' to the customer.', 'It is posted to the ledger when the provider confirms, and it cannot be undone.'], 'Refund ' + money(minor, p.currency));
  if (!yes) return;
  // ONE idempotency key per attempt: pressing again (or a double click) with the same amount sends the SAME key
  if (!attempt || attempt.amount !== minor || attempt.payment !== p.id) attempt = { key: newKey(), amount: minor, payment: p.id };
  btn.disabled = true;
  try {
    await api.post('/payments/' + encodeURIComponent(p.id) + '/refunds', { amount: minor }, { 'Idempotency-Key': attempt.key });
    attempt = null;
    toast('Refund of ' + money(minor, p.currency) + ' sent. It shows as refunded when the provider confirms.');
    hooks.changed();
  } catch (e) {
    if (e instanceof api.ApiFail && e.status === 401) { hooks.showError(root, e); return; }
    err.textContent = api.describe(e);
    if (e instanceof api.ApiFail && e.status !== 0 && e.status < 500 && e.status !== 409) attempt = null; // a definite refusal: a new attempt gets a new key
  } finally { btn.disabled = false; }
}
let changeAttempt = null;
let changeBusy = false;
async function doChange(p, kind, question) {
  if (changeBusy) return; // a second click while the first is open or in flight does nothing
  changeBusy = true;
  const btn = document.getElementById(kind === 'capture' ? 'doCapture' : 'doCancel');
  try {
    const yes = await confirmBox(question, ['This calls the provider in test mode.'], kind === 'capture' ? 'Capture' : 'Cancel payment');
    if (!yes) return;
    // ONE idempotency key per attempt: after a network error the same attempt sends the SAME key
    if (!changeAttempt || changeAttempt.payment !== p.id || changeAttempt.kind !== kind) changeAttempt = { payment: p.id, kind, key: newKey() };
    if (btn) btn.disabled = true;
    try {
      await api.post('/payments/' + encodeURIComponent(p.id) + '/' + kind, {}, { 'Idempotency-Key': changeAttempt.key });
      changeAttempt = null;
      toast(kind === 'capture' ? 'Capture sent.' : 'Cancel sent.');
      hooks.changed();
    } catch (e) {
      if (e instanceof api.ApiFail && e.status === 401) { hooks.showError(root, e); return; }
      if (e instanceof api.ApiFail && e.status !== 0 && e.status < 500 && e.status !== 409) changeAttempt = null;
      toast(api.describe(e));
    } finally { if (btn) btn.disabled = false; }
  } finally { changeBusy = false; }
}
