/* PWA Service Worker：只處理 Web Push 顯示與點擊，不快取任何頁面（避免舊版畫面卡住）。
 * 不含任何金鑰。M1 後端送的是 data 訊息：{ data: { title, body, kind } }，FCM 轉成 Web Push 後會包在 payload.data 內。
 * iPhone 必須先「加入主畫面」並從主畫面開啟（iOS 16.4 以上）才收得到。 */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

function readPayload(event) {
  var p = {};
  try { p = event.data ? event.data.json() : {}; } catch (err) { p = { body: event.data ? event.data.text() : '' }; }
  var d = p.data || {};
  var n = p.notification || {};
  return {
    title: d.title || n.title || p.title || '心巢開發',
    body: d.body || n.body || p.body || '',
    kind: d.kind || p.kind || ''
  };
}

self.addEventListener('push', function (event) {
  var m = readPayload(event);
  event.waitUntil(self.registration.showNotification(m.title, {
    body: m.body,
    lang: 'zh-TW',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: m.kind || 'hearthome',
    renotify: true,
    data: { kind: m.kind }
  }));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      if ('focus' in list[i]) return list[i].focus();
    }
    return self.clients.openWindow('./');
  }));
});
