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

