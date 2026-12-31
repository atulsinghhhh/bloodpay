// Shell: sign-in, navigation, live updates, errors. The pages live in their own files.
import { h, $, $$, clear, setKids, icon, toast } from './util.js';
import * as api from './api.js';
import { initDrawer, closeDrawer } from './drawer.js';
import * as overview from './page-overview.js';
import * as payments from './page-payments.js';
import * as ledger from './page-ledger.js';
import * as events from './page-events.js';
import * as simulator from './page-simulator.js';
import * as shop from './page-shop.js';
import { hooks } from './bus.js';

const ROUTES = [
  { id: 'overview', label: 'Overview', group: 'Payments', page: overview },
  { id: 'payments', label: 'Payments', group: 'Payments', page: payments },
  { id: 'ledger', label: 'Ledger', group: 'Payments', page: ledger },
  { id: 'events', label: 'Events', group: 'Platform', page: events },
  { id: 'simulator', label: 'Simulator', group: 'Platform', page: simulator },
  { id: 'checkout', label: 'Demo shop', group: 'Demo', page: shop, icon: 'checkout' },
];
let route = null, active = null, lastChange = '', failures = 0, timer = null, busy = false;

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  const params = {};
  for (const kv of query.split('&')) { if (!kv) continue; const [k, v = ''] = kv.split('='); params[decodeURIComponent(k)] = decodeURIComponent(v); }
  const id = path.split('/')[0];
  return { id: ROUTES.some(r => r.id === id) ? id : 'overview', params, sub: path.split('/')[1] || '' };
}

function buildNav() {
  const nav = $('#nav'); clear(nav); const tabs = $('#tabs'); clear(tabs);
  let group = '';
  for (const r of ROUTES) {
    if (r.group !== group) { group = r.group; nav.appendChild(h('div', { class: 'grp' }, group)); }
    nav.appendChild(h('a', { href: '#/' + r.id, 'data-r': r.id }, icon(r.icon || r.id), h('span', {}, r.label)));
    tabs.appendChild(h('a', { href: '#/' + r.id, 'data-r': r.id }, r.label));
  }
}
function markNav(id) {
  for (const a of $$('#nav a, #tabs a')) { const on = a.dataset.r === id; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
}

function buildFoot() {
  const me = api.session.me;
  const live = h('div', { class: 'live', id: 'liveDot' }, 'Live');
  setKids($('#sideFoot'),
    'Local server · ', h('span', { class: 'mono' }, location.host), h('br'),
    'Signed in · ', h('span', { class: 'mono' }, me.scope), h('br'),
    live,
    h('div', {}, h('button', { class: 'btn sm', type: 'button', on: { click: signOut } }, 'Sign out')));
}
function setLive(ok) { const d = $('#liveDot'); if (d) { d.classList.toggle('off', !ok); d.textContent = ok ? 'Live' : 'Reconnecting…'; } }

async function signOut() {
  stopPolling();
  try { await api.logout(); } catch (e) { /* the cookie is cleared by the server; ignore */ }
  location.hash = '#/overview';
  showLogin();
}

function showLogin(msg) {
  stopPolling(); closeDrawer();
  $('#app').hidden = true; $('#login').hidden = false; $('#demoPill').hidden = true;
  const err = $('#loginErr'); if (msg) { err.hidden = false; err.textContent = msg; } else err.hidden = true;
  $('#loginKey').value = ''; $('#loginKey').focus();
}
async function showApp() {
  $('#login').hidden = true; $('#app').hidden = false;
  $('#demoPill').hidden = !api.session.me.demo;
  buildNav(); buildFoot();
  window.addEventListener('hashchange', go);
  await go();
  startPolling();
}

async function go() {
  const next = parseHash();
  // same page, only the part after the slash changed (an open payment): let the page handle it, no re-mount
  if (active && next.id === route && active.page.onSub) { await active.page.onSub(next.sub, next.params); return; }
  closeDrawer();
  if (active && active.page.unmount) active.page.unmount();
  route = next.id; markNav(route);
  const main = $('#main'); clear(main);
  active = { page: ROUTES.find(r => r.id === route).page };
  try { await active.page.mount(main, next.params, next.sub); }
  catch (e) { showError(main, e); }
  window.scrollTo(0, 0);
}

/** Every failure ends up here: a plain message and a way to retry. 401 goes back to sign-in. */
function showError(root, e) {
  if (e instanceof api.ApiFail && e.status === 401) { showLogin(api.describe(e)); return; }
  clear(root);
  root.appendChild(h('div', { class: 'panel' }, h('div', { class: 'pb' },
    h('div', { class: 'errbox', role: 'alert' }, api.describe(e)),
    h('div', { class: 'row-actions' }, h('button', { class: 'btn', type: 'button', on: { click: () => go() } }, 'Try again')))));
}

// ---- live updates: poll a tiny counters endpoint, refetch only when something moved ---------------------------
function startPolling() { stopPolling(); tick(); timer = setInterval(tick, 2000); document.addEventListener('visibilitychange', onVis); }
function stopPolling() { if (timer) clearInterval(timer); timer = null; document.removeEventListener('visibilitychange', onVis); }
function onVis() { if (!document.hidden) tick(); }
async function tick() {
  if (document.hidden || busy) return;
  busy = true;
  try {
    const c = await api.get('/changes');
    const key = JSON.stringify(c);
    setLive(true); failures = 0;
    if (lastChange && key !== lastChange && active && active.page.refresh) { try { await active.page.refresh(); } catch (e) { if (e instanceof api.ApiFail && e.status === 401) showLogin(api.describe(e)); } }
    lastChange = key;
  } catch (e) {
    failures++; setLive(false);
    if (e instanceof api.ApiFail && e.status === 401) showLogin(api.describe(e));
  } finally { busy = false; }
}
/** Pages call this after they changed something, so the screen updates at once. */
function changed() { lastChange = ''; tick(); }
hooks.changed = changed; hooks.showError = showError;

async function start() {
  $('#loginForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    const input = $('#loginKey'); const key = input.value.trim(); input.value = '';
    const btn = $('#loginBtn'); btn.disabled = true;
    try { await api.login(key); await api.me(); await showApp(); }
    catch (e) { showLogin(e instanceof api.ApiFail && e.status === 401 ? 'That key was not accepted. Use a test key printed by `bloodpay init`.' : api.describe(e)); }
    finally { btn.disabled = false; }
  });
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { const s = $('#search'); if (s) { e.preventDefault(); s.focus(); } }
  });
  initDrawer();
  try { await api.me(); await showApp(); } catch (e) { showLogin(e instanceof api.ApiFail && e.status === 0 ? api.describe(e) : ''); }
}
start();
