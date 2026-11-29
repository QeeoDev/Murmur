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
