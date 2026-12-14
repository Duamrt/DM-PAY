// DM Pay: o cache contém apenas a tela sem conexão e arquivos públicos de instalação.
const PREFIX = 'dmpay-mobile-';
const CACHE = 'dmpay-mobile-v12141216';
const BUILD = CACHE.slice(PREFIX.length);
const PUBLIC_FILES = [
  '/offline.html', '/manifest.json', '/icon-192.png', '/icon-512.png',
  '/icon.svg', '/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(PUBLIC_FILES.map(path => new Request(path, { cache:'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'DMPAY_BUILD' && event.ports[0]) event.ports[0].postMessage(BUILD);
});

async function offlinePage() {
  try {
    const saved = await caches.match('/offline.html', { cacheName:CACHE });
    if (saved) return saved;
  } catch (_) {
    // Uma versão antiga aberta pode apagar os caches durante a primeira troca.
  }
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Sem conexão · DM Pay</title>
    <style>body{margin:18vh auto 0;padding:24px;max-width:350px;background:#0A0B0E;color:#F2F4F7;font:16px/1.5 system-ui}a{color:#80BAFF}</style>
    <h1>Sem conexão</h1><p>Conecte-se à internet para consultar os valores do DM Pay.</p>
    <p><a href="/mobile.html">Tentar de novo</a></p><small>Build ${BUILD}</small></html>`,
    { headers:{ 'Content-Type':'text/html; charset=UTF-8', 'Cache-Control':'no-store' } });
}

async function navegar(request) {
  try {
    const response = await fetch(request, { cache:'no-store' });
    if (![502,503,504].includes(response.status)) return response;
  } catch (_) {
    // Sem rede: a abertura do aplicativo leva à tela pública de reconexão.
  }
  return offlinePage();
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(navegar(request));
  } else if (!url.search && PUBLIC_FILES.includes(url.pathname)) {
    event.respondWith(caches.match(request, { cacheName:CACHE }).catch(() => undefined)
      .then(saved => saved || fetch(request)));
  } else if (request.destination === 'script' && url.pathname.endsWith('.js')) {
    event.respondWith(fetch(request, { cache:'no-cache' }));
  }
});
