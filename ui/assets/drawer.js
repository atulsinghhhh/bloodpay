// The right-hand detail drawer: Esc or the scrim closes it, focus moves in and comes back.
import { $, clear } from './util.js';

let current = null;   // { id, render, onClose }
let opener = null;

export function drawerOpen() { return current !== null; }
export function drawerId() { return current ? current.id : null; }

export function openDrawer(id, titleId, buildBody, onClose) {
  const d = $('#drawer');
  opener = document.activeElement;
  current = { id, onClose };
  clear(d); d.appendChild(buildBody());
  d.setAttribute('aria-hidden', 'false');
  d.classList.add('on'); $('#scrim').classList.add('on');
  const first = d.querySelector('button, a, input, select');
  if (first) first.focus();
}
/** Replace the contents (live refresh) without losing the open state. */
export function refreshDrawer(buildBody) {
  if (!current) return;
  const d = $('#drawer');
  const scroller = d.querySelector('.db'); const top = scroller ? scroller.scrollTop : 0;
  const active = document.activeElement && d.contains(document.activeElement) ? document.activeElement.id : '';
  clear(d); d.appendChild(buildBody());
  const s2 = d.querySelector('.db'); if (s2) s2.scrollTop = top;
  if (active) { const el = d.querySelector('#' + CSS.escape(active)); if (el) el.focus(); }
}
export function closeDrawer() {
  if (!current) return;
  const cb = current.onClose; current = null;
  const d = $('#drawer');
  d.classList.remove('on'); d.setAttribute('aria-hidden', 'true'); $('#scrim').classList.remove('on');
  clear(d);
  if (cb) cb();
  if (opener && opener.focus && document.contains(opener)) opener.focus();
}
export function initDrawer() {
  $('#scrim').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && current && !$('#modalRoot').firstChild) closeDrawer();
    if (e.key === 'Tab' && current && !$('#modalRoot').firstChild) {
      const d = $('#drawer'); const f = [...d.querySelectorAll('button, a[href], input, select')].filter(x => !x.disabled);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
}
