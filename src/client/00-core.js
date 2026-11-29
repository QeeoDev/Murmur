/* Murmur · 前端交互
   目标环境：Chrome / WebView ≥ 66（禁用可选链、空值合并、模块语法） */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var S = {
    me: null,
    brand: 'Murmur',
    title: 'Murmur',
    icon: '',
    notice: '',
    registration: 'invite',
    bootstrapped: false,
    tab: 'chats',
    convs: [],
    conv: null,
    detail: null,
    activeId: '',
    msgs: [],
    msgIds: {},
    pending: [],
    drafts: {},
    msgCache: {},
    detailCache: {},
    cacheOrder: [],
    friends: [],
    friendRequests: { incoming: [], outgoing: [] },
    attach: [],
    // 图片发送方式：single 单张（预览在输入框上方）/ grid 多图横滑 / mixed 图文混合
    imgMode: (function () {
      try {
        var m = localStorage.getItem('murmur:imgmode');
        if (m === 'grid' || m === 'mixed' || m === 'single') return m;
      } catch (e) { /* 忽略 */ }
      return 'single';
    })(),
    uploading: false,
    selectMode: false,
    selected: {},
    hidden: {},
    hasMore: false,
    lastSeq: 0,
    readSeq: 0,
    readSynced: 0,
    reads: {},
    typing: {},
    presence: {},
    // 好友在线状态（跨会话）：id -> 1/0，好友列表轮询与实时 presence 事件都会更新
    friendPresence: {},
    friendPresenceReady: false,
    // 手机上打开会话时压入的 history 状态：返回键优先走 history.back()
    chatPushed: false,
    // 长按触发后标记时间，用来吞掉紧随其后的合成 click，避免误开图片/会话
    longPressAt: 0,
    ws: null,
    wsOpen: false,
    wsFail: 0,
    wsTimer: 0,
    hbTimer: 0,
    pollTimer: 0,
    convTimer: 0,
    readTimer: 0,
    typingSentAt: 0,
    replyTo: null,
    listQuery: '',
    userResults: [],
    discover: { list: [], groups: [], q: '', loading: false, seen: [] },
    modal: null,
    menu: null,
    toastTimer: 0,
    searchTimer: 0,
    clockTimer: 0,
    scrollUnread: 0,
    atBottom: true,
    // 消息区最近一次看到的条数 / 翻动方向：执行「滑过 15 条才显示」的按钮规则
    scrollIdx: null,
    scrollAnchor: 0,
    scrollDir: '',
    // 从记录页跳到聊天后，聊天页的返回键要回到来源页面
    jumpBack: '',
    panel: null,
    arcType: 'all',
    mailUnread: 0,
    mailTimer: 0,
    momentTimer: 0,
    momentSeenAt: 0
  };

