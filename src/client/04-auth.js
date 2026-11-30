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

