  /* --------------------------------- 主题 ---------------------------------- */

  function themeMode() {
    try { return localStorage.getItem('mm-theme') || 'auto'; } catch (e) { return 'auto'; }
  }

  /* ------------------------------- 通知偏好 -------------------------------- */
  // on 总开关；messages 新消息；groups 群消息；requests 好友申请；preview 是否显示内容

  var NOTIFY_KEYS = ['on', 'messages', 'groups', 'requests', 'preview'];

  function notifyPrefs() {
    var def = { on: false, messages: true, groups: true, requests: true, preview: true };
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem('mm-notify-prefs') || 'null'); } catch (e) { saved = null; }
    if (saved && typeof saved === 'object') {
      NOTIFY_KEYS.forEach(function (k) {
        if (typeof saved[k] === 'boolean') def[k] = saved[k];
      });
      return def;
    }
    // 兼容旧的单一开关
    try { if (localStorage.getItem('mm-notify') === '1') def.on = true; } catch (e) { /* 忽略 */ }
    return def;
  }

  function saveNotifyPrefs(patch) {
    var next = notifyPrefs();
    Object.keys(patch || {}).forEach(function (k) { next[k] = !!patch[k]; });
    try { localStorage.setItem('mm-notify-prefs', JSON.stringify(next)); } catch (e) { /* 忽略 */ }
    try { localStorage.setItem('mm-notify', next.on ? '1' : '0'); } catch (e) { /* 忽略 */ }
    return next;
  }

  function notifyEnabled() {
    return notifyPrefs().on;
  }

  /* --------------------------- 系统通知（含手机） --------------------------- */
  // 桌面 Chrome 用 new Notification 就行，但 Android Chrome 和 iOS（已装到主屏幕）
  // 必须走 Service Worker 的 showNotification，否则构造器会直接抛错。

  var swReg = null;
  var swPromise = null;

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return Promise.resolve(null);
    if (swPromise) return swPromise;
    swPromise = navigator.serviceWorker.register('/sw.js').then(function (reg) {
      swReg = reg;
      return reg;
    }).catch(function () {
      swPromise = null;
      return null;
    });
    navigator.serviceWorker.addEventListener('message', function (e) {
      var d = e.data || {};
      if (d.t === 'open-conv' && d.conv && findConv(d.conv)) openConv(d.conv);
    });
    return swPromise;
  }

  function notifySupported() {
    return 'Notification' in window;
  }

  function isIOSDevice() {
    var ua = navigator.userAgent || '';
    if (/iP(hone|ad|od)/.test(ua)) return true;
    return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  }

  function isInstalledApp() {
    if (navigator.standalone === true) return true;
    try { return window.matchMedia('(display-mode: standalone)').matches; } catch (e) { return false; }
  }

  /**
   * 通知权限状态：
   *   ok 已授权 / default 可以申请 / denied 被浏览器拒绝
   *   install iOS 需要先「添加到主屏幕」 / insecure 非 HTTPS / unsupported 不支持
   */
  function notifyPermissionState() {
    if (!window.isSecureContext) return 'insecure';
    if (!('Notification' in window)) return 'unsupported';
    if (isIOSDevice() && !isInstalledApp()) return 'install';
    var p = Notification.permission;
    if (p === 'granted') return 'ok';
    if (p === 'denied') return 'denied';
    return 'default';
  }

  function notifyPermissionHint(state) {
    if (state === 'ok') return '';
    if (state === 'install') return 'iPhone / iPad 需要先把本站「添加到主屏幕」，再从主屏幕打开才能接收通知。';
    if (state === 'denied') return '浏览器已禁止本站通知，请在浏览器的网站设置里重新允许。';
    if (state === 'insecure') return '通知需要 HTTPS 访问，当前地址不安全。';
    if (state === 'unsupported') return '当前浏览器不支持系统通知。';
    return '';
  }

  function requestNotifyPermission() {
    var state = notifyPermissionState();
    if (state === 'ok' || state === 'install' || state === 'unsupported' ||
      state === 'insecure' || state === 'denied') {
      return Promise.resolve(state);
    }
    return new Promise(function (resolve) {
      var settled = false;
      function done(p) {
        if (settled) return;
        settled = true;
        resolve(p === 'granted' ? 'ok' : (p === 'denied' ? 'denied' : 'default'));
      }
      try {
        var ret = Notification.requestPermission(done);
        if (ret && ret.then) ret.then(done).catch(function () { done('denied'); });
      } catch (e) {
        done('denied');
      }
    });
  }

  function canNotify() {
    return notifyPermissionState() === 'ok';
  }

  function legacyNotification(title, opts) {
    var n;
    try {
      n = new Notification(title, {
        body: opts.body,
        icon: opts.icon,
        tag: opts.tag
      });
    } catch (e) {
      return false;
    }
    n.onclick = function () {
      window.focus();
      if (opts.onClick) opts.onClick();
      n.close();
    };
    return true;
  }

  /** 统一出口：能用 Service Worker 就用它（手机必需），否则退回 Notification */
  function showSystemNotification(title, opts) {
    opts = opts || {};
    if (!canNotify()) return;
    var payload = {
      body: String(opts.body || '').slice(0, 160),
      icon: opts.icon || '/icon.svg',
      badge: '/icon.svg',
      tag: opts.tag || '',
      data: opts.data || {}
    };
    function viaSw(reg) {
      if (!reg || !reg.showNotification) return false;
      try {
        reg.showNotification(title, payload);
        return true;
      } catch (e) {
        return false;
      }
    }
    if (viaSw(swReg)) return;
    if ('serviceWorker' in navigator) {
      registerServiceWorker().then(function (reg) {
        if (!viaSw(reg)) legacyNotification(title, opts);
      });
      return;
    }
    legacyNotification(title, opts);
  }

  function notifyMessage(m) {
    if (!m || m.senderId === S.me.id) return;
    var prefs = notifyPrefs();
    if (!prefs.on || !prefs.messages) return;
    if (!canNotify()) return;
    if (document.hasFocus() && viewingConv(m.conversationId)) return;
    var c = findConv(m.conversationId);
    if (c && c.muted) return;
    if (c && c.kind === 'group' && !prefs.groups) return;
    var sender = m.sender ? m.sender.displayName : '新消息';
    var title = c && c.kind === 'group' ? sender + ' · ' + c.title : sender;
    var body = prefs.preview ? messagePreview(m) : '你收到一条新消息';
    showSystemNotification(title, {
      body: body,
      tag: 'mm-' + m.conversationId,
      data: {
        conv: m.conversationId,
        url: '/?conv=' + encodeURIComponent(m.conversationId)
      },
      onClick: function () {
        if (findConv(m.conversationId)) openConv(m.conversationId);
      }
    });
  }

  // 好友申请：桌面通知 + 联系人红点（红点由 renderContactsDot 处理）
  function notifyFriendRequest(u) {
    var prefs = notifyPrefs();
    if (!prefs.on || !prefs.requests) return;
    if (!canNotify()) return;
    var name = (u && (u.displayName || u.username)) || '有人';
    showSystemNotification('新的好友申请', {
      body: name + ' 请求加你为好友',
      tag: 'mm-friend-' + ((u && u.id) || ''),
      data: { url: '/' },
      onClick: function () {
        go('/contacts');
      }
    });
  }

  function applyTheme() {
    var mode = themeMode();
    var dark = mode === 'dark';
    if (mode === 'auto' && window.matchMedia) {
      dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#17181a' : '#ffffff');
    var btn = $('#themeBtn');
    if (btn) {
      clear(btn);
      btn.appendChild(icon(dark ? 'i-sun' : 'i-moon'));
      btn.setAttribute('title', dark ? '切换到浅色' : '切换到深色');
    }
  }

  function toggleTheme() {
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    // 手动切换即固定下来（把 auto 也转成显式 light / dark）
    try { localStorage.setItem('mm-theme', dark ? 'light' : 'dark'); } catch (e) { /* 忽略 */ }
    applyTheme();
  }

