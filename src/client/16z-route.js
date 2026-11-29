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
