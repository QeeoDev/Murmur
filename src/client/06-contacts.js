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

