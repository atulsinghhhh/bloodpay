import { h, setKids, clear, icon, badge, money, fmtTime, memoText } from './util.js';
import * as api from './api.js';

let root = null, accounts = [], totals = [], txs = [], more = null, accountId = '', payment = '', open = new Set(), loadErr = null;

const KIND = { asset: 'Asset', income: 'Income', contra: 'Contra', expense: 'Expense', liability: 'Liability' };
const accName = code => { const p = String(code).split(':'); return (KIND[p[0]] || p[0]) + ' · ' + p.slice(1).join(' ').replace(/_/g, ' '); };
/** Show a balance on the account's NORMAL side (debit accounts positive when they hold debits, credit accounts likewise). */
const shown = a => a.normal === 'credit' ? -a.balance : a.balance;

export async function mount(el, params) {
  root = el; accountId = params.account || ''; payment = params.payment || ''; open = new Set(); more = null;
  el.appendChild(h('div', { class: 'phead' },
    h('div', {}, h('h1', {}, 'Ledger'), h('div', { class: 'desc' }, 'Double-entry accounts and every transaction. The books must always balance: debits equal credits.')),
    h('div', { class: 'acts', id: 'balanced' })));
  el.appendChild(h('div', { class: 'acct-grid', id: 'accts' }));
  el.appendChild(h('div', { id: 'filterNote' }));
  el.appendChild(h('div', { class: 'panel' }, h('div', { class: 'tw', id: 'txTable' }, h('div', { class: 'skeleton' })), h('div', { class: 'tfoot', id: 'txFoot' })));
  await refresh();
}
export function unmount() { root = null; }

function qs(extra) {
  const p = []; if (accountId) p.push('account=' + encodeURIComponent(accountId)); if (payment) p.push('payment=' + encodeURIComponent(payment));
  return '/ledger/transactions?limit=50' + (p.length ? '&' + p.join('&') : '') + (extra || '');
}

export async function refresh() {
  if (!root) return;
  try {
    const [acc, tb, tx] = await Promise.all([api.getAll('/ledger/accounts'), api.get('/ledger/trial-balance'), api.get(qs())]);
    accounts = acc; totals = tb.totals; txs = tx.data; more = tx.has_more ? tx.next_cursor : null; loadErr = null;
  } catch (e) { loadErr = e; if (e instanceof api.ApiFail && e.status === 401) throw e; }
  paint();
}
async function loadMore() {
  if (!more) return;
  try { const r = await api.get(qs('&cursor=' + encodeURIComponent(more))); txs = txs.concat(r.data); more = r.has_more ? r.next_cursor : null; paint(); }
  catch (e) { loadErr = e; paint(); }
}

function paint() {
  if (!root) return;
  const ok = totals.every(t => t.sum_of_balances === 0);
  setKids(root.querySelector('#balanced'), h('span', { class: 'badge ' + (ok ? 'ok' : 'bad') }, ok ? 'Balanced · debits = credits' : 'NOT balanced'));
  setKids(root.querySelector('#accts'), accounts.length === 0 ? h('div', { class: 'empty' }, 'No accounts yet.') : accounts.map(a =>
    h('button', { type: 'button', class: 'acct' + (String(a.id) === accountId ? ' on' : ''), 'aria-pressed': String(a.id) === accountId ? 'true' : 'false', on: { click: () => { accountId = String(a.id) === accountId ? '' : String(a.id); open = new Set(); refresh(); } } },
      h('div', { class: 'code' }, a.code), h('div', { class: 'nm' }, accName(a.code)), h('div', { class: 'bal' }, money(shown(a), a.currency)), h('div', { class: 'ty' }, a.normal + ' account · ' + a.currency))));
  const acct = accounts.find(a => String(a.id) === accountId);
  setKids(root.querySelector('#filterNote'), (accountId || payment) ? h('div', { class: 'toolbar' },
    h('span', { class: 'muted' }, 'Showing transactions' + (acct ? ' touching ' + acct.code : '') + (payment ? ' for payment ' + payment : '')),
    h('button', { class: 'btn sm', type: 'button', on: { click: () => { accountId = ''; payment = ''; history.replaceState(null, '', '#/ledger'); refresh(); } } }, 'Clear filter')) : null);
  const box = root.querySelector('#txTable');
  if (loadErr) setKids(box, h('div', { class: 'errbox' }, api.describe(loadErr)), h('div', { class: 'row-actions' }, h('button', { class: 'btn', type: 'button', on: { click: refresh } }, 'Try again')));
  else if (!txs.length) setKids(box, h('div', { class: 'empty' }, 'No transactions yet. Money is posted when a provider confirms a capture, refund or lost dispute.'));
  else setKids(box, h('table', { class: 'cards' }, h('thead', {}, h('tr', {}, h('th', {}, 'Transaction'), h('th', {}, 'Memo'), h('th', { class: 'r' }, 'Amount'), h('th', {}, 'State'), h('th', {}, 'Time'))),
    h('tbody', {}, txs.map(t => txRows(t)))));
  setKids(root.querySelector('#txFoot'), h('span', {}, txs.length + ' transactions shown'), more ? h('button', { class: 'btn sm', type: 'button', on: { click: loadMore } }, 'Load older') : null);
}
function txRows(t) {
  const isOpen = open.has(t.id);
  const amount = t.entries.filter(e => e.amount > 0).reduce((a, e) => a + e.amount, 0);
  const cur = (accounts.find(a => a.id === (t.entries[0] || {}).account_id) || {}).currency || 'INR';
  const toggle = () => { if (isOpen) open.delete(t.id); else open.add(t.id); paint(); };
  const row = h('tr', { class: 'click' + (isOpen ? ' open' : ''), tabindex: 0, 'aria-expanded': isOpen ? 'true' : 'false', on: { click: toggle, keydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } } } },
    h('td', { 'data-l': 'Transaction' }, h('span', { class: 'caret' }, '▸ '), h('span', { class: 'mono' }, '#' + t.id)),
    h('td', { 'data-l': 'Memo' }, memoText(t.memo)),
    h('td', { class: 'amt', 'data-l': 'Amount' }, money(amount, cur)),
    h('td', { 'data-l': 'State' }, t.reversed ? badge('reversed', { reversed: ['Reversed', 'neutral'] }) : t.is_reversal ? badge('reversal', { reversal: ['Reversal', 'info'] }) : badge('posted', { posted: ['Posted', 'ok'] })),
    h('td', { class: 'muted', 'data-l': 'Time' }, fmtTime(t.at)));
  if (!isOpen) return row;
  const bal = t.entries.reduce((a, e) => a + e.amount, 0) === 0;
  return [row, h('tr', { class: 'entries' }, h('td', { colspan: 5 }, h('div', { class: 'entries' }, h('table', { class: 'mini' }, h('thead', {}, h('tr', {}, h('th', {}, 'Account'), h('th', { class: 'r' }, 'Debit'), h('th', { class: 'r' }, 'Credit'))),
    h('tbody', {}, t.entries.map(e => h('tr', {}, h('td', { class: 'mono' }, e.account), h('td', { class: 'r num dr' }, e.amount > 0 ? money(e.amount, cur) : ''), h('td', { class: 'r num cr' }, e.amount < 0 ? money(-e.amount, cur) : ''))))),
    h('div', { class: 'muted small' }, bal ? 'Debits equal credits.' : 'Does not balance!')))) ];
}
