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
