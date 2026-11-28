/* Uras English Cup - small Cloudflare Worker for the Parent Dashboard.
   Paste this whole file into a Cloudflare Worker and bind a KV namespace named DB.
   It keeps: which weeks are open (set by the parent), the last visits (time, IP, city, device)
   and the latest progress of each device. Only someone with the parent password can read the log
   or change the weeks; the page itself only sends its own visits and reads which weeks are open. */

const SALT = 'uras-english-cup:';
const HASH = 'bf086368750298a5ee1846e315ab88c0fb40c75042df92fbdbb332617425081f'; // same as PARENT_HASH in the page
const MAX_LOG = 500;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });

async function sha256hex(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
const num = v => (Number.isFinite(+v) ? +v : 0);

async function getState(env) {
  const s = await env.DB.get('state', 'json');
  return s || { closed: {}, log: [], devices: {} };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');

    // Which weeks are closed (public, the game needs it)
    if (path === '/settings' && request.method === 'GET') {
      const s = await getState(env);
      return json({ closed: s.closed || {} });
    }

    // A visit / progress update from the game
    if (path === '/visit' && request.method === 'POST') {
      let b = {};
      try { b = await request.json(); } catch (e) { return json({ ok: false }, 400); }
      const cf = request.cf || {};
      const s = await getState(env);
      const dev = clip(b.dev, 24) || 'unknown';
      const entry = {
        t: Date.now(),
        ip: clip(request.headers.get('CF-Connecting-IP'), 64),
        city: clip(cf.city, 40),
        country: clip(cf.country, 4),
        dev,
        ua: clip(b.ua, 40),
        ev: clip(b.ev, 24),
        week: num(b.week),
        td: num(b.td),
        total: num(b.total),
        pts: num(b.pts),
        min: num(b.min),
      };
      s.log.unshift(entry);
      if (s.log.length > MAX_LOG) s.log.length = MAX_LOG;
      s.devices[dev] = {
        last: entry.t, ip: entry.ip, city: entry.city, ua: entry.ua, week: entry.week,
        td: entry.td, total: entry.total, pts: entry.pts, stars: num(b.stars), streak: num(b.streak),
        cars: num(b.cars), min: entry.min, day: clip(b.day, 10), days: (b.days && typeof b.days === 'object') ? b.days : {},
        weeks: Array.isArray(b.weeks) ? b.weeks.slice(0, 12).map(num) : [],
      };
      await env.DB.put('state', JSON.stringify(s));
      return json({ ok: true, closed: s.closed || {} });
    }

    // Parent: read everything or change the weeks (needs the parent password)
    if (path === '/admin' && request.method === 'POST') {
      let b = {};
      try { b = await request.json(); } catch (e) { return json({ ok: false }, 400); }
      const ok = (await sha256hex(SALT + String(b.pw || '').trim())) === HASH;
      if (!ok) return json({ ok: false, error: 'password' }, 403);
      const s = await getState(env);
      if (b.action === 'setWeeks' && b.closed && typeof b.closed === 'object') {
        const closed = {};
        for (let n = 1; n <= 12; n++) if (b.closed[n]) closed[n] = true;
        s.closed = closed;
        await env.DB.put('state', JSON.stringify(s));
      }
      if (b.action === 'delDevice' && b.dev) {
        const dev = String(b.dev);
        delete s.devices[dev];
        s.log = s.log.filter(e => e.dev !== dev);
        await env.DB.put('state', JSON.stringify(s));
      }
      if (b.action === 'clearLog') {
        s.log = [];
        await env.DB.put('state', JSON.stringify(s));
      }
      return json({ ok: true, closed: s.closed || {}, log: s.log, devices: s.devices });
    }

    return json({ ok: true, name: 'uras-api', v: 2 });
  },
};
