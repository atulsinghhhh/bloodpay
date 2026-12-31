// The one place the page talks to the server. It uses the browser SESSION (an HttpOnly cookie the page cannot read)
// and the CSRF token (kept in memory only): the API key is never stored, never sent again, never in a URL.
let csrf = '';
export const session = { me: null };
export class ApiFail extends Error {
  constructor(status, code, message, body) { super(message); this.status = status; this.code = code; this.body = body; }
}

export function setCsrf(t) { csrf = t || ''; }

async function call(method, path, body, headers = {}) {
  const init = { method, credentials: 'same-origin', headers: { 'Accept': 'application/json', ...headers } };
  if (method !== 'GET' && method !== 'HEAD') init.headers['X-CSRF-Token'] = csrf;
  if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(path, init); }
  catch (e) { throw new ApiFail(0, 'unreachable', 'The server could not be reached. Is it still running?', null); }
  let data = null;
  const text = await res.text();
  if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
  if (!res.ok) {
    const er = data && data.error ? data.error : {};
    throw new ApiFail(res.status, er.code || 'error', er.message || ('Request failed (' + res.status + ')'), data);
  }
  return data;
}
export const get = p => call('GET', '/ui/api' + p);
export const post = (p, b, h) => call('POST', '/ui/api' + p, b === undefined ? {} : b, h);
export const del = p => call('DELETE', '/ui/api' + p);

export async function login(key) { const r = await call('POST', '/ui/session', { key }); csrf = r.csrf; return r; }
export async function me() { const r = await call('GET', '/ui/me'); csrf = r.csrf; session.me = r; return r; }
export async function logout() { try { await call('DELETE', '/ui/session'); } finally { csrf = ''; session.me = null; } }

/** All pages of a listing (follows the cursor), at most `max` items. */
export async function getAll(path, max = 1000) {
  const out = []; let cur = '';
  for (let i = 0; i < 50 && out.length < max; i++) {
    const sep = path.includes('?') ? '&' : '?';
    const r = await get(path + sep + 'limit=200' + (cur ? '&cursor=' + encodeURIComponent(cur) : ''));
    out.push(...r.data);
    if (!r.has_more) break;
    cur = r.next_cursor;
  }
  return out;
}

export function describe(e) {
  if (e instanceof ApiFail) {
    if (e.status === 0) return e.message;
    if (e.status === 401) return 'Your session ended. Sign in again.';
    if (e.status === 403) return e.message;
    return e.message;
  }
  return 'Something went wrong in the page.';
}
