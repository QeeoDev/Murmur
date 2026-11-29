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
