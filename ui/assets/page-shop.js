import { h, svg, setKids, icon, badge, money, newKey, toast } from './util.js';
import * as api from './api.js';
import { hooks } from './bus.js';

let root = null, products = [], qty = {}, method = 'upi', step = 'pay', order = null, placing = false, attempt = null, poll = null, loadErr = null, custName = '', custEmail = '';

// Decorative art as data (elements, not markup).
const ART = {
  cup: [['path', { d: 'M8 14h20v9a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8z' }], ['path', { d: 'M28 17h3a3 3 0 0 1 0 6h-3' }], ['path', { d: 'M14 9c0-2 2-2 2-4M20 9c0-2 2-2 2-4' }]],
  bowl: [['path', { d: 'M6 16h28a14 14 0 0 1-28 0z' }], ['path', { d: 'M14 34h12' }]],
  vase: [['path', { d: 'M16 6h8M17 6v6c-6 4-7 8-7 12a10 10 0 0 0 20 0c0-4-1-8-7-12V6' }]],
  plate: [['circle', { cx: 20, cy: 20, r: 14 }], ['circle', { cx: 20, cy: 20, r: 8 }]],
  lamp: [['path', { d: 'M12 14h16l4 10H8z' }], ['path', { d: 'M20 24v8M14 34h12' }]],
  tray: [['rect', { x: 5, y: 14, width: 30, height: 14, rx: 3 }], ['path', { d: 'M10 14v-3h20v3' }]],
};
function art(key) {
  const s = svg('svg', { viewBox: '0 0 40 40', fill: 'none', stroke: '#F2EDED', 'stroke-width': 1.8 });
  for (const [t, a] of ART[key] || ART.bowl) s.appendChild(svg(t, a));
  return s;
}
function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
/** A decorative QR-LIKE pattern. It encodes nothing and holds no UPI link. */
function fakeQR(seedStr) {
  const N = 29; let hh = 2166136261; for (const c of seedStr) { hh ^= c.charCodeAt(0); hh = Math.imul(hh, 16777619); }
  const rnd = mulberry(hh); const m = Array.from({ length: N }, () => Array(N).fill(0));
  const finder = (r, c) => { for (let i = -1; i <= 7; i++) for (let j = -1; j <= 7; j++) { const rr = r + i, cc = c + j; if (rr < 0 || cc < 0 || rr >= N || cc >= N) continue; const edge = i === 0 || i === 6 || j === 0 || j === 6, core = i >= 2 && i <= 4 && j >= 2 && j <= 4; const inside = i >= 0 && i <= 6 && j >= 0 && j <= 6; m[rr][cc] = inside && (edge || core) ? 1 : 0; m[rr][cc] |= 2; } };
  finder(0, 0); finder(0, N - 7); finder(N - 7, 0);
  for (let i = 8; i < N - 8; i++) { m[6][i] = (i % 2 === 0 ? 1 : 0) | 2; m[i][6] = (i % 2 === 0 ? 1 : 0) | 2; }
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { if (!(m[r][c] & 2)) m[r][c] = rnd() > 0.52 ? 1 : 0; }
  const g = svg('g', { fill: '#0B0B0C' });
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (m[r][c] & 1) g.appendChild(svg('rect', { x: c, y: r, width: 1.02, height: 1.02 }));
  return svg('svg', { viewBox: '-1 -1 ' + (N + 2) + ' ' + (N + 2), 'shape-rendering': 'crispEdges', role: 'img', 'aria-label': 'Decorative demo QR pattern, not payable' }, g);
}

export async function mount(el) {
  root = el; step = 'pay'; order = null; attempt = null;
  el.appendChild(h('div', { class: 'phead' }, h('div', {}, h('h1', {}, 'Demo shop checkout'), h('div', { class: 'desc' }, 'A demo shop that uses BloodPay end to end. Prices come from the server. Nothing here moves real money.')),
    h('div', { class: 'acts' }, h('span', { class: 'pill example' }, 'Demo shop · test mode'))));
  el.appendChild(h('div', { id: 'shopBody' }, h('div', { class: 'skeleton' })));
  await refresh();
}
export function unmount() { root = null; if (poll) clearTimeout(poll); poll = null; }
export async function refresh() {
  if (!root) return;
  if (step === 'pay') {
    try { products = (await api.get('/shop/products')).data; loadErr = null; } catch (e) { loadErr = e; if (e instanceof api.ApiFail && e.status === 401) throw e; }
    paint();
  }
}

const lines = () => products.filter(p => (qty[p.id] || 0) > 0).map(p => ({ p, q: qty[p.id] }));
const total = () => lines().reduce((a, l) => a + l.p.price * l.q, 0);
const cur = () => (products[0] || { currency: 'INR' }).currency;

function paint() {
  if (!root) return;
  const body = root.querySelector('#shopBody');
  if (loadErr) { setKids(body, h('div', { class: 'errbox' }, api.describe(loadErr)), h('button', { class: 'btn', type: 'button', on: { click: refresh } }, 'Try again')); return; }
  if (!products.length) { setKids(body, h('div', { class: 'panel' }, h('div', { class: 'empty' }, 'The shop has no products. Run `bloodpay demo` to seed some, or add products through the API (POST /v1/shop/products).'))); return; }
  const count = lines().reduce((a, l) => a + l.q, 0);
  setKids(body, h('div', { class: 'shop' },
    h('div', { class: 'panel' }, h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'Your cart'), h('div', { class: 'sub' }, count + ' item' + (count === 1 ? '' : 's')))),
      h('div', { class: 'pb' }, products.map(p => h('div', { class: 'prod' },
        h('div', { class: 'thumb t-' + p.art }, art(p.art)), h('div', {}, h('b', {}, p.name), h('div', { class: 'muted small2' }, p.description), h('div', { class: 'num ov-gap' }, money(p.price, p.currency))),
        h('div', { class: 'qty' }, h('button', { type: 'button', 'aria-label': 'Fewer ' + p.name, on: { click: () => bump(p.id, -1) } }, '−'), h('span', {}, String(qty[p.id] || 0)), h('button', { type: 'button', 'aria-label': 'More ' + p.name, on: { click: () => bump(p.id, 1) } }, '+')))),
        h('div', { class: 'ov-gap' }, h('div', { class: 'sumline total' }, h('span', {}, 'Total'), h('span', { class: 'num' }, money(total(), cur())))))),
    h('div', { class: 'panel' }, h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'Pay with BloodPay'), h('div', { class: 'sub' }, 'Test mode · powered by the simulator')), h('span', { class: 'pill test' }, h('span', { class: 'dot' }), 'Test mode')),
      h('div', { class: 'pb' }, step === 'result' ? resultView() : payView()))));
}
function bump(id, d) { qty[id] = Math.max(0, Math.min(20, (qty[id] || 0) + d)); attempt = null; paint(); }

function payView() {
  const t = total(); const dis = t === 0 || placing;
  const methods = [['upi', 'UPI QR', 'upi'], ['card', 'Test card', 'card'], ['netbanking', 'Net banking', 'bank']];
  const row = h('div', { class: 'row-actions ov-gap' },
    h('button', { class: 'btn ok', type: 'button', disabled: dis, on: { click: () => place('success') } }, placing ? [h('span', { class: 'spin' }), ' Working…'] : 'Pay ' + money(t, cur())),
    h('button', { class: 'btn', type: 'button', disabled: dis, on: { click: () => place('pending') } }, 'Simulate: still pending'),
    h('button', { class: 'btn danger', type: 'button', disabled: dis, on: { click: () => place('failure') } }, 'Simulate: failure'));
  return [
    h('div', { class: 'methods', role: 'tablist' }, methods.map(([k, l, ic]) => h('button', { type: 'button', role: 'tab', 'aria-selected': method === k ? 'true' : 'false', class: method === k ? 'on' : '', on: { click: () => { method = k; paint(); } } }, icon(ic), l))),
    method === 'upi' ? h('div', { class: 'qrbox' }, h('div', { class: 'qr' }, fakeQR('mitti-' + t), h('div', { class: 'stamp' }, 'DEMO · NOT PAYABLE')),
      h('div', { class: 'qr-info' }, h('div', { class: 'muted small' }, 'Scan to pay (demo)'), h('div', { class: 'big-amt qr-amt' }, money(t, cur())),
        h('dl', { class: 'kv kv-narrow' }, h('dt', {}, 'Payee'), h('dd', {}, 'Demo shop'), h('dt', {}, 'Note'), h('dd', {}, 'Demo shop order')))) :
    method === 'card' ? h('div', { class: 'stackv' }, h('div', { class: 'fake-field' }, h('div', {}, h('span', { class: 'lbl' }, 'Test card (display only)'), '4242 •••• •••• 4242'), h('span', { class: 'tag' }, 'TEST')),
      h('div', { class: 'grid two-eq' }, h('div', { class: 'fake-field' }, h('div', {}, h('span', { class: 'lbl' }, 'Expiry'), '12 / 30')), h('div', { class: 'fake-field' }, h('div', {}, h('span', { class: 'lbl' }, 'CVV'), 'Not collected')))) :
    h('div', { class: 'note' }, 'No bank login is shown or collected. The simulator returns the result you pick below.'),
    h('div', { class: 'note ov-gap' }, 'BloodPay never asks for or stores real card numbers, CVV, UPI PINs or bank passwords. The result comes from the simulator through the API.'),
    h('div', { class: 'grid two-eq ov-gap' }, h('div', { class: 'field' }, h('label', { for: 'cName' }, 'Name (optional)'), h('input', { class: 'inp', id: 'cName', value: custName, maxlength: 100, on: { input: e => { custName = e.target.value; } } })),
      h('div', { class: 'field' }, h('label', { for: 'cMail' }, 'Email (optional)'), h('input', { class: 'inp', id: 'cMail', value: custEmail, maxlength: 120, on: { input: e => { custEmail = e.target.value; } } }))),
    h('div', { class: 'err-inline', id: 'shopErr', role: 'alert' }), row];
}

/** Place the order. ONE idempotency key per attempt (same cart + same chosen outcome): a double click or a retry after a
 *  network error sends the SAME key, so it cannot create two orders or two payments. */
async function place(outcome) {
  if (placing || total() === 0) return;
  const items = lines().map(l => ({ id: l.p.id, qty: l.q }));
  const sig = JSON.stringify([items, outcome, method]);
  if (!attempt || attempt.sig !== sig) attempt = { key: newKey(), sig };
  placing = true; paint();
  try {
    const r = await api.post('/shop/orders', { items, outcome, method, customer_name: custName.trim(), customer_email: custEmail.trim() }, { 'Idempotency-Key': attempt.key });
    await afterPlace(r.reference);
  } catch (e) {
    if (e instanceof api.ApiFail && e.status === 401) { hooks.showError(root, e); return; }
    if (e instanceof api.ApiFail && e.body && e.body.reference && e.status === 402) { await afterPlace(e.body.reference); }
    else { placing = false; paint(); const er = root && root.querySelector('#shopErr'); if (er) er.textContent = api.describe(e); }
  }
}
async function afterPlace(orderId) {
  placing = false; step = 'result'; qty = {}; attempt = null;
  order = { id: orderId, loading: true };
  paint(); await watch(orderId, 0);
}
/** The page only ever SHOWS what the server says. "Paid" appears when the server's order status becomes paid, which
 *  it derives from the payment's confirmed state (the provider's webhook). The browser never decides it. */
async function watch(orderId, n) {
  if (!root) return;
  try { order = await api.get('/shop/orders/' + encodeURIComponent(orderId)); } catch (e) { order = { id: orderId, error: api.describe(e) }; }
  paint(); hooks.changed();
  if (order && (order.status === 'created' || order.status === 'pending') && n < 40) poll = setTimeout(() => watch(orderId, n + 1), 1500);
}
function resultView() {
  const o = order || {};
  if (o.error) return h('div', { class: 'errbox' }, o.error);
  const st = o.status || 'created';
  const map = { paid: ['ok', 'check', 'Payment confirmed', 'The provider confirmed the payment and it is posted to the ledger.'], failed: ['bad', 'x', 'Payment failed', 'The (simulated) payment did not go through. Nothing was charged.'], pending: ['warn', 'clock', 'Waiting for the provider', 'The payment is pending. This page updates when the provider confirms.'], created: ['warn', 'clock', 'Creating the payment…', 'Waiting for the provider’s answer.'] };
  const [cls, ic, title, txt] = map[st] || map.created;
  return h('div', { class: 'result' }, h('div', { class: 'ico ' + cls }, icon(ic)), h('h2', { class: 'res-h' }, title), h('p', { class: 'muted res-p' }, txt),
    h('div', { class: 'res-box' },
      o.total !== undefined ? h('div', { class: 'sumline' }, h('span', { class: 'muted' }, 'Amount'), h('b', { class: 'num' }, money(o.total, o.currency))) : null,
      h('div', { class: 'sumline' }, h('span', { class: 'muted' }, 'Order'), h('span', { class: 'mono' }, o.id)),
      o.payment_id ? h('div', { class: 'sumline' }, h('span', { class: 'muted' }, 'Payment'), h('span', { class: 'mono' }, o.payment_id)) : null,
      h('div', { class: 'sumline' }, h('span', { class: 'muted' }, 'Status'), badge(st === 'created' ? 'pending' : st))),
    h('div', { class: 'row-actions res-actions' }, o.payment_id ? h('a', { class: 'btn', href: '#/payments/' + encodeURIComponent(o.payment_id) }, 'View in Payments') : null,
      h('button', { class: 'btn primary', type: 'button', on: { click: () => { step = 'pay'; order = null; if (poll) clearTimeout(poll); refresh(); } } }, st === 'paid' ? 'New order' : 'Try again')));
}
