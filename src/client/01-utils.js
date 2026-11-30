  /* -------------------------------- 基础工具 -------------------------------- */

  function ce(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function icon(id, cls) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', cls || 'ic');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + id);
    use.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#' + id);
    svg.appendChild(use);
    return svg;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  /** 独立聊天窗口（?standalone=1）：没有会话列表，不能像普通页面那样「退出会话」 */
  function isStandaloneWindow() {
    try { return new URLSearchParams(location.search).get('standalone') === '1'; } catch (e) { return false; }
  }

  /** 纯触屏设备：没有鼠标/触控板。用于「Enter 换行而不是发送」等移动端习惯 */
  function isTouchOnly() {
    try {
      return !!(window.matchMedia &&
        window.matchMedia('(pointer: coarse)').matches &&
        !window.matchMedia('(any-pointer: fine)').matches);
    } catch (e) {
      return false;
    }
  }

  /**
   * 触屏长按：按住不动够久就回调（带上按下时的坐标），
   * 中途移动超过 8px 或提前松手则取消；长按已经触发时吞掉随后的点击，
   * 避免松手又额外打开会话 / 消息。
   */
  function bindLongPress(el, handler, delay) {
    var timer = 0;
    var start = null;
    var fired = false;
    function cancel() {
      if (timer) clearTimeout(timer);
      timer = 0;
      start = null;
    }
    el.addEventListener('touchstart', function (e) {
      if (!e.touches || e.touches.length !== 1) return;
      var t = e.touches[0];
      var pt = { x: t.clientX, y: t.clientY };
      start = pt;
      fired = false;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = 0;
        if (!start) return;
        fired = true;
        // 标记长按时间：紧随其后的合成 click 会被统一拦截（见 bindEvents）
        S.longPressAt = Date.now();
        handler(pt, e.target);
      }, delay || 520);
    }, { passive: true });
    el.addEventListener('touchmove', function (e) {
      if (!start || !e.touches || !e.touches.length) return;
      var t = e.touches[0];
      if (Math.abs(t.clientX - start.x) > 8 || Math.abs(t.clientY - start.y) > 8) cancel();
    }, { passive: true });
    el.addEventListener('touchcancel', cancel);
    el.addEventListener('touchend', function (e) {
      var shot = fired;
      cancel();
      fired = false;
      if (shot && e.cancelable) e.preventDefault();
    });
  }

  function fmtClock(ts) {
    var d = new Date(ts * 1000);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function fmtDay(ts) {
    var d = new Date(ts * 1000);
    var n = new Date();
    if (sameDay(d, n)) return '今天';
    var y = new Date(n.getTime() - 86400000);
    if (sameDay(d, y)) return '昨天';
    if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function fmtListTime(ts) {
    if (!ts) return '';
    var d = new Date(ts * 1000);
    var n = new Date();
    if (sameDay(d, n)) return fmtClock(ts);
    var y = new Date(n.getTime() - 86400000);
    if (sameDay(d, y)) return '昨天';
    if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '/' + d.getDate();
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  }

  function fmtLastSeen(ts) {
    if (!ts) return '离线';
    if (Math.floor(Date.now() / 1000) - ts < 120) return '在线';
    var d = new Date(ts * 1000);
    var n = new Date();
    if (sameDay(d, n)) return '今天 ' + fmtClock(ts) + ' 活跃';
    if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日活跃';
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月活跃';
  }

  function fmtSize(n) {
    var size = Number(n) || 0;
    if (size < 1024) return size + ' B';
    if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
    return (size / 1024 / 1024).toFixed(1) + ' MB';
  }

  function initial(name) {
    var s = String(name || '?').trim();
    if (!s) return '?';
    var first = s.charAt(0);
    if (/[\uD800-\uDBFF]/.test(first) && s.length > 1) return s.slice(0, 2);
    return first;
  }

  function hueFor(id) {
    var h = 0;
    var s = String(id || '');
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  }

  function avatarEl(name, hue, size, extra, url) {
    var node = ce('div', 'av' + (extra ? ' ' + extra : ''));
    var h = typeof hue === 'number' ? hue : hueFor(name);
    node.style.width = size + 'px';
    node.style.height = size + 'px';
    node.style.fontSize = Math.round(size * 0.4) + 'px';
    node.style.background = 'hsl(' + h + ', 52%, 50%)';
    if (url) {
      var img = ce('img', 'av-img');
      img.src = url;
      img.alt = name || '';
      img.loading = 'lazy';
      node.appendChild(img);
    } else {
      node.textContent = initial(name);
    }
    return node;
  }

  function userAvatar(u, size, extra) {
    if (!u) return avatarEl('?', 210, size, extra);
    return avatarEl(u.displayName || u.username || '?', u.avatarHue, size, extra, u.avatar || '');
  }

  /** 带在线绿点的头像：好友列表 / 会话列表共用 */
  function presenceAvatar(u, size, extra) {
    var wrap = ce('span', 'av-wrap');
    wrap.appendChild(userAvatar(u, size, extra));
    if (u && u.online) wrap.appendChild(ce('i', 'presence-dot'));
    return wrap;
  }

  function openCropModal(file, onDone, uploadUrl) {
    var objectUrl = URL.createObjectURL(file);
    var view = ce('div', 'crop-view');
    var img = ce('img');
    img.alt = '头像预览';
    img.src = objectUrl;
    view.appendChild(img);

    var zoom = ce('input', 'crop-zoom-range');
    zoom.type = 'range';
    zoom.min = '1';
    zoom.max = '3';
    zoom.step = '0.01';
    zoom.value = '1';
    var zoomRow = ce('div', 'crop-zoom');
    zoomRow.appendChild(ce('span', '', '缩放'));
    zoomRow.appendChild(zoom);

    var body = ce('div');
    body.appendChild(view);
    body.appendChild(zoomRow);

    var state = { nw: 0, nh: 0, base: 1, zoom: 1, width: 0, height: 0, left: 0, top: 0 };
    // 裁剪框在窄屏会缩到 240px：尺寸必须按实际显示大小算，否则手机上裁剪位置会错
    function viewSize() {
      return view.clientWidth || 300;
    }

    function apply() {
      var VIEW = viewSize();
      var scale = state.base * state.zoom;
      state.width = state.nw * scale;
      state.height = state.nh * scale;
      var minLeft = VIEW - state.width;
      var minTop = VIEW - state.height;
      if (state.left > 0) state.left = 0;
      if (state.left < minLeft) state.left = minLeft;
      if (state.top > 0) state.top = 0;
      if (state.top < minTop) state.top = minTop;
      img.style.width = state.width + 'px';
      img.style.height = state.height + 'px';
      img.style.left = state.left + 'px';
      img.style.top = state.top + 'px';
    }

    img.addEventListener('load', function () {
      var VIEW = viewSize();
      state.nw = img.naturalWidth || 1;
      state.nh = img.naturalHeight || 1;
      state.base = Math.max(VIEW / state.nw, VIEW / state.nh);
      state.zoom = 1;
      state.left = (VIEW - state.nw * state.base) / 2;
      state.top = (VIEW - state.nh * state.base) / 2;
      apply();
    });

    var dragging = false;
    var lastX = 0;
    var lastY = 0;
    view.addEventListener('pointerdown', function (e) {
      if (!state.nw) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      if (view.setPointerCapture) view.setPointerCapture(e.pointerId);
      view.classList.add('is-drag');
    });
    view.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      state.left += e.clientX - lastX;
      state.top += e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      apply();
    });
    function stopDrag() {
      dragging = false;
      view.classList.remove('is-drag');
    }
    view.addEventListener('pointerup', stopDrag);
    view.addEventListener('pointercancel', stopDrag);

    zoom.addEventListener('input', function () {
      if (!state.nw) return;
      var VIEW = viewSize();
      var next = parseFloat(zoom.value) || 1;
      var oldScale = state.base * state.zoom;
      var cx = (VIEW / 2 - state.left) / oldScale;
      var cy = (VIEW / 2 - state.top) / oldScale;
      state.zoom = next;
      var newScale = state.base * next;
      state.left = VIEW / 2 - cx * newScale;
      state.top = VIEW / 2 - cy * newScale;
      apply();
    });

    var modal = openModal({
      title: '裁剪头像',
      body: body,
      narrow: true,
      onClose: function () { URL.revokeObjectURL(objectUrl); },
      actions: [
        { label: '取消', onClick: function () { closeModal(); } },
        {
          label: '保存头像',
          primary: true,
          onClick: function (btn) {
            if (!state.nw) return;
            var VIEW = viewSize();
            var scale = state.base * state.zoom;
            var sx = -state.left / scale;
            var sy = -state.top / scale;
            var side = VIEW / scale;
            var canvas = document.createElement('canvas');
            canvas.width = 256;
            canvas.height = 256;
            var ctx = canvas.getContext('2d');
            ctx.drawImage(img, sx, sy, side, side, 0, 0, 256, 256);
            canvas.toBlob(function (blob) {
              if (!blob) { toast('图片处理失败', true); return; }
              btn.disabled = true;
              var fd = new FormData();
              fd.append('file', blob, 'avatar.jpg');
              api(uploadUrl || '/api/me/avatar', { method: 'POST', body: fd }).then(function (d) {
                closeModal();
                if (onDone) onDone(d.user, d);
              }).catch(function (e) {
                btn.disabled = false;
                toast(e.message, true);
              });
            }, 'image/jpeg', 0.9);
          }
        }
      ]
    });
    modal.className = 'modal narrow crop-modal';
  }

  function toast(text, isErr) {
    var node = $('#toast');
    node.textContent = text;
    node.className = 'toast is-on' + (isErr ? ' is-err' : '');
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(function () {
      node.className = 'toast';
    }, isErr ? 3600 : 2200);
  }

  function nearBottom() {
    var el = $('#msgScroll');
    return el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  }

  // 是否“贴在最底部”。图片/视频解码后会把内容撑高，
  // 只有原本就在底部时才继续追到底，避免打断向上翻历史的人。
  function markScrollState() {
    var el = $('#msgScroll');
    if (!el) return 0;
    var away = el.scrollHeight - el.scrollTop - el.clientHeight;
    S.atBottom = away <= 48;
    return away;
  }

  function scrollBottom(force) {
    var el = $('#msgScroll');
    if (force || nearBottom()) el.scrollTop = el.scrollHeight;
    markScrollState();
    updateScrollBtn();
  }

  // 媒体加载完成：本来在底部就继续贴底，否则只刷新按钮状态
  function onMediaLoaded() {
    if (S.atBottom) scrollBottom(true);
    else updateScrollBtn();
  }

  /* 回到底部 / 回到顶部：按「滑过的消息条数」出现。
     刚进会话、贴在一端时都不显示；向上翻 15 条才出现回顶，
     向下翻 15 条或有新消息（角标）才出现回底。 */
  var SCROLL_SHOW_MSGS = 15;

  function resetScrollTrack() {
    S.scrollIdx = null;
    S.scrollAnchor = 0;
    S.scrollDir = '';
  }

  // 当前视口顶部看到的是第几条消息；消息高度不一时按位置二分，比按像素估算准
  function firstVisibleMsg(el, nodes) {
    var top = el.getBoundingClientRect().top + 1;
    var lo = 0;
    var hi = nodes.length - 1;
    var ans = nodes.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (nodes[mid].getBoundingClientRect().bottom > top) {
        ans = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return ans;
  }

  function updateScrollBtn() {
    var btn = $('#scrollBottomBtn');
    var top = $('#scrollTopBtn');
    if (!btn && !top) return;
    var el = $('#msgScroll');
    var inner = $('#msgInner');
    var active = !!(S.activeId && S.msgs.length && el && !el.hidden);
    if (!active) {
      resetScrollTrack();
      if (btn) btn.hidden = true;
      if (top) top.hidden = true;
      return;
    }

    var away = el.scrollHeight - el.scrollTop - el.clientHeight;
    S.atBottom = away <= 48;

    var nodes = inner ? inner.querySelectorAll('.msg') : [];
    var cur = nodes.length ? firstVisibleMsg(el, nodes) : 0;
    if (S.scrollIdx === null || S.scrollIdx === undefined) {
      S.scrollIdx = cur;
      S.scrollAnchor = cur;
      S.scrollDir = '';
    } else if (cur < S.scrollIdx) {
      if (S.scrollDir !== 'up') { S.scrollDir = 'up'; S.scrollAnchor = S.scrollIdx; }
      S.scrollIdx = cur;
    } else if (cur > S.scrollIdx) {
      if (S.scrollDir !== 'down') { S.scrollDir = 'down'; S.scrollAnchor = S.scrollIdx; }
      S.scrollIdx = cur;
    }

    var showTop = S.scrollDir === 'up' && (S.scrollAnchor - cur) >= SCROLL_SHOW_MSGS;
    var showBottom = (S.scrollDir === 'down' && (cur - S.scrollAnchor) >= SCROLL_SHOW_MSGS) ||
      (S.scrollUnread || 0) > 0;

    if (away <= 48) {
      // 已经贴底：回底没必要，回顶也从当前位置重新计数
      showTop = false;
      showBottom = false;
      S.scrollAnchor = cur;
      S.scrollDir = '';
    } else if (el.scrollTop <= 2) {
      // 已经在最顶：收起回顶，但内容还能滚时保留一键回底
      showTop = false;
      S.scrollAnchor = cur;
      S.scrollDir = '';
      if (el.scrollHeight - el.clientHeight > 48) showBottom = true;
    }

    if (top) top.hidden = !showTop;
    if (btn) btn.hidden = !showBottom;
    if (S.atBottom) resetScrollBadge();
  }

  function resetScrollBadge() {
    var badge = $('#scrollBottomBadge');
    S.scrollUnread = 0;
    if (!badge) return;
    badge.hidden = true;
    badge.textContent = '';
  }

  function bumpScrollBadge() {
    var badge = $('#scrollBottomBadge');
    var btn = $('#scrollBottomBtn');
    S.scrollUnread = (S.scrollUnread || 0) + 1;
    // 有新消息时必须让人看得见入口，否则角标等于没显示
    if (btn && S.activeId && S.msgs.length) btn.hidden = false;
    if (!badge) return;
    badge.textContent = S.scrollUnread > 99 ? '99+' : String(S.scrollUnread);
    badge.hidden = false;
  }

  function scrollBottomNow() {
    var el = $('#msgScroll');
    if (el.scrollTo) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
    resetScrollBadge();
    updateScrollBtn();
  }

  function scrollTopNow() {
    var el = $('#msgScroll');
    if (!el) return;
    if (el.scrollTo) {
      el.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      el.scrollTop = 0;
    }
    updateScrollBtn();
  }

