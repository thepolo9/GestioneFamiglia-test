/* GestioneFamiglia — service worker notifiche
   Gestisce: mostra notifica su messaggio, click sulla notifica, push remoto.
   Nessuna cache aggressiva: l'app resta sempre aggiornata dopo un commit. */

const VERSION = 'gf-sw-v1';

self.addEventListener('install', function (event) {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

/* L'app chiede di mostrare una notifica */
self.addEventListener('message', function (event) {
  const d = event.data || {};
  if (d.type === 'SHOW_NOTIFICATION') {
    const title = d.title || 'GestioneFamiglia';
    const options = {
      body: d.body || '',
      tag: d.tag || 'gf-' + Date.now(),
      icon: d.icon || 'icon.svg',
      badge: d.badge || 'icon.svg',
      data: d.data || {},
      renotify: false,
      requireInteraction: false,
      silent: false
    };
    event.waitUntil(self.registration.showNotification(title, options));
  }
  if (d.type === 'PING' && event.source) {
    event.source.postMessage({ type: 'PONG', version: VERSION });
  }
});

/* Push remoto (predisposto: funziona se in futuro arriverà un push dal server) */
self.addEventListener('push', function (event) {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = { title: 'GestioneFamiglia', body: event.data ? event.data.text() : 'Nuovo avviso spese' };
  }
  const title = payload.title || 'GestioneFamiglia';
  const options = {
    body: payload.body || 'Hai un nuovo avviso sulle spese.',
    tag: payload.tag || 'gf-push-' + Date.now(),
    icon: 'icon.svg',
    badge: 'icon.svg',
    data: payload.data || { view: 'scadenze' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

/* Click sulla notifica: porta l'app in primo piano sulla vista giusta */
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const data = event.notification.data || {};
  const view = data.view || 'scadenze';
  const target = './index.html#' + (view === 'pending' ? 'aggiornare' : 'scadenze');

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.url.indexOf('index.html') >= 0 || c.url.endsWith('/')) {
          c.postMessage({ type: 'OPEN_VIEW', view: view });
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});

self.addEventListener('notificationclose', function (event) {
  /* nessuna azione: la notifica è stata ignorata dall'utente */
});
