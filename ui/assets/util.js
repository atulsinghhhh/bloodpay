// Small helpers. Nothing here turns text into markup: every element is created with the DOM API and every piece of
// text is set as text, so hostile text in a reference or a name can only ever be displayed.
import { ICONS } from './icons.js';

const SVG = 'http://www.w3.org/2000/svg';

/** h('div', {class:'x', 'data-id': 1, on:{click: f}}, 'text', childNode, [more...]) */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'on') { for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn); }
    else if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = String(v);
    else if (k === 'value') el.value = String(v);
    else if (k === 'checked') el.checked = !!v;
    else if (k === 'disabled') el.disabled = !!v;
    else if (k === 'selected') el.selected = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else if (k instanceof Node) el.appendChild(k);
    else el.appendChild(document.createTextNode(String(k)));
  }
}
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
export function setKids(el, ...kids) { clear(el); add(el, kids); return el; }
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function svg(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const k of kids) if (k) el.appendChild(k);
  return el;
}
export function icon(name, cls) {
  const s = svg('svg', { class: 'i' + (cls ? ' ' + cls : ''), viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  for (const [tag, a] of ICONS[name] || []) s.appendChild(svg(tag, a));
  return s;
}

// ---- money: integers in minor units only; Indian digit grouping for rupees --------------------------------------
export function groupIN(intStr) {
  if (intStr.length <= 3) return intStr;
  const last = intStr.slice(-3);
  let rest = intStr.slice(0, -3);
  rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return rest + ',' + last;
}
export function inr(p, opts = {}) {
  const neg = p < 0; p = Math.abs(p);
  const r = Math.trunc(p / 100), pa = String(p % 100).padStart(2, '0');
  return (neg ? '−' : '') + '₹' + groupIN(String(r)) + (opts.short && pa === '00' ? '' : '.' + pa);
}
export function usd(c) {
  const neg = c < 0; c = Math.abs(c);
  const r = String(Math.trunc(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '−' : '') + '$' + r + '.' + String(c % 100).padStart(2, '0');
}
export function money(p, cur) { return cur === 'USD' ? usd(p) : inr(p); }
/** Short axis labels: lakh / crore for rupees (integer maths on paise). */
export function compact(p) {
  const rupees = Math.trunc(p / 100);
  if (rupees >= 10000000) return '₹' + (rupees / 10000000).toFixed(2) + ' Cr';
  if (rupees >= 100000) return '₹' + (rupees / 100000).toFixed(2) + ' L';
  if (rupees >= 1000) return '₹' + (rupees / 1000).toFixed(1) + 'k';
  return '₹' + rupees;
}
/** "250", "250.5", "250.50" -> 25000 / 25050 / 25050; null if it is not an amount. No floating point. */
export function parseMinor(text) {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  if (!m) return null;
  return parseInt(m[1], 10) * 100 + parseInt(((m[2] || '') + '00').slice(0, 2), 10);
}
export function minorText(p) { return String(Math.trunc(p / 100)) + '.' + String(p % 100).padStart(2, '0'); }

// ---- time ---------------------------------------------------------------------------------------------------------
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtTime(sec) {
  if (!sec) return '—';
  const d = new Date((sec + 330 * 60) * 1000); // IST
  const p = n => String(n).padStart(2, '0');
  return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
}
export function fmtDay(s) { // "2026-12-05" -> "5 Dec"
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); if (!m) return s;
  return parseInt(m[3], 10) + ' ' + MON[parseInt(m[2], 10) - 1];
}

// ---- labels -----------------------------------------------------------------------------------------------------
export const STATUS = {
  created: ['Created', 'neutral'], pending: ['Pending', 'warn'], authorized: ['Authorized', 'info'], captured: ['Captured', 'ok'],
  failed: ['Failed', 'bad'], cancelled: ['Cancelled', 'neutral'], partially_refunded: ['Partially refunded', 'accent'], refunded: ['Refunded', 'accent'],
  paid: ['Paid', 'ok'], refunded_order: ['Refunded', 'accent'],
};
export function badge(s, map = STATUS) {
  const [label, tone] = map[s] || [String(s), 'neutral'];
  return h('span', { class: 'badge ' + tone }, label);
}
export const PROVIDERS = { sim: 'Simulator', stripe: 'Stripe', razorpay: 'Razorpay' };
export const providerName = p => PROVIDERS[p] || String(p);
export const initials = n => String(n || '?').split(' ').filter(Boolean).map(x => x[0]).slice(0, 2).join('').toUpperCase() || '?';

// ---- toast and confirm -----------------------------------------------------------------------------------------
let toastT;
export function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200);
}
/** Ask before doing something that moves money. Resolves true / false. Esc and the scrim cancel. */
export function confirmBox(title, lines, okLabel) {
  return new Promise(resolve => {
    const root = $('#modalRoot'); const prev = document.activeElement;
    const done = v => { clear(root); if (prev && prev.focus) prev.focus(); resolve(v); };
    const ok = h('button', { class: 'btn primary', type: 'button', on: { click: () => done(true) } }, okLabel || 'Confirm');
    const cancel = h('button', { class: 'btn', type: 'button', on: { click: () => done(false) } }, 'Cancel');
    const box = h('div', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'mTitle' },
      h('h2', { id: 'mTitle' }, title), lines.map(l => h('p', { class: 'muted' }, l)), h('div', { class: 'acts' }, cancel, ok));
    const scrim = h('div', { class: 'modal-scrim', on: { click: e => { if (e.target === scrim) done(false); } } }, box);
    scrim.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.stopPropagation(); done(false); }
      if (e.key === 'Tab') { // keep focus inside the dialog
        const f = [cancel, ok]; const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); ok.focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); cancel.focus(); }
      }
    });
    clear(root); root.appendChild(scrim); cancel.focus();
  });
}

/** A new random idempotency key (one per user ATTEMPT: reused while that attempt is retried). */
export function newKey() {
  const b = new Uint8Array(12); crypto.getRandomValues(b);
  return 'ui-' + [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}

/** A memo without the simulator's meaningless "[event time N]" (a tiny N is the simulator's own clock, not a date). */
export function memoText(m) {
  return String(m).replace(/ \[event time (\d+)\]/, (all, n) => (Number(n) < 946684800 ? '' : all));
}
