import { h, svg, setKids, icon, badge, money, inr, compact, fmtDay, fmtTime, initials, providerName } from './util.js';
import * as api from './api.js';
import { hooks } from './bus.js';
import { paymentsTable } from './page-payments.js';

let root = null, days = 30, data = null;

export async function mount(el) {
  root = el;
  el.appendChild(h('div', { class: 'phead' },
    h('div', {}, h('h1', {}, 'Overview'), h('div', { class: 'desc' }, 'Money in, success rate and refunds across all providers, from the live API.')),
    h('div', { class: 'acts' }, rangeSeg(), h('a', { class: 'btn', href: '#/simulator' }, icon('play'), 'Run simulator'))));
  el.appendChild(h('div', { id: 'ovBody' }, h('div', { class: 'skeleton' })));
  await refresh();
}
export function unmount() { root = null; }

function rangeSeg() {
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Range' }, [7, 30, 90].map(d =>
    h('button', { type: 'button', class: d === days ? 'on' : '', 'aria-pressed': d === days ? 'true' : 'false', on: { click: () => { days = d; if (root) { root.querySelector('.seg').replaceWith(rangeSeg()); refresh(); } } } }, d + ' days')));
}

export async function refresh() {
  if (!root) return;
  const [summary, series, pays] = await Promise.all([api.get('/summary'), api.get('/summary/series?days=' + days + '&currency=INR'), api.getAll('/payments', 1000)]);
  data = { summary, series, pays };
  paint();
}

function areaChart(vals, labels) {
  // the drawing is as wide as the screen allows, so its text stays the same size on a phone
  const W = window.innerWidth < 640 ? Math.max(290, window.innerWidth - 84) : 720, H = 250, pl = 52, pr = 10, pt = 16, pb = 32;
  const max = Math.max(1, ...vals) * 1.12;
  const x = i => pl + (W - pl - pr) * (vals.length === 1 ? 0 : i / (vals.length - 1));
  const y = v => pt + (H - pt - pb) * (1 - v / max);
  const pts = vals.map((v, i) => [x(i), y(v)]);
  let d = 'M' + pts[0][0] + ',' + pts[0][1];
  for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; const cx = (x0 + x1) / 2; d += ' C' + cx + ',' + y0 + ' ' + cx + ',' + y1 + ' ' + x1 + ',' + y1; }
  const area = d + ' L' + pts[pts.length - 1][0] + ',' + (H - pb) + ' L' + pts[0][0] + ',' + (H - pb) + ' Z';
  const s = svg('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Net revenue per day' });
  const defs = svg('defs', {}, svg('linearGradient', { id: 'ag', x1: 0, y1: 0, x2: 0, y2: 1 }, svg('stop', { offset: 0, 'stop-color': '#C8102E', 'stop-opacity': '.38' }), svg('stop', { offset: 1, 'stop-color': '#C8102E', 'stop-opacity': '0' })));
  s.appendChild(defs);
  for (let g = 0; g <= 4; g++) {
    const v = max * g / 4, yy = y(v);
    s.appendChild(svg('line', { x1: pl, x2: W - pr, y1: yy, y2: yy, stroke: '#2A2A2E', 'stroke-dasharray': g ? '3 4' : '0' }));
    const t = svg('text', { x: pl - 10, y: yy + 4, 'text-anchor': 'end', fill: '#9A9A9F', 'font-size': 11, 'font-family': 'Inter, sans-serif' }); t.textContent = compact(Math.round(v)); s.appendChild(t);
  }
  s.appendChild(svg('path', { d: area, fill: 'url(#ag)' }));
  s.appendChild(svg('path', { d, fill: 'none', stroke: '#E01B3C', 'stroke-width': 2.4, 'stroke-linejoin': 'round' }));
  const last = pts[pts.length - 1];
  s.appendChild(svg('circle', { cx: last[0], cy: last[1], r: 5, fill: '#0B0B0C', stroke: '#E01B3C', 'stroke-width': 2.5 }));
  const step = Math.max(1, Math.ceil(labels.length / 7));
  labels.forEach((l, i) => { if (i % step !== 0 && i !== labels.length - 1) return;
    const xx = x(i); const t = svg('text', { x: xx, y: H - 10, 'text-anchor': i === labels.length - 1 ? 'end' : (i === 0 ? 'start' : 'middle'), fill: '#9A9A9F', 'font-size': 11, 'font-family': 'Inter, sans-serif' }); t.textContent = l; s.appendChild(t); });
  return s;
}

function paint() {
  if (!root) return;
  const { summary, series, pays } = data;
  const body = root.querySelector('#ovBody');
  const inr_ = (summary.currencies || []).find(c => c.currency === 'INR') || { gross_captured: 0, refunded: 0 };
  const since = series.days.length ? series.days[0].day : '';
  const rangeDays = series.days;
  const revenue = rangeDays.reduce((a, d) => a + d.captured - d.refunded, 0);
  const refunds = rangeDays.reduce((a, d) => a + d.refunded, 0);
  const gross = rangeDays.reduce((a, d) => a + d.captured, 0);
  const total = rangeDays.reduce((a, d) => a + d.payments, 0);
  const failed = rangeDays.reduce((a, d) => a + d.failed, 0);
  const cutoff = rangeDays.length ? Date.parse(since + 'T00:00:00Z') / 1000 : 0;
  const inRange = pays.filter(p => p.currency === 'INR' && p.created_at >= cutoff);
  const ok = inRange.filter(p => ['captured', 'partially_refunded', 'refunded'].includes(p.state)).length;
  const bad = inRange.filter(p => ['failed', 'cancelled'].includes(p.state)).length;
  const rate = ok + bad === 0 ? null : Math.round(ok * 1000 / (ok + bad)) / 10;
  const refundedN = inRange.filter(p => p.refunded > 0).length;
  const kept = inRange.filter(p => p.state === 'captured').length;
  const other = Math.max(0, inRange.length - kept - refundedN - bad);
  const outcomes = [['Captured, kept', kept, '#3FB950'], ['Refunded / partial', refundedN, '#C8102E'], ['Failed', bad, '#F85149'], ['Pending / other', other, '#E3B341']];
  const recent = [...pays].sort((a, b) => b.created_at - a.created_at).slice(0, 6);
  const provs = {};
  for (const p of pays) provs[p.provider] = (provs[p.provider] || 0) + p.captured;
  const provRows = Object.entries(provs).sort((a, b) => b[1] - a[1]);
  const provTotal = provRows.reduce((a, r) => a + r[1], 0);

  const kpi = (label, value, note, accent) => h('div', { class: 'kpi' + (accent ? ' accent' : '') }, h('div', { class: 'k' }, label), h('div', { class: 'kpi-v' }, value), h('div', { class: 'd' }, note));
  const kpis = h('div', { class: 'grid kpis' },
    kpi('Revenue \u00B7 last ' + days + ' days', inr(revenue), 'net of ' + inr(refunds) + ' refunded', true),
    kpi('Success rate', rate === null ? '\u2014' : rate.toFixed(1) + '%', ok + ' of ' + (ok + bad) + ' finished payments captured'),
    kpi('Refunds', inr(refunds), gross > 0 ? (refunds * 100 / gross).toFixed(2) + '% of ' + inr(gross) + ' captured' : 'nothing captured yet'),
    kpi('Failed payments', String(bad), summary.open_reviews + ' open reviews \u00B7 ' + summary.dead_letters + ' dead letters'));
  const chartPanel = h('div', { class: 'panel' },
    h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'Revenue'), h('div', { class: 'sub' }, 'by day of creation \u00B7 captured minus refunds')),
      h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'lg-red' }), 'Net revenue'))),
    h('div', { class: 'pb' }, total === 0 ? h('div', { class: 'empty' }, 'No payments in this range yet. Run the simulator or use the demo shop.') :
      areaChart(rangeDays.map(d => d.captured - d.refunded), rangeDays.map(d => fmtDay(d.day)))));
  const outcomePanel = h('div', { class: 'panel' },
    h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'Payment outcomes'), h('div', { class: 'sub' }, inRange.length + ' payments \u00B7 each counted once'))),
    h('div', { class: 'pb' },
      h('div', { class: 'stack' }, outcomes.map(o => h('span', { class: 'seg-bar', 'data-w': inRange.length ? Math.round(o[1] * 100 / inRange.length) : 0, 'data-c': o[2] }))),
      outcomes.map(o => h('div', { class: 'list-row' }, h('span', {}, h('i', { class: 'dotc', 'data-c': o[2] }), o[0]), h('span', { class: 'num' }, h('b', {}, String(o[1])))))));
  const recentPanel = h('div', { class: 'panel' },
    h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'Recent payments')), h('a', { class: 'btn sm', href: '#/payments' }, 'View all')),
    h('div', { class: 'tw ov-gap' }, paymentsTable(recent, true)));
  const provPanel = h('div', { class: 'panel' },
    h('div', { class: 'ph' }, h('div', {}, h('h2', {}, 'By provider'), h('div', { class: 'sub' }, 'Share of captured volume'))),
    h('div', { class: 'pb' },
      provRows.length === 0 ? h('div', { class: 'empty' }, 'Nothing captured yet.') :
        h('div', { class: 'bars-h' }, provRows.map(([name, v]) => h('div', { class: 'row' }, h('span', {}, providerName(name)), h('div', { class: 'track' }, h('div', { class: 'fill', 'data-w': provTotal ? Math.round(v * 100 / provTotal) : 0 })), h('span', { class: 'v' }, compact(v))))),
      h('div', { class: 'note ov-gap' }, 'The simulator is always on; Stripe and Razorpay appear here once their test keys are set.')));
  setKids(body, kpis, h('div', { class: 'grid two' }, chartPanel, outcomePanel), h('div', { class: 'grid two' }, recentPanel, provPanel));
  applyData(body);
}

/** Widths and colours come from data attributes (the page has no inline styles, so the CSP can stay strict). */
export function applyData(scope) {
  for (const el of scope.querySelectorAll('[data-w]')) el.style.width = el.dataset.w + '%';
  for (const el of scope.querySelectorAll('[data-c]')) { if (el.classList.contains('seg-bar')) el.style.background = el.dataset.c; else if (el.classList.contains('dotc')) el.style.background = el.dataset.c; }
}
