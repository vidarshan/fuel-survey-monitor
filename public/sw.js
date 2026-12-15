// Network-first for the app shell (so updates always arrive), cache fallback offline.
// API calls are never cached.
const CACHE = "shell";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("/")))
  );
});

// Survey notifications: encrypted JSON payload {title, body, slot, kind} from the reminders Worker.
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch {}
  e.waitUntil(self.registration.showNotification(d.title || "Survey reminder", {
    body: d.body || "Open the app to check today's surveys.",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: d.slot ? `survey-${d.slot}-${d.kind}` : "survey",
    renotify: true,
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) =>
    cs.length ? cs[0].focus() : self.clients.openWindow("/")));
});
