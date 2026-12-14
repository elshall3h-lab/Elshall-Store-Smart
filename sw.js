/* Offline shell, with the page itself network-first.
 *
 * القاعدة هنا:
 *  - صفحة التطبيق (index.html وأي تنقّل) وملف version.json يُقرآن من الشبكة أولاً،
 *    والكاش بديل عند انقطاع الإنترنت فقط. قبل كده كانت الصفحة تُخدَم من الكاش،
 *    فكان كل نشر جديد غير مرئي حتى يمسح المستخدم الـ service worker بنفسه.
 *  - الأصول ذات الاسم المتغيّر (assets/index-XXXX.js و .css) تبقى من الكاش أولاً،
 *    لأن اسمها يتغيّر مع كل بناء، فلا داعي لطلبها من الشبكة كل مرة.
 *  - النسخة الجديدة من العامل تاخد مكانها فوراً بلا أي تدخّل من المستخدم،
 *    ولا تُمسّ قاعدة البيانات (IndexedDB) ولا localStorage إطلاقاً.
 */
const CACHE = 'quyud-v15';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png',
  './favicon-32.png',
  './apple-touch-icon.png',
  './sql-wasm.wasm',
];

const abs = (path) => new URL(path, self.registration.scope).href;

async function precache() {
  const cache = await caches.open(CACHE);
  await Promise.all(CORE.map((u) => cache.add(abs(u)).catch(() => undefined)));
  // The built page loads hashed scripts and styles: cache every one it names so
  // the app opens offline on the very first visit, not only on the second.
  try {
    const res = await fetch(abs('index.html'), { cache: 'reload' });
    const html = await res.text();
    const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map((m) => m[1])
      .filter((u) => !/^(https?:|data:|mailto:|#|\/\/)/.test(u));
    await Promise.all(urls.map((u) => cache.add(new URL(u, abs('')).href).catch(() => undefined)));
  } catch {
    /* partial shell: the fetch handler still fills the cache on first use */
  }
}

self.addEventListener('install', (event) => {
  // النسخة الجديدة تاخد مكانها بمجرد ما تخلص تحميلها، من غير ما نستنى المستخدم
  // يضغط أي حاجة: أي نشر جديد لازم يبان له من أول فتحة.
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// من الشبكة أولاً، والكاش عند الانقطاع فقط.
async function networkFirst(req, key) {
  try {
    const res = await fetch(req, { cache: 'reload' });
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {});
    }
    return res;
  } catch (err) {
    const hit = await caches.match(key);
    if (hit) return hit;
    const shell = await caches.match(abs('index.html'));
    if (shell) return shell;
    throw err;
  }
}

// من الكاش أولاً (الأصول المبنية بأسماء متغيّرة)، مع تحديث صامت في الخلفية.
async function cacheFirst(req) {
  const hit = await caches.match(req);
  if (hit) {
    fetch(req)
      .then((res) => {
        if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone())).catch(() => {});
      })
      .catch(() => {});
    return hit;
  }
  try {
    const res = await fetch(req);
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
    }
    return res;
  } catch (err) {
    const shell = await caches.match(abs('index.html'));
    if (shell) return shell;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  // سكربت العامل نفسه يديره المتصفح، ولا نتدخّل فيه.
  if (url.pathname.endsWith('/sw.js')) return;
  // فحوص النسخة (index.html?t= أو طلب no-store) تمر للشبكة مباشرة بلا كاش.
  if (url.search.indexOf('t=') !== -1) return;
  if (req.cache === 'no-store') return;

  const isDoc = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
  const isVersion = url.pathname.endsWith('/version.json');

  if (isDoc) {
    event.respondWith(networkFirst(req, abs('index.html')));
    return;
  }
  if (isVersion) {
    event.respondWith(networkFirst(req, req.url));
    return;
  }
  event.respondWith(cacheFirst(req));
});
