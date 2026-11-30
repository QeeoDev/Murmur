/* ===== 00-core.js ===== */
/* Murmur · 前端交互
   目标环境：Chrome / WebView ≥ 66（禁用可选链、空值合并、模块语法） */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var S = {
    me: null,
    brand: 'Murmur',
    title: 'Murmur',
    icon: '',
    notice: '',
    registration: 'invite',
    bootstrapped: false,
    tab: 'chats',
    convs: [],
    conv: null,
    detail: null,
    activeId: '',
    msgs: [],
    msgIds: {},
    pending: [],
    drafts: {},
    msgCache: {},
    detailCache: {},
    cacheOrder: [],
    friends: [],
    friendRequests: { incoming: [], outgoing: [] },
    attach: [],
    // 图片发送方式：single 单张（预览在输入框上方）/ grid 多图横滑 / mixed 图文混合
    imgMode: (function () {
      try {
        var m = localStorage.getItem('murmur:imgmode');
        if (m === 'grid' || m === 'mixed' || m === 'single') return m;
      } catch (e) { /* 忽略 */ }
      return 'single';
    })(),
    uploading: false,
    selectMode: false,
    selected: {},
    hidden: {},
    hasMore: false,
    lastSeq: 0,
    readSeq: 0,
    readSynced: 0,
    reads: {},
    typing: {},
    presence: {},
    // 好友在线状态（跨会话）：id -> 1/0，好友列表轮询与实时 presence 事件都会更新
    friendPresence: {},
    friendPresenceReady: false,
    // 手机上打开会话时压入的 history 状态：返回键优先走 history.back()
    chatPushed: false,
    // 长按触发后标记时间，用来吞掉紧随其后的合成 click，避免误开图片/会话
    longPressAt: 0,
    ws: null,
    wsOpen: false,
    wsFail: 0,
    wsTimer: 0,
    hbTimer: 0,
    pollTimer: 0,
    convTimer: 0,
    readTimer: 0,
    typingSentAt: 0,
    replyTo: null,
    listQuery: '',
    userResults: [],
    discover: { list: [], groups: [], q: '', loading: false, seen: [] },
    modal: null,
    menu: null,
    toastTimer: 0,
    searchTimer: 0,
    clockTimer: 0,
    scrollUnread: 0,
    atBottom: true,
    // 消息区最近一次看到的条数 / 翻动方向：执行「滑过 15 条才显示」的按钮规则
    scrollIdx: null,
    scrollAnchor: 0,
    scrollDir: '',
    // 从记录页跳到聊天后，聊天页的返回键要回到来源页面
    jumpBack: '',
    panel: null,
    arcType: 'all',
    mailUnread: 0,
    mailTimer: 0,
    momentTimer: 0,
    momentSeenAt: 0
  };


/* ===== 01-utils.js ===== */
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


/* ===== 01a-qrcode-vendor.js ===== */
/* 第三方库：qrcode-generator (MIT) —— 随项目打包，避免运行时依赖外网。*/
//---------------------------------------------------------------------
//
// QR Code Generator for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//  http://www.opensource.org/licenses/mit-license.php
//
// The word 'QR Code' is registered trademark of
// DENSO WAVE INCORPORATED
//  http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------

var qrcode = function() {

  //---------------------------------------------------------------------
  // qrcode
  //---------------------------------------------------------------------

  /**
   * qrcode
   * @param typeNumber 1 to 40
   * @param errorCorrectionLevel 'L','M','Q','H'
   */
  var qrcode = function(typeNumber, errorCorrectionLevel) {

    var PAD0 = 0xEC;
    var PAD1 = 0x11;

    var _typeNumber = typeNumber;
    var _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
    var _modules = null;
    var _moduleCount = 0;
    var _dataCache = null;
    var _dataList = [];

    var _this = {};

    var makeImpl = function(test, maskPattern) {

      _moduleCount = _typeNumber * 4 + 17;
      _modules = function(moduleCount) {
        var modules = new Array(moduleCount);
        for (var row = 0; row < moduleCount; row += 1) {
          modules[row] = new Array(moduleCount);
          for (var col = 0; col < moduleCount; col += 1) {
            modules[row][col] = null;
          }
        }
        return modules;
      }(_moduleCount);

      setupPositionProbePattern(0, 0);
      setupPositionProbePattern(_moduleCount - 7, 0);
      setupPositionProbePattern(0, _moduleCount - 7);
      setupPositionAdjustPattern();
      setupTimingPattern();
      setupTypeInfo(test, maskPattern);

      if (_typeNumber >= 7) {
        setupTypeNumber(test);
      }

      if (_dataCache == null) {
        _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
      }

      mapData(_dataCache, maskPattern);
    };

    var setupPositionProbePattern = function(row, col) {

      for (var r = -1; r <= 7; r += 1) {

        if (row + r <= -1 || _moduleCount <= row + r) continue;

        for (var c = -1; c <= 7; c += 1) {

          if (col + c <= -1 || _moduleCount <= col + c) continue;

          if ( (0 <= r && r <= 6 && (c == 0 || c == 6) )
              || (0 <= c && c <= 6 && (r == 0 || r == 6) )
              || (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
            _modules[row + r][col + c] = true;
          } else {
            _modules[row + r][col + c] = false;
          }
        }
      }
    };

    var getBestMaskPattern = function() {

      var minLostPoint = 0;
      var pattern = 0;

      for (var i = 0; i < 8; i += 1) {

        makeImpl(true, i);

        var lostPoint = QRUtil.getLostPoint(_this);

        if (i == 0 || minLostPoint > lostPoint) {
          minLostPoint = lostPoint;
          pattern = i;
        }
      }

      return pattern;
    };

    var setupTimingPattern = function() {

      for (var r = 8; r < _moduleCount - 8; r += 1) {
        if (_modules[r][6] != null) {
          continue;
        }
        _modules[r][6] = (r % 2 == 0);
      }

      for (var c = 8; c < _moduleCount - 8; c += 1) {
        if (_modules[6][c] != null) {
          continue;
        }
        _modules[6][c] = (c % 2 == 0);
      }
    };

    var setupPositionAdjustPattern = function() {

      var pos = QRUtil.getPatternPosition(_typeNumber);

      for (var i = 0; i < pos.length; i += 1) {

        for (var j = 0; j < pos.length; j += 1) {

          var row = pos[i];
          var col = pos[j];

          if (_modules[row][col] != null) {
            continue;
          }

          for (var r = -2; r <= 2; r += 1) {

            for (var c = -2; c <= 2; c += 1) {

              if (r == -2 || r == 2 || c == -2 || c == 2
                  || (r == 0 && c == 0) ) {
                _modules[row + r][col + c] = true;
              } else {
                _modules[row + r][col + c] = false;
              }
            }
          }
        }
      }
    };

    var setupTypeNumber = function(test) {

      var bits = QRUtil.getBCHTypeNumber(_typeNumber);

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
      }

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
      }
    };

    var setupTypeInfo = function(test, maskPattern) {

      var data = (_errorCorrectionLevel << 3) | maskPattern;
      var bits = QRUtil.getBCHTypeInfo(data);

      // vertical
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 6) {
          _modules[i][8] = mod;
        } else if (i < 8) {
          _modules[i + 1][8] = mod;
        } else {
          _modules[_moduleCount - 15 + i][8] = mod;
        }
      }

      // horizontal
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 8) {
          _modules[8][_moduleCount - i - 1] = mod;
        } else if (i < 9) {
          _modules[8][15 - i - 1 + 1] = mod;
        } else {
          _modules[8][15 - i - 1] = mod;
        }
      }

      // fixed module
      _modules[_moduleCount - 8][8] = (!test);
    };

    var mapData = function(data, maskPattern) {

      var inc = -1;
      var row = _moduleCount - 1;
      var bitIndex = 7;
      var byteIndex = 0;
      var maskFunc = QRUtil.getMaskFunction(maskPattern);

      for (var col = _moduleCount - 1; col > 0; col -= 2) {

        if (col == 6) col -= 1;

        while (true) {

          for (var c = 0; c < 2; c += 1) {

            if (_modules[row][col - c] == null) {

              var dark = false;

              if (byteIndex < data.length) {
                dark = ( ( (data[byteIndex] >>> bitIndex) & 1) == 1);
              }

              var mask = maskFunc(row, col - c);

              if (mask) {
                dark = !dark;
              }

              _modules[row][col - c] = dark;
              bitIndex -= 1;

              if (bitIndex == -1) {
                byteIndex += 1;
                bitIndex = 7;
              }
            }
          }

          row += inc;

          if (row < 0 || _moduleCount <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    };

    var createBytes = function(buffer, rsBlocks) {

      var offset = 0;

      var maxDcCount = 0;
      var maxEcCount = 0;

      var dcdata = new Array(rsBlocks.length);
      var ecdata = new Array(rsBlocks.length);

      for (var r = 0; r < rsBlocks.length; r += 1) {

        var dcCount = rsBlocks[r].dataCount;
        var ecCount = rsBlocks[r].totalCount - dcCount;

        maxDcCount = Math.max(maxDcCount, dcCount);
        maxEcCount = Math.max(maxEcCount, ecCount);

        dcdata[r] = new Array(dcCount);

        for (var i = 0; i < dcdata[r].length; i += 1) {
          dcdata[r][i] = 0xff & buffer.getBuffer()[i + offset];
        }
        offset += dcCount;

        var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
        var rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);

        var modPoly = rawPoly.mod(rsPoly);
        ecdata[r] = new Array(rsPoly.getLength() - 1);
        for (var i = 0; i < ecdata[r].length; i += 1) {
          var modIndex = i + modPoly.getLength() - ecdata[r].length;
          ecdata[r][i] = (modIndex >= 0)? modPoly.getAt(modIndex) : 0;
        }
      }

      var totalCodeCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalCodeCount += rsBlocks[i].totalCount;
      }

      var data = new Array(totalCodeCount);
      var index = 0;

      for (var i = 0; i < maxDcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < dcdata[r].length) {
            data[index] = dcdata[r][i];
            index += 1;
          }
        }
      }

      for (var i = 0; i < maxEcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < ecdata[r].length) {
            data[index] = ecdata[r][i];
            index += 1;
          }
        }
      }

      return data;
    };

    var createData = function(typeNumber, errorCorrectionLevel, dataList) {

      var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectionLevel);

      var buffer = qrBitBuffer();

      for (var i = 0; i < dataList.length; i += 1) {
        var data = dataList[i];
        buffer.put(data.getMode(), 4);
        buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
        data.write(buffer);
      }

      // calc num max data.
      var totalDataCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalDataCount += rsBlocks[i].dataCount;
      }

      if (buffer.getLengthInBits() > totalDataCount * 8) {
        throw 'code length overflow. ('
          + buffer.getLengthInBits()
          + '>'
          + totalDataCount * 8
          + ')';
      }

      // end code
      if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
        buffer.put(0, 4);
      }

      // padding
      while (buffer.getLengthInBits() % 8 != 0) {
        buffer.putBit(false);
      }

      // padding
      while (true) {

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD0, 8);

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD1, 8);
      }

      return createBytes(buffer, rsBlocks);
    };

    _this.addData = function(data, mode) {

      mode = mode || 'Byte';

      var newData = null;

      switch(mode) {
      case 'Numeric' :
        newData = qrNumber(data);
        break;
      case 'Alphanumeric' :
        newData = qrAlphaNum(data);
        break;
      case 'Byte' :
        newData = qr8BitByte(data);
        break;
      case 'Kanji' :
        newData = qrKanji(data);
        break;
      default :
        throw 'mode:' + mode;
      }

      _dataList.push(newData);
      _dataCache = null;
    };

    _this.isDark = function(row, col) {
      if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
        throw row + ',' + col;
      }
      return _modules[row][col];
    };

    _this.getModuleCount = function() {
      return _moduleCount;
    };

    _this.make = function() {
      if (_typeNumber < 1) {
        var typeNumber = 1;

        for (; typeNumber < 40; typeNumber++) {
          var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, _errorCorrectionLevel);
          var buffer = qrBitBuffer();

          for (var i = 0; i < _dataList.length; i++) {
            var data = _dataList[i];
            buffer.put(data.getMode(), 4);
            buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
            data.write(buffer);
          }

          var totalDataCount = 0;
          for (var i = 0; i < rsBlocks.length; i++) {
            totalDataCount += rsBlocks[i].dataCount;
          }

          if (buffer.getLengthInBits() <= totalDataCount * 8) {
            break;
          }
        }

        _typeNumber = typeNumber;
      }

      makeImpl(false, getBestMaskPattern() );
    };

    _this.createTableTag = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var qrHtml = '';

      qrHtml += '<table style="';
      qrHtml += ' border-width: 0px; border-style: none;';
      qrHtml += ' border-collapse: collapse;';
      qrHtml += ' padding: 0px; margin: ' + margin + 'px;';
      qrHtml += '">';
      qrHtml += '<tbody>';

      for (var r = 0; r < _this.getModuleCount(); r += 1) {

        qrHtml += '<tr>';

        for (var c = 0; c < _this.getModuleCount(); c += 1) {
          qrHtml += '<td style="';
          qrHtml += ' border-width: 0px; border-style: none;';
          qrHtml += ' border-collapse: collapse;';
          qrHtml += ' padding: 0px; margin: 0px;';
          qrHtml += ' width: ' + cellSize + 'px;';
          qrHtml += ' height: ' + cellSize + 'px;';
          qrHtml += ' background-color: ';
          qrHtml += _this.isDark(r, c)? '#000000' : '#ffffff';
          qrHtml += ';';
          qrHtml += '"/>';
        }

        qrHtml += '</tr>';
      }

      qrHtml += '</tbody>';
      qrHtml += '</table>';

      return qrHtml;
    };

    _this.createSvgTag = function(cellSize, margin, alt, title) {

      var opts = {};
      if (typeof arguments[0] == 'object') {
        // Called by options.
        opts = arguments[0];
        // overwrite cellSize and margin.
        cellSize = opts.cellSize;
        margin = opts.margin;
        alt = opts.alt;
        title = opts.title;
      }

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      // Compose alt property surrogate
      alt = (typeof alt === 'string') ? {text: alt} : alt || {};
      alt.text = alt.text || null;
      alt.id = (alt.text) ? alt.id || 'qrcode-description' : null;

      // Compose title property surrogate
      title = (typeof title === 'string') ? {text: title} : title || {};
      title.text = title.text || null;
      title.id = (title.text) ? title.id || 'qrcode-title' : null;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var c, mc, r, mr, qrSvg='', rect;

      rect = 'l' + cellSize + ',0 0,' + cellSize +
        ' -' + cellSize + ',0 0,-' + cellSize + 'z ';

      qrSvg += '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"';
      qrSvg += !opts.scalable ? ' width="' + size + 'px" height="' + size + 'px"' : '';
      qrSvg += ' viewBox="0 0 ' + size + ' ' + size + '" ';
      qrSvg += ' preserveAspectRatio="xMinYMin meet"';
      qrSvg += (title.text || alt.text) ? ' role="img" aria-labelledby="' +
          escapeXml([title.id, alt.id].join(' ').trim() ) + '"' : '';
      qrSvg += '>';
      qrSvg += (title.text) ? '<title id="' + escapeXml(title.id) + '">' +
          escapeXml(title.text) + '</title>' : '';
      qrSvg += (alt.text) ? '<description id="' + escapeXml(alt.id) + '">' +
          escapeXml(alt.text) + '</description>' : '';
      qrSvg += '<rect width="100%" height="100%" fill="white" cx="0" cy="0"/>';
      qrSvg += '<path d="';

      for (r = 0; r < _this.getModuleCount(); r += 1) {
        mr = r * cellSize + margin;
        for (c = 0; c < _this.getModuleCount(); c += 1) {
          if (_this.isDark(r, c) ) {
            mc = c*cellSize+margin;
            qrSvg += 'M' + mc + ',' + mr + rect;
          }
        }
      }

      qrSvg += '" stroke="transparent" fill="black"/>';
      qrSvg += '</svg>';

      return qrSvg;
    };

    _this.createDataURL = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      return createDataURL(size, size, function(x, y) {
        if (min <= x && x < max && min <= y && y < max) {
          var c = Math.floor( (x - min) / cellSize);
          var r = Math.floor( (y - min) / cellSize);
          return _this.isDark(r, c)? 0 : 1;
        } else {
          return 1;
        }
      } );
    };

    _this.createImgTag = function(cellSize, margin, alt) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;

      var img = '';
      img += '<img';
      img += '\u0020src="';
      img += _this.createDataURL(cellSize, margin);
      img += '"';
      img += '\u0020width="';
      img += size;
      img += '"';
      img += '\u0020height="';
      img += size;
      img += '"';
      if (alt) {
        img += '\u0020alt="';
        img += escapeXml(alt);
        img += '"';
      }
      img += '/>';

      return img;
    };

    var escapeXml = function(s) {
      var escaped = '';
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charAt(i);
        switch(c) {
        case '<': escaped += '&lt;'; break;
        case '>': escaped += '&gt;'; break;
        case '&': escaped += '&amp;'; break;
        case '"': escaped += '&quot;'; break;
        default : escaped += c; break;
        }
      }
      return escaped;
    };

    var _createHalfASCII = function(margin) {
      var cellSize = 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r1, r2, p;

      var blocks = {
        '██': '█',
        '█ ': '▀',
        ' █': '▄',
        '  ': ' '
      };

      var blocksLastLineNoMargin = {
        '██': '▀',
        '█ ': '▀',
        ' █': ' ',
        '  ': ' '
      };

      var ascii = '';
      for (y = 0; y < size; y += 2) {
        r1 = Math.floor((y - min) / cellSize);
        r2 = Math.floor((y + 1 - min) / cellSize);
        for (x = 0; x < size; x += 1) {
          p = '█';

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r1, Math.floor((x - min) / cellSize))) {
            p = ' ';
          }

          if (min <= x && x < max && min <= y+1 && y+1 < max && _this.isDark(r2, Math.floor((x - min) / cellSize))) {
            p += ' ';
          }
          else {
            p += '█';
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          ascii += (margin < 1 && y+1 >= max) ? blocksLastLineNoMargin[p] : blocks[p];
        }

        ascii += '\n';
      }

      if (size % 2 && margin > 0) {
        return ascii.substring(0, ascii.length - size - 1) + Array(size+1).join('▀');
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.createASCII = function(cellSize, margin) {
      cellSize = cellSize || 1;

      if (cellSize < 2) {
        return _createHalfASCII(margin);
      }

      cellSize -= 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r, p;

      var white = Array(cellSize+1).join('██');
      var black = Array(cellSize+1).join('  ');

      var ascii = '';
      var line = '';
      for (y = 0; y < size; y += 1) {
        r = Math.floor( (y - min) / cellSize);
        line = '';
        for (x = 0; x < size; x += 1) {
          p = 1;

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r, Math.floor((x - min) / cellSize))) {
            p = 0;
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          line += p ? white : black;
        }

        for (r = 0; r < cellSize; r += 1) {
          ascii += line + '\n';
        }
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.renderTo2dContext = function(context, cellSize) {
      cellSize = cellSize || 2;
      var length = _this.getModuleCount();
      for (var row = 0; row < length; row++) {
        for (var col = 0; col < length; col++) {
          context.fillStyle = _this.isDark(row, col) ? 'black' : 'white';
          context.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
        }
      }
    }

    return _this;
  };

  //---------------------------------------------------------------------
  // qrcode.stringToBytes
  //---------------------------------------------------------------------

  qrcode.stringToBytesFuncs = {
    'default' : function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        bytes.push(c & 0xff);
      }
      return bytes;
    }
  };

  qrcode.stringToBytes = qrcode.stringToBytesFuncs['default'];

  //---------------------------------------------------------------------
  // qrcode.createStringToBytes
  //---------------------------------------------------------------------

  /**
   * @param unicodeData base64 string of byte array.
   * [16bit Unicode],[16bit Bytes], ...
   * @param numChars
   */
  qrcode.createStringToBytes = function(unicodeData, numChars) {

    // create conversion map.

    var unicodeMap = function() {

      var bin = base64DecodeInputStream(unicodeData);
      var read = function() {
        var b = bin.read();
        if (b == -1) throw 'eof';
        return b;
      };

      var count = 0;
      var unicodeMap = {};
      while (true) {
        var b0 = bin.read();
        if (b0 == -1) break;
        var b1 = read();
        var b2 = read();
        var b3 = read();
        var k = String.fromCharCode( (b0 << 8) | b1);
        var v = (b2 << 8) | b3;
        unicodeMap[k] = v;
        count += 1;
      }
      if (count != numChars) {
        throw count + ' != ' + numChars;
      }

      return unicodeMap;
    }();

    var unknownChar = '?'.charCodeAt(0);

    return function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        if (c < 128) {
          bytes.push(c);
        } else {
          var b = unicodeMap[s.charAt(i)];
          if (typeof b == 'number') {
            if ( (b & 0xff) == b) {
              // 1byte
              bytes.push(b);
            } else {
              // 2bytes
              bytes.push(b >>> 8);
              bytes.push(b & 0xff);
            }
          } else {
            bytes.push(unknownChar);
          }
        }
      }
      return bytes;
    };
  };

  //---------------------------------------------------------------------
  // QRMode
  //---------------------------------------------------------------------

  var QRMode = {
    MODE_NUMBER :    1 << 0,
    MODE_ALPHA_NUM : 1 << 1,
    MODE_8BIT_BYTE : 1 << 2,
    MODE_KANJI :     1 << 3
  };

  //---------------------------------------------------------------------
  // QRErrorCorrectionLevel
  //---------------------------------------------------------------------

  var QRErrorCorrectionLevel = {
    L : 1,
    M : 0,
    Q : 3,
    H : 2
  };

  //---------------------------------------------------------------------
  // QRMaskPattern
  //---------------------------------------------------------------------

  var QRMaskPattern = {
    PATTERN000 : 0,
    PATTERN001 : 1,
    PATTERN010 : 2,
    PATTERN011 : 3,
    PATTERN100 : 4,
    PATTERN101 : 5,
    PATTERN110 : 6,
    PATTERN111 : 7
  };

  //---------------------------------------------------------------------
  // QRUtil
  //---------------------------------------------------------------------

  var QRUtil = function() {

    var PATTERN_POSITION_TABLE = [
      [],
      [6, 18],
      [6, 22],
      [6, 26],
      [6, 30],
      [6, 34],
      [6, 22, 38],
      [6, 24, 42],
      [6, 26, 46],
      [6, 28, 50],
      [6, 30, 54],
      [6, 32, 58],
      [6, 34, 62],
      [6, 26, 46, 66],
      [6, 26, 48, 70],
      [6, 26, 50, 74],
      [6, 30, 54, 78],
      [6, 30, 56, 82],
      [6, 30, 58, 86],
      [6, 34, 62, 90],
      [6, 28, 50, 72, 94],
      [6, 26, 50, 74, 98],
      [6, 30, 54, 78, 102],
      [6, 28, 54, 80, 106],
      [6, 32, 58, 84, 110],
      [6, 30, 58, 86, 114],
      [6, 34, 62, 90, 118],
      [6, 26, 50, 74, 98, 122],
      [6, 30, 54, 78, 102, 126],
      [6, 26, 52, 78, 104, 130],
      [6, 30, 56, 82, 108, 134],
      [6, 34, 60, 86, 112, 138],
      [6, 30, 58, 86, 114, 142],
      [6, 34, 62, 90, 118, 146],
      [6, 30, 54, 78, 102, 126, 150],
      [6, 24, 50, 76, 102, 128, 154],
      [6, 28, 54, 80, 106, 132, 158],
      [6, 32, 58, 84, 110, 136, 162],
      [6, 26, 54, 82, 110, 138, 166],
      [6, 30, 58, 86, 114, 142, 170]
    ];
    var G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0);
    var G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0);
    var G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);

    var _this = {};

    var getBCHDigit = function(data) {
      var digit = 0;
      while (data != 0) {
        digit += 1;
        data >>>= 1;
      }
      return digit;
    };

    _this.getBCHTypeInfo = function(data) {
      var d = data << 10;
      while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
        d ^= (G15 << (getBCHDigit(d) - getBCHDigit(G15) ) );
      }
      return ( (data << 10) | d) ^ G15_MASK;
    };

    _this.getBCHTypeNumber = function(data) {
      var d = data << 12;
      while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
        d ^= (G18 << (getBCHDigit(d) - getBCHDigit(G18) ) );
      }
      return (data << 12) | d;
    };

    _this.getPatternPosition = function(typeNumber) {
      return PATTERN_POSITION_TABLE[typeNumber - 1];
    };

    _this.getMaskFunction = function(maskPattern) {

      switch (maskPattern) {

      case QRMaskPattern.PATTERN000 :
        return function(i, j) { return (i + j) % 2 == 0; };
      case QRMaskPattern.PATTERN001 :
        return function(i, j) { return i % 2 == 0; };
      case QRMaskPattern.PATTERN010 :
        return function(i, j) { return j % 3 == 0; };
      case QRMaskPattern.PATTERN011 :
        return function(i, j) { return (i + j) % 3 == 0; };
      case QRMaskPattern.PATTERN100 :
        return function(i, j) { return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 == 0; };
      case QRMaskPattern.PATTERN101 :
        return function(i, j) { return (i * j) % 2 + (i * j) % 3 == 0; };
      case QRMaskPattern.PATTERN110 :
        return function(i, j) { return ( (i * j) % 2 + (i * j) % 3) % 2 == 0; };
      case QRMaskPattern.PATTERN111 :
        return function(i, j) { return ( (i * j) % 3 + (i + j) % 2) % 2 == 0; };

      default :
        throw 'bad maskPattern:' + maskPattern;
      }
    };

    _this.getErrorCorrectPolynomial = function(errorCorrectLength) {
      var a = qrPolynomial([1], 0);
      for (var i = 0; i < errorCorrectLength; i += 1) {
        a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0) );
      }
      return a;
    };

    _this.getLengthInBits = function(mode, type) {

      if (1 <= type && type < 10) {

        // 1 - 9

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 10;
        case QRMode.MODE_ALPHA_NUM : return 9;
        case QRMode.MODE_8BIT_BYTE : return 8;
        case QRMode.MODE_KANJI     : return 8;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 27) {

        // 10 - 26

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 12;
        case QRMode.MODE_ALPHA_NUM : return 11;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 10;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 41) {

        // 27 - 40

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 14;
        case QRMode.MODE_ALPHA_NUM : return 13;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 12;
        default :
          throw 'mode:' + mode;
        }

      } else {
        throw 'type:' + type;
      }
    };

    _this.getLostPoint = function(qrcode) {

      var moduleCount = qrcode.getModuleCount();

      var lostPoint = 0;

      // LEVEL1

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount; col += 1) {

          var sameCount = 0;
          var dark = qrcode.isDark(row, col);

          for (var r = -1; r <= 1; r += 1) {

            if (row + r < 0 || moduleCount <= row + r) {
              continue;
            }

            for (var c = -1; c <= 1; c += 1) {

              if (col + c < 0 || moduleCount <= col + c) {
                continue;
              }

              if (r == 0 && c == 0) {
                continue;
              }

              if (dark == qrcode.isDark(row + r, col + c) ) {
                sameCount += 1;
              }
            }
          }

          if (sameCount > 5) {
            lostPoint += (3 + sameCount - 5);
          }
        }
      };

      // LEVEL2

      for (var row = 0; row < moduleCount - 1; row += 1) {
        for (var col = 0; col < moduleCount - 1; col += 1) {
          var count = 0;
          if (qrcode.isDark(row, col) ) count += 1;
          if (qrcode.isDark(row + 1, col) ) count += 1;
          if (qrcode.isDark(row, col + 1) ) count += 1;
          if (qrcode.isDark(row + 1, col + 1) ) count += 1;
          if (count == 0 || count == 4) {
            lostPoint += 3;
          }
        }
      }

      // LEVEL3

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount - 6; col += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row, col + 1)
              &&  qrcode.isDark(row, col + 2)
              &&  qrcode.isDark(row, col + 3)
              &&  qrcode.isDark(row, col + 4)
              && !qrcode.isDark(row, col + 5)
              &&  qrcode.isDark(row, col + 6) ) {
            lostPoint += 40;
          }
        }
      }

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount - 6; row += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row + 1, col)
              &&  qrcode.isDark(row + 2, col)
              &&  qrcode.isDark(row + 3, col)
              &&  qrcode.isDark(row + 4, col)
              && !qrcode.isDark(row + 5, col)
              &&  qrcode.isDark(row + 6, col) ) {
            lostPoint += 40;
          }
        }
      }

      // LEVEL4

      var darkCount = 0;

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount; row += 1) {
          if (qrcode.isDark(row, col) ) {
            darkCount += 1;
          }
        }
      }

      var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
      lostPoint += ratio * 10;

      return lostPoint;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // QRMath
  //---------------------------------------------------------------------

  var QRMath = function() {

    var EXP_TABLE = new Array(256);
    var LOG_TABLE = new Array(256);

    // initialize tables
    for (var i = 0; i < 8; i += 1) {
      EXP_TABLE[i] = 1 << i;
    }
    for (var i = 8; i < 256; i += 1) {
      EXP_TABLE[i] = EXP_TABLE[i - 4]
        ^ EXP_TABLE[i - 5]
        ^ EXP_TABLE[i - 6]
        ^ EXP_TABLE[i - 8];
    }
    for (var i = 0; i < 255; i += 1) {
      LOG_TABLE[EXP_TABLE[i] ] = i;
    }

    var _this = {};

    _this.glog = function(n) {

      if (n < 1) {
        throw 'glog(' + n + ')';
      }

      return LOG_TABLE[n];
    };

    _this.gexp = function(n) {

      while (n < 0) {
        n += 255;
      }

      while (n >= 256) {
        n -= 255;
      }

      return EXP_TABLE[n];
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrPolynomial
  //---------------------------------------------------------------------

  function qrPolynomial(num, shift) {

    if (typeof num.length == 'undefined') {
      throw num.length + '/' + shift;
    }

    var _num = function() {
      var offset = 0;
      while (offset < num.length && num[offset] == 0) {
        offset += 1;
      }
      var _num = new Array(num.length - offset + shift);
      for (var i = 0; i < num.length - offset; i += 1) {
        _num[i] = num[i + offset];
      }
      return _num;
    }();

    var _this = {};

    _this.getAt = function(index) {
      return _num[index];
    };

    _this.getLength = function() {
      return _num.length;
    };

    _this.multiply = function(e) {

      var num = new Array(_this.getLength() + e.getLength() - 1);

      for (var i = 0; i < _this.getLength(); i += 1) {
        for (var j = 0; j < e.getLength(); j += 1) {
          num[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i) ) + QRMath.glog(e.getAt(j) ) );
        }
      }

      return qrPolynomial(num, 0);
    };

    _this.mod = function(e) {

      if (_this.getLength() - e.getLength() < 0) {
        return _this;
      }

      var ratio = QRMath.glog(_this.getAt(0) ) - QRMath.glog(e.getAt(0) );

      var num = new Array(_this.getLength() );
      for (var i = 0; i < _this.getLength(); i += 1) {
        num[i] = _this.getAt(i);
      }

      for (var i = 0; i < e.getLength(); i += 1) {
        num[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i) ) + ratio);
      }

      // recursive call
      return qrPolynomial(num, 0).mod(e);
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // QRRSBlock
  //---------------------------------------------------------------------

  var QRRSBlock = function() {

    var RS_BLOCK_TABLE = [

      // L
      // M
      // Q
      // H

      // 1
      [1, 26, 19],
      [1, 26, 16],
      [1, 26, 13],
      [1, 26, 9],

      // 2
      [1, 44, 34],
      [1, 44, 28],
      [1, 44, 22],
      [1, 44, 16],

      // 3
      [1, 70, 55],
      [1, 70, 44],
      [2, 35, 17],
      [2, 35, 13],

      // 4
      [1, 100, 80],
      [2, 50, 32],
      [2, 50, 24],
      [4, 25, 9],

      // 5
      [1, 134, 108],
      [2, 67, 43],
      [2, 33, 15, 2, 34, 16],
      [2, 33, 11, 2, 34, 12],

      // 6
      [2, 86, 68],
      [4, 43, 27],
      [4, 43, 19],
      [4, 43, 15],

      // 7
      [2, 98, 78],
      [4, 49, 31],
      [2, 32, 14, 4, 33, 15],
      [4, 39, 13, 1, 40, 14],

      // 8
      [2, 121, 97],
      [2, 60, 38, 2, 61, 39],
      [4, 40, 18, 2, 41, 19],
      [4, 40, 14, 2, 41, 15],

      // 9
      [2, 146, 116],
      [3, 58, 36, 2, 59, 37],
      [4, 36, 16, 4, 37, 17],
      [4, 36, 12, 4, 37, 13],

      // 10
      [2, 86, 68, 2, 87, 69],
      [4, 69, 43, 1, 70, 44],
      [6, 43, 19, 2, 44, 20],
      [6, 43, 15, 2, 44, 16],

      // 11
      [4, 101, 81],
      [1, 80, 50, 4, 81, 51],
      [4, 50, 22, 4, 51, 23],
      [3, 36, 12, 8, 37, 13],

      // 12
      [2, 116, 92, 2, 117, 93],
      [6, 58, 36, 2, 59, 37],
      [4, 46, 20, 6, 47, 21],
      [7, 42, 14, 4, 43, 15],

      // 13
      [4, 133, 107],
      [8, 59, 37, 1, 60, 38],
      [8, 44, 20, 4, 45, 21],
      [12, 33, 11, 4, 34, 12],

      // 14
      [3, 145, 115, 1, 146, 116],
      [4, 64, 40, 5, 65, 41],
      [11, 36, 16, 5, 37, 17],
      [11, 36, 12, 5, 37, 13],

      // 15
      [5, 109, 87, 1, 110, 88],
      [5, 65, 41, 5, 66, 42],
      [5, 54, 24, 7, 55, 25],
      [11, 36, 12, 7, 37, 13],

      // 16
      [5, 122, 98, 1, 123, 99],
      [7, 73, 45, 3, 74, 46],
      [15, 43, 19, 2, 44, 20],
      [3, 45, 15, 13, 46, 16],

      // 17
      [1, 135, 107, 5, 136, 108],
      [10, 74, 46, 1, 75, 47],
      [1, 50, 22, 15, 51, 23],
      [2, 42, 14, 17, 43, 15],

      // 18
      [5, 150, 120, 1, 151, 121],
      [9, 69, 43, 4, 70, 44],
      [17, 50, 22, 1, 51, 23],
      [2, 42, 14, 19, 43, 15],

      // 19
      [3, 141, 113, 4, 142, 114],
      [3, 70, 44, 11, 71, 45],
      [17, 47, 21, 4, 48, 22],
      [9, 39, 13, 16, 40, 14],

      // 20
      [3, 135, 107, 5, 136, 108],
      [3, 67, 41, 13, 68, 42],
      [15, 54, 24, 5, 55, 25],
      [15, 43, 15, 10, 44, 16],

      // 21
      [4, 144, 116, 4, 145, 117],
      [17, 68, 42],
      [17, 50, 22, 6, 51, 23],
      [19, 46, 16, 6, 47, 17],

      // 22
      [2, 139, 111, 7, 140, 112],
      [17, 74, 46],
      [7, 54, 24, 16, 55, 25],
      [34, 37, 13],

      // 23
      [4, 151, 121, 5, 152, 122],
      [4, 75, 47, 14, 76, 48],
      [11, 54, 24, 14, 55, 25],
      [16, 45, 15, 14, 46, 16],

      // 24
      [6, 147, 117, 4, 148, 118],
      [6, 73, 45, 14, 74, 46],
      [11, 54, 24, 16, 55, 25],
      [30, 46, 16, 2, 47, 17],

      // 25
      [8, 132, 106, 4, 133, 107],
      [8, 75, 47, 13, 76, 48],
      [7, 54, 24, 22, 55, 25],
      [22, 45, 15, 13, 46, 16],

      // 26
      [10, 142, 114, 2, 143, 115],
      [19, 74, 46, 4, 75, 47],
      [28, 50, 22, 6, 51, 23],
      [33, 46, 16, 4, 47, 17],

      // 27
      [8, 152, 122, 4, 153, 123],
      [22, 73, 45, 3, 74, 46],
      [8, 53, 23, 26, 54, 24],
      [12, 45, 15, 28, 46, 16],

      // 28
      [3, 147, 117, 10, 148, 118],
      [3, 73, 45, 23, 74, 46],
      [4, 54, 24, 31, 55, 25],
      [11, 45, 15, 31, 46, 16],

      // 29
      [7, 146, 116, 7, 147, 117],
      [21, 73, 45, 7, 74, 46],
      [1, 53, 23, 37, 54, 24],
      [19, 45, 15, 26, 46, 16],

      // 30
      [5, 145, 115, 10, 146, 116],
      [19, 75, 47, 10, 76, 48],
      [15, 54, 24, 25, 55, 25],
      [23, 45, 15, 25, 46, 16],

      // 31
      [13, 145, 115, 3, 146, 116],
      [2, 74, 46, 29, 75, 47],
      [42, 54, 24, 1, 55, 25],
      [23, 45, 15, 28, 46, 16],

      // 32
      [17, 145, 115],
      [10, 74, 46, 23, 75, 47],
      [10, 54, 24, 35, 55, 25],
      [19, 45, 15, 35, 46, 16],

      // 33
      [17, 145, 115, 1, 146, 116],
      [14, 74, 46, 21, 75, 47],
      [29, 54, 24, 19, 55, 25],
      [11, 45, 15, 46, 46, 16],

      // 34
      [13, 145, 115, 6, 146, 116],
      [14, 74, 46, 23, 75, 47],
      [44, 54, 24, 7, 55, 25],
      [59, 46, 16, 1, 47, 17],

      // 35
      [12, 151, 121, 7, 152, 122],
      [12, 75, 47, 26, 76, 48],
      [39, 54, 24, 14, 55, 25],
      [22, 45, 15, 41, 46, 16],

      // 36
      [6, 151, 121, 14, 152, 122],
      [6, 75, 47, 34, 76, 48],
      [46, 54, 24, 10, 55, 25],
      [2, 45, 15, 64, 46, 16],

      // 37
      [17, 152, 122, 4, 153, 123],
      [29, 74, 46, 14, 75, 47],
      [49, 54, 24, 10, 55, 25],
      [24, 45, 15, 46, 46, 16],

      // 38
      [4, 152, 122, 18, 153, 123],
      [13, 74, 46, 32, 75, 47],
      [48, 54, 24, 14, 55, 25],
      [42, 45, 15, 32, 46, 16],

      // 39
      [20, 147, 117, 4, 148, 118],
      [40, 75, 47, 7, 76, 48],
      [43, 54, 24, 22, 55, 25],
      [10, 45, 15, 67, 46, 16],

      // 40
      [19, 148, 118, 6, 149, 119],
      [18, 75, 47, 31, 76, 48],
      [34, 54, 24, 34, 55, 25],
      [20, 45, 15, 61, 46, 16]
    ];

    var qrRSBlock = function(totalCount, dataCount) {
      var _this = {};
      _this.totalCount = totalCount;
      _this.dataCount = dataCount;
      return _this;
    };

    var _this = {};

    var getRsBlockTable = function(typeNumber, errorCorrectionLevel) {

      switch(errorCorrectionLevel) {
      case QRErrorCorrectionLevel.L :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
      case QRErrorCorrectionLevel.M :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
      case QRErrorCorrectionLevel.Q :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
      case QRErrorCorrectionLevel.H :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
      default :
        return undefined;
      }
    };

    _this.getRSBlocks = function(typeNumber, errorCorrectionLevel) {

      var rsBlock = getRsBlockTable(typeNumber, errorCorrectionLevel);

      if (typeof rsBlock == 'undefined') {
        throw 'bad rs block @ typeNumber:' + typeNumber +
            '/errorCorrectionLevel:' + errorCorrectionLevel;
      }

      var length = rsBlock.length / 3;

      var list = [];

      for (var i = 0; i < length; i += 1) {

        var count = rsBlock[i * 3 + 0];
        var totalCount = rsBlock[i * 3 + 1];
        var dataCount = rsBlock[i * 3 + 2];

        for (var j = 0; j < count; j += 1) {
          list.push(qrRSBlock(totalCount, dataCount) );
        }
      }

      return list;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrBitBuffer
  //---------------------------------------------------------------------

  var qrBitBuffer = function() {

    var _buffer = [];
    var _length = 0;

    var _this = {};

    _this.getBuffer = function() {
      return _buffer;
    };

    _this.getAt = function(index) {
      var bufIndex = Math.floor(index / 8);
      return ( (_buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
    };

    _this.put = function(num, length) {
      for (var i = 0; i < length; i += 1) {
        _this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
      }
    };

    _this.getLengthInBits = function() {
      return _length;
    };

    _this.putBit = function(bit) {

      var bufIndex = Math.floor(_length / 8);
      if (_buffer.length <= bufIndex) {
        _buffer.push(0);
      }

      if (bit) {
        _buffer[bufIndex] |= (0x80 >>> (_length % 8) );
      }

      _length += 1;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrNumber
  //---------------------------------------------------------------------

  var qrNumber = function(data) {

    var _mode = QRMode.MODE_NUMBER;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var data = _data;

      var i = 0;

      while (i + 2 < data.length) {
        buffer.put(strToNum(data.substring(i, i + 3) ), 10);
        i += 3;
      }

      if (i < data.length) {
        if (data.length - i == 1) {
          buffer.put(strToNum(data.substring(i, i + 1) ), 4);
        } else if (data.length - i == 2) {
          buffer.put(strToNum(data.substring(i, i + 2) ), 7);
        }
      }
    };

    var strToNum = function(s) {
      var num = 0;
      for (var i = 0; i < s.length; i += 1) {
        num = num * 10 + chatToNum(s.charAt(i) );
      }
      return num;
    };

    var chatToNum = function(c) {
      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      }
      throw 'illegal char :' + c;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrAlphaNum
  //---------------------------------------------------------------------

  var qrAlphaNum = function(data) {

    var _mode = QRMode.MODE_ALPHA_NUM;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var s = _data;

      var i = 0;

      while (i + 1 < s.length) {
        buffer.put(
          getCode(s.charAt(i) ) * 45 +
          getCode(s.charAt(i + 1) ), 11);
        i += 2;
      }

      if (i < s.length) {
        buffer.put(getCode(s.charAt(i) ), 6);
      }
    };

    var getCode = function(c) {

      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      } else if ('A' <= c && c <= 'Z') {
        return c.charCodeAt(0) - 'A'.charCodeAt(0) + 10;
      } else {
        switch (c) {
        case ' ' : return 36;
        case '$' : return 37;
        case '%' : return 38;
        case '*' : return 39;
        case '+' : return 40;
        case '-' : return 41;
        case '.' : return 42;
        case '/' : return 43;
        case ':' : return 44;
        default :
          throw 'illegal char :' + c;
        }
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qr8BitByte
  //---------------------------------------------------------------------

  var qr8BitByte = function(data) {

    var _mode = QRMode.MODE_8BIT_BYTE;
    var _data = data;
    var _bytes = qrcode.stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _bytes.length;
    };

    _this.write = function(buffer) {
      for (var i = 0; i < _bytes.length; i += 1) {
        buffer.put(_bytes[i], 8);
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrKanji
  //---------------------------------------------------------------------

  var qrKanji = function(data) {

    var _mode = QRMode.MODE_KANJI;
    var _data = data;

    var stringToBytes = qrcode.stringToBytesFuncs['SJIS'];
    if (!stringToBytes) {
      throw 'sjis not supported.';
    }
    !function(c, code) {
      // self test for sjis support.
      var test = stringToBytes(c);
      if (test.length != 2 || ( (test[0] << 8) | test[1]) != code) {
        throw 'sjis not supported.';
      }
    }('\u53cb', 0x9746);

    var _bytes = stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return ~~(_bytes.length / 2);
    };

    _this.write = function(buffer) {

      var data = _bytes;

      var i = 0;

      while (i + 1 < data.length) {

        var c = ( (0xff & data[i]) << 8) | (0xff & data[i + 1]);

        if (0x8140 <= c && c <= 0x9FFC) {
          c -= 0x8140;
        } else if (0xE040 <= c && c <= 0xEBBF) {
          c -= 0xC140;
        } else {
          throw 'illegal char at ' + (i + 1) + '/' + c;
        }

        c = ( (c >>> 8) & 0xff) * 0xC0 + (c & 0xff);

        buffer.put(c, 13);

        i += 2;
      }

      if (i < data.length) {
        throw 'illegal char at ' + (i + 1);
      }
    };

    return _this;
  };

  //=====================================================================
  // GIF Support etc.
  //

  //---------------------------------------------------------------------
  // byteArrayOutputStream
  //---------------------------------------------------------------------

  var byteArrayOutputStream = function() {

    var _bytes = [];

    var _this = {};

    _this.writeByte = function(b) {
      _bytes.push(b & 0xff);
    };

    _this.writeShort = function(i) {
      _this.writeByte(i);
      _this.writeByte(i >>> 8);
    };

    _this.writeBytes = function(b, off, len) {
      off = off || 0;
      len = len || b.length;
      for (var i = 0; i < len; i += 1) {
        _this.writeByte(b[i + off]);
      }
    };

    _this.writeString = function(s) {
      for (var i = 0; i < s.length; i += 1) {
        _this.writeByte(s.charCodeAt(i) );
      }
    };

    _this.toByteArray = function() {
      return _bytes;
    };

    _this.toString = function() {
      var s = '';
      s += '[';
      for (var i = 0; i < _bytes.length; i += 1) {
        if (i > 0) {
          s += ',';
        }
        s += _bytes[i];
      }
      s += ']';
      return s;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64EncodeOutputStream
  //---------------------------------------------------------------------

  var base64EncodeOutputStream = function() {

    var _buffer = 0;
    var _buflen = 0;
    var _length = 0;
    var _base64 = '';

    var _this = {};

    var writeEncoded = function(b) {
      _base64 += String.fromCharCode(encode(b & 0x3f) );
    };

    var encode = function(n) {
      if (n < 0) {
        // error.
      } else if (n < 26) {
        return 0x41 + n;
      } else if (n < 52) {
        return 0x61 + (n - 26);
      } else if (n < 62) {
        return 0x30 + (n - 52);
      } else if (n == 62) {
        return 0x2b;
      } else if (n == 63) {
        return 0x2f;
      }
      throw 'n:' + n;
    };

    _this.writeByte = function(n) {

      _buffer = (_buffer << 8) | (n & 0xff);
      _buflen += 8;
      _length += 1;

      while (_buflen >= 6) {
        writeEncoded(_buffer >>> (_buflen - 6) );
        _buflen -= 6;
      }
    };

    _this.flush = function() {

      if (_buflen > 0) {
        writeEncoded(_buffer << (6 - _buflen) );
        _buffer = 0;
        _buflen = 0;
      }

      if (_length % 3 != 0) {
        // padding
        var padlen = 3 - _length % 3;
        for (var i = 0; i < padlen; i += 1) {
          _base64 += '=';
        }
      }
    };

    _this.toString = function() {
      return _base64;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64DecodeInputStream
  //---------------------------------------------------------------------

  var base64DecodeInputStream = function(str) {

    var _str = str;
    var _pos = 0;
    var _buffer = 0;
    var _buflen = 0;

    var _this = {};

    _this.read = function() {

      while (_buflen < 8) {

        if (_pos >= _str.length) {
          if (_buflen == 0) {
            return -1;
          }
          throw 'unexpected end of file./' + _buflen;
        }

        var c = _str.charAt(_pos);
        _pos += 1;

        if (c == '=') {
          _buflen = 0;
          return -1;
        } else if (c.match(/^\s$/) ) {
          // ignore if whitespace.
          continue;
        }

        _buffer = (_buffer << 6) | decode(c.charCodeAt(0) );
        _buflen += 6;
      }

      var n = (_buffer >>> (_buflen - 8) ) & 0xff;
      _buflen -= 8;
      return n;
    };

    var decode = function(c) {
      if (0x41 <= c && c <= 0x5a) {
        return c - 0x41;
      } else if (0x61 <= c && c <= 0x7a) {
        return c - 0x61 + 26;
      } else if (0x30 <= c && c <= 0x39) {
        return c - 0x30 + 52;
      } else if (c == 0x2b) {
        return 62;
      } else if (c == 0x2f) {
        return 63;
      } else {
        throw 'c:' + c;
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // gifImage (B/W)
  //---------------------------------------------------------------------

  var gifImage = function(width, height) {

    var _width = width;
    var _height = height;
    var _data = new Array(width * height);

    var _this = {};

    _this.setPixel = function(x, y, pixel) {
      _data[y * _width + x] = pixel;
    };

    _this.write = function(out) {

      //---------------------------------
      // GIF Signature

      out.writeString('GIF87a');

      //---------------------------------
      // Screen Descriptor

      out.writeShort(_width);
      out.writeShort(_height);

      out.writeByte(0x80); // 2bit
      out.writeByte(0);
      out.writeByte(0);

      //---------------------------------
      // Global Color Map

      // black
      out.writeByte(0x00);
      out.writeByte(0x00);
      out.writeByte(0x00);

      // white
      out.writeByte(0xff);
      out.writeByte(0xff);
      out.writeByte(0xff);

      //---------------------------------
      // Image Descriptor

      out.writeString(',');
      out.writeShort(0);
      out.writeShort(0);
      out.writeShort(_width);
      out.writeShort(_height);
      out.writeByte(0);

      //---------------------------------
      // Local Color Map

      //---------------------------------
      // Raster Data

      var lzwMinCodeSize = 2;
      var raster = getLZWRaster(lzwMinCodeSize);

      out.writeByte(lzwMinCodeSize);

      var offset = 0;

      while (raster.length - offset > 255) {
        out.writeByte(255);
        out.writeBytes(raster, offset, 255);
        offset += 255;
      }

      out.writeByte(raster.length - offset);
      out.writeBytes(raster, offset, raster.length - offset);
      out.writeByte(0x00);

      //---------------------------------
      // GIF Terminator
      out.writeString(';');
    };

    var bitOutputStream = function(out) {

      var _out = out;
      var _bitLength = 0;
      var _bitBuffer = 0;

      var _this = {};

      _this.write = function(data, length) {

        if ( (data >>> length) != 0) {
          throw 'length over';
        }

        while (_bitLength + length >= 8) {
          _out.writeByte(0xff & ( (data << _bitLength) | _bitBuffer) );
          length -= (8 - _bitLength);
          data >>>= (8 - _bitLength);
          _bitBuffer = 0;
          _bitLength = 0;
        }

        _bitBuffer = (data << _bitLength) | _bitBuffer;
        _bitLength = _bitLength + length;
      };

      _this.flush = function() {
        if (_bitLength > 0) {
          _out.writeByte(_bitBuffer);
        }
      };

      return _this;
    };

    var getLZWRaster = function(lzwMinCodeSize) {

      var clearCode = 1 << lzwMinCodeSize;
      var endCode = (1 << lzwMinCodeSize) + 1;
      var bitLength = lzwMinCodeSize + 1;

      // Setup LZWTable
      var table = lzwTable();

      for (var i = 0; i < clearCode; i += 1) {
        table.add(String.fromCharCode(i) );
      }
      table.add(String.fromCharCode(clearCode) );
      table.add(String.fromCharCode(endCode) );

      var byteOut = byteArrayOutputStream();
      var bitOut = bitOutputStream(byteOut);

      // clear code
      bitOut.write(clearCode, bitLength);

      var dataIndex = 0;

      var s = String.fromCharCode(_data[dataIndex]);
      dataIndex += 1;

      while (dataIndex < _data.length) {

        var c = String.fromCharCode(_data[dataIndex]);
        dataIndex += 1;

        if (table.contains(s + c) ) {

          s = s + c;

        } else {

          bitOut.write(table.indexOf(s), bitLength);

          if (table.size() < 0xfff) {

            if (table.size() == (1 << bitLength) ) {
              bitLength += 1;
            }

            table.add(s + c);
          }

          s = c;
        }
      }

      bitOut.write(table.indexOf(s), bitLength);

      // end code
      bitOut.write(endCode, bitLength);

      bitOut.flush();

      return byteOut.toByteArray();
    };

    var lzwTable = function() {

      var _map = {};
      var _size = 0;

      var _this = {};

      _this.add = function(key) {
        if (_this.contains(key) ) {
          throw 'dup key:' + key;
        }
        _map[key] = _size;
        _size += 1;
      };

      _this.size = function() {
        return _size;
      };

      _this.indexOf = function(key) {
        return _map[key];
      };

      _this.contains = function(key) {
        return typeof _map[key] != 'undefined';
      };

      return _this;
    };

    return _this;
  };

  var createDataURL = function(width, height, getPixel) {
    var gif = gifImage(width, height);
    for (var y = 0; y < height; y += 1) {
      for (var x = 0; x < width; x += 1) {
        gif.setPixel(x, y, getPixel(x, y) );
      }
    }

    var b = byteArrayOutputStream();
    gif.write(b);

    var base64 = base64EncodeOutputStream();
    var bytes = b.toByteArray();
    for (var i = 0; i < bytes.length; i += 1) {
      base64.writeByte(bytes[i]);
    }
    base64.flush();

    return 'data:image/gif;base64,' + base64;
  };

  //---------------------------------------------------------------------
  // returns qrcode function.

  return qrcode;
}();

// multibyte support
!function() {

  qrcode.stringToBytesFuncs['UTF-8'] = function(s) {
    // http://stackoverflow.com/questions/18729405/how-to-convert-utf8-string-to-byte-array
    function toUTF8Array(str) {
      var utf8 = [];
      for (var i=0; i < str.length; i++) {
        var charcode = str.charCodeAt(i);
        if (charcode < 0x80) utf8.push(charcode);
        else if (charcode < 0x800) {
          utf8.push(0xc0 | (charcode >> 6),
              0x80 | (charcode & 0x3f));
        }
        else if (charcode < 0xd800 || charcode >= 0xe000) {
          utf8.push(0xe0 | (charcode >> 12),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
        // surrogate pair
        else {
          i++;
          // UTF-16 encodes 0x10000-0x10FFFF by
          // subtracting 0x10000 and splitting the
          // 20 bits of 0x0-0xFFFFF into two halves
          charcode = 0x10000 + (((charcode & 0x3ff)<<10)
            | (str.charCodeAt(i) & 0x3ff));
          utf8.push(0xf0 | (charcode >>18),
              0x80 | ((charcode>>12) & 0x3f),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
      }
      return utf8;
    }
    return toUTF8Array(s);
  };

}();

(function (factory) {
  if (typeof define === 'function' && define.amd) {
      define([], factory);
  } else if (typeof exports === 'object') {
      module.exports = factory();
  }
}(function () {
    return qrcode;
}));

//---------------------------------------------------------------------
//
// QR Code Generator for JavaScript UTF8 Support (optional)
//
// Copyright (c) 2011 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//  http://www.opensource.org/licenses/mit-license.php
//
// The word 'QR Code' is registered trademark of
// DENSO WAVE INCORPORATED
//  http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------

!function(qrcode) {

  //---------------------------------------------------------------------
  // overwrite qrcode.stringToBytes
  //---------------------------------------------------------------------

  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

}(qrcode);


/* ===== 01b-qr.js ===== */
  /* -------------------------------- 二维码渲染 -------------------------------- */
  /* 编码由 01a-qrcode-vendor.js 里的 qrcode-generator 负责（MIT）；
     这里只负责画到 canvas，并在中心叠项目图标 / 群头像。 */

  function qrEncode(text) {
    if (typeof qrcode !== 'function') return null;
    var qr = qrcode(0, 'Q');
    qr.addData(String(text || ''), 'Byte');
    qr.make();
    var size = qr.getModuleCount();
    var modules = [];
    for (var r = 0; r < size; r++) {
      var row = [];
      for (var c = 0; c < size; c++) row.push(qr.isDark(r, c));
      modules.push(row);
    }
    return { size: size, modules: modules };
  }

  function qrRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** 把二维码画到 canvas；opts: icon / label / size / color / brand */
  function qrDraw(canvas, text, opts) {
    var qr = qrEncode(text);
    if (!qr || !canvas) return false;
    var o = opts || {};
    var px = o.size || 640;
    canvas.width = px;
    canvas.height = px;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, px, px);
    var margin = 4;
    var total = qr.size + margin * 2;
    var cell = px / total;
    ctx.fillStyle = o.color || '#1f2329';
    for (var r = 0; r < qr.size; r++) {
      for (var c = 0; c < qr.size; c++) {
        if (!qr.modules[r][c]) continue;
        var x = Math.floor((c + margin) * cell);
        var y = Math.floor((r + margin) * cell);
        var w = Math.ceil((c + margin + 1) * cell) - x;
        var h = Math.ceil((r + margin + 1) * cell) - y;
        ctx.fillRect(x, y, w, h);
      }
    }

    var box = Math.round(px * (o.logoScale || 0.2));
    var bx = Math.round((px - box) / 2);
    function fallback() {
      qrRoundRect(ctx, bx, bx, box, box, Math.round(box * 0.24));
      ctx.fillStyle = o.brand || '#4d6bfe';
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '600 ' + Math.round(box * 0.48) + 'px -apple-system, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(o.label || 'M').slice(0, 1), bx + box / 2, bx + box / 2 + 1);
    }
    if (!o.icon) {
      fallback();
      return true;
    }
    var img = new Image();
    img.onload = function () {
      var pad = Math.round(box * 0.12);
      qrRoundRect(ctx, bx, bx, box, box, Math.round(box * 0.24));
      ctx.fillStyle = '#fff';
      ctx.fill();
      try {
        var side = box - pad * 2;
        ctx.save();
        qrRoundRect(ctx, bx + pad, bx + pad, side, side, Math.round(side * 0.18));
        ctx.clip();
        ctx.drawImage(img, bx + pad, bx + pad, side, side);
        ctx.restore();
      } catch (e) {
        fallback();
      }
    };
    img.onerror = fallback;
    img.src = o.icon;
    return true;
  }

/* ===== 02-request.js ===== */
  /* --------------------------------- 请求 ---------------------------------- */

  function api(path, opts) {
    var options = opts || {};
    var headers = options.headers || {};
    var body = options.body;
    var method = options.method || 'GET';
    if (body && !(body instanceof FormData)) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    if (method !== 'GET') headers['x-mm-csrf'] = '1';

    return fetch(path, {
      method: method,
      headers: headers,
      body: body,
      credentials: 'same-origin'
    }).then(function (res) {
      return res.json().catch(function () {
        return { ok: false, error: '网络响应异常' };
      }).then(function (data) {
        if (res.status === 401) {
          showAuth(null);
        }
        if (!res.ok || data.ok === false) {
          var err = new Error(data.error || '请求失败（' + res.status + '）');
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  function authRequest(path, payload) {
    return fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-mm-csrf': '1' },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || data.ok === false) throw new Error(data.error || '请求失败');
        return data;
      });
    });
  }


/* ===== 03-theme.js ===== */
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


/* ===== 04-auth.js ===== */
  /* --------------------------------- 登录 ---------------------------------- */

  // 登录后临时把密码框改成 text，避免浏览器把页面里的搜索框当成用户名弹密码建议
  function maskPasswordFields() {
    $$('#authView input[type="password"]').forEach(function (input) {
      input.setAttribute('data-pw', '1');
      input.type = 'text';
    });
  }

  function restorePasswordFields() {
    $$('#authView input[data-pw="1"]').forEach(function (input) {
      input.type = 'password';
    });
  }

  function showAuth(state) {
    restorePasswordFields();
    S.me = null;
    S.activeId = '';
    S.convs = [];
    S.conv = null;
    S.detail = null;
    S.msgs = [];
    S.msgIds = {};
    S.pending = [];
    S.drafts = {};
    S.msgCache = {};
    S.detailCache = {};
    S.cacheOrder = [];
    S.friendPresence = {};
    S.friendPresenceReady = false;
    S.chatPushed = false;
    S.discover = { list: [], groups: [], q: '', loading: false, seen: [] };
    S.tab = 'chats';
    stopRealtime();
    var listBody = $('#listBody');
    if (listBody) clear(listBody);
    $('#appView').hidden = true;
    $('#authView').hidden = false;
    document.body.classList.remove('chat-open');
    if (state) {
      S.bootstrapped = !!state.needsBootstrap;
      S.registration = state.registration || 'invite';
      applySiteMeta(state);
      S.notice = state.notice || '';
      $('#authBrand').textContent = S.brand;
      $('#inviteField').hidden = S.bootstrapped || S.registration !== 'invite';
      $('#authNotice').hidden = !S.notice;
      $('#authNotice').textContent = S.notice;
      setAuthTab(state.needsBootstrap ? 'register' : 'login');
    }
  }

  function applySiteMeta(d) {
    S.brand = d.brand || S.brand || 'Murmur';
    S.title = d.title || S.title || S.brand;
    S.icon = d.icon || S.icon || '';
    document.title = S.title;
    var fav = $('#siteFavicon');
    if (fav && S.icon) fav.href = S.icon;
    var logo = $('#authLogo');
    if (logo && S.icon) {
      clear(logo);
      var img = ce('img');
      img.src = S.icon;
      img.alt = S.brand;
      logo.appendChild(img);
    }
  }

  function setAuthTab(tab) {
    var allowReg = S.bootstrapped || S.registration !== 'closed';
    if (!allowReg) tab = 'login';
    $$('#authTabs button').forEach(function (btn) {
      var isRegBtn = btn.getAttribute('data-auth-tab') === 'register';
      if (isRegBtn) btn.hidden = !allowReg;
      btn.className = btn.getAttribute('data-auth-tab') === tab ? 'is-on' : '';
    });
    $('#loginForm').hidden = tab !== 'login';
    $('#registerForm').hidden = tab !== 'register';

    var isReg = tab === 'register';
    var switchLine = $('#authSwitch').parentNode;
    switchLine.hidden = !allowReg || !!S.bootstrapped;
    $('#authSwitchText').textContent = isReg ? '已有账号？' : '没有账号？';
    $('#authSwitch').textContent = isReg ? '切换到登录' : '切换到注册';
    $('#authSwitchTail').textContent = isReg
      ? '。'
      : (S.registration === 'invite' ? '，或向朋友要一枚邀请码。' : '。');
  }

  function loadAuthState() {
    fetch('/api/auth/state', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'x-mm-csrf': '1' }
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.ok) showAuth(d);
      else showAuth({});
    }).catch(function () { showAuth({}); });
  }

  /** 导轨上的本人头像：设置了在线状态就在右下角显示状态表情，否则保留在线绿点 */
  function paintRailMe() {
    var rail = $('#railMe');
    if (!rail || !S.me) return;
    var emoji = String(S.me.statusEmoji || '').trim();
    var label = statusLabel(S.me);
    clear(rail);
    rail.className = 'rail-avatar' + (emoji ? ' has-status' : '');
    rail.title = '我的资料' + (label ? ' · ' + label : '');
    rail.setAttribute('aria-label', rail.title);
    rail.appendChild(userAvatar(S.me, 38));
    if (emoji) rail.appendChild(ce('span', 'rail-status', emoji));
  }

  function startApp(data) {
    S.me = data.user;
    loadMomentSeen();
    maskPasswordFields();
    loadHiddenMessages();
    S.notice = data.notice || '';
    S.registration = data.registration || S.registration || 'invite';
    applySiteMeta(data);
    $('#authView').hidden = true;
    $('#appView').hidden = false;
    applyStandalone();
    // 手机上系统通知必须由 Service Worker 弹出，登录后顺手注册好
    registerServiceWorker();
    if (!S.readSeq) S.readSeq = 0;

    paintRailMe();

    setTab(S.tab || 'chats');
    // 按当前地址渲染页面（/chat、/moments、/mail、/archive…），刷新也能直达
    loadConversations().then(function () {
      openDeepLink();
      renderRoute();
    }).catch(function () {
      renderRoute();
    });
    startLoops();
    // 好友列表登录后就先拉一次：创建群聊、加人、好友申请红点都依赖它
    loadFriends();
    // 登录后才拿得到邮箱未读数（轮询也在这里重新起一次）
    startMailPolling();
  }

  /** 独立聊天窗口（?standalone=1）：会话列表与导轨让位，聊天区占满整窗 */
  function applyStandalone() {
    if (!isStandaloneWindow()) return;
    var app = $('#appView');
    if (app) app.classList.add('is-standalone');
    document.body.classList.add('standalone');
    // 手机上聊天区默认是隐藏的，独立窗口没有列表可点，得直接展开
    if (window.innerWidth <= 760) document.body.classList.add('chat-open');
  }

  function openDeepLink() {
    if (S._deepLinked) return;
    S._deepLinked = true;
    var id = '';
    var add = '';
    try {
      var params = new URLSearchParams(location.search);
      id = params.get('conv') || '';
      add = params.get('add') || '';
    } catch (e) { /* 忽略 */ }
    if (add) {
      // 扫个人二维码进来的：清掉参数，直接打开资料卡（可以加好友）
      history.replaceState(null, '', '/');
      openUserProfile(add);
      return;
    }
    if (id && findConv(id)) openConv(id);
  }

  function boot() {
    applyTheme();
    if (window.matchMedia) {
      var mql = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () { if (themeMode() === 'auto') applyTheme(); };
      if (mql.addEventListener) mql.addEventListener('change', onChange);
      else if (mql.addListener) mql.addListener(onChange);
    }

    fetch('/api/me', { credentials: 'same-origin' })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (res.ok && data.ok) startApp(data);
          else loadAuthState();
        });
      })
      .catch(function () { loadAuthState(); });
  }


/* ===== 05-conversation-list.js ===== */
  /* -------------------------------- 会话列表 ------------------------------- */

  function findConv(id) {
    for (var i = 0; i < S.convs.length; i++) {
      if (S.convs[i].id === id) return S.convs[i];
    }
    return null;
  }

  function loadConversations() {
    return api('/api/conversations').then(function (d) {
      S.convs = d.conversations || [];
      if (S.activeId) {
        var c = findConv(S.activeId);
        if (c) {
          S.conv = c;
          c.unread = 0;
          if (S.detail) {
            S.detail.pinned = c.pinned;
            S.detail.muted = c.muted;
            S.detail.archived = c.archived;
          }
        }
      }
      if (S.tab === 'chats') renderConvs();
      else if (S.tab === 'contacts') renderContacts();
      renderRailDot();
    }).catch(function (e) {
      if (e.status !== 401) toast(e.message, true);
    });
  }

  function refreshConversations() {
    return api('/api/conversations').then(function (d) {
      S.convs = d.conversations || [];
      if (S.activeId) {
        var c = findConv(S.activeId);
        if (c) { S.conv = c; c.unread = 0; }
      }
      if (S.tab === 'chats') renderConvs();
      renderRailDot();
    }).catch(function () { /* 静默 */ });
  }

  function sortConvs() {
    S.convs.sort(function (a, b) {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return (b.lastAt || 0) - (a.lastAt || 0);
    });
  }

  function convItem(c) {
    var row = ce('div', 'conv' + (viewingConv(c.id) ? ' is-on' : '') + (c.archived ? ' is-archived' : ''));
    var isGroup = c.kind === 'group';
    var name = c.title || '未命名会话';
    var peerOnline = !!(c.kind === 'dm' && c.peer &&
      (S.friendPresence[c.peer.id] === 1 ||
        Math.floor(Date.now() / 1000) - (c.peer.lastSeenAt || 0) < 120));
    if (isGroup) {
      row.appendChild(avatarEl(
        name,
        hueFor(c.id),
        38,
        '',
        c.avatar || ''
      ));
    } else {
      row.appendChild(presenceAvatar({
        displayName: name,
        avatarHue: c.peer ? c.peer.avatarHue : 210,
        avatar: c.peer ? (c.peer.avatar || '') : '',
        online: peerOnline
      }, 38));
    }

    var main = ce('div', 'conv-main');
    var line = ce('div', 'conv-line');
    line.appendChild(ce('div', 'conv-name', name));
    if (c.kind === 'dm' && c.spark && c.spark.streak > 0) {
      var flame = ce('span', 'conv-spark', '🔥' + c.spark.streak);
      flame.title = '连续聊天 ' + c.spark.streak + ' 天 · ' + sparkHint(c.spark);
      line.appendChild(flame);
    }
    line.appendChild(ce('div', 'conv-time', fmtListTime(c.lastAt)));
    main.appendChild(line);

    var prev = ce('div', 'conv-preview');
    var text = c.lastPreview || '还没有消息';
    if (c.kind === 'group' && c.lastSenderId && c.lastKind !== 'system') {
      var isMine = c.lastSenderId === S.me.id;
      var who = isMine ? '我' : (c.lastSenderName || '成员');
      text = who + '：' + text;
    }
    prev.appendChild(ce('span', '', text));
    if (c.pinned) {
      var pin = ce('span', 'conv-pin');
      pin.appendChild(icon('i-pin'));
      prev.appendChild(pin);
    }
    if (c.muted) {
      var mute = ce('span', 'conv-mute');
      mute.appendChild(icon('i-bell-off'));
      prev.appendChild(mute);
    }
    if (c.unread > 0) {
      prev.appendChild(ce('span', 'conv-badge', c.unread > 99 ? '99+' : String(c.unread)));
    }
    main.appendChild(prev);
    row.appendChild(main);
    row.addEventListener('click', function () {
      S.jumpBack = '';
      openConv(c.id);
    });
    // 桌面右键 / 手机长按：同一套会话菜单；长按后 Android 还会补一个 contextmenu，
    // 用时间戳挡掉，避免菜单被建两次
    var touchAt = 0;
    row.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      if (Date.now() - touchAt < 1200) return;
      openConvMenu(c, e.clientX, e.clientY);
    });
    bindLongPress(row, function (pt) {
      touchAt = Date.now();
      openConvMenu(c, pt.x, pt.y);
    });
    return row;
  }

  function emptyList(title, sub) {
    var wrap = ce('div', 'list-empty');
    wrap.appendChild(ce('div', '', title));
    if (sub) wrap.appendChild(ce('div', '', sub));
    return wrap;
  }

  // 「归档」分组展开状态记在本机，下次打开还是上次的样子
  function archiveOpen() {
    try { return localStorage.getItem('mm-archive-open') === '1'; } catch (e) { return false; }
  }

  function setArchiveOpen(on) {
    try { localStorage.setItem('mm-archive-open', on ? '1' : '0'); } catch (e) { /* 忽略 */ }
  }

  function renderConvs() {
    if (S.tab !== 'chats') return;
    var body = $('#listBody');
    // 列表每 8 秒会随轮询重绘：保留滚动位置，否则正在翻列表会被弹回顶部
    var keepTop = body.scrollTop;
    clear(body);
    $('#listTitle').textContent = '消息';
    $('#newBtn').hidden = false;

    var q = S.listQuery.trim().toLowerCase();
    var list = S.convs.filter(function (c) {
      if (!q) return true;
      var name = (c.title || '').toLowerCase();
      var user = c.peer ? (c.peer.username + ' ' + c.peer.displayName).toLowerCase() : '';
      return name.indexOf(q) >= 0 || user.indexOf(q) >= 0 || (c.lastPreview || '').toLowerCase().indexOf(q) >= 0;
    });

    if (!S.convs.length) {
      body.appendChild(emptyList('还没有会话', '点左上角的 + 找个人聊聊'));
      return;
    }
    if (!list.length) {
      body.appendChild(emptyList('没有匹配的会话', '换个关键词试试'));
      return;
    }

    var active = list.filter(function (c) { return !c.archived; });
    var archived = list.filter(function (c) { return c.archived; });
    active.forEach(function (c) { body.appendChild(convItem(c)); });

    // 归档收成一条可展开的分组：默认不占地方，搜索时自动展开
    if (archived.length) {
      var open = q ? true : archiveOpen();
      var row = ce('button', 'list-archive' + (open ? ' is-open' : ''));
      row.type = 'button';
      row.appendChild(icon('i-archive'));
      row.appendChild(ce('span', 'list-archive-name', '归档'));
      row.appendChild(ce('span', 'list-archive-count', String(archived.length)));
      // 用图标而不是 ⌃/⌄ 字符：后者在 Windows 上会被当成彩色 emoji 箭头
      var arrow = icon('i-down', 'ic list-archive-arrow' + (open ? ' is-open' : ''));
      row.appendChild(arrow);
      row.addEventListener('click', function () {
        setArchiveOpen(!open);
        renderConvs();
      });
      body.appendChild(row);
      if (open) archived.forEach(function (c) { body.appendChild(convItem(c)); });
    }
    body.scrollTop = keepTop;
  }

  function renderRailDot() {
    var total = 0;
    S.convs.forEach(function (c) {
      if (!c.archived && !c.muted) total += c.unread || 0;
    });
    var dot = $('#railDot');
    if (dot) dot.hidden = total <= 0;
    document.title = total > 0 ? '(' + (total > 99 ? '99+' : total) + ') ' + S.title : S.title;
  }


/* ===== 06-contacts.js ===== */
  /* --------------------------------- 联系人 -------------------------------- */

  function loadFriends() {
    return Promise.all([
      api('/api/friends'),
      api('/api/friends/requests'),
    ]).then(function (res) {
      var prev = {};
      S.friends.forEach(function (f) { prev[f.id] = f.online; });
      var friends = res[0].friends || [];
      var newcomers = [];
      friends.forEach(function (f) {
        if (S.friendPresenceReady && prev[f.id] === false && f.online) newcomers.push(f);
        S.friendPresence[f.id] = f.online ? 1 : 0;
      });
      S.friends = friends;
      S.friendPresenceReady = true;
      var incoming = res[1].incoming || [];
      var known = S.knownRequestIds;
      // 第一次加载只记录，不做通知，避免刚登录就弹一堆
      if (known) {
        incoming.forEach(function (u) {
          if (known.indexOf(u.id) < 0) notifyFriendRequest(u);
        });
      }
      S.knownRequestIds = incoming.map(function (u) { return u.id; });
      S.friendRequests = {
        incoming: incoming,
        outgoing: res[1].outgoing || [],
      };
      // 好友上线提示：聚合一次，避免多个人同时上线时连续弹好几条
      if (newcomers.length === 1) notifyFriendOnline(newcomers[0]);
      else if (newcomers.length > 1) toast(newcomers.length + ' 位好友上线了');
      renderContactsDot();
      if (S.tab === 'contacts') renderContacts();
      else if (S.tab === 'chats') renderConvs();
    }).catch(function (e) {
      if (e.status !== 401) toast(e.message, true);
    });
  }

  function friendById(id) {
    for (var i = 0; i < (S.friends || []).length; i++) {
      if (S.friends[i].id === id) return S.friends[i];
    }
    return null;
  }

  /** 好友上线提示：页面在前台弹 toast，切到后台时改发系统通知 */
  function notifyFriendOnline(u) {
    if (!u) return;
    var name = u.displayName || u.username || '好友';
    if (document.hidden) {
      if (notifyEnabled()) {
        showSystemNotification('好友上线', {
          body: name + ' 上线了',
          tag: 'mm-online-' + (u.id || ''),
          data: { url: '/' }
        });
      }
      return;
    }
    toast(name + ' 上线了');
  }

  // 联系人红点：有未处理的好友申请就亮着
  function renderContactsDot() {
    var dot = $('#contactsDot');
    if (!dot) return;
    var n = (S.friendRequests && S.friendRequests.incoming ? S.friendRequests.incoming.length : 0);
    dot.hidden = n <= 0;
    dot.title = n > 0 ? (n + ' 个好友申请') : '';
  }

  function friendAction(userId, action, done) {
    var opts = action === 'delete'
      ? { method: 'DELETE' }
      : { method: 'POST', body: { action: action } };
    var path = action === 'delete'
      ? '/api/friends/' + encodeURIComponent(userId)
      : '/api/friends/requests/' + encodeURIComponent(userId);
    api(path, opts).then(function () {
      if (done) done();
      loadFriends();
      if (S.tab === 'contacts') searchUsers(S.listQuery);
    }).catch(function (e) { toast(e.message, true); });
  }

  function addFriend(u) {
    api('/api/friends/requests', { method: 'POST', body: { userId: u.id } })
      .then(function (d) {
        toast(d.accepted ? '你们已成为好友' : '好友申请已发送');
        loadFriends();
        if (S.listQuery.trim()) searchUsers(S.listQuery);
      }).catch(function (e) { toast(e.message, true); });
  }

  function renderContacts() {
    var body = $('#listBody');
    var keepTop = body.scrollTop;
    clear(body);
    $('#listTitle').textContent = '联系人';
    $('#newBtn').hidden = false;

    var requests = S.friendRequests.incoming || [];
    if (requests.length) {
      body.appendChild(ce('div', 'list-section', '新的朋友（' + requests.length + '）'));
      requests.forEach(function (u) {
        var row = ce('div', 'result is-request');
        row.appendChild(userAvatar(u, 32));
        var main = ce('div', 'result-main');
        main.appendChild(ce('div', 'result-name', u.displayName));
        main.appendChild(ce('div', 'result-sub', 'ID ' + (u.number || '—') + ' · 请求加你为好友'));
        row.appendChild(main);
        var no = ce('button', 'btn btn-sm', '拒绝');
        var ok = ce('button', 'btn btn-sm btn-primary', '同意');
        no.addEventListener('click', function (e) {
          e.stopPropagation();
          no.disabled = true;
          friendAction(u.id, 'reject');
        });
        ok.addEventListener('click', function (e) {
          e.stopPropagation();
          ok.disabled = true;
          friendAction(u.id, 'accept');
        });
        row.appendChild(no);
        row.appendChild(ok);
        body.appendChild(row);
      });
    }

    if (S.friends.length) {
      body.appendChild(ce('div', 'list-section', '好友'));
      S.friends.forEach(function (u) {
        var row = ce('button', 'result');
        row.appendChild(presenceAvatar(u, 32));
        var main = ce('div', 'result-main');
        main.appendChild(ce('div', 'result-name', u.displayName));
        main.appendChild(ce('div', 'result-sub',
          '@' + u.username + (u.number ? ' · ID ' + u.number : '') + (u.bio ? ' · ' + u.bio : '') +
          (u.online ? ' · 在线' : '')));
        row.appendChild(main);
        row.appendChild(ce('span', 'tag tag-brand', '发消息'));
        row.addEventListener('click', function () { startDM(u.id); });
        row.addEventListener('contextmenu', function (e) {
          e.preventDefault();
          openFriendMenu(u, e.clientX, e.clientY);
        });        bindLongPress(row, function (pt) {
          S.longPressAt = Date.now();
          openFriendMenu(u, pt.x, pt.y);
        });
        body.appendChild(row);
      });
    }

    var outgoing = S.friendRequests.outgoing || [];
    if (outgoing.length) {
      body.appendChild(ce('div', 'list-section', '已发送的申请'));
      outgoing.forEach(function (u) {
        var row = ce('div', 'result');
        row.appendChild(userAvatar(u, 32));
        var main = ce('div', 'result-main');
        main.appendChild(ce('div', 'result-name', u.displayName));
        main.appendChild(ce('div', 'result-sub', '等待对方同意'));
        row.appendChild(main);
        body.appendChild(row);
      });
    }

    var groups = S.convs.filter(function (c) { return c.kind === 'group' && !c.archived; });
    if (groups.length) {
      body.appendChild(ce('div', 'list-section', '群聊'));
      groups.forEach(function (c) { body.appendChild(convItem(c)); });
    }

    body.appendChild(ce('div', 'list-section', '找人'));
    if (!S.listQuery.trim()) {
      body.appendChild(emptyList('搜索用户名、昵称或 ID', '找到人后可以发送好友申请'));
      body.scrollTop = keepTop;
      return;
    }
    if (!S.userResults.length) {
      body.appendChild(emptyList('没有找到匹配的用户', '确认一下用户名或数字 ID 是否正确'));
      body.scrollTop = keepTop;
      return;
    }
    S.userResults.forEach(function (u) {
      var row = ce('button', 'result');
      row.appendChild(userAvatar(u, 32));
      var main = ce('div', 'result-main');
      main.appendChild(ce('div', 'result-name', u.displayName));
      main.appendChild(ce('div', 'result-sub',
        '@' + u.username + (u.number ? ' · ID ' + u.number : '') + (u.bio ? ' · ' + u.bio : '')));
      row.appendChild(main);
      var label = u.relation === 'friend' ? '发消息'
        : u.relation === 'outgoing' ? '已申请'
          : u.relation === 'incoming' ? '同意'
            : u.relation === 'blocked' ? '不可添加' : '加好友';
      row.appendChild(ce('span', 'tag' + (label === '加好友' || label === '同意' ? ' tag-brand' : ''), label));
      row.addEventListener('click', function () {
        if (u.relation === 'friend') { startDM(u.id); return; }
        if (u.relation === 'incoming') { friendAction(u.id, 'accept'); return; }
        if (u.relation === 'blocked' || u.relation === 'outgoing') return;
        addFriend(u);
      });
      body.appendChild(row);
    });
    body.scrollTop = keepTop;
  }

  function openFriendMenu(u, x, y) {
    closeMenu();
    var menu = ce('div', 'msg-menu');
    function item(label, fn, danger) {
      var btn = ce('button', danger ? 'danger' : '', label);
      btn.addEventListener('click', function () { closeMenu(); fn(); });
      menu.appendChild(btn);
    }
    item('发消息', function () { startDM(u.id); });
    item('拍一拍', function () {
      startDM(u.id).then(function (c) { if (c) pokeUser(u.id, u.displayName, c.id); });
    });
    item('查看资料', function () { openUserProfile(u.id); });
    item('删除好友', function () { friendAction(u.id, 'delete'); }, true);
    item('拉黑', function () {
      api('/api/blocks/' + encodeURIComponent(u.id), { method: 'POST' })
        .then(function () { toast('已拉黑'); loadFriends(); })
        .catch(function (e) { toast(e.message, true); });
    }, true);
    $('#menuRoot').appendChild(menu);
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - 180)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - 180)) + 'px';
    S.menu = menu;
  }

  function searchUsers(q) {
    if (!q.trim()) {
      S.userResults = [];
      renderContacts();
      return;
    }
    api('/api/users/search?q=' + encodeURIComponent(q.trim())).then(function (d) {
      S.userResults = d.users || [];
      if (S.tab === 'contacts') renderContacts();
    }).catch(function (e) {
      if (e.status !== 401) toast(e.message, true);
    });
  }

  function startDM(userId) {
    return api('/api/conversations', { method: 'POST', body: { kind: 'dm', userId: userId } })
      .then(function (d) {
        var c = d.conversation;
        if (!findConv(c.id)) S.convs.push(c);
        else {
          var old = findConv(c.id);
          for (var k in c) if (Object.prototype.hasOwnProperty.call(c, k)) old[k] = c[k];
        }
        sortConvs();
        S.jumpBack = '';
        if (currentPath() !== '/') go('/');
        else setTab('chats');
        openConv(c.id);
        return c;
      })
      .catch(function (e) { toast(e.message, true); });
  }


/* ===== 06b-discover.js ===== */
  /* --------------------------------- 发现 ---------------------------------- */
  /* 随机推荐（不重复上一轮的人）+ 统一搜索（用户 / 群聊）。
     是否出现在这里由对方的「隐私设置 · 发现方式」决定。 */

  function discoverAge(birthday) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthday || ''));
    if (!m) return '';
    var now = new Date();
    var age = now.getFullYear() - Number(m[1]);
    var today = (now.getMonth() + 1) * 100 + now.getDate();
    var md = Number(m[2]) * 100 + Number(m[3]);
    if (today < md) age--;
    return age > 0 && age < 130 ? age + ' 岁' : '';
  }

  function discoverStatus(u) {
    var emoji = String(u.statusEmoji || '');
    var text = String(u.statusText || '');
    if (!emoji && !text) return '';
    return (emoji ? emoji + ' ' : '') + text;
  }

  function discoverRelationText(rel) {
    if (rel === 'self') return '我';
    if (rel === 'outgoing') return '已申请';
    if (rel === 'incoming') return '待同意';
    if (rel === 'friend') return '已是好友';
    if (rel === 'blocked') return '不可添加';
    return '';
  }

  function discoverRow(u) {
    var row = ce('div', 'discover-row');
    row.appendChild(userAvatar(u, 44));

    var main = ce('div', 'discover-main');
    var nameLine = ce('div', 'discover-name-line');
    nameLine.appendChild(ce('span', 'discover-name', u.displayName || u.username));
    var st = discoverStatus(u);
    if (st) nameLine.appendChild(ce('span', 'discover-status', st));
    main.appendChild(nameLine);

    var bits = ['@' + (u.username || '')];
    if (u.number) bits.push('ID ' + u.number);
    var age = discoverAge(u.birthday);
    if (age) bits.push(age);
    main.appendChild(ce('div', 'discover-sub', bits.join(' · ')));
    if (u.location) main.appendChild(ce('div', 'discover-loc', u.location));
    else if (u.bio) main.appendChild(ce('div', 'discover-loc', u.bio));
    row.appendChild(main);

    var rel = u.relation || 'none';
    if (rel === 'self') {
      row.appendChild(ce('span', 'discover-state', '我'));
    } else if (rel === 'none' && u.friendPolicy === 'none') {
      row.appendChild(ce('span', 'discover-state', '不接受申请'));
    } else if (rel === 'none') {
      var add = ce('button', 'btn btn-sm btn-primary', '加好友');
      add.addEventListener('click', function (e) {
        e.stopPropagation();
        add.disabled = true;
        api('/api/friends/requests', { method: 'POST', body: { userId: u.id } }).then(function (d) {
          if (d.accepted) {
            u.relation = 'friend';
            toast('你们已成为好友');
            loadFriends();
          } else {
            u.relation = 'outgoing';
            toast('好友申请已发送');
          }
          renderDiscover();
        }).catch(function (err) {
          add.disabled = false;
          toast(err.message, true);
        });
      });
      row.appendChild(add);
    } else if (rel === 'incoming') {
      var ok = ce('button', 'btn btn-sm btn-primary', '同意');
      ok.addEventListener('click', function (e) {
        e.stopPropagation();
        friendAction(u.id, 'accept');
        u.relation = 'friend';
        renderDiscover();
      });
      row.appendChild(ok);
    } else {
      row.appendChild(ce('span', 'discover-state', discoverRelationText(rel)));
    }

    row.addEventListener('click', function () { openUserProfile(u.id); });
    return row;
  }

  function discoverGroupRow(g) {
    var row = ce('div', 'discover-row discover-group');
    row.appendChild(avatarEl(g.title, hueFor(g.id), 44, '', g.avatar || ''));
    var main = ce('div', 'discover-main');
    main.appendChild(ce('div', 'discover-name', g.title));
    main.appendChild(ce('div', 'discover-sub',
      '群号 ' + (g.number || '—') + ' · ' + (g.memberCount || 0) + ' 位成员'));
    row.appendChild(main);

    var btn = ce('button', 'btn btn-sm' + (g.joined ? '' : ' btn-primary'), g.joined ? '进入' : '加入');
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (g.joined) {
        go('/', true);
        openConv(g.id);
        return;
      }
      btn.disabled = true;
      btn.textContent = '加入中…';
      api('/api/conversations/' + g.id + '/join', { method: 'POST' }).then(function (d) {
        if (d.pending) {
          btn.textContent = '已申请';
          toast('已提交进群申请，等待管理员通过');
          return;
        }
        toast('已加入群聊');
        go('/', true);
        loadConversations().then(function () { openConv(g.id); });
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = '加入';
        toast(err.message, true);
      });
    });
    row.appendChild(btn);
    return row;
  }

  function discoverSection(title) {
    var sec = ce('div', 'discover-section');
    sec.appendChild(ce('div', 'discover-section-title', title));
    return sec;
  }

  function renderDiscover() {
    var body = $('#listBody');
    if (!body) return;
    clear(body);
    $('#listTitle').textContent = '发现';
    $('#newBtn').hidden = true;
    var state = S.discover;

    var head = ce('div', 'discover-head');
    head.appendChild(ce('div', 'discover-tip',
      state.q ? '搜索「' + state.q + '」' : '随机推荐，点「下一批」换一组'));
    if (!state.q) {
      var next = ce('button', 'btn btn-sm', '下一批');
      next.addEventListener('click', loadDiscover);
      head.appendChild(next);
    }
    body.appendChild(head);

    if (state.loading) {
      body.appendChild(ce('div', 'list-empty', '正在找人…'));
      return;
    }

    if (state.q) {
      var hasUser = state.list.length > 0;
      var hasGroup = (state.groups || []).length > 0;
      if (!hasUser && !hasGroup) {
        body.appendChild(ce('div', 'list-empty', '没有找到相关的用户或群聊'));
        return;
      }
      if (hasUser) {
        var us = discoverSection('用户');
        state.list.forEach(function (u) { us.appendChild(discoverRow(u)); });
        body.appendChild(us);
      }
      if (hasGroup) {
        var gs = discoverSection('群聊');
        state.groups.forEach(function (g) { gs.appendChild(discoverGroupRow(g)); });
        body.appendChild(gs);
      }
      return;
    }

    if (!state.list.length) {
      body.appendChild(ce('div', 'list-empty', '暂时没有推荐'));
      return;
    }
    state.list.forEach(function (u) { body.appendChild(discoverRow(u)); });
  }

  function loadDiscover() {
    var state = S.discover;
    state.q = '';
    state.groups = [];
    state.loading = true;
    renderDiscover();
    var exclude = state.seen.slice(-60);
    var url = '/api/discover?limit=5&_t=' + Date.now();
    if (exclude.length) url += '&exclude=' + encodeURIComponent(exclude.join(','));
    api(url).then(function (d) {
      var users = d.users || [];
      if (!users.length && exclude.length) {
        // 这一轮的人都看完了：清空记录，重新推荐一轮
        state.seen = [];
        return loadDiscover();
      }
      users.forEach(function (u) {
        if (state.seen.indexOf(u.id) < 0) state.seen.push(u.id);
      });
      state.list = users;
      state.loading = false;
      renderDiscover();
    }).catch(function (e) {
      state.loading = false;
      renderDiscover();
      toast(e.message, true);
    });
  }

  function discoverSearch(q) {
    var state = S.discover;
    state.q = q;
    if (!q.trim()) {
      loadDiscover();
      return;
    }
    state.loading = true;
    state.list = [];
    state.groups = [];
    renderDiscover();
    api('/api/discover/search?q=' + encodeURIComponent(q.trim()) + '&_t=' + Date.now()).then(function (d) {
      state.list = d.users || [];
      state.groups = d.groups || [];
      state.loading = false;
      renderDiscover();
    }).catch(function (e) {
      state.loading = false;
      renderDiscover();
      toast(e.message, true);
    });
  }

/* ===== 07-conversation.js ===== */
  /* --------------------------------- 会话 ---------------------------------- */

  function setTab(tab) {
    S.tab = tab;
    $$('.rail-tab[data-tab]').forEach(function (btn) {
      btn.className = 'rail-tab' + (btn.getAttribute('data-tab') === tab ? ' is-on' : '');
    });
    // 手机上切 tab 等于离开当前会话：列表要重新占满整屏，否则联系人页面还是群聊内容
    if (window.innerWidth <= 760) document.body.classList.remove('chat-open');
    if (tab === 'chats') {
      $('#searchInput').placeholder = '搜索会话';
      S.listQuery = '';
      $('#searchInput').value = '';
      renderConvs();
      refreshConversations();
    } else if (tab === 'contacts') {
      $('#searchInput').placeholder = '搜索用户名、昵称或数字 ID';
      S.userResults = [];
      if (!S.listQuery) $('#searchInput').value = '';
      renderContacts();
      loadFriends();
    } else if (tab === 'discover') {
      $('#searchInput').placeholder = '搜索用户名、ID、邮箱、所在地或群聊';
      S.listQuery = '';
      $('#searchInput').value = '';
      renderDiscover();
      if (!S.discover.list.length && !S.discover.loading && !S.discover.q) loadDiscover();
    }
  }

  /** 当前是否真的在看这个会话（移动端退回列表后不算） */
  function viewingConv(id) {
    if (!id || id !== S.activeId) return false;
    if (window.innerWidth <= 760 && !document.body.classList.contains('chat-open')) return false;
    return true;
  }

  function hiddenStorageKey() {
    return 'murmur:hidden:' + (S.me ? S.me.id : '');
  }

  function loadHiddenMessages() {
    S.hidden = {};
    if (!S.me) return;
    try {
      var list = JSON.parse(localStorage.getItem(hiddenStorageKey()) || '[]');
      if (Array.isArray(list)) {
        list.slice(-1000).forEach(function (id) { if (id) S.hidden[id] = 1; });
      }
    } catch (e) { S.hidden = {}; }
  }

  function saveHiddenMessages() {
    if (!S.me) return;
    try {
      localStorage.setItem(hiddenStorageKey(), JSON.stringify(Object.keys(S.hidden).slice(-1000)));
    } catch (e) { /* 本地存储不可用时忽略 */ }
  }

  function hideMessages(ids) {
    var count = 0;
    (ids || []).forEach(function (id) {
      if (!id) return;
      S.hidden[id] = 1;
      count++;
    });
    if (!count) return 0;
    S.msgs = S.msgs.filter(function (m) { return !S.hidden[m.id]; });
    S.msgIds = {};
    S.msgs.forEach(function (m) { if (m.id) S.msgIds[m.id] = true; });
    S.pending = S.pending.filter(function (p) { return !S.hidden[p.tempId]; });
    saveHiddenMessages();
    saveActiveCache();
    renderMessages();
    renderReadState();
    // 同步到服务端：刷新页面、换设备都不会再出现（只影响自己）
    var convId = S.activeId;
    var syncIds = (ids || []).filter(function (id) {
      return typeof id === 'string' && id.charAt(0) === 'm';
    });
    if (convId && syncIds.length) {
      api('/api/conversations/' + convId + '/messages/hide', {
        method: 'POST',
        body: { ids: syncIds }
      }).catch(function (e) {
        toast('删除没能同步：' + e.message, true);
      });
    }
    return count;
  }

  function touchCache(id) {
    S.cacheOrder = S.cacheOrder.filter(function (v) { return v !== id; });
    S.cacheOrder.push(id);
    while (S.cacheOrder.length > 20) {
      var drop = S.cacheOrder.shift();
      if (drop === S.activeId) { S.cacheOrder.push(drop); break; }
      delete S.msgCache[drop];
      delete S.detailCache[drop];
    }
  }

  function saveActiveCache() {
    var id = S.activeId;
    if (!id) return;
    S.msgCache[id] = {
      msgs: S.msgs.filter(function (m) { return !m.tempId && !S.hidden[m.id]; }),
      lastSeq: S.lastSeq || 0,
      hasMore: !!S.hasMore,
      firstSeq: S.firstSeq || 0
    };
    touchCache(id);
  }

  function openConv(id) {
    var conv = findConv(id);
    if (!conv) return;
    if (S.selectMode) exitMultiSelect();

    if (S.activeId && S.activeId !== id) {
      S.drafts[S.activeId] = composerText();
      clearAttachment();
      saveActiveCache();
    }
    var cachedMsgs = S.msgCache[id];
    var cachedDetail = S.detailCache[id];

    S.activeId = id;
    S.conv = conv;
    S.detail = cachedDetail || null;
    S.msgs = cachedMsgs ? cachedMsgs.msgs : [];
    S.msgIds = {};
    S.msgs.forEach(function (m) { if (m.id) S.msgIds[m.id] = true; });
    S.pending = [];
    S.hasMore = cachedMsgs ? !!cachedMsgs.hasMore : false;
    S.firstSeq = cachedMsgs ? cachedMsgs.firstSeq : 0;
    S.lastSeq = cachedMsgs ? cachedMsgs.lastSeq : 0;
    S.readSeq = conv.lastReadSeq || 0;
    S.readSynced = conv.lastReadSeq || 0;
    S.reads = {};
    S.typing = {};
    S.presence = {};
    // 换会话时重新计时：刚进来不该出现「回到顶部 / 回到底部」
    resetScrollTrack();
    resetScrollBadge();
    var scBtn = $('#scrollBottomBtn');
    var stBtn = $('#scrollTopBtn');
    if (scBtn) scBtn.hidden = true;
    if (stBtn) stBtn.hidden = true;
    setReply(null);
    closeMenu();

    document.body.classList.add('chat-open');
    $('#chatEmpty').hidden = true;
    $('#chatHead').hidden = false;
    $('#msgScroll').hidden = false;
    $('#composer').hidden = false;
    $('#loadMoreBtn').hidden = true;
    clear($('#msgInner'));
    clearStickerPending();
    setComposerText(S.drafts[id] || '');
    resizeInput();
    if ($('#stickerPop')) $('#stickerPop').hidden = true;

    conv.unread = 0;
    renderConvs();
    renderRailDot();
    renderHeader();
    renderAside();

    if (cachedMsgs && cachedMsgs.msgs.length) {
      renderMessages();
      scrollBottom(true);
      $('#loadMoreBtn').hidden = !S.hasMore;
      markRead(S.lastSeq);
    }

    loadConversation(id);
    if (cachedMsgs && cachedMsgs.msgs.length) loadMessages(id, null, true);
    else loadMessages(id);
    connectWS(id);
    syncChatHistory(id);
    if (window.innerWidth > 760) {
      setTimeout(function () { focusComposerEnd(); }, 60);
    }
  }

  /**
   * 手机 / 平板上打开会话时压入一条 history：这样浏览器返回键、Android 物理返回键
   * 会先回到会话列表，而不是直接退出整个站点。
   */
  function syncChatHistory(id) {
    if (window.innerWidth > 760 || isStandaloneWindow()) return;
    if (currentPath() !== '/') return;
    if (queryParam('conv') === id) return;
    try {
      history.pushState({ mmChat: id }, '', '/?conv=' + encodeURIComponent(id));
      S.chatPushed = true;
    } catch (e) { /* 忽略 */ }
  }

  /** 只收起聊天区，不碰历史记录（popstate / 返回键已处理过） */
  function closeChatView() {
    document.body.classList.remove('chat-open');
    closeWS();
    closeMenu();
    setReply(null);
    if (window.innerWidth <= 760) renderConvs();
  }

  function closeConv() {
    // 独立窗口没有会话列表可以退，退出去只会白屏
    if (isStandaloneWindow()) return;
    // 从记录页跳过来的：返回键回到记录，而不是会话列表
    if (S.jumpBack) {
      var back = S.jumpBack;
      S.jumpBack = '';
      go(back, true);
      return;
    }
    // 手机上是自己压入的 history 状态：走 back 让 URL 和界面一起退回去
    if (S.chatPushed) {
      S.chatPushed = false;
      history.back();
      return;
    }
    closeChatView();
    // 深链（?conv=xxx）进入的会话：返回列表时顺手把地址清干净
    if (queryParam('conv') && currentPath() === '/') {
      history.replaceState({}, '', '/');
    }
  }

  function loadConversation(id) {
    api('/api/conversations/' + id).then(function (d) {
      if (S.activeId !== id) return;
      S.detail = d.conversation;
      S.conv = S.detail;
      S.detailCache[id] = d.conversation;
      touchCache(id);
      for (var k in d.conversation) {
        if (Object.prototype.hasOwnProperty.call(d.conversation, k)) {
          var target = findConv(id);
          if (target) target[k] = d.conversation[k];
        }
      }
      renderHeader();
      renderAside();
      renderReadState();
    }).catch(function (e) {
      if (e.status !== 401 && e.status !== 403) toast(e.message, true);
    });
  }

  function loadMessages(id, before, after) {
    var url = '/api/conversations/' + id + '/messages';
    if (before) url += '?before=' + before + '&limit=40';
    else if (after) url += '?after=' + (S.lastSeq || 0) + '&limit=60';
    return api(url).then(function (d) {
      if (S.activeId !== id) return;
      var list = (d.messages || []).filter(function (m) { return !S.hidden[m.id]; });

      if (after) {
        if (list.length >= 60) { loadMessages(id); return; }
        list.forEach(function (m) { receiveMessage(m); });
        saveActiveCache();
        return;
      }

      if (before) {
        // 接口按时间正序返回，往前插时要从后往前 unshift，否则历史会上下颠倒、
        // 看起来像旧消息被重复叠了一遍
        for (var bi = list.length - 1; bi >= 0; bi--) {
          var bm = list[bi];
          if (bm.id && !S.msgIds[bm.id]) {
            S.msgs.unshift(bm);
            S.msgIds[bm.id] = true;
          }
        }
        S.hasMore = !!d.hasMore;
        renderMessages(true);
      } else {
        S.msgs = [];
        S.msgIds = {};
        list.forEach(function (m) {
          S.msgs.push(m);
          S.msgIds[m.id] = true;
        });
        // 首屏只拿到最近一屏，还有更早的消息时要把「加载更早」的入口放出来
        S.hasMore = !!d.hasMore;
        S.lastSeq = list.length ? list[list.length - 1].seq : 0;
        renderMessages();
        scrollBottom(true);
        if (list.length) {
          updateConvFromMessage(list[list.length - 1]);
          markRead(S.lastSeq);
        }
      }
      if (S.msgs.length) {
        var first = S.msgs[0];
        S.firstSeq = first.seq || 0;
      }
      $('#loadMoreBtn').hidden = !S.hasMore;
      saveActiveCache();
    }).catch(function (e) {
      if (e.status !== 401) toast(e.message, true);
    });
  }

  function renderHeader() {
    var c = S.conv || S.detail;
    if (!c) return;
    $('#chatName').textContent = c.title || '未命名会话';

    var sub = '';
    var typingUsers = [];
    var now = Date.now();
    for (var uid in S.typing) {
      if (Object.prototype.hasOwnProperty.call(S.typing, uid) && now - S.typing[uid] < 4000) typingUsers.push(uid);
    }

    if (c.kind === 'group') {
      sub = (c.memberCount || (S.detail ? S.detail.memberCount : 0)) + ' 人';
      if (typingUsers.length) sub = '有人正在输入…';
    } else {
      var peerId = c.peer ? c.peer.id : '';
      var online = S.presence[peerId] === 1 || S.friendPresence[peerId] === 1 ||
        (c.peer && Math.floor(Date.now() / 1000) - (c.peer.lastSeenAt || 0) < 120);
      sub = online ? '在线' : (c.peer ? fmtLastSeen(c.peer.lastSeenAt) : '');
      if (typingUsers.length) sub = '正在输入…';
      else if (c.peer && statusLabel(c.peer)) {
        var st = statusLabel(c.peer);
        sub = st + (sub ? ' · ' + sub : '');
      }
    }
    var subNode = $('#chatSub');
    clear(subNode);
    subNode.className = 'chat-sub' + (sub === '在线' ? ' is-online' : '');
    subNode.appendChild(ce('span', typingUsers.length ? 'typing' : '', sub));

    // 私聊火花：标题旁的小火苗，点开看连续天数 / 续火花
    var spark = c.kind === 'dm' ? c.spark : null;
    var pill = $('#sparkPill');
    if (pill) {
      if (spark && spark.streak > 0) {
        pill.hidden = false;
        pill.textContent = '🔥 ' + spark.streak;
        pill.title = '连续聊天 ' + spark.streak + ' 天 · ' + sparkHint(spark);
        pill.onclick = function (e) {
          e.stopPropagation();
          openSparkModal(c);
        };
      } else {
        pill.hidden = true;
        pill.onclick = null;
      }
    }
    renderSparkBar();
  }

  /* ------------------------------- 聊天火花 -------------------------------- */

  var sparkRefreshTimer = 0;

  function sparkHint(s) {
    if (!s || !s.streak) return '';
    if (s.todayDone) return '今日已续上';
    if (s.todayMe) return '等对方回复';
    if (s.todayPeer) return '回一句续上';
    return '今天还差一句';
  }

  function sparkStatusText(s) {
    if (!s || !s.streak) return '从今天开始，连续互发消息就会点亮火花。';
    if (s.todayDone) return '今日火花已续上，明天继续保持。';
    if (s.todayMe) return '你今天已经发过消息，等对方回复就能续上。';
    if (s.todayPeer) return '对方已经续上，回一句就能接上。';
    return '今天还没聊天，说句话就能续上。';
  }

  /** 轻量刷新火花：发消息 / 收到消息后调用，不重拉会话详情 */
  function refreshSpark(convId, delay) {
    if (!convId) return;
    var target = findConv(convId);
    if (!target || target.kind !== 'dm') return;
    clearTimeout(sparkRefreshTimer);
    sparkRefreshTimer = setTimeout(function () {
      api('/api/conversations/' + convId + '/spark').then(function (d) {
        var spark = d.spark || null;
        var c = findConv(convId);
        if (c) c.spark = spark;
        if (S.activeId === convId) {
          if (S.conv) S.conv.spark = spark;
          if (S.detail) S.detail.spark = spark;
          renderHeader();
          var aside = $('#aside');
          if (aside && !aside.classList.contains('is-hidden')) renderAside();
        }
        if (S.tab === 'chats') renderConvs();
      }).catch(function () { /* 静默：火花只是附加信息 */ });
    }, delay || 800);
  }

  /** 输入区上方的「续火花」提示条：只在今天还没轮到我说话时出现 */
  function renderSparkBar() {
    var bar = $('#sparkBar');
    if (!bar) return;
    var c = S.conv || S.detail;
    var s = c && c.kind === 'dm' ? c.spark : null;
    var show = !!(s && s.streak > 0 && s.alive && !s.todayMe);
    var sig = show ? [c.id, s.streak, s.todayPeer ? 1 : 0].join('|') : '';
    if (S.sparkBarSig === sig) return;
    S.sparkBarSig = sig;
    bar.hidden = !show;
    clear(bar);
    if (!show) return;
    bar.appendChild(ce('span', 'spark-bar-icon', '🔥'));
    bar.appendChild(ce('span', 'spark-bar-text', s.todayPeer
      ? '对方已续上火花，回一句就接上了'
      : '已连续聊天 ' + s.streak + ' 天，今天说句话续上火花'));
    var btn = ce('button', 'btn btn-sm btn-primary spark-bar-btn', '续火花');
    btn.type = 'button';
    btn.addEventListener('click', function () { sendSparkQuick(c); });
    bar.appendChild(btn);
  }

  /** 一键续火花：输入框是空的就直接发一条轻量消息 */
  var sparkQuickAt = 0;

  function sendSparkQuick(c) {
    if (!c || c.kind !== 'dm') return;
    if (S.activeId !== c.id) {
      openConv(c.id);
      toast('打开会话后发一条消息就能续上');
      return;
    }
    if (S.uploading) { toast('正在上传，稍等一下'); return; }
    if (composerHasText() || S.attach.length) {
      focusComposerEnd();
      toast('输入框里还有内容，直接发送也能续上');
      return;
    }
    var now = Date.now();
    if (now - sparkQuickAt < 1500) return;
    sparkQuickAt = now;
    sendMessage('text', '🔥 续火花', null);
    toast('已发出，火花续上了');
  }

  function openSparkModal(c) {
    if (!c || c.kind !== 'dm') return;
    var convId = c.id;
    api('/api/conversations/' + convId + '/spark').then(function (d) {
      var s = d.spark || null;
      var target = findConv(convId) || c;
      target.spark = s;
      if (S.activeId === convId && S.conv) S.conv.spark = s;
      if (S.activeId === convId && S.detail) S.detail.spark = s;
      var body = ce('div', 'spark-card');
      body.appendChild(ce('div', 'spark-big', '🔥'));
      body.appendChild(ce('div', 'spark-streak',
        s && s.streak > 0 ? ('已连续聊天 ' + s.streak + ' 天') : '还没有连续聊天记录'));
      body.appendChild(ce('div', 'spark-status', sparkStatusText(s)));
      body.appendChild(ce('div', 'spark-rule',
        '双方每天互发至少一条消息，连续天数就会累积；断一天会从 1 天重新开始。'));
      var actions = [{ label: '知道了', onClick: closeModal }];
      if (S.activeId !== convId) {
        actions.push({
          label: '去聊天', primary: true,
          onClick: function () { closeModal(); openConv(convId); }
        });
      } else if (!s || !s.todayMe) {
        actions.push({
          label: '续火花', primary: true,
          onClick: function () { closeModal(); sendSparkQuick(target); }
        });
      }
      openModal({ title: '聊天火花', body: body, narrow: true, actions: actions });
      renderHeader();
    }).catch(function (e) { toast(e.message, true); });
  }

  function closeAside() {
    var aside = $('#aside');
    if (aside) aside.classList.add('is-hidden');
  }

  function renderAside() {
    var aside = $('#aside');
    var body = $('#asideBody');
    var c = S.detail || S.conv;
    if (!c || aside.classList.contains('is-hidden')) return;
    clear(body);

    // 手机上这里是一层盖住聊天区的浮层，必须自带返回入口
    var bar = ce('div', 'aside-bar');
    var back = ce('button', 'icon-btn aside-back');
    back.type = 'button';
    back.title = '返回会话';
    back.setAttribute('aria-label', '返回会话');
    back.appendChild(icon('i-back'));
    back.addEventListener('click', function (e) {
      e.stopPropagation();
      closeAside();
    });
    bar.appendChild(back);
    bar.appendChild(ce('div', 'aside-bar-title', c.kind === 'group' ? '群聊信息' : '会话信息'));
    body.appendChild(bar);

    if (c.kind === 'dm') {
      var peer = c.peer || { displayName: c.title, username: '', avatarHue: 210, bio: '', lastSeenAt: 0 };
      var peerOnline = S.friendPresence[peer.id] === 1 || S.presence[peer.id] === 1 ||
        Math.floor(Date.now() / 1000) - (peer.lastSeenAt || 0) < 120;
      var profile = ce('div', 'profile');
      profile.appendChild(presenceAvatar({
        displayName: peer.displayName,
        avatarHue: peer.avatarHue,
        avatar: peer.avatar || '',
        online: peerOnline
      }, 56, 'lg'));
      profile.appendChild(ce('div', 'profile-name', peer.displayName));
      profile.appendChild(ce('div', 'profile-id',
        '@' + (peer.username || 'unknown') + (peer.number ? ' · ID ' + peer.number : '')));
      if (peer.bio) profile.appendChild(ce('div', 'profile-bio', peer.bio));
      body.appendChild(profile);
      body.appendChild(ce('div', 'profile-bio muted' + (peerOnline ? ' is-online' : ''),
        peerOnline ? '在线' : fmtLastSeen(peer.lastSeenAt)));
      var peerStatus = statusLabel(peer);
      if (peerStatus) body.appendChild(ce('div', 'profile-status-pill', peerStatus));
      var pokeRow = ce('div', 'profile-actions');
      var pokeBtn = ce('button', 'btn btn-sm btn-primary', '拍一拍');
      pokeBtn.type = 'button';
      pokeBtn.addEventListener('click', function () { pokeUser(peer.id, peer.displayName, c.id); });
      pokeRow.appendChild(pokeBtn);
      body.appendChild(pokeRow);
      if (c.spark && c.spark.streak > 0) {
        body.appendChild(infoRow('聊天火花', '🔥 ' + c.spark.streak + ' 天', function () {
          openSparkModal(c);
        }));
      }
    } else {
      var head = ce('div', 'profile group-profile');
      var canManageGroup = c.role === 'owner' || c.role === 'admin';
      var groupAv = avatarEl(c.title, hueFor(c.id), 56, 'lg', c.avatar || '');
      if (canManageGroup) {
        var avBtn = ce('button', 'avatar-edit group-avatar-btn');
        avBtn.type = 'button';
        avBtn.title = '更换群头像';
        avBtn.setAttribute('aria-label', '更换群头像');
        avBtn.appendChild(groupAv);
        var avMask = ce('span', 'avatar-edit-mask');
        avMask.appendChild(icon('i-camera'));
        avBtn.appendChild(avMask);
        var groupFile = ce('input');
        groupFile.type = 'file';
        groupFile.accept = 'image/jpeg,image/png,image/webp';
        groupFile.hidden = true;
        avBtn.addEventListener('click', function () { groupFile.click(); });
        groupFile.addEventListener('change', function () {
          var file = groupFile.files && groupFile.files[0];
          groupFile.value = '';
          if (!file) return;
          openCropModal(file, function () {
            toast('群头像已更新');
            loadConversation(c.id);
            refreshConversations();
          }, '/api/conversations/' + c.id + '/avatar');
        });
        head.appendChild(avBtn);
        head.appendChild(groupFile);
      } else {
        head.appendChild(groupAv);
      }
      var headMain = ce('div', 'grow');
      headMain.style.marginLeft = '12px';
      headMain.appendChild(ce('div', 'profile-name', c.title));
      headMain.appendChild(ce('div', 'profile-id', c.number || '—'));
      head.appendChild(headMain);

      var shareBtn = ce('button', 'icon-btn group-share-btn');
      shareBtn.type = 'button';
      shareBtn.title = '分享群二维码';
      shareBtn.setAttribute('aria-label', '分享群二维码');
      shareBtn.appendChild(icon('i-qr'));
      shareBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        openGroupQr(c);
      });
      head.appendChild(shareBtn);
      body.appendChild(head);

      var memberSec = ce('div', 'aside-section');
      var mh = ce('div', 'aside-title-row');
      mh.appendChild(ce('div', 'aside-title',
        '群聊成员（' + ((c.members || []).length || c.memberCount || 0) + '）'));
      if (c.role === 'owner' || c.role === 'admin') {
        var addBtn = ce('button', 'link-btn', '+ 添加');
        addBtn.addEventListener('click', openAddMember);
        mh.appendChild(addBtn);
      }
      memberSec.appendChild(mh);
      var grid = ce('div', 'member-grid');
      (c.members || []).forEach(function (m) {
        var cell = ce('div', 'member-cell');
        cell.appendChild(presenceAvatar({
          displayName: m.displayName,
          avatarHue: m.avatarHue,
          avatar: m.avatar || '',
          online: S.friendPresence[m.id] === 1 ||
            Math.floor(Date.now() / 1000) - (m.lastSeenAt || 0) < 120
        }, 40));
        cell.appendChild(ce('div', 'member-cell-name', m.displayName));
        if (m.role === 'owner') cell.appendChild(ce('div', 'member-cell-role', '群主'));
        else if (m.role === 'admin') cell.appendChild(ce('div', 'member-cell-role', '管理员'));
        cell.addEventListener('click', function (e) {
          e.stopPropagation();
          openMemberMenu(c, m, cell, e.clientX, e.clientY);
        });
        grid.appendChild(cell);
      });
      memberSec.appendChild(grid);
      body.appendChild(memberSec);

      var infoSec = ce('div', 'aside-section');
      infoSec.appendChild(ce('div', 'aside-title', '群资料'));
      var canManage = c.role === 'owner' || c.role === 'admin';
      infoSec.appendChild(infoRow('群名', c.title, canManage ? openRename : null));
      infoSec.appendChild(infoRow('群号', c.number || '—', function () {
        if (!c.number) return;
        copyText(c.number);
        toast('群号已复制');
      }));
      infoSec.appendChild(infoRow('群公告', c.announcement || '未设置', canManage ? function () {
        openAnnouncement(c);
      } : null));
      infoSec.appendChild(infoRow('群二维码', '分享 / 保存', function () {
        openGroupQr(c);
      }));
      if (canManage) {
        var adminNames = (c.members || []).filter(function (m) { return m.role === 'admin'; })
          .map(function (m) { return m.displayName; });
        infoSec.appendChild(infoRow('群管理员', adminNames.length ? adminNames.join('、') : '未设置',
          c.role === 'owner' ? function () { openAdminPicker(c); } : null));
      }
      infoSec.appendChild(infoRow('群文件 / 群相册', '查看', function () {
        openGroupMedia(c);
      }));
      body.appendChild(infoSec);

      var permSec = ce('div', 'aside-section');
      permSec.appendChild(ce('div', 'aside-title', '发言权限'));
      if (canManage) {
        permSec.appendChild(switchRow('全员禁言', c.muteAll, function (on) {
          patchConvById(c.id, { muteAll: on }, true, true);
        }));
        permSec.appendChild(selectSetting('发言限频', String(c.slowMode || 0), [
          ['0', '不限制发言'], ['10', '每 10 秒一条'], ['30', '每 30 秒一条'], ['60', '每 60 秒一条']
        ], function (v) {
          patchConvById(c.id, { slowMode: parseInt(v, 10) || 0 }, true, true);
        }));
      } else {
        permSec.appendChild(infoRow('全员禁言', c.muteAll ? '已开启' : '未开启', null));
        permSec.appendChild(infoRow('发言限频', c.slowMode ? ('每 ' + c.slowMode + ' 秒一条') : '不限制发言', null));
      }
      body.appendChild(permSec);

      var openSec = ce('div', 'aside-section');
      openSec.appendChild(ce('div', 'aside-title', '开放设置'));
      if (canManage) {
        openSec.appendChild(selectSetting('加群方式', c.joinMode || 'free', [
          ['free', '自由加入'], ['approval', '需要验证'], ['private', '禁止加入']
        ], function (v) {
          patchConvById(c.id, { joinMode: v }, true, true);
        }));
        openSec.appendChild(switchRow('加群自动审批', c.autoApprove, function (on) {
          patchConvById(c.id, { autoApprove: on }, true, true);
        }));
        openSec.appendChild(selectSetting('群搜索方式', c.searchable ? 'public' : 'private', [
          ['public', '公开'], ['private', '私密']
        ], function (v) {
          patchConvById(c.id, { searchable: v === 'public' }, true, true);
        }));
      } else {
        openSec.appendChild(infoRow('加群方式', c.joinMode === 'approval' ? '需要验证' : (c.joinMode === 'private' ? '禁止加入' : '自由加入'), null));
        openSec.appendChild(infoRow('群搜索方式', c.searchable ? '公开' : '私密', null));
      }
      body.appendChild(openSec);

      if (canManage) {
        var reqSec = ce('div', 'aside-section');
        reqSec.appendChild(ce('div', 'aside-title', '进群申请'));
        var reqBox = ce('div');
        reqSec.appendChild(reqBox);
        body.appendChild(reqSec);
        loadJoinRequests(reqSec, reqBox);
      }

      var setSec = ce('div', 'aside-section');
      setSec.appendChild(ce('div', 'aside-title', '消息设置'));
      setSec.appendChild(switchRow('置顶会话', c.pinned, function (on) { patchConv({ pinned: on }); }));
      setSec.appendChild(switchRow('消息免打扰', c.muted, function (on) { patchConv({ muted: on }); }));
      setSec.appendChild(infoRow('群消息设置', msgLevelText(c), function () { openMsgLevelChooser(c); }));
      body.appendChild(setSec);

      // 群主只有「解散群聊」，其他人只有「退出群聊」
      var dangerSec = ce('div', 'aside-danger');
      if (c.role === 'owner') {
        var dissolveBtn = ce('button', 'link-danger', '解散群聊');
        dissolveBtn.addEventListener('click', function () { dissolveGroup(c); });
        dangerSec.appendChild(dissolveBtn);
      } else {
        var leaveBtn = ce('button', 'link-danger', '退出群聊');
        leaveBtn.addEventListener('click', leaveGroup);
        dangerSec.appendChild(leaveBtn);
      }
      body.appendChild(dangerSec);
    }

    if (c.kind === 'dm') {
      var toggleSec = ce('div', 'aside-section');
      toggleSec.appendChild(ce('div', 'aside-title', '会话设置'));
      toggleSec.appendChild(switchRow('置顶会话', c.pinned, function (on) { patchConv({ pinned: on }); }));
      toggleSec.appendChild(switchRow('消息免打扰', c.muted, function (on) { patchConv({ muted: on }); }));
      toggleSec.appendChild(switchRow('归档', c.archived, function (on) { patchConv({ archived: on }); }));
      body.appendChild(toggleSec);
    }
  }

  // 下拉设置：不再用浏览器原生 select，整行可点，弹层宽度跟随行宽
  function selectSetting(label, value, options, onChange) {
    var row = ce('div', 'info-row is-link');
    row.appendChild(ce('div', 'info-label', label));
    var current = null;
    options.forEach(function (pair) { if (pair[0] === value) current = pair; });
    var btn = ce('button', 'info-select-btn');
    btn.type = 'button';
    var text = ce('span', '', current ? current[1] : (options[0] ? options[0][1] : ''));
    btn.appendChild(text);
    btn.appendChild(icon('i-down'));
    row.appendChild(btn);
    row.addEventListener('click', function (e) {
      e.stopPropagation();
      var items = options.map(function (pair) {
        return {
          label: pair[1],
          checked: pair[0] === value,
          onClick: function () {
            if (pair[0] !== value) {
              value = pair[0];
              onChange(pair[0]);
            }
            text.textContent = pair[1];
          }
        };
      });
      openPop(row, items, { align: 'right', select: true, width: 'anchor' });
    });
    return row;
  }

  function loadJoinRequests(sec, box) {
    var convId = S.activeId;
    if (!convId) return;
    api('/api/conversations/' + convId + '/join-requests').then(function (d) {
      if (S.activeId !== convId) return;
      clear(box);
      var list = d.requests || [];
      sec.hidden = !list.length;
      list.forEach(function (r) {
        var row = ce('div', 'join-req');
        row.appendChild(userAvatar(r, 30));
        var main = ce('div', 'join-req-main');
        main.appendChild(ce('div', 'join-req-name', r.displayName));
        main.appendChild(ce('div', 'muted', 'ID ' + (r.number || '—')));
        row.appendChild(main);
        var ok = ce('button', 'btn btn-sm btn-primary', '同意');
        var no = ce('button', 'btn btn-sm', '拒绝');
        ok.addEventListener('click', function () {
          act(r.id, 'approve', ok);
        });
        no.addEventListener('click', function () {
          act(r.id, 'reject', no);
        });
        row.appendChild(no);
        row.appendChild(ok);
        box.appendChild(row);
      });
    }).catch(function () { sec.hidden = true; });

    function act(uid, action, btn) {
      btn.disabled = true;
      api('/api/conversations/' + convId + '/join-requests/' + uid, {
        method: 'POST',
        body: { action: action }
      }).then(function () {
        loadJoinRequests(sec, box);
        if (action === 'approve') {
          loadConversation(convId);
          refreshConversations();
        }
      }).catch(function (e) {
        btn.disabled = false;
        toast(e.message, true);
      });
    }
  }

  function infoRow(label, value, onClick) {
    var row = ce('div', 'info-row' + (onClick ? ' is-link' : ''));
    row.appendChild(ce('div', 'info-label', label));
    row.appendChild(ce('div', 'info-value', value || ''));
    if (onClick) {
      row.appendChild(ce('span', 'menu-arrow', '›'));
      row.addEventListener('click', onClick);
    }
    return row;
  }

  function msgLevelText(c) {
    if (c.muted && c.archived) return '收进群助手';
    if (c.muted) return '接收但不提醒';
    return '允许消息提醒';
  }

  function openMsgLevelChooser(c) {
    var body = ce('div', 'settings-section');
    var levels = [
      { label: '允许消息提醒', muted: false, archived: false },
      { label: '接收消息但不提醒', muted: true, archived: false },
      { label: '收进群助手且不提醒', muted: true, archived: true }
    ];
    levels.forEach(function (lv) {
      var on = !!c.muted === lv.muted && !!c.archived === lv.archived;
      var row = ce('button', 'info-row is-choice' + (on ? ' is-on' : ''));
      row.appendChild(ce('div', 'info-label', lv.label));
      if (on) row.appendChild(ce('div', 'info-value', '当前'));
      row.addEventListener('click', function () {
        closeModal();
        patchConvById(c.id, { muted: lv.muted, archived: lv.archived });
      });
      body.appendChild(row);
    });
    openModal({ title: '群消息设置', body: body });
  }

  function patchConvById(id, payload, skipHeader, skipAside) {
    return api('/api/conversations/' + id, { method: 'PATCH', body: payload }).then(function (d) {
      var c = findConv(id);
      if (c) {
        for (var k in d.conversation) {
          if (Object.prototype.hasOwnProperty.call(d.conversation, k)) c[k] = d.conversation[k];
        }
      }
      if (S.activeId === id) {
        S.conv = d.conversation;
        S.detail = d.conversation;
        if (!skipHeader) renderHeader();
        // 开关 / 下拉只改一个值：默认不整块重绘群资料，避免点一下闪一下
        if (!skipAside) renderAside();
      }
      sortConvs();
      renderConvs();
      renderRailDot();
      return true;
    }).catch(function (e) {
      toast(e.message, true);
      return false;
    });
  }

  function markConvRead(c) {
    if (!c || !c.lastSeq) return;
    api('/api/conversations/' + c.id + '/read', { method: 'POST', body: { seq: c.lastSeq } })
      .then(function () {
        c.unread = 0;
        c.lastReadSeq = c.lastSeq;
        renderConvs();
        renderRailDot();
      })
      .catch(function (e) { toast(e.message, true); });
  }

  function markConvUnread(c) {
    if (!c || !c.lastSeq) return;
    api('/api/conversations/' + c.id + '/unread', { method: 'POST' })
      .then(function (d) {
        c.unread = d.unread || 0;
        c.lastReadSeq = Math.max(0, (c.lastSeq || 1) - 1);
        renderConvs();
        renderRailDot();
        if (!c.unread) toast('没有可标记的消息');
      })
      .catch(function (e) { toast(e.message, true); });
  }

  function openConvMenu(c, x, y) {
    closeMenu();
    var menu = ce('div', 'msg-menu');
    function item(label, fn, danger) {
      var btn = ce('button', danger ? 'danger' : '', label);
      btn.addEventListener('click', function () { closeMenu(); fn(); });
      menu.appendChild(btn);
    }

    item(c.pinned ? '取消置顶' : '置顶会话', function () {
      patchConvById(c.id, { pinned: !c.pinned });
    });
    item('复制' + (c.kind === 'group' ? '群号' : 'ID'), function () {
      copyText(c.kind === 'group' ? (c.number || c.id) : ((c.peer && c.peer.number) || c.id));
      toast('已复制');
    });
    if (c.kind === 'dm' && c.peer) {
      item('拍一拍', function () { pokeUser(c.peer.id, c.peer.displayName, c.id); });
      if (c.spark && c.spark.streak > 0) {
        item('🔥 聊天火花 · ' + c.spark.streak + ' 天', function () { openSparkModal(c); });
      }
    }
    if (c.unread > 0) {
      item('标记为已读', function () { markConvRead(c); });
    } else {
      item('标记未读', function () { markConvUnread(c); });
    }
    // standalone=1：独立窗口只留聊天区，不再挤进一块会话列表
    item('打开独立聊天窗口', function () {
      window.open(location.origin + '/?conv=' + encodeURIComponent(c.id) + '&standalone=1',
        '_blank', 'width=1000,height=760');
    });
    if (c.kind === 'group') {
      var conf = ce('button', '');
      conf.appendChild(document.createTextNode('群消息设置'));
      var arrow = ce('span', 'menu-arrow', '›');
      conf.appendChild(arrow);
      conf.addEventListener('click', function (e) {
        e.stopPropagation();
        openMsgLevelMenu(conf, c);
      });
      menu.appendChild(conf);
    }
    // 归档 / 取消归档：归档只是收进列表里的「归档」分组，随时能取回
    if (c.archived) {
      item('取消归档', function () {
        patchConvById(c.id, { archived: false });
        toast('已取消归档，回到消息列表');
      });
    } else {
      item('归档', function () {
        patchConvById(c.id, { archived: true });
        toast('已归档，可在「归档」里找到');
      });
    }

    $('#menuRoot').appendChild(menu);
    var w = menu.offsetWidth || 180;
    var h = menu.offsetHeight || 200;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - h - 8)) + 'px';
    S.menu = menu;
  }

  function openMsgLevelMenu(parent, c) {
    var sub = ce('div', 'msg-menu');
    var levels = [
      { label: '允许消息提醒', muted: false, archived: false },
      { label: '接收消息但不提醒', muted: true, archived: false },
      { label: '收进群助手且不提醒', muted: true, archived: true }
    ];
    levels.forEach(function (lv) {
      var on = !!c.muted === lv.muted && !!c.archived === lv.archived;
      var btn = ce('button', '', (on ? '✓ ' : '') + lv.label);
      btn.addEventListener('click', function () {
        closeMenu();
        patchConvById(c.id, { muted: lv.muted, archived: lv.archived });
        toast('消息设置已更新');
      });
      sub.appendChild(btn);
    });
    $('#menuRoot').appendChild(sub);
    var pr = parent.getBoundingClientRect();
    var w = sub.offsetWidth || 180;
    var h = sub.offsetHeight || 160;
    sub.style.left = Math.max(8, Math.min(pr.right + 4, window.innerWidth - w - 8)) + 'px';
    sub.style.top = Math.max(8, Math.min(pr.top, window.innerHeight - h - 8)) + 'px';
    S.menu = sub;
  }

  function switchRow(label, on, onChange) {
    var row = ce('div', 'settings-row');
    row.appendChild(ce('div', 'grow', label));
    var sw = ce('label', 'switch');
    var input = ce('input');
    input.type = 'checkbox';
    input.checked = !!on;
    input.addEventListener('change', function () {
      var want = input.checked;
      var res = onChange(want);
      // 保存失败时把开关拨回去，页面不会显示错误状态
      if (res && typeof res.then === 'function') {
        res.then(function (ok) { if (ok === false) input.checked = !want; });
      }
    });
    var i = ce('i');
    sw.appendChild(input);
    sw.appendChild(i);
    row.appendChild(sw);
    return row;
  }

  function patchConv(payload) {
    if (!S.activeId) return;
    return patchConvById(S.activeId, payload, true, true);
  }

  function leaveGroup() {
    if (!S.activeId || !S.conv || S.conv.kind !== 'group') return;
    uiConfirm({ message: '确定退出「' + (S.conv.title || '该群聊') + '」吗？', okText: '退出' })
      .then(function (ok) { if (ok) leaveGroupNow(); });
  }

  function leaveGroupNow() {
    api('/api/conversations/' + S.activeId + '/members/' + encodeURIComponent(S.me.id), { method: 'DELETE' })
      .then(function (d) {
        S.convs = S.convs.filter(function (c) { return c.id !== S.activeId; });
        S.activeId = '';
        S.conv = null;
        S.detail = null;
        $('#chatHead').hidden = true;
        $('#msgScroll').hidden = true;
        $('#composer').hidden = true;
        $('#chatEmpty').hidden = false;
        document.body.classList.remove('chat-open');
        renderConvs();
        toast(d.dissolved ? '群聊已解散' : '已退出群聊');
      })
      .catch(function (e) { toast(e.message, true); });
  }


/* ===== 08-messages.js ===== */
  /* --------------------------------- 消息 ---------------------------------- */

  function daySep(text) {
    var node = ce('div', 'day-sep');
    node.appendChild(ce('span', '', text));
    return node;
  }

  function sysEl(m) {
    var body = m.body || '系统消息';
    var node = ce('div', 'sys' + (body.indexOf('欢迎 ') === 0 ? ' sys-welcome' : ''));
    node.appendChild(ce('span', '', body));
    return node;
  }

  // 媒体消息可以带一段说明文字（caption），摘要里也要体现出来
  function mediaCaption(m) {
    if (!m || (m.kind !== 'image' && m.kind !== 'video' && m.kind !== 'voice' && m.kind !== 'file')) return '';
    return String(m.body || '').replace(/\s+/g, ' ').trim();
  }

  // 混合消息的 body 是有序块：[{t:'text',v}|{t:'img',id}]
  function mixBlocks(m) {
    var list = [];
    try { list = JSON.parse((m && m.body) || '[]'); } catch (e) { list = []; }
    return Array.isArray(list) ? list : [];
  }

  function messageImageIds(m) {
    if (!m) return [];
    if (m.kind === 'mix') {
      var ids = [];
      mixBlocks(m).forEach(function (b) {
        if (b && b.t === 'img' && b.id) ids.push(b.id);
      });
      return ids;
    }
    if (m.mediaList && m.mediaList.length) {
      return m.mediaList.map(function (md) { return md.id; });
    }
    if ((m.kind === 'image' || m.kind === 'sticker') && m.media) return [m.media.id];
    return [];
  }

  function messagePreview(m) {
    if (!m) return '';
    if (m.revokedAt) return '消息已撤回';
    if (m.kind === 'mix') {
      var images = 0;
      var stickers = 0;
      var parts = [];
      mixBlocks(m).forEach(function (b) {
        if (!b) return;
        if (b.t === 'img') images++;
        else if (b.t === 'sticker') stickers++;
        else if (b.t === 'text' && b.v) parts.push(String(b.v).replace(/\s+/g, ' ').trim());
      });
      var base = images ? '[图片' + (images > 1 ? '×' + images : '') + ']' : '';
      if (stickers) base += '[表情' + (stickers > 1 ? '×' + stickers : '') + ']';
      if (!base) base = '[图文]';
      var joined = parts.join(' ');
      return joined ? base + ' ' + joined : base;
    }
    var caption = mediaCaption(m);
    function withCaption(base) {
      return caption ? base + ' ' + caption : base;
    }
    if (m.kind === 'image') return withCaption('[图片]');
    if (m.kind === 'video') return withCaption('[视频]');
    if (m.kind === 'voice') return withCaption('[语音]');
    if (m.kind === 'file') return withCaption('[文件]' + (m.media && m.media.name ? ' ' + m.media.name : ''));
    if (m.kind === 'sticker') return m.body || '[贴纸]';
    if (m.kind === 'contact') {
      try {
        var card = JSON.parse(m.body || '{}');
        return '[名片] ' + (card.displayName || '用户');
      } catch (e) { return '[名片]'; }
    }
    return String(m.body || '');
  }

  function contactCardEl(m) {
    var card;
    try { card = JSON.parse(m.body || '{}'); } catch (e) { card = {}; }
    var node = ce('div', 'contact-card');
    node.setAttribute('role', 'button');
    node.setAttribute('data-act', 'profile');
    node.setAttribute('data-uid', card.id || '');
    node.appendChild(userAvatar({
      displayName: card.displayName || '用户',
      avatarHue: card.avatarHue || 210,
      avatar: card.avatar || ''
    }, 42));
    var main = ce('div', 'contact-card-main');
    main.appendChild(ce('div', 'contact-card-name', card.displayName || '用户'));
    main.appendChild(ce('div', 'contact-card-sub',
      (card.number ? 'ID ' + card.number : '@' + (card.username || 'unknown'))));
    node.appendChild(main);

    // 名片点开是资料卡；不是好友时直接在卡片上给一个「加好友」入口
    var isMe = !!(S.me && card.id === S.me.id);
    var isFriend = false;
    for (var i = 0; i < (S.friends || []).length; i++) {
      if (S.friends[i].id === card.id) { isFriend = true; break; }
    }
    if (!isMe && card.id && !isFriend) {
      var addBtn = ce('button', 'contact-card-add', '加好友');
      addBtn.type = 'button';
      addBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        addBtn.disabled = true;
        addBtn.textContent = '发送中…';
        api('/api/friends/requests', { method: 'POST', body: { userId: card.id } })
          .then(function (d) {
            addBtn.textContent = d.accepted ? '已添加' : '已申请';
            if (d.accepted) loadFriends();
            toast(d.accepted ? '你们已成为好友' : '好友申请已发送');
          })
          .catch(function (err) {
            addBtn.disabled = false;
            addBtn.textContent = '加好友';
            toast(err.message, true);
          });
      });
      node.appendChild(addBtn);
    } else {
      node.appendChild(ce('span', 'contact-card-tag', isMe ? '我' : '个人名片'));
    }
    return node;
  }

  function quoteEl(msg) {
    if (!msg.replyTo) return null;
    var target = null;
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].id && S.msgs[i].id === msg.replyTo) { target = S.msgs[i]; break; }
    }
    if (!target) return null;
    var quote = ce('div', 'quote');
    var who = target.sender ? target.sender.displayName : '消息';
    var b = ce('b', '', who + '：');
    quote.appendChild(b);
    // 被引用的消息撤回后，引用里只剩这句提示
    var text = target.revokedAt ? '该消息已撤回' : messagePreview(target);
    if (target.revokedAt) quote.classList.add('is-revoked');
    quote.appendChild(document.createTextNode(text));
    // 点引用块跳到原消息
    if (!target.revokedAt && target.seq) {
      quote.classList.add('is-jump');
      quote.title = '点击查看原消息';
      quote.setAttribute('role', 'button');
      quote.setAttribute('tabindex', '0');
      var jump = function (e) {
        e.stopPropagation();
        if (S.selectMode) return;
        jumpToMessage(target.seq);
      };
      quote.addEventListener('click', jump);
      quote.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          jump(e);
        }
      });
    }
    return quote;
  }

  // 纯文本里的链接与 @ 提及一次扫完：链接走新标签页（CSP 只禁内联脚本，<a> 安全）
  var RICH_RE = /@[^\s@，。！？、,:;]{1,24}|(?:https?:\/\/|www\.)[^\s<>"'，。！？、；：（）【】]+/g;
  var URL_TAIL_RE = /[.,;:!?)\]}>'"、，。！？；：）》】]+$/;

  function appendUrl(container, raw) {
    var url = raw;
    var tail = '';
    var hit = URL_TAIL_RE.exec(url);
    if (hit) {
      tail = hit[0];
      url = url.slice(0, url.length - tail.length);
    }
    if (!url) {
      container.appendChild(document.createTextNode(raw));
      return;
    }
    var a = ce('a', 'msg-link', url);
    a.href = /^https?:\/\//i.test(url) ? url : 'http://' + url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer nofollow';
    container.appendChild(a);
    if (tail) container.appendChild(document.createTextNode(tail));
  }

  function renderTextWithMentions(container, text) {
    var value = String(text || '');
    var last = 0;
    var hit;
    RICH_RE.lastIndex = 0;
    while ((hit = RICH_RE.exec(value))) {
      if (hit.index > last) container.appendChild(document.createTextNode(value.slice(last, hit.index)));
      var token = hit[0];
      if (token.charAt(0) === '@') {
        var name = token.slice(1);
        var isAll = name === '全体成员' || name === 'all';
        var known = !!((S.detail && S.detail.members) || []).some(function (m) {
          return m.displayName === name || m.username === name;
        });
        if (isAll || known) {
          container.appendChild(ce('span', 'mention' + (isAll ? ' mention-all' : ''), token));
        } else {
          container.appendChild(document.createTextNode(token));
        }
      } else {
        appendUrl(container, token);
      }
      last = hit.index + token.length;
      // 零宽匹配保护：正则命中空串时强制前进，避免死循环
      if (RICH_RE.lastIndex <= hit.index) RICH_RE.lastIndex = hit.index + 1;
    }
    if (last < value.length) container.appendChild(document.createTextNode(value.slice(last)));
  }

  // 媒体气泡统一收尾：引用、说明文字、已编辑标记都放进同一个气泡里，
  // 这样「图片 + 文字」才会渲染成一条消息，而不是只剩图片。
  function bubbleWithText(bubble, m, skipCaption) {
    var quote = quoteEl(m);
    if (quote) bubble.insertBefore(quote, bubble.firstChild);
    var caption = skipCaption ? '' : String(m.body || '').replace(/\s+$/, '');
    if (caption) {
      var cap = ce('div', 'bubble-caption');
      renderTextWithMentions(cap, caption);
      bubble.appendChild(cap);
    }
    if (m.editedAt) bubble.appendChild(ce('span', 'msg-edited', '已编辑'));
    if (quote || caption || m.editedAt) bubble.classList.add('has-text');
    return bubble;
  }

  /* 语音气泡：播放键 + 波形 + 时长（点波形可以跳到想听的位置） */
  var voiceAudioPlaying = null;

  function fmtVoiceDur(sec) {
    if (!isFinite(sec) || sec <= 0) return '0:00';
    var s = Math.round(sec);
    return Math.floor(s / 60) + ':' + pad2(s % 60);
  }

  // 波形高度由消息 ID 生成：同一条消息每次都长一样
  function voiceWaveHeights(seed, count) {
    var h = 7;
    var str = String(seed || '0');
    for (var i = 0; i < str.length; i++) h = (h * 131 + str.charCodeAt(i)) % 9973;
    var out = [];
    for (var j = 0; j < count; j++) {
      h = Math.abs((h * 1103515245 + 12345) % 2147483648);
      out.push(28 + ((h >> 9) % 72));
    }
    return out;
  }

  function voiceBubbleEl(m) {
    var wrap = ce('div', 'bubble voice has-audio');
    var audio = ce('audio', 'voice-audio');
    audio.preload = 'metadata';
    audio.src = '/api/media/' + m.media.id;

    var play = ce('button', 'voice-play');
    play.type = 'button';
    play.title = '播放语音';
    play.setAttribute('aria-label', '播放语音');
    play.appendChild(icon('i-play'));

    var wave = ce('div', 'voice-wave');
    voiceWaveHeights(m.id || m.media.id, 20).forEach(function (h) {
      var bar = ce('i');
      bar.style.height = h + '%';
      wave.appendChild(bar);
    });

    var dur = ce('span', 'voice-dur', '0:00');

    function paint() {
      var total = audio.duration;
      var now = audio.currentTime || 0;
      if (isFinite(total) && total > 0) {
        dur.textContent = fmtVoiceDur(total);
      }
      var ratio = (isFinite(total) && total > 0) ? Math.min(1, now / total) : 0;
      var cells = wave.children;
      for (var i = 0; i < cells.length; i++) {
        var on = (i + 0.5) / cells.length <= ratio;
        var cls = on ? 'is-on' : '';
        if (cells[i].className !== cls) cells[i].className = cls;
      }
    }

    function setPlaying(on) {
      clear(play);
      play.appendChild(icon(on ? 'i-pause' : 'i-play'));
      play.title = on ? '暂停' : '播放语音';
      play.className = 'voice-play' + (on ? ' is-playing' : '');
    }

    play.addEventListener('click', function () {
      if (audio.paused) {
        if (voiceAudioPlaying && voiceAudioPlaying !== audio) {
          voiceAudioPlaying.pause();
          voiceAudioPlaying.currentTime = 0;
        }
        voiceAudioPlaying = audio;
        var p = audio.play();
        if (p && p.catch) p.catch(function () { toast('无法播放这段语音', true); setPlaying(false); });
        setPlaying(true);
      } else {
        audio.pause();
      }
    });
    audio.addEventListener('loadedmetadata', paint);
    audio.addEventListener('timeupdate', paint);
    audio.addEventListener('play', function () { setPlaying(true); });
    audio.addEventListener('pause', function () { setPlaying(false); });
    audio.addEventListener('ended', function () {
      setPlaying(false);
      audio.currentTime = 0;
      paint();
    });
    wave.addEventListener('click', function (e) {
      var total = audio.duration;
      if (!isFinite(total) || total <= 0) return;
      var box = wave.getBoundingClientRect();
      if (!box.width) return;
      var ratio = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
      audio.currentTime = ratio * total;
      paint();
    });

    wrap.appendChild(play);
    wrap.appendChild(wave);
    wrap.appendChild(dur);
    wrap.appendChild(audio);
    return wrap;
  }

  function bubbleEl(m) {
    if (m.revokedAt) {
      return ce('div', 'bubble revoked', '消息已撤回');
    }

    if (m.kind === 'mix') {
      // 混合消息：文字和图片按发送时的顺序排在同一条消息里
      var mixBox = ce('div', 'bubble media mix');
      var mixIds = [];
      mixBlocks(m).forEach(function (b) {
        if (!b) return;
        if (b.t === 'img' && b.id) {
          var mixImg = ce('img', 'msg-img mix-img');
          mixImg.src = '/api/media/' + b.id;
          mixImg.alt = '图片';
          mixImg.loading = 'lazy';
          mixImg.setAttribute('data-act', 'view');
          mixImg.setAttribute('data-media-id', b.id);
          mixImg.addEventListener('load', onMediaLoaded);
          mixBox.appendChild(mixImg);
          mixIds.push(b.id);
        } else if (b.t === 'sticker') {
          // 表情和文字发在同一条消息里：表情按贴纸尺寸渲染
          if (b.id) {
            var mixSticker = ce('img', 'mix-sticker');
            mixSticker.src = '/api/media/' + b.id;
            mixSticker.alt = '表情';
            mixSticker.loading = 'lazy';
            mixSticker.addEventListener('load', onMediaLoaded);
            mixBox.appendChild(mixSticker);
          } else if (b.v) {
            mixBox.appendChild(ce('span', 'mix-sticker-emoji', b.v));
          }
        } else if (b.t === 'text' && b.v) {
          var para = ce('div', 'bubble-caption');
          renderTextWithMentions(para, b.v);
          mixBox.appendChild(para);
        }
      });
      if (mixIds.length) mixBox.setAttribute('data-media-ids', mixIds.join(','));
      return bubbleWithText(mixBox, m, true);
    }

    if (m.kind === 'image' && m.media) {
      var wrap = ce('div', 'bubble media');
      var album = (m.mediaList && m.mediaList.length > 1) ? m.mediaList.slice(0, 9) : null;
      if (album) {
        // 多图消息：一条消息里横向排开，左右滑动查看
        var strip = ce('div', 'album-strip');
        var stripIds = [];
        album.forEach(function (md) {
          var cell = ce('img', 'album-img');
          cell.src = '/api/media/' + md.id;
          cell.alt = md.name || '图片';
          cell.loading = 'lazy';
          cell.setAttribute('data-act', 'view');
          cell.setAttribute('data-media-id', md.id);
          cell.addEventListener('load', onMediaLoaded);
          strip.appendChild(cell);
          stripIds.push(md.id);
        });
        wrap.setAttribute('data-media-ids', stripIds.join(','));
        wrap.appendChild(strip);
        if (stripIds.length > 1) wrap.appendChild(ce('span', 'album-count', stripIds.length + ' 张'));
        return bubbleWithText(wrap, m);
      }
      var img = ce('img', 'msg-img');
      img.src = '/api/media/' + m.media.id;
      img.alt = m.media.name || '图片';
      img.loading = 'lazy';
      if (m.media.width && m.media.height) {
        img.style.aspectRatio = m.media.width + ' / ' + m.media.height;
      }
      img.setAttribute('data-act', 'view');
      img.setAttribute('data-media-id', m.media.id);
      img.addEventListener('load', onMediaLoaded);
      wrap.setAttribute('data-media-ids', m.media.id);
      wrap.appendChild(img);
      return bubbleWithText(wrap, m);
    }

    if (m.kind === 'video' && m.media) {
      return videoBubbleEl(m);
    }

    if (m.kind === 'voice' && m.media) {
      return bubbleWithText(voiceBubbleEl(m), m);
    }

    if (m.kind === 'sticker') {
      // 自定义表情包是一张图片，内置表情还是大号 emoji
      if (m.media && m.media.id) {
        var stickerBox = ce('div', 'bubble sticker-image');
        var stickerImg = ce('img', 'sticker-img');
        stickerImg.src = '/api/media/' + m.media.id;
        stickerImg.alt = '表情';
        stickerImg.loading = 'lazy';
        stickerImg.setAttribute('data-act', 'view');
        stickerImg.setAttribute('data-media-id', m.media.id);
        stickerImg.addEventListener('load', onMediaLoaded);
        stickerBox.appendChild(stickerImg);
        return stickerBox;
      }
      return ce('div', 'bubble sticker', m.body || '🙂');
    }

    if (m.kind === 'contact') {
      var contactBubble = ce('div', 'bubble contact-bubble');
      contactBubble.appendChild(contactCardEl(m));
      // 名片正文是 JSON，不能当说明文字渲染
      return bubbleWithText(contactBubble, m, true);
    }

    if (m.kind === 'file' && m.media) {
      var bubble = ce('div', 'bubble');
      var card = ce('button', 'file-card');
      // 点开先预览/编辑，下载在预览页里
      card.setAttribute('data-act', 'file');
      card.setAttribute('data-media-id', m.media.id);
      card.setAttribute('data-name', m.media.name || 'file');
      var ic = ce('span', 'file-icon');
      ic.appendChild(icon('i-file'));
      card.appendChild(ic);
      var meta = ce('div', 'file-meta');
      meta.appendChild(ce('div', 'file-name', m.media.name || '文件'));
      meta.appendChild(ce('div', 'file-size', fmtSize(m.media.size)));
      card.appendChild(meta);
      bubble.appendChild(card);
      return bubbleWithText(bubble, m);
    }

    var textBubble = ce('div', 'bubble');
    var quote = quoteEl(m);
    if (quote) textBubble.appendChild(quote);
    renderTextWithMentions(textBubble, m.body || '');
    if (m.editedAt) textBubble.appendChild(ce('span', 'msg-edited', '已编辑'));
    return textBubble;
  }

  function reactionsEl(m) {
    var wrap = ce('div', 'reactions');
    var map = {};
    var order = [];
    (m.reactions || []).forEach(function (r) {
      if (!map[r.emoji]) { map[r.emoji] = []; order.push(r.emoji); }
      map[r.emoji].push(r.userId);
    });
    order.forEach(function (emoji) {
      var users = map[emoji];
      var btn = ce('button', 'react' + (users.indexOf(S.me.id) >= 0 ? ' mine' : ''));
      btn.setAttribute('data-act', 'react');
      btn.setAttribute('data-emoji', emoji);
      btn.setAttribute('data-id', m.id);
      btn.appendChild(ce('em', '', emoji));
      if (users.length > 1) btn.appendChild(ce('b', '', String(users.length)));
      wrap.appendChild(btn);
    });
    return wrap;
  }

  // 撤回后的消息：居中的浅色提示条（对齐 QQ），自己的还能一键「重新编辑」
  function revokedEl(m) {
    var mine = m.senderId === S.me.id;
    var who = mine ? '你' : ((m.sender && m.sender.displayName) || '对方');
    var row = ce('div', 'msg is-revoked' + (mine ? ' mine' : ''));
    row.setAttribute('data-id', m.id || '');
    row.setAttribute('data-seq', String(m.seq || 0));
    var pill = ce('div', 'revoked-pill');
    pill.appendChild(ce('span', 'revoked-text', who + '撤回了一条消息'));
    var lastBody = m._lastBody || revokedBodyOf(m.id);
    if (mine && lastBody) {
      var again = ce('button', 'revoked-again', '重新编辑');
      again.type = 'button';
      again.addEventListener('click', function (e) {
        e.stopPropagation();
        insertAtCursor(lastBody);
        focusComposerEnd();
      });
      pill.appendChild(again);
    }
    row.appendChild(pill);
    return row;
  }

  function revokedBodyOf(id) {
    if (!id || !S.revokedBodies) return '';
    return S.revokedBodies[id] || '';
  }

  function rememberRevokedBody(id, body) {
    if (!id || !body) return;
    if (!S.revokedBodies) S.revokedBodies = {};
    S.revokedBodies[id] = body;
    // 只留最近 200 条，避免一直占内存
    var keys = Object.keys(S.revokedBodies);
    if (keys.length > 200) {
      keys.slice(0, keys.length - 200).forEach(function (k) { delete S.revokedBodies[k]; });
    }
  }

  function msgNode(m) {
    var mine = m.senderId === S.me.id;
    if (m.kind === 'system') return sysEl(m);
    if (m.revokedAt) return revokedEl(m);

    var showName = !!(S.conv && (S.conv.kind === 'group' || !mine));
    var row = ce('div', 'msg' + (mine ? ' mine' : '') + (showName ? ' has-name' : '') +
      (m.tempId ? ' pending' : '') +
      (S.selectMode && m.id && S.selected[m.id] ? ' selected' : ''));
    row.setAttribute('data-id', m.id || '');
    row.setAttribute('data-seq', String(m.seq || 0));
    if (m.tempId) row.setAttribute('data-temp-id', m.tempId);
    if (S.selectMode && m.id) {
      row.appendChild(ce('span', 'msg-check', S.selected[m.id] ? '✓' : ''));
    }

    var name = m.sender ? m.sender.displayName : '未知';
    var av = avatarEl(name, m.sender ? m.sender.avatarHue : 210, 34, '', m.sender ? (m.sender.avatar || '') : '');
    av.setAttribute('data-uid', m.senderId || '');
    av.className += ' msg-avatar';
    row.appendChild(av);

    var main = ce('div', 'msg-main');
    if (showName) {
      main.appendChild(ce('div', 'msg-name', name));
    }
    // 精华是群聊功能：只有群聊里才显示这枚小标签
    var essenceOn = !!m.essence && !!S.conv && S.conv.kind === 'group';
    if (essenceOn) main.appendChild(ce('div', 'msg-essence', '精华'));

    // 自己的已读在气泡左侧，别人的已读在气泡右侧
    var line = ce('div', 'msg-line');
    var state = ce('span', 'msg-state');
    state.setAttribute('data-seq', String(m.seq || 0));
    state.setAttribute('data-mine', mine ? '1' : '0');
    var bubble = bubbleEl(m);
    if (essenceOn) bubble.classList.add('is-essence');
    // 操作入口只有右键（触屏长按），行内不再挂「更多」按钮
    if (mine) line.appendChild(state);
    if (mine) {
      line.appendChild(bubble);
    } else {
      line.appendChild(bubble);
    }
    if (!mine) line.appendChild(state);
    // 触屏上右键不可用：额外给一枚「更多」按钮，长按之外也能直接打开消息菜单
    if (m.id) {
      var moreBtn = ce('button', 'msg-more');
      moreBtn.type = 'button';
      moreBtn.title = '消息操作';
      moreBtn.setAttribute('aria-label', '消息操作');
      moreBtn.appendChild(icon('i-more'));
      moreBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        openMenu(m, moreBtn);
      });
      line.appendChild(moreBtn);
    }
    main.appendChild(line);
    main.appendChild(reactionsEl(m));
    row.appendChild(main);
    return row;
  }

  function timeSep(ts) {
    var node = ce('div', 'time-sep');
    node.appendChild(ce('span', '', fmtClock(ts)));
    return node;
  }

  function renderMessages(keepScroll) {
    var inner = $('#msgInner');
    var oldHeight = $('#msgScroll').scrollHeight;
    var oldTop = $('#msgScroll').scrollTop;
    clear(inner);

    var lastDay = '';
    var prev = null;
    S.msgs.forEach(function (m) {
      var day = fmtDay(m.createdAt);
      var dayChanged = day !== lastDay;
      if (dayChanged) {
        inner.appendChild(daySep(day));
        lastDay = day;
      }
      var gap = !prev || prev.kind === 'system' || dayChanged ||
        m.createdAt - prev.createdAt > 300;
      if (gap) inner.appendChild(timeSep(m.createdAt));
      inner.appendChild(msgNode(m));
      prev = m;
    });

    if (keepScroll) {
      var scroll = $('#msgScroll');
      scroll.scrollTop = scroll.scrollHeight - oldHeight + oldTop;
      // 往前插历史后下标整体后移，重新以当前位置为起点，避免误判成翻动
      resetScrollTrack();
    }
    renderReadState();
    updateScrollBtn();
  }

  function appendMessageNode(m) {
    if (S.hidden[m.id]) return;
    var inner = $('#msgInner');
    var day = fmtDay(m.createdAt);
    var seps = $$('.day-sep span', inner);
    var lastDayText = seps.length ? seps[seps.length - 1].textContent : '';
    var dayChanged = day !== lastDayText;
    if (dayChanged) inner.appendChild(daySep(day));
    var prev = S.msgs.length > 1 ? S.msgs[S.msgs.length - 2] : null;
    var gap = !prev || prev.kind === 'system' || dayChanged ||
      m.createdAt - prev.createdAt > 300;
    if (gap) inner.appendChild(timeSep(m.createdAt));
    inner.appendChild(msgNode(m));
    updateScrollBtn();
  }

  /** 把等待确认的临时消息原地升级为真实消息，避免整行重绘造成闪动 */
  function upgradeTemp(tempId, real) {
    var node = document.querySelector('[data-temp-id="' + tempId + '"]');
    if (node) {
      node.removeAttribute('data-temp-id');
      node.className = node.className.replace(/\s*(pending|failed)\b/g, '');
      var retry = node.querySelector('.msg-retry');
      if (retry && retry.parentNode) retry.parentNode.removeChild(retry);
      node.setAttribute('data-id', real.id || '');
      var state = node.querySelector('.msg-state');
      if (state) state.setAttribute('data-seq', String(real.seq || 0));
    }
    var replaced = false;
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].tempId === tempId) {
        S.msgs[i] = real;
        replaced = true;
        break;
      }
    }
    if (!replaced) S.msgs.push(real);
    S.msgIds[real.id] = true;
    if (real.seq > S.lastSeq) S.lastSeq = real.seq;
    S.pending = S.pending.filter(function (p) { return p.tempId !== tempId; });
  }

  function dropTemp(tempId) {
    var node = document.querySelector('[data-temp-id="' + tempId + '"]');
    if (node && node.parentNode) node.parentNode.removeChild(node);
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].tempId === tempId) { S.msgs.splice(i, 1); break; }
    }
    S.pending = S.pending.filter(function (p) { return p.tempId !== tempId; });
  }

  function receiveMessage(m) {
    if (!m || !m.id) return;
    if (S.hidden[m.id]) return;
    if (S.msgIds[m.id]) return;

    var pending = null;
    for (var i = 0; i < S.pending.length; i++) {
      var p = S.pending[i];
      var same = p.kind === m.kind && (p.body || '') === (m.body || '');
      if (same && p.mediaId && m.media && m.media.id !== p.mediaId) same = false;
      if (same) { pending = p; break; }
    }

    if (pending) {
      upgradeTemp(pending.tempId, m);
    } else {
      S.msgIds[m.id] = true;
      S.msgs.push(m);
      if (m.seq > S.lastSeq) S.lastSeq = m.seq;
      appendMessageNode(m);
    }

    var atBottom = nearBottom();
    if (atBottom || m.senderId === S.me.id) {
      scrollBottom(true);
    } else {
      bumpScrollBadge();
      updateScrollBtn();
    }
    if (m.senderId !== S.me.id) {
      delete S.typing[m.senderId];
      renderHeader();
      markRead(S.lastSeq);
      // 拍我的系统消息已经由 handlePokeNotice 发过专门通知，不再走普通新消息通知
      if (!isPokeToMe(m)) notifyMessage(m);
    }
    renderReadState();
    saveActiveCache();
  }

  function updateConvFromMessage(m) {
    var c = findConv(m.conversationId);
    if (!c) { refreshConversations(); return; }
    c.lastSeq = m.seq;
    c.lastAt = m.createdAt;
    c.lastSenderId = m.senderId;
    c.lastKind = m.kind;
    c.lastSenderName = m.sender ? m.sender.displayName : '';
    c.lastPreview = m.kind === 'system' ? m.body : messagePreview(m);
    if (c.lastPreview && c.lastPreview.length > 60) c.lastPreview = c.lastPreview.slice(0, 60);
    if (!viewingConv(m.conversationId) && m.senderId !== S.me.id) c.unread = (c.unread || 0) + 1;
    sortConvs();
    renderConvs();
    renderRailDot();
  }

  function renderReadState() {
    var mineLast = null;
    for (var i = S.msgs.length - 1; i >= 0; i--) {
      if (S.msgs[i].senderId === S.me.id && S.msgs[i].kind !== 'system') { mineLast = S.msgs[i]; break; }
    }
    var seq = mineLast ? (mineLast.seq || 0) : 0;
    var isGroup = !!(S.conv && S.conv.kind === 'group');
    var members = (S.detail && S.detail.members) || [];
    var others = 0;
    var readers = 0;
    var peerRead = 0;

    if (isGroup) {
      members.forEach(function (m) {
        if (m.id === S.me.id) return;
        others++;
        var read = S.reads[m.id] || m.lastReadSeq || 0;
        if (read >= seq) readers++;
      });
    } else if (S.conv && S.conv.peer) {
      peerRead = S.reads[S.conv.peer.id] ||
        (S.detail && S.detail.peer ? S.detail.peer.lastReadSeq || 0 : 0);
    }

    $$('.msg-state').forEach(function (node) {
      var nodeSeq = parseInt(node.getAttribute('data-seq'), 10) || 0;
      var isMine = node.getAttribute('data-mine') === '1';
      clear(node);
      node.className = 'msg-state';
      node.removeAttribute('title');

      if (!isMine) {
        // 别人发来的消息：已读显示在气泡右侧
        var readByMe = S.readSeq >= nodeSeq;
        node.className = 'msg-state' + (readByMe ? ' is-read' : '');
        node.appendChild(ce('span', '', readByMe ? '已读' : '未读'));
        return;
      }

      if (nodeSeq !== seq) return;

      if (isGroup) {
        var unread = Math.max(0, others - readers);
        node.className = 'msg-state is-read' + (readers ? '' : ' is-zero');
        node.appendChild(icon('i-read'));
        node.appendChild(ce('span', '', String(readers)));
        node.title = readers + ' 人已读，' + unread + ' 人未读';
      } else {
        var read = peerRead >= seq;
        node.className = 'msg-state' + (read ? ' is-read' : '');
        node.appendChild(ce('span', '', read ? '已读' : '未读'));
      }
    });
  }

  // S.readSynced 记「服务端已确认」的最大 seq：界面先推进，发送失败要能再试，
  // 否则会话列表轮询会按服务端旧值把未读角标又画回来（已读还挂着提示）。
  function markRead(seq) {
    if (!S.activeId || !seq) return;
    if (seq > S.readSeq) S.readSeq = seq;
    if (seq <= (S.readSynced || 0)) return;
    var convId = S.activeId;
    clearTimeout(S.readTimer);
    S.readTimer = setTimeout(function () {
      api('/api/conversations/' + convId + '/read', { method: 'POST', body: { seq: seq } })
        .then(function () {
          if (convId === S.activeId && seq > (S.readSynced || 0)) S.readSynced = seq;
        })
        .catch(function () { /* 静默：下次新消息/切换会话时再重试 */ });
      var c = findConv(convId);
      if (c) {
        c.lastReadSeq = seq;
        c.unread = 0;
      }
      renderRailDot();
    }, 600);
  }

  function setReply(m) {
    S.replyTo = m || null;
    var strip = $('#replyStrip');
    if (!m) {
      strip.hidden = true;
      $('#replyText').textContent = '';
      return;
    }
    var name = m.sender ? m.sender.displayName : '消息';
    var text = m.revokedAt ? '消息已撤回' : messagePreview(m);
    $('#replyText').textContent = name + '：' + String(text || '').slice(0, 80);
    strip.hidden = false;
    if (window.innerWidth > 760) focusComposerEnd();
  }

  function resizeInput() {
    var input = $('#input');
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = Math.min(160, input.scrollHeight) + 'px';
    var hasText = composerHasText();
    // 输入框里待发的表情也算内容，否则发送按钮会一直灰着
    var pendingStickers = typeof stickerPending === 'function' ? stickerPending().length : 0;
    var hasContent = hasText || S.attach.length > 0 || pendingStickers > 0;
    input.className = 'composer-input' + (hasContent ? '' : ' is-empty');
    var send = $('#sendBtn');
    if (send) send.disabled = S.uploading || !hasContent || !S.activeId;
  }

  function updateComposerHint() {
    var input = $('#input');
    if (!input) return;
    input.setAttribute('data-placeholder', window.innerWidth <= 760
      ? '输入消息…'
      : '输入消息，Enter 发送，Shift + Enter 换行');
  }

  function hideMentionPop() {
    var pop = $('#mentionPop');
    if (pop) pop.hidden = true;
  }

  function updateMentionPop() {
    var pop = $('#mentionPop');
    var input = $('#input');
    if (!pop || !input) return;
    if (!S.conv || S.conv.kind !== 'group' || !S.detail) {
      pop.hidden = true;
      return;
    }
    var pos = composerCaretOffset(input);
    var before = composerText(input).slice(0, pos);
    var match = /@([^\s@]*)$/.exec(before);
    if (!match) { pop.hidden = true; return; }

    var q = match[1].toLowerCase();
    var candidates = (S.detail.members || []).filter(function (m) {
      if (m.id === S.me.id) return false;
      return !q || m.displayName.toLowerCase().indexOf(q) >= 0 || (m.username || '').toLowerCase().indexOf(q) >= 0;
    }).slice(0, 8);
    var items = [{ displayName: '全体成员', username: 'all', all: true }].concat(candidates);
    clear(pop);
    items.forEach(function (m) {
      var btn = ce('button', '', m.displayName);
      btn.type = 'button';
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        replaceComposerRange(match.index, pos, '@' + m.displayName + ' ');
        hideMentionPop();
      });
      pop.appendChild(btn);
    });
    pop.hidden = false;
  }

  var EMOJI_LIST = [
    '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣',
    '🙂', '🙃', '😉', '😊', '😍', '🥰', '😘', '😋',
    '😜', '🤪', '🤔', '🤨', '😐', '😑', '😶', '🙄',
    '😏', '😣', '😥', '😮', '😯', '😪', '😴', '😌',
    '😔', '🤗', '🤓', '😎', '😕', '😟', '🙁', '😲',
    '😖', '😞', '😤', '😭', '😢', '😨', '😰', '😱',
    '😳', '😡', '🥺', '😷', '🤒', '🤕', '🤢', '🤮',
    '🥵', '🥶', '😵', '🤯', '🤠', '🥳', '😇', '🤫',
    '🫡', '🫠', '🥹', '🤭', '🤐', '😬', '🫢', '🫣',
    '👍', '👎', '👏', '🙏', '💪', '🤝', '👌', '✌️',
    '🤞', '🫰', '👋', '🤙', '💅', '🫶', '❤️', '🧡',
    '💛', '💚', '💙', '💜', '🖤', '🤍', '💔', '💯',
    '🔥', '✨', '🎉', '🎊', '🎁', '🌹', '🌸', '🍀',
    '🌈', '☀️', '🌙', '⭐', '☁️', '🌧️', '❄️', '⚡',
    '🐱', '🐶', '🐼', '🐷', '🦊', '🐻', '🐰', '🐯',
    '🍺', '☕', '🍰', '🍜', '🍉', '🍓', '🍕', '🍔'
  ];

  function insertAtCursor(text) {
    insertTextAtCaret(text);
    composerChanged();
  }

  var STICKER_LIST = [
    '😂', '🥰', '😎', '🤔', '😭', '😡', '👍', '👏',
    '🙏', '💪', '❤️', '🔥', '🎉', '🌹', '🍺', '☕',
    '🐱', '🐶', '🌙', '⭐', '💯', '👌', '🤝', '😴',
    '🥳', '😜', '🤗', '🫡', '🙃', '😇', '🤩', '😋',
    '🤤', '🫠', '💔', '💖', '✨', '🎁', '🍀', '🌈',
    '☀️', '🌧️', '🐼', '🐷', '🦊', '👊', '✌️', '🤞'
  ];

  // 表情已经并进表情包面板（底栏「表情」tab），这里只留插入能力
  function insertEmojiAtCursor(emoji) {
    insertAtCursor(emoji);
  }

/* ===== 08b-composer.js ===== */
  /* ---------------------- 富文本输入框：文字 + 行内图片 ---------------------- */
  // 输入框是 contenteditable：粘贴/选择图片后缩略图直接停在光标处，
  // 文字可以在图片前后继续输入（对齐 QQ）。这里把「DOM ↔ 纯文本」与光标操作集中起来，
  // 其它分片只调用 composerText / setComposerText / insertTextAtCaret 等函数。

  var ZWSP = '\u200b';

  function composerEl() {
    return $('#input');
  }

  function isComposerChip(node) {
    if (!node || node.nodeType !== 1) return false;
    return String(node.className || '').indexOf('composer-media') >= 0;
  }

  function stripZwsp(text) {
    return String(text || '').replace(/\u200b/g, '');
  }

  // 逐字符遍历输入框：文本节点按字吐字符，<br> 与块级边界吐换行。
  // composerText 与 composerPointAt 共用这份规则，偏移量才不会对不上。
  function composerWalk(root, handlers) {
    var last = '';
    function pushChar(ch, node, index) {
      handlers.char(ch, node, index);
      last = ch;
    }
    function pushBreak(node, index) {
      handlers.brk(node, index);
      last = '\n';
    }
    function onlyBreak(node) {
      return node.childNodes.length === 1 && node.firstChild &&
        node.firstChild.nodeType === 1 && node.firstChild.tagName === 'BR';
    }
    function walk(node) {
      for (var i = 0; i < node.childNodes.length; i++) {
        var child = node.childNodes[i];
        if (child.nodeType === 3) {
          var raw = child.nodeValue || '';
          for (var c = 0; c < raw.length; c++) {
            var ch = raw.charAt(c);
            if (ch === ZWSP) continue;
            pushChar(ch, child, c);
          }
          continue;
        }
        if (child.nodeType !== 1) continue;
        if (isComposerChip(child)) continue;
        var tag = child.tagName;
        if (tag === 'BR') { pushBreak(node, i); continue; }
        if (tag === 'DIV' || tag === 'P') {
          if (last && last !== '\n') pushBreak(node, i);
          // <div><br></div> 是浏览器表示的空行，块级换行已经算过一次
          if (onlyBreak(child)) continue;
        }
        walk(child);
      }
    }
    walk(root);
  }

  // 输入框内容 → 纯文本（行内附件缩略图不占文字）
  function composerText(root) {
    var el = root || composerEl();
    if (!el) return '';
    var out = '';
    composerWalk(el, {
      char: function (ch) { out += ch; },
      brk: function () { out += '\n'; }
    });
    return out;
  }

  // 纯文本 → 输入框内容（草稿恢复、发送后清空）
  function setComposerText(text, root) {
    var el = root || composerEl();
    if (!el) return;
    clear(el);
    var value = String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n');
    if (!value) return;
    var lines = value.split('\n');
    for (var i = 0; i < lines.length; i++) {
      if (i) el.appendChild(document.createElement('br'));
      if (lines[i]) el.appendChild(document.createTextNode(lines[i]));
    }
  }

  function composerHasText() {
    return composerText().replace(/\s+$/, '').replace(/^\s+/, '') !== '';
  }

  // 光标在纯文本中的偏移（换行算 1 个字符，缩略图不算）
  function composerCaretOffset(root) {
    var el = root || composerEl();
    if (!el) return 0;
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel || !sel.rangeCount) return composerText(el).length;
    var range = sel.getRangeAt(0);
    if (!el.contains(range.startContainer)) return composerText(el).length;
    var pre = document.createRange();
    pre.selectNodeContents(el);
    try {
      pre.setEnd(range.startContainer, range.startOffset);
    } catch (e) {
      return composerText(el).length;
    }
    var holder = document.createElement('div');
    holder.appendChild(pre.cloneContents());
    return composerText(holder).length;
  }

  // 纯文本偏移 → DOM 位置（替换 @ 提及用）
  function composerPointAt(root, offset) {
    var found = null;
    var acc = 0;
    composerWalk(root, {
      char: function (ch, node, index) {
        if (found) return;
        if (acc === offset) found = { node: node, offset: index };
        acc++;
      },
      brk: function (node, index) {
        if (found) return;
        if (acc === offset) found = { node: node, offset: index };
        acc++;
      }
    });
    return found || { node: root, offset: root.childNodes.length };
  }

  function focusComposerEnd() {
    var el = composerEl();
    if (!el) return;
    try { el.focus(); } catch (e) { /* 忽略 */ }
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel) return;
    var range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // 光标处插入纯文本（表情、@、粘贴）
  function insertTextAtCaret(text) {
    var el = composerEl();
    if (!el || text === null || text === undefined) return;
    var value = String(text);
    try { el.focus(); } catch (e) { /* 忽略 */ }
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) focusComposerEnd();
    var ok = false;
    try { ok = document.execCommand('insertText', false, value); } catch (e) { ok = false; }
    if (!ok) {
      el.appendChild(document.createTextNode(value));
      focusComposerEnd();
    }
  }

  // 光标处插入行内附件缩略图，并把光标移到缩略图之后
  function insertNodeAtCaret(node) {
    var el = composerEl();
    if (!el) return;
    try { el.focus(); } catch (e) { /* 忽略 */ }
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) {
      el.appendChild(node);
      el.appendChild(document.createTextNode(ZWSP));
      focusComposerEnd();
      return;
    }
    var range = sel.getRangeAt(0);
    range.deleteContents();
    range.insertNode(node);
    var tail = document.createTextNode(ZWSP);
    if (node.parentNode) node.parentNode.insertBefore(tail, node.nextSibling);
    var after = document.createRange();
    after.setStart(tail, 1);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
  }

  function removeAttachChip() {
    var el = composerEl();
    if (!el) return;
    var chips = el.querySelectorAll('.composer-media');
    for (var i = 0; i < chips.length; i++) {
      if (chips[i].parentNode) chips[i].parentNode.removeChild(chips[i]);
    }
  }

  // Shift + Enter 换行
  function insertComposerBreak() {
    var el = composerEl();
    var sel = window.getSelection ? window.getSelection() : null;
    if (!el || !sel) return;
    try { el.focus(); } catch (e) { /* 忽略 */ }
    if (!sel.rangeCount || !el.contains(sel.anchorNode)) focusComposerEnd();
    var ok = false;
    try { ok = document.execCommand('insertLineBreak'); } catch (e) { ok = false; }
    if (!ok && sel.rangeCount) {
      var range = sel.getRangeAt(0);
      range.deleteContents();
      var br = document.createElement('br');
      range.insertNode(br);
      var tail = document.createTextNode(ZWSP);
      if (br.parentNode) br.parentNode.insertBefore(tail, br.nextSibling);
      var after = document.createRange();
      after.setStart(tail, 1);
      after.collapse(true);
      sel.removeAllRanges();
      sel.addRange(after);
    }
    composerChanged();
  }

  // 用 text 替换 [start, end) 这段纯文本（@ 提及补全）
  function replaceComposerRange(start, end, text) {
    var el = composerEl();
    if (!el || end < start) return;
    var p1 = composerPointAt(el, start);
    var p2 = composerPointAt(el, end);
    try { el.focus(); } catch (e) { /* 忽略 */ }
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel) return;
    var range = document.createRange();
    try {
      range.setStart(p1.node, p1.offset);
      range.setEnd(p2.node, p2.offset);
    } catch (e) {
      focusComposerEnd();
      insertTextAtCaret(text);
      composerChanged();
      return;
    }
    sel.removeAllRanges();
    sel.addRange(range);
    insertTextAtCaret(text);
    composerChanged();
  }

  // 按顺序把输入框拆成文字块与图片块（混合消息用）
  function composerBlocks() {
    var el = composerEl();
    if (!el) return [];
    var out = [];
    var buf = '';
    function flushText() {
      if (!buf) return;
      out.push({ t: 'text', v: buf });
      buf = '';
    }
    function walk(node) {
      for (var i = 0; i < node.childNodes.length; i++) {
        var child = node.childNodes[i];
        if (child.nodeType === 3) {
          buf += stripZwsp(child.nodeValue);
          continue;
        }
        if (child.nodeType !== 1) continue;
        if (isComposerChip(child)) {
          flushText();
          // 待发的表情和文字一起发成一条消息，顺序按光标位置保留
          var stickerId = child.getAttribute('data-sticker');
          if (stickerId) { out.push({ t: 'sticker', id: stickerId }); continue; }
          var stickerEmoji = child.getAttribute('data-sticker-emoji');
          if (stickerEmoji) { out.push({ t: 'sticker', v: stickerEmoji }); continue; }
          out.push({ t: 'img', id: child.getAttribute('data-attach') || '' });
          continue;
        }
        var tag = child.tagName;
        if (tag === 'BR') { buf += '\n'; continue; }
        if (tag === 'DIV' || tag === 'P') {
          if (buf && buf.charAt(buf.length - 1) !== '\n') buf += '\n';
          if (child.childNodes.length === 1 && child.firstChild &&
            child.firstChild.nodeType === 1 && child.firstChild.tagName === 'BR') continue;
        }
        walk(child);
      }
    }
    walk(el);
    flushText();
    return out;
  }

  // 输入框内容变化后的统一收尾：草稿、高度、发送按钮
  function composerChanged() {
    if (S.activeId) S.drafts[S.activeId] = composerText();
    resizeInput();
  }

/* ===== 08c-send.js ===== */
  /* ------------------------------ 发送与重试 ------------------------------ */
  /* 从 08-messages.js 拆出来，只放「发消息」这条链路 */

  function sendCurrent() {
    if (!S.activeId || S.uploading) return;
    var text = composerText().replace(/\s+$/, '');
    var stickers = stickerPending().slice();
    if (!text && !S.attach.length && !stickers.length) return;

    var convId = S.activeId;
    var mode = S.imgMode || 'single';
    // 先在清空输入框之前取好文字 / 表情的先后顺序：两者要发成同一条消息
    var blocks = composerBlocks();

    function clearComposer() {
      setComposerText('');
      clearStickerPending();
      resizeInput();
      delete S.drafts[convId];
    }

    // 没有待上传的附件：文字 + 表情一条消息发完
    if (!S.attach.length) {
      if (!stickers.length) {
        clearComposer();
        sendMessage('text', text, null);
        if (window.innerWidth > 760) focusComposerEnd();
        return;
      }
      // 只有一个表情、没有文字：保留原本的大图「贴纸」气泡
      var lone = (stickers.length === 1 && !text && blocks.length === 1) ? stickers[0] : null;
      var payload = lone ? null : stickerMixBody(blocks);
      clearComposer();
      if (lone) {
        if (lone.media) sendMessage('sticker', '', lone.media);
        else sendMessage('sticker', lone.emoji || '', null);
      } else if (payload && payload.blocks.length) {
        sendMessage('mix', payload.body, payload.media);
      }
      if (window.innerWidth > 760) focusComposerEnd();
      return;
    }

    if (S.attach.length) {
      var stickerBlocks = blocks.filter(function (b) { return b && b.t === 'sticker'; });
      uploadPending().then(function (up) {
        if (S.activeId !== convId) {
          // 上传期间切换了会话：附件预览已被 clearAttachment 清掉，把文字退回草稿并明确提示，
          // 避免用户以为消息已发出（静默丢弃）。
          if (text) S.drafts[convId] = text;
          toast('已切换到其他会话，这些附件没有发送', true);
          return;
        }
        var items = up.items;
        var media = up.media;
        var allImages = items.every(function (item) { return item.kind === 'image'; });
        var mediaOf = {};
        items.forEach(function (item, i) {
          if (media[i]) mediaOf[item.id] = media[i].id;
        });
        setComposerText('');
        clearStickerPending();
        clearAttachment();
        resizeInput();
        delete S.drafts[convId];

        var mix = null;
        if (allImages && (mode === 'mixed' || stickerBlocks.length)) {
          mix = [];
          (blocks || []).forEach(function (b) {
            if (!b) return;
            if (b.t === 'img') {
              var mid = mediaOf[b.id];
              if (!mid) return;
              var last = mix[mix.length - 1];
              if (!last || last.t !== 'img' || last.id !== mid) mix.push({ t: 'img', id: mid });
              return;
            }
            if (b.t === 'sticker') {
              if (b.id) mix.push({ t: 'sticker', id: b.id });
              else if (b.v) mix.push({ t: 'sticker', v: b.v });
              return;
            }
            if (b.t !== 'text') return;
            var v = String(b.v || '').replace(/\s+$/, '');
            if (!v) return;
            var prev = mix[mix.length - 1];
            if (prev && prev.t === 'text') prev.v += '\n' + v;
            else mix.push({ t: 'text', v: v });
          });
        }

        if (mix && mix.length) {
          // 图文混合：一条消息里按顺序放文字、图片和表情
          var hasImage = mix.some(function (b) { return b.t === 'img'; });
          if (hasImage) {
            sendMessage('mix', JSON.stringify(mix), media[0], media);
          } else {
            var joined = mix.filter(function (b) { return b.t === 'text'; })
              .map(function (b) { return b.v || ''; }).join('\n').trim();
            if (joined) sendMessage('text', joined, null);
          }
        } else if (mode === 'grid' && allImages && items.length > 1) {
          // 多图：一条消息，图片横向排开左右滑动
          sendMessage('image', text, media[0], media);
        } else {
          // 单张 / 混合附件：一条消息一个媒体，文字挂在第一个上
          items.forEach(function (item, i) {
            sendMessage(item.kind, i === 0 ? text : '', media[i]);
          });
        }
        // 表情没法塞进文件/视频消息：附件先发，表情单独一条
        if (!allImages && stickerBlocks.length) {
          var rest = stickerMixBody(stickerBlocks);
          if (rest.blocks.length) sendMessage('mix', rest.body, rest.media);
        }
        // 桌面端发完继续留在输入框里，方便连着说话（移动端不弹键盘）
        if (window.innerWidth > 760) focusComposerEnd();
      }).catch(function (e) {
        toast(e.message || '上传失败', true);
      });
      return;
    }
  }

  /** 文字 + 表情合成一条消息的 body（按输入框里的先后顺序） */
  function stickerMixBody(blocks) {
    var list = [];
    var media = null;
    (blocks || []).forEach(function (b) {
      if (!b) return;
      if (b.t === 'sticker') {
        if (b.id) {
          if (!media) media = { id: b.id };
          list.push({ t: 'sticker', id: b.id });
        } else if (b.v) {
          list.push({ t: 'sticker', v: b.v });
        }
        return;
      }
      if (b.t !== 'text') return;
      var v = String(b.v || '').replace(/\s+$/, '');
      if (!v) return;
      var prev = list[list.length - 1];
      if (prev && prev.t === 'text') prev.v += '\n' + v;
      else list.push({ t: 'text', v: v });
    });
    return { blocks: list, body: JSON.stringify(list), media: media };
  }

  function clientMsgId() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) { /* 忽略 */ }
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }

  function sendMessage(kind, body, media, mediaList) {
    if (!S.activeId) return;
    var convId = S.activeId;
    var now = Math.floor(Date.now() / 1000);
    var tempId = 't' + Date.now() + Math.floor(Math.random() * 1000);
    var replyTo = S.replyTo ? S.replyTo.id : '';
    var album = (mediaList && mediaList.length > 1) ? mediaList.slice(0, 9) : null;
    setReply(null);

    var temp = {
      tempId: tempId,
      clientMsgId: clientMsgId(),
      id: '',
      conversationId: convId,
      senderId: S.me.id,
      kind: kind,
      body: body || '',
      media: media || null,
      mediaList: album,
      createdAt: now,
      seq: 0,
      reactions: [],
      replyTo: replyTo,
      failed: false,
      sender: { id: S.me.id, displayName: S.me.displayName, avatarHue: S.me.avatarHue, avatar: S.me.avatar || '' }
    };

    S.msgs.push(temp);
    appendMessageNode(temp);
    scrollBottom(true);
    postTempMessage(temp);
  }

  function postTempMessage(temp) {
    var convId = temp.conversationId;
    var tempId = temp.tempId;
    S.pending.push({ tempId: tempId, kind: temp.kind, body: temp.body || '', mediaId: temp.media ? temp.media.id : '' });

    var payload = {
      kind: temp.kind,
      body: temp.body || '',
      clientMsgId: temp.clientMsgId
    };
    if (temp.mediaList && temp.mediaList.length > 1) {
      payload.mediaIds = temp.mediaList.map(function (md) { return md.id; });
    } else if (temp.media) {
      payload.mediaId = temp.media.id;
    }
    if (temp.replyTo) payload.replyTo = temp.replyTo;

    api('/api/conversations/' + convId + '/messages', { method: 'POST', body: payload })
      .then(function (d) {
        var real = d.message;
        S.pending = S.pending.filter(function (p) { return p.tempId !== tempId; });
        if (S.activeId !== convId) {
          updateConvFromMessage(real);
          return;
        }
        if (S.msgIds[real.id]) dropTemp(tempId);
        else upgradeTemp(tempId, real);
        updateConvFromMessage(real);
        // 私聊发完消息后刷新火花（群聊会自动忽略）
        refreshSpark(convId, 600);
        renderReadState();
        scrollBottom(true);
        markRead(S.lastSeq);
        saveActiveCache();
      })
      .catch(function (e) {
        S.pending = S.pending.filter(function (p) { return p.tempId !== tempId; });
        if (S.activeId !== convId) {
          toast(e.message || '发送失败', true);
          return;
        }
        temp.failed = true;
        markTempFailed(temp);
        toast(e.message || '发送失败', true);
      });
  }

  function markTempFailed(temp) {
    var node = document.querySelector('[data-temp-id="' + temp.tempId + '"]');
    if (!node) return;
    node.className = node.className.replace(/\s*pending\b/g, '') + ' failed';
    var main = node.querySelector('.msg-main');
    if (!main || main.querySelector('.msg-retry')) return;
    var retry = ce('button', 'msg-retry', '发送失败，点击重发');
    retry.addEventListener('click', function () {
      if (S.uploading) return;
      retry.disabled = true;
      temp.failed = false;
      node.className = node.className.replace(/\s*failed\b/g, '');
      if (retry.parentNode) retry.parentNode.removeChild(retry);
      node.className += ' pending';
      postTempMessage(temp);
    });
    main.appendChild(retry);
  }


/* ===== 09-upload.js ===== */
  /* -------------------------------- 上传 ---------------------------------- */

  function attachmentKind(file) {
    var mime = String(file.type || '');
    if (mime.indexOf('image/') === 0) return 'image';
    if (mime.indexOf('video/') === 0) return 'video';
    if (mime.indexOf('audio/') === 0) return 'voice';
    return 'file';
  }

  function getImageMeta(file, cb) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var w = img.naturalWidth || 0;
      var h = img.naturalHeight || 0;
      URL.revokeObjectURL(url);
      cb(w, h);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      cb(0, 0);
    };
    img.src = url;
  }

  function getVideoMeta(file, cb) {
    var url = URL.createObjectURL(file);
    var video = document.createElement('video');
    var done = false;
    function finish(w, h) {
      if (done) return;
      done = true;
      URL.revokeObjectURL(url);
      cb(w || 0, h || 0);
    }
    video.preload = 'metadata';
    video.onloadedmetadata = function () { finish(video.videoWidth, video.videoHeight); };
    video.onerror = function () { finish(0, 0); };
    setTimeout(function () { finish(0, 0); }, 3000);
    video.src = url;
  }

  function compressImage(file, cb) {
    if (file.type === 'image/gif') {
      getImageMeta(file, function (w, h) { cb(file, w, h); });
      return;
    }
    getImageMeta(file, function (w, h) {
      if (!w || !h) { cb(file, 0, 0); return; }
      var max = 1600;
      var scale = Math.min(1, max / Math.max(w, h));
      var outW = Math.max(1, Math.round(w * scale));
      var outH = Math.max(1, Math.round(h * scale));
      if (file.size < 450 * 1024 && scale === 1) { cb(file, w, h); return; }
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, outW, outH);
        URL.revokeObjectURL(url);
        canvas.toBlob(function (blob) {
          if (!blob) { cb(file, w, h); return; }
          var name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
          cb(new File([blob], name, { type: 'image/jpeg' }), outW, outH);
        }, 'image/jpeg', 0.86);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        cb(file, w, h);
      };
      img.src = url;
    });
  }

  // 待发送附件是一个列表：粘贴/选择多张图片就是多个行内缩略图，不再互相替换。
  function findAttachment(id) {
    for (var i = 0; i < S.attach.length; i++) {
      if (S.attach[i].id === id) return S.attach[i];
    }
    return null;
  }

  function prepareAttachment(file) {
    if (!file || !S.activeId) return;
    if (file.size > 25 * 1024 * 1024) {
      toast('文件不能超过 25MB', true);
      return;
    }
    // 单张模式沿用旧交互：一次一张，预览显示在输入框上方
    var single = (S.imgMode || 'single') === 'single';
    if (single) clearAttachment();
    var item = {
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      file: file,
      kind: attachmentKind(file),
      width: 0,
      height: 0
    };
    S.attach.push(item);
    // 先出预览，压缩/取元信息在后台完成，用户不用等
    if (single) renderAttachStrip();
    else renderAttachChip(item);
    if (item.kind === 'image') {
      compressImage(file, function (ready, w, h) {
        if (findAttachment(item.id) !== item) return;
        item.file = ready;
        item.width = w || 0;
        item.height = h || 0;
        if (single) renderAttachStrip();
      });
    } else if (item.kind === 'video') {
      getVideoMeta(file, function (w, h) {
        if (findAttachment(item.id) !== item) return;
        item.width = w || 0;
        item.height = h || 0;
      });
    }
  }

  // 单张模式：输入框上方的附件预览条
  function renderAttachStrip() {
    var strip = $('#attachStrip');
    if (!strip) return;
    var item = S.attach[0];
    if (!item || (S.imgMode || 'single') !== 'single') {
      strip.hidden = true;
      return;
    }
    strip.hidden = false;
    var thumb = $('#attachThumb');
    clear(thumb);
    if (item.kind === 'image') {
      if (item.url) URL.revokeObjectURL(item.url);
      item.url = URL.createObjectURL(item.file);
      var img = ce('img');
      img.src = item.url;
      img.alt = '待发送图片';
      img.addEventListener('load', function () { resizeInput(); });
      thumb.appendChild(img);
    } else {
      thumb.appendChild(ce('div', 'attach-icon',
        item.kind === 'video' ? '▶' : (item.kind === 'voice' ? '♪' : '📄')));
    }
    $('#attachName').textContent = item.file.name || '附件';
    $('#attachSize').textContent = fmtSize(item.file.size) +
      (item.width ? ' · ' + item.width + '×' + item.height : '');
    var bar = $('#uploadBar');
    if (bar) bar.style.width = '0%';
    item.bar = bar;
    resizeInput();
  }

  // 单个附件以缩略图的形式停在输入框光标处（和 QQ 一样）
  function renderAttachChip(item) {
    var input = composerEl();
    if (!input) return;
    var file = item.file;
    var isImage = item.kind === 'image';
    var chip = ce('span', 'composer-media' + (isImage ? '' : ' composer-media-file'));
    chip.setAttribute('contenteditable', 'false');
    chip.setAttribute('data-attach', item.id);
    chip.title = (file.name || '附件') + ' · ' + fmtSize(file.size);
    if (isImage) {
      item.url = URL.createObjectURL(file);
      var img = ce('img');
      img.src = item.url;
      img.alt = '待发送图片';
      // 图片解码完成后才知道真实尺寸，这时重新量一次输入框高度，
      // 否则缩略图会撑出边框（高度看起来“不会变”）。
      img.addEventListener('load', function () { resizeInput(); });
      chip.appendChild(img);
    } else {
      chip.appendChild(ce('span', 'composer-media-icon',
        item.kind === 'video' ? '▶' : (item.kind === 'voice' ? '♪' : '📄')));
      chip.appendChild(ce('span', 'composer-media-name', file.name || '附件'));
    }
    var track = ce('span', 'composer-media-bar');
    item.bar = ce('i');
    track.appendChild(item.bar);
    chip.appendChild(track);
    var cancel = ce('button', 'composer-media-x', '×');
    cancel.type = 'button';
    cancel.title = '取消这张附件';
    cancel.setAttribute('aria-label', '取消这张附件');
    cancel.addEventListener('mousedown', function (e) { e.preventDefault(); });
    cancel.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      removeAttachment(item.id);
      composerChanged();
    });
    chip.appendChild(cancel);
    item.node = chip;
    insertNodeAtCaret(chip);
    resizeInput();
  }

  function detachChipNode(item) {
    if (item.url) {
      URL.revokeObjectURL(item.url);
      item.url = '';
    }
    if (item.node && item.node.parentNode) item.node.parentNode.removeChild(item.node);
    item.node = null;
  }

  function removeAttachment(id) {
    for (var i = 0; i < S.attach.length; i++) {
      if (S.attach[i].id !== id) continue;
      detachChipNode(S.attach[i]);
      S.attach.splice(i, 1);
      return;
    }
  }

  function clearAttachment() {
    S.attach.forEach(detachChipNode);
    S.attach = [];
    removeAttachChip();
    var strip = $('#attachStrip');
    if (strip) strip.hidden = true;
    var bar = $('#uploadBar');
    if (bar) bar.style.width = '0%';
  }

  // 切换「单张 / 多图 / 混合」发送方式
  function setImgMode(mode) {
    if (mode !== 'single' && mode !== 'grid' && mode !== 'mixed') return;
    if (S.imgMode === mode) return;
    // 单张模式只保留一张：切换过去时丢掉多出来的
    if (mode === 'single' && S.attach.length > 1) {
      while (S.attach.length > 1) {
        var extra = S.attach.pop();
        detachChipNode(extra);
      }
    }
    S.imgMode = mode;
    try { localStorage.setItem('murmur:imgmode', mode); } catch (e) { /* 忽略 */ }
    var fileInput = $('#imgInput');
    if (fileInput) fileInput.multiple = mode !== 'single';
    // 预览形式要跟着换：单张走上方预览条，其它走输入框行内缩略图
    var items = S.attach.slice();
    S.attach = [];
    removeAttachChip();
    items.forEach(function (item) {
      S.attach.push(item);
      if (mode === 'single') {
        if (item.node && item.node.parentNode) item.node.parentNode.removeChild(item.node);
        item.node = null;
      } else {
        if (item.node && item.node.parentNode) item.node.parentNode.removeChild(item.node);
        item.node = null;
        renderAttachChip(item);
      }
    });
    if (mode === 'single') renderAttachStrip();
    else {
      var strip = $('#attachStrip');
      if (strip) strip.hidden = true;
    }
    if (typeof updateImgModeLabel === 'function') updateImgModeLabel();
    resizeInput();
  }

  // 用户直接在输入框里删掉缩略图时，同步丢掉对应的待发送附件
  function syncAttachments() {
    if (!S.attach.length) return;
    var input = composerEl();
    var alive = [];
    S.attach.forEach(function (item) {
      // 单张模式走上方预览条，本来就没有行内节点
      if (!item.node) { alive.push(item); return; }
      if (input && input.contains(item.node)) {
        alive.push(item);
        return;
      }
      if (item.url) {
        URL.revokeObjectURL(item.url);
        item.url = '';
      }
    });
    if (alive.length !== S.attach.length) S.attach = alive;
  }

  function uploadOne(item, convId) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload?conv=' + encodeURIComponent(convId));
      xhr.withCredentials = true;
      xhr.setRequestHeader('x-mm-csrf', '1');
      xhr.upload.onprogress = function (e) {
        if (!e.lengthComputable || !item.bar) return;
        item.bar.style.width = Math.round((e.loaded / e.total) * 100) + '%';
      };
      xhr.onload = function () {
        var d = {};
        try { d = JSON.parse(xhr.responseText || '{}'); } catch (err) { /* 忽略 */ }
        if (xhr.status >= 200 && xhr.status < 300 && d.ok) {
          if (item.bar) item.bar.style.width = '100%';
          resolve(d.media);
        } else {
          reject(new Error(d.error || '上传失败'));
        }
      };
      xhr.onerror = function () { reject(new Error('网络异常，上传失败')); };
      var fd = new FormData();
      fd.append('file', item.file);
      fd.append('width', String(item.width || 0));
      fd.append('height', String(item.height || 0));
      xhr.send(fd);
    });
  }

  // 依次上传全部待发送附件，返回和 S.attach 同序的媒体列表
  function uploadPending() {
    if (!S.attach.length || !S.activeId) return Promise.reject(new Error('没有待发送附件'));
    var convId = S.activeId;
    var items = S.attach.slice();
    var media = [];
    S.uploading = true;
    var btn = $('#sendBtn');
    if (btn) btn.disabled = true;
    var chain = Promise.resolve();
    items.forEach(function (item) {
      chain = chain.then(function () {
        return uploadOne(item, convId);
      }).then(function (m) { media.push(m); });
    });
    return chain.then(function () {
      S.uploading = false;
      resizeInput();
      return { items: items, media: media };
    }, function (e) {
      S.uploading = false;
      resizeInput();
      throw e;
    });
  }

  /* --------------------------------- 语音 ---------------------------------- */
  // 点麦克风开始录音，输入框上方出现录音条：计时、波形、取消/发送。
  // 录完直接上传并发成一条语音消息，不再先塞进输入框等回车。

  var VOICE_MAX_SEC = 60;
  var voiceRecorder = null;
  var voiceChunks = [];
  var voiceTick = 0;
  var voiceStartedAt = 0;
  var voiceStream = null;
  var voiceCancelled = false;

  function voiceClock(sec) {
    var s = Math.max(0, Math.round(sec || 0));
    return Math.floor(s / 60) + ':' + pad2(s % 60);
  }

  function showRecordBar(on) {
    var bar = $('#recordBar');
    if (bar) bar.hidden = !on;
    var btn = $('#micBtn');
    if (btn) btn.classList.toggle('is-recording', !!on);
    var time = $('#recordTime');
    if (on && time) time.textContent = '0:00';
  }

  function stopVoiceTick() {
    if (voiceTick) clearInterval(voiceTick);
    voiceTick = 0;
  }

  function startVoiceTick() {
    stopVoiceTick();
    voiceStartedAt = Date.now();
    voiceTick = setInterval(function () {
      var sec = (Date.now() - voiceStartedAt) / 1000;
      var time = $('#recordTime');
      if (time) time.textContent = voiceClock(sec);
      if (sec >= VOICE_MAX_SEC) stopVoiceRecord(true);
    }, 200);
  }

  function stopVoiceRecord(send) {
    if (voiceRecorder && voiceRecorder.state === 'recording') {
      voiceCancelled = !send;
      voiceRecorder.stop();
    }
  }

  // 语音上传完直接作为一条消息发出去
  function sendVoiceBlob(blob, sec) {
    if (!S.activeId || !blob) return;
    var convId = S.activeId;
    var name = 'voice-' + Date.now() + '.webm';
    var file = new File([blob], name, { type: blob.type || 'audio/webm' });
    S.uploading = true;
    resizeInput();
    uploadOne({ file: file, width: 0, height: 0 }, convId).then(function (media) {
      S.uploading = false;
      resizeInput();
      if (S.activeId !== convId) { toast('已切换到其他会话，语音没有发送', true); return; }
      if (sec) media.seconds = sec;
      sendMessage('voice', '', media);
    }).catch(function (e) {
      S.uploading = false;
      resizeInput();
      toast(e.message || '语音发送失败', true);
    });
  }

  function toggleVoiceRecord() {
    if (voiceRecorder && voiceRecorder.state === 'recording') {
      stopVoiceRecord(true);
      return;
    }
    if (!S.activeId) { toast('先打开一个会话', true); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) {
      toast('当前浏览器不支持录音', true);
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      voiceChunks = [];
      voiceCancelled = false;
      voiceStream = stream;
      var recorder = new MediaRecorder(stream);
      voiceRecorder = recorder;
      recorder.ondataavailable = function (e) {
        if (e.data && e.data.size) voiceChunks.push(e.data);
      };
      recorder.onstop = function () {
        stopVoiceTick();
        if (voiceStream) voiceStream.getTracks().forEach(function (t) { t.stop(); });
        voiceStream = null;
        showRecordBar(false);
        var cancelled = voiceCancelled;
        voiceCancelled = false;
        voiceRecorder = null;
        var blob = new Blob(voiceChunks, { type: recorder.mimeType || 'audio/webm' });
        voiceChunks = [];
        var sec = Math.round((Date.now() - voiceStartedAt) / 1000);
        if (cancelled) return;
        if (blob.size < 800 || sec < 1) { toast('录音太短了', true); return; }
        sendVoiceBlob(blob, sec);
      };
      recorder.start();
      showRecordBar(true);
      startVoiceTick();
    }).catch(function () { toast('无法访问麦克风', true); });
  }

  function downloadMedia(id, name) {
    var a = document.createElement('a');
    a.href = '/api/media/' + id;
    a.setAttribute('download', name || 'file');
    a.setAttribute('rel', 'noopener');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }



  /* -------------------------------- 查看器 -------------------------------- */

  // 当前会话里的全部图片，按消息先后排列（查看器里左右翻的就是这个序列）
  function conversationImages() {
    var list = [];
    (S.msgs || []).forEach(function (m) {
      if (m.revokedAt) return;
      messageImageIds(m).forEach(function (id) {
        if (list.indexOf(id) < 0) list.push(id);
      });
    });
    return list;
  }

  function imageViewerList(ids) {
    return (ids || []).map(function (id) {
      return { src: '/api/media/' + id, kind: 'image' };
    });
  }

  // 打开会话里第几张图片：范围是整个会话，不只是当前这条消息
  function openConversationViewer(imageId) {
    var ids = conversationImages();
    var at = imageId ? ids.indexOf(imageId) : -1;
    if (at < 0) {
      ids = imageId ? [imageId] : [];
      at = 0;
    }
    openViewerList(imageViewerList(ids), at);
  }

  function openViewer(src, kind) {
    openViewerList([{ src: src, kind: kind || 'image' }], 0);
  }

  /* 多图查看器：左右翻页不循环，到头/到底给提示；支持键盘、滑动、缩放、旋转、下载 */
  function openViewerList(list, index) {
    var items = (list || []).filter(function (it) { return it && it.src; });
    if (!items.length) return;
    var at = Math.max(0, Math.min(items.length - 1, index || 0));
    var root = $('#viewerRoot');
    clear(root);
    var mask = ce('div', 'viewer');
    var kind = items[at].kind || 'image';

    function onKey(e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
      else if (e.key === 'Escape') { closeViewer(); }
      else if (e.key === '+' || e.key === '=') { zoomBy(1.18); }
      else if (e.key === '-') { zoomBy(0.85); }
    }
    function closeViewer() {
      document.removeEventListener('keydown', onKey);
      clear(root);
    }

    // 视频走完整播放器；语音还是单素材的音频条
    if (kind === 'video') {
      openVideoPlayer({ src: items[at].src, name: items[at].name || '视频' });
      return;
    }
    if (kind === 'voice') {
      var av = ce('audio', 'viewer-audio');
      av.controls = true;
      av.autoplay = true;
      av.src = items[at].src;
      mask.appendChild(av);
      var avClose = ce('button', 'viewer-btn viewer-close');
      avClose.title = '关闭';
      avClose.appendChild(icon('i-close'));
      avClose.addEventListener('click', closeViewer);
      mask.appendChild(avClose);
      mask.addEventListener('click', function (e) {
        if (e.target === mask) closeViewer();
      });
      document.addEventListener('keydown', onKey);
      root.appendChild(mask);
      return;
    }

    var stage = ce('div', 'viewer-stage');
    var media = ce('img', 'viewer-image');
    stage.appendChild(media);
    mask.appendChild(stage);

    var state = { scale: 1, rotate: 0, x: 0, y: 0 };
    function applyTransform() {
      media.style.transform = 'translate(' + state.x + 'px,' + state.y + 'px) rotate(' +
        state.rotate + 'deg) scale(' + state.scale + ')';
    }
    var zoomLabel = ce('span', 'viewer-zoom', '100%');
    function resetState() {
      state.scale = 1;
      state.rotate = 0;
      state.x = 0;
      state.y = 0;
      applyTransform();
      zoomLabel.textContent = '100%';
    }
    function zoomBy(factor) {
      state.scale = Math.max(0.25, Math.min(6, state.scale * factor));
      applyTransform();
      zoomLabel.textContent = Math.round(state.scale * 100) + '%';
    }
    function rotate(delta) {
      state.rotate += delta;
      applyTransform();
    }

    /* ---- 顶部：页码 + 关闭 ---- */
    var top = ce('div', 'viewer-top');
    var counter = null;
    if (items.length > 1) {
      counter = ce('div', 'viewer-count');
      top.appendChild(counter);
    }
    var close = ce('button', 'viewer-btn viewer-close');
    close.title = '关闭（Esc）';
    close.setAttribute('aria-label', '关闭');
    close.appendChild(icon('i-close'));
    close.addEventListener('click', closeViewer);
    top.appendChild(close);
    mask.appendChild(top);

    /* ---- 左右箭头：到头/到底变暗但仍可点，点了给提示 ---- */
    function arrowButton(dir) {
      var btn = ce('button', 'viewer-arrow viewer-' + dir);
      btn.setAttribute('aria-label', dir === 'prev' ? '上一张' : '下一张');
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', dir === 'prev' ? 'M15 5 8 12l7 7' : 'M9 5l7 7-7 7');
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', '2.2');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(path);
      btn.appendChild(svg);
      btn.addEventListener('click', function (e) { e.stopPropagation(); go(dir === 'prev' ? -1 : 1); });
      return btn;
    }
    var prev = null;
    var next = null;
    if (items.length > 1) {
      prev = arrowButton('prev');
      next = arrowButton('next');
      mask.appendChild(prev);
      mask.appendChild(next);
    }

    var hint = ce('div', 'viewer-hint');
    mask.appendChild(hint);
    var hintTimer = 0;
    function showHint(text) {
      hint.textContent = text;
      hint.classList.add('is-on');
      clearTimeout(hintTimer);
      hintTimer = setTimeout(function () { hint.classList.remove('is-on'); }, 1500);
    }
    function nudge(el) {
      if (!el) return;
      el.classList.remove('is-nudge');
      // 强制重排后再加类，动画才能重播
      void el.offsetWidth;
      el.classList.add('is-nudge');
    }

    /* ---- 底部工具条 ---- */
    var toolbar = ce('div', 'viewer-toolbar');
    function toolButton(iconId, title, fn) {
      var btn = ce('button', 'viewer-tool');
      btn.title = title;
      btn.setAttribute('aria-label', title);
      btn.appendChild(icon(iconId));
      btn.addEventListener('click', function (e) { e.stopPropagation(); fn(); });
      toolbar.appendChild(btn);
      return btn;
    }
    toolButton('i-zoom-out', '缩小（-）', function () { zoomBy(0.85); });
    toolbar.appendChild(zoomLabel);
    toolButton('i-zoom-in', '放大（+）', function () { zoomBy(1.18); });
    toolButton('i-rot-left', '向左旋转', function () { rotate(-90); });
    toolButton('i-rot-right', '向右旋转', function () { rotate(90); });
    // 点缩放数字可还原 1:1；这里换成下载（原来那枚按钮看着像全屏，容易误会）
    var dl = ce('button', 'viewer-tool viewer-download');
    dl.type = 'button';
    dl.title = '下载原图';
    dl.setAttribute('aria-label', '下载原图');
    dl.appendChild(icon('i-download'));
    dl.addEventListener('click', function (e) {
      e.stopPropagation();
      saveMediaAs(items[at].src, items[at].name || 'image');
    });
    toolbar.appendChild(dl);
    zoomLabel.addEventListener('click', resetState);
    mask.appendChild(toolbar);

    /* ---- 切换图片：预加载完成后再换，避免闪白 ---- */
    var token = 0;
    function show(index) {
      at = index;
      var my = ++token;
      media.classList.add('is-loading');
      var pre = new Image();
      var done = function () {
        if (my !== token) return;
        media.src = pre.src;
        media.classList.remove('is-loading');
        resetState();
      };
      pre.onload = done;
      pre.onerror = done;
      pre.src = items[at].src;
      renderNav();
    }
    function renderNav() {
      if (counter) counter.textContent = (at + 1) + ' / ' + items.length;
      if (prev) prev.classList.toggle('is-off', at <= 0);
      if (next) next.classList.toggle('is-off', at >= items.length - 1);
    }
    function go(delta) {
      if (items.length < 2) return;
      var target = at + delta;
      if (target < 0) {
        showHint('已经是第一张了');
        nudge(prev);
        return;
      }
      if (target >= items.length) {
        showHint('已经是最后一张了');
        nudge(next);
        return;
      }
      show(target);
    }
    document.addEventListener('keydown', onKey);

    /* ---- 滚轮缩放、拖动平移、双指捏合、单指左右滑动翻页、轻点关闭 ---- */
    stage.addEventListener('wheel', function (e) {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.12 : 0.89);
    }, { passive: false });

    var pointers = {};
    var dragStart = null;
    var pinchStart = null;
    var swipe = null;
    // 这次触摸里出现过双指（捏合）：抬手时不能当成「点击关闭 / 滑动翻页」。
    // 以前双指放大后松开，最后一根手指会被判成轻点，直接把看图器关掉。
    var pinched = false;
    function pointerList() { return Object.keys(pointers).map(function (k) { return pointers[k]; }); }
    stage.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      // 指针已经抬起（或来自合成事件）时这里会抛错，不能让手势逻辑中断
      try { stage.setPointerCapture && stage.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (pointerList().length === 1) {
        dragStart = { x: e.clientX - state.x, y: e.clientY - state.y };
        swipe = { x: e.clientX, y: e.clientY, moved: 0 };
        stage.classList.add('is-dragging');
      } else if (pointerList().length === 2) {
        var pts = pointerList();
        pinchStart = {
          dist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
          scale: state.scale
        };
        pinched = true;
        dragStart = null;
        swipe = null;
      }
    });
    stage.addEventListener('pointermove', function (e) {
      if (!pointers[e.pointerId]) return;
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var pts = pointerList();
      if (pts.length >= 2 && pinchStart) {
        var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        state.scale = Math.max(0.25, Math.min(6, pinchStart.scale * dist / pinchStart.dist));
        applyTransform();
        zoomLabel.textContent = Math.round(state.scale * 100) + '%';
        return;
      }
      if (swipe) {
        swipe.moved = Math.max(swipe.moved, Math.hypot(e.clientX - swipe.x, e.clientY - swipe.y));
      }
      if (dragStart) {
        state.x = e.clientX - dragStart.x;
        state.y = e.clientY - dragStart.y;
        applyTransform();
      }
    });
    function endPointer(e) {
      var hadPointer = !!pointers[e.pointerId];
      var dx = swipe ? e.clientX - swipe.x : 0;
      var dy = swipe ? e.clientY - swipe.y : 0;
      var moved = swipe ? swipe.moved : 0;
      delete pointers[e.pointerId];
      if (pointerList().length) {
        // 捏合过程中抬起一根手指：剩下的那根继续当拖动用，不要把状态清空
        if (hadPointer && pointerList().length === 1) {
          var rest = pointerList()[0];
          pinchStart = null;
          dragStart = { x: rest.x - state.x, y: rest.y - state.y };
          swipe = { x: rest.x, y: rest.y, moved: 999 };
        }
        return;
      }
      var wasPinch = pinched;
      dragStart = null;
      pinchStart = null;
      swipe = null;
      pinched = false;
      stage.classList.remove('is-dragging');
      if (!hadPointer || wasPinch) return;
      if (moved < 6) {
        closeViewer();
        return;
      }
      if (items.length > 1 && Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) && state.scale <= 1.15) {
        go(dx < 0 ? 1 : -1);
      }
    }
    stage.addEventListener('pointerup', endPointer);
    stage.addEventListener('pointercancel', function (e) {
      delete pointers[e.pointerId];
      if (!pointerList().length) {
        dragStart = null;
        pinchStart = null;
        swipe = null;
        pinched = false;
        stage.classList.remove('is-dragging');
      }
    });

    show(at);
    root.appendChild(mask);
  }

/* ===== 10-realtime.js ===== */
  /* ------------------------------- 实时通道 -------------------------------- */

  function connectWS(convId) {
    closeWS();
    if (!convId || !window.WebSocket) {
      S.wsOpen = false;
      return;
    }
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    var url = proto + '//' + location.host + '/api/ws?conv=' + encodeURIComponent(convId);
    var ws;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      S.wsOpen = false;
      return;
    }
    S.ws = ws;

    ws.onopen = function () {
      if (S.ws !== ws) return;
      S.wsOpen = true;
      S.wsFail = 0;
      clearInterval(S.hbTimer);
      S.hbTimer = setInterval(function () {
        if (ws.readyState === 1) {
          try { ws.send(JSON.stringify({ t: 'ping' })); } catch (e) { /* 忽略 */ }
        }
      }, 25000);
    };

    ws.onmessage = function (event) {
      if (S.ws !== ws) return;
      var data;
      try { data = JSON.parse(event.data); } catch (e) { return; }
      handleRealtime(data);
    };

    ws.onclose = function () {
      if (S.ws !== ws) return;
      S.wsOpen = false;
      clearInterval(S.hbTimer);
      S.ws = null;
      if (!S.activeId) return;
      S.wsFail++;
      var delay = Math.min(15000, 1000 * Math.pow(2, Math.min(4, S.wsFail)));
      clearTimeout(S.wsTimer);
      S.wsTimer = setTimeout(function () {
        if (S.activeId) connectWS(S.activeId);
      }, delay);
    };

    ws.onerror = function () {
      try { ws.close(); } catch (e) { /* 忽略 */ }
    };
  }

  function closeWS() {
    clearTimeout(S.wsTimer);
    clearInterval(S.hbTimer);
    if (S.ws) {
      var ws = S.ws;
      S.ws = null;
      S.wsOpen = false;
      try { ws.close(); } catch (e) { /* 忽略 */ }
    }
  }

  function stopRealtime() {
    closeWS();
    clearInterval(S.pollTimer);
    clearInterval(S.convTimer);
    clearInterval(S.friendTimer);
  }

  function handleRealtime(d) {
    if (!d || !d.t) return;
    if (d.t === 'msg') {
      if (S.hidden[d.m.id]) return;
      // 拍一拍是系统消息：即使不在当前会话，也要给被拍的人一个提示
      var pokeForMe = isPokeToMe(d.m);
      if (pokeForMe) handlePokeNotice(d.m);
      if (viewingConv(d.m.conversationId)) {
        receiveMessage(d.m);
      } else if (!pokeForMe) {
        // 拍我别再走普通新消息通知，避免同一次拍一拍卖弹两条
        notifyMessage(d.m);
      }
      updateConvFromMessage(d.m);
      if (d.m.kind !== 'system') {
        var sparkConv = findConv(d.m.conversationId);
        if (sparkConv && sparkConv.kind === 'dm') refreshSpark(d.m.conversationId, 900);
      }
    } else if (d.t === 'typing') {
      if (d.u === S.me.id) return;
      S.typing[d.u] = Date.now();
      renderHeader();
      setTimeout(function () {
        if (Date.now() - (S.typing[d.u] || 0) > 3800) renderHeader();
      }, 4000);
    } else if (d.t === 'read') {
      S.reads[d.u] = d.seq;
      renderReadState();
    } else if (d.t === 'presence') {
      // 会话级 presence 只能证明「在线」：下线交给好友轮询判断，
      // 否则用户只是关掉这个会话的 WS 就会被误判为离线。
      var was = S.friendPresence[d.u];
      if (d.on) S.friendPresence[d.u] = 1;
      else if (was === undefined) S.friendPresence[d.u] = 0;
      var friend = friendById(d.u);
      if (friend && d.on) friend.online = true;
      if (d.on && was === 0 && friend) notifyFriendOnline(friend);
      renderHeader();
      if (S.tab === 'contacts') renderContacts();
      if (S.tab === 'chats') renderConvs();
    } else if (d.t === 'revoke') {
      applyRevoke(d.id);
    } else if (d.t === 'edit') {
      applyEditMessage(d);
    } else if (d.t === 'react') {
      applyReaction(d);
    } else if (d.t === 'mark') {
      applyMark(d);
    } else if (d.t === 'members') {
      if (S.activeId) loadConversation(S.activeId);
    } else if (d.t === 'dissolved') {
      S.convs = S.convs.filter(function (c) { return c.id !== d.id; });
      if (S.activeId === d.id) {
        S.activeId = '';
        S.conv = null;
        S.detail = null;
        $('#chatHead').hidden = true;
        $('#msgScroll').hidden = true;
        $('#composer').hidden = true;
        $('#chatEmpty').hidden = false;
        document.body.classList.remove('chat-open');
      }
      renderConvs();
      renderRailDot();
      toast('群聊已被群主解散');
    }
  }

  function applyRevoke(id) {
    for (var i = 0; i < S.msgs.length; i++) {
      var m = S.msgs[i];
      if (m.id !== id) continue;
      // 撤回前把正文记下来，「重新编辑」能把内容放回输入框
      rememberRevokedBody(m.id, m.body);
      m.revokedAt = Math.floor(Date.now() / 1000);
      m.body = '';
      m.media = null;
      var node = document.querySelector('.msg[data-id="' + id + '"]');
      if (node && node.parentNode) {
        var replacement = msgNode(m);
        node.parentNode.replaceChild(replacement, node);
      }
      // 引用了这条消息的其他消息：引用里要变成「该消息已撤回」
      S.msgs.forEach(function (other) {
        if (!other || !other.id || other.replyTo !== id) return;
        if (other.revokedAt) return;
        var on = document.querySelector('.msg[data-id="' + other.id + '"]');
        if (on && on.parentNode) on.parentNode.replaceChild(msgNode(other), on);
      });
      var c = findConv(m.conversationId);
      if (c && c.lastSeq === m.seq) {
        c.lastPreview = '消息已撤回';
        c.lastKind = 'system';
        renderConvs();
      }
      break;
    }
    renderReadState();
  }

  function applyReaction(d) {
    for (var i = 0; i < S.msgs.length; i++) {
      var m = S.msgs[i];
      if (m.id !== d.id) continue;
      var list = m.reactions || [];
      if (d.add) {
        var exists = false;
        for (var j = 0; j < list.length; j++) {
          if (list[j].emoji === d.e && list[j].userId === d.u) exists = true;
        }
        if (!exists) list.push({ emoji: d.e, userId: d.u });
      } else {
        list = list.filter(function (r) { return !(r.emoji === d.e && r.userId === d.u); });
      }
      m.reactions = list;
      var node = document.querySelector('.msg[data-id="' + d.id + '"]');
      if (node) {
        var old = node.querySelector('.reactions');
        if (old) node.querySelector('.msg-main').replaceChild(reactionsEl(m), old);
      }
      break;
    }
  }

  /** 精华状态变更：本地立刻改标记并重绘那条消息 */
  function applyMark(d) {
    if (!d || !d.id || d.kind !== 'essence') return;
    for (var i = 0; i < S.msgs.length; i++) {
      var m = S.msgs[i];
      if (m.id !== d.id) continue;
      m.essence = !!d.on;
      m.essenceBy = d.on ? (d.by || '') : '';
      var node = document.querySelector('.msg[data-id="' + d.id + '"]');
      if (node && node.parentNode) node.parentNode.replaceChild(msgNode(m), node);
      renderReadState();
      break;
    }
  }

  function startLoops() {
    clearInterval(S.pollTimer);
    clearInterval(S.convTimer);
    clearInterval(S.clockTimer);
    clearInterval(S.friendTimer);

    S.pollTimer = setInterval(function () {
      if (!S.activeId || document.hidden || !viewingConv(S.activeId)) return;
      if (S.wsOpen) return;
      api('/api/conversations/' + S.activeId + '/messages?after=' + (S.lastSeq || 0))
        .then(function (d) {
          (d.messages || []).forEach(function (m) { receiveMessage(m); });
        })
        .catch(function () { /* 静默 */ });
    }, 4000);

    S.convTimer = setInterval(function () {
      if (document.hidden || !S.me) return;
      refreshConversations();
    }, 8000);

    S.clockTimer = setInterval(renderHeader, 30000);

    // 好友申请没有实时通道，轮询一下：新申请要弹通知 + 联系人红点
    S.friendTimer = setInterval(function () {
      if (document.hidden || !S.me) return;
      loadFriends();
    }, 30000);
  }

  function sendTyping() {
    if (!S.activeId) return;
    var now = Date.now();
    if (now - S.typingSentAt < 2600) return;
    S.typingSentAt = now;
    api('/api/conversations/' + S.activeId + '/typing', { method: 'POST' }).catch(function () { /* 静默 */ });
  }


/* ===== 11-message-menu.js ===== */
  /* ------------------------------- 消息菜单 -------------------------------- */

  function closeMenu() {
    var root = $('#menuRoot');
    clear(root);
    S.menu = null;
  }

  function openMenu(m, anchor, px, py) {
    closeMenu();
    var menu = ce('div', 'msg-menu');

    var reactionRow = ce('div', 'reaction-row');
    ['👍', '❤️', '😂', '😮', '😢', '🙏'].forEach(function (emoji) {
      var btn = ce('button', '', emoji);
      btn.addEventListener('click', function () {
        toggleReaction(m.id, emoji);
        closeMenu();
      });
      reactionRow.appendChild(btn);
    });
    var moreEmoji = ce('button', 'more-emoji', '＋');
    moreEmoji.title = '更多表情';
    moreEmoji.addEventListener('click', function () {
      closeMenu();
      openReactionPicker(m);
    });
    reactionRow.appendChild(moreEmoji);
    menu.appendChild(reactionRow);

    // 撤回放在最上面：手机上菜单可能很长，常用操作不该被挤到需要滚动才能点到
    if (canRevoke(m)) {
      menu.appendChild(menuButton('i-undo', '撤回消息', function () {
        closeMenu();
        uiConfirm({ message: '撤回后消息会从所有人的聊天里消失，确定吗？', okText: '撤回' })
          .then(function (ok) {
            if (ok) revokeMessage(m.id);
          });
      }));
      menu.appendChild(ce('div', 'menu-sep'));
    }

    // 文件和视频：菜单里也能直接打开预览
    if (!m.revokedAt && m.media && (m.kind === 'file' || m.kind === 'video')) {
      menu.appendChild(menuButton('i-file', m.kind === 'video' ? '播放视频' : '打开文件', function () {
        closeMenu();
        openFileViewer(m.media);
      }));
    }

    if (!m.revokedAt) {
      menu.appendChild(menuButton('i-copy', '复制', function () {
        closeMenu();
        copyMessage(m);
      }));
    }

    if (m.id && !m.revokedAt) {
      menu.appendChild(menuButton('i-forward', '转发', function () {
        closeMenu();
        openForwardPicker(m);
      }));
      menu.appendChild(menuButton('i-star', '收藏', function () {
        closeMenu();
        markMessage(m, 'fav');
      }));
    }

    if (m.id) {
      menu.appendChild(menuButton('i-check', '多选', function () {
        closeMenu();
        startMultiSelect(m);
      }));
    }

    menu.appendChild(menuButton('i-reply', '引用', function () {
      setReply(m);
      closeMenu();
    }));

    // 拍一拍：私聊拍对方；群聊拍这条消息的发送者（自己的消息不显示）
    if (!m.revokedAt && m.kind !== 'system') {
      var pokeTarget = null;
      if (S.conv && S.conv.kind === 'dm' && S.conv.peer) {
        pokeTarget = {
          id: S.conv.peer.id,
          name: S.conv.peer.displayName,
          label: '拍一拍 ' + (S.conv.peer.displayName || 'TA')
        };
      } else if (m.senderId && m.senderId !== S.me.id) {
        pokeTarget = {
          id: m.senderId,
          name: m.sender ? m.sender.displayName : '',
          label: '拍一拍 ' + ((m.sender && m.sender.displayName) || 'TA')
        };
      }
      if (pokeTarget) {
        menu.appendChild(menuButton('i-poke', pokeTarget.label, function () {
          closeMenu();
          pokeUser(pokeTarget.id, pokeTarget.name);
        }));
      }
    }

    // 只有图片消息才有「加为表情包」（表情本身就不用再加了）
    if (!m.revokedAt && m.id && m.kind !== 'sticker' && messageImageIds(m).length) {
      menu.appendChild(menuButton('i-emoji', '添加为表情包', function () {
        closeMenu();
        addStickerFromMessage(m);
      }));
    }

    // 精华是群聊功能：单聊里不出现
    if (!m.revokedAt && canEssence(m)) {
      menu.appendChild(menuButton('i-essence', m.essence ? '取消精华' : '设为精华', function () {
        closeMenu();
        markMessage(m, 'essence');
      }));
    }

    if (m.id) {
      menu.appendChild(ce('div', 'menu-sep'));
      menu.appendChild(menuButton('i-trash', '删除', function () {
        closeMenu();
        hideMessages([m.id]);
        toast('消息已成功删除');
      }));
    }

    var root = $('#menuRoot');
    root.appendChild(menu);
    S.menu = menu;

    var w = menu.offsetWidth || 160;
    var h = menu.offsetHeight || 180;
    var left;
    var top;
    if (typeof px === 'number' && typeof py === 'number') {
      // 长按弹出的位置稍微避开手指，避免松手时又被当成点到了菜单项
      left = px - 10;
      top = py + 14;
    } else {
      var rect = anchor.getBoundingClientRect();
      left = rect.left - w + 20;
      top = rect.bottom + 6;
      if (top + h > window.innerHeight - 8) top = rect.top - h - 6;
    }
    if (left < 8) left = 8;
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
    if (top < 8) top = 8;
    if (top + h > window.innerHeight - 8) top = window.innerHeight - h - 8;
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }

  function menuButton(iconId, label, onClick) {
    var btn = ce('button', '');
    btn.appendChild(icon(iconId));
    btn.appendChild(document.createTextNode(label));
    btn.addEventListener('click', onClick);
    return btn;
  }

  /* 收藏 / 精华 / 撤回 */
  // 精华是群聊功能：单聊没有这个概念；群聊里只有群主和管理员能改
  function canEssence(m) {
    if (!m.id || m.revokedAt || m.kind === 'system') return false;
    if (!S.conv || S.conv.kind !== 'group') return false;
    return S.conv.role === 'owner' || S.conv.role === 'admin';
  }

  // 撤回：自己的消息；群主/管理员还能撤别人的（不限时间）
  function canRevoke(m) {
    if (!m.id || m.revokedAt) return false;
    if (m.senderId === S.me.id) return true;
    if (!S.conv || S.conv.kind !== 'group') return false;
    return S.conv.role === 'owner' || S.conv.role === 'admin';
  }

  function localMessage(id) {
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].id === id) return S.msgs[i];
    }
    return null;
  }

  function markMessage(m, kind) {
    if (!m || !m.id) return;
    api('/api/messages/' + m.id + '/mark', { method: 'POST', body: { kind: kind } })
      .then(function (d) {
        if (kind === 'fav') {
          toast(d.on ? '已收藏，可在「记录 · 收藏」查看' : '已取消收藏');
          return;
        }
        var msg = localMessage(m.id);
        if (msg) {
          msg.essence = !!d.on;
          msg.essenceBy = d.on ? S.me.id : '';
          var node = document.querySelector('.msg[data-id="' + m.id + '"]');
          if (node && node.parentNode) node.parentNode.replaceChild(msgNode(msg), node);
          renderReadState();
        }
        toast(d.on ? '已设为精华' : '已取消精华');
      })
      .catch(function (e) { toast(e.message, true); });
  }

  function mediaAbsUrl(id) {
    return location.origin + '/api/media/' + id;
  }

  // 文字版内容：图片是地址、文件是下载链接，附带说明文字（剪贴板不支持图片时兜底）
  function copyPayload(m) {
    if (!m || m.revokedAt) return '';
    if (m.kind === 'mix') {
      var parts = [];
      mixBlocks(m).forEach(function (b) {
        if (!b) return;
        if (b.t === 'text' && b.v) parts.push(String(b.v));
        else if (b.t === 'img' && b.id) parts.push(mediaAbsUrl(b.id));
      });
      return parts.join('\n');
    }
    var caption = mediaCaption(m);
    if (m.kind === 'image' || m.kind === 'video' || m.kind === 'voice' || m.kind === 'file') {
      var ids = (m.mediaList && m.mediaList.length)
        ? m.mediaList.map(function (x) { return x.id; })
        : (m.media ? [m.media.id] : []);
      if (!ids.length) return caption;
      var urls = ids.map(mediaAbsUrl).join('\n');
      return caption ? caption + '\n' + urls : urls;
    }
    if (m.kind === 'contact') {
      try {
        var card = JSON.parse(m.body || '{}');
        var who = card.displayName || '';
        if (card.number) who += ' · ID ' + card.number;
        return who || m.body || '';
      } catch (e) {
        return m.body || '';
      }
    }
    return m.body || '';
  }

  // 把任意图片 blob 转成 PNG（系统剪贴板只稳定支持 PNG）
  function blobToPng(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || 1;
          canvas.height = img.naturalHeight || 1;
          canvas.getContext('2d').drawImage(img, 0, 0);
          canvas.toBlob(function (out) {
            URL.revokeObjectURL(url);
            if (out) resolve(out);
            else reject(new Error('转码失败'));
          }, 'image/png');
        } catch (e) {
          URL.revokeObjectURL(url);
          reject(e);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('图片解码失败'));
      };
      img.src = url;
    });
  }

  function loadImageEl(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('图片加载失败')); };
      img.src = url;
    });
  }

  function fetchPngBlob(mediaId) {
    return fetch('/api/media/' + mediaId, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('图片读取失败');
        return res.blob();
      })
      .then(function (blob) {
        if (!blob || !/^image\//.test(blob.type || '')) throw new Error('不是图片');
        return blob.type === 'image/png' ? blob : blobToPng(blob);
      });
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    var lines = [];
    String(text || '').split('\n').forEach(function (para) {
      if (!para) { lines.push(''); return; }
      var line = '';
      for (var i = 0; i < para.length; i++) {
        var next = line + para.charAt(i);
        if (ctx.measureText(next).width > maxWidth && line) {
          lines.push(line);
          line = para.charAt(i);
        } else {
          line = next;
        }
      }
      lines.push(line);
    });
    return lines;
  }

  // 一条消息（多图 / 图文混排）画成一张 PNG：文字和图片按发送顺序排好，
  // 这样复制出来的是完整内容，而不是只有第一张图。
  function composeMessageImage(m) {
    var WIDTH = 720;
    var PAD = 16;
    var GAP = 10;
    var LINE = 23;
    var FONT = '15px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    var contentW = WIDTH - PAD * 2;

    var blocks = [];
    if (m.kind === 'mix') {
      mixBlocks(m).forEach(function (b) {
        if (!b) return;
        if (b.t === 'text' && b.v) blocks.push({ t: 'text', v: String(b.v) });
        else if (b.t === 'img' && b.id) blocks.push({ t: 'img', id: b.id });
      });
    } else {
      messageImageIds(m).forEach(function (id) { blocks.push({ t: 'img', id: id }); });
      var caption = mediaCaption(m);
      if (caption) blocks.push({ t: 'text', v: caption });
    }
    if (!blocks.length) return Promise.reject(new Error('这条消息没有可复制的内容'));

    var loads = blocks.map(function (b) {
      if (b.t !== 'img') return Promise.resolve(null);
      return loadImageEl('/api/media/' + b.id).catch(function () { return null; });
    });

    return Promise.all(loads).then(function (imgs) {
      var canvas = document.createElement('canvas');
      var ctx = canvas.getContext('2d');
      ctx.font = FONT;
      var plan = [];
      var y = PAD;
      blocks.forEach(function (b, i) {
        if (b.t === 'img') {
          var img = imgs[i];
          if (!img || !img.naturalWidth) return;
          var scale = Math.min(1, contentW / img.naturalWidth);
          var w = Math.max(1, Math.round(img.naturalWidth * scale));
          var h = Math.max(1, Math.round(img.naturalHeight * scale));
          plan.push({ t: 'img', img: img, x: PAD + Math.round((contentW - w) / 2), y: y, w: w, h: h });
          y += h + GAP;
          return;
        }
        var lines = wrapCanvasText(ctx, b.v, contentW);
        plan.push({ t: 'text', lines: lines, x: PAD, y: y });
        y += lines.length * LINE + GAP;
      });
      var totalH = Math.max(1, y - GAP + PAD);
      canvas.width = WIDTH;
      canvas.height = totalH;
      var c = canvas.getContext('2d');
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, WIDTH, totalH);
      c.font = FONT;
      c.textBaseline = 'top';
      plan.forEach(function (p) {
        if (p.t === 'img') {
          c.drawImage(p.img, p.x, p.y, p.w, p.h);
          return;
        }
        c.fillStyle = '#16181b';
        p.lines.forEach(function (line, i) { c.fillText(line, p.x, p.y + i * LINE); });
      });
      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (blob) {
          if (blob) resolve(blob);
          else reject(new Error('生成图片失败'));
        }, 'image/png');
      });
    });
  }

  // 纯文字部分（不含图片地址），作为 text/plain 一起写进剪贴板
  function messageCopyText(m) {
    if (!m) return '';
    if (m.kind === 'mix') {
      var parts = [];
      mixBlocks(m).forEach(function (b) {
        if (b && b.t === 'text' && b.v) parts.push(String(b.v));
      });
      return parts.join('\n');
    }
    if (m.kind === 'sticker') return m.media ? '' : (m.body || '');
    if (m.kind === 'contact') {
      try {
        var card = JSON.parse(m.body || '{}');
        var who = card.displayName || '';
        if (card.number) who += ' · ID ' + card.number;
        return who || m.body || '';
      } catch (e) {
        return m.body || '';
      }
    }
    return mediaCaption(m) || (m.kind === 'text' ? String(m.body || '') : '');
  }

  function writeClipboard(pngPromise, text) {
    function write(data) {
      return navigator.clipboard.write([new window.ClipboardItem(data)]);
    }
    var withText = { 'image/png': pngPromise };
    if (text) withText['text/plain'] = new Blob([text], { type: 'text/plain' });
    // 有的浏览器不接受一个 item 里同时放图片和文字，退回只写图片
    return write(withText).catch(function () {
      return write({ 'image/png': pngPromise });
    });
  }

  // 复制：把整条消息复制成图片（多图/图文混排会合成一张），没有图片才复制文字
  function copyMessage(m) {
    if (!m || m.revokedAt) { toast('这条消息没有可复制的内容', true); return; }
    if (!navigator.clipboard || !window.ClipboardItem) {
      var plainOnly = copyPayload(m);
      if (!plainOnly) { toast('这个浏览器不支持复制图片', true); return; }
      copyText(plainOnly);
      toast('已复制');
      return;
    }

    var ids = messageImageIds(m);
    var text = messageCopyText(m);

    if (!ids.length) {
      var plain = copyPayload(m);
      if (!plain) { toast('这条消息没有可复制的内容', true); return; }
      copyText(plain);
      toast('已复制');
      return;
    }

    // 单图直接用原图（不重新编码），多图或图文混排合成一张
    var pngPromise = (ids.length > 1 || (m.kind === 'image' && text))
      ? composeMessageImage(m)
      : fetchPngBlob(ids[0]);

    writeClipboard(pngPromise, text).then(function () {
      if (ids.length > 1) toast('已复制 ' + ids.length + ' 张图片（合成一张）');
      else toast('已复制图片' + (text ? '和文字' : ''));
    }).catch(function (err) {
      var fallback = copyPayload(m);
      if (!fallback) { toast(err && err.message ? err.message : '复制失败', true); return; }
      copyText(fallback);
      toast('没能复制图片，已复制文字和图片地址', true);
    });
  }

  function openEditMessage(m) {
    var isMedia = m.kind === 'image' || m.kind === 'video' || m.kind === 'voice' || m.kind === 'file';
    var body = ce('div');
    var field = ce('label', 'field');
    field.appendChild(ce('span', '', isMedia ? '编辑说明文字' : '编辑消息'));
    var input = ce('textarea');
    input.value = m.body || '';
    input.maxLength = 4000;
    field.appendChild(input);
    body.appendChild(field);
    if (isMedia) {
      body.appendChild(ce('div', 'field-hint', '可以留空只保留附件；图片和文件本身不会被替换。'));
    }
    openModal({
      title: isMedia ? '编辑说明文字' : '编辑消息',
      body: body,
      actions: [{
        label: '保存',
        primary: true,
        onClick: function () {
          var text = input.value.trim();
          if (!text && !isMedia) { toast('消息不能为空', true); return; }
          api('/api/messages/' + m.id, { method: 'PATCH', body: { body: text } })
            .then(function (d) {
              closeModal();
              applyEditMessage({ id: m.id, body: text, editedAt: d.message ? d.message.editedAt : Math.floor(Date.now() / 1000) });
            }).catch(function (e) { toast(e.message, true); });
        }
      }]
    });
    input.focus();
  }

  function applyEditMessage(d) {
    var msg = null;
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].id === d.id) { msg = S.msgs[i]; break; }
    }
    if (!msg) return;
    msg.body = d.body;
    msg.editedAt = d.editedAt;
    var node = document.querySelector('.msg[data-id="' + d.id + '"]');
    if (node && node.parentNode) node.parentNode.replaceChild(msgNode(msg), node);
    renderReadState();
    var c = findConv(msg.conversationId);
    if (c && c.lastSeq === msg.seq) {
      // 媒体消息的摘要走 messagePreview，否则会显示成一段纯文字
      c.lastPreview = messagePreview(msg);
      renderConvs();
    }
  }

  function openForwardPicker(m) {
    var body = ce('div');
    var list = ce('div', 'result-list');
    var convs = S.convs.filter(function (c) { return c.id !== m.conversationId && !c.archived; });
    if (!convs.length) {
      body.appendChild(ce('div', 'field-hint', '还没有其他会话可以转发'));
    } else {
      convs.forEach(function (c) {
        var row = ce('button', 'result');
        row.appendChild(userAvatar(c.kind === 'group'
          ? { displayName: c.title, avatarHue: hueFor(c.id), avatar: '' }
          : (c.peer || { displayName: c.title, avatarHue: hueFor(c.id), avatar: '' }), 32));
        var main = ce('div', 'result-main');
        main.appendChild(ce('div', 'result-name', c.title || (c.peer ? c.peer.displayName : '会话')));
        main.appendChild(ce('div', 'result-sub', c.kind === 'group' ? '群聊' : '私聊'));
        row.appendChild(main);
        row.addEventListener('click', function () {
          api('/api/messages/' + m.id + '/forward', {
            method: 'POST',
            body: { conversationId: c.id }
          }).then(function () {
            closeModal();
            toast('已转发');
            refreshConversations();
          }).catch(function (e) { toast(e.message, true); });
        });
        list.appendChild(row);
      });
    }
    body.appendChild(list);
    openModal({ title: '转发到', body: body, wide: true });
  }

  function startMultiSelect(m) {
    S.selectMode = true;
    S.selected = {};
    if (m && m.id) S.selected[m.id] = m;
    document.body.classList.add('multi-select');
    renderMessages();
    renderMultiBar();
    scrollBottom(false);
  }

  function exitMultiSelect() {
    S.selectMode = false;
    S.selected = {};
    document.body.classList.remove('multi-select');
    $('#multiBar').hidden = true;
    renderMessages();
  }

  function toggleSelect(m) {
    if (!m || !m.id) return;
    if (S.selected[m.id]) delete S.selected[m.id];
    else S.selected[m.id] = m;
    renderMessages();
    renderMultiBar();
  }

  function renderMultiBar() {
    var bar = $('#multiBar');
    var count = Object.keys(S.selected).length;
    bar.hidden = !S.selectMode;
    $('#multiCount').textContent = '已选 ' + count + ' 条';
    $('#multiForward').disabled = count === 0;
    $('#multiDelete').disabled = count === 0;
    var revokable = Object.keys(S.selected).filter(function (id) {
      return S.selected[id].senderId === S.me.id && !S.selected[id].revokedAt;
    }).length;
    $('#multiRevoke').disabled = revokable === 0;
  }

  function openMultiForward() {
    var items = Object.keys(S.selected).map(function (id) { return S.selected[id]; });
    if (!items.length) return;
    var body = ce('div');
    var list = ce('div', 'result-list');
    S.convs.filter(function (c) { return c.id !== S.activeId && !c.archived; }).forEach(function (c) {
      var row = ce('button', 'result');
      row.appendChild(userAvatar(c.kind === 'group'
        ? { displayName: c.title, avatarHue: hueFor(c.id), avatar: '' }
        : (c.peer || { displayName: c.title, avatarHue: hueFor(c.id), avatar: '' }), 32));
      var main = ce('div', 'result-main');
      main.appendChild(ce('div', 'result-name', c.title || (c.peer ? c.peer.displayName : '会话')));
      main.appendChild(ce('div', 'result-sub', items.length + ' 条消息'));
      row.appendChild(main);
      row.addEventListener('click', function () {
        var tasks = items.map(function (m) {
          return api('/api/messages/' + m.id + '/forward', {
            method: 'POST',
            body: { conversationId: c.id }
          });
        });
        Promise.all(tasks).then(function () {
          closeModal();
          toast('已转发 ' + items.length + ' 条');
          exitMultiSelect();
          refreshConversations();
        }).catch(function (e) { toast(e.message, true); });
      });
      list.appendChild(row);
    });
    body.appendChild(list);
    openModal({ title: '批量转发', body: body, wide: true });
  }

  function multiDelete() {
    var ids = Object.keys(S.selected);
    if (!ids.length) return;
    var count = hideMessages(ids);
    exitMultiSelect();
    toast('已成功删除 ' + count + ' 条消息');
  }

  function multiRevoke() {
    var privileged = !!S.conv && S.conv.kind === 'group' &&
      (S.conv.role === 'owner' || S.conv.role === 'admin');
    var ids = Object.keys(S.selected).filter(function (id) {
      var m = S.selected[id];
      if (!m || m.revokedAt) return false;
      return m.senderId === S.me.id || privileged;
    });
    if (!ids.length) return;
    Promise.all(ids.map(function (id) {
      return api('/api/messages/' + id + '/revoke', { method: 'POST' }).catch(function () { return null; });
    })).then(function () {
      toast('已撤回 ' + ids.length + ' 条');
      exitMultiSelect();
      if (S.activeId) loadMessages(S.activeId);
    });
  }

  function openReactionPicker(m) {
    var body = ce('div', 'reaction-picker');
    EMOJI_LIST.forEach(function (emoji) {
      var btn = ce('button', '', emoji);
      btn.title = emoji;
      btn.addEventListener('click', function () {
        toggleReaction(m.id, emoji);
        closeModal();
      });
      body.appendChild(btn);
    });
    openModal({ title: '选择表情回应', body: body });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    var ta = ce('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* 忽略 */ }
    document.body.removeChild(ta);
  }

  function toggleReaction(id, emoji) {
    // 乐观更新：先在本地翻转，WS 回显到达时 applyReaction 是幂等的，不会重复。
    // 这样断线/高延迟时点表情也有即时反馈，失败再回滚。
    var msg = null;
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].id === id) { msg = S.msgs[i]; break; }
    }
    var had = false;
    if (msg) {
      var list = msg.reactions || [];
      for (var j = 0; j < list.length; j++) {
        if (list[j].emoji === emoji && list[j].userId === S.me.id) { had = true; break; }
      }
      applyReaction({ id: id, u: S.me.id, e: emoji, add: !had });
    }
    api('/api/messages/' + id + '/reactions', { method: 'POST', body: { emoji: emoji } })
      .catch(function (e) {
        if (msg) applyReaction({ id: id, u: S.me.id, e: emoji, add: had });
        toast(e.message, true);
      });
  }

  function revokeMessage(id) {
    api('/api/messages/' + id + '/revoke', { method: 'POST' })
      .then(function () {
        // 不依赖 WS 回显：断线 / 弱网时自己的界面也要立刻变成「已撤回」
        applyRevoke(id);
      })
      .catch(function (e) { toast(e.message, true); });
  }

  /* ------------------------------- 拍一拍 -------------------------------- */

  /**
   * 拍一拍：不依赖右键 / 长按菜单，头像双击、好友菜单、私聊资料卡都能直接触发。
   * convId 省略时拍当前打开的会话。
   */
  function pokeUser(userId, name, convId) {
    var target = convId || S.activeId;
    if (!target) return;
    var inPlace = S.activeId === target;
    api('/api/conversations/' + target + '/poke', {
      method: 'POST',
      body: { userId: userId || '' }
    }).then(function (d) {
      var msg = d.message;
      if (msg) {
        if (inPlace && !S.msgIds[msg.id]) receiveMessage(msg);
        updateConvFromMessage(msg);
      }
      toast('已拍了拍' + (name ? ' ' + name : ''));
    }).catch(function (e) { toast(e.message, true); });
  }

  /** 被拍时轻轻晃一下聊天区，给一个不打断输入的反馈 */
  function pokeShake() {
    var pane = $('#chatPane');
    if (!pane) return;
    pane.classList.remove('poke-shake');
    void pane.offsetWidth;
    pane.classList.add('poke-shake');
    setTimeout(function () { pane.classList.remove('poke-shake'); }, 720);
  }

  /** 这条系统消息是不是「拍我」：由服务端拼好的 A 拍了拍 B 文案判断 */
  function isPokeToMe(m) {
    if (!m || m.kind !== 'system' || !S.me) return false;
    if (m.senderId === S.me.id) return false;
    var name = String(S.me.displayName || '');
    if (!name) return false;
    // 服务端文案固定以目标昵称结尾；用结尾匹配避免 bob 误命中 bobby
    var tail = '拍了拍 ' + name;
    var body = String(m.body || '');
    return body.length >= tail.length && body.slice(body.length - tail.length) === tail;
  }

  /** 收到拍一拍：前台晃一下 + toast，后台用系统通知 */
  function handlePokeNotice(m) {
    if (!isPokeToMe(m)) return;
    var who = (m.sender && m.sender.displayName) || '有人';
    if (document.hidden) {
      if (notifyEnabled()) {
        showSystemNotification('拍一拍', {
          body: who + ' 拍了拍你',
          tag: 'mm-poke',
          data: { conv: m.conversationId, url: '/?conv=' + encodeURIComponent(m.conversationId) }
        });
      }
      return;
    }
    pokeShake();
    toast(who + ' 拍了拍你');
  }


/* ===== 11c-stickers.js ===== */
  /* ---------------------------- 表情 / 贴纸 / 表情包 ---------------------------- */
  // 一个面板、底栏三个 tab：
  //   表情   —— 插入小 emoji 到输入框
  //   贴纸   —— 大号 emoji，塞进输入框，随消息一起发
  //   表情包 —— 自己添加的图片表情（最长边 240px，小图不放大），也是塞进输入框
  // 图片本体存 R2（/api/upload?scope=sticker），索引在 stickers 表。

  var STICKER_MAX_PX = 240;
  var STICKER_FILE_MAX = 8 * 1024 * 1024;

  var STICKER_TABS = [
    { id: 'emoji', icon: 'i-smile', label: '表情' },
    { id: 'sticker', icon: 'i-emoji', label: '贴纸' },
    { id: 'kaomoji', icon: 'i-chat', label: '颜文字' },
    { id: 'mine', icon: 'i-heart', label: '表情包' }
  ];

  var KAOMOJI_LIST = [
    '(・ω・)', '(￣▽￣)', '(≧▽≦)', '(¬‿¬)', '(⊙_⊙)', '(°ロ°)',
    '(╯°□°）╯︵ ┻━┻', '┬─┬ ノ( ゜-゜ノ)', '(づ｡◕‿‿◕｡)づ', '(｡•́︿•̀｡)',
    '(๑•̀ㅂ•́)و✧', '(ง •̀_•́)ง', '( ͡° ͜ʖ ͡°)', '(´･ω･`)', '(｡･ω･｡)',
    '(๑>؂<๑)', '(⁄ ⁄•⁄ω⁄•⁄ ⁄)', '(＾▽＾)', '(；一_一)', '(¯﹃¯)',
    '( ఠ_ఠ )', '(☞ﾟヮﾟ)☞', '☜(ﾟヮﾟ☜)', '(ノಠ益ಠ)ノ', 'ಠ_ಠ',
    '(•‿•)', '(◕‿◕✿)', '(｡◕‿◕｡)', '(づ￣ ³￣)づ', '(っ˘ω˘ς)',
    '(=^･ω･^=)', '(๑•́ ₃ •̀๑)', '( ˘ ³˘)♥', 'ヾ(≧▽≦*)o', '(o´▽`o)',
    '(＾ω＾)', '(・∀・)', '(°∀°)', '(￣ω￣;)', '(；´д｀)ゞ',
    '༼ つ ◕_◕ ༽つ', '(☞ﾟ∀ﾟ)☞', '(╥﹏╥)', '(ಥ_ಥ)', '(๑•́ω•̀๑)',
    '(๑˃̵ᴗ˂̵)و', '(｡・ω・｡)ﾉ♡', '(๑•̀ㅁ•́๑)✧', '(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧'
  ];

  function stickerState() {
    if (!S.stickers) S.stickers = { loaded: false, loading: false, list: [], tab: 'mine' };
    return S.stickers;
  }

  function loadStickers(force) {
    var st = stickerState();
    if (st.loading || (st.loaded && !force)) return Promise.resolve(st.list);
    st.loading = true;
    return api('/api/stickers').then(function (d) {
      st.list = d.stickers || [];
      st.loaded = true;
      st.loading = false;
      return st.list;
    }).catch(function (e) {
      st.loading = false;
      toast(e.message, true);
      return st.list;
    });
  }

  function hideStickerPop() {
    var pop = $('#stickerPop');
    if (pop) pop.hidden = true;
  }

  /* ------------------------- 输入框里的待发表情 ------------------------- */

  function stickerPending() {
    if (!S.stickerPending) S.stickerPending = [];
    return S.stickerPending;
  }

  function removePendingSticker(item) {
    var list = stickerPending();
    var at = list.indexOf(item);
    if (at >= 0) list.splice(at, 1);
    if (item && item.node && item.node.parentNode) item.node.parentNode.removeChild(item.node);
  }

  function clearStickerPending() {
    stickerPending().forEach(function (it) {
      if (it && it.node && it.node.parentNode) it.node.parentNode.removeChild(it.node);
    });
    S.stickerPending = [];
  }

  // 用户直接在输入框里删掉表情时，同步丢掉待发列表
  function syncPendingStickers() {
    var list = stickerPending();
    if (!list.length) return;
    var input = composerEl();
    S.stickerPending = list.filter(function (it) {
      return !!(it && it.node && input && input.contains(it.node));
    });
  }

  function addPendingSticker(item) {
    if (!S.activeId) { toast('先打开一个会话', true); return; }
    var list = stickerPending();
    if (list.length >= 20) { toast('一次最多放 20 个表情', true); return; }
    var chip = ce('span', 'composer-media composer-sticker');
    chip.setAttribute('contenteditable', 'false');
    if (item.media) {
      chip.setAttribute('data-sticker', item.media.id);
      var img = ce('img');
      img.src = '/api/media/' + item.media.id;
      img.alt = '表情';
      chip.appendChild(img);
    } else {
      chip.setAttribute('data-sticker-emoji', item.emoji || '');
      chip.appendChild(ce('span', 'composer-sticker-emoji', item.emoji || '🙂'));
    }
    var pending = { media: item.media || null, emoji: item.emoji || '', node: chip };
    var cancel = ce('button', 'composer-media-x', '×');
    cancel.type = 'button';
    cancel.title = '取消这个表情';
    cancel.setAttribute('aria-label', '取消这个表情');
    cancel.addEventListener('mousedown', function (e) { e.preventDefault(); });
    cancel.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      removePendingSticker(pending);
      composerChanged();
    });
    chip.appendChild(cancel);
    list.push(pending);
    insertNodeAtCaret(chip);
    resizeInput();
    composerChanged();
  }

  // 点表情 / 贴纸：面板立刻收起；输入框里已经有内容时插到光标处跟着一起发，
  // 否则直接发出去（点一下即发，不用再按发送）
  function stickerClicked(item) {
    hideStickerPop();
    var busy = composerHasText() || S.attach.length > 0 || stickerPending().length > 0;
    if (busy) {
      addPendingSticker(item);
      return;
    }
    if (!S.activeId) { toast('先打开一个会话', true); return; }
    if (item.media) sendMessage('sticker', '', item.media);
    else sendMessage('sticker', item.emoji || '', null);
    if (window.innerWidth > 760) focusComposerEnd();
  }

  /* ------------------------------ 表情包管理 ------------------------------ */

  // 表情包尺寸：最长边不超过 240px，原图更小就保持原样
  function resizeStickerBlob(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth || 0;
        var h = img.naturalHeight || 0;
        if (!w || !h) {
          URL.revokeObjectURL(url);
          reject(new Error('图片无法识别'));
          return;
        }
        var scale = Math.min(1, STICKER_MAX_PX / Math.max(w, h));
        var outW = Math.max(1, Math.round(w * scale));
        var outH = Math.max(1, Math.round(h * scale));
        // 动图必须原样上传：canvas 重绘会把多帧压成一张静态图
        if (blob.type === 'image/gif') {
          URL.revokeObjectURL(url);
          if (blob.size > STICKER_FILE_MAX) {
            reject(new Error('动图太大了（上限 8MB）'));
            return;
          }
          resolve({ blob: blob, width: w, height: h, name: 'sticker.gif' });
          return;
        }
        try {
          var canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          canvas.getContext('2d').drawImage(img, 0, 0, outW, outH);
          URL.revokeObjectURL(url);
          canvas.toBlob(function (out) {
            if (!out) { reject(new Error('处理图片失败')); return; }
            resolve({ blob: out, width: outW, height: outH, name: 'sticker.png' });
          }, 'image/png');
        } catch (e) {
          URL.revokeObjectURL(url);
          reject(e);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('图片无法识别'));
      };
      img.src = url;
    });
  }

  function uploadStickerData(blob, name, width, height) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload?scope=sticker');
      xhr.withCredentials = true;
      xhr.setRequestHeader('x-mm-csrf', '1');
      xhr.onload = function () {
        var d = {};
        try { d = JSON.parse(xhr.responseText || '{}'); } catch (e) { d = {}; }
        if (xhr.status >= 200 && xhr.status < 300 && d.ok) resolve(d.media);
        else reject(new Error(d.error || '上传失败'));
      };
      xhr.onerror = function () { reject(new Error('网络异常，上传失败')); };
      var fd = new FormData();
      fd.append('file', blob, name || ('sticker-' + Date.now() + '.png'));
      fd.append('width', String(width || 0));
      fd.append('height', String(height || 0));
      xhr.send(fd);
    });
  }

  // 图片 → 表情包：先缩到表情尺寸再上传，最后登记到 stickers
  function saveStickerFromBlob(blob) {
    if (!blob) return Promise.reject(new Error('没有图片'));
    if (blob.size > STICKER_FILE_MAX) return Promise.reject(new Error('图片太大了（上限 8MB）'));
    return resizeStickerBlob(blob)
      .then(function (out) { return uploadStickerData(out.blob, out.name, out.width, out.height); })
      .then(function (media) {
        return api('/api/stickers', { method: 'POST', body: { mediaId: media.id } });
      })
      .then(function (d) {
        var st = stickerState();
        if (d && d.sticker) st.list.unshift(d.sticker);
        st.loaded = true;
        st.loading = false;
        renderStickerPanel($('#stickerPop'));
        return d;
      });
  }

  function addStickerFromMessage(m) {
    var ids = messageImageIds(m);
    if (!ids.length) { toast('这条消息里没有图片', true); return; }
    toast('正在添加为表情包…');
    fetch('/api/media/' + ids[0], { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('图片读取失败');
        return res.blob();
      })
      .then(saveStickerFromBlob)
      .then(function (d) {
        toast(d && d.duplicate ? '这个表情已经有了' : '已添加为表情包');
      })
      .catch(function (e) { toast(e.message, true); });
  }

  function stickerFileInput() {
    var input = $('#stickerInput');
    if (input) return input;
    input = document.createElement('input');
    input.type = 'file';
    input.id = 'stickerInput';
    input.accept = 'image/jpeg,image/png,image/gif,image/webp';
    input.multiple = true;
    input.hidden = true;
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.value = '';
      files.slice(0, 9).forEach(function (file) {
        saveStickerFromBlob(file).then(function (d) {
          toast(d && d.duplicate ? '这个表情已经有了' : '已添加表情包');
        }).catch(function (e) { toast(e.message, true); });
      });
    });
    document.body.appendChild(input);
    return input;
  }

  /* -------------------------------- 面板渲染 -------------------------------- */

  function stickerTile(sticker) {
    var tile = ce('button', 'sticker-tile');
    tile.type = 'button';
    tile.title = (sticker.name || '表情') + '（右键删除）';
    var img = ce('img');
    img.src = '/api/media/' + sticker.media.id;
    img.alt = sticker.name || '表情';
    img.loading = 'lazy';
    tile.appendChild(img);
    tile.addEventListener('click', function (e) {
      e.stopPropagation();
      stickerClicked({ media: sticker.media });
    });
    tile.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      e.stopPropagation();
      uiConfirm({ message: '删除这个表情包？', okText: '删除' }).then(function (ok) {
        if (!ok) return;
        api('/api/stickers/' + sticker.id, { method: 'DELETE' }).then(function () {
          var st = stickerState();
          st.list = st.list.filter(function (x) { return x.id !== sticker.id; });
          renderStickerPanel($('#stickerPop'));
          toast('已删除表情');
        }).catch(function (err) { toast(err.message, true); });
      });
    });
    return tile;
  }

  function renderStickerPanel(panel) {
    if (!panel) return;
    var st = stickerState();
    clear(panel);

    var grid = ce('div', 'sticker-grid');
    if (st.tab === 'emoji') {
      EMOJI_LIST.forEach(function (emoji) {
        var btn = ce('button', 'sticker-emoji', emoji);
        btn.type = 'button';
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          hideStickerPop();
          insertEmojiAtCursor(emoji);
        });
        grid.appendChild(btn);
      });
    } else if (st.tab === 'sticker') {
      STICKER_LIST.forEach(function (emoji) {
        var btn = ce('button', 'sticker-emoji is-big', emoji);
        btn.type = 'button';
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          stickerClicked({ emoji: emoji });
        });
        grid.appendChild(btn);
      });
    } else if (st.tab === 'kaomoji') {
      grid.className = 'sticker-grid is-kao';
      KAOMOJI_LIST.forEach(function (kao) {
        var btn = ce('button', 'sticker-kao', kao);
        btn.type = 'button';
        btn.title = '插入颜文字';
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          hideStickerPop();
          insertEmojiAtCursor(kao);
        });
        grid.appendChild(btn);
      });
    } else {
      var add = ce('button', 'sticker-tile is-add');
      add.type = 'button';
      add.title = '添加表情包图片';
      add.appendChild(icon('i-plus'));
      add.addEventListener('click', function (e) {
        e.stopPropagation();
        stickerFileInput().click();
      });
      grid.appendChild(add);
      st.list.forEach(function (s) { grid.appendChild(stickerTile(s)); });
      if (!st.loaded) grid.appendChild(ce('div', 'sticker-hint', '加载中…'));
      else if (!st.list.length) {
        grid.appendChild(ce('div', 'sticker-hint', '右键图片消息「添加为表情包」，或点 ＋ 上传'));
      }
    }
    panel.appendChild(grid);

    var bar = ce('div', 'sticker-bar');
    STICKER_TABS.forEach(function (t) {
      var btn = ce('button', 'sticker-tab' + (st.tab === t.id ? ' is-on' : ''));
      btn.type = 'button';
      btn.title = t.label;
      btn.appendChild(icon(t.icon));
      btn.appendChild(ce('span', '', t.label));
      // 切 tab 会重绘面板：必须阻止冒泡，否则 document 的「点外部关闭」会把卡片关掉
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (st.tab === t.id) return;
        st.tab = t.id;
        renderStickerPanel(panel);
        if (t.id === 'mine' && !st.loaded) {
          loadStickers().then(function () { renderStickerPanel(panel); });
        }
      });
      bar.appendChild(btn);
    });
    panel.appendChild(bar);
  }

  function openStickerPicker() {
    var pop = $('#stickerPop');
    if (!pop) return;
    if (!pop.hidden) { pop.hidden = true; return; }
    var mention = $('#mentionPop');
    if (mention) mention.hidden = true;
    var modePop = $('#imgModePop');
    if (modePop) modePop.hidden = true;
    pop.hidden = false;
    var st = stickerState();
    renderStickerPanel(pop);
    if (!st.loaded) loadStickers().then(function () { renderStickerPanel(pop); });
  }

/* ===== 12-overlays.js ===== */
  /* -------------------------------- 弹层 ---------------------------------- */

  function closeModal() {
    if (!S.modal) return;
    var modal = S.modal;
    S.modal = null;
    if (modal.mask && modal.mask.parentNode) modal.mask.parentNode.removeChild(modal.mask);
    if (modal.onClose) modal.onClose();
  }

  function openModal(opts) {
    closeModal();
    var mask = ce('div', 'mask');
    var modal = ce('div', 'modal' + (opts.wide ? ' wide' : '') + (opts.narrow ? ' narrow' : ''));

    var head = ce('div', 'modal-head');
    head.appendChild(ce('h3', '', opts.title || ''));
    var close = ce('button', 'icon-btn');
    close.appendChild(icon('i-close'));
    close.addEventListener('click', closeModal);
    head.appendChild(close);
    modal.appendChild(head);

    var body = ce('div', 'modal-body');
    if (opts.body) body.appendChild(opts.body);
    modal.appendChild(body);

    if (opts.actions && opts.actions.length) {
      var foot = ce('div', 'modal-foot');
      foot.appendChild(ce('div', 'grow'));
      opts.actions.forEach(function (a) {
        var btn = ce('button', 'btn' + (a.primary ? ' btn-primary' : '') + (a.danger ? ' btn-danger' : ''), a.label);
        if (a.disabled) btn.disabled = true;
        btn.addEventListener('click', function () { a.onClick(btn); });
        foot.appendChild(btn);
      });
      modal.appendChild(foot);
    }

    mask.appendChild(modal);
    $('#modalRoot').appendChild(mask);
    mask.addEventListener('click', function (e) {
      if (e.target === mask) closeModal();
    });
    S.modal = { mask: mask, onClose: opts.onClose };
    if (opts.onOpen) opts.onOpen(modal);
    return modal;
  }

  /**
   * 自研确认框：替代 window.confirm，样式跟应用一致。
   * uiConfirm({ message, title, okText, cancelText }) -> Promise<boolean>
   */
  function uiConfirm(opts) {
    var options = opts || {};
    return new Promise(function (resolve) {
      var settled = false;
      function done(ok) {
        if (settled) return;
        settled = true;
        resolve(!!ok);
      }
      var body = ce('div', 'confirm-body');
      body.appendChild(ce('div', 'confirm-text', options.message || '确定要继续吗？'));
      var modal = openModal({
        title: options.title || '提示',
        body: body,
        narrow: true,
        onClose: function () { done(false); },
        actions: [
          {
            label: options.cancelText || '取消',
            onClick: function () { done(false); closeModal(); }
          },
          {
            label: options.okText || '确定',
            primary: !options.danger,
            danger: !!options.danger,
            onClick: function () { done(true); closeModal(); }
          }
        ]
      });
      modal.className = 'modal confirm-modal';
      // 回车 = 确定，Esc = 取消（openModal 的关闭按钮也走 onClose）
      modal.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        done(true);
        closeModal();
      });
      var okBtn = modal.querySelector('.modal-foot .btn-primary, .modal-foot .btn-danger');
      if (okBtn) {
        setTimeout(function () {
          try { okBtn.focus(); } catch (e) { /* 忽略 */ }
        }, 30);
      }
    });
  }

  function birthdayLabel(birthday) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthday || ''));
    if (!m) return '';
    var age = discoverAge(birthday);
    return Number(m[2]) + '月' + Number(m[3]) + '日' + (age ? ' · ' + age : '');
  }

  function openUserProfile(uid) {
    if (!uid) return;
    if (uid === S.me.id) {
      openSettings('profile');
      return;
    }
    api('/api/users/' + uid).then(function (d) {
      var u = d.user;
      var online = u.online === true || S.friendPresence[u.id] === 1 ||
        Math.floor(Date.now() / 1000) - (u.lastSeenAt || 0) < 120;
      var body = ce('div', 'user-card');
      var head = ce('div', 'user-card-head');
      head.appendChild(presenceAvatar({
        displayName: u.displayName,
        avatarHue: u.avatarHue,
        avatar: u.avatar || '',
        online: online
      }, 72, 'lg'));
      var info = ce('div', 'user-card-info');
      info.appendChild(ce('div', 'user-card-name', u.displayName));
      info.appendChild(ce('div', 'user-card-id', 'ID ' + (u.number || '—') + ' · @' + u.username));
      info.appendChild(ce('div', 'user-card-status' + (online ? ' is-online' : ''),
        online ? '在线' : fmtLastSeen(u.lastSeenAt)));
      var userStatus = statusLabel(u);
      if (userStatus) info.appendChild(ce('div', 'user-card-statusline', userStatus));
      head.appendChild(info);
      body.appendChild(head);

      if (u.bio) body.appendChild(ce('div', 'user-card-bio', u.bio));
      var meta = ce('div', 'user-card-meta');
      if (u.gender) {
        meta.appendChild(ce('span', '', u.gender === 'male' ? '男' : (u.gender === 'female' ? '女' : u.gender)));
      }
      if (u.location) meta.appendChild(ce('span', '', u.location));
      if (u.birthday) {
        var bLabel = birthdayLabel(u.birthday);
        if (bLabel) meta.appendChild(ce('span', '', '生日 ' + bLabel));
      }
      if (meta.children.length) body.appendChild(meta);

      var actions = ce('div', 'user-card-actions');
      var rel = u.relation || 'none';

      function actBtn(label, primary, fn, danger) {
        var btn = ce('button', 'btn' + (primary ? ' btn-primary' : '') + (danger ? ' btn-danger' : ''), label);
        btn.addEventListener('click', fn);
        actions.appendChild(btn);
        return btn;
      }

      if (rel === 'friend') {
        actBtn('发消息', true, function () { closeModal(); startDM(u.id); });
        actBtn('删除好友', false, function () {
          closeModal();
          friendAction(u.id, 'delete');
        });
      } else if (rel === 'outgoing') {
        var pendingBtn = actBtn('好友申请已发送', false, function () {});
        pendingBtn.disabled = true;
      } else if (rel === 'incoming') {
        actBtn('同意好友申请', true, function () {
          closeModal();
          friendAction(u.id, 'accept');
        });
        actBtn('拒绝', false, function () {
          closeModal();
          friendAction(u.id, 'reject');
        });
      } else if (rel === 'blocked') {
        actBtn('解除拉黑', false, function () {
          api('/api/blocks/' + encodeURIComponent(u.id), { method: 'DELETE' })
            .then(function () { closeModal(); toast('已解除拉黑'); })
            .catch(function (e) { toast(e.message, true); });
        });
      } else {
        actBtn('加好友', true, function () { closeModal(); addFriend(u); });
      }

      if (rel !== 'blocked') {
        actBtn('分享名片', false, function () {
          closeModal();
          openCardSharePicker(u);
        });
        actBtn('拉黑', false, function () {
          uiConfirm({ message: '拉黑后你们将无法互相发送私聊消息，确定吗？', okText: '拉黑' })
            .then(function (ok) {
              if (!ok) return;
              api('/api/blocks/' + encodeURIComponent(u.id), { method: 'POST' })
                .then(function () { closeModal(); toast('已拉黑'); loadFriends(); })
                .catch(function (e) { toast(e.message, true); });
            });
        });
      }
      body.appendChild(actions);

      openModal({ title: '', body: body, narrow: true });
    }).catch(function (e) { toast(e.message, true); });
  }

  function openSettings(tab) {
    var wrap = ce('div', 'settings-wrap');
    var nav = ce('div', 'settings-nav');
    var pane = ce('div', 'settings-pane');
    wrap.appendChild(nav);
    wrap.appendChild(pane);

    var tabs = [];
    function addTab(key, label, build) {
      var btn = ce('button', '', label);
      btn.addEventListener('click', function () { selectTab(key); });
      nav.appendChild(btn);
      tabs.push({ key: key, btn: btn, build: build, node: null });
    }
    function selectTab(key) {
      tabs.forEach(function (t) {
        t.btn.className = t.key === key ? 'is-on' : '';
        if (t.key !== key) return;
        if (!t.node) t.node = t.build();
        clear(pane);
        pane.appendChild(t.node);
      });
    }

    // 设置页统一的分区卡片：标题 + 说明 + 内容
    function section(title, iconId, desc) {
      var sec = ce('div', 'settings-sec');
      var head = ce('div', 'settings-sec-head');
      if (iconId) head.appendChild(icon(iconId));
      head.appendChild(ce('div', 'settings-sec-title', title));
      sec.appendChild(head);
      if (desc) sec.appendChild(ce('div', 'settings-sec-desc', desc));
      return sec;
    }

    addTab('general', '通用设置', function () {
      var box = ce('div');
      var lookSec = section('外观', 'i-sun', '主题只保存在当前浏览器，换设备需要重新选择。');
      box.appendChild(lookSec);
      var radioRow = ce('div', 'radio-row');
      [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']].forEach(function (pair) {
        var btn = ce('button', 'radio-opt' + (themeMode() === pair[0] ? ' is-on' : ''), pair[1]);
        btn.addEventListener('click', function () {
          try { localStorage.setItem('mm-theme', pair[0]); } catch (e) { /* 忽略 */ }
          applyTheme();
          $$('.radio-opt', radioRow).forEach(function (n) { n.className = 'radio-opt'; });
          btn.className = 'radio-opt is-on';
        });
        radioRow.appendChild(btn);
      });
      lookSec.appendChild(radioRow);

      if (notifySupported()) {
        var prefs = notifyPrefs();
        var permState = notifyPermissionState();
        var notifySec = section('通知', 'i-bell-off', '页面在后台时用系统通知提醒你，设置只保存在当前浏览器。');
        box.appendChild(notifySec);
        var notifyRow = switchRow('桌面通知', prefs.on && permState === 'ok', function (on) {
          if (!on) {
            saveNotifyPrefs({ on: false });
            return;
          }
          requestNotifyPermission().then(function (state) {
            if (state === 'ok') {
              saveNotifyPrefs({ on: true });
              registerServiceWorker();
              toast('已开启系统通知');
              return;
            }
            saveNotifyPrefs({ on: false });
            var sw = notifyRow.querySelector('.switch input');
            if (sw) sw.checked = false;
            toast(notifyPermissionHint(state) || '没有拿到通知权限', true);
          });
        });
        notifySec.appendChild(notifyRow);
        var hintText = notifyPermissionHint(permState);
        if (hintText) notifySec.appendChild(ce('div', 'field-hint', hintText));
        notifySec.appendChild(switchRow('新消息', prefs.messages, function (on) {
          saveNotifyPrefs({ messages: on });
        }));
        notifySec.appendChild(switchRow('群消息', prefs.groups, function (on) {
          saveNotifyPrefs({ groups: on });
        }));
        notifySec.appendChild(switchRow('好友申请', prefs.requests, function (on) {
          saveNotifyPrefs({ requests: on });
        }));
        notifySec.appendChild(switchRow('显示消息内容', prefs.preview, function (on) {
          saveNotifyPrefs({ preview: on });
        }));
        notifySec.appendChild(ce('div', 'field-hint',
          '关掉「显示消息内容」后，通知里只写「你收到一条新消息」，适合在公共场合使用。'));
      }
      return box;
    });

    addTab('profile', '个人资料', function () {
      var wrap = ce('div');
      var box = section('基本资料', 'i-user-plus', '头像、昵称和签名会展示给好友。');
      wrap.appendChild(box);
      var preview = ce('div', 'settings-row');
      var fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/jpeg,image/png,image/webp';
      fileInput.hidden = true;

      // 头像本身就是按钮：点一下换头像，悬停显示相机遮罩
      var avatarBtn = ce('button', 'avatar-edit');
      avatarBtn.type = 'button';
      avatarBtn.title = '点击更换头像';
      avatarBtn.setAttribute('aria-label', '更换头像');
      var meAvatar = userAvatar(S.me, 64);
      avatarBtn.appendChild(meAvatar);
      var avatarMask = ce('span', 'avatar-edit-mask');
      avatarMask.appendChild(icon('i-camera'));
      avatarBtn.appendChild(avatarMask);
      avatarBtn.addEventListener('click', function () { fileInput.click(); });
      preview.appendChild(avatarBtn);

      var previewText = ce('div', 'grow');
      previewText.style.marginLeft = '12px';
      var previewName = ce('div', '', S.me.displayName);
      previewText.appendChild(previewName);
      var previewSub = ce('div', 'muted',
        '@' + S.me.username + (S.me.number ? ' · ID ' + S.me.number : ''));
      previewText.appendChild(previewSub);
      previewText.appendChild(ce('div', 'field-hint', '点击头像可以更换'));
      preview.appendChild(previewText);
      box.appendChild(preview);

      // 在线状态：点一下打开预设 / 自定义状态面板
      var statusRow = ce('button', 'status-row');
      statusRow.type = 'button';
      function paintStatusRow() {
        clear(statusRow);
        var hasStatus = !!(S.me.statusEmoji || S.me.statusText);
        statusRow.appendChild(ce('span', 'status-row-emoji', S.me.statusEmoji || '＋'));
        statusRow.appendChild(ce('span', 'status-row-text',
          S.me.statusText || (hasStatus ? '在线状态' : '设置在线状态')));
        statusRow.appendChild(icon('i-down'));
      }
      paintStatusRow();
      statusRow.addEventListener('click', function () {
        // 状态面板会覆盖设置弹窗；保存后回到个人资料页
        openStatusPicker(function () { openSettings('profile'); });
      });
      box.appendChild(statusRow);

      function applyMe(user) {
        S.me = user;
        paintRailMe();
        var freshAvatar = userAvatar(user, 64);
        if (meAvatar.parentNode) meAvatar.parentNode.replaceChild(freshAvatar, meAvatar);
        meAvatar = freshAvatar;
        previewName.textContent = user.displayName;
        previewSub.textContent = '@' + user.username + (user.number ? ' · ID ' + user.number : '');
        S.msgs.forEach(function (m) {
          if (m.sender && m.sender.id === user.id) {
            m.sender.displayName = user.displayName;
            m.sender.username = user.username;
            m.sender.avatar = user.avatar;
          }
        });
        if (S.detail && S.detail.members) {
          S.detail.members.forEach(function (m) {
            if (m.id === user.id) {
              m.displayName = user.displayName;
              m.username = user.username;
              m.avatar = user.avatar;
            }
          });
        }
        if (S.activeId) {
          renderMessages();
          renderAside();
        }
        renderHeader();
      }

      fileInput.addEventListener('change', function () {
        var file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (!file) return;
        openCropModal(file, function (user) {
          applyMe(user);
          toast('头像已更新');
          openSettings('profile');
        });
      });

      var hueList = ce('div', 'hue-list');
      var currentHue = S.me.avatarHue;
      [210, 245, 280, 315, 345, 20, 45, 90, 150, 175, 195, 225].forEach(function (hue) {
        var dot = ce('button', 'hue' + (hue === currentHue ? ' is-on' : ''));
        dot.style.background = 'hsl(' + hue + ', 52%, 50%)';
        dot.setAttribute('data-hue', String(hue));
        dot.addEventListener('click', function () {
          currentHue = hue;
          $$('.hue', hueList).forEach(function (n) { n.className = 'hue'; });
          dot.className = 'hue is-on';
          meAvatar.style.background = 'hsl(' + hue + ', 52%, 50%)';
        });
        hueList.appendChild(dot);
      });
      box.appendChild(hueList);
      box.appendChild(fileInput);

      var usernameField = ce('label', 'field');
      usernameField.appendChild(ce('span', '', '用户名（可修改，不用于登录）'));
      var usernameInput = ce('input');
      usernameInput.value = S.me.username;
      usernameInput.maxLength = 20;
      usernameField.appendChild(usernameInput);
      box.appendChild(usernameField);

      var nameField = ce('label', 'field');
      nameField.appendChild(ce('span', '', '昵称'));
      var nameInput = ce('input');
      nameInput.value = S.me.displayName;
      nameInput.maxLength = 24;
      nameField.appendChild(nameInput);
      box.appendChild(nameField);

      var genderField = ce('label', 'field');
      genderField.appendChild(ce('span', '', '性别'));
      var genderInput = ce('select');
      [['', '未设置'], ['male', '男'], ['female', '女']].forEach(function (pair) {
        var opt = ce('option', '', pair[1]);
        opt.value = pair[0];
        if ((S.me.gender || '') === pair[0]) opt.selected = true;
        genderInput.appendChild(opt);
      });
      genderField.appendChild(genderInput);
      box.appendChild(genderField);

      var locField = ce('label', 'field');
      locField.appendChild(ce('span', '', '所在地'));
      var locInput = ce('input');
      locInput.value = S.me.location || '';
      locInput.maxLength = 40;
      locInput.placeholder = '例如：广东 珠海';
      locField.appendChild(locInput);
      box.appendChild(locField);

      var birthdayField = ce('label', 'field');
      birthdayField.appendChild(ce('span', '', '生日'));
      var birthdayInput = ce('input');
      birthdayInput.type = 'date';
      birthdayInput.value = S.me.birthday || '';
      birthdayField.appendChild(birthdayInput);
      box.appendChild(birthdayField);

      var bioField = ce('label', 'field');
      bioField.appendChild(ce('span', '', '个性签名'));
      var bioInput = ce('textarea');
      bioInput.value = S.me.bio || '';
      bioInput.maxLength = 120;
      bioField.appendChild(bioInput);
      box.appendChild(bioField);

      var actions = ce('div', 'settings-actions');
      var saveProfile = ce('button', 'btn btn-sm btn-primary', '保存资料');
      saveProfile.addEventListener('click', function () {
        api('/api/me', {
          method: 'PATCH',
          body: {
            username: usernameInput.value,
            displayName: nameInput.value,
            gender: genderInput.value,
            location: locInput.value,
            birthday: birthdayInput.value,
            bio: bioInput.value,
            avatarHue: currentHue
          }
        }).then(function (d) {
          applyMe(d.user);
          toast('资料已更新');
        }).catch(function (e) { toast(e.message, true); });
      });
      actions.appendChild(saveProfile);
      var myQr = ce('button', 'btn btn-sm', '我的二维码');
      myQr.type = 'button';
      myQr.addEventListener('click', function () {
        closeModal();
        openUserQr(S.me);
      });
      actions.appendChild(myQr);
      box.appendChild(actions);
      wrap.appendChild(ce('div', 'field-hint', '登录邮箱、密码与第三方登录都在「账号安全」里管理。'));
      return wrap;
    });

    addTab('security', '账号安全', function () {
      var wrap = ce('div');

      /* 1) 登录邮箱 */
      var emailSec = section('登录邮箱', 'i-mail', '邮箱同时用于登录和收信，修改前需要验证当前密码。');
      var emailField = ce('label', 'field');
      emailField.appendChild(ce('span', '', '邮箱地址'));
      var emailInput = ce('input');
      emailInput.type = 'email';
      emailInput.value = S.me.email || '';
      emailField.appendChild(emailInput);
      emailSec.appendChild(emailField);

      var emailPwField = ce('label', 'field');
      emailPwField.appendChild(ce('span', '', '当前密码'));
      var emailPwInput = ce('input');
      emailPwInput.type = 'password';
      emailPwInput.autocomplete = 'current-password';
      emailPwInput.placeholder = '修改邮箱时需要';
      emailPwField.appendChild(emailPwInput);
      emailSec.appendChild(emailPwField);

      var emailActions = ce('div', 'settings-actions');
      var saveEmail = ce('button', 'btn btn-sm', '保存邮箱');
      saveEmail.addEventListener('click', function () {
        var next = emailInput.value.trim();
        if (!next) return toast('请填写邮箱地址', true);
        if (next.toLowerCase() === String(S.me.email || '').toLowerCase()) {
          return toast('邮箱没有变化');
        }
        if (!emailPwInput.value) return toast('修改邮箱需要输入当前密码', true);
        api('/api/me', {
          method: 'PATCH',
          body: { email: next, currentPassword: emailPwInput.value }
        }).then(function (d) {
          S.me = d.user;
          emailPwInput.value = '';
          toast('邮箱已更新');
        }).catch(function (e) { toast(e.message, true); });
      });
      emailActions.appendChild(saveEmail);
      emailSec.appendChild(emailActions);
      wrap.appendChild(emailSec);

      /* 2) 登录密码 */
      var pwdSec = section('登录密码', 'i-key', '改完密码后，其它设备上的登录会立即失效。');
      var oldField = ce('label', 'field');
      oldField.appendChild(ce('span', '', '当前密码'));
      var oldInput = ce('input');
      oldInput.type = 'password';
      oldInput.autocomplete = 'current-password';
      oldField.appendChild(oldInput);
      pwdSec.appendChild(oldField);

      var newField = ce('label', 'field');
      newField.appendChild(ce('span', '', '新密码（8-32 位，支持特殊字符）'));
      var newInput = ce('input');
      newInput.type = 'password';
      newInput.maxLength = 32;
      newInput.autocomplete = 'new-password';
      newField.appendChild(newInput);
      pwdSec.appendChild(newField);

      var pwdActions = ce('div', 'settings-actions');
      var pwdBtn = ce('button', 'btn btn-sm', '更新密码');
      pwdBtn.addEventListener('click', function () {
        api('/api/me/password', {
          method: 'POST',
          body: { oldPassword: oldInput.value, newPassword: newInput.value }
        }).then(function () {
          oldInput.value = '';
          newInput.value = '';
          toast('密码已更新');
        }).catch(function (e) { toast(e.message, true); });
      });
      pwdActions.appendChild(pwdBtn);
      pwdSec.appendChild(pwdActions);
      wrap.appendChild(pwdSec);

      /* 3) 退出登录 */
      var exitSec = section('退出登录', 'i-logout', '退出后需要重新登录才能进入。');
      var logout = ce('button', 'btn btn-sm btn-danger', '退出登录');
      logout.addEventListener('click', function () {
        api('/api/auth/logout', { method: 'POST' }).then(function () {
          closeModal();
          showAuth({ brand: S.brand });
        }).catch(function () { showAuth({ brand: S.brand }); });
      });
      var logoutActions = ce('div', 'settings-actions');
      logoutActions.appendChild(logout);
      exitSec.appendChild(logoutActions);
      wrap.appendChild(exitSec);

      return wrap;
    });

    addTab('privacy', '隐私设置', function () {
      var wrap = ce('div');

      var findSec = section('发现方式', 'i-compass',
        '决定别人能通过哪些方式在「发现」和搜索里找到你；全部关掉等于隐身。');
      wrap.appendChild(findSec);
      var chosen = {};
      var initial = String(S.me.discoverBy || 'email,id,username');
      if (initial !== 'none') {
        initial.split(',').forEach(function (k) { if (k) chosen[k] = true; });
      }
      [['email', '邮箱'], ['id', '数字 ID'], ['username', '用户名 / 昵称']].forEach(function (pair) {
        findSec.appendChild(switchRow(pair[1], !!chosen[pair[0]], function (on) {
          chosen[pair[0]] = on;
        }));
      });

      var reqSec = section('好友申请', 'i-user-plus', '别人加你好友时的处理方式，默认需要验证。');
      wrap.appendChild(reqSec);
      var policy = S.me.friendPolicy || 'verify';
      var policyRow = ce('div', 'radio-row');
      [['verify', '需要验证'], ['open', '全部通过'], ['none', '禁止']].forEach(function (pair) {
        var btn = ce('button', 'radio-opt' + (policy === pair[0] ? ' is-on' : ''), pair[1]);
        btn.addEventListener('click', function () {
          policy = pair[0];
          $$('.radio-opt', policyRow).forEach(function (n) { n.className = 'radio-opt'; });
          btn.className = 'radio-opt is-on';
        });
        policyRow.appendChild(btn);
      });
      reqSec.appendChild(policyRow);
      reqSec.appendChild(ce('div', 'field-hint',
        '「禁止」时别人无法向你发送好友申请；「全部通过」会直接成为好友。'));

      var actions = ce('div', 'settings-actions');
      var save = ce('button', 'btn btn-sm btn-primary', '保存隐私设置');
      save.addEventListener('click', function () {
        var list = ['email', 'id', 'username'].filter(function (k) { return chosen[k]; });
        save.disabled = true;
        api('/api/me', { method: 'PATCH', body: { discoverBy: list, friendPolicy: policy } })
          .then(function (d) {
            S.me = d.user;
            save.disabled = false;
            toast('隐私设置已保存');
          })
          .catch(function (e) {
            save.disabled = false;
            toast(e.message, true);
          });
      });
      actions.appendChild(save);
      wrap.appendChild(actions);
      return wrap;
    });

    if (S.me.isAdmin) {
      addTab('invites', '邀请码', function () {
        var wrap = ce('div');
        var box = section('生成邀请码', 'i-key', '邀请码是 8 位字母或数字，有效期填 0 表示长期有效。');
        wrap.appendChild(box);

        var row = ce('div', 'form-row');
        var usesField = ce('label', 'field');
        usesField.appendChild(ce('span', '', '可用次数'));
        var usesInput = ce('input');
        usesInput.type = 'number';
        usesInput.min = '1';
        usesInput.max = '50';
        usesInput.value = '1';
        usesField.appendChild(usesInput);
        row.appendChild(usesField);

        var daysField = ce('label', 'field');
        daysField.appendChild(ce('span', '', '有效期（天）'));
        var daysInput = ce('input');
        daysInput.type = 'number';
        daysInput.min = '0';
        daysInput.max = '365';
        daysInput.value = '7';
        daysField.appendChild(daysInput);
        row.appendChild(daysField);

        var noteField = ce('label', 'field');
        noteField.appendChild(ce('span', '', '备注'));
        var noteInput = ce('input');
        noteInput.placeholder = '给谁用（可选）';
        noteInput.maxLength = 40;
        noteField.appendChild(noteInput);
        row.appendChild(noteField);
        box.appendChild(row);

        var actions = ce('div', 'settings-actions');
        var genBtn = ce('button', 'btn btn-sm btn-primary', '生成邀请码');
        var list = ce('div');
        list.style.marginTop = '12px';
        genBtn.addEventListener('click', function () {
          var maxUses = parseInt(usesInput.value, 10) || 1;
          var ttlDays = parseInt(daysInput.value, 10) || 0;
          genBtn.disabled = true;
          api('/api/admin/invites', {
            method: 'POST',
            body: { maxUses: maxUses, ttlDays: ttlDays, note: noteInput.value }
          }).then(function (d) {
            noteInput.value = '';
            toast('已生成 ' + d.invite.code);
            loadInvites(list);
          }).catch(function (e) { toast(e.message, true); })
            .then(function () { genBtn.disabled = false; });
        });
        actions.appendChild(genBtn);
        box.appendChild(actions);
        box.appendChild(list);
        loadInvites(list);
        return wrap;
      });
    }

    addTab('about', '关于项目', function () {
      var wrap = ce('div');
      var box = section('Murmur', 'i-info', '私密聊天 · 版本 0.1.0');
      var info = ce('div', 'settings-about');
      info.appendChild(ce('div', '', '前端：原生 HTML / CSS / JavaScript，无构建、无第三方依赖'));
      info.appendChild(ce('div', '', '后端：Cloudflare Workers · D1 · R2 · Durable Objects'));
      box.appendChild(info);
      var link = ce('div', 'field-hint');
      link.textContent = '当前站点：' + location.origin;
      box.appendChild(link);
      wrap.appendChild(box);
      return wrap;
    });

    selectTab(tab || 'general');
    var modal = openModal({ title: '设置', body: wrap });
    modal.className = 'modal settings';
  }

  function loadInvites(container) {
    clear(container);
    container.appendChild(ce('div', 'field-hint', '加载中…'));
    api('/api/admin/invites').then(function (d) {
      clear(container);
      var list = d.invites || [];
      if (!list.length) {
        container.appendChild(ce('div', 'field-hint', '还没有邀请码，生成一个发给朋友。'));
        return;
      }
      list.forEach(function (inv) {
        var row = ce('div', 'invite-item' + (inv.usable ? '' : ' is-off'));
        var main = ce('div', 'grow');
        main.appendChild(ce('div', 'invite-code', inv.code));
        var used = inv.usedCount + '/' + inv.maxUses;
        var exp = inv.expiresAt ? ('· ' + fmtDay(inv.expiresAt) + ' 到期') : '· 长期有效';
        main.appendChild(ce('div', 'invite-meta', used + ' ' + exp + (inv.note ? ' · ' + inv.note : '')));
        row.appendChild(main);

        var actions = ce('div', 'invite-actions');
        var copy = ce('button', 'btn btn-sm', '复制');
        copy.addEventListener('click', function () {
          copyText(inv.code);
          toast('邀请码已复制');
        });
        actions.appendChild(copy);

        var del = ce('button', 'btn btn-sm btn-danger', '删除');
        del.addEventListener('click', function () {
          del.disabled = true;
          api('/api/admin/invites/' + inv.id, { method: 'DELETE' }).then(function () {
            toast('已删除');
            loadInvites(container);
          }).catch(function (e) {
            del.disabled = false;
            toast(e.message, true);
          });
        });
        actions.appendChild(del);
        row.appendChild(actions);
        container.appendChild(row);
      });
    }).catch(function (e) {
      clear(container);
      container.appendChild(ce('div', 'field-hint', e.message));
    });
  }


/* ===== 12b-status.js ===== */
  /* -------------------------------- 在线状态 -------------------------------- */
  /* 预设状态 + 自定义 emoji/文字；保存到 users.status_emoji / status_text。 */

  var STATUS_PRESETS = [
    { emoji: '🟢', text: '在线' },
    { emoji: '😊', text: 'Q我吧' },
    { emoji: '🕐', text: '离开' },
    { emoji: '🔴', text: '忙碌' },
    { emoji: '⛔', text: '请勿打扰' },
    { emoji: '🕶️', text: '隐身' },
    { emoji: '🎧', text: '听歌中' },
    { emoji: '🛠️', text: '做好事' },
    { emoji: '🏖️', text: '出去浪' },
    { emoji: '🧳', text: '去旅行' },
    { emoji: '🫠', text: '被掏空' },
    { emoji: '👟', text: '今日步数' },
    { emoji: '☁️', text: '今日天气' },
    { emoji: '💗', text: '我crush了' },
    { emoji: '🔋', text: '我的电量' }
  ];

  var STATUS_EMOJIS = [
    '🤔', '😳', '😎', '🎉', '👺', '🕶️', '😞', '🙃',
    '🥀', '😯', '🥳', '🐷', '🍰', '🎱', '🌞', '😂',
    '🐻', '🤪', '🐮', '🥱', '😵', '🍼', '😊', '🐶',
    '🤤', '😐', '🫠', '🎈', '✌️', '😴', '🥹', '🙂'
  ];

  function statusLabel(u) {
    if (!u) return '';
    var emoji = String(u.statusEmoji || '').trim();
    var text = String(u.statusText || '').trim();
    return (emoji ? emoji + ' ' : '') + text;
  }

  function saveUserStatus(emoji, text, onDone) {
    api('/api/me', {
      method: 'PATCH',
      body: { statusEmoji: emoji || '', statusText: text || '' }
    }).then(function (d) {
      S.me = d.user;
      paintRailMe();
      toast(emoji || text ? '状态已更新' : '状态已清除');
      closeModal();
      if (onDone) onDone();
      renderHeader();
    }).catch(function (e) { toast(e.message, true); });
  }

  function openStatusPicker(onDone) {
    var body = ce('div', 'status-picker');

    var preview = ce('div', 'status-preview');
    var big = ce('div', 'big', S.me.statusEmoji || '🙂');
    var pText = ce('div', 'status-preview-text',
      S.me.statusText || (S.me.statusEmoji ? '在线状态' : '未设置状态'));
    preview.appendChild(big);
    preview.appendChild(pText);
    body.appendChild(preview);

    var grid = ce('div', 'status-grid');
    STATUS_PRESETS.forEach(function (p) {
      var on = (S.me.statusEmoji || '') === p.emoji && (S.me.statusText || '') === p.text;
      var btn = ce('button', 'status-item' + (on ? ' is-on' : ''));
      btn.type = 'button';
      btn.appendChild(ce('span', 'status-item-emoji', p.emoji));
      btn.appendChild(ce('span', '', p.text));
      btn.addEventListener('click', function () { saveUserStatus(p.emoji, p.text, onDone); });
      grid.appendChild(btn);
    });
    body.appendChild(grid);

    var actions = ce('div', 'status-actions');
    var custom = ce('button', 'btn btn-sm', '自定义状态');
    custom.type = 'button';
    custom.addEventListener('click', function () {
      openCustomStatus(onDone);
    });
    actions.appendChild(custom);
    var clear = ce('button', 'btn btn-sm btn-ghost', '清除状态');
    clear.type = 'button';
    clear.addEventListener('click', function () { saveUserStatus('', '', onDone); });
    actions.appendChild(clear);
    body.appendChild(actions);

    openModal({ title: '在线状态', body: body, narrow: true });
  }

  function openCustomStatus(onDone) {
    var body = ce('div', 'status-custom');
    var emoji = S.me.statusEmoji || '🙂';
    var text = S.me.statusText || '';

    var preview = ce('div', 'status-custom-preview');
    var previewEmoji = ce('button', 'status-custom-emoji', emoji);
    previewEmoji.type = 'button';
    previewEmoji.title = '换个表情';
    preview.appendChild(previewEmoji);
    var input = ce('input', 'status-custom-input');
    input.maxLength = 20;
    input.placeholder = '一句话状态（最多 20 字）';
    input.value = text;
    preview.appendChild(input);
    body.appendChild(preview);

    var grid = ce('div', 'status-emoji-grid');
    STATUS_EMOJIS.forEach(function (e) {
      var btn = ce('button', 'status-emoji' + (e === emoji ? ' is-on' : ''), e);
      btn.type = 'button';
      btn.addEventListener('click', function () {
        emoji = e;
        previewEmoji.textContent = e;
        $$('.status-emoji', grid).forEach(function (n) { n.className = 'status-emoji'; });
        btn.className = 'status-emoji is-on';
      });
      grid.appendChild(btn);
    });
    body.appendChild(grid);

    var actions = ce('div', 'status-actions');
    var cancel = ce('button', 'btn btn-sm', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', function () { openStatusPicker(onDone); });
    actions.appendChild(cancel);
    var ok = ce('button', 'btn btn-sm btn-primary', '就这个');
    ok.type = 'button';
    ok.addEventListener('click', function () {
      saveUserStatus(emoji, input.value.trim(), onDone);
    });
    actions.appendChild(ok);
    body.appendChild(actions);

    openModal({ title: '自定义状态', body: body, narrow: true });
  }

/* ===== 13-new-chat.js ===== */
  /* ------------------------------ 发起聊天弹层 ----------------------------- */

  function openPlusMenu(anchor) {
    closeMenu();
    var menu = ce('div', 'msg-menu');
    menu.appendChild(menuButton('i-users', '创建群聊', function () {
      closeMenu();
      openNewChat('group');
    }));
    menu.appendChild(menuButton('i-search', '加好友/群', function () {
      closeMenu();
      openSearchModal();
    }));
    $('#menuRoot').appendChild(menu);
    var r = anchor.getBoundingClientRect();
    var w = menu.offsetWidth || 160;
    var h = menu.offsetHeight || 100;
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - h - 8)) + 'px';
    S.menu = menu;
  }

  /* --------------------------------- 搜索 ---------------------------------- */
  // 弹层结构：分类 tab → 搜索框 → 结果列表（用户 / 群聊）

  function openSearchModal() {
    var wrap = ce('div', 'search-modal');
    var tabs = ce('div', 'search-tabs');
    var mode = 'users';
    var users = [];
    var groups = [];
    var timer = 0;
    var searching = false;

    var inputRow = ce('div', 'search-input');
    inputRow.appendChild(icon('i-search'));
    var input = ce('input');
    input.type = 'search';
    input.placeholder = '输入用户名、昵称或群名';
    input.setAttribute('autocomplete', 'off');
    inputRow.appendChild(input);
    var clearBtn = ce('button', 'search-clear');
    clearBtn.type = 'button';
    clearBtn.title = '清空';
    clearBtn.appendChild(icon('i-close'));
    clearBtn.hidden = true;
    inputRow.appendChild(clearBtn);

    var results = ce('div', 'search-results');
    wrap.appendChild(tabs);
    wrap.appendChild(inputRow);
    wrap.appendChild(results);

    function openGroup(g) {
      api('/api/conversations/' + g.id + '/join', { method: 'POST' }).then(function (d) {
        if (d.pending) {
          closeModal();
          toast('已提交进群申请，等待管理员审批');
          return;
        }
        var c = d.conversation;
        var old = findConv(c.id);
        if (old) {
          for (var k in c) if (Object.prototype.hasOwnProperty.call(c, k)) old[k] = c[k];
        } else {
          S.convs.push(c);
        }
        closeModal();
        sortConvs();
        setTab('chats');
        openConv(c.id);
        if (!g.joined) toast('已加入群聊');
      }).catch(function (e) { toast(e.message, true); });
    }

    function render() {
      clear(results);
      var q = input.value.trim();
      clearBtn.hidden = !q;
      if (!q) {
        results.appendChild(ce('div', 'search-hint',
          mode === 'users' ? '输入用户名、昵称或数字 ID 找人' : '输入群名或群号搜索群聊'));
        return;
      }
      if (/^\d+$/.test(q) && q.length < 3) {
        results.appendChild(ce('div', 'search-hint', '数字 ID 至少输入 3 位'));
        return;
      }
      if (searching) {
        results.appendChild(ce('div', 'search-hint', '搜索中…'));
        return;
      }
      if (mode === 'users') {
        if (!users.length) {
          results.appendChild(ce('div', 'search-hint', '没有找到用户'));
          return;
        }
        users.forEach(function (u) {
          var row = ce('div', 'search-row');
          row.appendChild(userAvatar(u, 38));
          var main = ce('div', 'search-row-main');
          main.appendChild(ce('div', 'search-row-name', u.displayName));
          main.appendChild(ce('div', 'search-row-sub',
            '@' + u.username + (u.number ? ' · ID ' + u.number : '') + (u.bio ? ' · ' + u.bio : '')));
          row.appendChild(main);
          var rel = u.relation || 'none';
          var label = rel === 'friend' ? '聊天'
            : rel === 'outgoing' ? '已申请'
              : rel === 'incoming' ? '同意'
                : rel === 'blocked' ? '不可添加' : '加好友';
          var btn = ce('button', 'btn btn-sm' + (label === '加好友' || label === '同意' ? ' btn-primary' : ''), label);
          btn.disabled = label === '已申请' || label === '不可添加';
          function doUserAction(e) {
            if (e) e.stopPropagation();
            if (rel === 'friend') { closeModal(); startDM(u.id); return; }
            if (rel === 'incoming') { closeModal(); friendAction(u.id, 'accept'); return; }
            if (rel === 'none') { closeModal(); addFriend(u); }
          }
          btn.addEventListener('click', doUserAction);
          row.appendChild(btn);
          row.addEventListener('click', function () { doUserAction(null); });
          results.appendChild(row);
        });
      } else {
        if (!groups.length) {
          results.appendChild(ce('div', 'search-hint', '没有找到群聊'));
          return;
        }
        groups.forEach(function (g) {
          var row = ce('div', 'search-row');
          row.appendChild(avatarEl(g.title, hueFor(g.id), 38));
          var main = ce('div', 'search-row-main');
          main.appendChild(ce('div', 'search-row-name', g.title));
          main.appendChild(ce('div', 'search-row-sub',
            g.memberCount + ' 人 · 群号 ' + (g.number || '—') +
            (g.joinMode === 'approval' ? ' · 需要验证' : (g.joinMode === 'private' ? ' · 禁止加入' : ''))));
          row.appendChild(main);
          var btn = ce('button', 'btn btn-sm' + (g.joined ? '' : ' btn-primary'), g.joined ? '进入' : '加入');
          btn.disabled = !g.joined && g.joinMode === 'private';
          btn.addEventListener('click', function (e) {
            e.stopPropagation();
            openGroup(g);
          });
          row.appendChild(btn);
          row.addEventListener('click', function () { openGroup(g); });
          results.appendChild(row);
        });
      }
    }

    function searchNow() {
      var q = input.value.trim();
      if (!q || (/^\d+$/.test(q) && q.length < 3)) {
        users = [];
        groups = [];
        searching = false;
        render();
        return;
      }
      searching = true;
      render();
      function done(list) {
        if (mode === 'users') users = list; else groups = list;
        searching = false;
        render();
      }
      if (mode === 'users') {
        api('/api/users/search?q=' + encodeURIComponent(q)).then(function (d) {
          if (mode !== 'users' || input.value.trim() !== q) { searching = false; return; }
          done(d.users || []);
        }).catch(function () { searching = false; if (mode === 'users') render(); });
      } else {
        api('/api/groups/search?q=' + encodeURIComponent(q)).then(function (d) {
          if (mode !== 'groups' || input.value.trim() !== q) { searching = false; return; }
          done(d.groups || []);
        }).catch(function () { searching = false; if (mode === 'groups') render(); });
      }
    }

    [['users', '用户'], ['groups', '群聊']].forEach(function (pair) {
      var btn = ce('button', 'search-tab' + (pair[0] === mode ? ' is-on' : ''), pair[1]);
      btn.type = 'button';
      btn.addEventListener('click', function () {
        mode = pair[0];
        $$('.search-tab', tabs).forEach(function (n) { n.className = 'search-tab'; });
        btn.className = 'search-tab is-on';
        users = [];
        groups = [];
        render();
        searchNow();
      });
      tabs.appendChild(btn);
    });

    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(searchNow, 300);
    });
    input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      clearTimeout(timer);
      if (mode === 'users') users = []; else groups = [];
      searchNow();
    });
    clearBtn.addEventListener('click', function () {
      input.value = '';
      users = [];
      groups = [];
      render();
      input.focus();
    });

    var modal = openModal({ title: '搜索', body: wrap });
    modal.className = 'modal search-modal';
    render();
    setTimeout(function () { input.focus(); }, 60);
  }

  /* ------------------------------- 创建群聊 -------------------------------- */
  // 只选人，不填群名：群名自动用「创建人、邀请人」拼，人多了加个「等」

  function groupAutoTitle(ids) {
    var me = (S.me && (S.me.username || S.me.displayName)) || '我';
    var names = [me];
    (ids || []).forEach(function (id) {
      var u = null;
      for (var i = 0; i < S.friends.length; i++) {
        if (S.friends[i].id === id) { u = S.friends[i]; break; }
      }
      if (u) names.push(u.username || u.displayName);
    });
    if (names.length <= 2) return names.join('、').slice(0, 40);
    return (names.slice(0, 2).join('、') + '等').slice(0, 40);
  }

  function openNewChat() {
    var selected = [];
    var wrap = ce('div', 'cgrp');
    var left = ce('div', 'cgrp-left');
    var right = ce('div', 'cgrp-right');

    var search = ce('input', 'cgrp-search');
    search.type = 'search';
    search.placeholder = '搜索好友';
    left.appendChild(search);
    left.appendChild(ce('div', 'cgrp-sec', '选择好友创建'));
    var list = ce('div', 'cgrp-list');
    left.appendChild(list);

    right.appendChild(ce('div', 'cgrp-title', '创建群聊'));
    var picked = ce('div', 'cgrp-picked');
    right.appendChild(picked);
    right.appendChild(ce('div', 'cgrp-hint', '群名会自动用「你的用户名 + 好友用户名」生成'));

    function friendById(id) {
      for (var i = 0; i < S.friends.length; i++) {
        if (S.friends[i].id === id) return S.friends[i];
      }
      return null;
    }

    function renderPicked() {
      clear(picked);
      if (!selected.length) {
        picked.appendChild(ce('div', 'cgrp-empty', '还没有选择好友'));
        return;
      }
      var title = groupAutoTitle(selected);
      picked.appendChild(ce('div', 'cgrp-auto-name', '群名：' + title));
      var row = ce('div', 'cgrp-chips');
      selected.forEach(function (id) {
        var u = friendById(id);
        var chip = ce('span', 'cgrp-chip');
        chip.appendChild(userAvatar(u || { displayName: '?' }, 22));
        chip.appendChild(ce('span', 'cgrp-chip-name', u ? u.displayName : id));
        var x = ce('button', 'cgrp-chip-x', '×');
        x.type = 'button';
        x.title = '移除';
        x.addEventListener('click', function () {
          selected = selected.filter(function (v) { return v !== id; });
          renderPicked();
          renderList();
        });
        chip.appendChild(x);
        row.appendChild(chip);
      });
      picked.appendChild(row);
    }

    function renderList() {
      clear(list);
      var q = search.value.trim().toLowerCase();
      var shown = (S.friends || []).filter(function (u) {
        if (!q) return true;
        return (u.displayName || '').toLowerCase().indexOf(q) >= 0 ||
          (u.username || '').toLowerCase().indexOf(q) >= 0 ||
          String(u.number || '').indexOf(q) >= 0;
      });
      if (!shown.length) {
        list.appendChild(ce('div', 'cgrp-empty', q ? '没有找到好友' : '还没有好友，先去加几个吧'));
        return;
      }
      shown.forEach(function (u) {
        var on = selected.indexOf(u.id) >= 0;
        var row = ce('button', 'cgrp-row' + (on ? ' is-on' : ''));
        row.type = 'button';
        row.appendChild(ce('span', 'cgrp-check' + (on ? ' is-on' : '')));
        row.appendChild(userAvatar(u, 34));
        var main = ce('div', 'cgrp-main');
        main.appendChild(ce('div', 'cgrp-name', u.displayName));
        main.appendChild(ce('div', 'cgrp-sub', '@' + u.username + (u.number ? ' · ID ' + u.number : '')));
        row.appendChild(main);
        row.addEventListener('click', function () {
          var idx = selected.indexOf(u.id);
          if (idx >= 0) selected.splice(idx, 1);
          else selected.push(u.id);
          renderPicked();
          renderList();
        });
        list.appendChild(row);
      });
    }

    search.addEventListener('input', renderList);

    wrap.appendChild(left);
    wrap.appendChild(right);

    var okBtn = null;
    var modal = openModal({
      title: '创建群聊',
      body: wrap,
      wide: true,
      actions: [
        { label: '取消', onClick: function () { closeModal(); } },
        {
          label: '确定',
          primary: true,
          onClick: function () {
            if (!selected.length) { toast('至少选择一位好友', true); return; }
            var title = groupAutoTitle(selected);
            api('/api/conversations', {
              method: 'POST',
              body: { kind: 'group', title: title, memberIds: selected }
            }).then(function (d) {
              closeModal();
              var c = d.conversation;
              if (!findConv(c.id)) S.convs.push(c);
              sortConvs();
              setTab('chats');
              openConv(c.id);
            }).catch(function (e) { toast(e.message, true); });
          }
        }
      ]
    });
    modal.className = 'modal cgrp-modal';
    okBtn = modal.querySelector('.modal-foot .btn-primary');
    if (okBtn) okBtn.disabled = true;

    // 选中数量变化时更新确定按钮可用状态
    var renderAll = function () {
      renderPicked();
      renderList();
      if (okBtn) okBtn.disabled = !selected.length;
    };
    renderAll();
    list.addEventListener('click', function () {
      if (okBtn) okBtn.disabled = !selected.length;
    });
    setTimeout(function () { try { search.focus(); } catch (e) { /* 忽略 */ } }, 60);
  }

/* ===== 13b-card.js ===== */
  /* -------------------------------- 个人名片 -------------------------------- */

  function cardPayloadOf(u) {
    return {
      id: u.id,
      displayName: u.displayName || u.username || '用户',
      username: u.username || '',
      number: u.number || '',
      avatar: u.avatar || '',
      avatarHue: u.avatarHue || 210
    };
  }

  function sendUserCard(u) {
    if (!u || !u.id) return;
    if (!S.activeId) { toast('先打开一个会话再发送名片', true); return; }
    sendMessage('contact', JSON.stringify(cardPayloadOf(u)), null);
  }

  /** 选择一张名片发到当前会话：自己的名片 + 好友列表 */
  function openCardPicker() {
    if (!S.activeId) { toast('先打开一个会话再发送名片', true); return; }
    var body = ce('div', 'card-picker');
    var search = ce('input', 'card-search');
    search.type = 'search';
    search.placeholder = '搜索好友';
    body.appendChild(search);
    var list = ce('div', 'result-list');
    body.appendChild(list);

    function rowFor(u, sub) {
      var row = ce('button', 'result');
      row.type = 'button';
      row.appendChild(userAvatar(u, 32));
      var main = ce('div', 'result-main');
      main.appendChild(ce('div', 'result-name', u.displayName || u.username));
      main.appendChild(ce('div', 'result-sub', sub || ('@' + (u.username || '') + (u.number ? ' · ID ' + u.number : ''))));
      row.appendChild(main);
      row.appendChild(ce('span', 'tag', '发送'));
      row.addEventListener('click', function () {
        closeModal();
        sendUserCard(u);
      });
      return row;
    }

    function render() {
      clear(list);
      var q = search.value.trim().toLowerCase();
      if (!q || '我的名片'.indexOf(q) >= 0) {
        list.appendChild(rowFor(S.me, '我的名片 · 发到当前会话'));
      }
      (S.friends || []).forEach(function (u) {
        if (q) {
          var hay = ((u.displayName || '') + ' ' + (u.username || '') + ' ' + (u.number || '')).toLowerCase();
          if (hay.indexOf(q) < 0) return;
        }
        list.appendChild(rowFor(u));
      });
      if (!list.children.length) list.appendChild(ce('div', 'list-empty', '没有找到好友'));
    }

    search.addEventListener('input', render);
    render();
    openModal({ title: '发送名片', body: body, narrow: true });
  }

  /** 分享名片到会话：先选会话，支持多选（和转发一样），不再直接发到当前群 */
  function openCardSharePicker(u) {
    if (!u || !u.id) return;
    var body = ce('div', 'card-share');
    var search = ce('input', 'card-search');
    search.type = 'search';
    search.placeholder = '搜索会话';
    body.appendChild(search);
    var list = ce('div', 'result-list');
    body.appendChild(list);
    var picked = {};
    var shareBtn = null;
    var sharing = false;

    function paintBtn() {
      var n = Object.keys(picked).length;
      if (!shareBtn) return;
      shareBtn.textContent = n ? '分享（' + n + '）' : '分享';
      shareBtn.disabled = n === 0;
    }

    function render() {
      clear(list);
      var q = search.value.trim().toLowerCase();
      var convs = (S.convs || []).filter(function (c) { return !c.archived; });
      if (q) {
        convs = convs.filter(function (c) {
          return String(c.title || '').toLowerCase().indexOf(q) >= 0;
        });
      }
      if (!convs.length) {
        list.appendChild(ce('div', 'list-empty', q ? '没有找到会话' : '还没有可以分享的会话'));
        return;
      }
      convs.forEach(function (c) {
        var on = !!picked[c.id];
        var row = ce('button', 'result' + (on ? ' is-on' : ''));
        row.type = 'button';
        row.appendChild(userAvatar(c.kind === 'group'
          ? { displayName: c.title, avatarHue: hueFor(c.id), avatar: '' }
          : (c.peer || { displayName: c.title, avatarHue: hueFor(c.id), avatar: '' }), 32));
        var main = ce('div', 'result-main');
        main.appendChild(ce('div', 'result-name', c.title || '会话'));
        main.appendChild(ce('div', 'result-sub', c.kind === 'group' ? '群聊' : '私聊'));
        row.appendChild(main);
        row.appendChild(ce('span', 'card-pick' + (on ? ' is-on' : ''), on ? '✓' : ''));
        row.addEventListener('click', function () {
          if (picked[c.id]) delete picked[c.id];
          else picked[c.id] = c;
          render();
          paintBtn();
        });
        list.appendChild(row);
      });
    }

    search.addEventListener('input', render);
    render();

    function doShare() {
      if (sharing) return;
      var convs = Object.keys(picked).map(function (id) { return picked[id]; });
      if (!convs.length) return;
      sharing = true;
      if (shareBtn) { shareBtn.disabled = true; shareBtn.textContent = '分享中…'; }
      var payload = JSON.stringify(cardPayloadOf(u));
      var tasks = convs.map(function (c) {
        return api('/api/conversations/' + c.id + '/messages', {
          method: 'POST',
          body: { kind: 'contact', body: payload, clientMsgId: clientMsgId() }
        });
      });
      Promise.all(tasks).then(function () {
        closeModal();
        toast('已分享到 ' + convs.length + ' 个会话');
        refreshConversations();
        var current = convs.some(function (c) { return c.id === S.activeId; });
        if (current && S.activeId) loadMessages(S.activeId);
      }).catch(function (e) {
        sharing = false;
        paintBtn();
        toast(e.message, true);
      });
    }

    openModal({
      title: '分享名片到',
      body: body,
      wide: true,
      actions: [
        { label: '取消', onClick: closeModal },
        {
          label: '分享',
          primary: true,
          disabled: true,
          onClick: doShare
        }
      ],
      onOpen: function (modal) {
        shareBtn = modal.querySelector('.modal-foot .btn-primary');
        paintBtn();
      }
    });
  }

/* ===== 14-group-management.js ===== */
  /* ------------------------------ 群管理弹层 ------------------------------- */

  function openAddMember() {
    if (!S.activeId || !S.detail) return;
    var selected = [];
    var body = ce('div');
    var search = ce('input');
    search.placeholder = '搜索要添加的用户';
    search.style.cssText = 'width:100%;height:36px;padding:0 12px;border:1px solid var(--line);border-radius:9px;background:var(--panel);outline:none;';
    var results = ce('div', 'result-list');
    body.appendChild(search);
    body.appendChild(results);

    function render() {
      clear(results);
      var list = S._addResults || [];
      if (!list.length) {
        results.appendChild(ce('div', 'field-hint', '输入关键词搜索用户'));
        return;
      }
      list.forEach(function (u) {
        var exists = (S.detail.members || []).some(function (m) { return m.id === u.id; });
        var row = ce('button', 'result' + (selected.indexOf(u.id) >= 0 ? ' is-on' : ''));
        row.appendChild(avatarEl(u.displayName, u.avatarHue, 32, '', u.avatar || ''));
        var main = ce('div', 'result-main');
        main.appendChild(ce('div', 'result-name', u.displayName));
        main.appendChild(ce('div', 'result-sub',
          '@' + u.username + (u.number ? ' · ID ' + u.number : '')));
        row.appendChild(main);
        row.appendChild(ce('span', 'tag', exists ? '已在群里' : (selected.indexOf(u.id) >= 0 ? '已选' : '选择')));
        if (!exists) {
          row.addEventListener('click', function () {
            var idx = selected.indexOf(u.id);
            if (idx >= 0) selected.splice(idx, 1);
            else selected.push(u.id);
            render();
          });
        }
        results.appendChild(row);
      });
    }

    var timer = 0;
    search.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        var q = search.value.trim();
        if (!q) { S._addResults = []; render(); return; }
        api('/api/users/search?q=' + encodeURIComponent(q)).then(function (d) {
          S._addResults = d.users || [];
          render();
        }).catch(function () { /* 静默 */ });
      }, 280);
    });

    openModal({
      title: '添加成员',
      body: body,
      actions: [{
        label: '添加',
        primary: true,
        onClick: function () {
          if (!selected.length) { toast('请选择成员', true); return; }
          api('/api/conversations/' + S.activeId + '/members', {
            method: 'POST',
            body: { userIds: selected }
          }).then(function (d) {
            S.detail = d.conversation;
            closeModal();
            loadConversation(S.activeId);
            toast('已添加');
          }).catch(function (e) { toast(e.message, true); });
        }
      }]
    });
    render();
  }

  function openRename() {
    if (!S.activeId || !S.detail) return;
    var body = ce('div');
    var field = ce('label', 'field');
    field.appendChild(ce('span', '', '群聊名称'));
    var input = ce('input');
    input.value = S.detail.title || '';
    input.maxLength = 40;
    field.appendChild(input);
    body.appendChild(field);

    openModal({
      title: '修改群名',
      body: body,
      actions: [{
        label: '保存',
        primary: true,
        onClick: function () {
          var title = input.value.trim();
          if (!title) { toast('群名不能为空', true); return; }
          api('/api/conversations/' + S.activeId, { method: 'PATCH', body: { title: title } })
            .then(function (d) {
              S.detail = d.conversation;
              S.conv = d.conversation;
              closeModal();
              loadConversation(S.activeId);
              refreshConversations();
              toast('已更新');
            }).catch(function (e) { toast(e.message, true); });
        }
      }]
    });
    input.focus();
  }

  function openAnnouncement(c) {
    var body = ce('div');
    var field = ce('label', 'field');
    field.appendChild(ce('span', '', '群公告'));
    var input = ce('textarea');
    input.value = c.announcement || '';
    input.maxLength = 300;
    input.placeholder = '填写群公告，最多 300 字';
    field.appendChild(input);
    body.appendChild(field);
    openModal({
      title: '编辑群公告',
      body: body,
      actions: [{
        label: '保存',
        primary: true,
        onClick: function () {
          api('/api/conversations/' + c.id, {
            method: 'PATCH',
            body: { announcement: input.value }
          }).then(function (d) {
            S.conv = d.conversation;
            S.detail = d.conversation;
            closeModal();
            renderAside();
            toast('群公告已更新');
          }).catch(function (e) { toast(e.message, true); });
        }
      }]
    });
    input.focus();
  }

  function openGroupMedia(c) {
    var body = ce('div');
    var tabs = ce('div', 'radio-row');
    var list = ce('div', 'media-list');
    var mode = 'image';
    function render() {
      clear(list);
      list.appendChild(ce('div', 'field-hint', '加载中…'));
      api('/api/conversations/' + c.id + '/media?type=' + mode).then(function (d) {
        clear(list);
        var rows = d.media || [];
        if (!rows.length) {
          list.appendChild(ce('div', 'field-hint', '这里还没有内容'));
          return;
        }
        if (mode === 'image') {
          var grid = ce('div', 'media-grid');
          var albumIds = rows.map(function (m) { return m.id; });
          rows.forEach(function (m) {
            var img = ce('img', 'media-grid-item');
            img.src = '/api/media/' + m.id;
            img.alt = m.name || '图片';
            img.loading = 'lazy';
            img.addEventListener('click', function () {
              // 相册里的图片也能左右翻
              openViewerList(imageViewerList(albumIds), albumIds.indexOf(m.id));
            });
            grid.appendChild(img);
          });
          list.appendChild(grid);
        } else {
          rows.forEach(function (m) {
            var row = ce('button', 'media-row');
            row.appendChild(ce('div', 'media-row-icon', mode === 'voice' ? '♪' : (mode === 'video' ? '▶' : '📄')));
            var main = ce('div', 'media-row-main');
            main.appendChild(ce('div', 'media-row-name', m.name || '文件'));
            main.appendChild(ce('div', 'muted', fmtSize(m.size) + ' · ' + fmtDay(m.createdAt)));
            row.appendChild(main);
            row.addEventListener('click', function () {
              if (mode === 'video' || mode === 'voice') openViewer('/api/media/' + m.id, mode);
              else downloadMedia(m.id, m.name);
            });
            list.appendChild(row);
          });
        }
      }).catch(function (e) { toast(e.message, true); });
    }
    [['image', '图片'], ['file', '文件'], ['voice', '语音'], ['video', '视频']].forEach(function (pair) {
      var btn = ce('button', 'radio-opt' + (pair[0] === mode ? ' is-on' : ''), pair[1]);
      btn.addEventListener('click', function () {
        mode = pair[0];
        $$('.radio-opt', tabs).forEach(function (n) { n.className = 'radio-opt'; });
        btn.className = 'radio-opt is-on';
        render();
      });
      tabs.appendChild(btn);
    });
    body.appendChild(tabs);
    body.appendChild(list);
    openModal({ title: '群文件 / 群相册', body: body, wide: true });
    render();
  }

  function groupMemberAction(c, m, action, label) {
    api('/api/conversations/' + c.id + '/members/' + encodeURIComponent(m.id), {
      method: 'PATCH',
      body: { action: action }
    }).then(function () {
      toast(label);
      loadConversation(c.id);
      refreshConversations();
    }).catch(function (e) { toast(e.message, true); });
  }

  /* 群主管理管理员：一屏勾选，比逐个长按成员更好找 */
  function openAdminPicker(c) {
    var body = ce('div');
    body.appendChild(ce('div', 'field-hint',
      '管理员可以修改群资料、添加/移除普通成员、审批进群申请。'));
    var list = ce('div', 'result-list');
    body.appendChild(list);

    function render() {
      clear(list);
      (c.members || []).forEach(function (m) {
        if (m.role === 'owner') return;
        var row = ce('div', 'result');
        row.appendChild(userAvatar(m, 32));
        var main = ce('div', 'result-main');
        main.appendChild(ce('div', 'result-name', m.displayName));
        main.appendChild(ce('div', 'result-sub', m.role === 'admin' ? '管理员' : '普通成员'));
        row.appendChild(main);
        var btn = ce('button', 'btn btn-sm' + (m.role === 'admin' ? '' : ' btn-primary'),
          m.role === 'admin' ? '取消管理员' : '设为管理员');
        btn.addEventListener('click', function () {
          btn.disabled = true;
          var action = m.role === 'admin' ? 'demote' : 'promote';
          api('/api/conversations/' + c.id + '/members/' + encodeURIComponent(m.id), {
            method: 'PATCH',
            body: { action: action }
          }).then(function () {
            m.role = action === 'promote' ? 'admin' : 'member';
            toast(action === 'promote' ? '已设为管理员' : '已取消管理员');
            loadConversation(c.id);
            refreshConversations();
            render();
          }).catch(function (e) {
            btn.disabled = false;
            toast(e.message, true);
          });
        });
        row.appendChild(btn);
        list.appendChild(row);
      });
    }
    render();
    openModal({ title: '群管理员', body: body });
  }

  function removeGroupMember(c, m) {
    uiConfirm({ message: '把「' + m.displayName + '」移出群聊？', okText: '移出' }).then(function (ok) {
      if (!ok) return;
      api('/api/conversations/' + c.id + '/members/' + encodeURIComponent(m.id), { method: 'DELETE' })
        .then(function () {
          toast('已移出群聊');
          loadConversation(c.id);
          refreshConversations();
        }).catch(function (e) { toast(e.message, true); });
    });
  }

  function openMemberMenu(c, m, cell, x, y) {
    closeMenu();
    if (m.id === S.me.id) {
      openSettings('profile');
      return;
    }
    var menu = ce('div', 'msg-menu');
    function item(label, fn, danger) {
      var btn = ce('button', danger ? 'danger' : '', label);
      btn.addEventListener('click', function () { closeMenu(); fn(); });
      menu.appendChild(btn);
    }

    item('查看资料', function () { openUserProfile(m.id); });
    item('拍一拍', function () { pokeUser(m.id, m.displayName, c.id); });

    if (c.role === 'owner') {
      if (m.role === 'admin') {
        item('取消管理员', function () {
          groupMemberAction(c, m, 'demote', '已取消管理员');
        });
      } else if (m.role === 'member') {
        item('设为管理员', function () {
          groupMemberAction(c, m, 'promote', '已设为管理员');
        });
      }
      if (m.role !== 'owner') {
        item('转让群主', function () {
          uiConfirm({ message: '把群主转让给「' + m.displayName + '」？', okText: '转让' })
            .then(function (ok) {
              if (ok) groupMemberAction(c, m, 'transfer', '群主已转让');
            });
        });
      }
    }

    if ((c.role === 'owner' || c.role === 'admin') && m.role !== 'owner' &&
      !(c.role === 'admin' && m.role === 'admin')) {
      item('移出群聊', function () { removeGroupMember(c, m); }, true);
    }

    $('#menuRoot').appendChild(menu);
    var w = menu.offsetWidth || 160;
    var h = menu.offsetHeight || 160;
    var left = typeof x === 'number' ? x : cell.getBoundingClientRect().left;
    var top = typeof y === 'number' ? y : cell.getBoundingClientRect().bottom;
    menu.style.left = Math.max(8, Math.min(left, window.innerWidth - w - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(top, window.innerHeight - h - 8)) + 'px';
    S.menu = menu;
  }

  function dissolveGroup(c) {
    uiConfirm({
      message: '解散「' + (c.title || '该群聊') + '」？所有消息将删除，且无法恢复。',
      okText: '解散'
    }).then(function (ok) { if (ok) dissolveGroupNow(c); });
  }

  function dissolveGroupNow(c) {
    api('/api/conversations/' + c.id, { method: 'DELETE' }).then(function () {
      S.convs = S.convs.filter(function (x) { return x.id !== c.id; });
      S.activeId = '';
      S.conv = null;
      S.detail = null;
      $('#chatHead').hidden = true;
      $('#msgScroll').hidden = true;
      $('#composer').hidden = true;
      $('#chatEmpty').hidden = false;
      document.body.classList.remove('chat-open');
      renderConvs();
      toast('群聊已解散');
    }).catch(function (e) { toast(e.message, true); });
  }


/* ===== 15-chat-search.js ===== */
  /* ------------------------------ 聊天记录 -------------------------------- */
  // 输入框右侧的「时钟」按钮打开：搜索 + 全部 / 图片视频 / 表情 / 文件 / 链接 分类。
  // 列表按日期分组，点条目直接跳到会话里的那条消息。

  var HIST_TABS = [
    { id: 'all', label: '全部' },
    { id: 'media', label: '图片/视频' },
    { id: 'sticker', label: '表情' },
    { id: 'file', label: '文件' },
    { id: 'link', label: '链接' }
  ];

  function histTextPreview(m) {
    var text = String(m.body || '');
    if (m.kind === 'mix') {
      var parts = [];
      mixBlocks(m).forEach(function (b) {
        if (b && b.t === 'text' && b.v) parts.push(String(b.v));
      });
      text = parts.join('\n');
    }
    if (m.kind === 'contact') {
      try {
        var card = JSON.parse(m.body || '{}');
        return '[名片] ' + (card.displayName || '用户');
      } catch (e) {
        return '[名片]';
      }
    }
    return text;
  }

  function histBody(m) {
    var wrap = ce('div', 'hist-body');
    if (m.revokedAt) {
      wrap.appendChild(ce('div', 'hist-text is-muted', '消息已撤回'));
      return wrap;
    }
    if (m.kind === 'sticker') {
      if (m.media && m.media.id) {
        var st = ce('img', 'hist-sticker');
        st.src = '/api/media/' + m.media.id;
        st.alt = '表情';
        st.setAttribute('data-act', 'view');
        st.setAttribute('data-media-id', m.media.id);
        wrap.appendChild(st);
      } else {
        wrap.appendChild(ce('div', 'hist-sticker-emoji', m.body || '🙂'));
      }
      return wrap;
    }
    if (m.kind === 'image' || m.kind === 'mix' || m.kind === 'video') {
      // 混合消息里可能带表情：和图片一起展示
      if (m.kind === 'mix') {
        var mixedStickers = [];
        mixBlocks(m).forEach(function (b) {
          if (b && b.t === 'sticker') mixedStickers.push(b);
        });
        if (mixedStickers.length) {
          var srow = ce('div', 'hist-thumbs');
          mixedStickers.slice(0, 6).forEach(function (b) {
            if (b.id) {
              var si = ce('img', 'hist-sticker');
              si.src = '/api/media/' + b.id;
              si.alt = '表情';
              si.loading = 'lazy';
              srow.appendChild(si);
            } else if (b.v) {
              srow.appendChild(ce('span', 'hist-sticker-emoji', b.v));
            }
          });
          wrap.appendChild(srow);
        }
      }
      var ids = messageImageIds(m);
      if (ids.length) {
        var thumbs = ce('div', 'hist-thumbs');
        ids.slice(0, 4).forEach(function (id) {
          var img = ce('img', 'hist-thumb');
          img.src = '/api/media/' + id;
          img.alt = '图片';
          img.loading = 'lazy';
          img.setAttribute('data-act', 'view');
          img.setAttribute('data-media-id', id);
          thumbs.appendChild(img);
        });
        wrap.appendChild(thumbs);
        if (ids.length > 4) wrap.appendChild(ce('div', 'hist-text is-muted', '共 ' + ids.length + ' 张图片'));
      } else if (m.kind === 'video') {
        wrap.appendChild(ce('div', 'hist-text is-muted', '[视频]'));
      }
      var caption = histTextPreview(m);
      if (caption) wrap.appendChild(ce('div', 'hist-text', caption));
      return wrap;
    }
    if (m.kind === 'file') {
      var chip = ce('div', 'hist-file');
      chip.appendChild(icon('i-file'));
      chip.appendChild(ce('span', '', (m.media && m.media.name) || '文件'));
      wrap.appendChild(chip);
      if (m.body) wrap.appendChild(ce('div', 'hist-text', m.body));
      return wrap;
    }
    if (m.kind === 'voice') {
      wrap.appendChild(ce('div', 'hist-text is-muted', '[语音]'));
      if (m.body) wrap.appendChild(ce('div', 'hist-text', m.body));
      return wrap;
    }
    var text = histTextPreview(m);
    if (text) wrap.appendChild(ce('div', 'hist-text', text));
    return wrap;
  }

  function openChatHistory(focusSearch) {
    if (!S.activeId) { toast('先打开一个会话', true); return; }

    var convId = S.activeId;
    var state = { tab: 'all', q: '', before: 0, loading: false, done: false, timer: 0 };
    var body = ce('div', 'hist');
    var searchRow = ce('div', 'hist-search');
    searchRow.appendChild(icon('i-search'));
    var input = ce('input');
    input.placeholder = '搜索聊天记录';
    searchRow.appendChild(input);
    var reset = ce('button', 'hist-reset');
    reset.type = 'button';
    reset.title = '清空搜索';
    reset.appendChild(icon('i-close'));
    searchRow.appendChild(reset);
    body.appendChild(searchRow);

    var tabsRow = ce('div', 'hist-tabs');
    body.appendChild(tabsRow);

    var scroll = ce('div', 'hist-scroll');
    body.appendChild(scroll);

    var list = ce('div', 'hist-list');
    scroll.appendChild(list);

    var more = ce('button', 'btn btn-sm hist-more', '加载更多');
    more.hidden = true;
    body.appendChild(more);

    function setTab(id) {
      state.tab = id;
      $$('.hist-tab', tabsRow).forEach(function (n) {
        n.className = 'hist-tab' + (n.getAttribute('data-tab') === id ? ' is-on' : '');
      });
      load(true);
    }

    HIST_TABS.forEach(function (t) {
      var btn = ce('button', 'hist-tab' + (t.id === state.tab ? ' is-on' : ''), t.label);
      btn.type = 'button';
      btn.setAttribute('data-tab', t.id);
      btn.addEventListener('click', function () { setTab(t.id); });
      tabsRow.appendChild(btn);
    });

    function load(backToTop) {
      if (state.loading) return;
      state.loading = true;
      if (backToTop) {
        state.before = 0;
        state.done = false;
        clear(list);
        list.appendChild(ce('div', 'hist-hint', '加载中…'));
      }
      var url = '/api/conversations/' + convId + '/messages?type=' + encodeURIComponent(state.tab) + '&limit=30';
      if (state.q) url += '&q=' + encodeURIComponent(state.q);
      if (state.before) url += '&before=' + state.before;
      api(url).then(function (d) {
        state.loading = false;
        // 接口按时间正序返回，面板里最新的放最前面
        var items = (d.messages || []).slice().reverse();
        if (backToTop) clear(list);
        else {
          var hint = $('.hist-hint', list);
          if (hint) list.removeChild(hint);
        }
        if (!items.length && !list.children.length) {
          list.appendChild(ce('div', 'hist-hint', state.q ? '没有找到相关记录' : '这里还没有记录'));
        }
        var lastDay = '';
        if (!backToTop && list.lastChild && list.lastChild.getAttribute) {
          // 继续加载时沿用上一批的最后一天，避免重复日期头
          lastDay = list.getAttribute('data-last-day') || '';
        }
        items.forEach(function (m) {
          var day = fmtDay(m.createdAt);
          if (day !== lastDay) {
            list.appendChild(ce('div', 'hist-day', day));
            lastDay = day;
          }
          var row = ce('button', 'hist-item');
          row.type = 'button';
          row.appendChild(userAvatar(m.sender || {}, 34));
          var main = ce('div', 'hist-main');
          var head = ce('div', 'hist-head');
          head.appendChild(ce('span', 'hist-name', (m.sender && m.sender.displayName) || ''));
          head.appendChild(ce('span', 'hist-time', fmtClock(m.createdAt)));
          main.appendChild(head);
          main.appendChild(histBody(m));
          row.appendChild(main);
          row.addEventListener('click', function () {
            closeModal();
            jumpToMessage(m.seq);
          });
          list.appendChild(row);
        });
        list.setAttribute('data-last-day', lastDay);
        // 下次「加载更多」从这批里最旧的一条继续往前翻，否则会重复拿到同一页
        state.before = items.length ? (items[items.length - 1].seq || 0) : state.before;
        state.done = !d.hasMore || !items.length;
        more.hidden = state.done;
        scroll.scrollTop = backToTop ? 0 : scroll.scrollTop;
      }).catch(function (e) {
        state.loading = false;
        if (backToTop) clear(list);
        list.appendChild(ce('div', 'hist-hint', e.message));
      });
    }

    input.addEventListener('input', function () {
      clearTimeout(state.timer);
      state.timer = setTimeout(function () {
        state.q = input.value.trim();
        load(true);
      }, 300);
    });
    reset.addEventListener('click', function () {
      input.value = '';
      state.q = '';
      load(true);
    });
    more.addEventListener('click', function () { load(false); });
    searchRow.addEventListener('click', function () { input.focus(); });

    var modal = openModal({
      title: (S.conv && (S.conv.title || S.conv.name)) || '聊天记录',
      body: body
    });
    modal.className = 'modal hist-modal';
    load(true);
    if (focusSearch) {
      try { input.focus(); } catch (e) { /* 忽略 */ }
    }
  }

  // 会话头部的搜索按钮也用这个面板
  function openSearchMessages() {
    openChatHistory(true);
  }

  function flashMessage(seq) {
    var i;
    for (i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].seq === seq) break;
    }
    if (i >= S.msgs.length) return;
    var node = document.querySelector('.msg[data-id="' + S.msgs[i].id + '"]');
    if (!node) return;
    node.scrollIntoView({ block: 'center' });
    node.style.transition = 'background 0.2s';
    node.style.background = 'var(--brand-soft)';
    setTimeout(function () { node.style.background = ''; }, 1400);
  }

  function jumpToMessage(seq) {
    if (!S.activeId || !seq) return;
    var convId = S.activeId;
    var inWindow = false;
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].seq === seq) { inWindow = true; break; }
    }

    // 目标之后的消息总是补拉一次：以前跳转只取 before，窗口会被截到目标为止，
    // 之后再点同一条引用就只剩「之前的消息」。
    var afterPromise = api('/api/conversations/' + convId + '/messages?after=' + seq + '&limit=60');
    var beforePromise = inWindow ? Promise.resolve(null)
      : api('/api/conversations/' + convId + '/messages?before=' + (seq + 1) + '&limit=60');

    Promise.all([afterPromise, beforePromise]).then(function (res) {
      if (S.activeId !== convId) return;
      var older = res[1] ? (res[1].messages || []).slice().reverse() : []; // 接口倒序 → 正序
      var newer = res[0].messages || [];                                  // after 本来就是正序

      var map = {};
      function add(m) {
        if (!m || S.hidden[m.id] || map[m.id]) return;
        map[m.id] = m;
      }
      older.forEach(add);
      S.msgs.forEach(add);
      newer.forEach(add);

      S.msgs = Object.keys(map).map(function (id) { return map[id]; })
        .sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
      S.msgIds = {};
      S.msgs.forEach(function (m) { S.msgIds[m.id] = true; });
      if (res[1]) S.hasMore = !!res[1].hasMore;
      S.firstSeq = S.msgs.length ? (S.msgs[0].seq || 0) : 0;
      S.lastSeq = S.msgs.length ? S.msgs[S.msgs.length - 1].seq : 0;
      $('#loadMoreBtn').hidden = !S.hasMore;
      renderMessages();
      flashMessage(seq);
      saveActiveCache();
    }).catch(function (e) { toast(e.message, true); });
  }

/* ===== 16-events.js ===== */
  /* -------------------------------- 事件绑定 ------------------------------- */

  function bindEvents() {
    $('#authTabs').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-auth-tab]') : null;
      if (btn) setAuthTab(btn.getAttribute('data-auth-tab'));
    });

    $('#authSwitch').addEventListener('click', function () {
      setAuthTab($('#loginForm').hidden ? 'login' : 'register');
    });

    $('#loginForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var form = e.target;
      var err = $('#loginErr');
      err.textContent = '';
      var identifier = form.identifier.value.replace(/^\s+|\s+$/g, '');
      var password = form.password.value;
      if (!identifier) {
        err.textContent = '请输入邮箱或数字 ID';
        form.identifier.focus();
        return;
      }
      if (!password) {
        err.textContent = '请输入密码';
        form.password.focus();
        return;
      }
      var btn = $('#loginBtn');
      btn.disabled = true;
      authRequest('/api/auth/login', {
        identifier: identifier,
        password: password
      }).then(function (d) {
        startApp(d);
      }).catch(function (ex) {
        err.textContent = ex.message;
      }).then(function () { btn.disabled = false; });
    });

    $('#registerForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var form = e.target;
      var err = $('#regErr');
      err.textContent = '';
      var email = form.email.value.replace(/^\s+|\s+$/g, '').toLowerCase();
      var username = form.username.value.replace(/^\s+|\s+$/g, '').toLowerCase();
      var password = form.password.value;
      var invite = form.invite.value.replace(/^\s+|\s+$/g, '').toLowerCase();
      var needInvite = !S.bootstrapped && S.registration === 'invite';

      var msg = '';
      if (email.length > 64 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) msg = '请输入有效的邮箱地址（最多 64 位）';
      else if (!/^[\u4e00-\u9fa5a-zA-Z0-9_]{1,32}$/.test(username)) msg = '用户名需为 1-32 位中文、字母、数字或下划线';
      else if (password.length < 8 || password.length > 32) msg = '密码需为 8-32 位，可使用特殊字符';
      else if (needInvite && !invite) msg = '请填写邀请码';
      else if (needInvite && !/^[a-z0-9]{8}$/.test(invite)) msg = '邀请码为 8 位字母或数字';

      if (msg) {
        err.textContent = msg;
        if (msg.indexOf('邮箱') >= 0) form.email.focus();
        else if (msg.indexOf('用户名') === 0) form.username.focus();
        else if (msg.indexOf('密码') === 0) form.password.focus();
        else form.invite.focus();
        return;
      }

      var btn = $('#regBtn');
      btn.disabled = true;
      authRequest('/api/auth/register', {
        invite: invite,
        email: email,
        username: username,
        password: password
      }).then(function (d) {
        startApp(d);
      }).catch(function (ex) {
        err.textContent = ex.message;
      }).then(function () { btn.disabled = false; });
    });

    $('#railMe').addEventListener('click', function () { openSettings('profile'); });

    $$('.rail-tab[data-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var tab = btn.getAttribute('data-tab');
        if (tab === 'settings') { openSettings(); return; }
        // 联系人、发现都有自己的路由，消息回根地址：浏览器返回、手机返回键都能回到上一页
        var path = tab === 'contacts' ? '/contacts' : (tab === 'discover' ? '/discover' : '/');
        S.jumpBack = '';
        if (currentPath() === path) {
          setTab(tab);
          return;
        }
        go(path);
      });
    });

    $('#themeBtn').addEventListener('click', toggleTheme);
    $('#newBtn').addEventListener('click', function (e) {
      e.stopPropagation();
      openPlusMenu(this);
    });
    $('#backBtn').addEventListener('click', closeConv);
    $('#asideBtn').addEventListener('click', function () {
      var aside = $('#aside');
      aside.classList.toggle('is-hidden');
      renderAside();
    });

    $('#searchInput').addEventListener('input', function (e) {
      S.listQuery = e.target.value;
      clearTimeout(S.searchTimer);
      if (S.tab === 'contacts') {
        S.searchTimer = setTimeout(function () { searchUsers(S.listQuery); }, 280);
      } else if (S.tab === 'discover') {
        S.searchTimer = setTimeout(function () { discoverSearch(S.listQuery); }, 280);
      } else {
        renderConvs();
      }
    });


    // 左侧栏：记录 / 朋友圈 / 邮箱（真实路由页面）
    var archiveTab = $('#archiveTab');
    if (archiveTab) archiveTab.addEventListener('click', function () { go('/archive'); });
    var momentsTab = $('#momentsTab');
    if (momentsTab) momentsTab.addEventListener('click', function () { go('/moments'); });
    var mailTab = $('#mailTab');
    if (mailTab) mailTab.addEventListener('click', function () { go('/mail'); });
    startMailPolling();
    startRouter();

    var input = $('#input');
    input.addEventListener('input', function () {
      // 用户把输入框里的附件缩略图 / 表情删掉时，待发送列表同步移除
      syncAttachments();
      syncPendingStickers();
      composerChanged();
      sendTyping();
      updateMentionPop();
    });
    input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.isComposing) return;
      // 纯触屏设备的回车键是换行：Enter 直接发送太容易误触，发送交给右侧按钮
      if (e.shiftKey || isTouchOnly()) {
        e.preventDefault();
        insertComposerBreak();
        return;
      }
      e.preventDefault();
      sendCurrent();
    });
    // 粘贴统一自己处理：纯文本直接插入，图片变成行内缩略图，
    // 顺带挡掉外部富文本（网页、Word 的样式会污染输入框）。
    input.addEventListener('paste', function (e) {
      var cd = e.clipboardData;
      if (!cd) return;
      e.preventDefault();
      var items = cd.items || [];
      var imageFiles = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var picked = items[i].getAsFile();
          if (picked) imageFiles.push(picked);
        }
      }
      var plain = cd.getData ? cd.getData('text/plain') : '';
      if (plain) {
        insertTextAtCaret(plain.replace(/\r\n?/g, '\n'));
        composerChanged();
      }
      // 单张模式只保留第一张；多图/混合依次插成多个缩略图，不再互相替换
      if ((S.imgMode || 'single') === 'single') imageFiles = imageFiles.slice(0, 1);
      imageFiles.forEach(prepareAttachment);
    });
    input.addEventListener('drop', function (e) {
      e.preventDefault();
      var dt = e.dataTransfer;
      if (!dt) return;
      var files = dt.files;
      if (files && files.length) {
        var list = Array.prototype.slice.call(files);
        if ((S.imgMode || 'single') === 'single') list = list.slice(0, 1);
        list.forEach(prepareAttachment);
        return;
      }
      var text = dt.getData ? dt.getData('text/plain') : '';
      if (text) {
        insertTextAtCaret(text);
        composerChanged();
      }
    });

    $('#sendBtn').addEventListener('click', sendCurrent);
    // 表情、贴纸、表情包合并成一个入口，面板里用底栏切换
    $('#emojiBtn').addEventListener('click', openStickerPicker);
    var cardBtn = $('#cardBtn');
    if (cardBtn) cardBtn.addEventListener('click', openCardPicker);
    $('#multiForward').addEventListener('click', openMultiForward);
    $('#multiRevoke').addEventListener('click', multiRevoke);
    $('#multiDelete').addEventListener('click', multiDelete);
    $('#multiCancel').addEventListener('click', exitMultiSelect);
    // 主按钮直接按当前方式选图，旁边的小箭头才是切换发送方式
    $('#imgBtn').addEventListener('click', function () {
      var pop = $('#imgModePop');
      if (pop) pop.hidden = true;
      var imgInput = $('#imgInput');
      if (!imgInput) return;
      imgInput.multiple = (S.imgMode || 'single') !== 'single';
      imgInput.click();
    });
    // 记住的发送方式是多图/混合时，刷新后文件选择框也要允许一次选多张
    var imgInputInit = $('#imgInput');
    if (imgInputInit) imgInputInit.multiple = (S.imgMode || 'single') !== 'single';
    $('#imgModeBtn').addEventListener('click', function (e) {
      e.stopPropagation();
      toggleImgModePop();
    });
    $('#fileBtn').addEventListener('click', function () { $('#fileInput').click(); });
    var attachCancel = $('#attachCancel');
    if (attachCancel) {
      attachCancel.addEventListener('click', function () {
        clearAttachment();
        composerChanged();
      });
    }
    $('#replyClose').addEventListener('click', function () { setReply(null); });
    var micBtn = $('#micBtn');
    if (micBtn) micBtn.addEventListener('click', toggleVoiceRecord);
    var historyBtn = $('#historyBtn');
    if (historyBtn) historyBtn.addEventListener('click', function () { openChatHistory(false); });
    // 弹出层里的按钮不抢焦点，否则输入框光标会丢
    $('#mentionPop').addEventListener('mousedown', function (e) { e.preventDefault(); });
    var stickerPop = $('#stickerPop');
    if (stickerPop) stickerPop.addEventListener('mousedown', function (e) { e.preventDefault(); });
    var toBottom = $('#scrollBottomBtn');
    if (toBottom) toBottom.addEventListener('click', scrollBottomNow);
    var toTop = $('#scrollTopBtn');
    if (toTop) toTop.addEventListener('click', scrollTopNow);
    var recordCancel = $('#recordCancel');
    if (recordCancel) recordCancel.addEventListener('click', function () { stopVoiceRecord(false); });
    var recordSend = $('#recordSend');
    if (recordSend) recordSend.addEventListener('click', function () { stopVoiceRecord(true); });

    $('#loadMoreBtn').addEventListener('click', function () {
      if (!S.activeId || !S.msgs.length) return;
      loadMessages(S.activeId, S.msgs[0].seq);
    });

    $('#imgInput').addEventListener('change', function (e) {
      var files = e.target.files ? Array.prototype.slice.call(e.target.files) : [];
      e.target.value = '';
      if ((S.imgMode || 'single') === 'single') files = files.slice(0, 1);
      files.forEach(prepareAttachment);
    });
    $('#fileInput').addEventListener('change', function (e) {
      var files = e.target.files ? Array.prototype.slice.call(e.target.files) : [];
      e.target.value = '';
      if ((S.imgMode || 'single') === 'single') files = files.slice(0, 1);
      files.forEach(prepareAttachment);
    });
    updateImgModeLabel();
    var imgInputEl = $('#imgInput');
    if (imgInputEl) imgInputEl.multiple = (S.imgMode || 'single') !== 'single';

    $('#msgInner').addEventListener('click', function (e) {
      if (!S.selectMode) return;
      var row = e.target.closest ? e.target.closest('.msg') : null;
      if (!row) return;
      var id = row.getAttribute('data-id');
      var m = null;
      for (var i = 0; i < S.msgs.length; i++) {
        if (S.msgs[i].id === id) { m = S.msgs[i]; break; }
      }
      if (!m) return;
      e.preventDefault();
      e.stopPropagation();
      toggleSelect(m);
    }, true);

    // 点一下头像看资料，双击头像拍一拍（触屏上没有悬停，延迟 240ms 区分两者）
    var avatarTapTimer = 0;
    var avatarTapUid = '';
    $('#msgInner').addEventListener('click', function (e) {
      var av = e.target.closest ? e.target.closest('.msg-avatar') : null;
      if (!av) return;
      var uid = av.getAttribute('data-uid');
      if (!uid) return;
      e.preventDefault();
      e.stopPropagation();
      if (avatarTapTimer && avatarTapUid === uid) {
        clearTimeout(avatarTapTimer);
        avatarTapTimer = 0;
        avatarTapUid = '';
        pokeUser(uid, '', S.activeId);
        return;
      }
      avatarTapUid = uid;
      avatarTapTimer = setTimeout(function () {
        avatarTapTimer = 0;
        avatarTapUid = '';
        openUserProfile(uid);
      }, 240);
    });

    $('#msgInner').addEventListener('click', function (e) {
      var target = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!target) return;
      var act = target.getAttribute('data-act');
      if (act === 'view') {
        // 翻页范围是整个会话里的所有图片，按消息先后排列
        var imageId = target.getAttribute('data-media-id') || '';
        if (imageId) {
          openConversationViewer(imageId);
          return;
        }
        openViewer(target.src);
        return;
      }
      if (act === 'download') {
        downloadMedia(target.getAttribute('data-media'), target.getAttribute('data-name'));
        return;
      }
      if (act === 'file') {
        var fileId = target.getAttribute('data-media-id') || '';
        var fileMedia = findMediaById(fileId);
        if (fileMedia) openFileViewer(fileMedia);
        return;
      }
      if (act === 'react') {
        toggleReaction(target.getAttribute('data-id'), target.getAttribute('data-emoji'));
        return;
      }
      if (act === 'profile') {
        var uid = target.getAttribute('data-uid');
        if (uid) openUserProfile(uid);
        return;
      }
      if (act === 'menu') {
        var menuRow = target.closest ? target.closest('.msg') : null;
        var menuId = target.getAttribute('data-id') || (menuRow && menuRow.getAttribute('data-id'));
        var menuMsg = null;
        for (var mi = 0; mi < S.msgs.length; mi++) {
          if (menuId && S.msgs[mi].id === menuId) { menuMsg = S.msgs[mi]; break; }
        }
        if (menuMsg) {
          e.preventDefault();
          e.stopPropagation();
          openMenu(menuMsg, target);
        }
        return;
      }
    });

    var lastTouchAt = 0;
    $('#msgInner').addEventListener('contextmenu', function (e) {
      var row = e.target.closest ? e.target.closest('.msg') : null;
      if (!row) return;
      // 手机长按消息时系统会弹「复制 / 全选」原生菜单，和自定义菜单打架；
      // 触摸产生的 contextmenu 一律吞掉，交给 bindLongPress 弹应用内菜单。
      if (e.button !== 2 || Date.now() - lastTouchAt < 1200 ||
        (e.pointerType && e.pointerType !== 'mouse')) {
        e.preventDefault();
        return;
      }
      // 只有真的点在消息本体（气泡 / 头像 / 表情回应 / 昵称）上才弹出菜单，
      // 点在整行空白处不应该有反应。
      var hit = e.target.closest
        ? e.target.closest('.bubble, .msg-avatar, .reactions, .msg-name')
        : null;
      if (!hit || !row.contains(hit)) return;
      var id = row.getAttribute('data-id');
      var m = null;
      for (var i = 0; i < S.msgs.length; i++) {
        if (id && S.msgs[i].id === id) { m = S.msgs[i]; break; }
      }
      if (!m) return;
      e.preventDefault();
      openMenu(m, null, e.clientX, e.clientY);
    });

    // 移动端长按消息打开操作菜单
    var msgInner = $('#msgInner');
    msgInner.addEventListener('touchstart', function () {
      lastTouchAt = Date.now();
    }, { passive: true });
    bindLongPress(msgInner, function (pt, target) {
      var row = target && target.closest ? target.closest('.msg') : null;
      if (!row) return;
      var id = row.getAttribute('data-id');
      var m = null;
      for (var i = 0; i < S.msgs.length; i++) {
        if (id && S.msgs[i].id === id) { m = S.msgs[i]; break; }
      }
      if (!m) return;
      openMenu(m, row.querySelector('.bubble') || row, pt.x, pt.y);
    }, 480);

    // 长按刚触发时，浏览器可能还会补一个 click（打开图片 / 会话 / 资料卡）。
    // 用一次性的捕获拦截吞掉它；任何新的 pointerdown 都会解除，不影响随后点菜单。
    document.addEventListener('click', function (e) {
      if (!S.longPressAt || Date.now() - S.longPressAt > 800) return;
      S.longPressAt = 0;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    document.addEventListener('pointerdown', function () {
      S.longPressAt = 0;
    }, true);
    // 部分浏览器没有 Pointer Events：新的触摸一定代表用户开始了下一次操作
    document.addEventListener('touchstart', function () {
      S.longPressAt = 0;
    }, { capture: true, passive: true });

    // 任何左键/触摸按下都立即收起残留菜单（点击菜单内部除外）
    document.addEventListener('pointerdown', function (e) {
      if (!S.menu || (typeof e.button === 'number' && e.button !== 0)) return;
      var root = $('#menuRoot');
      if (root && !root.contains(e.target)) closeMenu();
    }, true);
    $('#msgScroll').addEventListener('scroll', function () {
      if (S.menu) closeMenu();
      updateScrollBtn();
    }, { passive: true });

    // 拖拽上传
    var scroll = $('#msgScroll');
    var dragDepth = 0;
    scroll.addEventListener('dragenter', function (e) {
      e.preventDefault();
      dragDepth++;
      $('#dropHint').hidden = false;
    });
    scroll.addEventListener('dragover', function (e) {
      e.preventDefault();
    });
    scroll.addEventListener('dragleave', function (e) {
      e.preventDefault();
      dragDepth--;
      if (dragDepth <= 0) { dragDepth = 0; $('#dropHint').hidden = true; }
    });
    scroll.addEventListener('drop', function (e) {
      e.preventDefault();
      dragDepth = 0;
      $('#dropHint').hidden = true;
      var files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      Array.prototype.slice.call(files).forEach(prepareAttachment);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      // 先关掉浮层（下拉 / 菜单 / 看图），最后才离开页面
      if (S.pop) { closePop(); return; }
      if ($('#panelRoot')) { /* 兼容老节点，忽略 */ }
      if (S.panel) { go(S.panel.back || '/', true); return; }
      var spop = $('#stickerPop');
      if (spop && !spop.hidden) { spop.hidden = true; return; }
      if (S.menu) { closeMenu(); return; }
      if ($('#viewerRoot').firstChild) { clear($('#viewerRoot')); return; }
      if (S.modal) closeModal();
    });

    // 手机上软键盘会压缩可视高度：整体高度跟着 visualViewport 走，
    // 否则输入框和发送键会被键盘挡住
    function syncAppHeight() {
      var vv = window.visualViewport;
      var h = (vv && vv.height) || window.innerHeight || 0;
      var top = (vv && vv.offsetTop) || 0;
      if (h) document.documentElement.style.setProperty('--app-h', Math.round(h) + 'px');
      document.documentElement.style.setProperty('--app-top', Math.round(top) + 'px');
      // iOS 弹出键盘会把布局视口往上顶，fixed 的 .app 可能整块被推出屏幕变成白屏：
      // 把页面滚回顶部，再用 --app-top 跟可视区域对齐。
      if (window.scrollY || window.pageYOffset || document.documentElement.scrollTop) window.scrollTo(0, 0);
      var active = document.activeElement;
      if (active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) {
        setTimeout(function () {
          try { active.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* 忽略 */ }
        }, 60);
      }
    }
    syncAppHeight();
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncAppHeight);
      window.visualViewport.addEventListener('scroll', syncAppHeight);
    }
    window.addEventListener('resize', syncAppHeight);

    window.addEventListener('resize', function () {
      if (window.innerWidth > 760) document.body.classList.remove('chat-open');
      updateComposerHint();
      updateScrollBtn();
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden || !S.me) return;
      refreshConversations();
      pollMailUnread(false);
      loadFriends();
      if (S.activeId && !S.wsOpen) connectWS(S.activeId);
    });

    // 按下空白处就收起锚定下拉（点锚点本身留给 click 去做「再点一次收起」）
    document.addEventListener('mousedown', function (e) {
      if (!S.pop) return;
      if (S.pop.contains(e.target)) return;
      if (S.popAnchor && S.popAnchor.contains && S.popAnchor.contains(e.target)) return;
      closePop();
    });

    // 捕获阶段先记下这次点击是不是发生在浮层里：弹窗 / 下拉的按钮点完会立刻
    // 把自己从 DOM 移除，冒泡到 document 时已经找不到祖先节点。
    var clickInOverlay = false;
    document.addEventListener('click', function (e) {
      clickInOverlay = !!(e.target && e.target.closest &&
        e.target.closest('#modalRoot, #popRoot, #menuRoot, #viewerRoot, #stickerPop, #toast'));
    }, true);

    document.addEventListener('click', function (e) {
      var stickerPopEl = $('#stickerPop');
      if (stickerPopEl && !stickerPopEl.hidden && !stickerPopEl.contains(e.target) &&
        !(e.target.closest && e.target.closest('#emojiBtn'))) {
        stickerPopEl.hidden = true;
      }
      var modePop = $('#imgModePop');
      if (modePop && !modePop.hidden && !modePop.contains(e.target) &&
        !(e.target.closest && (e.target.closest('#imgModeBtn') || e.target.closest('#imgBtn')))) {
        modePop.hidden = true;
      }
      if (S.menu) {
        var menuRoot = $('#menuRoot');
        if (!menuRoot.contains(e.target)) closeMenu();
      }
      // 点空白处收起锚定下拉（刚弹出的一瞬间忽略，避免自己把自己关掉）
      if (S.pop && Date.now() - (S.popAt || 0) > 60 &&
        !S.pop.contains(e.target) &&
        !(S.popAnchor && S.popAnchor.contains && S.popAnchor.contains(e.target))) {
        closePop();
      }
      var aside = $('#aside');
      if (!aside || aside.classList.contains('is-hidden')) return;
      if (window.innerWidth > 1180) return;
      if (aside.contains(e.target)) return;
      if (e.target.closest && e.target.closest('#asideBtn')) return;
      // 弹窗 / 下拉 / 消息菜单 / 看图 / 表情面板都在 aside 外面，
      // 之前点这些浮层会被当成「点击空白处」把群聊信息一起关掉。
      if (S.modal || S.pop || S.menu || clickInOverlay) return;
      aside.classList.add('is-hidden');
    });
  }

  /* --------------------------- 图片发送方式选择 ---------------------------- */

  var IMG_MODES = [
    { id: 'single', name: '单张', desc: '预览在输入框上方，一次一张' },
    { id: 'grid', name: '多图', desc: '多张合成一条，左右滑动查看' },
    { id: 'mixed', name: '混合', desc: '图片和文字按顺序排进同一条消息' }
  ];

  function imgModeName(mode) {
    for (var i = 0; i < IMG_MODES.length; i++) {
      if (IMG_MODES[i].id === mode) return IMG_MODES[i].name;
    }
    return '单张';
  }

  function updateImgModeLabel() {
    var btn = $('#imgBtn');
    if (btn) btn.title = '发送图片（' + imgModeName(S.imgMode || 'single') + '）';
    var caret = $('#imgModeBtn');
    if (caret) caret.title = '发送方式：' + imgModeName(S.imgMode || 'single');
  }

  function toggleImgModePop() {
    var pop = $('#imgModePop');
    if (!pop) return;
    if (!pop.hidden) { pop.hidden = true; return; }
    // 菜单贴着图片按钮旁边的小箭头弹出
    var caret = $('#imgModeBtn');
    var box = $('.composer-box');
    if (caret && box) {
      var cr = caret.getBoundingClientRect();
      var br = box.getBoundingClientRect();
      pop.style.left = Math.max(6, Math.round(cr.left - br.left - 10)) + 'px';
    }
    clear(pop);
    IMG_MODES.forEach(function (mode) {
      var btn = ce('button', 'mode-item' + (S.imgMode === mode.id ? ' is-on' : ''));
      btn.type = 'button';
      btn.appendChild(ce('span', 'mode-name', mode.name));
      btn.appendChild(ce('span', 'mode-desc', mode.desc));
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        pop.hidden = true;
        // 只切换发送方式，不弹文件选择，避免打断原来的发送流程
        setImgMode(mode.id);
      });
      pop.appendChild(btn);
    });
    pop.hidden = false;
  }

/* ===== 16a-panels.js ===== */
  /* ----------------------------- 页面容器（路由） ----------------------------- */

  // 页面模式：聊天列表 + 会话区隐藏，右侧换成整页内容
  function pageMode(on) {
    var app = $('#appView');
    if (app) app.classList.toggle('is-page', !!on);
    var host = $('#pageHost');
    if (host) host.hidden = !on;
    // 手机上聊天页会占满整屏（chat-open），切到记录/朋友圈等整页时要把导轨放回来
    if (on) document.body.classList.remove('chat-open');
  }

  function closePanel(silent) {
    var prev = S.panel;
    var host = $('#pageHost');
    if (host) clear(host);
    S.panel = null;
    closePop();
    if (!silent && prev && prev.onClose) prev.onClose();
  }

  /**
   * 整页界面（真实路由）：记录 / 朋友圈 / 邮箱 / 发表动态 / 写笔记
   * opts: title / subtitle / className / headRight(节点) / actions([{icon,title,onClick}]) / back(返回路径)
   */
  function openPanel(opts) {
    closePanel(true);
    pageMode(true);
    var host = $('#pageHost');
    var page = ce('section', 'page' + (opts.className ? ' ' + opts.className : ''));
    var head = ce('header', 'panel-head page-head');

    var backPath = opts.back || S.panelBack || '/';
    var back = ce('button', 'icon-btn panel-back');
    back.title = '返回';
    back.setAttribute('aria-label', '返回');
    back.appendChild(icon('i-back'));
    back.addEventListener('click', function () { go(backPath, true); });
    head.appendChild(back);

    var titleBox = ce('div', 'panel-titlebox');
    titleBox.appendChild(ce('h2', 'panel-title', opts.title || ''));
    if (opts.subtitle) titleBox.appendChild(ce('div', 'panel-sub', opts.subtitle));
    head.appendChild(titleBox);
    head.appendChild(ce('div', 'panel-grow'));
    (opts.actions || []).forEach(function (a) {
      var btn = ce('button', 'icon-btn panel-action');
      btn.title = a.title || '';
      btn.appendChild(icon(a.icon));
      btn.addEventListener('click', a.onClick);
      head.appendChild(btn);
    });
    if (opts.headRight) head.appendChild(opts.headRight);

    var body = ce('div', 'panel-body page-body');
    page.appendChild(head);
    page.appendChild(body);
    host.appendChild(page);
    S.panel = { el: page, head: head, body: body, back: backPath, onClose: opts.onClose };
    return body;
  }

  /* 锚定下拉菜单：贴着某个按钮弹出，点外面自动收起 */
  function closePop() {
    var root = $('#popRoot');
    if (root) clear(root);
    S.pop = null;
    S.popAnchor = null;
    S.popAt = 0;
  }

  function openPop(anchor, items, opts) {
    // 同一个按钮再点一次 = 收起
    if (anchor && S.pop && S.popAnchor === anchor) {
      closePop();
      return;
    }
    closePop();
    S.popAnchor = anchor || null;
    var o = opts || {};
    var root = $('#popRoot');
    if (!root) {
      root = ce('div');
      root.id = 'popRoot';
      document.body.appendChild(root);
    }
    var menu = ce('div', 'pop-menu' + (o.select ? ' is-select' : ''));
    (items || []).forEach(function (it) {
      if (it === '-') {
        menu.appendChild(ce('div', 'pop-sep'));
        return;
      }
      if (it.text) {
        menu.appendChild(ce('div', 'pop-text', it.text));
        return;
      }
      if (it.headerNode) {
        menu.appendChild(it.headerNode);
        return;
      }
      if (it.header) {
        var h = ce('div', 'pop-header');
        if (it.avatar) h.appendChild(it.avatar);
        var ht = ce('div', 'pop-header-text');
        ht.appendChild(ce('b', '', it.header));
        if (it.sub) ht.appendChild(ce('span', '', it.sub));
        h.appendChild(ht);
        menu.appendChild(h);
        return;
      }
      var btn = ce('button', 'pop-item' + (it.danger ? ' is-danger' : '') +
        (it.checked ? ' is-checked' : ''));
      if (it.icon) btn.appendChild(icon(it.icon));
      var label = ce('span', '', it.label);
      btn.appendChild(label);
      if (it.checked) btn.appendChild(icon('i-check'));
      // 按下就收起，手感更直接；点击再执行动作
      btn.addEventListener('mousedown', function (e) { e.stopPropagation(); });
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        closePop();
        if (it.onClick) it.onClick();
      });
      menu.appendChild(btn);
    });
    root.appendChild(menu);

    var r = anchor.getBoundingClientRect();
    // 选择器样式：宽度跟随锚点（整行），看起来像 QQ 的下拉
    if (o.width === 'anchor') {
      menu.style.width = Math.max(140, Math.round(r.width)) + 'px';
      menu.style.minWidth = '0';
    }
    var mw = menu.offsetWidth;
    var mh = menu.offsetHeight;
    var left = o.align === 'right' ? r.right - mw : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
    var top = o.above ? (r.top - mh - 8) : (r.bottom + 6);
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 8);
    if (top < 8) top = 8;
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    S.pop = menu;
    S.popAt = Date.now();
  }

  /* --------------------------------- 记录 ---------------------------------- */

  var ARC_TABS = [
    { id: 'all', name: '全部', icon: 'i-grid' },
    { id: 'chat', name: '聊天记录', icon: 'i-chat' },
    { id: 'media', name: '图片与视频', icon: 'i-image' },
    { id: 'file', name: '文件', icon: 'i-file' },
    { id: 'link', name: '链接', icon: 'i-link' },
    { id: 'note', name: '笔记', icon: 'i-note' },
    { id: 'fav', name: '收藏', icon: 'i-star' },
    { id: 'other', name: '其他', icon: 'i-more' }
  ];

  function panelTimeText(ts) {
    if (!ts) return '';
    var d = new Date(ts * 1000);
    var n = new Date();
    if (sameDay(d, n)) return fmtClock(ts);
    var y = new Date(n.getTime() - 86400000);
    if (sameDay(d, y)) return '昨天';
    if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '-' + pad2(d.getDate());
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  /** 跳到某条消息：打开会话后等它渲染出来再滚动高亮 */
  function gotoMessage(convId, seq) {
    if (!convId) return;
    // 记录是独立页面：用 pushState 进聊天，浏览器返回可以直接回记录；
    // 同时记住来源，聊天页头部的返回键也回记录而不是会话列表。
    var from = currentPath();
    S.jumpBack = from !== '/' ? from : '';
    if (from !== '/') go('/');
    closePanel(true);
    if (S.activeId !== convId) openConv(convId);
    var tries = 0;
    function seek() {
      tries++;
      var node = seq ? document.querySelector('.msg[data-seq="' + seq + '"]') : null;
      if (node) {
        node.scrollIntoView({ block: 'center' });
        node.classList.add('msg-flash');
        setTimeout(function () { node.classList.remove('msg-flash'); }, 1600);
        return;
      }
      if (tries < 30) setTimeout(seek, 200);
      else toast('这条消息在更早的记录里，先点「加载更早的消息」');
    }
    setTimeout(seek, 300);
  }

  function arcTitle(item) {
    if (item.type === 'note') return item.title || '新笔记';
    if (item.kind === 'image') return item.body || '[图片]';
    if (item.kind === 'video') return item.body || '[视频]';
    if (item.kind === 'file') return (item.mediaName || '[文件]') + (item.body ? ' ' + item.body : '');
    if (item.kind === 'voice') return '[语音]' + (item.body ? ' ' + item.body : '');
    if (item.kind === 'sticker') return item.body || '[贴纸]';
    if (item.kind === 'contact') return '[个人名片]';
    if (item.kind === 'mix') {
      var parts = [];
      try {
        var blocks = JSON.parse(item.body || '[]');
        if (Array.isArray(blocks)) {
          blocks.forEach(function (b) {
            if (b && b.t === 'text' && b.v) parts.push(String(b.v).replace(/\s+/g, ' ').trim());
          });
        }
      } catch (e) { /* 忽略 */ }
      return '[图文] ' + (parts.join(' ').trim() || '图片');
    }
    return item.body || '（无内容）';
  }

  function arcSub(item) {
    if (item.type === 'note') {
      if (item.summary) return item.summary;
      return item.updatedAt ? '笔记 · 已编辑' : '笔记';
    }
    var mine = item.senderId && S.me && item.senderId === S.me.id;
    return (item.convTitle || '会话') + (mine ? '' : ' · ' + (item.senderName || ''));
  }

  function openArchive() {
    var body = openPanel({ title: '记录', subtitle: '聊天内容与笔记都在这里', back: '/' });
    var wrap = ce('div', 'arc');
    var nav = ce('aside', 'arc-nav');
    var main = ce('div', 'arc-main');
    var list = ce('div', 'arc-list');
    wrap.appendChild(nav);
    wrap.appendChild(main);
    body.appendChild(wrap);

    var state = { q: '', before: 0, done: false, loading: false };
    var type = S.arcType || 'all';

    function renderNav() {
      clear(nav);
      ARC_TABS.forEach(function (tab) {
        var btn = ce('button', 'arc-tab' + (type === tab.id ? ' is-on' : ''));
        btn.appendChild(icon(tab.icon));
        btn.appendChild(ce('span', '', tab.name));
        btn.addEventListener('click', function () {
          if (type === tab.id) return;
          type = tab.id;
          S.arcType = tab.id;
          renderNav();
          reset();
        });
        nav.appendChild(btn);
      });
      var foot = ce('div', 'arc-nav-foot');
      var noteBtn = ce('button', 'arc-newnote');
      noteBtn.appendChild(icon('i-note'));
      noteBtn.appendChild(ce('span', '', '创建笔记'));
      noteBtn.addEventListener('click', function () { go('/archive/note'); });
      foot.appendChild(noteBtn);
      nav.appendChild(foot);
    }

    function thumbNode(item) {
      var box = ce('div', 'arc-thumb');
      var iconId = item.type === 'note' ? 'i-note'
        : (item.kind === 'file' ? 'i-file'
          : (item.kind === 'voice' ? 'i-mic'
            : (item.kind === 'video' ? 'i-image' : (item.kind === 'contact' ? 'i-users' : 'i-chat'))));
      if (item.type === 'note' && item.images && item.images.length) {
        var noteImg = ce('img');
        noteImg.src = '/api/media/' + item.images[0];
        noteImg.alt = '';
        noteImg.loading = 'lazy';
        box.appendChild(noteImg);
      } else if (item.mediaId && item.kind === 'video') {
        // 视频没有封面图，用 <img> 去加载视频只会显示裂图，这里直接放播放图标
        box.classList.add('is-video');
        box.appendChild(icon('i-play'));
      } else if (item.mediaId && (item.kind === 'image' || item.kind === 'mix')) {
        var img = ce('img');
        img.src = '/api/media/' + item.mediaId;
        img.alt = '';
        img.loading = 'lazy';
        box.appendChild(img);
      } else {
        box.appendChild(icon(iconId));
      }
      return box;
    }

    function itemNode(item) {
      var node = ce('div', 'arc-item');
      var thumb = thumbNode(item);
      if (item.type === 'message' && item.kind !== 'file') {
        var isVideo = item.kind === 'video';
        thumb.style.cursor = 'pointer';
        thumb.title = isVideo ? '查看视频所在消息' : '查看图片';
        thumb.addEventListener('click', function (e) {
          e.stopPropagation();
          if (isVideo) gotoMessage(item.conversationId, item.seq);
          else if (item.mediaId) openConversationViewer(item.mediaId);
        });
      }
      node.appendChild(thumb);
      var text = ce('div', 'arc-maintext');
      text.appendChild(ce('div', 'arc-title', arcTitle(item)));
      text.appendChild(ce('div', 'arc-sub', arcSub(item)));
      node.appendChild(text);
      node.appendChild(ce('div', 'arc-time', panelTimeText(item.createdAt)));

      if (item.type === 'note') {
        var ops = ce('div', 'arc-ops');
        var edit = ce('button', 'arc-op', '编辑');
        edit.addEventListener('click', function (e) {
          e.stopPropagation();
          go('/archive/note/' + item.id);
        });
        var del = ce('button', 'arc-op is-danger', '删除');
        del.addEventListener('click', function (e) {
          e.stopPropagation();
          uiConfirm({ message: '删除这条笔记？', okText: '删除' }).then(function (ok) {
            if (!ok) return;
            api('/api/notes/' + item.id, { method: 'DELETE' }).then(function () {
              toast('已删除');
              reset();
            }).catch(function (err) { toast(err.message, true); });
          });
        });
        ops.appendChild(edit);
        ops.appendChild(del);
        node.appendChild(ops);
        node.addEventListener('click', function () { go('/archive/note/' + item.id); });
      } else {
        if (item.fav) {
          var favOps = ce('div', 'arc-ops');
          var unmark = ce('button', 'arc-op', '取消收藏');
          unmark.addEventListener('click', function (e) {
            e.stopPropagation();
            api('/api/messages/' + item.id + '/mark', { method: 'POST', body: { kind: 'fav' } })
              .then(function () {
                toast('已取消收藏');
                reset();
              }).catch(function (err) { toast(err.message, true); });
          });
          favOps.appendChild(unmark);
          node.appendChild(favOps);
        }
        node.setAttribute('tabindex', '0');
        node.setAttribute('role', 'button');
        function jump() { gotoMessage(item.conversationId, item.seq); }
        node.addEventListener('click', jump);
        node.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); jump(); }
        });
      }
      return node;
    }

    function emptyHint(text) {
      var box = ce('div', 'arc-empty');
      box.appendChild(icon(state.q ? 'i-search' : 'i-archive'));
      box.appendChild(ce('div', '', text));
      list.appendChild(box);
    }

    function reset() {
      state.before = 0;
      state.done = false;
      clear(list);
      load(true);
    }

    function load(isReset) {
      if (state.loading || (state.done && !isReset)) return;
      state.loading = true;
      var url = '/api/archive?type=' + encodeURIComponent(type) + '&limit=30';
      if (state.q) url += '&q=' + encodeURIComponent(state.q);
      if (state.before && !isReset && type !== 'note' && type !== 'fav') url += '&before=' + state.before;
      api(url).then(function (d) {
        var items = d.items || [];
        if (isReset) clear(list);
        if (!items.length && isReset) {
          emptyHint(state.q ? '没有找到「' + state.q + '」相关的内容' : '这里还什么都没有');
        } else {
          items.forEach(function (item) { list.appendChild(itemNode(item)); });
          var last = items[items.length - 1];
          if (last && last.seq) state.before = last.seq;
        }
        if (!d.hasMore) state.done = true;
        state.loading = false;
      }).catch(function (e) {
        state.loading = false;
        toast(e.message, true);
      });
    }

    // 顶部工具条：搜索
    var tools = ce('div', 'arc-tools');
    var search = ce('label', 'arc-search');
    search.appendChild(icon('i-search'));
    var input = ce('input');
    input.type = 'search';
    input.placeholder = '搜索聊天内容、笔记';
    search.appendChild(input);
    tools.appendChild(search);
    main.appendChild(tools);
    main.appendChild(list);

    list.addEventListener('scroll', function () {
      if (list.scrollTop + list.clientHeight > list.scrollHeight - 140) load(false);
    }, { passive: true });

    var timer = 0;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        state.q = input.value.trim();
        reset();
      }, 260);
    });

    renderNav();
    load(true);
  }

  /* -------------------------------- 笔记 ---------------------------------- */
  // 正文是 contenteditable：粘贴/选图会直接插进正文，保存时图片存成 ![](mm:媒体ID)
  // 标记，标题默认「新笔记」，摘要留空时由正文自动截取。

  var NOTE_IMG_RE = /!\[\]\(mm:([A-Za-z0-9_-]{1,40})\)/g;

  function notePlainText(text) {
    return String(text || '').replace(NOTE_IMG_RE, ' ').replace(/\s+/g, ' ').trim();
  }

  function noteImageChip(id) {
    var chip = ce('span', 'note-img');
    chip.setAttribute('contenteditable', 'false');
    var img = ce('img');
    img.src = '/api/media/' + id;
    img.alt = '图片';
    img.setAttribute('data-media-id', id);
    chip.appendChild(img);
    var del = ce('button', 'note-img-x', '×');
    del.type = 'button';
    del.title = '移除这张图片';
    del.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (chip.parentNode) chip.parentNode.removeChild(chip);
      var area = chip.closest ? chip.closest('.notepage-text') : null;
      if (area && area.dispatchEvent) area.dispatchEvent(new Event('input'));
    });
    chip.appendChild(del);
    return chip;
  }

  function fillNoteBody(el, text) {
    clear(el);
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    lines.forEach(function (line, i) {
      if (i) el.appendChild(document.createElement('br'));
      var hit = /^!\[\]\(mm:([A-Za-z0-9_-]{1,40})\)$/.exec(line.trim());
      if (hit) {
        el.appendChild(noteImageChip(hit[1]));
        return;
      }
      if (line) el.appendChild(document.createTextNode(line));
    });
  }

  function noteBodyText(el) {
    var out = '';
    function walk(node) {
      for (var i = 0; i < node.childNodes.length; i++) {
        var child = node.childNodes[i];
        if (child.nodeType === 3) {
          out += String(child.nodeValue || '').replace(/\u200b/g, '');
          continue;
        }
        if (child.nodeType !== 1) continue;
        if (child.tagName === 'IMG') {
          out += '\n![](mm:' + (child.getAttribute('data-media-id') || '') + ')\n';
          continue;
        }
        if (child.tagName === 'BUTTON') continue;
        if (child.tagName === 'BR') { out += '\n'; continue; }
        if (child.tagName === 'DIV' || child.tagName === 'P') {
          if (out && out.charAt(out.length - 1) !== '\n') out += '\n';
          if (child.childNodes.length === 1 && child.firstChild.nodeType === 1 &&
            child.firstChild.tagName === 'BR') continue;
        }
        walk(child);
      }
    }
    walk(el);
    return out.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+$/gm, '').replace(/\s+$/, '');
  }

  function noteInsertNode(el, node) {
    el.focus();
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) {
      el.appendChild(document.createElement('br'));
      el.appendChild(node);
      el.appendChild(document.createElement('br'));
      return;
    }
    var range = sel.getRangeAt(0);
    range.deleteContents();
    range.insertNode(node);
    var after = document.createRange();
    after.setStartAfter(node);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
  }

  function noteInsertText(el, text) {
    el.focus();
    var ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
    if (!ok) el.appendChild(document.createTextNode(text));
  }

  function noteUploadImage(el, file) {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { toast('图片太大了（上限 8MB）', true); return; }
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload?scope=note');
    xhr.withCredentials = true;
    xhr.setRequestHeader('x-mm-csrf', '1');
    xhr.onload = function () {
      var d = {};
      try { d = JSON.parse(xhr.responseText || '{}'); } catch (e) { d = {}; }
      if (xhr.status >= 200 && xhr.status < 300 && d.ok && d.media) {
        noteInsertNode(el, noteImageChip(d.media.id));
        if (el.dispatchEvent) el.dispatchEvent(new Event('input'));
      } else {
        toast(d.error || '图片上传失败', true);
      }
    };
    xhr.onerror = function () { toast('网络异常，图片上传失败', true); };
    var fd = new FormData();
    fd.append('file', file, file.name || ('note-' + Date.now() + '.png'));
    fd.append('width', '0');
    fd.append('height', '0');
    xhr.send(fd);
  }

  function openNoteEditor(note) {
    var saveBtn = ce('button', 'btn btn-sm btn-primary', '保存');
    var imgBtn = ce('button', 'icon-btn', '');
    imgBtn.type = 'button';
    imgBtn.title = '插入图片';
    imgBtn.setAttribute('aria-label', '插入图片');
    imgBtn.appendChild(icon('i-image'));
    var headRight = ce('div', 'notepage-head');
    headRight.appendChild(imgBtn);
    headRight.appendChild(saveBtn);

    var body = openPanel({
      title: note ? '编辑笔记' : '创建笔记',
      headRight: headRight,
      back: '/archive'
    });

    var wrap = ce('div', 'notepage');

    var titleInput = ce('input', 'notepage-title');
    titleInput.type = 'text';
    titleInput.maxLength = 60;
    titleInput.placeholder = '新笔记';
    titleInput.value = (note && note.title) || '';
    wrap.appendChild(titleInput);

    var summaryInput = ce('input', 'notepage-summary');
    summaryInput.type = 'text';
    summaryInput.maxLength = 120;
    summaryInput.placeholder = '摘要（留空自动截取正文）';
    summaryInput.value = (note && !note.summaryAuto) ? (note.summary || '') : '';
    wrap.appendChild(summaryInput);

    var hint = ce('div', 'field-hint notepage-hint');
    wrap.appendChild(hint);

    var area = ce('div', 'notepage-text');
    area.setAttribute('contenteditable', 'true');
    area.setAttribute('role', 'textbox');
    area.setAttribute('aria-multiline', 'true');
    area.setAttribute('data-placeholder', '随手记点什么…可以直接粘贴图片');
    fillNoteBody(area, (note && note.body) || '');
    wrap.appendChild(area);

    body.appendChild(wrap);

    function updateHint() {
      var raw = noteBodyText(area);
      area.className = 'notepage-text' + (raw ? '' : ' is-empty');
      var auto = notePlainText(raw).slice(0, 80);
      if (summaryInput.value.trim()) {
        hint.textContent = '摘要会显示在记录列表里';
        return;
      }
      hint.textContent = auto ? '摘要预览：' + auto : '摘要留空时自动截取正文';
    }

    var fileInput = ce('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/jpeg,image/png,image/gif,image/webp';
    fileInput.multiple = true;
    fileInput.hidden = true;
    fileInput.addEventListener('change', function () {
      var files = Array.prototype.slice.call(fileInput.files || []);
      fileInput.value = '';
      files.slice(0, 9).forEach(function (file) { noteUploadImage(area, file); });
    });
    wrap.appendChild(fileInput);
    imgBtn.addEventListener('click', function () { fileInput.click(); });

    area.addEventListener('input', updateHint);
    summaryInput.addEventListener('input', updateHint);
    // 图片直接粘进正文；外部富文本只取纯文字，避免带一堆样式
    area.addEventListener('paste', function (e) {
      var cd = e.clipboardData;
      if (!cd) return;
      e.preventDefault();
      var items = cd.items || [];
      var images = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var picked = items[i].getAsFile();
          if (picked) images.push(picked);
        }
      }
      var plain = cd.getData ? cd.getData('text/plain') : '';
      if (plain) noteInsertText(area, plain.replace(/\r\n?/g, '\n'));
      images.slice(0, 9).forEach(function (file) { noteUploadImage(area, file); });
      updateHint();
    });

    function save() {
      var text = noteBodyText(area);
      if (!text) { toast('写点内容再保存', true); area.focus(); return; }
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      var payload = {
        title: titleInput.value.trim() || '新笔记',
        summary: summaryInput.value.trim(),
        body: text
      };
      var req = note
        ? api('/api/notes/' + note.id, { method: 'PATCH', body: payload })
        : api('/api/notes', { method: 'POST', body: payload });
      req.then(function () {
        toast(note ? '笔记已更新' : '笔记已创建');
        go('/archive', true);
      }).catch(function (e) {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存';
        toast(e.message, true);
      });
    }
    saveBtn.addEventListener('click', save);
    area.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); save(); }
    });
    updateHint();
    // 手机上不自动聚焦：页面切换和输入法同时弹出时容易把布局顶乱（表现为白屏），
    // 让用户点一下正文再弹键盘更稳。
    if (window.innerWidth > 760) setTimeout(function () { area.focus(); }, 80);
  }

/* ===== 16b-moments.js ===== */
  /* -------------------------------- 朋友圈 --------------------------------- */
  /* 版式参照微信：封面 + 自己的头像；每条动态 = 头像 + 名字 + 正文 + 九宫格；
     底部一行是时间和「··」，点赞与评论收在同一条灰底框里。 */

  function mmTime(ts) {
    if (!ts) return '';
    var now = Math.floor(Date.now() / 1000);
    var diff = now - ts;
    var d = new Date(ts * 1000);
    var n = new Date();
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + '分钟前';
    if (sameDay(d, n)) return fmtClock(ts);
    if (sameDay(d, new Date(now * 1000 - 86400000))) return '昨天' + fmtClock(ts);
    if (diff < 7 * 86400) return Math.floor(diff / 86400) + '天前';
    if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function momentAvatar(author, size) {
    return userAvatar({
      displayName: author.name,
      avatarHue: author.avatarHue,
      avatar: author.avatar
    }, size);
  }

  function gridClass(n) {
    return n === 1 ? ' n1' : (n === 2 ? ' n2' : (n === 4 ? ' n4' : ''));
  }

  var mmState = {
    list: [], before: 0, beforeId: '', done: false, loading: false,
    loadSeq: 0,
    reply: null, openId: ''
  };

  // 封面样式：图片 > 纯色 > CSS 里的默认渐变
  function coverShade(hex) {
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return hex;
    var parts = [1, 2, 3].map(function (i) {
      var v = Math.round(parseInt(m[i], 16) * 0.78);
      return ('0' + v.toString(16)).slice(-2);
    });
    return '#' + parts.join('');
  }

  function coverStyle(user) {
    if (!user) return '';
    if (user.coverImage) {
      return 'background-image:linear-gradient(rgba(0,0,0,0.14),rgba(0,0,0,0.14)),url("' +
        user.coverImage + '");background-size:cover;background-position:center;';
    }
    if (user.coverColor) {
      return 'background-image:linear-gradient(135deg,' + user.coverColor + ' 0%,' +
        coverShade(user.coverColor) + ' 100%);';
    }
    return '';
  }

  function openCoverEditor(user, coverEl) {
    var body = ce('div', 'cover-editor');
    var my = user || S.me || {};

    function applyUser(u) {
      S.me = u;
      if (coverEl) coverEl.setAttribute('style', coverStyle(u));
    }
    function saveColor(color) {
      api('/api/me/cover', { method: 'POST', body: { color: color } }).then(function (d) {
        applyUser(d.user);
        toast('封面已更新');
        closeModal();
      }).catch(function (e) { toast(e.message, true); });
    }

    body.appendChild(ce('div', 'cover-label', '纯色封面'));
    var row = ce('div', 'cover-colors');
    ['#4d6bfe', '#7c5cff', '#ff7a59', '#12a06a', '#e0483f', '#c47a00', '#2b6cb0', '#374151']
      .forEach(function (c) {
        var dot = ce('button', 'cover-dot' + ((my.coverColor || '') === c ? ' is-on' : ''));
        dot.type = 'button';
        dot.style.background = c;
        dot.title = c;
        dot.addEventListener('click', function () { saveColor(c); });
        row.appendChild(dot);
      });
    body.appendChild(row);

    var custom = ce('div', 'cover-custom');
    custom.appendChild(ce('span', '', '自定义颜色'));
    var colorInput = ce('input');
    colorInput.type = 'color';
    colorInput.value = /^#[0-9a-f]{6}$/i.test(my.coverColor || '') ? my.coverColor : '#4d6bfe';
    custom.appendChild(colorInput);
    var applyColor = ce('button', 'btn btn-sm', '应用');
    applyColor.addEventListener('click', function () { saveColor(colorInput.value); });
    custom.appendChild(applyColor);
    body.appendChild(custom);

    body.appendChild(ce('div', 'cover-label', '图片封面'));
    var fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif';
    fileInput.hidden = true;
    var pickImg = ce('button', 'btn btn-sm', '上传图片');
    pickImg.addEventListener('click', function () { fileInput.click(); });
    body.appendChild(pickImg);
    body.appendChild(fileInput);
    body.appendChild(ce('div', 'field-hint', '横图效果最好，单张不超过 6MB；上传后自动铺满封面。'));

    fileInput.addEventListener('change', function () {
      var file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      var fd = new FormData();
      fd.append('file', file);
      toast('正在上传封面…');
      fetch('/api/me/cover', {
        method: 'POST',
        headers: { 'x-mm-csrf': '1' },
        body: fd,
        credentials: 'same-origin'
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (!d.ok) throw new Error(d.error || '上传失败');
        applyUser(d.user);
        toast('封面已更新');
        closeModal();
      }).catch(function (e) { toast(e.message, true); });
    });

    var actions = ce('div', 'settings-actions');
    var reset = ce('button', 'btn btn-sm', '恢复默认');
    reset.addEventListener('click', function () {
      api('/api/me/cover', { method: 'DELETE' }).then(function (d) {
        applyUser(d.user);
        toast('封面已恢复默认');
        closeModal();
      }).catch(function (e) { toast(e.message, true); });
    });
    actions.appendChild(reset);
    body.appendChild(actions);

    openModal({ title: '朋友圈封面', body: body, narrow: true });
  }

  function openMoments() {
    var me = S.me || {};
    var body = openPanel({
      title: '朋友圈',
      subtitle: '和好友分享生活',
      actions: [{ icon: 'i-refresh', title: '刷新', onClick: function () { mmLoad(true); } }]
    });
    var scroller = ce('div', 'mmx');
    // 封面通栏；昵称在封面右下，头像压在封面下沿，和内容列右对齐
    var cover = ce('div', 'mmx-cover');
    cover.setAttribute('style', coverStyle(me));
    var coverEdit = ce('button', 'mmx-cover-edit');
    coverEdit.type = 'button';
    coverEdit.title = '更换封面';
    coverEdit.setAttribute('aria-label', '更换封面');
    coverEdit.appendChild(icon('i-camera'));
    coverEdit.addEventListener('click', function (e) {
      e.stopPropagation();
      openCoverEditor(S.me, cover);
    });
    cover.appendChild(coverEdit);
    var coverInner = ce('div', 'mmx-cover-inner');
    coverInner.appendChild(ce('span', 'mmx-me-name', me.displayName || ''));
    var meAv = ce('div', 'mmx-me-avatar');
    meAv.appendChild(userAvatar(me, 62));
    coverInner.appendChild(meAv);
    cover.appendChild(coverInner);
    scroller.appendChild(cover);
    var inner = ce('div', 'mmx-inner');

    // 快捷发表：头像 + 「这一刻的想法…」+ 相机
    var quick = ce('div', 'mmx-quick');
    quick.appendChild(userAvatar(me, 38));
    var think = ce('button', 'mmx-think', '这一刻的想法…');
    think.addEventListener('click', function () { go('/moments/new'); });
    var cam = ce('button', 'mmx-cam');
    cam.title = '发一张图片';
    cam.appendChild(icon('i-camera'));
    cam.addEventListener('click', function () { go('/moments/new'); });
    quick.appendChild(think);
    quick.appendChild(cam);
    inner.appendChild(quick);

    var feed = ce('div', 'mmx-feed');
    inner.appendChild(feed);
    scroller.appendChild(inner);
    body.appendChild(scroller);

    // 评论输入条：点「评论」或点某条评论时出现在面板底部
    var bar = ce('div', 'mmx-bar');
    var replyHint = ce('span', 'mmx-bar-hint');
    var input = ce('input', 'mmx-bar-input');
    input.maxLength = 500;
    var send = ce('button', 'btn btn-sm btn-primary', '发送');
    var cancel = ce('button', 'mmx-bar-cancel', '取消');
    bar.appendChild(replyHint);
    bar.appendChild(input);
    bar.appendChild(send);
    bar.appendChild(cancel);
    S.panel.el.appendChild(bar);

    function closeBar() {
      bar.classList.remove('is-on');
      replyHint.textContent = '';
      input.value = '';
      mmState.reply = null;
    }
    function openBar(reply) {
      mmState.reply = reply || { momentId: '', to: '', name: '' };
      replyHint.textContent = reply && reply.name ? '回复 ' + reply.name + '：' : '';
      input.placeholder = reply && reply.name ? '' : '评论';
      bar.classList.add('is-on');
      setTimeout(function () { input.focus(); }, 30);
    }
    cancel.addEventListener('click', closeBar);
    function submit() {
      var text = input.value.trim();
      var r = mmState.reply;
      if (!text || !r || !r.momentId) return;
      send.disabled = true;
      api('/api/moments/' + r.momentId + '/comments', {
        method: 'POST',
        body: { body: text, replyTo: r.to || '' }
      }).then(function (d) {
        send.disabled = false;
        closeBar();
        // 服务端直接返回这条动态的最新状态，原地替换即可，不再拉整页
        mmApplyMoment(d.moment);
      }).catch(function (e) {
        send.disabled = false;
        toast(e.message, true);
      });
    }
    send.addEventListener('click', submit);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      if (e.key === 'Escape') { e.stopPropagation(); closeBar(); }
    });

    mmState.scroller = scroller;
    mmState.feed = feed;
    mmState.openBar = openBar;
    mmState.closeBar = closeBar;

    // 点空白处收起「··」弹出的操作条
    scroller.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('.mom-more-wrap')) return;
      mmState.openId = '';
      Array.prototype.forEach.call(feed.querySelectorAll('.mom-more-wrap.is-open'), function (n) {
        n.classList.remove('is-open');
      });
    });
    scroller.addEventListener('scroll', function () {
      if (scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 200) mmLoad(false);
    }, { passive: true });

    clearMomentDot();
    mmLoad(true);
  }

  function mmEmpty(text) {
    var box = ce('div', 'mmx-empty');
    box.appendChild(icon('i-moments'));
    box.appendChild(ce('div', '', text));
    return box;
  }

  /** 用服务端返回的最新数据原地替换一条动态（不整页重排，也不触发进入动画） */
  function mmApplyMoment(m) {
    if (!m || !m.id) return;
    var idx = -1;
    mmState.list.forEach(function (x, i) { if (x.id === m.id) idx = i; });
    if (idx >= 0) mmState.list[idx] = m;
    var node = mmState.feed && mmState.feed.querySelector('.mom[data-id="' + m.id + '"]');
    if (node && node.parentNode) node.parentNode.replaceChild(mmCard(m, false), node);
  }

  function mmLoad(reset) {
    // 上拉加载防抖；刷新永远允许，并让在途的旧请求作废
    if (!reset && (mmState.loading || mmState.done)) return;
    var seq = (mmState.loadSeq || 0) + 1;
    mmState.loadSeq = seq;
    mmState.loading = true;
    var url = '/api/moments?limit=15';
    if (!reset && mmState.before) {
      url += '&before=' + mmState.before;
      if (mmState.beforeId) url += '&beforeId=' + encodeURIComponent(mmState.beforeId);
    }
    api(url).then(function (d) {
      if (seq !== mmState.loadSeq) return;
      var items = d.moments || [];
      if (reset) {
        mmState.list = [];
        mmState.before = 0;
        mmState.beforeId = '';
        mmState.done = false;
        clear(mmState.feed);
        mmState.scroller.scrollTop = 0;
      }
      var seen = {};
      mmState.list.forEach(function (m) { seen[m.id] = 1; });
      var added = 0;
      items.forEach(function (m) {
        if (!m || !m.id || seen[m.id]) return;
        seen[m.id] = 1;
        added++;
        mmState.list.push(m);
        mmState.feed.appendChild(mmCard(m, true));
      });
      if (!items.length && reset && !mmState.list.length) {
        mmState.feed.appendChild(mmEmpty('还没有动态，写下这一刻的想法吧'));
      }
      if (items.length) {
        var last = items[items.length - 1];
        mmState.before = last.createdAt;
        mmState.beforeId = last.id || '';
      }
      if (!d.hasMore) {
        mmState.done = true;
        if (mmState.list.length) mmState.feed.appendChild(ce('div', 'mmx-end', '— 到底了 —'));
      } else if (!reset && items.length && !added) {
        // 极端情况下服务端返回了重复的一页：直接停住，避免滚动加载死循环
        mmState.done = true;
      }
      if (reset) markMomentsSeen(d.now, items);
      mmState.loading = false;
      return added;
    }).catch(function (e) {
      if (seq !== mmState.loadSeq) return;
      mmState.loading = false;
      toast(e.message, true);
    });
  }

  function mmHeartFly(anchor) {
    if (!anchor || !anchor.parentNode) return;
    var r = anchor.getBoundingClientRect();
    var h = ce('span', 'mm-heartfly', '♥');
    h.style.left = (r.left + r.width / 2 - 10) + 'px';
    h.style.top = (r.top - 4) + 'px';
    document.body.appendChild(h);
    setTimeout(function () {
      if (h.parentNode) h.parentNode.removeChild(h);
    }, 900);
  }

  function mmCard(m, animate) {
    var box = ce('div', 'mom' + (animate ? ' is-new' : ''));
    box.setAttribute('data-id', m.id);

    var avatarWrap = ce('div', 'mom-avatar');
    var av = momentAvatar(m.author, 42);
    av.style.cursor = 'pointer';
    av.title = '查看资料';
    av.addEventListener('click', function () { openUserProfile(m.author.id); });
    avatarWrap.appendChild(av);
    box.appendChild(avatarWrap);

    var main = ce('div', 'mom-main');
    var name = ce('button', 'mom-name', m.author.name);
    name.type = 'button';
    name.addEventListener('click', function () { openUserProfile(m.author.id); });
    main.appendChild(name);

    // 正文：太长先折叠，点「全文」展开
    if (m.body) {
      var text = ce('div', 'mom-text');
      text.appendChild(document.createTextNode(m.body));
      var needFold = m.body.length > 96 || (m.body.split('\n').length > 6);
      if (needFold) {
        text.classList.add('is-fold');
        var toggle = ce('span', 'mom-toggle', '全文');
        toggle.addEventListener('click', function () {
          text.classList.toggle('is-fold');
          toggle.textContent = text.classList.contains('is-fold') ? '全文' : '收起';
        });
        text.appendChild(toggle);
      }
      main.appendChild(text);
    }

    // 图片：单图保持原比例，多图方形九宫格
    if (m.images && m.images.length) {
      var grid = ce('div', 'mom-grid' + gridClass(m.images.length));
      m.images.forEach(function (md) {
        var img = ce('img');
        img.src = '/api/media/' + md.id;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        if (m.images.length === 1 && md.width && md.height) {
          img.style.aspectRatio = md.width + ' / ' + md.height;
        }
        img.addEventListener('click', function () {
          openViewerList(imageViewerList(m.images.map(function (x) { return x.id; })),
            m.images.indexOf(md));
        });
        grid.appendChild(img);
      });
      main.appendChild(grid);
    }

    // 底部：时间 + 「··」
    var foot = ce('div', 'mom-foot');
    foot.appendChild(ce('span', 'mom-time', mmTime(m.createdAt)));
    var moreWrap = ce('div', 'mom-more-wrap');
    var more = ce('button', 'mom-more');
    more.appendChild(ce('span', '', '•••'));
    more.title = '点赞 / 评论';
    more.addEventListener('click', function (e) {
      e.stopPropagation();
      var willOpen = !moreWrap.classList.contains('is-open');
      Array.prototype.forEach.call(mmState.feed.querySelectorAll('.mom-more-wrap.is-open'), function (n) {
        n.classList.remove('is-open');
      });
      moreWrap.classList.toggle('is-open', willOpen);
      mmState.openId = willOpen ? m.id : '';
    });
    moreWrap.appendChild(more);

    var acts = ce('div', 'mom-acts');
    var like = ce('button', 'mom-act');
    like.appendChild(icon(m.liked ? 'i-heart-solid' : 'i-heart'));
    like.appendChild(ce('span', '', m.liked ? '取消' : '赞'));
    like.addEventListener('click', function (e) {
      e.stopPropagation();
      var was = !!m.liked;
      // 先本地翻转，点赞手感跟着手指走；服务端返回后再用最新数据校准
      m.liked = !was;
      if (m.liked) {
        m.likes = m.likes || [];
        if (!m.likes.some(function (x) { return x.userId === S.me.id; })) {
          m.likes.push({ userId: S.me.id, name: '我' });
        }
        mmHeartFly(like);
      } else {
        m.likes = (m.likes || []).filter(function (x) { return x.userId !== S.me.id; });
      }
      mmApplyMoment(m);
      api('/api/moments/' + m.id + '/like', { method: 'POST', body: {} }).then(function (d) {
        if (d.moment) mmApplyMoment(d.moment);
      }).catch(function (err) {
        m.liked = was;
        if (was) {
          m.likes = m.likes || [];
          if (!m.likes.some(function (x) { return x.userId === S.me.id; })) {
            m.likes.push({ userId: S.me.id, name: '我' });
          }
        } else {
          m.likes = (m.likes || []).filter(function (x) { return x.userId !== S.me.id; });
        }
        mmApplyMoment(m);
        toast(err.message, true);
      });
    });
    acts.appendChild(like);

    var cmt = ce('button', 'mom-act');
    cmt.appendChild(icon('i-comment'));
    cmt.appendChild(ce('span', '', '评论'));
    cmt.addEventListener('click', function (e) {
      e.stopPropagation();
      moreWrap.classList.remove('is-open');
      mmState.openBar({ momentId: m.id, to: '', name: '' });
    });
    acts.appendChild(cmt);

    if (m.mine) {
      var del = ce('button', 'mom-act is-danger');
      del.appendChild(icon('i-trash'));
      del.appendChild(ce('span', '', '删除'));
      del.addEventListener('click', function (e) {
        e.stopPropagation();
        uiConfirm({ message: '删除这条朋友圈？', okText: '删除' }).then(function (ok) {
          if (!ok) return;
          api('/api/moments/' + m.id, { method: 'DELETE' }).then(function () {
            toast('已删除');
            mmState.list = mmState.list.filter(function (x) { return x.id !== m.id; });
            var node = mmState.feed.querySelector('.mom[data-id="' + m.id + '"]');
            if (node && node.parentNode) node.parentNode.removeChild(node);
            if (!mmState.list.length) mmState.feed.appendChild(mmEmpty('还没有动态，写下这一刻的想法吧'));
          }).catch(function (err) { toast(err.message, true); });
        });
      });
      acts.appendChild(del);
    }
    moreWrap.appendChild(acts);
    foot.appendChild(moreWrap);
    main.appendChild(foot);

    // 点赞 + 评论：同一条灰底框
    var hasLikes = m.likes && m.likes.length;
    var hasComments = m.comments && m.comments.length;
    if (hasLikes || hasComments) {
      var boxGray = ce('div', 'mom-box');
      if (hasLikes) {
        var likes = ce('div', 'mom-likes');
        var heart = icon('i-heart-solid');
        heart.classList.add('is-heart');
        likes.appendChild(heart);
        m.likes.forEach(function (x, i) {
          var a = ce('button', 'mom-link', x.name || '好友');
          a.type = 'button';
          if (x.userId === S.me.id) a.classList.add('is-me');
          a.addEventListener('click', function (e) {
            e.preventDefault();
            if (x.userId !== S.me.id) openUserProfile(x.userId);
          });
          likes.appendChild(a);
          if (i < m.likes.length - 1) likes.appendChild(document.createTextNode('，'));
        });
        boxGray.appendChild(likes);
      }
      if (hasComments) {
        var clist = ce('div', 'mom-clist');
        m.comments.forEach(function (c) {
          var row = ce('div', 'mom-citem');
          var b = ce('button', 'mom-link', c.name || '用户');
          b.type = 'button';
          b.addEventListener('click', function (e) {
            e.preventDefault();
            if (c.userId !== S.me.id) openUserProfile(c.userId);
          });
          row.appendChild(b);
          if (c.replyToName) {
            row.appendChild(document.createTextNode(' 回复 '));
            var b2 = ce('button', 'mom-link', c.replyToName);
            b2.type = 'button';
            b2.addEventListener('click', function (e) {
              e.preventDefault();
              if (c.replyTo !== S.me.id) openUserProfile(c.replyTo);
            });
            row.appendChild(b2);
          }
          row.appendChild(document.createTextNode('：' + c.body));
          if (c.userId === S.me.id || m.mine) {
            var delc = ce('button', 'mom-cdel', '删除');
            delc.title = '删除这条评论';
            delc.addEventListener('click', function (e) {
              e.stopPropagation();
              api('/api/moments/comments/' + c.id, { method: 'DELETE' })
                .then(function (d) { mmApplyMoment(d.moment); })
                .catch(function (err) { toast(err.message, true); });
            });
            row.appendChild(delc);
          }
          // 点评论 = 回复这个人
          row.addEventListener('click', function () {
            mmState.openBar({ momentId: m.id, to: c.userId, name: c.name || '' });
          });
          clist.appendChild(row);
        });
        boxGray.appendChild(clist);
      }
      main.appendChild(boxGray);
    }

    box.appendChild(main);
    return box;
  }

  /* 发表：整页界面（文字 + 最多 9 张图，图片先传再发） */
  function openMomentComposer(onDone, pickImage) {
    var me = S.me || {};
    var draft = { files: [], urls: [] };
    var publishBtn = ce('button', 'btn btn-sm btn-primary', '发表');
    var body = openPanel({
      title: '发表动态',
      subtitle: '只有你的好友能看到',
      headRight: publishBtn,
      back: '/moments'
    });

    var wrap = ce('div', 'mmcompose');
    var inner = ce('div', 'mmcompose-inner');
    wrap.appendChild(inner);
    body.appendChild(wrap);

    var author = ce('div', 'mmcompose-author');
    author.appendChild(userAvatar(me, 40));
    author.appendChild(ce('span', '', me.displayName || ''));
    inner.appendChild(author);

    var area = ce('textarea', 'mmcompose-text');
    area.placeholder = '这一刻的想法…';
    area.maxLength = 2000;
    inner.appendChild(area);

    var thumbs = ce('div', 'mm-pick-thumbs');
    var picker = ce('button', 'mm-pick');
    picker.appendChild(icon('i-camera'));
    picker.appendChild(ce('span', '', '图片'));
    thumbs.appendChild(picker);
    inner.appendChild(thumbs);

    var fileInput = ce('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/png,image/jpeg,image/gif,image/webp';
    fileInput.multiple = true;
    fileInput.hidden = true;
    inner.appendChild(fileInput);

    var tip = ce('div', 'mmcompose-tip', '最多 9 张图片');
    inner.appendChild(tip);

    function updateComposeState() {
      picker.hidden = draft.files.length >= 9;
      tip.textContent = draft.files.length
        ? ('已选 ' + draft.files.length + '/9 张')
        : '最多 9 张图片';
      publishBtn.disabled = !draft.files.length && !area.value.trim();
    }

    function renderThumbs() {
      Array.prototype.slice.call(thumbs.querySelectorAll('.mm-pick-thumb')).forEach(function (n) {
        thumbs.removeChild(n);
      });
      draft.urls.forEach(function (url, i) {
        var cell = ce('div', 'mm-pick-thumb');
        var img = ce('img');
        img.src = url;
        img.alt = '';
        cell.appendChild(img);
        var x = ce('button', 'mm-pick-x', '×');
        x.title = '移除';
        x.addEventListener('click', function () {
          URL.revokeObjectURL(url);
          draft.files.splice(i, 1);
          draft.urls.splice(i, 1);
          renderThumbs();
        });
        cell.appendChild(x);
        thumbs.insertBefore(cell, picker);
      });
      updateComposeState();
    }

    picker.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      var files = fileInput.files ? Array.prototype.slice.call(fileInput.files) : [];
      fileInput.value = '';
      files.forEach(function (file) {
        if (draft.files.length >= 9) { toast('最多 9 张图片'); return; }
        if (file.size > 10 * 1024 * 1024) { toast('单张图片不能超过 10MB', true); return; }
        draft.files.push(file);
        draft.urls.push(URL.createObjectURL(file));
      });
      renderThumbs();
    });
    area.addEventListener('input', updateComposeState);
    renderThumbs();

    publishBtn.addEventListener('click', function () {
      var text = area.value.replace(/\s+$/, '');
      if (!text && !draft.files.length) { toast('写点什么或选张图片', true); return; }
      publishBtn.disabled = true;
      publishBtn.textContent = '发表中…';
      var ids = [];
      var chain = Promise.resolve();
      draft.files.forEach(function (file) {
        chain = chain.then(function () {
          // 复用聊天图片的压缩逻辑：朋友圈图片也压到 1600px，减少上传体积与列表解码卡顿
          return new Promise(function (resolve, reject) {
            compressImage(file, function (ready, w, h) {
              var fd = new FormData();
              fd.append('file', ready);
              fd.append('width', String(w || 0));
              fd.append('height', String(h || 0));
              fetch('/api/moments/upload', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'x-mm-csrf': '1' },
                body: fd
              }).then(function (res) {
                return res.json().catch(function () { return {}; }).then(function (d) {
                  if (!res.ok || !d.ok) throw new Error(d.error || '图片上传失败');
                  ids.push(d.media.id);
                  resolve();
                });
              }).catch(reject);
            });
          });
        });
      });
      chain.then(function () {
        return api('/api/moments', { method: 'POST', body: { body: text, mediaIds: ids } });
      }).then(function () {
        draft.urls.forEach(function (url) { URL.revokeObjectURL(url); });
        toast('已发表');
        go('/moments', true);
        if (onDone) onDone(true);
      }).catch(function (e) {
        publishBtn.disabled = false;
        publishBtn.textContent = '发表';
        toast(e.message, true);
      });
    });

    setTimeout(function () {
      if (pickImage) fileInput.click();
      else area.focus();
    }, 80);
  }

  /* 朋友圈小红点：记住「看到过的最新动态」并存在本机。
     以前只记在内存里，刷新后归零，所有好友动态都会被重新当成未读。 */
  function momentSeenKey() {
    return 'murmur:moments:' + (S.me ? S.me.id : 'guest');
  }

  function loadMomentSeen() {
    try {
      var v = parseInt(localStorage.getItem(momentSeenKey()), 10);
      S.momentSeenAt = isNaN(v) || v < 0 ? 0 : v;
    } catch (e) {
      S.momentSeenAt = 0;
    }
  }

  function markMomentsSeen(serverNow, items) {
    var newest = 0;
    (items || []).forEach(function (m) {
      if (m && m.createdAt > newest) newest = m.createdAt;
    });
    // 优先用服务端时间，手机时钟不准也不会误亮或漏亮
    var ts = Math.max(newest, serverNow || 0);
    if (!ts) return;
    S.momentSeenAt = Math.max(S.momentSeenAt || 0, ts);
    try { localStorage.setItem(momentSeenKey(), String(S.momentSeenAt)); } catch (e) { /* 忽略 */ }
    var dot = $('#momentsDot');
    if (dot) dot.hidden = true;
  }

  function clearMomentDot() {
    var dot = $('#momentsDot');
    if (dot) dot.hidden = true;
  }

/* ===== 16c-mail.js ===== */
  /* --------------------------------- 邮箱 ---------------------------------- */
  /* 版式参照 QQ 邮箱：左侧文件夹 / 中间按时间分组的列表 + 工具条 / 右侧阅读窗格 */

  var mailState = {
    address: '', aliases: [],
    folder: 'inbox', list: [], counts: {},
    q: '', before: 0, beforeId: '', done: false, loading: false,
    selected: {}, current: '', html: null,
    els: null,
    // 请求序号：切换文件夹 / 连续搜索时，过期响应不能覆盖新结果
    listSeq: 0,
    readSeq: 0
  };

  var MAIL_FOLDERS = [
    { id: 'inbox', name: '收件箱', icon: 'i-inbox' },
    { id: 'sent', name: '已发送', icon: 'i-send' },
    { id: 'draft', name: '草稿箱', icon: 'i-edit' },
    { id: 'star', name: '星标邮件', icon: 'i-star' },
    { id: 'attach', name: '带附件', icon: 'i-paperclip' },
    { id: 'trash', name: '已删除', icon: 'i-trash' }
  ];

  function mailBadge(n) {
    var dot = $('#mailDot');
    if (!dot) return;
    dot.hidden = !n;
    dot.textContent = n > 99 ? '99+' : String(n);
  }

  function notifyMail(count) {
    toast('收到 ' + count + ' 封新邮件');
    showSystemNotification('Murmur 邮箱', {
      body: '你有 ' + count + ' 封未读邮件',
      tag: 'murmur-mail',
      data: { url: '/mail' }
    });
  }

  function pollMailUnread(silent) {
    if (!S.me) return;
    api('/api/mail/unread').then(function (d) {
      var n = d.unread || 0;
      mailBadge(n);
      if (!silent && n > (S.mailUnread || 0)) notifyMail(n - (S.mailUnread || 0));
      S.mailUnread = n;
      // 邮箱面板开着时顺带刷新左侧计数
      if (mailState.els && mailState.els.nav) refreshMailCounts();
    }).catch(function () { /* 静默 */ });
  }

  function startMailPolling() {
    clearInterval(S.mailTimer);
    pollMailUnread(true);
    S.mailTimer = setInterval(function () {
      if (!document.hidden) pollMailUnread(false);
    }, 30000);
    clearInterval(S.momentTimer);
    S.momentTimer = setInterval(function () {
      if (!S.me || document.hidden) return;
      api('/api/moments/unread?since=' + (S.momentSeenAt || 0)).then(function (d) {
        var dot = $('#momentsDot');
        if (!dot) return;
        // 正在看朋友圈时不用亮红点（刚看到的动态马上会被记为已读）
        if (currentPath() === '/moments') { dot.hidden = true; return; }
        dot.hidden = !(d.count > 0);
      }).catch(function () { /* 静默 */ });
    }, 60000);
  }

  function refreshMailCounts() {
    return api('/api/mail/counts').then(function (d) {
      mailState.counts = d.counts || {};
      mailBadge(mailState.counts.unread || 0);
      S.mailUnread = mailState.counts.unread || 0;
      if (mailState.els) {
        renderMailNav();
        // 未读数会影响「全部已读」按钮的可用状态
        renderMailToolbar();
      }
      return mailState.counts;
    }).catch(function () { return {}; });
  }

  function mailFolderName(id) {
    for (var i = 0; i < MAIL_FOLDERS.length; i++) {
      if (MAIL_FOLDERS[i].id === id) return MAIL_FOLDERS[i].name;
    }
    return '收件箱';
  }

  function mailTimeText(ts) {
    if (!ts) return '';
    var d = new Date(ts * 1000);
    var n = new Date();
    if (sameDay(d, n)) return fmtClock(ts);
    if (sameDay(d, new Date(n.getTime() - 86400000))) return '昨天';
    if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  }

  function mailFullTime(ts) {
    var d = new Date(ts * 1000);
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + fmtClock(ts);
  }

  function mailGroup(ts) {
    var d = new Date(ts * 1000);
    var n = new Date();
    if (sameDay(d, n)) return '今天';
    if (sameDay(d, new Date(n.getTime() - 86400000))) return '昨天';
    if (n.getTime() - d.getTime() < 7 * 86400000) return '本周';
    return '更早';
  }

  function openMail() {
    mailState.selected = {};
    mailState.current = '';
    mailState.done = false;
    mailState.before = 0;
    mailState.beforeId = '';
    var body = openPanel({
      title: '邮箱',
      subtitle: '收发一体',
      className: 'panel-mail',
      headRight: accountButton()
    });
    var wrap = ce('div', 'mbx');
    var nav = ce('aside', 'mbx-nav');
    var listCol = ce('section', 'mbx-list');
    var read = ce('section', 'mbx-read');
    wrap.appendChild(nav);
    wrap.appendChild(listCol);
    wrap.appendChild(read);
    body.appendChild(wrap);
    mailState.els = { wrap: wrap, nav: nav, list: listCol, read: read };

    /* ---------- 左：文件夹 ---------- */
    renderMailNav();

    /* ---------- 中：搜索栏 + 标题 + 工具条 + 列表 ---------- */
    // 搜索框单独占一行（对齐 QQ 邮箱），不再挤在标题右边
    var searchBar = ce('div', 'mbx-searchbar');
    var search = ce('label', 'mbx-search');
    search.appendChild(icon('i-search'));
    var input = ce('input');
    input.type = 'search';
    input.placeholder = '搜索发件人、主题、正文';
    search.appendChild(input);
    searchBar.appendChild(search);
    listCol.appendChild(searchBar);
    mailState.els.searchInput = input;

    var lhead = ce('div', 'mbx-lhead');
    var back = ce('button', 'mbx-back');
    back.type = 'button';
    back.appendChild(icon('i-back'));
    back.appendChild(ce('span', '', '返回'));
    back.hidden = true;
    back.addEventListener('click', function () {
      input.value = '';
      mailState.q = '';
      mailState.current = '';
      renderReadPane(null);
      loadMailList(true);
    });
    var ltitle = ce('h3', 'mbx-ltitle', mailFolderName(mailState.folder));
    var total = ce('span', 'mbx-total', '');
    var refresh = ce('button', 'icon-btn', '');
    refresh.title = '刷新';
    refresh.appendChild(icon('i-refresh'));
    lhead.appendChild(back);
    lhead.appendChild(ltitle);
    lhead.appendChild(total);
    lhead.appendChild(refresh);
    listCol.appendChild(lhead);
    mailState.els.ltitle = ltitle;
    mailState.els.total = total;
    mailState.els.back = back;

    var toolbar = ce('div', 'mbx-toolbar');
    listCol.appendChild(toolbar);
    mailState.els.toolbar = toolbar;

    var scroller = ce('div', 'mbx-rows');
    listCol.appendChild(scroller);
    mailState.els.rows = scroller;
    mailState.els.scroller = scroller;

    /* ---------- 右：阅读窗格 ---------- */
    renderReadPane(null);

    // 搜索 / 刷新 / 滚动加载
    var timer = 0;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        mailState.q = input.value.trim();
        loadMailList(true);
      }, 260);
    });
    refresh.addEventListener('click', function () {
      loadMailList(true);
      refreshMailCounts();
    });
    scroller.addEventListener('scroll', function () {
      if (scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 160) loadMailList(false);
    }, { passive: true });

    // 键盘：上下切换、Delete 删除
    scroller.setAttribute('tabindex', '0');
    scroller.addEventListener('keydown', function (e) {
      var list = mailState.list;
      if (!list.length) return;
      var idx = -1;
      for (var i = 0; i < list.length; i++) if (list[i].id === mailState.current) idx = i;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var nextIdx = e.key === 'ArrowDown' ? Math.min(list.length - 1, idx + 1) : Math.max(0, idx - 1);
        selectMail(list[nextIdx].id, true);
        var node = scroller.querySelector('.mbx-row.is-on');
        if (node) node.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Delete' && mailState.current) {
        e.preventDefault();
        mailAct([mailState.current], mailState.folder === 'trash' ? 'delete' : 'trash');
      }
    });

    // 面板里的点击：点空白清空多选
    listCol.addEventListener('click', function (e) {
      if (e.target === scroller || e.target === listCol) {
        mailState.selected = {};
        renderMailToolbar();
        Array.prototype.forEach.call(scroller.querySelectorAll('.mbx-row'), function (n) {
          n.classList.remove('is-sel');
        });
      }
    });

    api('/api/mail/me').then(function (d) {
      mailState.address = d.address || '';
      mailState.defaultAddress = d.defaultAddress || d.address || '';
      mailState.aliases = d.aliases || [];
      mailState.addresses = d.addresses || [];
      if (mailState.accountSmall) mailState.accountSmall.textContent = mailState.defaultAddress || '我的邮箱';
      renderMailNav();
      mailBadge(d.unread || 0);
      S.mailUnread = d.unread || 0;
    }).catch(function (e) { toast(e.message, true); });

    refreshMailCounts();
    loadMailList(true);

    // 已经开启通知开关、但浏览器还没授权时，进邮箱顺手申请一次（用户手势内）
    try {
      if (notifyPrefs().on && notifyPermissionState() === 'default') requestNotifyPermission();
    } catch (e) { /* 忽略 */ }
  }

  /* ---------- 账号按钮 + 下拉 ---------- */
  function accountButton() {
    var me = S.me || {};
    var btn = ce('button', 'mbx-account');
    btn.appendChild(userAvatar(me, 24));
    var text = ce('span', 'mbx-account-text');
    text.appendChild(ce('b', '', me.displayName || ''));
    var small = ce('small', '', mailState.defaultAddress || mailState.address || '我的邮箱');
    text.appendChild(small);
    btn.appendChild(text);
    btn.appendChild(icon('i-down'));
    mailState.accountSmall = small;
    btn.addEventListener('click', function () {
      openPop(btn, [
        { headerNode: accountCard() },
        '-',
        { label: '账号与安全', icon: 'i-shield', onClick: function () { go('/mail/account'); } },
        { label: '安全设置', icon: 'i-settings', onClick: function () { go('/mail/account?tab=security'); } },
        '-',
        { label: '帮助中心', icon: 'i-chat', onClick: function () { toast('有问题可以直接联系管理员'); } },
        { label: '意见反馈', icon: 'i-note', onClick: function () { toast('感谢反馈，可以直接告诉管理员'); } },
        '-',
        {
          label: '退出登录', icon: 'i-logout', danger: true,
          onClick: function () {
            api('/api/auth/logout', { method: 'POST' }).then(function () {
              closePanel();
              showAuth({ brand: S.brand });
            }).catch(function () { closePanel(); showAuth({ brand: S.brand }); });
          }
        }
      ], { align: 'right' });
    });
    return btn;
  }

  /* ---------- 左侧文件夹 ---------- */
  function renderMailNav() {
    var nav = mailState.els && mailState.els.nav;
    if (!nav) return;
    clear(nav);
    var counts = mailState.counts || {};

    var write = ce('button', 'mbx-write');
    write.appendChild(icon('i-edit'));
    write.appendChild(ce('span', '', '写信'));
    write.addEventListener('click', function () { go('/mail/compose'); });
    nav.appendChild(write);

    MAIL_FOLDERS.forEach(function (f) {
      var btn = ce('button', 'mbx-folder' + (mailState.folder === f.id ? ' is-on' : ''));
      btn.appendChild(icon(f.icon));
      btn.appendChild(ce('span', '', f.name));
      // 只有收件箱的「未读」才算提示：已发送/草稿只是数量，读过也不会消失，容易误会成没读
      var unread = counts.unread || 0;
      if (f.id === 'inbox' && unread > 0) {
        btn.appendChild(ce('span', 'mbx-badge is-unread', String(unread > 99 ? '99+' : unread)));
      }
      btn.addEventListener('click', function () {
        if (mailState.folder === f.id) return;
        mailState.folder = f.id;
        mailState.current = '';
        mailState.selected = {};
        mailState.q = '';
        var si = mailState.els && mailState.els.searchInput;
        if (si) si.value = '';
        renderMailNav();
        renderReadPane(null);
        loadMailList(true);
      });
      nav.appendChild(btn);
    });
  }

  /* ---------- 中间工具条 ---------- */
  function selIds() {
    var out = [];
    Object.keys(mailState.selected).forEach(function (id) {
      if (mailState.selected[id]) out.push(id);
    });
    return out;
  }

  function renderMailToolbar() {
    var bar = mailState.els && mailState.els.toolbar;
    if (!bar) return;
    clear(bar);
    var ids = selIds();
    var all = mailState.list.length > 0 && ids.length === mailState.list.length;
    var trash = mailState.folder === 'trash';

    var check = ce('label', 'mbx-check mbx-check-all');
    var cb = ce('input');
    cb.type = 'checkbox';
    cb.checked = all;
    cb.addEventListener('change', function () {
      mailState.list.forEach(function (m) { mailState.selected[m.id] = cb.checked; });
      renderMailRows();
      renderMailToolbar();
    });
    check.appendChild(cb);
    bar.appendChild(check);

    function tool(label, title, onClick, disabled, danger) {
      var b = ce('button', 'mbx-tbtn' + (danger ? ' is-danger' : ''));
      b.textContent = label;
      b.title = title || label;
      b.disabled = !!disabled;
      b.addEventListener('click', onClick);
      bar.appendChild(b);
      return b;
    }

    var draftBox = mailState.folder === 'draft';
    if (trash) {
      tool('恢复', '移回收件箱', function () { mailAct(ids, 'restore'); }, !ids.length);
      tool('彻底删除', '删除后无法恢复', function () {
        uiConfirm({ message: '彻底删除选中的 ' + ids.length + ' 封邮件？删除后无法恢复。', okText: '彻底删除' })
          .then(function (ok) { if (ok) mailAct(ids, 'delete'); });
      }, !ids.length, true);
    } else if (draftBox) {
      tool('写新邮件', '另写一封', function () { go('/mail/compose'); }, false);
      tool('删除', '永久删除草稿', function () { mailAct(ids, 'delete'); }, !ids.length, true);
    } else {
      tool('删除', '移到已删除', function () { mailAct(ids, 'trash'); }, !ids.length, true);
      if (mailState.folder === 'inbox') {
        tool('全部已读', '把收件箱里的邮件全部标为已读', function () {
          api('/api/mail/read-all', { method: 'POST', body: {} }).then(function () {
            mailState.list.forEach(function (m) { m.isRead = true; });
            renderMailRows();
            refreshMailCounts();
            toast('已全部标为已读');
          }).catch(function (e) { toast(e.message, true); });
        }, !(mailState.counts.unread > 0));
      }
    }

    if (ids.length) {
      var mark = tool('标记为', '', null, false);
      mark.appendChild(icon('i-down'));
      mark.addEventListener('click', function (e) {
        e.stopPropagation();
        openPop(mark, [
          { label: '已读', onClick: function () { mailAct(ids, 'read'); } },
          { label: '未读', onClick: function () { mailAct(ids, 'unread'); } },
          '-',
          { label: '星标', onClick: function () { mailAct(ids, 'star'); } },
          { label: '取消星标', onClick: function () { mailAct(ids, 'unstar'); } }
        ]);
      });
      if (!trash) {
        var move = tool('移动到', '', null, false);
        move.appendChild(icon('i-down'));
        move.addEventListener('click', function (e) {
          e.stopPropagation();
          openPop(move, [
            { label: '已删除', onClick: function () { mailAct(ids, 'trash'); } }
          ]);
        });
      }
      var info = ce('span', 'mbx-selinfo', '已选 ' + ids.length + ' 封');
      bar.appendChild(info);
    }
  }

  /* ---------- 列表 ---------- */
  function loadMailList(reset) {
    // 加载下一页时防抖；重置（切文件夹 / 搜索）永远允许，并让旧请求的结果作废
    if (!reset && (mailState.loading || mailState.done)) return;
    var seq = (mailState.listSeq || 0) + 1;
    mailState.listSeq = seq;
    mailState.loading = true;
    var url = '/api/mail?folder=' + mailState.folder + '&limit=40';
    if (mailState.q) url += '&q=' + encodeURIComponent(mailState.q);
    if (!reset && mailState.before) {
      url += '&before=' + mailState.before;
      if (mailState.beforeId) url += '&beforeId=' + encodeURIComponent(mailState.beforeId);
    }
    api(url).then(function (d) {
      if (seq !== mailState.listSeq) return;
      var rows = d.mails || [];
      if (reset) {
        mailState.list = rows;
        mailState.before = 0;
        mailState.beforeId = '';
        mailState.selected = {};
      } else {
        mailState.list = mailState.list.concat(rows);
      }
      if (rows.length) {
        var last = rows[rows.length - 1];
        mailState.before = last.receivedAt;
        mailState.beforeId = last.id || '';
      }
      mailState.done = !d.hasMore;
      mailState.loading = false;
      if (mailState.els && mailState.els.total) {
        var searching = !!mailState.q;
        mailState.els.total.textContent = mailState.done
          ? ('共 ' + mailState.list.length + ' 封')
          : ('已加载 ' + mailState.list.length + ' 封');
        mailState.els.ltitle.textContent = searching ? '邮件搜索结果' : mailFolderName(mailState.folder);
        if (mailState.els.back) mailState.els.back.hidden = !searching;
      }
      renderMailRows();
      renderMailToolbar();
    }).catch(function (e) {
      if (seq !== mailState.listSeq) return;
      mailState.loading = false;
      toast(e.message, true);
    });
  }

  function renderMailRows() {
    var scroller = mailState.els && mailState.els.scroller;
    if (!scroller) return;
    // 选中一封邮件会整列表重绘：保留滚动位置，否则会跳回顶部
    var keepTop = scroller.scrollTop;
    clear(scroller);
    var list = mailState.list;
    if (!list.length) {
      var empty = ce('div', 'mbx-empty');
      empty.appendChild(icon('i-inbox'));
      empty.appendChild(ce('div', '', mailState.q ? '没有找到相关邮件' : (mailState.folder === 'trash' ? '已删除里没有邮件' : '还没有收到邮件')));
      scroller.appendChild(empty);
      return;
    }
    var lastGroup = '';
    var groupCounts = {};
    list.forEach(function (m) {
      var g = mailGroup(m.receivedAt);
      groupCounts[g] = (groupCounts[g] || 0) + 1;
    });
    list.forEach(function (m) {
      var g = mailGroup(m.receivedAt);
      if (g !== lastGroup) {
        lastGroup = g;
        var head = ce('div', 'mbx-group');
        head.appendChild(ce('span', '', g));
        head.appendChild(ce('em', '', '(' + groupCounts[g] + '封)'));
        scroller.appendChild(head);
      }
      scroller.appendChild(mailRow(m));
    });
    if (mailState.done) {
      scroller.appendChild(ce('div', 'mbx-end', '— 共 ' + list.length + ' 封 —'));
    }
    scroller.scrollTop = keepTop;
  }

  function mailRow(m) {
    var outgoing = m.direction === 'out' || m.direction === 'draft';
    var row = ce('div', 'mbx-row' +
      ((!m.isRead && !outgoing) ? ' is-unread' : '') +
      (mailState.current === m.id ? ' is-on' : '') +
      (mailState.selected[m.id] ? ' is-sel' : ''));
    row.setAttribute('data-id', m.id);

    var check = ce('label', 'mbx-check');
    var cb = ce('input');
    cb.type = 'checkbox';
    cb.checked = !!mailState.selected[m.id];
    cb.addEventListener('click', function (e) { e.stopPropagation(); });
    cb.addEventListener('change', function () {
      mailState.selected[m.id] = cb.checked;
      row.classList.toggle('is-sel', cb.checked);
      renderMailToolbar();
    });
    check.appendChild(cb);
    row.appendChild(check);

    var content = ce('div', 'mbx-content');
    var r1 = ce('div', 'mbx-r1');
    var who = m.fromName || m.fromAddr || '未知发件人';
    if (m.direction === 'draft') who = '草稿：' + (m.toAddr || '未填写收件人');
    else if (m.direction === 'out') who = '收件人：' + (m.toAddr || '(无收件人)');
    r1.appendChild(ce('span', 'mbx-from', who));
    var flags = ce('span', 'mbx-flags');
    if (m.starred) {
      var st = icon('i-star-solid');
      st.classList.add('is-star');
      flags.appendChild(st);
    }
    if (m.attachCount > 0) {
      var clip = icon('i-paperclip');
      clip.title = m.attachCount + ' 个附件';
      flags.appendChild(clip);
    }
    r1.appendChild(flags);
    r1.appendChild(ce('span', 'mbx-date', mailTimeText(m.receivedAt)));
    content.appendChild(r1);

    var r2 = ce('div', 'mbx-r2');
    r2.appendChild(ce('span', 'mbx-subj', m.subject || '(无主题)'));
    if (m.snippet) r2.appendChild(ce('span', 'mbx-snip', ' - ' + m.snippet));
    var star = ce('button', 'mbx-starbtn' + (m.starred ? ' is-on' : ''));
    star.title = m.starred ? '取消星标' : '标为星标';
    star.appendChild(icon(m.starred ? 'i-star-solid' : 'i-star'));
    star.addEventListener('click', function (e) {
      e.stopPropagation();
      api('/api/mail/' + m.id, { method: 'PATCH', body: { starred: !m.starred } }).then(function () {
        m.starred = !m.starred;
        if (mailState.folder === 'star' && !m.starred) {
          mailState.list = mailState.list.filter(function (x) { return x.id !== m.id; });
          if (mailState.current === m.id) { mailState.current = ''; renderReadPane(null); }
          renderMailRows();
        } else if (row.parentNode) {
          row.parentNode.replaceChild(mailRow(m), row);
        }
        refreshMailCounts();
      }).catch(function (err) { toast(err.message, true); });
    });
    r2.appendChild(star);
    content.appendChild(r2);
    row.appendChild(content);

    row.addEventListener('click', function () { selectMail(m.id, false); });
    return row;
  }

  function selectMail(id, keepRead) {
    // 网页版/纯文本只对当前这封邮件生效，换一封就回到「纯文本优先」，避免一封信切到网页版后所有邮件都走 HTML
    if (mailState.current !== id) mailState.html = null;
    mailState.current = id;
    var seq = (mailState.readSeq || 0) + 1;
    mailState.readSeq = seq;
    Array.prototype.forEach.call(mailState.els.rows.querySelectorAll('.mbx-row'), function (n) {
      n.classList.toggle('is-on', n.getAttribute('data-id') === id);
    });
    api('/api/mail/' + id + (keepRead ? '?keep=1' : '')).then(function (d) {
      // 快速连点 / 打开后又返回：过期响应直接丢弃，避免正文被上一封覆盖
      if (seq !== mailState.readSeq || mailState.current !== id) return;
      var mail = d.mail || {};
      for (var i = 0; i < mailState.list.length; i++) {
        if (mailState.list[i].id === id) {
          if (!keepRead) mailState.list[i].isRead = true;
          mailState.list[i].starred = !!mail.starred;
        }
      }
      renderMailRows();
      renderReadPane(mail);
      if (!keepRead) refreshMailCounts();
    }).catch(function (e) {
      if (seq !== mailState.readSeq) return;
      toast(e.message, true);
    });
  }

  /** 批量操作后统一刷新 */
  function mailAct(ids, action) {
    if (!ids || !ids.length) return;
    api('/api/mail/batch', { method: 'POST', body: { ids: ids, action: action } }).then(function () {
      var msgs = {
        read: '已标为已读', unread: '已标为未读', star: '已加星标', unstar: '已取消星标',
        trash: '已移到已删除', restore: '已移回收件箱', delete: '已彻底删除'
      };
      toast(msgs[action] || '完成');
      if (action === 'trash' || action === 'restore' || action === 'delete' ||
        action === 'unstar' || action === 'star') {
        if (ids.indexOf(mailState.current) >= 0) {
          mailState.current = '';
          renderReadPane(null);
        }
        loadMailList(true);
      } else {
        renderMailRows();
      }
      mailState.selected = {};
      renderMailToolbar();
      refreshMailCounts();
    }).catch(function (e) { toast(e.message, true); });
  }

  /* 网页版正文直接渲染在页面里（不再用 iframe）：Via / Android WebView 对
     srcdoc + sandbox 的 iframe 支持不稳定，会把正文渲染成整块白屏。
     渲染前清掉脚本、样式和可能撑破布局的属性，避免邮件 HTML 影响主页面。 */
  var MAIL_DROP_TAGS = {
    script: 1, style: 1, link: 1, meta: 1, base: 1, iframe: 1, frame: 1, frameset: 1,
    object: 1, embed: 1, applet: 1, form: 1, input: 1, button: 1, textarea: 1, select: 1,
    option: 1, svg: 1, math: 1, video: 1, audio: 1, canvas: 1, template: 1, noscript: 1
  };

  function mailSafeNode(html) {
    var doc = null;
    try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch (e) { doc = null; }
    var frag = document.createDocumentFragment();
    if (!doc || !doc.body) return frag;
    var all = doc.body.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var tag = el.tagName.toLowerCase();
      if (MAIL_DROP_TAGS[tag]) { el.parentNode.removeChild(el); continue; }
      var attrs = Array.prototype.slice.call(el.attributes);
      for (var j = 0; j < attrs.length; j++) {
        var name = attrs[j].name.toLowerCase();
        var val = String(attrs[j].value || '');
        if (name.indexOf('on') === 0 || name === 'style' || name === 'class' || name === 'id'
          || name === 'srcset' || name === 'background' || name === 'bgcolor' || name === 'color'
          || name === 'face' || name === 'width' || name === 'height') {
          el.removeAttribute(attrs[j].name);
          continue;
        }
        if ((name === 'href' || name === 'src' || name === 'action')
          && /^\s*(javascript|vbscript|data:text\/html)/i.test(val)) {
          el.removeAttribute(attrs[j].name);
        }
      }
      if (tag === 'a') {
        var href = el.getAttribute('href') || '';
        if (href && !/^(https?:|mailto:)/i.test(href)) el.removeAttribute('href');
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      } else if (tag === 'img') {
        var src = el.getAttribute('src') || '';
        if (src && !/^(https?:|data:image\/|\/api\/)/i.test(src)) el.removeAttribute('src');
        el.setAttribute('loading', 'lazy');
        if (!el.getAttribute('src')) el.parentNode.removeChild(el);
      }
    }
    while (doc.body.firstChild) frag.appendChild(doc.body.firstChild);
    return frag;
  }

  /* ---------- 右侧阅读窗格 ---------- */
  /** 手机上列表与正文互斥：打开邮件后正文占满整屏，返回键回到列表 */
  function setMailReading(on) {
    var wrap = mailState.els && mailState.els.wrap;
    if (wrap) wrap.classList.toggle('is-reading', !!on);
  }

  /** HTML 邮件抽一份纯文本，网页版 iframe 白屏时可以切换查看 */
  function mailHtmlToText(html) {
    var raw = String(html || '');
    if (!raw) return '';
    try {
      var doc = new DOMParser().parseFromString(raw, 'text/html');
      var text = doc.body ? doc.body.textContent : '';
      return String(text || '').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    } catch (e) {
      return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
  }

  function renderReadPane(mail) {
    var read = mailState.els && mailState.els.read;
    if (!read) return;
    clear(read);
    if (!mail) {
      setMailReading(false);
      var empty = ce('div', 'mbx-rempty');
      var pic = ce('div', 'mbx-rempty-icon');
      pic.appendChild(icon('i-mail'));
      empty.appendChild(pic);
      empty.appendChild(ce('div', '', '未选中任何邮件'));
      read.appendChild(empty);
      return;
    }

    try {

    var head = ce('div', 'mbx-rhead');
    var subjRow = ce('div', 'mbx-rsubj');
    var rback = ce('button', 'icon-btn mbx-rback');
    rback.type = 'button';
    rback.title = '返回列表';
    rback.setAttribute('aria-label', '返回列表');
    rback.appendChild(icon('i-back'));
    rback.addEventListener('click', function () {
      mailState.current = '';
      renderReadPane(null);
      renderMailRows();
    });
    subjRow.appendChild(rback);
    subjRow.appendChild(ce('h3', '', mail.subject || '(无主题)'));
    var star = ce('button', 'icon-btn mbx-rstar' + (mail.starred ? ' is-on' : ''));
    star.title = mail.starred ? '取消星标' : '标为星标';
    star.appendChild(icon(mail.starred ? 'i-star-solid' : 'i-star'));
    star.addEventListener('click', function () {
      api('/api/mail/' + mail.id, { method: 'PATCH', body: { starred: !mail.starred } }).then(function () {
        mail.starred = !mail.starred;
        for (var i = 0; i < mailState.list.length; i++) {
          if (mailState.list[i].id === mail.id) mailState.list[i].starred = mail.starred;
        }
        renderMailRows();
        refreshMailCounts();
        // 星标文件夹里取消星标后，这封邮件就不该再留在当前列表
        if (mailState.folder === 'star' && !mail.starred) {
          mailState.current = '';
          loadMailList(true);
          renderReadPane(null);
          return;
        }
        renderReadPane(mail);
      }).catch(function (err) { toast(err.message, true); });
    });
    subjRow.appendChild(star);
    head.appendChild(subjRow);

    var meta = ce('div', 'mbx-rmeta');
    var initial = ce('span', 'mbx-ravatar', (mail.fromName || mail.fromAddr || '?').charAt(0).toUpperCase());
    initial.style.background = 'hsl(' + (hashHue(mail.fromAddr || '') ) + ',58%,52%)';
    meta.appendChild(initial);
    var metaMain = ce('div', 'mbx-rmeta-main');
    var line1 = ce('div', 'mbx-rmeta-line');
    line1.appendChild(ce('b', '', mail.fromName || ''));
    line1.appendChild(ce('span', 'mbx-raddr', '<' + (mail.fromAddr || '') + '>'));
    line1.appendChild(ce('span', 'mbx-rtime', mailFullTime(mail.receivedAt)));
    metaMain.appendChild(line1);
    var line2 = ce('div', 'mbx-rmeta-line is-sub');
    var toText = mail.direction === 'out' || mail.direction === 'draft'
      ? (mail.toAddr || '（未填写收件人）')
      : (mail.toAddr || mailState.address);
    line2.appendChild(ce('span', '', '收件人：' + toText));
    if (mail.ccAddr) line2.appendChild(ce('span', '', '抄送：' + mail.ccAddr));
    metaMain.appendChild(line2);
    meta.appendChild(metaMain);

    var acts = ce('div', 'mbx-racts');
    function act(iconId, title, onClick, label) {
      var b = ce('button', 'mbx-rbtn');
      b.title = title;
      if (iconId) b.appendChild(icon(iconId));
      if (label) b.appendChild(ce('span', '', label));
      b.addEventListener('click', onClick);
      acts.appendChild(b);
      return b;
    }
    if (mail.direction === 'draft') {
      act('i-edit', '继续编辑草稿', function () {
        go('/mail/compose?draft=' + encodeURIComponent(mail.id));
      }, '继续编辑');
    } else {
      if (mail.direction !== 'out') {
        act('i-reply', '回复', function () {
          go('/mail/compose?reply=' + encodeURIComponent(mail.id));
        }, '回复');
      }
      act('i-forward', '转发', function () {
        go('/mail/compose?forward=' + encodeURIComponent(mail.id));
      }, '转发');
    }
    act(null, '标为未读', function () {
      api('/api/mail/' + mail.id, { method: 'PATCH', body: { isRead: false } }).then(function () {
        mail.isRead = false;
        for (var i = 0; i < mailState.list.length; i++) {
          if (mailState.list[i].id === mail.id) mailState.list[i].isRead = false;
        }
        renderMailRows();
        refreshMailCounts();
        toast('已标为未读');
      }).catch(function (err) { toast(err.message, true); });
    }, '标为未读');
    act('i-trash', mail.deletedAt ? '彻底删除' : '移到已删除', function () {
      if (mail.deletedAt) {
        uiConfirm({ message: '彻底删除这封邮件？删除后无法恢复。', okText: '彻底删除' })
          .then(function (ok) { if (ok) mailAct([mail.id], 'delete'); });
      } else {
        mailAct([mail.id], 'trash');
      }
    }, mail.deletedAt ? '彻底删除' : '删除');
    var hasTextBody = String(mail.bodyText || '').trim().length > 0;
    var htmlTooBig = String(mail.bodyHtml || '').length > 200000;
    var showingHtml = !!mail.bodyHtml && mailState.html !== false &&
      (mailState.html === true || (!hasTextBody && !htmlTooBig));
    var more = act('i-more', '更多', function () {
      var items = [];
      if (mail.bodyHtml) {
        items.push({
          label: showingHtml ? '查看纯文本' : '查看网页版',
          onClick: function () {
            mailState.html = !showingHtml;
            renderReadPane(mail);
          }
        });
        items.push('-');
      }
      items.push({ label: '复制发件人地址', onClick: function () { copyText(mail.fromAddr || ''); toast('已复制'); } });
      items.push({
        label: '复制正文',
        onClick: function () {
          copyText(String(mail.bodyText || '').trim() || mailHtmlToText(mail.bodyHtml));
          toast('已复制');
        }
      });
      items.push('-');
      items.push(mail.deletedAt
        ? {
          label: '彻底删除',
          danger: true,
          onClick: function () {
            uiConfirm({ message: '彻底删除这封邮件？', okText: '彻底删除' })
              .then(function (ok) { if (ok) mailAct([mail.id], 'delete'); });
          }
        }
        : { label: '移到已删除', danger: true, onClick: function () { mailAct([mail.id], 'trash'); } });
      openPop(more, items, { align: 'right' });
    });
    more.appendChild(icon('i-down'));
    head.appendChild(meta);
    head.appendChild(acts);
    read.appendChild(head);

    // 只有站外来信才提示「外部邮件」；站内互发不吓人
    if (mail.direction === 'in' && mail.external) {
      var notice = ce('div', 'mbx-notice');
      notice.appendChild(ce('span', '', '外部邮件，注意识别钓鱼与诈骗。'));
      var nx = ce('button', 'mbx-notice-x', '×');
      nx.addEventListener('click', function () { read.removeChild(notice); });
      notice.appendChild(nx);
      read.appendChild(notice);
    }

    var bodyEl = ce('div', 'mbx-rbody');
    var hasHtml = !!mail.bodyHtml;
    var bodyText = String(mail.bodyText || '').trim();
    // HTML-only 的邮件默认走网页版；同时抽取一份纯文本，作为网页版白屏时的兜底。
    // 超大的 HTML 默认不渲染，避免低端手机直接卡成白屏。
    var htmlTooBig = String(mail.bodyHtml || '').length > 200000;
    var plainText = bodyText || mailHtmlToText(mail.bodyHtml);
    var showHtml = hasHtml && mailState.html !== false &&
      (mailState.html === true || (!bodyText && !htmlTooBig));
    if (showHtml) {
      bodyEl.classList.add('is-html');
      // 顶部留一个「查看纯文本」入口，网页版排版不理想时随时能切回可读文本
      var htmlBar = ce('div', 'mbx-html-bar');
      htmlBar.appendChild(ce('span', '', '网页版正文'));
      var fb = ce('button', 'mbx-html-fallback', '查看纯文本');
      fb.type = 'button';
      fb.addEventListener('click', function () {
        mailState.html = false;
        renderReadPane(mail);
      });
      htmlBar.appendChild(fb);
      bodyEl.appendChild(htmlBar);

      var htmlWrap = ce('div', 'mbx-rhtml');
      htmlWrap.appendChild(mailSafeNode(mail.bodyHtml));
      bodyEl.appendChild(htmlWrap);
    } else {
      bodyEl.classList.add('is-text');
      // 有网页版时给个入口，默认先显示纯文本，避免手机浏览器把 iframe 渲染成白屏
      if (hasHtml) {
        var textBar = ce('div', 'mbx-html-bar');
        textBar.appendChild(ce('span', '', '纯文本正文'));
        var htmlBtn = ce('button', 'mbx-html-fallback', '查看网页版');
        htmlBtn.type = 'button';
        htmlBtn.addEventListener('click', function () {
          mailState.html = true;
          renderReadPane(mail);
        });
        textBar.appendChild(htmlBtn);
        bodyEl.appendChild(textBar);
      }
      bodyEl.appendChild(ce('pre', '', plainText || '（没有正文）'));
    }
    read.appendChild(bodyEl);

    if (mail.attachments && mail.attachments.length) {
      var att = ce('div', 'mbx-rattach');
      att.appendChild(ce('div', 'mbx-rattach-title', '附件（' + mail.attachments.length + '）'));
      mail.attachments.forEach(function (a) {
        var mime = String(a.mime || '').toLowerCase();
        var src = '/api/mail/attachment/' + a.id;
        var isImg = mime.indexOf('image/') === 0 && mime !== 'image/svg+xml';
        var isVid = mime.indexOf('video/') === 0;
        // 图片 / 视频附件直接点开预览，其它类型照旧下载
        if (isImg || isVid) {
          var pv = ce('button', 'mbx-attach');
          pv.type = 'button';
          pv.appendChild(icon(isImg ? 'i-image' : 'i-play'));
          pv.appendChild(ce('span', 'mbx-attach-name', a.filename || (isImg ? '图片' : '视频')));
          pv.appendChild(ce('small', '', fmtSize(a.size || 0)));
          pv.addEventListener('click', function () {
            if (isImg) openViewerList([{ src: src, kind: 'image', name: a.filename }], 0);
            else openVideoPlayer({ src: src, name: a.filename || '视频' });
          });
          att.appendChild(pv);
          return;
        }
        var link = ce('a', 'mbx-attach');
        link.href = src;
        link.setAttribute('download', a.filename || 'attachment');
        link.appendChild(icon('i-paperclip'));
        link.appendChild(ce('span', 'mbx-attach-name', a.filename || '附件'));
        link.appendChild(ce('small', '', fmtSize(a.size || 0)));
        att.appendChild(link);
      });
      read.appendChild(att);
    }
    bodyEl.scrollTop = 0;
    setMailReading(true);
    } catch (err) {
      // 任何渲染异常都不要留下空白页：给出可读的兜底内容
      console.error('[mail] read pane failed', err);
      clear(read);
      setMailReading(true);
      var failBox = ce('div', 'mbx-rempty');
      var failIcon = ce('div', 'mbx-rempty-icon');
      failIcon.appendChild(icon('i-mail'));
      failBox.appendChild(failIcon);
      failBox.appendChild(ce('div', '', '邮件内容加载失败'));
      failBox.appendChild(ce('div', 'field-hint', '请返回列表重试，或下载原始邮件查看'));
      read.appendChild(failBox);
    }
  }

  function hashHue(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return h;
  }

/* ===== 16d-mail-account.js ===== */
  /* ------------------------- 邮箱账号：卡片与独立页面 ------------------------- */
  /* 拆出来单独维护，避免 16c-mail.js 过长；页面地址是 /mail/account */

  /* 账号卡片：头像 + 昵称 + 地址（地址右边就是复制图标） */
  function accountCard() {
    var me = S.me || {};
    var box = ce('div', 'pop-account');
    var avatar = userAvatar(me, 40);
    avatar.className += ' pop-avatar';
    box.appendChild(avatar);
    var text = ce('div', 'pop-account-text');
    text.appendChild(ce('div', 'pop-account-name', me.displayName || '未命名'));
    var line = ce('div', 'pop-account-line');
    var addr = ce('span', '', mailState.defaultAddress || mailState.address || '（未开通）');
    addr.title = '点击复制邮箱地址';
    addr.addEventListener('click', function (e) {
      e.stopPropagation();
      copyText(addr.textContent || '');
      toast('邮箱地址已复制');
      closePop();
    });
    line.appendChild(addr);
    var copy = ce('button', 'copy-inline');
    copy.title = '复制邮箱地址';
    copy.setAttribute('aria-label', '复制邮箱地址');
    copy.appendChild(icon('i-copy'));
    copy.addEventListener('click', function (e) {
      e.stopPropagation();
      copyText(addr.textContent || '');
      toast('邮箱地址已复制');
      closePop();
    });
    line.appendChild(copy);
    text.appendChild(line);
    box.appendChild(text);
    return box;
  }

  /** 当前用户的所有地址（含默认 / 启停状态） */
  function myAddresses() {
    if (mailState.addresses && mailState.addresses.length) return mailState.addresses;
    var list = [{
      address: mailState.address || '',
      kind: 'id',
      isDefault: true,
      enabled: true,
      canDelete: false
    }];
    (mailState.aliases || []).forEach(function (a) {
      list.push({ address: a, kind: 'english', isDefault: false, enabled: true, canDelete: true });
    });
    return list;
  }

  /* ---------------------- 邮箱账号（独立页面） ---------------------- */

  function openMailAccount(tab) {
    var me = S.me || {};
    var body = openPanel({ title: '邮箱账号', subtitle: '地址与安全设置', back: '/mail' });
    var wrap = ce('div', 'macc');
    var nav = ce('aside', 'macc-nav');
    var main = ce('div', 'macc-main');
    wrap.appendChild(nav);
    wrap.appendChild(main);
    body.appendChild(wrap);

    var current = tab === 'security' ? 'security' : 'account';
    var TABS = [
      { id: 'account', name: '账号设置' },
      { id: 'security', name: '安全设置' }
    ];

    function renderNav() {
      clear(nav);
      var card = ce('div', 'macc-profile');
      card.appendChild(userAvatar(me, 64));
      card.appendChild(ce('div', 'macc-profile-name', me.displayName || ''));
      card.appendChild(ce('div', 'macc-profile-mail', mailState.defaultAddress || mailState.address || ''));
      nav.appendChild(card);
      TABS.forEach(function (t) {
        var b = ce('button', 'macc-tab' + (current === t.id ? ' is-on' : ''), t.name);
        b.addEventListener('click', function () {
          if (current === t.id) return;
          current = t.id;
          renderNav();
          render();
        });
        nav.appendChild(b);
      });
    }

    function section(title) {
      var box = ce('section', 'macc-section');
      box.appendChild(ce('h3', 'macc-h3', title));
      main.appendChild(box);
      return box;
    }

    function syncAddresses(d) {
      if (d && d.addresses) mailState.addresses = d.addresses;
      if (d && d.defaultAddress) mailState.defaultAddress = d.defaultAddress;
      if (d && d.aliases) mailState.aliases = d.aliases;
      renderNav();
      render();
    }

    function post(url, payload) {
      return api(url, { method: 'POST', body: payload }).then(syncAddresses);
    }

    function addressRow(item) {
      var row = ce('div', 'macc-addr' +
        (item.isDefault ? ' is-primary' : '') +
        (item.enabled === false ? ' is-off' : ''));
      row.appendChild(icon(item.kind === 'id' ? 'i-inbox' : 'i-mail'));

      var text = ce('div', 'macc-addr-text');
      text.appendChild(ce('b', '', item.address));
      text.appendChild(ce('span', '', item.kind === 'id' ? '数字 ID 地址' : '英文地址'));
      row.appendChild(text);

      if (item.isDefault) row.appendChild(ce('span', 'macc-tag', '默认'));
      if (item.enabled === false) row.appendChild(ce('span', 'macc-tag is-off', '已停用'));

      var ops = ce('div', 'macc-ops');
      var copy = ce('button', 'copy-inline');
      copy.title = '复制地址';
      copy.appendChild(icon('i-copy'));
      copy.addEventListener('click', function () {
        copyText(item.address);
        toast('地址已复制');
      });
      ops.appendChild(copy);

      if (!item.isDefault) {
        var setDef = ce('button', 'macc-op', '设为默认');
        setDef.addEventListener('click', function () {
          post('/api/mail/default', { address: item.address })
            .then(function () { toast('已设为默认地址'); })
            .catch(function (e) { toast(e.message, true); });
        });
        ops.appendChild(setDef);
      }

      var toggle = ce('button', 'macc-op', item.enabled === false ? '启用' : '停用');
      toggle.addEventListener('click', function () {
        post('/api/mail/addresses/toggle', { address: item.address, enabled: item.enabled === false })
          .then(function () {
            toast(item.enabled === false ? '已启用' : '已停用，发来的邮件会被退回');
          })
          .catch(function (e) { toast(e.message, true); });
      });
      ops.appendChild(toggle);

      if (item.canDelete) {
        var del = ce('button', 'macc-op is-danger', '删除');
        del.addEventListener('click', function () {
          uiConfirm({ message: '删除 ' + item.address + ' ？', okText: '删除' }).then(function (ok) {
            if (!ok) return;
            api('/api/mail/addresses', { method: 'DELETE', body: { address: item.address } })
              .then(function (d) {
                syncAddresses(d);
                toast('已删除');
              })
              .catch(function (e) { toast(e.message, true); });
          });
        });
        ops.appendChild(del);
      }
      row.appendChild(ops);
      return row;
    }

    function createForm(box) {
      var form = ce('div', 'macc-form');
      var field = ce('label', 'macc-field');
      var input = ce('input');
      input.placeholder = '想要的英文名，如 demo';
      input.maxLength = 24;
      input.autocomplete = 'off';
      input.name = 'mail-local';
      field.appendChild(input);
      field.appendChild(ce('span', 'macc-suffix', '@' + (mailState.domain || 'mail.example.com')));
      form.appendChild(field);

      var btn = ce('button', 'btn btn-primary', '创建');
      var tip = ce('div', 'macc-hint', '');
      btn.addEventListener('click', function () {
        var local = input.value.trim().toLowerCase();
        if (!local) { toast('先起个英文名', true); input.focus(); return; }
        btn.disabled = true;
        btn.textContent = '创建中…';
        api('/api/mail/addresses', { method: 'POST', body: { local: local } }).then(function (d) {
          btn.disabled = false;
          btn.textContent = '创建';
          toast('已创建 ' + d.address);
          syncAddresses(d);
        }).catch(function (e) {
          btn.disabled = false;
          btn.textContent = '创建';
          tip.textContent = e.message;
          tip.classList.add('is-error');
          input.focus();
        });
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); btn.click(); }
      });
      form.appendChild(btn);
      box.appendChild(form);
      box.appendChild(tip);
    }

    function render() {
      clear(main);
      var list = myAddresses();
      var english = list.filter(function (a) { return a.kind === 'english'; });

      if (current === 'account') {
        var sec = section('邮箱地址');
        var box = ce('div', 'macc-list');
        list.forEach(function (item) { box.appendChild(addressRow(item)); });
        sec.appendChild(box);
        if (!english.length) createForm(sec);
        return;
      }

      var s1 = section('邮箱安全');
      var rows = ce('div', 'macc-kv');
      rows.appendChild(ce('span', '', '已启用地址'));
      rows.appendChild(ce('b', '', String(list.filter(function (a) { return a.enabled !== false; }).length) + ' 个'));
      s1.appendChild(rows);
      var rows2 = ce('div', 'macc-kv');
      rows2.appendChild(ce('span', '', '未读邮件'));
      rows2.appendChild(ce('b', '', String(S.mailUnread || 0) + ' 封'));
      s1.appendChild(rows2);

      var s2 = section('登录密码');
      var pwd = ce('button', 'btn btn-sm', '前往账号设置');
      pwd.addEventListener('click', function () { openSettings(); });
      s2.appendChild(pwd);

      var s3 = section('清理数据');
      var clearBtn = ce('button', 'btn btn-sm btn-danger', '清空已删除');
      clearBtn.addEventListener('click', function () {
        uiConfirm({ message: '彻底删除「已删除」里的全部邮件？', okText: '清空' }).then(function (ok) {
          if (!ok) return;
          api('/api/mail?folder=trash&limit=80').then(function (d) {
            var ids = (d.mails || []).map(function (m) { return m.id; });
            if (!ids.length) { toast('已删除里是空的'); return null; }
            return api('/api/mail/batch', { method: 'POST', body: { ids: ids, action: 'delete' } });
          }).then(function (r) {
            if (!r) return;
            toast('已清空');
            refreshMailCounts();
          }).catch(function (e) { toast(e.message, true); });
        });
      });
      s3.appendChild(clearBtn);
    }

    api('/api/mail/me').then(function (d) {
      mailState.address = d.address || '';
      mailState.defaultAddress = d.defaultAddress || d.address || '';
      mailState.aliases = d.aliases || [];
      mailState.addresses = d.addresses || [];
      mailState.domain = d.domain || '';
      renderNav();
      render();
    }).catch(function (e) { toast(e.message, true); });

    renderNav();
    render();
  }

/* ===== 16e-mail-compose.js ===== */
  /* --------------------------- 写信 / 回复 / 转发 --------------------------- */
  /* 整页编辑器：发件地址、收件人（可联想最近联系人）、抄送密送、富文本正文、附件。
     附件随发送请求一起以 base64 传给服务端（单件 10MB / 合计 20MB）。 */

  var mailCompose = null;

  var MAIL_MAX_FILE = 10 * 1024 * 1024;
  var MAIL_MAX_TOTAL = 28 * 1024 * 1024;

  function mailEscape(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function mailTextToHtml(text) {
    var lines = String(text || '').split('\n');
    var out = '';
    lines.forEach(function (line) {
      out += '<div>' + (line ? mailEscape(line) : '<br>') + '</div>';
    });
    return out;
  }

  function mailSplitAddr(value) {
    return String(value || '').split(/[,;]/).map(function (x) {
      return x.trim().toLowerCase();
    }).filter(function (x) { return x && x.indexOf('@') > 0; });
  }

  function mailQuoteText(mail) {
    var who = mail.fromName ? (mail.fromName + ' <' + mail.fromAddr + '>') : mail.fromAddr;
    var head = '\n\n------------------ 原始邮件 ------------------\n'
      + '发件人: ' + (who || '') + '\n'
      + '发送时间: ' + mailFullTime(mail.receivedAt) + '\n'
      + '收件人: ' + (mail.toAddr || '') + '\n'
      + '主题: ' + (mail.subject || '') + '\n\n';
    return head + String(mail.bodyText || '');
  }

  function mailEsc(text) {
    return String(text || '').replace(/[&<>]/g, function (c) {
      return c === '&' ? '&amp;' : (c === '<' ? '&lt;' : '&gt;');
    });
  }

  /** 回复引用：一句「在…写道」+ 左侧竖线的引用块，正文只保留纯文本 */
  function mailQuoteHtml(mail) {
    var who = mail.fromName ? (mail.fromName + ' <' + mail.fromAddr + '>') : mail.fromAddr;
    var body = String(mail.bodyText || '').trim();
    if (!body) {
      body = String(mail.bodyHtml || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
    var text = mailEsc(body).replace(/\n/g, '<br>');
    return '<div class="mail-quote">'
      + '<div class="mail-quote-head">在 ' + mailEsc(mailFullTime(mail.receivedAt)) + '，'
      + mailEsc(who || '') + ' 写道：</div>'
      + '<blockquote>' + text + '</blockquote>'
      + '</div>';
  }

  function mailStripPrefix(subject, prefix) {
    var s = String(subject || '').trim();
    var rx = new RegExp('^' + prefix + '\\s*:\\s*', 'i');
    return s.replace(rx, '');
  }

  /* ------------------------------ 页面骨架 ------------------------------ */

  /** 可发信的地址：启用中的地址，默认地址排在最前 */
  function enabledAddresses() {
    var list = (mailState.addresses || []).filter(function (a) { return a.enabled !== false; });
    if (!list.length) {
      return [mailState.defaultAddress || mailState.address].concat(mailState.aliases || []).filter(Boolean);
    }
    var names = list.map(function (a) { return a.address; });
    var def = mailState.defaultAddress;
    if (def && names.indexOf(def) >= 0) {
      names = [def].concat(names.filter(function (a) { return a !== def; }));
    }
    return names;
  }

  function openMailComposer(opts) {
    var o = opts || {};
    var st = {
      id: o.draftId || '',
      from: '',
      addresses: enabledAddresses(),
      to: [], cc: [], bcc: [],
      subject: '',
      replyToId: '',
      files: [],
      dirty: false,
      rev: 0,
      saving: false,
      savePromise: null,
      savePending: false,
      saveTimer: 0,
      sending: false,
      sendQueued: false,
      discardQueued: false,
      editor: null
    };
    mailCompose = st;

    var sendBtn = ce('button', 'btn btn-sm btn-primary', '发送');
    sendBtn.disabled = true;
    sendBtn.addEventListener('click', function () { mailComposeSend(st); });
    st.sendBtn = sendBtn;

    var title = '写信';
    if (o.forwardId) title = '转发邮件';
    else if (o.replyId) title = '回复邮件';
    else if (o.draftId) title = '编辑草稿';

    var body = openPanel({
      title: title,
      subtitle: '从自己的邮箱地址发出',
      className: 'panel-mail-compose',
      back: '/mail',
      headRight: sendBtn
    });

    var wrap = ce('div', 'mailc');
    var inner = ce('div', 'mailc-inner');
    wrap.appendChild(inner);
    body.appendChild(wrap);

    /* 发件人 */
    var fromRow = ce('div', 'mailc-row');
    fromRow.appendChild(ce('span', 'mailc-label', '发件人'));
    var fromBtn = ce('button', 'mailc-frombtn');
    fromRow.appendChild(fromBtn);
    inner.appendChild(fromRow);

    function renderFrom() {
      clear(fromBtn);
      fromBtn.appendChild(ce('span', '', st.from || '加载中…'));
      if (st.addresses.length > 1) fromBtn.appendChild(icon('i-down'));
    }
    fromBtn.addEventListener('click', function () {
      if (st.addresses.length < 2) return;
      openPop(fromBtn, st.addresses.map(function (addr) {
        return {
          label: addr,
          onClick: function () {
            st.from = addr;
            renderFrom();
            mailComposeTouch(st);
          }
        };
      }));
    });
    renderFrom();
    st.renderFrom = renderFrom;

    /* 收件人 / 抄送 / 密送 */
    var toRow = ce('div', 'mailc-row');
    toRow.appendChild(ce('span', 'mailc-label', '收件人'));
    var toHost = ce('div', 'mailc-host');
    toRow.appendChild(toHost);
    var ccToggle = ce('button', 'mailc-cctoggle', '抄送');
    var bccToggle = ce('button', 'mailc-cctoggle', '密送');
    toRow.appendChild(ccToggle);
    toRow.appendChild(bccToggle);
    inner.appendChild(toRow);
    st.toField = mailAddrField(st, 'to', toHost);

    var ccRow = ce('div', 'mailc-row is-hidden');
    ccRow.appendChild(ce('span', 'mailc-label', '抄送'));
    var ccHost = ce('div', 'mailc-host');
    ccRow.appendChild(ccHost);
    inner.appendChild(ccRow);
    st.ccField = mailAddrField(st, 'cc', ccHost);

    var bccRow = ce('div', 'mailc-row is-hidden');
    bccRow.appendChild(ce('span', 'mailc-label', '密送'));
    var bccHost = ce('div', 'mailc-host');
    bccRow.appendChild(bccHost);
    inner.appendChild(bccRow);
    st.bccField = mailAddrField(st, 'bcc', bccHost);

    st.ccRow = ccRow;
    st.bccRow = bccRow;
    // 抄送、密送各自独立展开，点哪个只出现哪个
    st.showCc = function () {
      if (st.cc && st.cc.length) {
        ccRow.classList.remove('is-hidden');
        ccToggle.classList.add('is-on');
      }
      if (st.bcc && st.bcc.length) {
        bccRow.classList.remove('is-hidden');
        bccToggle.classList.add('is-on');
      }
    };
    ccToggle.addEventListener('click', function () {
      var show = ccRow.classList.contains('is-hidden');
      ccRow.classList.toggle('is-hidden', !show);
      ccToggle.classList.toggle('is-on', show);
      if (show) st.ccField.focus();
    });
    bccToggle.addEventListener('click', function () {
      var show = bccRow.classList.contains('is-hidden');
      bccRow.classList.toggle('is-hidden', !show);
      bccToggle.classList.toggle('is-on', show);
      if (show) st.bccField.focus();
    });

    /* 主题 */
    var subjRow = ce('div', 'mailc-row');
    subjRow.appendChild(ce('span', 'mailc-label', '主题'));
    var subject = ce('input', 'mailc-subject');
    subject.type = 'text';
    subject.placeholder = '邮件主题';
    subject.maxLength = 300;
    subjRow.appendChild(subject);
    inner.appendChild(subjRow);
    st.subjectEl = subject;
    subject.addEventListener('input', function () {
      st.subject = subject.value;
      mailComposeTouch(st);
    });

    /* 正文 */
    var editorWrap = ce('div', 'mailc-editor');
    var tools = ce('div', 'mailc-tools');
    editorWrap.appendChild(tools);
    var editor = ce('div', 'mailc-body');
    editor.setAttribute('contenteditable', 'true');
    editor.setAttribute('spellcheck', 'false');
    editorWrap.appendChild(editor);
    inner.appendChild(editorWrap);
    st.editor = editor;

    function tool(label, title, onClick, cls) {
      var b = ce('button', 'mailc-tool' + (cls ? ' ' + cls : ''), label);
      b.type = 'button';
      b.title = title;
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', onClick);
      tools.appendChild(b);
      return b;
    }
    tool('B', '加粗', function () { mailCmd('bold'); }, 'is-bold');
    tool('I', '斜体', function () { mailCmd('italic'); }, 'is-italic');
    tool('U', '下划线', function () { mailCmd('underline'); }, 'is-under');
    tool('S', '删除线', function () { mailCmd('strikeThrough'); }, 'is-strike');
    tool('A-', '字号变小', function () { mailCmd('fontSize', '2'); });
    tool('A+', '字号变大', function () { mailCmd('fontSize', '5'); });
    tool('A', '文字颜色', function () {
      var color = window.prompt('文字颜色（如 #d9534f 或 red）', '#d9534f');
      if (color) mailCmd('foreColor', color);
    }, 'is-color');
    tool('▨', '文字底色', function () {
      var color = window.prompt('底色（如 #fff3b0）', '#fff3b0');
      if (color) mailCmd('hiliteColor', color);
    });
    tool('≡左', '左对齐', function () { mailCmd('justifyLeft'); });
    tool('≡中', '居中', function () { mailCmd('justifyCenter'); });
    tool('≡右', '右对齐', function () { mailCmd('justifyRight'); });
    tool('• 列表', '无序列表', function () { mailCmd('insertUnorderedList'); });
    tool('1. 列表', '有序列表', function () { mailCmd('insertOrderedList'); });
    tool('引用', '引用块', function () { mailCmd('formatBlock', 'blockquote'); });
    tool('代码', '代码块', function () { mailCmd('formatBlock', 'pre'); });
    tool('链接', '插入链接', function () {
      var url = window.prompt('链接地址（以 http:// 或 https:// 开头）', 'https://');
      if (!url) return;
      if (!/^https?:\/\//i.test(url)) { toast('只支持 http/https 链接', true); return; }
      mailCmd('createLink', url);
    });
    tool('分割线', '插入分割线', function () { mailCmd('insertHorizontalRule'); });
    tool('清除格式', '清除格式', function () { mailCmd('removeFormat'); });

    editor.addEventListener('input', function () { mailComposeTouch(st); });
    editor.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        mailComposeSend(st);
      }
    });
    editor.addEventListener('paste', function (e) {
      var files = e.clipboardData && e.clipboardData.files;
      if (files && files.length) {
        e.preventDefault();
        mailAddFiles(st, files);
      }
    });

    /* 附件 */
    var attachBar = ce('div', 'mailc-attachbar');
    var pick = ce('button', 'mailc-attachbtn');
    pick.type = 'button';
    pick.appendChild(icon('i-paperclip'));
    pick.appendChild(ce('span', '', '添加附件'));
    var fileInput = ce('input');
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.hidden = true;
    pick.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      mailAddFiles(st, fileInput.files);
      fileInput.value = '';
    });
    attachBar.appendChild(pick);
    attachBar.appendChild(fileInput);
    var hint = ce('span', 'mailc-hint', '单个不超过 10MB，合计 20MB');
    attachBar.appendChild(hint);
    inner.appendChild(attachBar);
    st.attachHint = hint;

    var attBox = ce('div', 'mailc-files');
    inner.appendChild(attBox);
    st.attBox = attBox;

    /* 底部操作 */
    var foot = ce('div', 'mailc-foot');
    var saveBtn = ce('button', 'btn btn-sm', '存草稿');
    saveBtn.addEventListener('click', function () { mailComposeSave(st, false); });
    var dropBtn = ce('button', 'btn btn-sm btn-ghost', '丢弃');
    dropBtn.addEventListener('click', function () { mailComposeDiscard(st); });
    foot.appendChild(saveBtn);
    foot.appendChild(dropBtn);
    foot.appendChild(ce('span', 'mailc-tip', 'Ctrl / ⌘ + Enter 发送；自动保存草稿'));
    inner.appendChild(foot);

    /* 拖拽附件 */
    wrap.addEventListener('dragover', function (e) {
      e.preventDefault();
      wrap.classList.add('is-drag');
    });
    wrap.addEventListener('dragleave', function (e) {
      if (e.target === wrap) wrap.classList.remove('is-drag');
    });
    wrap.addEventListener('drop', function (e) {
      e.preventDefault();
      wrap.classList.remove('is-drag');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        mailAddFiles(st, e.dataTransfer.files);
      }
    });

    // 返回前先把没存完的内容落成草稿（SPA 跳转不会中断已发出的请求）
    var backBtn = $('#pageHost .panel-back');
    if (backBtn) {
      backBtn.addEventListener('click', function () {
        if (st.dirty && !st.sending) mailComposeSave(st, true);
      });
    }

    mailComposeLoad(st, o);
  }

  function mailCmd(cmd, value) {
    try { document.execCommand(cmd, false, value || null); } catch (e) { /* 忽略 */ }
  }

  /* ------------------------------ 地址输入框 ------------------------------ */

  function mailAddrField(st, key, host) {
    var field = ce('div', 'mailc-field');
    var chips = ce('div', 'mailc-chips');
    var input = ce('input', 'mailc-input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.placeholder = key === 'to' ? '填写收件人邮箱，回车确认'
      : (key === 'cc' ? '抄送地址' : '密送地址');
    field.appendChild(chips);
    field.appendChild(input);
    host.appendChild(field);

    var ac = ce('div', 'mailc-ac');
    ac.hidden = true;
    field.appendChild(ac);

    function render() {
      clear(chips);
      st[key].forEach(function (addr, i) {
        var chip = ce('span', 'mailc-chip');
        chip.appendChild(ce('span', '', addr));
        var x = ce('button', 'mailc-chip-x', '×');
        x.type = 'button';
        x.title = '移除';
        x.addEventListener('mousedown', function (e) { e.preventDefault(); });
        x.addEventListener('click', function () {
          st[key].splice(i, 1);
          render();
          mailComposeTouch(st);
        });
        chip.appendChild(x);
        chips.appendChild(chip);
      });
    }

    function add(raw) {
      var parts = String(raw || '').split(/[,;\s]+/);
      parts.forEach(function (raw1) {
        var a = raw1.trim().toLowerCase().replace(/^<|>$/g, '');
        if (!a) return;
        if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(a)) {
          toast('邮箱地址格式不对：' + a, true);
          return;
        }
        if (st[key].indexOf(a) >= 0) return;
        if (st[key].length >= 20) { toast('最多 20 个地址', true); return; }
        st[key].push(a);
      });
      input.value = '';
      ac.hidden = true;
      render();
      mailComposeTouch(st);
    }

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
        if (!input.value.trim()) return;
        e.preventDefault();
        add(input.value);
      } else if (e.key === 'Backspace' && !input.value && st[key].length) {
        st[key].pop();
        render();
        mailComposeTouch(st);
      } else if (e.key === 'Escape') {
        ac.hidden = true;
      }
    });

    var timer = 0;
    input.addEventListener('input', function () {
      var q = input.value.trim();
      clearTimeout(timer);
      if (q.length < 1) { ac.hidden = true; return; }
      timer = setTimeout(function () {
        api('/api/mail/contacts?q=' + encodeURIComponent(q)).then(function (d) {
          var list = d.contacts || [];
          clear(ac);
          if (!list.length) { ac.hidden = true; return; }
          list.forEach(function (c) {
            var item = ce('button', 'mailc-acitem');
            item.type = 'button';
            item.appendChild(ce('b', '', c.name || c.address));
            if (c.name) item.appendChild(ce('span', '', c.address));
            item.addEventListener('mousedown', function (e) { e.preventDefault(); });
            item.addEventListener('click', function () {
              add(c.address);
              input.focus();
            });
            ac.appendChild(item);
          });
          ac.hidden = false;
        }).catch(function () { ac.hidden = true; });
      }, 220);
    });
    input.addEventListener('blur', function () {
      setTimeout(function () { ac.hidden = true; }, 180);
    });
    field.addEventListener('click', function () { input.focus(); });

    render();
    return {
      field: field,
      render: render,
      add: add,
      focus: function () { input.focus(); },
      set: function (list) {
        st[key] = (list || []).slice();
        render();
      }
    };
  }

  /* ------------------------------ 附件 ------------------------------ */

  function mailAddFiles(st, fileList) {
    var list = Array.prototype.slice.call(fileList || []);
    if (!list.length) return;
    var total = st.files.reduce(function (n, f) { return n + f.content.length; }, 0);

    list.forEach(function (file) {
      if (st.files.length >= 5) { toast('最多 5 个附件', true); return; }
      if (file.size > MAIL_MAX_FILE) { toast('「' + file.name + '」超过 10MB', true); return; }
      var reader = new FileReader();
      reader.onload = function () {
        var raw = String(reader.result || '');
        var content = raw.slice(raw.indexOf(',') + 1);
        if (total + content.length > MAIL_MAX_TOTAL) { toast('附件总大小超过 20MB，请分开发送', true); return; }
        total += content.length;
        st.files.push({
          name: file.name || '附件',
          mime: file.type || 'application/octet-stream',
          size: file.size || 0,
          content: content
        });
        renderMailFiles(st);
        mailComposeTouch(st);
      };
      reader.onerror = function () { toast('读取「' + file.name + '」失败', true); };
      reader.readAsDataURL(file);
    });
  }

  function renderMailFiles(st) {
    if (!st.attBox) return;
    clear(st.attBox);
    st.files.forEach(function (f, i) {
      var row = ce('div', 'mailc-file');
      row.appendChild(icon('i-paperclip'));
      row.appendChild(ce('span', 'mailc-file-name', f.name));
      row.appendChild(ce('small', '', fmtSize(f.size)));
      var x = ce('button', 'mailc-file-x', '×');
      x.type = 'button';
      x.title = '移除附件';
      x.addEventListener('click', function () {
        st.files.splice(i, 1);
        renderMailFiles(st);
        mailComposeTouch(st);
      });
      row.appendChild(x);
      st.attBox.appendChild(row);
    });
    if (st.attachHint) st.attachHint.hidden = st.files.length > 0;
  }

  /* ------------------------------ 数据加载 ------------------------------ */

  function mailComposeLoad(st, opts) {
    var needMe = api('/api/mail/me').then(function (d) {
      mailState.address = d.address || '';
      mailState.defaultAddress = d.defaultAddress || d.address || '';
      mailState.aliases = d.aliases || [];
      mailState.addresses = d.addresses || [];
      var merged = enabledAddresses().concat(st.addresses || []);
      st.addresses = merged.filter(function (a, i) {
        return a && merged.indexOf(a) === i;
      });
      if (!st.from) st.from = mailState.defaultAddress || mailState.address;
      if (st.renderFrom) st.renderFrom();
    }).catch(function () { /* 忽略 */ });

    var needMail = null;
    if (opts.draftId) {
      needMail = api('/api/mail/' + encodeURIComponent(opts.draftId)).then(function (d) {
        var m = d.mail || {};
        st.id = m.id || st.id;
        st.from = m.fromAddr || st.from;
        st.subject = m.subject === '(无主题)' ? '' : (m.subject || '');
        st.replyToId = m.replyToId || '';
        st.toField.set(mailSplitAddr(m.toAddr));
        st.ccField.set(mailSplitAddr(m.ccAddr));
        st.bccField.set(mailSplitAddr(m.bccAddr));
        st.subjectEl.value = st.subject;
        if (m.bodyHtml) st.editor.innerHTML = m.bodyHtml;
        else st.editor.textContent = m.bodyText || '';
        st.files = (m.attachments || []).filter(function (a) { return a.content; }).map(function (a) {
          return { name: a.filename || '附件', mime: a.mime, size: a.size, content: a.content };
        });
        renderMailFiles(st);
      });
    } else if (opts.replyId || opts.forwardId) {
      var id = opts.replyId || opts.forwardId;
      needMail = api('/api/mail/' + encodeURIComponent(id)).then(function (d) {
        var m = d.mail || {};
        if (opts.replyId) {
          st.toField.set([m.fromAddr]);
          st.subjectEl.value = /^re\s*:/i.test(m.subject || '') ? m.subject : ('Re: ' + (m.subject || ''));
          st.replyToId = m.id || '';
          var extra = mailSplitAddr(m.ccAddr).filter(function (a) {
            return a !== m.fromAddr && st.addresses.indexOf(a) < 0;
          });
          if (extra.length) {
            st.ccField.set(extra);
            if (st.showCc) st.showCc();
          }
        } else {
          var subj = mailStripPrefix(m.subject === '(无主题)' ? '' : m.subject, 'fwd');
          st.subjectEl.value = 'Fwd: ' + subj;
        }
        st.subject = st.subjectEl.value;
        // 引用原文用 QQ 邮箱那种折叠块，比一串「原始邮件」横线清爽
        st.editor.innerHTML = '<div><br></div>' + mailQuoteHtml(m);
      });
    }

    Promise.all([needMe, needMail]).then(function () {
      // 草稿/回复内容加载完才允许发送，避免点到半加载状态
      st.ready = true;
      if (st.sendBtn) st.sendBtn.disabled = false;
      // 只把焦点放在收件人上：延迟聚焦正文会抢走正在输入的内容
      if (!st.to.length) st.toField.focus();
      else if (st.editor) st.editor.focus();
    }).catch(function (e) {
      st.ready = true;
      if (st.sendBtn) st.sendBtn.disabled = false;
      toast(e.message, true);
    });
  }

  /* ------------------------------ 草稿 ------------------------------ */

  function mailComposeTouch(st) {
    if (!st || st.sending) return;
    st.dirty = true;
    st.rev = (st.rev || 0) + 1;
    clearTimeout(st.saveTimer);
    st.saveTimer = setTimeout(function () { mailComposeSave(st, true); }, 900);
  }

  function mailComposeHtml(st) {
    var editor = st.editor;
    if (!editor) return '';
    var html = editor.innerHTML || '';
    if (!/<(div|br|p|b|i|u|span|ul|ol|li|a|blockquote)\b/i.test(html)) {
      return mailTextToHtml(editor.innerText || '');
    }
    return html.replace(/<br>\s*$/i, '');
  }

  function mailComposePayload(st) {
    var text = st.editor ? (st.editor.innerText || '') : '';
    return {
      id: st.id || '',
      draftId: st.id || '',
      from: st.from,
      to: st.to,
      cc: st.cc,
      bcc: st.bcc,
      subject: st.subjectEl ? st.subjectEl.value : '',
      text: text,
      html: mailComposeHtml(st),
      replyToId: st.replyToId || '',
      attachments: st.files.map(function (f) {
        return { name: f.name, mime: f.mime, content: f.content };
      })
    };
  }

  function mailComposeEmpty(payload) {
    return !payload.to.length && !payload.cc.length && !payload.bcc.length
      && !String(payload.subject || '').trim() && !String(payload.text || '').trim()
      && !payload.attachments.length;
  }

  function mailComposeSave(st, silent) {
    if (!st || st.sending) return Promise.resolve();
    clearTimeout(st.saveTimer);
    var payload = mailComposePayload(st);
    if (mailComposeEmpty(payload)) return Promise.resolve();
    // 上一笔保存还没回来：记一下，等它完成后把最新内容再存一次
    if (st.saving) {
      st.savePending = true;
      return st.savePromise || Promise.resolve();
    }
    var rev = st.rev || 0;
    st.saving = true;
    st.savePromise = api('/api/mail/drafts', { method: 'POST', body: payload }).then(function (d) {
      st.saving = false;
      st.savePromise = null;
      if (d.id) st.id = d.id;
      // 保存期间又改过内容就保持 dirty，下面会自动补存一次
      if (rev === (st.rev || 0)) st.dirty = false;
      if (!silent) toast('草稿已保存');
      if (st.savePending || (st.dirty && rev !== (st.rev || 0))) {
        st.savePending = false;
        return mailComposeSave(st, true);
      }
      return d;
    }).catch(function (e) {
      st.saving = false;
      st.savePromise = null;
      if (!silent) toast(e.message, true);
    });
    return st.savePromise;
  }

  function mailComposeSend(st) {
    if (!st || st.sending) return;
    if (!st.ready) { toast('内容还在加载，稍等一下', true); return; }
    // 草稿自动保存还在飞行中：先等它落库，否则发完信草稿可能又被写回来
    if (st.saving) {
      if (!st.sendQueued) {
        st.sendQueued = true;
        (st.savePromise || Promise.resolve()).then(function () {
          st.sendQueued = false;
          mailComposeSend(st);
        });
      }
      return;
    }
    var payload = mailComposePayload(st);
    if (!payload.to.length) { toast('请先填写收件人', true); st.toField.focus(); return; }
    if (!String(payload.text || '').trim() && payload.html.replace(/<[^>]+>/g, '').trim() === '') {
      toast('正文不能为空', true);
      st.editor.focus();
      return;
    }
    st.sending = true;
    clearTimeout(st.saveTimer);
    st.sendBtn.disabled = true;
    st.sendBtn.textContent = '发送中…';

    api('/api/mail/send', { method: 'POST', body: payload }).then(function () {
      st.dirty = false;
      toast('邮件已发送');
      if (mailState.folder === 'draft') mailState.folder = 'inbox';
      go('/mail');
    }).catch(function (e) {
      st.sending = false;
      st.sendBtn.disabled = false;
      st.sendBtn.textContent = '发送';
      toast(e.message, true);
      // 发送失败时把内容存成草稿，别让用户白写
      mailComposeSave(st, true);
    });
  }

  function mailComposeDiscard(st) {
    if (!st) return;
    clearTimeout(st.saveTimer);
    if (st.saving) {
      if (!st.discardQueued) {
        st.discardQueued = true;
        (st.savePromise || Promise.resolve()).then(function () {
          st.discardQueued = false;
          mailComposeDiscard(st);
        });
      }
      return;
    }
    if (!st.id) { go('/mail'); return; }
    uiConfirm({ message: '丢弃这封草稿？丢弃后无法恢复。', okText: '丢弃' }).then(function (ok) {
      if (!ok) return;
      api('/api/mail/drafts/' + encodeURIComponent(st.id), { method: 'DELETE' })
        .then(function () { toast('草稿已丢弃'); go('/mail'); })
        .catch(function (e) { toast(e.message, true); });
    });
  }

/* ===== 16f-file-tools.js ===== */
  /* --------------------------- 视频播放 / 文件预览与编辑器 --------------------------- */
  // 视频：消息里只放首帧封面，点开用完整播放器（进度、音量、倍速、全屏、下载）。
  // 文件：点击消息里的文件卡片打开预览；文本/代码直接在应用内编辑，
  //       可保存到记录、发布到当前会话或下载。

  /* --------------------------------- 下载 ---------------------------------- */

  // 同源 fetch 拿 blob 再存：链接带 content-disposition 时最稳，也能带上原始文件名
  function saveMediaAs(src, name) {
    var fallback = function () {
      var a = ce('a');
      a.href = src;
      a.setAttribute('download', name || 'file');
      a.setAttribute('rel', 'noopener');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };
    fetch(src, { credentials: 'same-origin' }).then(function (res) {
      if (!res.ok) throw new Error('下载失败');
      return res.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = ce('a');
      a.href = url;
      a.download = name || 'file';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    }).catch(fallback);
  }

  /* -------------------------------- 视频气泡 -------------------------------- */

  function videoBubbleEl(m) {
    var media = m.media || {};
    var wrap = ce('div', 'bubble media video-bubble');
    var box = ce('button', 'vb');
    box.type = 'button';
    box.setAttribute('aria-label', '播放视频');
    var video = ce('video', 'vb-frame');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    // #t=0.1 让 Safari / Chrome 把首帧当封面显示出来
    video.src = '/api/media/' + media.id + '#t=0.1';
    if (media.width && media.height) video.style.aspectRatio = media.width + ' / ' + media.height;
    box.appendChild(video);

    var play = ce('span', 'vb-play');
    play.appendChild(icon('i-play'));
    box.appendChild(play);

    var dur = ce('span', 'vb-dur', '0:00');
    box.appendChild(dur);
    box.appendChild(ce('span', 'vb-tag', '视频'));

    video.addEventListener('loadedmetadata', function () {
      if (isFinite(video.duration) && video.duration > 0) dur.textContent = fmtVoiceDur(video.duration);
      onMediaLoaded();
    });

    box.addEventListener('click', function () {
      openVideoPlayer({ src: '/api/media/' + media.id, name: media.name || '视频' });
    });
    wrap.appendChild(box);
    return bubbleWithText(wrap, m);
  }

  /* ------------------------------- 视频播放器 ------------------------------- */

  var videoPlayerCleanup = null;

  function closeVideoPlayer() {
    var fn = videoPlayerCleanup;
    videoPlayerCleanup = null;
    if (fn) fn();
  }

  function openVideoPlayer(item) {
    if (!item || !item.src) return;
    closeVideoPlayer();
    var root = $('#viewerRoot');
    clear(root);

    var mask = ce('div', 'vp');
    var stage = ce('div', 'vp-stage');
    var video = ce('video', 'vp-video');
    video.src = item.src;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    // 打开播放器就是要看视频：让浏览器尽量提前缓冲，播放/拖动都更跟手
    video.preload = 'auto';
    video.setAttribute('preload', 'auto');
    stage.appendChild(video);

    // 缓冲中显示的转圈：网络慢时给出明确反馈，不会看起来像卡死
    var spin = ce('div', 'vp-spin');
    stage.appendChild(spin);

    var bigPlay = ce('button', 'vp-bigplay');
    bigPlay.type = 'button';
    bigPlay.setAttribute('aria-label', '播放');
    bigPlay.appendChild(icon('i-play'));
    stage.appendChild(bigPlay);

    var top = ce('div', 'vp-top');
    var nameNode = ce('span', 'vp-name', item.name || '视频');
    top.appendChild(nameNode);
    var close = ce('button', 'vp-close');
    close.type = 'button';
    close.title = '关闭';
    close.setAttribute('aria-label', '关闭');
    close.appendChild(icon('i-close'));
    top.appendChild(close);

    var bar = ce('div', 'vp-bar');
    var seekWrap = ce('div', 'vp-seekwrap');
    var buffer = ce('i', 'vp-buffer');
    var seek = ce('input', 'vp-seek');
    seek.type = 'range';
    seek.min = '0';
    seek.max = '1000';
    seek.step = '1';
    seek.value = '0';
    seek.setAttribute('aria-label', '播放进度');
    seekWrap.appendChild(buffer);
    seekWrap.appendChild(seek);

    var row = ce('div', 'vp-row');
    var toggle = ce('button', 'vp-btn');
    toggle.type = 'button';
    toggle.title = '播放 / 暂停';
    toggle.appendChild(icon('i-play'));
    var time = ce('span', 'vp-time', '0:00 / 0:00');
    var mute = ce('button', 'vp-btn');
    mute.type = 'button';
    mute.title = '静音';
    mute.appendChild(icon('i-volume'));
    var speed = ce('button', 'vp-btn vp-speed', '1x');
    speed.type = 'button';
    speed.title = '播放速度';
    var dl = ce('button', 'vp-btn');
    dl.type = 'button';
    dl.title = '下载视频';
    dl.appendChild(icon('i-download'));
    var full = ce('button', 'vp-btn');
    full.type = 'button';
    full.title = '全屏';
    full.appendChild(icon('i-full'));

    row.appendChild(toggle);
    row.appendChild(time);
    row.appendChild(ce('span', 'vp-grow'));
    row.appendChild(mute);
    row.appendChild(speed);
    row.appendChild(dl);
    row.appendChild(full);
    bar.appendChild(seekWrap);
    bar.appendChild(row);

    mask.appendChild(stage);
    mask.appendChild(top);
    mask.appendChild(bar);
    root.appendChild(mask);

    var speeds = [1, 1.25, 1.5, 2, 0.75];
    var speedAt = 0;
    var dragging = false;
    var idleTimer = 0;
    var lastTimeText = '';
    var rafId = 0;
    var seekTimer = 0;
    var seekPending = -1;
    var buffering = false;

    // rAF 刷新进度：timeupdate 一秒只有约 4 次，拖动条会一跳一跳；
    // 自己按帧刷新既顺滑又能减少无意义的 DOM 写入。
    function tick() {
      rafId = 0;
      paintTime();
      if (!video.paused && !video.ended) rafId = requestAnimationFrame(tick);
    }
    function startTick() {
      if (!rafId && window.requestAnimationFrame) rafId = requestAnimationFrame(tick);
    }

    function setBuffering(on) {
      if (buffering === !!on) return;
      buffering = !!on;
      spin.classList.toggle('is-on', buffering);
    }

    // 拖动进度条时最多每 90ms 写一次 currentTime，避免高频 seek 把播放卡住
    function applySeek() {
      seekTimer = 0;
      if (seekPending < 0) return;
      var total = video.duration;
      if (isFinite(total) && total > 0) video.currentTime = (seekPending / 1000) * total;
      seekPending = -1;
    }

    function setToggleIcon(playing) {
      clear(toggle);
      toggle.appendChild(icon(playing ? 'i-pause' : 'i-play'));
      bigPlay.classList.toggle('is-hidden', playing);
      mask.classList.toggle('is-playing', playing);
    }

    function fmtTime(sec) {
      if (!isFinite(sec) || sec < 0) sec = 0;
      var s = Math.floor(sec);
      return Math.floor(s / 60) + ':' + pad2(s % 60);
    }

    function paintTime() {
      var total = video.duration;
      var now = video.currentTime || 0;
      if (!isFinite(total) || total < 0) total = 0;
      var text = fmtTime(now) + ' / ' + fmtTime(total);
      if (text !== lastTimeText) {
        lastTimeText = text;
        time.textContent = text;
      }
      if (!dragging && isFinite(total) && total > 0) {
        var pct = Math.round((now / total) * 1000);
        if (Math.abs(Number(seek.value) - pct) >= 2) seek.value = String(pct);
      }
      if (isFinite(total) && total > 0 && video.buffered && video.buffered.length) {
        var end = video.buffered.end(video.buffered.length - 1);
        var bufPct = Math.min(100, (end / total) * 100);
        if (Math.abs((buffer._pct || 0) - bufPct) > 0.5) {
          buffer._pct = bufPct;
          // 用 transform 代替 width：每帧更新不会触发重排，进度更顺滑
          buffer.style.width = '100%';
          buffer.style.transform = 'scaleX(' + (bufPct / 100) + ')';
        }
      }
    }

    function showControls() {
      mask.classList.remove('is-idle');
      clearTimeout(idleTimer);
      if (video.paused) return;
      idleTimer = setTimeout(function () {
        if (!video.paused) mask.classList.add('is-idle');
      }, 2600);
    }

    function togglePlay() {
      if (video.paused) {
        var p = video.play();
        if (p && p.catch) p.catch(function () { toast('无法播放这个视频', true); });
      } else {
        video.pause();
      }
      showControls();
    }

    function onKey(e) {
      var k = e.key;
      if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); closeVideoPlayer(); return; }
      if (k === ' ' || k === 'k') { e.preventDefault(); togglePlay(); return; }
      if (k === 'ArrowLeft') { e.preventDefault(); video.currentTime = Math.max(0, video.currentTime - 5); return; }
      if (k === 'ArrowRight') { e.preventDefault(); video.currentTime = Math.min(video.duration || 0, video.currentTime + 5); return; }
      if (k === 'ArrowUp') { e.preventDefault(); video.volume = Math.min(1, video.volume + 0.1); return; }
      if (k === 'ArrowDown') { e.preventDefault(); video.volume = Math.max(0, video.volume - 0.1); return; }
      if (k === 'm') { muteClick(); return; }
      if (k === 'f') { fullClick(); }
    }

    function muteClick() {
      video.muted = !video.muted;
      clear(mute);
      mute.appendChild(icon(video.muted ? 'i-mute' : 'i-volume'));
      mute.title = video.muted ? '取消静音' : '静音';
    }

    function fullClick() {
      // iOS 只支持 video 元素自带的全屏接口
      if (video.webkitEnterFullscreen && /iP(hone|ad|od)/.test(navigator.userAgent)) {
        video.webkitEnterFullscreen();
        return;
      }
      var target = stage;
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(function () { /* 忽略 */ });
        return;
      }
      if (target.requestFullscreen) {
        target.requestFullscreen().catch(function () { /* 忽略 */ });
      }
    }

    toggle.addEventListener('click', togglePlay);
    bigPlay.addEventListener('click', togglePlay);
    stage.addEventListener('click', function (e) {
      if (e.target === stage || e.target === video) togglePlay();
    });
    stage.addEventListener('pointermove', showControls);
    close.addEventListener('click', closeVideoPlayer);
    video.addEventListener('play', function () { setToggleIcon(true); showControls(); setBuffering(false); startTick(); });
    video.addEventListener('pause', function () { setToggleIcon(false); showControls(); paintTime(); });
    video.addEventListener('timeupdate', function () {
      // 有 rAF 时暂停状态才需要补一次；播放中由 tick 负责
      if (!window.requestAnimationFrame || video.paused) paintTime();
    });
    video.addEventListener('loadedmetadata', paintTime);
    video.addEventListener('progress', paintTime);
    video.addEventListener('waiting', function () { setBuffering(true); });
    video.addEventListener('stalled', function () { setBuffering(true); });
    video.addEventListener('seeking', function () { setBuffering(true); });
    video.addEventListener('playing', function () { setBuffering(false); startTick(); });
    video.addEventListener('canplay', function () { if (!video.paused) setBuffering(false); });
    video.addEventListener('seeked', function () {
      if (video.readyState >= 3) setBuffering(false);
      paintTime();
    });
    video.addEventListener('ended', function () { setToggleIcon(false); showControls(); paintTime(); });
    seek.addEventListener('input', function () {
      dragging = true;
      seekPending = Number(seek.value);
      if (!seekTimer) seekTimer = setTimeout(applySeek, 90);
      paintTime();
    });
    seek.addEventListener('change', function () {
      dragging = false;
      if (seekPending >= 0) {
        clearTimeout(seekTimer);
        seekTimer = 0;
        applySeek();
      }
    });
    mute.addEventListener('click', muteClick);
    speed.addEventListener('click', function () {
      speedAt = (speedAt + 1) % speeds.length;
      video.playbackRate = speeds[speedAt];
      speed.textContent = speeds[speedAt] + 'x';
    });
    dl.addEventListener('click', function () { saveMediaAs(item.src, item.name || 'video.mp4'); });
    full.addEventListener('click', fullClick);

    document.addEventListener('keydown', onKey, true);
    setToggleIcon(false);
    paintTime();
    var p = video.play();
    if (p && p.catch) p.catch(function () { /* 自动播放被拦，等用户点播放 */ });

    videoPlayerCleanup = function () {
      document.removeEventListener('keydown', onKey, true);
      clearTimeout(idleTimer);
      clearTimeout(seekTimer);
      if (rafId) cancelAnimationFrame(rafId);
      try { video.pause(); } catch (e) { /* 忽略 */ }
      video.removeAttribute('src');
      video.load();
      clear(root);
    };
  }

  /* ------------------------------ 文件类型判定 ------------------------------ */

  var FILE_TEXT_EXT = {
    txt: 1, log: 1, md: 1, markdown: 1, csv: 1, tsv: 1, json: 1, jsonc: 1, xml: 1,
    yml: 1, yaml: 1, toml: 1, ini: 1, conf: 1, env: 1, properties: 1,
    html: 1, htm: 1, css: 1, scss: 1, less: 1, vue: 1, svelte: 1,
    js: 1, mjs: 1, cjs: 1, jsx: 1, ts: 1, tsx: 1,
    py: 1, java: 1, c: 1, h: 1, cpp: 1, cc: 1, hpp: 1, cs: 1, go: 1, rs: 1,
    rb: 1, php: 1, sh: 1, bash: 1, zsh: 1, ps1: 1, bat: 1, cmd: 1,
    sql: 1, kt: 1, swift: 1, lua: 1, r: 1, srt: 1, vtt: 1, gitignore: 1
  };

  var FILE_LANG = {
    js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'React JSX',
    ts: 'TypeScript', tsx: 'TSX', json: 'JSON', jsonc: 'JSON', map: 'JSON',
    html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'SCSS', less: 'Less',
    md: 'Markdown', txt: '纯文本', log: '日志', csv: 'CSV', tsv: 'TSV',
    py: 'Python', java: 'Java', c: 'C', h: 'C 头文件', cpp: 'C++', cc: 'C++', hpp: 'C++',
    cs: 'C#', go: 'Go', rs: 'Rust', rb: 'Ruby', php: 'PHP',
    sh: 'Shell', bash: 'Shell', zsh: 'Shell', ps1: 'PowerShell', bat: '批处理', cmd: '批处理',
    sql: 'SQL', kt: 'Kotlin', swift: 'Swift', lua: 'Lua', r: 'R',
    yml: 'YAML', yaml: 'YAML', toml: 'TOML', ini: 'INI', xml: 'XML',
    vue: 'Vue', svelte: 'Svelte', env: '环境变量', conf: '配置', properties: '配置'
  };

  function fileExt(name) {
    var s = String(name || '');
    var i = s.lastIndexOf('.');
    if (i < 0) return s === '.gitignore' ? 'gitignore' : '';
    return s.slice(i + 1).toLowerCase();
  }

  function mediaKindOf(media) {
    var mime = String((media && media.mime) || '').toLowerCase();
    var ext = fileExt(media && media.name);
    // SVG 可以内嵌脚本，不放进看图器，一律按普通文件下载
    if (mime === 'image/svg+xml' || ext === 'svg') return 'other';
    if (mime.indexOf('image/') === 0) return 'image';
    if (mime.indexOf('video/') === 0) return 'video';
    if (mime.indexOf('audio/') === 0) return 'audio';
    if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
    if (mime.indexOf('text/') === 0) return 'text';
    if (mime === 'application/json' || mime === 'application/xml' ||
      mime === 'application/sql' || mime === 'application/x-sh') return 'text';
    if (FILE_TEXT_EXT[ext]) return 'text';
    return 'other';
  }

  function findMediaById(id) {
    if (!id) return null;
    for (var i = 0; i < S.msgs.length; i++) {
      var m = S.msgs[i];
      if (m.media && m.media.id === id) return m.media;
      if (m.mediaList) {
        for (var j = 0; j < m.mediaList.length; j++) {
          if (m.mediaList[j].id === id) return m.mediaList[j];
        }
      }
    }
    return null;
  }

  /** 统一下载/预览入口：图片走看图器，视频走播放器，文本进编辑器，其余给下载页 */
  function openFileViewer(media) {
    if (!media || !media.id) return;
    var kind = mediaKindOf(media);
    var src = '/api/media/' + media.id;
    if (kind === 'image') {
      openViewerList([{ src: src, kind: 'image', name: media.name }], 0);
      return;
    }
    if (kind === 'video') {
      openVideoPlayer({ src: src, name: media.name || '视频' });
      return;
    }
    if (kind === 'audio') {
      openViewer(src, 'voice');
      return;
    }
    if (kind === 'text') {
      openTextFile(media);
      return;
    }
    openNoPreview(media, kind === 'pdf'
      ? 'PDF 暂不支持在应用内预览，下载后用系统应用打开。'
      : '这种文件暂不支持预览，可以直接下载。');
  }

  /* ------------------------------ 无预览提示页 ------------------------------ */

  function openNoPreview(media, tip) {
    var root = $('#viewerRoot');
    clear(root);
    var mask = ce('div', 'fv-simple');
    var card = ce('div', 'fv-card');
    var ic = ce('div', 'fv-card-icon');
    ic.appendChild(icon('i-file'));
    card.appendChild(ic);
    card.appendChild(ce('div', 'fv-card-name', media.name || '文件'));
    card.appendChild(ce('div', 'fv-card-meta',
      (FILE_LANG[fileExt(media.name)] ? FILE_LANG[fileExt(media.name)] + ' · ' : '') +
      (media.mime || '未知类型') + ' · ' + fmtSize(media.size || 0)));
    card.appendChild(ce('div', 'fv-card-tip', tip || ''));

    var ops = ce('div', 'fv-card-ops');
    var dl = ce('button', 'btn btn-sm btn-primary', '下载文件');
    dl.type = 'button';
    dl.addEventListener('click', function () { saveMediaAs('/api/media/' + media.id, media.name); });
    var close = ce('button', 'btn btn-sm', '关闭');
    close.type = 'button';
    close.addEventListener('click', function () { clear(root); });
    ops.appendChild(dl);
    ops.appendChild(close);
    card.appendChild(ops);
    mask.appendChild(card);
    mask.addEventListener('click', function (e) { if (e.target === mask) clear(root); });
    root.appendChild(mask);
  }

  /* -------------------------------- 读文本文件 ------------------------------- */

  // 超过这个大小就不在线编辑了：高亮、查找、替换在手机上会把页面拖垮，
  // 直接给下载页比打开一个卡死的编辑器更可靠。
  var FE_EDIT_MAX_BYTES = 512 * 1024;
  var FE_PROBE_BYTES = 8192;

  /** 常见二进制文件头：改后缀也骗不过去 */
  function binaryMagic(bytes) {
    function at(i, arr) {
      for (var j = 0; j < arr.length; j++) if (bytes[i + j] !== arr[j]) return false;
      return true;
    }
    if (at(0, [0x89, 0x50, 0x4e, 0x47])) return '图片';
    if (at(0, [0xff, 0xd8, 0xff])) return '图片';
    if (at(0, [0x47, 0x49, 0x46, 0x38])) return '图片';
    if (at(0, [0x25, 0x50, 0x44, 0x46])) return 'PDF';
    if (at(0, [0x50, 0x4b, 0x03, 0x04]) || at(0, [0x50, 0x4b, 0x05, 0x06])) return '压缩包';
    if (at(0, [0x52, 0x49, 0x46, 0x46])) return '媒体文件';
    if (at(0, [0x1f, 0x8b])) return '压缩包';
    if (at(0, [0x7f, 0x45, 0x4c, 0x46])) return '程序文件';
    return '';
  }

  /** 控制字符过多的基本可以判定为二进制（允许 Tab/换行/回车等排版字符） */
  function looksBinary(bytes) {
    if (!bytes || !bytes.length) return false;
    var n = Math.min(bytes.length, FE_PROBE_BYTES);
    var control = 0;
    for (var i = 0; i < n; i++) {
      var b = bytes[i];
      if (b === 0) return true;
      if (b < 9 || (b > 13 && b < 32)) control++;
    }
    return control / n > 0.05;
  }

  function openTextFile(media) {
    // 大文件连下载都省了：先按记录里的大小拦掉，不浪费流量
    if ((media.size || 0) > FE_EDIT_MAX_BYTES) {
      openNoPreview(media, '文件较大（' + fmtSize(media.size) + '），已关闭在线编辑，请下载后用本地编辑器打开。');
      return;
    }
    var root = $('#viewerRoot');
    clear(root);
    var loading = ce('div', 'fv-simple');
    var box = ce('div', 'fv-card');
    box.appendChild(ce('div', 'fv-card-tip', '正在读取文件…'));
    loading.appendChild(box);
    root.appendChild(loading);

    fetch('/api/media/' + media.id, { credentials: 'same-origin' }).then(function (res) {
      if (!res.ok) throw new Error('文件读取失败');
      return res.blob();
    }).then(function (blob) {
      if (blob.size > FE_EDIT_MAX_BYTES) {
        openNoPreview(media, '文件较大（' + fmtSize(blob.size) + '），已关闭在线编辑，请下载后用本地编辑器打开。');
        return;
      }
      return blob.arrayBuffer().then(function (buf) {
        var probe = new Uint8Array(buf.slice(0, FE_PROBE_BYTES));
        var magic = binaryMagic(probe);
        if (magic) {
          openNoPreview(media, magic + '属于二进制文件，无法在线编辑，请下载后查看。');
          return;
        }
        if (looksBinary(probe)) {
          openNoPreview(media, '这是二进制文件，无法在线编辑，请下载后查看。');
          return;
        }
        var text = '';
        try {
          // 严格按 UTF-8 解码：解不开的编码一律按二进制处理，避免满屏乱码
          text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        } catch (e) {
          openNoPreview(media, '文件编码不是 UTF-8，无法在线编辑，请下载后查看。');
          return;
        }
        openTextEditor(media, text);
      });
    }).catch(function (e) {
      clear(root);
      toast(e.message || '文件读取失败', true);
    });
  }

  /* -------------------------------- 文本编辑器 ------------------------------- */

  function feOutline(text, ext) {
    var lines = text.split('\n');
    var out = [];
    var push = function (i, depth, label) {
      if (out.length >= 300) return;
      out.push({ line: i + 1, depth: depth, label: label });
    };
    var i;
    if (ext === 'md' || ext === 'markdown') {
      for (i = 0; i < lines.length; i++) {
        var h = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
        if (h) push(i, h[1].length - 1, h[2].slice(0, 60));
      }
      return out;
    }
    if (ext === 'css' || ext === 'scss' || ext === 'less') {
      for (i = 0; i < lines.length; i++) {
        var sel = /^\s*([.#][A-Za-z0-9_\-\[\]="'.: >]+)\s*\{/.exec(lines[i]);
        if (sel) push(i, 0, sel[1].trim().slice(0, 60));
      }
      return out;
    }
    var isPy = ext === 'py';
    var reClass = isPy ? /^\s*class\s+([A-Za-z0-9_]+)/ : /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z0-9_$]+)/;
    var reFunc = isPy
      ? /^\s*(?:async\s+)?def\s+([A-Za-z0-9_]+)/
      : /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/;
    var reArrow = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>/;
    var reMethod = /^\s{0,4}(?:async\s+)?([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{/;
    for (i = 0; i < lines.length; i++) {
      var line = lines[i];
      var hit = reClass.exec(line) || reFunc.exec(line) || reArrow.exec(line);
      if (hit) { push(i, 0, hit[1]); continue; }
      if (!isPy) {
        var m = reMethod.exec(line);
        if (m && ['if', 'for', 'while', 'switch', 'catch', 'function', 'return'].indexOf(m[1]) < 0) {
          push(i, 1, m[1] + '()');
        }
      }
    }
    return out;
  }

  /* ------------------------------ 语法高亮 ------------------------------ */
  // 轻量高亮：按语言拼一个组合正则一次扫全文，转义后用 span 渲染。
  // 只对文本类、且不超过 160KB / 6000 行的文件启用，避免低端手机卡顿。

  var HL_MAX_CHARS = 160 * 1024;
  var HL_MAX_LINES = 6000;

  var HL_LANG = {
    js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js',
    json: 'json', jsonc: 'json', map: 'json',
    html: 'html', htm: 'html', xml: 'html', svg: 'html', vue: 'html', svelte: 'html',
    css: 'css', scss: 'css', less: 'css',
    md: 'md', markdown: 'md',
    py: 'py', go: 'go', rs: 'rs', java: 'java', kt: 'java', swift: 'java',
    c: 'c', h: 'c', cpp: 'c', cc: 'c', hpp: 'c', cs: 'c',
    php: 'php', rb: 'rb', sh: 'sh', bash: 'sh', zsh: 'sh', ps1: 'sh',
    sql: 'sql',
    yml: 'yaml', yaml: 'yaml', toml: 'yaml', ini: 'yaml', conf: 'yaml', env: 'yaml', properties: 'yaml',
  };

  var HL_DEFS = {
    js: {
      comment: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: "'(?:\\\\.|[^'\\\\\\n])*'|\"(?:\\\\.|[^\"\\\\\\n])*\"|`(?:\\\\[\\s\\S]|[^`\\\\])*`",
      number: '\\b0[xX][0-9a-fA-F]+\\b|\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b',
      keyword: '\\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|super|this|typeof|instanceof|in|of|try|catch|finally|throw|async|await|yield|import|export|default|from|as|delete|void|static|get|set|true|false|null|undefined)\\b',
      type: '\\b(?:Promise|Array|Object|Map|Set|JSON|String|Number|Boolean|Symbol|Error|Date|RegExp)\\b',
      func: '\\b[A-Za-z_$][\\w$]*(?=\\s*\\()',
    },
    json: {
      string: '"(?:\\\\.|[^"\\\\\\n])*"(?=\\s*:)|"(?:\\\\.|[^"\\\\\\n])*"',
      number: '-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b',
      keyword: '\\b(?:true|false|null)\\b',
    },
    html: {
      comment: '<!--[\\s\\S]*?-->',
      string: '"(?:[^"\\n]|\\\\.)*"|\'(?:[^\'\\n]|\\\\.)*\'',
      keyword: '</?[A-Za-z][\\w:-]*|/?>|<!DOCTYPE[^>]*>',
      type: '\\b(?:class|id|href|src|rel|type|name|value|style|data-[\\w-]+)\\b(?==)',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
    },
    css: {
      comment: '\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:[^"\\n]|\\\\.)*"|\'(?:[^\'\\n]|\\\\.)*\'',
      keyword: '@[\\w-]+|\\.[A-Za-z_-][\\w-]*|#[A-Za-z_-][\\w-]*(?=[\\s,{])',
      type: '[A-Za-z-]+(?=\\s*:)',
      number: '#[0-9a-fA-F]{3,8}\\b|-?\\b\\d+(?:\\.\\d+)?(?:px|rem|em|vh|vw|%|s|ms|deg)?\\b',
    },
    md: {
      comment: '^\\s{0,3}>.*$|```[\\s\\S]*?```',
      keyword: '^#{1,6}\\s.*$',
      string: '\\*\\*[^*\\n]+\\*\\*|`[^`\\n]+`|\\[[^\\]\\n]*\\]\\([^)\\n]*\\)',
      number: '^\\s*(?:[-*+]|\\d+\\.)\\s',
    },
    py: {
      comment: '#[^\\n]*',
      string: "'(?:\\.|[^'\\\\\\n])*'|\"(?:\\.|[^\"\\\\\\n])*\"|'''[\\s\\S]*?'''|\"\"\"[\\s\\S]*?\"\"\"",
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:def|class|return|if|elif|else|for|while|break|continue|import|from|as|try|except|finally|raise|with|lambda|and|or|not|in|is|None|True|False|global|nonlocal|pass|yield|async|await|self)\\b',
      func: '\\b[A-Za-z_][\\w]*(?=\\s*\\()',
    },
    go: {
      comment: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|`[^`]*`',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:package|import|func|var|const|type|struct|interface|map|chan|go|defer|select|case|default|switch|if|else|for|range|break|continue|return|nil|true|false|make|new|len|cap|append|delete)\\b',
      func: '\\b[A-Za-z_][\\w]*(?=\\s*\\()',
    },
    rs: {
      comment: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:\\\\.|[^"\\\\\\n])*"',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:fn|let|mut|const|struct|enum|impl|trait|pub|use|mod|match|if|else|loop|while|for|in|return|break|continue|self|Self|super|crate|as|where|move|ref|type|static|unsafe|async|await|dyn|true|false|None|Some|Ok|Err)\\b',
      func: '\\b[A-Za-z_][\\w]*(?=\\s*\\()',
    },
    java: {
      comment: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
      number: '\\b\\d+(?:\\.\\d+)?[fFdDlL]?\\b',
      keyword: '\\b(?:public|private|protected|class|interface|enum|extends|implements|static|final|void|new|return|if|else|for|while|do|switch|case|break|continue|try|catch|finally|throw|throws|import|package|this|super|abstract|synchronized|volatile|transient|native|instanceof|null|true|false|var|record|sealed)\\b',
      type: '\\b(?:int|long|short|byte|char|float|double|boolean|String|Object|List|Map|Set|Integer|Long|Boolean|Double)\\b',
      func: '\\b[A-Za-z_][\\w]*(?=\\s*\\()',
    },
    c: {
      comment: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
      number: '\\b0[xX][0-9a-fA-F]+\\b|\\b\\d+(?:\\.\\d+)?[fFuUlL]*\\b',
      keyword: '\\b(?:auto|break|case|char|const|continue|default|do|double|else|enum|extern|float|for|goto|if|inline|int|long|register|return|short|signed|sizeof|static|struct|switch|typedef|union|unsigned|void|volatile|while|class|public|private|protected|namespace|template|typename|using|new|delete|try|catch|throw|constexpr|nullptr|true|false|override|virtual|friend)\\b',
      func: '\\b[A-Za-z_][\\w]*(?=\\s*\\()',
    },
    php: {
      comment: '\\/\\/[^\\n]*|#[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:function|class|public|private|protected|static|return|if|else|elseif|foreach|for|while|switch|case|break|continue|new|echo|print|use|namespace|extends|implements|try|catch|finally|throw|as|and|or|not|true|false|null|array|isset|unset|empty)\\b',
      type: '\\$[A-Za-z_][\\w]*',
    },
    rb: {
      comment: '#[^\\n]*',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:def|class|module|end|if|elsif|else|unless|while|until|for|in|do|begin|rescue|ensure|return|yield|require|include|extend|attr_accessor|attr_reader|attr_writer|nil|true|false|self|then|case|when|and|or|not)\\b',
      type: ':[A-Za-z_][\\w]*|@@?[A-Za-z_][\\w]*',
    },
    sh: {
      comment: '#[^\\n]*',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:[^\'\\n])*\'',
      number: '\\b\\d+\\b',
      keyword: '\\b(?:if|then|else|elif|fi|for|in|do|done|while|until|case|esac|function|return|exit|export|local|readonly|source|alias|echo|printf|cd|set|unset|shift|trap)\\b',
      type: '\\$\\{?[A-Za-z_][\\w]*\\}?',
    },
    sql: {
      comment: '--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: "'(?:''|[^'\\n])*'",
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|INDEX|ALTER|DROP|JOIN|LEFT|RIGHT|INNER|OUTER|ON|GROUP|BY|ORDER|LIMIT|OFFSET|HAVING|AS|AND|OR|NOT|NULL|PRIMARY|KEY|UNIQUE|DEFAULT|IF|EXISTS|BEGIN|COMMIT|ROLLBACK|COUNT|SUM|AVG|MIN|MAX|LIKE|IN|IS|CASE|WHEN|THEN|ELSE|END|DISTINCT|UNION|ALL|ADD|COLUMN)\\b',
    },
    yaml: {
      comment: '#[^\\n]*',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:[^\'\\n])*\'',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '^\\s*[A-Za-z_][\\w.-]*(?=\\s*:)|^\\s*-\\s|\\b(?:true|false|null|yes|no)\\b',
    },
  };

  var HL_CACHE = {};

  function hlRules(lang) {
    if (HL_CACHE[lang]) return HL_CACHE[lang];
    var def = HL_DEFS[lang];
    if (!def) return null;
    var order = ['comment', 'string', 'number', 'keyword', 'type', 'func'];
    var parts = [];
    var kinds = [];
    order.forEach(function (k) {
      if (!def[k]) return;
      parts.push('(' + def[k] + ')');
      kinds.push(k);
    });
    var made = { rx: new RegExp(parts.join('|'), 'gm'), kinds: kinds };
    HL_CACHE[lang] = made;
    return made;
  }

  function escHtml(s) {
    return String(s).replace(/[&<>]/g, function (c) {
      return c === '&' ? '&amp;' : (c === '<' ? '&lt;' : '&gt;');
    });
  }

  function hlSpan(kind, text) {
    return '<span class="hl-' + kind + '">' + escHtml(text) + '</span>';
  }

  function highlightCode(text, ext) {
    var lang = HL_LANG[ext] || '';
    var rules = lang ? hlRules(lang) : null;
    if (!rules) return escHtml(text);
    var out = '';
    var last = 0;
    var m;
    rules.rx.lastIndex = 0;
    while ((m = rules.rx.exec(text))) {
      if (!m[0]) { rules.rx.lastIndex++; continue; }
      if (m.index > last) out += escHtml(text.slice(last, m.index));
      var kind = 'text';
      for (var i = 1; i < m.length; i++) {
        if (m[i] !== undefined) { kind = rules.kinds[i - 1]; break; }
      }
      out += hlSpan(kind, m[0]);
      last = m.index + m[0].length;
      if (rules.rx.lastIndex <= m.index) rules.rx.lastIndex = m.index + 1;
    }
    out += escHtml(text.slice(last));
    return out;
  }

  function openTextEditor(media, text) {
    var root = $('#viewerRoot');
    clear(root);
    var ext = fileExt(media.name);
    var lang = FILE_LANG[ext] || '纯文本';

    var mask = ce('div', 'fe');
    var head = ce('div', 'fe-head');
    var back = ce('button', 'icon-btn fe-back');
    back.type = 'button';
    back.title = '关闭';
    back.appendChild(icon('i-back'));
    head.appendChild(back);

    var titleBox = ce('div', 'fe-title');
    titleBox.appendChild(ce('b', '', media.name || '文件'));
    var sub = ce('span', 'fe-sub', lang + ' · ' + fmtSize(media.size || 0));
    titleBox.appendChild(sub);
    head.appendChild(titleBox);

    var actions = ce('div', 'fe-actions');
    function headBtn(iconId, title, fn) {
      var b = ce('button', 'icon-btn');
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.appendChild(icon(iconId));
      b.addEventListener('click', fn);
      actions.appendChild(b);
      return b;
    }
    var editBtn = headBtn('i-edit', '编辑文件', function (e) {
      e.stopPropagation();
      setEditing(!editing);
    });
    var outlineBtn = headBtn('i-list', '代码大纲', function (e) {
      e.stopPropagation();
      mask.classList.toggle('show-outline');
    });
    headBtn('i-search', '查找（Ctrl+F）', function (e) { e.stopPropagation(); openFind(); });
    headBtn('i-download', '下载文件', function (e) {
      e.stopPropagation();
      saveMediaAs('/api/media/' + media.id, media.name);
    });

    var saveBtn = ce('button', 'btn btn-sm', '保存');
    saveBtn.type = 'button';
    saveBtn.title = '保存到记录（Ctrl+S）';
    actions.appendChild(saveBtn);
    var publishBtn = ce('button', 'btn btn-sm btn-primary', '发布');
    publishBtn.type = 'button';
    publishBtn.title = '发送到当前会话（Ctrl+Enter）';
    actions.appendChild(publishBtn);
    head.appendChild(actions);

    var findBar = ce('div', 'fe-find');
    findBar.hidden = true;
    var findInput = ce('input', 'fe-find-in');
    findInput.placeholder = '查找内容';
    var findCount = ce('span', 'fe-find-count', '');
    var prevBtn = ce('button', 'fe-mini', '↑');
    prevBtn.type = 'button';
    prevBtn.title = '上一个';
    var nextBtn = ce('button', 'fe-mini', '↓');
    nextBtn.type = 'button';
    nextBtn.title = '下一个';
    var replaceInput = ce('input', 'fe-replace-in');
    replaceInput.placeholder = '替换为';
    var replaceBtn = ce('button', 'fe-mini', '替换');
    replaceBtn.type = 'button';
    var replaceAllBtn = ce('button', 'fe-mini', '全部替换');
    replaceAllBtn.type = 'button';
    var findClose = ce('button', 'fe-mini', '关闭');
    findClose.type = 'button';
    findBar.appendChild(findInput);
    findBar.appendChild(findCount);
    findBar.appendChild(prevBtn);
    findBar.appendChild(nextBtn);
    findBar.appendChild(replaceInput);
    findBar.appendChild(replaceBtn);
    findBar.appendChild(replaceAllBtn);
    findBar.appendChild(findClose);

    var main = ce('div', 'fe-main');
    var gutter = ce('pre', 'fe-gutter');
    var codeWrap = ce('div', 'fe-codewrap');
    var hl = ce('pre', 'fe-hl');
    var hlCode = ce('code', 'fe-hl-code');
    hl.appendChild(hlCode);
    var ta = ce('textarea', 'fe-code');
    ta.spellcheck = false;
    ta.setAttribute('autocapitalize', 'off');
    ta.setAttribute('autocorrect', 'off');
    ta.setAttribute('wrap', 'off');
    ta.value = text;
    var outline = ce('aside', 'fe-outline');
    codeWrap.appendChild(hl);
    codeWrap.appendChild(ta);
    main.appendChild(gutter);
    main.appendChild(codeWrap);
    main.appendChild(outline);

    var lineTotal = text ? text.split('\n').length : 1;
    var hlOn = !!(HL_LANG[ext] && text.length <= HL_MAX_CHARS && lineTotal <= HL_MAX_LINES);
    if (hlOn) codeWrap.classList.add('has-hl');
    else codeWrap.classList.add('no-hl');

    var foot = ce('div', 'fe-foot');
    var stats = ce('span', 'fe-stats', '');
    var hintText = ce('span', 'fe-hint', 'Tab 缩进 · Ctrl+S 保存到记录 · Ctrl+Enter 发布');
    foot.appendChild(stats);
    foot.appendChild(hintText);

    mask.appendChild(head);
    mask.appendChild(findBar);
    mask.appendChild(main);
    mask.appendChild(foot);
    root.appendChild(mask);

    var dirty = false;
    var editing = false;
    var outlineTimer = 0;
    var hlTimer = 0;
    function close() {
      clearTimeout(outlineTimer);
      clearTimeout(hlTimer);
      if (dirty && !window.confirm('还有未保存的修改，确定关闭吗？')) return;
      document.removeEventListener('keydown', onKey, true);
      clear(root);
    }

    function lineCount() {
      return ta.value ? ta.value.split('\n').length : 1;
    }

    function syncScroll() {
      gutter.scrollTop = ta.scrollTop;
      gutter.scrollLeft = ta.scrollLeft;
      if (hlOn) hl.style.transform = 'translate(' + (-ta.scrollLeft) + 'px,' + (-ta.scrollTop) + 'px)';
    }

    // 高亮层只负责显示，真正的内容仍在 textarea 里
    function paintHighlight() {
      if (!hlOn) return;
      hlCode.innerHTML = highlightCode(ta.value, ext);
      syncScroll();
    }
    function scheduleHighlight() {
      if (!hlOn) return;
      clearTimeout(hlTimer);
      hlTimer = setTimeout(paintHighlight, 160);
    }

    // 默认只读：看文件不会被误改，点铅笔才进入编辑
    function setEditing(on) {
      editing = !!on;
      ta.readOnly = !editing;
      mask.classList.toggle('is-editing', editing);
      clear(editBtn);
      editBtn.appendChild(icon(editing ? 'i-check' : 'i-edit'));
      editBtn.title = editing ? '完成编辑' : '编辑文件';
      editBtn.setAttribute('aria-label', editBtn.title);
      hintText.textContent = editing
        ? (hlOn ? 'Tab 缩进 · Ctrl+S 保存到记录 · Ctrl+Enter 发布' : 'Tab 缩进 · Ctrl+S 保存 · Ctrl+Enter 发布')
        : '只读模式 · 点右上角铅笔开始编辑';
      if (editing) setTimeout(function () { ta.focus(); }, 30);
      else ta.blur();
    }

    function renderGutter() {
      var n = lineCount();
      var out = '';
      for (var i = 1; i <= n; i++) out += i + '\n';
      gutter.textContent = out;
      gutter.style.width = Math.max(38, String(n).length * 9 + 16) + 'px';
      syncScroll();
    }

    function updateStats() {
      var v = ta.value;
      var pos = ta.selectionStart || 0;
      var before = v.slice(0, pos);
      var line = before.split('\n').length;
      var col = pos - before.lastIndexOf('\n');
      var selLen = Math.abs((ta.selectionEnd || 0) - pos);
      stats.textContent = '行 ' + line + '，列 ' + col + ' · 共 ' + lineCount() + ' 行 · ' +
        v.length + ' 字符' + (selLen ? ' · 选中 ' + selLen : '') + ' · ' + lang;
    }

    function afterEdit() {
      dirty = true;
      renderGutter();
      updateStats();
      scheduleHighlight();
      // 大纲要扫全文，输入时做个防抖，长文件才不会卡
      clearTimeout(outlineTimer);
      outlineTimer = setTimeout(renderOutline, 400);
    }

    function insert(str) {
      ta.focus();
      var ok = false;
      try { ok = document.execCommand('insertText', false, str); } catch (e) { ok = false; }
      if (!ok) {
        var s = ta.selectionStart;
        var e2 = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + str + ta.value.slice(e2);
        ta.selectionStart = ta.selectionEnd = s + str.length;
      }
      afterEdit();
    }

    function replaceRange(start, end, str, selStart, selEnd) {
      ta.setSelectionRange(start, end);
      insert(str);
      if (typeof selStart === 'number') ta.setSelectionRange(selStart, typeof selEnd === 'number' ? selEnd : selStart);
      updateStats();
    }

    var PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };

    function handleKey(e) {
      var meta = e.ctrlKey || e.metaKey;
      if (meta && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); openFind(); return; }
      if (meta && (e.key === 's' || e.key === 'S')) { e.preventDefault(); saveToNotes(); return; }
      if (meta && e.key === 'Enter') { e.preventDefault(); publish(); return; }
      if (e.key === 'Escape') {
        if (!findBar.hidden) { closeFind(); return; }
        e.preventDefault();
        close();
        return;
      }
      // 只读模式下不拦截 Tab / Enter / 括号，保持浏览器默认的选中与滚动
      if (!editing) return;
      if (e.key === 'Tab') { e.preventDefault(); indentSelection(e.shiftKey); return; }
      if (e.key === 'Enter') { smartEnter(e); return; }
      if (!meta && !e.altKey && PAIRS[e.key]) {
        var next = ta.value.charAt(ta.selectionStart);
        var prev = ta.value.charAt(ta.selectionStart - 1);
        var isQuote = e.key === '"' || e.key === "'" || e.key === '`';
        // 引号紧跟在字母/数字后面时不自动补全（避免 don't 变成 don''t）
        if (isQuote && /[A-Za-z0-9_$\u4e00-\u9fa5]/.test(prev)) return;
        if (next === PAIRS[e.key]) {
          e.preventDefault();
          ta.setSelectionRange(ta.selectionStart + 1, ta.selectionEnd + 1);
          return;
        }
        if (!next || /[\s)\]}>,;]/.test(next)) {
          e.preventDefault();
          var s = ta.selectionStart;
          var en = ta.selectionEnd;
          var sel = ta.value.slice(s, en);
          replaceRange(s, en, e.key + sel + PAIRS[e.key], s + 1 + sel.length);
        }
      }
    }

    function smartEnter(e) {
      var pos = ta.selectionStart;
      var lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
      var line = ta.value.slice(lineStart, pos);
      var indentStr = (line.match(/^[ \t]*/) || [''])[0];
      var prevChar = ta.value.charAt(pos - 1);
      var nextChar = ta.value.charAt(pos);
      var extra = '';
      if (/[{([]/.test(prevChar)) extra = '  ';
      else if (prevChar === ':' && /^\s*[^#\s].*:/.test(line)) extra = '  ';
      e.preventDefault();
      if (extra && /[})\]]/.test(nextChar)) {
        replaceRange(pos, pos, '\n' + indentStr + extra + '\n' + indentStr, pos + 1 + indentStr.length + extra.length);
        return;
      }
      replaceRange(pos, pos, '\n' + indentStr + extra, pos + 1 + indentStr.length + extra.length);
    }

    function indentSelection(out) {
      var s = ta.selectionStart;
      var en = ta.selectionEnd;
      var v = ta.value;
      if (s === en && !out) { insert('  '); return; }
      var lineStart = v.lastIndexOf('\n', s - 1) + 1;
      var block = v.slice(lineStart, en);
      var lines = block.split('\n');
      var out2 = [];
      var firstDelta = 0;
      var totalDelta = 0;
      for (var i = 0; i < lines.length; i++) {
        if (out) {
          var removed = lines[i].replace(/^(\t| {1,2})/, '');
          var d = lines[i].length - removed.length;
          if (i === 0) firstDelta = -d;
          totalDelta -= d;
          out2.push(removed);
        } else {
          if (i === 0) firstDelta = 2;
          totalDelta += 2;
          out2.push('  ' + lines[i]);
        }
      }
      replaceRange(lineStart, en, out2.join('\n'),
        Math.max(lineStart, s + firstDelta), Math.max(lineStart, en + totalDelta));
    }

    /* ---- 查找 / 替换 ---- */
    function openFind() {
      findBar.hidden = false;
      findInput.focus();
      findInput.select();
      updateFindCount();
    }
    function closeFind() {
      findBar.hidden = true;
      ta.focus();
    }
    function updateFindCount() {
      var q = findInput.value;
      if (!q) { findCount.textContent = ''; return; }
      var n = 0;
      var idx = ta.value.indexOf(q);
      while (idx >= 0 && n < 9999) { n++; idx = ta.value.indexOf(q, idx + q.length); }
      findCount.textContent = (n ? '共 ' + n + ' 处' : '无匹配');
    }
    function findNext(back) {
      var q = findInput.value;
      if (!q) return;
      var v = ta.value;
      var idx;
      if (back) {
        idx = v.lastIndexOf(q, Math.max(0, ta.selectionStart - 1));
        if (idx < 0) idx = v.lastIndexOf(q);
      } else {
        idx = v.indexOf(q, ta.selectionEnd);
        if (idx < 0) idx = v.indexOf(q);
      }
      if (idx < 0) { findCount.textContent = '无匹配'; return; }
      ta.focus();
      ta.setSelectionRange(idx, idx + q.length);
      scrollSelectionIntoView();
      updateFindCount();
    }
    function scrollSelectionIntoView() {
      var pos = ta.selectionStart;
      var line = ta.value.slice(0, pos).split('\n').length;
      var lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 20;
      var top = (line - 1) * lineHeight;
      if (top < ta.scrollTop || top > ta.scrollTop + ta.clientHeight - lineHeight * 2) {
        ta.scrollTop = Math.max(0, top - ta.clientHeight / 2);
        syncScroll();
      }
    }
    function replaceOne() {
      var q = findInput.value;
      if (!q) return;
      var s = ta.selectionStart;
      var en = ta.selectionEnd;
      if (ta.value.slice(s, en) !== q) { findNext(false); return; }
      replaceRange(s, en, replaceInput.value, s + replaceInput.value.length);
      findNext(false);
    }
    function replaceAll() {
      var q = findInput.value;
      if (!q) return;
      var v = ta.value;
      var parts = v.split(q);
      if (parts.length < 2) { findCount.textContent = '无匹配'; return; }
      var replaced = parts.join(replaceInput.value);
      replaceRange(0, v.length, replaced, 0);
      findCount.textContent = '已替换 ' + (parts.length - 1) + ' 处';
    }

    /* ---- 代码大纲：点一下跳到对应行 ---- */
    function renderOutline() {
      var items = feOutline(ta.value, ext);
      clear(outline);
      var headBox = ce('div', 'fe-outline-head', items.length ? '代码大纲（' + items.length + '）' : '代码大纲');
      outline.appendChild(headBox);
      if (!items.length) {
        outline.appendChild(ce('div', 'fe-outline-empty', '没有识别到函数 / 类 / 标题'));
        return;
      }
      items.forEach(function (it) {
        var btn = ce('button', 'fe-outline-item', it.label);
        btn.type = 'button';
        btn.style.paddingLeft = (8 + it.depth * 10) + 'px';
        btn.title = '第 ' + it.line + ' 行';
        btn.addEventListener('click', function () {
          var lines = ta.value.split('\n');
          var offset = 0;
          for (var i = 0; i < it.line - 1 && i < lines.length; i++) offset += lines[i].length + 1;
          ta.focus();
          ta.setSelectionRange(offset, offset);
          scrollSelectionIntoView();
          updateStats();
          if (window.innerWidth <= 760) mask.classList.remove('show-outline');
        });
        outline.appendChild(btn);
      });
    }

    /* ---- 保存 / 发布 ---- */
    function saveToNotes() {
      var content = ta.value;
      if (!content.trim()) { toast('内容为空', true); return; }
      if (content.length > 20000) { toast('内容超过 20000 字，先精简再保存', true); return; }
      saveBtn.disabled = true;
      api('/api/notes', { method: 'POST', body: { title: media.name || '新笔记', summary: '', body: content } })
        .then(function () {
          saveBtn.disabled = false;
          dirty = false;
          toast('已保存到「记录」');
        })
        .catch(function (e) {
          saveBtn.disabled = false;
          toast(e.message, true);
        });
    }

    function publish() {
      if (!S.activeId) { toast('先在左侧打开一个会话再发布', true); return; }
      var convId = S.activeId;
      var content = ta.value;
      var fileName = media.name || 'file.txt';
      var file = new File([content], fileName, { type: media.mime || 'text/plain' });
      if (file.size > 25 * 1024 * 1024) { toast('文件太大了', true); return; }
      publishBtn.disabled = true;
      S.uploading = true;
      uploadOne({ file: file, width: 0, height: 0 }, convId).then(function (up) {
        S.uploading = false;
        publishBtn.disabled = false;
        if (S.activeId !== convId) { toast('已切换到其他会话，没有发布', true); return; }
        sendMessage('file', '', up);
        dirty = false;
        toast('已发布到当前会话');
        close();
      }).catch(function (e) {
        S.uploading = false;
        publishBtn.disabled = false;
        toast(e.message || '发布失败', true);
      });
    }

    saveBtn.addEventListener('click', saveToNotes);
    publishBtn.addEventListener('click', publish);
    back.addEventListener('click', close);
    setEditing(false);
    findClose.addEventListener('click', closeFind);
    prevBtn.addEventListener('click', function () { findNext(true); });
    nextBtn.addEventListener('click', function () { findNext(false); });
    replaceBtn.addEventListener('click', replaceOne);
    replaceAllBtn.addEventListener('click', replaceAll);
    findInput.addEventListener('input', updateFindCount);
    findInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); findNext(e.shiftKey); }
      if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    });
    replaceInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); replaceOne(); }
    });
    ta.addEventListener('keydown', handleKey);
    ta.addEventListener('input', afterEdit);
    ta.addEventListener('scroll', syncScroll);
    ta.addEventListener('click', updateStats);
    ta.addEventListener('keyup', updateStats);
    document.addEventListener('keydown', onKey, true);

    function onKey(e) {
      if (e.key !== 'Escape') return;
      var host = $('#viewerRoot');
      if (!host || !host.firstChild) return;
      // 一律拦下：否则会落到全局 Esc 处理里，直接把编辑器 DOM 清掉
      e.stopPropagation();
      if (!findBar.hidden) return; // 查找条打开时先只收起查找条
      e.preventDefault();
      close();
    }

    renderGutter();
    updateStats();
    renderOutline();
    paintHighlight();
  }

/* ===== 16g-share.js ===== */
  /* -------------------------------- 分享 / 二维码 -------------------------------- */
  /* 群二维码、个人二维码和「扫一扫加入群聊」落地页都收在这里。 */

  function qrSiteIcon() {
    var icon = String(S.icon || '');
    if (icon.indexOf('/') === 0 || icon.indexOf('data:') === 0) return icon;
    // 没有配置站点图标时用项目自带图标，保证二维码中心永远是 Murmur
    return '/icon.svg';
  }

  function downloadCanvas(canvas, name) {
    if (!canvas || !canvas.toBlob) {
      toast('这个浏览器不支持保存图片', true);
      return;
    }
    canvas.toBlob(function (blob) {
      if (!blob) { toast('图片生成失败，请重试', true); return; }
      var url = URL.createObjectURL(blob);
      var a = ce('a');
      a.href = url;
      a.download = name || 'qrcode.png';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
    }, 'image/png');
  }

  function shareLink(link, title) {
    if (navigator.share) {
      navigator.share({ title: title || 'Murmur', text: '扫码或打开链接加入', url: link })
        .catch(function () { /* 用户取消分享 */ });
      return;
    }
    copyText(link);
    toast('链接已复制，可以粘贴给好友');
  }

  /** 通用二维码弹窗：标题卡 + 二维码 + 转发/复制/保存 */
  function openQrModal(opts) {
    var body = ce('div', 'qr-body');

    var card = ce('div', 'qr-card');
    card.appendChild(avatarEl(opts.name, opts.hue, 42, '', opts.avatar || ''));
    var main = ce('div', 'qr-card-main');
    main.appendChild(ce('div', 'qr-card-name', opts.name || ''));
    var sub = ce('div', 'qr-card-sub');
    sub.appendChild(ce('span', '', opts.sub || ''));
    if (opts.copyValue) {
      var cp = ce('button', 'copy-inline');
      cp.type = 'button';
      cp.title = '复制';
      cp.appendChild(icon('i-copy'));
      cp.addEventListener('click', function () {
        copyText(opts.copyValue);
        toast('已复制');
      });
      sub.appendChild(cp);
    }
    main.appendChild(sub);
    card.appendChild(main);
    body.appendChild(card);

    var wrap = ce('div', 'qr-canvas-wrap');
    var canvas = ce('canvas', 'qr-canvas');
    wrap.appendChild(canvas);
    body.appendChild(wrap);
    body.appendChild(ce('div', 'qr-hint', opts.hint || '扫一扫二维码'));

    var actions = ce('div', 'qr-actions');
    function action(iconId, label, fn) {
      var btn = ce('button', 'qr-action');
      btn.type = 'button';
      btn.appendChild(icon(iconId));
      btn.appendChild(ce('span', '', label));
      btn.addEventListener('click', fn);
      actions.appendChild(btn);
    }
    action('i-forward', '转发', function () { shareLink(opts.link, opts.name); });
    action('i-link', '复制链接', function () {
      copyText(opts.link);
      toast('链接已复制');
    });
    action('i-download', '保存图片', function () {
      downloadCanvas(canvas, (opts.name || '名片') + '-二维码.png');
    });
    body.appendChild(actions);

    var modal = openModal({ title: opts.title || '二维码', body: body, narrow: true });
    modal.className += ' qr-modal';
    qrDraw(canvas, opts.link, {
      icon: opts.icon,
      label: opts.label,
      color: '#4d6bfe',
      size: 640
    });
    return modal;
  }

  function openGroupQr(c) {
    if (!c) return;
    var link = location.origin + '/join/' + encodeURIComponent(c.id);
    return openQrModal({
      title: '群二维码',
      name: c.title || '群聊',
      hue: hueFor(c.id),
      avatar: c.avatar || '',
      sub: '群号 ' + (c.number || '—'),
      copyValue: c.number || '',
      icon: qrSiteIcon(),
      label: 'M',
      link: link,
      hint: '扫一扫二维码，加入群聊'
    });
  }

  function openUserQr(u) {
    if (!u) return;
    var link = location.origin + '/?add=' + encodeURIComponent(u.id);
    return openQrModal({
      title: '我的二维码',
      name: u.displayName || u.username || '',
      hue: u.avatarHue || 210,
      avatar: u.avatar || '',
      sub: 'ID ' + (u.number || '—'),
      copyValue: u.number || '',
      icon: qrSiteIcon(),
      label: 'M',
      link: link,
      hint: '扫一扫二维码，加我为好友'
    });
  }

  /* ---------------------------- 扫一扫加入群聊 ---------------------------- */

  function openJoinGroup(id) {
    var body = openPanel({ title: '加入群聊', subtitle: '来自分享的群二维码', back: '/' });
    var wrap = ce('div', 'join-page');
    body.appendChild(wrap);
    wrap.appendChild(ce('div', 'list-empty', '正在读取群信息…'));

    api('/api/groups/' + encodeURIComponent(id) + '/preview').then(function (d) {
      var g = d.group;
      clear(wrap);
      var card = ce('div', 'join-card');
      card.appendChild(avatarEl(g.title, hueFor(g.id), 64, 'lg', g.avatar || ''));
      card.appendChild(ce('div', 'join-name', g.title));
      card.appendChild(ce('div', 'join-sub',
        '群号 ' + (g.number || '—') + ' · ' + g.memberCount + ' 位成员'));
      wrap.appendChild(card);

      var tipText = g.joined ? '你已经在这个群里了'
        : (g.joinMode === 'private' ? '该群不允许通过链接加入'
          : (g.joinMode === 'approval' ? '加入需要管理员验证' : '加入后即可查看群消息'));
      wrap.appendChild(ce('div', 'join-tip', tipText));

      var btn = ce('button', 'btn btn-primary join-btn', g.joined ? '进入群聊' : '加入群聊');
      if (g.joined) {
        btn.addEventListener('click', function () {
          go('/', true);
          openConv(g.id);
        });
      } else if (g.joinMode === 'private') {
        btn.disabled = true;
      } else {
        btn.addEventListener('click', function () {
          btn.disabled = true;
          btn.textContent = '正在加入…';
          api('/api/conversations/' + g.id + '/join', { method: 'POST' }).then(function (r) {
            if (r.pending) {
              btn.textContent = '已提交申请';
              toast('已提交进群申请，等待管理员通过');
              return;
            }
            toast('已加入群聊');
            go('/', true);
            loadConversations().then(function () { openConv(g.id); });
          }).catch(function (e) {
            btn.disabled = false;
            btn.textContent = '加入群聊';
            toast(e.message, true);
          });
        });
      }
      wrap.appendChild(btn);
    }).catch(function (e) {
      clear(wrap);
      wrap.appendChild(ce('div', 'list-empty', e.message || '群聊不存在'));
    });
  }

/* ===== 16z-route.js ===== */
  /* -------------------------------- 页面路由 -------------------------------- */
  /* 聊天页回到根地址（原来的「域名 + /#」），其它大功能是独立页面：
       /                   消息（会话列表 + 聊天）
       /contacts           联系人
       /archive            记录          /archive/note       新建笔记
                                       /archive/note/:id   编辑笔记
       /moments            朋友圈        /moments/new        发表动态
       /mail               邮箱          /mail/account       邮箱账号
     服务端对非静态资源路径回退到 index.html，所以直接刷新也能打开。
  */

  var PAGE_HELP = {
    archive: ['记录会把你所有会话里的内容归档检索，点条目能跳回原消息。', '笔记只有你自己能看到。'],
    'note-new': ['笔记只有你自己能看到，不会发到任何会话。'],
    'note-edit': ['笔记只有你自己能看到，不会发到任何会话。'],
    moments: ['只有你的好友能看到你发的动态。', '一条动态最多 9 张图片。'],
    'moments-new': ['只有你的好友能看到你发的动态。', '一条动态最多 9 张图片。'],
    mail: ['发到下面地址的邮件都会出现在这里。', '点「写信」可以用你的邮箱地址发信。'],
    'mail-compose': ['发件地址默认用你的默认邮箱，可以在「邮箱账号」里切换。'],
    'mail-account': [
      '默认地址用于展示和复制，可以随时切换。',
      '英文地址只能创建一次，删除后才能换。',
      '停用的地址收不到邮件，发来的会被退回。'
    ]
  };

  function normalizePath(value) {
    var p = String(value || '/');
    p = p.replace(/\/{2,}/g, '/');
    if (p.length > 1 && p.charAt(p.length - 1) === '/') p = p.slice(0, -1);
    return p || '/';
  }

  function currentPath() {
    return normalizePath(location.pathname);
  }

  function queryParam(name) {
    try {
      return new URLSearchParams(location.search).get(name) || '';
    } catch (e) {
      return '';
    }
  }

  function routeInfo() {
    var p = currentPath();
    if (p === '/' || p === '/chat' || p === '/index.html') return { name: 'chat' };
    if (p === '/contacts') return { name: 'contacts' };
    if (p === '/discover') return { name: 'discover' };
    if (p === '/moments') return { name: 'moments' };
    if (p === '/moments/new') return { name: 'moments-new' };
    if (p === '/archive') return { name: 'archive' };
    if (p === '/archive/note') return { name: 'note-new' };
    var m = /^\/archive\/note\/([A-Za-z0-9_-]{1,40})$/.exec(p);
    if (m) return { name: 'note-edit', id: m[1] };
    if (p === '/mail') return { name: 'mail' };
    var join = /^\/join\/([A-Za-z0-9_-]{1,40})$/.exec(p);
    if (join) return { name: 'join-group', id: join[1] };
    if (p === '/mail/compose') {
      return {
        name: 'mail-compose',
        draft: queryParam('draft'),
        reply: queryParam('reply'),
        forward: queryParam('forward')
      };
    }
    if (p === '/mail/account') return { name: 'mail-account', tab: queryParam('tab') };
    return { name: 'chat' };
  }

  function railFor(name) {
    if (name === 'contacts') return 'contacts';
    if (name === 'discover') return 'discover';
    if (name === 'moments' || name === 'moments-new') return 'moments';
    if (name === 'archive' || name === 'note-new' || name === 'note-edit') return 'archive';
    if (name === 'mail' || name === 'mail-account' || name === 'mail-compose') return 'mail';
    return 'chats';
  }

  function setRailOn(tab) {
    $$('.rail-tab').forEach(function (btn) {
      var dataTab = btn.getAttribute('data-tab');
      var on = dataTab ? dataTab === tab : (btn.id === tab + 'Tab');
      btn.classList.toggle('is-on', on);
    });
  }

  function go(path, replace) {
    var target = path || '/';
    var now = currentPath() + (location.search || '');
    if (now === target) {
      renderRoute();
      return;
    }
    if (replace) history.replaceState({}, '', target);
    else history.pushState({}, '', target);
    renderRoute();
  }

  function loadNoteThenEdit(id) {
    api('/api/notes/' + id).then(function (d) {
      openNoteEditor(d.note);
    }).catch(function (e) {
      toast(e.message, true);
      go('/archive', true);
    });
  }

  /* 右下角的「?」：当前页面的功能说明放这里，页面上不再堆一堆提示文字 */
  function renderHelp(name) {
    var host = $('#pageHost');
    if (!host) return;
    var tips = PAGE_HELP[name];
    if (!tips) return;
    var fab = ce('button', 'help-fab', '?');
    fab.type = 'button';
    fab.title = '功能说明';
    fab.setAttribute('aria-label', '功能说明');
    fab.addEventListener('click', function (e) {
      e.stopPropagation();
      var items = [];
      tips.forEach(function (text, i) {
        if (i) items.push('-');
        items.push({ text: text });
      });
      // openPop 自己会在同一个锚点上做「再点一次收起」
      openPop(fab, items, { align: 'right', above: true });
    });
    host.appendChild(fab);
  }

  function renderRoute() {
    if (!S.me) return;
    var r = routeInfo();

    // /chat、/index.html 都收敛回根地址，和原来的「域名 + /#」一致
    if (currentPath() === '/chat' || currentPath() === '/index.html') {
      history.replaceState({}, '', '/' + (location.search || ''));
    }

    setRailOn(railFor(r.name));

    if (r.name === 'chat') {
      closePanel(true);
      pageMode(false);
      if (S.tab !== 'chats') setTab('chats');
      var conv = queryParam('conv');
      if (conv && conv !== S.activeId) openConv(conv);
      else if (!conv && window.innerWidth <= 760 &&
        document.body.classList.contains('chat-open')) {
        // 手机返回键回到列表：地址已经不带 conv，收起聊天区并断开该会话的 WS
        S.chatPushed = false;
        closeChatView();
      }
      return;
    }

    if (r.name === 'contacts') {
      closePanel(true);
      pageMode(false);
      if (S.tab !== 'contacts') setTab('contacts');
      return;
    }

    if (r.name === 'discover') {
      closePanel(true);
      pageMode(false);
      if (S.tab !== 'discover') setTab('discover');
      return;
    }

    // 页面模式：隐藏会话列表和消息区
    pageMode(true);
    if (r.name === 'moments') openMoments();
    else if (r.name === 'moments-new') openMomentComposer();
    else if (r.name === 'archive') openArchive();
    else if (r.name === 'note-new') openNoteEditor(null);
    else if (r.name === 'note-edit') loadNoteThenEdit(r.id);
    else if (r.name === 'mail') openMail();
    else if (r.name === 'mail-account') openMailAccount(r.tab);
    else if (r.name === 'join-group') openJoinGroup(r.id);
    else if (r.name === 'mail-compose') {
      openMailComposer({ draftId: r.draft, replyId: r.reply, forwardId: r.forward });
    }
    renderHelp(r.name);
  }

  function startRouter() {
    window.addEventListener('popstate', renderRoute);
  }

/* ===== 17-boot.js ===== */
  /* --------------------------------- 启动 ---------------------------------- */

  bindEvents();
  resizeInput();
  updateComposerHint();
  boot();
})();
