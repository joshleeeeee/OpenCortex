// Minimal PWA Service Worker for OpenCortex Add-to-Home-Screen installability.
// Keeps all /api/* and document requests live from the user's host without stale caching.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {
  // Pass through directly to network
});
