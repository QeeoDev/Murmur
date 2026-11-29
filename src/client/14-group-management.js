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

