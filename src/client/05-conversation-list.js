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

