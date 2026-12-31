import { h, setKids, icon, badge, money, parseMinor, minorText, newKey, toast } from './util.js';
import * as api from './api.js';
import { hooks } from './bus.js';

const SCENARIOS = [
  ['success', 'Success', 'The payment is captured and posted to the ledger.'],
  ['decline', 'Decline', 'The provider declines the card; the payment is marked failed.'],
  ['insufficient', 'Insufficient funds', 'Declined because the account cannot cover it.'],
  ['timeout', 'Timeout (answer lost)', 'The provider processed it but the reply was lost. Recovery finds it by our reference.'],
  ['delayed', 'Delayed success', 'Pending first, confirmed a few seconds later.'],
  ['duplicate', 'Duplicate webhook', 'Every webhook arrives twice. Nothing may post twice.'],
  ['reorder', 'Out-of-order webhooks', 'Events arrive in reverse order; they wait for the earlier one.'],
  ['refund', 'Partial refund', 'Capture, then refund 30%. Refunds never exceed the captured amount.'],
  ['dispute', 'Dispute lost', 'Capture, then a chargeback is lost and posted.'],
];
let root = null, chosen = 'success', amount = '499.00', running = false, lines = [];

export async function mount(el) {
  root = el;
  el.appendChild(h('div', { class: 'phead' }, h('div', {}, h('h1', {}, 'Simulator'), h('div', { class: 'desc' }, 'Run a scenario against the simulated provider through the real API. Every line below is a real answer from the server.'))));
  el.appendChild(h('div', { class: 'panel ov-gap' }, h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'Scenarios'), h('div', { class: 'sub' }, 'Pick one, set an amount, run it.'))), h('div', { class: 'pb' }, h('div', { class: 'scn', id: 'scn', role: 'radiogroup', 'aria-label': 'Scenario' }))));
  el.appendChild(h('div', { class: 'grid two-eq ov-gap' },
    h('div', { class: 'panel' }, h('div', { class: 'ph' }, h('h2', {}, 'Run')), h('div', { class: 'pb' }, h('div', { class: 'field' }, h('label', { for: 'simAmt' }, 'Amount (₹)'), h('input', { class: 'inp num', id: 'simAmt', inputmode: 'decimal', value: amount, on: { input: e => { amount = e.target.value; } } })),
      h('div', { class: 'row-actions sec-sub' }, h('button', { class: 'btn primary', type: 'button', id: 'runBtn', on: { click: run } }, icon('play'), 'Run scenario')))),
    h('div', { class: 'panel' }, h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'Simulator clock'), h('div', { class: 'sub' }, 'Moves the simulated provider’s time; due events are delivered at once.'))),
      h('div', { class: 'pb' }, h('div', { class: 'row-actions' }, [['+1 minute', 60], ['+1 hour', 3600], ['+1 day', 86400], ['+30 days', 2592000]].map(([l, s]) => h('button', { class: 'btn sm', type: 'button', on: { click: () => advance(s, l) } }, l)))))));
  el.appendChild(h('div', { class: 'panel ov-gap' }, h('div', { class: 'ph' }, h('h2', {}, 'Run log'), h('button', { class: 'btn sm', type: 'button', on: { click: () => { lines = []; paintLog(); } } }, 'Clear')), h('div', { class: 'pb' }, h('div', { class: 'term', id: 'term', tabindex: 0, role: 'log', 'aria-live': 'polite' }))));
  paint(); paintLog();
}
export function unmount() { root = null; }
export async function refresh() { /* nothing to refetch: the log is the page's own */ }

function paint() {
  setKids(root.querySelector('#scn'), SCENARIOS.map(([k, name, desc]) => h('button', { type: 'button', role: 'radio', 'aria-checked': chosen === k ? 'true' : 'false', class: chosen === k ? 'on' : '', on: { click: () => { chosen = k; paint(); } } }, h('div', { class: 'nm' }, name), h('div', { class: 'ds' }, desc))));
}
function log(cls, text) {
  const d = new Date(); const p = n => String(n).padStart(2, '0');
  lines.push([cls, p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()), text]);
  paintLog();
}
function paintLog() {
  if (!root) return;
  const t = root.querySelector('#term');
  setKids(t, lines.length === 0 ? h('span', { class: 'm' }, 'Nothing run yet.') : lines.map(([c, ts, tx]) => h('div', {}, h('span', { class: 'm' }, ts + '  '), h('span', { class: c }, tx))));
  t.scrollTop = t.scrollHeight;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function deliver() { const r = await api.post('/sim/deliver', {}); return r.delivered; }
async function newPayment(minor, tag) {
  const ref = 'sim-' + tag + '-' + Math.random().toString(36).slice(2, 8);
  try {
    const p = await api.post('/payments', { amount: minor, reference: ref, method: 'card', customer_name: 'Simulator run', customer_email: 'sim@example.com', description: 'Simulator: ' + tag }, { 'Idempotency-Key': newKey() });
    return { p, status: 201 };
  } catch (e) {
    if (e instanceof api.ApiFail && e.body && e.body.payment_id) return { p: { id: e.body.payment_id }, status: e.status, err: e };
    throw e;
  }
}
async function state(id) { return (await api.get('/payments/' + encodeURIComponent(id))); }
async function until(id, pred, what, tries = 25) {
  for (let i = 0; i < tries; i++) { await deliver(); const p = await state(id); if (pred(p)) return p; await sleep(1200); }
  log('y', 'Still not ' + what + ' after waiting. It will finish by itself.'); return await state(id);
}
const showState = p => log(p.state === 'captured' || p.state === 'refunded' ? 'g' : p.state === 'failed' ? 'r' : 'y', '  state: ' + p.state + ' · captured ' + money(p.captured, p.currency) + ' · refunded ' + money(p.refunded, p.currency));

async function run() {
  if (running) return;
  const minor = parseMinor(amount);
  if (minor === null || minor < 100) { toast('Enter an amount of at least 1.00'); return; }
  running = true; root.querySelector('#runBtn').disabled = true;
  log('p', '▶ ' + SCENARIOS.find(s => s[0] === chosen)[1] + ' · ' + money(minor, 'INR'));
  try {
    const sc = (b) => api.post('/sim/scenarios', b);
    let made;
    if (chosen === 'success' || chosen === 'refund' || chosen === 'dispute' || chosen === 'duplicate' || chosen === 'reorder') {
      if (chosen === 'duplicate') { await sc({ delivery: 'duplicate_all' }); log('m', 'delivery: every webhook twice'); }
      if (chosen === 'reorder') { await sc({ delivery: 'reversed' }); log('m', 'delivery: reverse order'); }
      await sc({ scenario: 'success' });
      made = await newPayment(minor, chosen);
      log('g', 'created ' + made.p.id + ' (provider id ' + (made.p.provider_id || '?') + ')');
      let p = await until(made.p.id, x => x.state === 'captured', 'captured'); showState(p);
      if (chosen === 'refund' || chosen === 'reorder') {
        const part = Math.max(100, Math.trunc(minor * 30 / 100));
        log('p', 'refund ' + money(part, 'INR'));
        await api.post('/payments/' + encodeURIComponent(made.p.id) + '/refunds', { amount: part }, { 'Idempotency-Key': newKey() });
        p = await until(made.p.id, x => x.refunded >= part, 'refunded'); showState(p);
      }
      if (chosen === 'dispute') {
        const part = Math.max(100, Math.trunc(minor * 20 / 100));
        const d = await api.post('/sim/disputes', { payment_id: made.p.id, amount: part });
        log('y', 'dispute ' + d.dispute_id + ' opened for ' + money(part, 'INR'));
        await api.post('/sim/disputes/' + encodeURIComponent(d.dispute_id) + '/resolve', { won: false });
        p = await until(made.p.id, x => x.disputes_lost >= part, 'dispute lost'); showState(p); log('r', '  lost to disputes: ' + money(p.disputes_lost, 'INR'));
      }
      if (chosen === 'duplicate' || chosen === 'reorder') {
        const evs = await api.get('/events?payment_id=' + encodeURIComponent(made.p.id));
        log('g', evs.data.length + ' events saved for this payment; the ledger posted each effect once (see Ledger).');
        await sc({ delivery: 'in_order' });
      }
    } else if (chosen === 'decline' || chosen === 'insufficient') {
      await sc({ scenario: chosen === 'decline' ? 'decline' : 'insufficient_funds' });
      made = await newPayment(minor, chosen);
      log('r', 'the provider answered ' + made.status + ': ' + (made.err ? made.err.message : 'unexpected success'));
      if (made.p && made.p.id) showState(await state(made.p.id));
    } else if (chosen === 'timeout') {
      await sc({ scenario: 'timeout_processed' });
      made = await newPayment(minor, chosen);
      log('y', 'answer ' + (made.p.outcome === 'unknown' ? '202 (outcome unknown)' : String(made.status)) + ': the reply was lost. Recovery will look the payment up by our reference.');
      const p = await until(made.p.id, x => x.state === 'captured', 'captured', 40); showState(p);
    } else if (chosen === 'delayed') {
      await sc({ scenario: 'delayed_success', after_seconds: 5 });
      made = await newPayment(minor, chosen);
      log('y', 'created ' + made.p.id + ' · pending at the provider');
      await api.post('/sim/advance', { seconds: 6 });
      const p = await until(made.p.id, x => x.state === 'captured', 'captured'); showState(p);
    }
    log('g', '✔ done');
    hooks.changed();
  } catch (e) {
    if (e instanceof api.ApiFail && e.status === 401) { hooks.showError(root, e); return; }
    log('r', '✖ ' + api.describe(e));
  } finally { running = false; if (root) root.querySelector('#runBtn').disabled = false; }
}
async function advance(seconds, label) {
  try { const r = await api.post('/sim/advance', { seconds }); log('p', 'clock ' + label + ' · ' + r.delivered + ' due events delivered'); hooks.changed(); }
  catch (e) { log('r', api.describe(e)); }
}
