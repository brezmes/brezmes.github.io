// Service worker: offline shell + cached photos/audio, with Range support for iOS media.
const SHELL = 'gx-shell-v2';
const MEDIA = 'gx-media-v1';
const SHELL_FILES = ['./', './index.html', './data.js', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('gx-shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function rangeResponse(req, resp) {
  const range = req.headers.get('range');
  if (!range || resp.type === 'opaque') return resp;
  const buf = await resp.arrayBuffer();
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const size = buf.byteLength;
  let start = m && m[1] ? parseInt(m[1], 10) : 0;
  let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
  if (m && !m[1] && m[2]) { start = size - parseInt(m[2], 10); end = size - 1; }
  end = Math.min(end, size - 1);
  return new Response(buf.slice(start, end + 1), {
    status: 206, statusText: 'Partial Content',
    headers: { 'Content-Type': resp.headers.get('Content-Type') || 'audio/mpeg', 'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes' }
  });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isMedia = url.hostname === 'upload.wikimedia.org' || /\/audio\//.test(url.pathname);
  if (isMedia) {
    e.respondWith((async () => {
      const key = url.href;
      const hit = await caches.match(key, { ignoreVary: true });
      if (hit) return rangeResponse(req, hit);
      try {
        // Fetch the whole file (no Range) so it can be cached, then answer the range.
        const full = url.hostname === 'upload.wikimedia.org' ? await fetch(key, { mode: 'no-cors' }) : await fetch(key);
        if (full.ok || full.type === 'opaque') {
          const c = await caches.open(MEDIA); await c.put(key, full.clone());
        }
        return rangeResponse(req, full);
      } catch (err) { return Response.error(); }
    })());
    return;
  }
  if (url.origin === location.origin) {
    // Shell: network first (to get updates), cache fallback (offline).
    e.respondWith(fetch(req).then(r => { if (r.ok) caches.open(SHELL).then(c => c.put(req, r.clone())); return r; })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./index.html'))));
  }
});
