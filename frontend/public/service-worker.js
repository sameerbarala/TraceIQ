// TraceIQ does not use a service worker. Another project previously served on this origin (localhost:5173) may have
// left one in the browser, which then shows that project's cached page. This replaces it and removes itself.
// It must never be registered by TraceIQ. Cached data from the other project is left alone.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: "window" })) client.navigate(client.url);
  })());
});
