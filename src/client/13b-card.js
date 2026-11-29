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
