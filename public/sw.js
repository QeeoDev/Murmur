/* Murmur · Service Worker
   只做两件事：让手机（Android / iOS 已装到主屏幕）能弹出系统通知，
   以及在点通知时回到对应会话。业务逻辑全部在主线程里。 */

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', function (event) {
  var data = (event.notification && event.notification.data) || {};
  event.notification.close();
  var conv = data.conv || '';
  var target = data.url || (conv ? '/?conv=' + encodeURIComponent(conv) : '/');

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      var sameOrigin = self.registration && self.registration.scope
        ? self.registration.scope.replace(/\/$/, '')
        : self.location.origin;
      for (var i = 0; i < list.length; i++) {
        var client = list[i];
        if (client.url.indexOf(sameOrigin) !== 0) continue;
        if (conv && client.postMessage) {
          try { client.postMessage({ t: 'open-conv', conv: conv }); } catch (e) { /* 忽略 */ }
        }
        if (client.focus) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return null;
    })
  );
});
