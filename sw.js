/* vinyl RD service worker (optional).
 * - App page: served from cache immediately, refreshed in the background.
 * - Discogs cover images: cache-first, so covers you have seen load offline.
 * - Discogs API calls are never touched or cached here (the app keeps its data in localStorage).
 */
'use strict';

const SHELL = 'vrd-shell-v1';
const COVERS = 'vrd-covers-v1';
const MAX_COVERS = 1500;
const IMAGE_HOST = /(^|\.)discogs\.com$/;

let corsImages = null; // null = unknown, true/false after the first attempt
let putsSinceTrim = 0;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, COVERS]);
    for (const name of await caches.keys()) if (!keep.has(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (req.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(servePage(event, url));
    return;
  }
  if (req.destination === 'image' && IMAGE_HOST.test(url.hostname) && url.hostname !== 'api.discogs.com') {
    event.respondWith(serveCover(req));
  }
});

async function servePage(event, url) {
  const cache = await caches.open(SHELL);
  const key = url.pathname;
  const cached = await cache.match(key);
  const network = fetch(event.request)
    .then(async (res) => {
      if (res.ok) await cache.put(key, res.clone());
      return res;
    })
    .catch(() => null);
  if (cached) {
    event.waitUntil(network);
    return cached;
  }
  const res = await network;
  return res || new Response('<!doctype html><meta charset="utf-8"><title>Offline</title><body style="background:#000;color:#ede6d8;font:17px -apple-system,sans-serif;padding:60px 24px">Offline – please open vinyl RD once with internet.</body>', {
    status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

async function serveCover(req) {
  const cache = await caches.open(COVERS);
  const hit = await cache.match(req.url);
  if (hit) return hit;

  let res = null;
  if (corsImages !== false) {
    try {
      res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
      corsImages = res.ok || corsImages;
    } catch {
      corsImages = false;
      res = null;
    }
  }
  if (!res) {
    try { res = await fetch(req); } catch { return Response.error(); }
  }
  if (res.ok || res.type === 'opaque') {
    try {
      await cache.put(req.url, res.clone());
      if (++putsSinceTrim >= 25) { putsSinceTrim = 0; trim(cache); }
    } catch { /* storage full: serve without caching */ }
  }
  return res;
}

async function trim(cache) {
  const keys = await cache.keys();
  const excess = keys.length - MAX_COVERS;
  for (let i = 0; i < excess; i++) await cache.delete(keys[i]);
}
