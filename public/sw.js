// clocked. service worker
//
// Caches only the static app shell: hashed build assets, icons, and the
// (identical-for-everyone, data-free) HTML of each page. It never touches
// Supabase requests — those are cross-origin and pass straight through — so
// no authenticated data is ever stored here.
//
// It also shows Web Push notifications (session started/stopped). Every push
// must show a notification — Safari revokes the subscription otherwise.
const VERSION = "v2";
const ASSETS = `clocked-assets-${VERSION}`;
const PAGES = `clocked-pages-${VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(PAGES)
      .then((c) => c.addAll(["/offline.html"]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== ASSETS && k !== PAGES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Content-hashed, immutable: cache first.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  // Pages: network first so deploys land immediately; fall back to the last
  // good copy, then to a plain offline page.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(PAGES);
        try {
          const res = await fetch(req);
          if (res.ok) cache.put(url.pathname, res.clone());
          return res;
        } catch {
          return (await cache.match(url.pathname)) || (await cache.match("/")) || (await cache.match("/offline.html"));
        }
      })(),
    );
  }
});

// ───────────────────────────── push notifications ─────────────────────────────

const ICON = "/icons/icon-192.png";

/** Only ever open pages on this origin. */
function sameOriginUrl(raw) {
  try {
    const url = new URL(typeof raw === "string" && raw ? raw : "/", self.location.origin);
    return url.origin === self.location.origin ? url.href : new URL("/", self.location.origin).href;
  } catch {
    return new URL("/", self.location.origin).href;
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = (event.data && event.data.json()) || {};
  } catch {
    try {
      data = { body: event.data ? event.data.text() : "" };
    } catch {
      data = {};
    }
  }
  if (typeof data !== "object" || data === null) data = {};
  const title = typeof data.title === "string" && data.title ? data.title.slice(0, 120) : "clocked.";
  const options = {
    body: typeof data.body === "string" ? data.body.slice(0, 240) : "",
    icon: ICON,
    badge: ICON,
    data: { url: sameOriginUrl(data.url) },
  };
  if (typeof data.tag === "string" && data.tag) {
    options.tag = data.tag.slice(0, 100);
    options.renotify = true; // a stop replacing a start should still alert
  }
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = sameOriginUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
