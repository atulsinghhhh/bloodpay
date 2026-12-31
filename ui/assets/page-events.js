import { h, setKids, icon, badge, fmtTime, toast, confirmBox } from './util.js';
import * as api from './api.js';
import { hooks } from './bus.js';

const TABS = [['all', 'All'], ['incoming', 'Incoming'], ['outgoing', 'Outgoing'], ['dead', 'Dead letters'], ['reviews', 'Reviews']];
const EV = { applied: ['Applied', 'ok'], waiting: ['Waiting', 'warn'], stuck: ['Stuck', 'bad'], ignored: ['Ignored', 'neutral'], ignored_kind: ['Not used', 'neutral'], unrecognized: ['Unrecognized', 'warn'] };
const OB = { pending: ['Pending', 'warn'], delivered: ['Delivered', 'ok'], dead: ['Dead letter', 'bad'] };
let root = null, tab = 'all', rows = [], selected = null, detail = null, payment = '', loadErr = null;

export async function mount(el, params) {
  root = el; tab = TABS.some(t => t[0] === params.tab) ? params.tab : 'all'; payment = params.payment || ''; selected = null; detail = null;
  el.appendChild(h('div', { class: 'phead' }, h('div', {}, h('h1', {}, 'Events'), h('div', { class: 'desc' }, 'Webhooks we received, webhooks we send, the ones that could not be delivered, and things a person must look at.'))));
  el.appendChild(h('div', { class: 'tabs-row', role: 'tablist', id: 'evTabs' }));
  el.appendChild(h('div', { id: 'evNote' }));
  el.appendChild(h('div', { class: 'grid split-ev' }, h('div', { class: 'panel' }, h('div', { class: 'tw', id: 'evTable' }, h('div', { class: 'skeleton' }))), h('div', { class: 'panel', id: 'evDetail' })));
  await refresh();
}
export function unmount() { root = null; }

async function fetchRows() {
  const out = [];
  const pq = payment ? '&payment_id=' + encodeURIComponent(payment) : '';
  if (tab === 'all' || tab === 'incoming') for (const e of (await api.get('/events?limit=200' + pq)).data) out.push({ kind: 'in', id: 'in' + e.id, at: e.received_at, e });
  if (tab === 'all' || tab === 'outgoing') for (const o of (await api.get('/outbox?limit=200')).data) out.push({ kind: 'out', id: 'out' + o.id, at: o.created_at, o });
  if (tab === 'dead') for (const o of (await api.get('/dead-letters?limit=200')).data) out.push({ kind: 'out', id: 'out' + o.id, at: o.created_at, o });
  if (tab === 'reviews') for (const r of (await api.get('/reviews?state=all&limit=200')).data) out.push({ kind: 'rev', id: 'rev' + r.id, at: r.opened_at, r });
  out.sort((a, b) => b.at - a.at);
  return out;
}
export async function refresh() {
  if (!root) return;
  try { rows = await fetchRows(); loadErr = null; } catch (e) { loadErr = e; if (e instanceof api.ApiFail && e.status === 401) throw e; }
  if (selected) { const r = rows.find(x => x.id === selected); if (r && r.kind === 'in') { try { detail = await api.get('/events/' + r.e.id); } catch (e) { detail = null; } } }
  paint();
}

function paint() {
  if (!root) return;
  setKids(root.querySelector('#evTabs'), TABS.map(([k, l]) => h('button', { type: 'button', role: 'tab', class: 'chip' + (tab === k ? ' on' : ''), 'aria-selected': tab === k ? 'true' : 'false',
    on: { click: () => { tab = k; selected = null; detail = null; refresh(); }, keydown: e => { const i = TABS.findIndex(t => t[0] === tab); if (e.key === 'ArrowRight') { tab = TABS[(i + 1) % TABS.length][0]; selected = null; refresh(); } if (e.key === 'ArrowLeft') { tab = TABS[(i + TABS.length - 1) % TABS.length][0]; selected = null; refresh(); } } } }, l)));
  setKids(root.querySelector('#evNote'), payment ? h('div', { class: 'toolbar' }, h('span', { class: 'muted' }, 'Incoming events for payment ' + payment),
    h('button', { class: 'btn sm', type: 'button', on: { click: () => { payment = ''; history.replaceState(null, '', '#/events'); refresh(); } } }, 'Clear filter')) : null);
  const box = root.querySelector('#evTable');
  if (loadErr) setKids(box, h('div', { class: 'errbox' }, api.describe(loadErr)), h('div', { class: 'row-actions' }, h('button', { class: 'btn', type: 'button', on: { click: refresh } }, 'Try again')));
  else if (!rows.length) setKids(box, h('div', { class: 'empty' }, tab === 'reviews' ? 'Nothing needs a person right now.' : tab === 'dead' ? 'No dead letters: every outgoing webhook was delivered or is still being retried.' : 'No events yet.'));
  else setKids(box, h('table', { class: 'cards' }, h('thead', {}, h('tr', {}, h('th', {}, 'Direction'), h('th', {}, 'What'), h('th', {}, 'Status'), h('th', {}, 'Time'))),
    h('tbody', {}, rows.slice(0, 300).map(rowEl))));
  paintDetail();
}
function rowEl(r) {
  const pick = () => { selected = r.id; detail = null; refresh(); };
  let dir, what, status;
  if (r.kind === 'in') { dir = h('span', { class: 'tag' }, 'IN · ' + r.e.provider); what = r.e.kind || r.e.status; status = badge(r.e.status, EV); }
  else if (r.kind === 'out') { dir = h('span', { class: 'tag' }, 'OUT · ' + r.o.endpoint); what = r.o.type; status = badge(r.o.state, OB); }
  else { dir = h('span', { class: 'tag' }, 'REVIEW'); what = r.r.kind + ' · ' + r.r.subject; status = badge(r.r.resolution ? 'resolved' : 'open', { resolved: ['Resolved', 'ok'], open: ['Open', 'bad'] }); }
  return h('tr', { class: 'click' + (selected === r.id ? ' sel' : ''), tabindex: 0, on: { click: pick, keydown: e => { if (e.key === 'Enter') pick(); } } },
    h('td', { 'data-l': 'Direction' }, dir), h('td', { 'data-l': 'What' }, h('span', { class: 'mono' }, what)), h('td', { 'data-l': 'Status' }, status), h('td', { class: 'muted', 'data-l': 'Time' }, fmtTime(r.at)));
}

function kv(pairs) { return h('dl', { class: 'kv' }, pairs.filter(p => p[1] !== null && p[1] !== '').map(([k, v]) => [h('dt', {}, k), h('dd', { class: typeof v === 'string' ? 'mono' : '' }, v)])); }
function paintDetail() {
  const box = root.querySelector('#evDetail');
  const r = rows.find(x => x.id === selected);
  if (!r) { setKids(box, h('div', { class: 'pb' }, h('div', { class: 'empty' }, 'Select a row to see its details.'))); return; }
  if (r.kind === 'in') {
    const e = detail || r.e;
    setKids(box, h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'Incoming event'), h('div', { class: 'sub' }, e.provider + ' · ' + e.kind))),
      h('div', { class: 'pb' }, kv([['Event id', e.event_id], ['Status', e.status], ['Received', fmtTime(e.received_at)], ['Lookups', String(e.lookups)]]),
        e.payment ? h('div', { class: 'row-actions sec-sub' }, h('a', { class: 'btn sm', href: '#/payments/' + encodeURIComponent(e.payment) }, 'Open payment')) : null,
        e.outcomes ? h('div', { class: 'sec' }, h('h3', {}, 'What it did'), e.outcomes.length ? e.outcomes.map(o => h('div', { class: 'list-row' }, h('span', {}, o.outcome), h('span', { class: 'mono' }, o.posting_key || 'no posting'))) : h('div', { class: 'muted' }, 'Nothing applied (not applied to a payment).')) : null,
        e.body ? h('div', { class: 'sec' }, h('h3', {}, 'Body as received'), h('pre', { class: 'pre' }, e.body)) : null,
        (e.status === 'stuck' || e.status === 'ignored') ? h('div', { class: 'row-actions sec-sub' }, h('button', { class: 'btn', type: 'button', on: { click: () => requeue(e) } }, 'Try again (requeue)')) : null));
  } else if (r.kind === 'out') {
    const o = r.o;
    setKids(box, h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'Outgoing webhook'), h('div', { class: 'sub' }, o.endpoint + ' · ' + o.type))),
      h('div', { class: 'pb' }, kv([['Event id', o.event_id], ['State', o.state], ['Attempts', String(o.attempts)], ['Series', String(o.series)], ['Last error', o.last_error]]),
        o.payload ? h('div', { class: 'sec' }, h('h3', {}, 'Payload'), h('pre', { class: 'pre' }, o.payload)) : null,
        (o.state === 'dead' || o.state === 'delivered') ? h('div', { class: 'row-actions sec-sub' }, h('button', { class: 'btn', type: 'button', on: { click: () => replay(o) } }, 'Replay delivery')) : null));
  } else {
    const v = r.r;
    const how = h('input', { class: 'inp how', id: 'howInp', placeholder: 'What did you do about it?', 'aria-label': 'What did you do' });
    setKids(box, h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'Review: ' + v.kind), h('div', { class: 'sub' }, v.subject))),
      h('div', { class: 'pb' }, h('p', {}, v.text), v.resolution ? h('div', { class: 'note' }, 'Resolved: ' + v.resolution) :
        h('div', { class: 'refund-row sec-sub' }, how, h('button', { class: 'btn primary', type: 'button', on: { click: () => resolve(v, how) } }, 'Mark resolved'))));
  }
}
async function requeue(e) {
  try { await api.post('/events/' + e.id + '/requeue', {}); toast('Event put back in the queue.'); hooks.changed(); } catch (er) { toast(api.describe(er)); }
}
async function replay(o) {
  const yes = await confirmBox('Replay this webhook?', ['It is sent again with the same event id (' + o.event_id + '); a receiver that remembers ids will see one event.'], 'Replay');
  if (!yes) return;
  try { await api.post('/dead-letters/' + encodeURIComponent(o.event_id) + '/replay', {}); toast('Queued for delivery again.'); hooks.changed(); } catch (er) { toast(api.describe(er)); }
}
async function resolve(v, input) {
  const how = input.value.trim(); if (!how) { input.focus(); toast('Say what you did first.'); return; }
  try { await api.post('/reviews/' + v.id + '/resolve', { how }); toast('Review resolved.'); hooks.changed(); } catch (er) { toast(api.describe(er)); }
}
