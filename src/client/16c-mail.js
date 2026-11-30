  /* --------------------------------- 邮箱 ---------------------------------- */
  /* 版式参照 QQ 邮箱：左侧文件夹 / 中间按时间分组的列表 + 工具条 / 右侧阅读窗格 */

  var mailState = {
    address: '', aliases: [],
    folder: 'inbox', list: [], counts: {},
    q: '', before: 0, beforeId: '', done: false, loading: false,
    selected: {}, current: '', html: null,
    els: null,
    // 请求序号：切换文件夹 / 连续搜索时，过期响应不能覆盖新结果
    listSeq: 0,
    readSeq: 0
  };

  var MAIL_FOLDERS = [
    { id: 'inbox', name: '收件箱', icon: 'i-inbox' },
    { id: 'sent', name: '已发送', icon: 'i-send' },
    { id: 'draft', name: '草稿箱', icon: 'i-edit' },
    { id: 'star', name: '星标邮件', icon: 'i-star' },
    { id: 'attach', name: '带附件', icon: 'i-paperclip' },
    { id: 'trash', name: '已删除', icon: 'i-trash' }
  ];

  function mailBadge(n) {
    var dot = $('#mailDot');
    if (!dot) return;
    dot.hidden = !n;
    dot.textContent = n > 99 ? '99+' : String(n);
  }

  function notifyMail(count) {
    toast('收到 ' + count + ' 封新邮件');
    showSystemNotification('Murmur 邮箱', {
      body: '你有 ' + count + ' 封未读邮件',
      tag: 'murmur-mail',
      data: { url: '/mail' }
    });
  }

  function pollMailUnread(silent) {
    if (!S.me) return;
    api('/api/mail/unread').then(function (d) {
      var n = d.unread || 0;
      mailBadge(n);
      if (!silent && n > (S.mailUnread || 0)) notifyMail(n - (S.mailUnread || 0));
      S.mailUnread = n;
      // 邮箱面板开着时顺带刷新左侧计数
      if (mailState.els && mailState.els.nav) refreshMailCounts();
    }).catch(function () { /* 静默 */ });
  }

  function startMailPolling() {
    clearInterval(S.mailTimer);
    pollMailUnread(true);
    S.mailTimer = setInterval(function () {
      if (!document.hidden) pollMailUnread(false);
    }, 30000);
    clearInterval(S.momentTimer);
    S.momentTimer = setInterval(function () {
      if (!S.me || document.hidden) return;
      api('/api/moments/unread?since=' + (S.momentSeenAt || 0)).then(function (d) {
        var dot = $('#momentsDot');
        if (!dot) return;
        // 正在看朋友圈时不用亮红点（刚看到的动态马上会被记为已读）
        if (currentPath() === '/moments') { dot.hidden = true; return; }
        dot.hidden = !(d.count > 0);
      }).catch(function () { /* 静默 */ });
    }, 60000);
  }

  function refreshMailCounts() {
    return api('/api/mail/counts').then(function (d) {
      mailState.counts = d.counts || {};
      mailBadge(mailState.counts.unread || 0);
      S.mailUnread = mailState.counts.unread || 0;
      if (mailState.els) {
        renderMailNav();
        // 未读数会影响「全部已读」按钮的可用状态
        renderMailToolbar();
      }
      return mailState.counts;
    }).catch(function () { return {}; });
  }

  function mailFolderName(id) {
    for (var i = 0; i < MAIL_FOLDERS.length; i++) {
      if (MAIL_FOLDERS[i].id === id) return MAIL_FOLDERS[i].name;
    }
    return '收件箱';
  }

  function mailTimeText(ts) {
    if (!ts) return '';
    var d = new Date(ts * 1000);
    var n = new Date();
    if (sameDay(d, n)) return fmtClock(ts);
    if (sameDay(d, new Date(n.getTime() - 86400000))) return '昨天';
    if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  }

  function mailFullTime(ts) {
    var d = new Date(ts * 1000);
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + fmtClock(ts);
  }

  function mailGroup(ts) {
    var d = new Date(ts * 1000);
    var n = new Date();
    if (sameDay(d, n)) return '今天';
    if (sameDay(d, new Date(n.getTime() - 86400000))) return '昨天';
    if (n.getTime() - d.getTime() < 7 * 86400000) return '本周';
    return '更早';
  }

  function openMail() {
    mailState.selected = {};
    mailState.current = '';
    mailState.done = false;
    mailState.before = 0;
    mailState.beforeId = '';
    var body = openPanel({
      title: '邮箱',
      subtitle: '收发一体',
      className: 'panel-mail',
      headRight: accountButton()
    });
    var wrap = ce('div', 'mbx');
    var nav = ce('aside', 'mbx-nav');
    var listCol = ce('section', 'mbx-list');
    var read = ce('section', 'mbx-read');
    wrap.appendChild(nav);
    wrap.appendChild(listCol);
    wrap.appendChild(read);
    body.appendChild(wrap);
    mailState.els = { wrap: wrap, nav: nav, list: listCol, read: read };

    /* ---------- 左：文件夹 ---------- */
    renderMailNav();

    /* ---------- 中：搜索栏 + 标题 + 工具条 + 列表 ---------- */
    // 搜索框单独占一行（对齐 QQ 邮箱），不再挤在标题右边
    var searchBar = ce('div', 'mbx-searchbar');
    var search = ce('label', 'mbx-search');
    search.appendChild(icon('i-search'));
    var input = ce('input');
    input.type = 'search';
    input.placeholder = '搜索发件人、主题、正文';
    search.appendChild(input);
    searchBar.appendChild(search);
    listCol.appendChild(searchBar);
    mailState.els.searchInput = input;

    var lhead = ce('div', 'mbx-lhead');
    var back = ce('button', 'mbx-back');
    back.type = 'button';
    back.appendChild(icon('i-back'));
    back.appendChild(ce('span', '', '返回'));
    back.hidden = true;
    back.addEventListener('click', function () {
      input.value = '';
      mailState.q = '';
      mailState.current = '';
      renderReadPane(null);
      loadMailList(true);
    });
    var ltitle = ce('h3', 'mbx-ltitle', mailFolderName(mailState.folder));
    var total = ce('span', 'mbx-total', '');
    var refresh = ce('button', 'icon-btn', '');
    refresh.title = '刷新';
    refresh.appendChild(icon('i-refresh'));
    lhead.appendChild(back);
    lhead.appendChild(ltitle);
    lhead.appendChild(total);
    lhead.appendChild(refresh);
    listCol.appendChild(lhead);
    mailState.els.ltitle = ltitle;
    mailState.els.total = total;
    mailState.els.back = back;

    var toolbar = ce('div', 'mbx-toolbar');
    listCol.appendChild(toolbar);
    mailState.els.toolbar = toolbar;

    var scroller = ce('div', 'mbx-rows');
    listCol.appendChild(scroller);
    mailState.els.rows = scroller;
    mailState.els.scroller = scroller;

    /* ---------- 右：阅读窗格 ---------- */
    renderReadPane(null);

    // 搜索 / 刷新 / 滚动加载
    var timer = 0;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        mailState.q = input.value.trim();
        loadMailList(true);
      }, 260);
    });
    refresh.addEventListener('click', function () {
      loadMailList(true);
      refreshMailCounts();
    });
    scroller.addEventListener('scroll', function () {
      if (scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 160) loadMailList(false);
    }, { passive: true });

    // 键盘：上下切换、Delete 删除
    scroller.setAttribute('tabindex', '0');
    scroller.addEventListener('keydown', function (e) {
      var list = mailState.list;
      if (!list.length) return;
      var idx = -1;
      for (var i = 0; i < list.length; i++) if (list[i].id === mailState.current) idx = i;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var nextIdx = e.key === 'ArrowDown' ? Math.min(list.length - 1, idx + 1) : Math.max(0, idx - 1);
        selectMail(list[nextIdx].id, true);
        var node = scroller.querySelector('.mbx-row.is-on');
        if (node) node.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Delete' && mailState.current) {
        e.preventDefault();
        mailAct([mailState.current], mailState.folder === 'trash' ? 'delete' : 'trash');
      }
    });

    // 面板里的点击：点空白清空多选
    listCol.addEventListener('click', function (e) {
      if (e.target === scroller || e.target === listCol) {
        mailState.selected = {};
        renderMailToolbar();
        Array.prototype.forEach.call(scroller.querySelectorAll('.mbx-row'), function (n) {
          n.classList.remove('is-sel');
        });
      }
    });

    api('/api/mail/me').then(function (d) {
      mailState.address = d.address || '';
      mailState.defaultAddress = d.defaultAddress || d.address || '';
      mailState.aliases = d.aliases || [];
      mailState.addresses = d.addresses || [];
      if (mailState.accountSmall) mailState.accountSmall.textContent = mailState.defaultAddress || '我的邮箱';
      renderMailNav();
      mailBadge(d.unread || 0);
      S.mailUnread = d.unread || 0;
    }).catch(function (e) { toast(e.message, true); });

    refreshMailCounts();
    loadMailList(true);

    // 已经开启通知开关、但浏览器还没授权时，进邮箱顺手申请一次（用户手势内）
    try {
      if (notifyPrefs().on && notifyPermissionState() === 'default') requestNotifyPermission();
    } catch (e) { /* 忽略 */ }
  }

  /* ---------- 账号按钮 + 下拉 ---------- */
  function accountButton() {
    var me = S.me || {};
    var btn = ce('button', 'mbx-account');
    btn.appendChild(userAvatar(me, 24));
    var text = ce('span', 'mbx-account-text');
    text.appendChild(ce('b', '', me.displayName || ''));
    var small = ce('small', '', mailState.defaultAddress || mailState.address || '我的邮箱');
    text.appendChild(small);
    btn.appendChild(text);
    btn.appendChild(icon('i-down'));
    mailState.accountSmall = small;
    btn.addEventListener('click', function () {
      openPop(btn, [
        { headerNode: accountCard() },
        '-',
        { label: '账号与安全', icon: 'i-shield', onClick: function () { go('/mail/account'); } },
        { label: '安全设置', icon: 'i-settings', onClick: function () { go('/mail/account?tab=security'); } },
        '-',
        { label: '帮助中心', icon: 'i-chat', onClick: function () { toast('有问题可以直接联系管理员'); } },
        { label: '意见反馈', icon: 'i-note', onClick: function () { toast('感谢反馈，可以直接告诉管理员'); } },
        '-',
        {
          label: '退出登录', icon: 'i-logout', danger: true,
          onClick: function () {
            api('/api/auth/logout', { method: 'POST' }).then(function () {
              closePanel();
              showAuth({ brand: S.brand });
            }).catch(function () { closePanel(); showAuth({ brand: S.brand }); });
          }
        }
      ], { align: 'right' });
    });
    return btn;
  }

  /* ---------- 左侧文件夹 ---------- */
  function renderMailNav() {
    var nav = mailState.els && mailState.els.nav;
    if (!nav) return;
    clear(nav);
    var counts = mailState.counts || {};

    var write = ce('button', 'mbx-write');
    write.appendChild(icon('i-edit'));
    write.appendChild(ce('span', '', '写信'));
    write.addEventListener('click', function () { go('/mail/compose'); });
    nav.appendChild(write);

    MAIL_FOLDERS.forEach(function (f) {
      var btn = ce('button', 'mbx-folder' + (mailState.folder === f.id ? ' is-on' : ''));
      btn.appendChild(icon(f.icon));
      btn.appendChild(ce('span', '', f.name));
      // 只有收件箱的「未读」才算提示：已发送/草稿只是数量，读过也不会消失，容易误会成没读
      var unread = counts.unread || 0;
      if (f.id === 'inbox' && unread > 0) {
        btn.appendChild(ce('span', 'mbx-badge is-unread', String(unread > 99 ? '99+' : unread)));
      }
      btn.addEventListener('click', function () {
        if (mailState.folder === f.id) return;
        mailState.folder = f.id;
        mailState.current = '';
        mailState.selected = {};
        mailState.q = '';
        var si = mailState.els && mailState.els.searchInput;
        if (si) si.value = '';
        renderMailNav();
        renderReadPane(null);
        loadMailList(true);
      });
      nav.appendChild(btn);
    });
  }

  /* ---------- 中间工具条 ---------- */
  function selIds() {
    var out = [];
    Object.keys(mailState.selected).forEach(function (id) {
      if (mailState.selected[id]) out.push(id);
    });
    return out;
  }

  function renderMailToolbar() {
    var bar = mailState.els && mailState.els.toolbar;
    if (!bar) return;
    clear(bar);
    var ids = selIds();
    var all = mailState.list.length > 0 && ids.length === mailState.list.length;
    var trash = mailState.folder === 'trash';

    var check = ce('label', 'mbx-check mbx-check-all');
    var cb = ce('input');
    cb.type = 'checkbox';
    cb.checked = all;
    cb.addEventListener('change', function () {
      mailState.list.forEach(function (m) { mailState.selected[m.id] = cb.checked; });
      renderMailRows();
      renderMailToolbar();
    });
    check.appendChild(cb);
    bar.appendChild(check);

    function tool(label, title, onClick, disabled, danger) {
      var b = ce('button', 'mbx-tbtn' + (danger ? ' is-danger' : ''));
      b.textContent = label;
      b.title = title || label;
      b.disabled = !!disabled;
      b.addEventListener('click', onClick);
      bar.appendChild(b);
      return b;
    }

    var draftBox = mailState.folder === 'draft';
    if (trash) {
      tool('恢复', '移回收件箱', function () { mailAct(ids, 'restore'); }, !ids.length);
      tool('彻底删除', '删除后无法恢复', function () {
        uiConfirm({ message: '彻底删除选中的 ' + ids.length + ' 封邮件？删除后无法恢复。', okText: '彻底删除' })
          .then(function (ok) { if (ok) mailAct(ids, 'delete'); });
      }, !ids.length, true);
    } else if (draftBox) {
      tool('写新邮件', '另写一封', function () { go('/mail/compose'); }, false);
      tool('删除', '永久删除草稿', function () { mailAct(ids, 'delete'); }, !ids.length, true);
    } else {
      tool('删除', '移到已删除', function () { mailAct(ids, 'trash'); }, !ids.length, true);
      if (mailState.folder === 'inbox') {
        tool('全部已读', '把收件箱里的邮件全部标为已读', function () {
          api('/api/mail/read-all', { method: 'POST', body: {} }).then(function () {
            mailState.list.forEach(function (m) { m.isRead = true; });
            renderMailRows();
            refreshMailCounts();
            toast('已全部标为已读');
          }).catch(function (e) { toast(e.message, true); });
        }, !(mailState.counts.unread > 0));
      }
    }

    if (ids.length) {
      var mark = tool('标记为', '', null, false);
      mark.appendChild(icon('i-down'));
      mark.addEventListener('click', function (e) {
        e.stopPropagation();
        openPop(mark, [
          { label: '已读', onClick: function () { mailAct(ids, 'read'); } },
          { label: '未读', onClick: function () { mailAct(ids, 'unread'); } },
          '-',
          { label: '星标', onClick: function () { mailAct(ids, 'star'); } },
          { label: '取消星标', onClick: function () { mailAct(ids, 'unstar'); } }
        ]);
      });
      if (!trash) {
        var move = tool('移动到', '', null, false);
        move.appendChild(icon('i-down'));
        move.addEventListener('click', function (e) {
          e.stopPropagation();
          openPop(move, [
            { label: '已删除', onClick: function () { mailAct(ids, 'trash'); } }
          ]);
        });
      }
      var info = ce('span', 'mbx-selinfo', '已选 ' + ids.length + ' 封');
      bar.appendChild(info);
    }
  }

  /* ---------- 列表 ---------- */
  function loadMailList(reset) {
    // 加载下一页时防抖；重置（切文件夹 / 搜索）永远允许，并让旧请求的结果作废
    if (!reset && (mailState.loading || mailState.done)) return;
    var seq = (mailState.listSeq || 0) + 1;
    mailState.listSeq = seq;
    mailState.loading = true;
    var url = '/api/mail?folder=' + mailState.folder + '&limit=40';
    if (mailState.q) url += '&q=' + encodeURIComponent(mailState.q);
    if (!reset && mailState.before) {
      url += '&before=' + mailState.before;
      if (mailState.beforeId) url += '&beforeId=' + encodeURIComponent(mailState.beforeId);
    }
    api(url).then(function (d) {
      if (seq !== mailState.listSeq) return;
      var rows = d.mails || [];
      if (reset) {
        mailState.list = rows;
        mailState.before = 0;
        mailState.beforeId = '';
        mailState.selected = {};
      } else {
        mailState.list = mailState.list.concat(rows);
      }
      if (rows.length) {
        var last = rows[rows.length - 1];
        mailState.before = last.receivedAt;
        mailState.beforeId = last.id || '';
      }
      mailState.done = !d.hasMore;
      mailState.loading = false;
      if (mailState.els && mailState.els.total) {
        var searching = !!mailState.q;
        mailState.els.total.textContent = mailState.done
          ? ('共 ' + mailState.list.length + ' 封')
          : ('已加载 ' + mailState.list.length + ' 封');
        mailState.els.ltitle.textContent = searching ? '邮件搜索结果' : mailFolderName(mailState.folder);
        if (mailState.els.back) mailState.els.back.hidden = !searching;
      }
      renderMailRows();
      renderMailToolbar();
    }).catch(function (e) {
      if (seq !== mailState.listSeq) return;
      mailState.loading = false;
      toast(e.message, true);
    });
  }

  function renderMailRows() {
    var scroller = mailState.els && mailState.els.scroller;
    if (!scroller) return;
    // 选中一封邮件会整列表重绘：保留滚动位置，否则会跳回顶部
    var keepTop = scroller.scrollTop;
    clear(scroller);
    var list = mailState.list;
    if (!list.length) {
      var empty = ce('div', 'mbx-empty');
      empty.appendChild(icon('i-inbox'));
      empty.appendChild(ce('div', '', mailState.q ? '没有找到相关邮件' : (mailState.folder === 'trash' ? '已删除里没有邮件' : '还没有收到邮件')));
      scroller.appendChild(empty);
      return;
    }
    var lastGroup = '';
    var groupCounts = {};
    list.forEach(function (m) {
      var g = mailGroup(m.receivedAt);
      groupCounts[g] = (groupCounts[g] || 0) + 1;
    });
    list.forEach(function (m) {
      var g = mailGroup(m.receivedAt);
      if (g !== lastGroup) {
        lastGroup = g;
        var head = ce('div', 'mbx-group');
        head.appendChild(ce('span', '', g));
        head.appendChild(ce('em', '', '(' + groupCounts[g] + '封)'));
        scroller.appendChild(head);
      }
      scroller.appendChild(mailRow(m));
    });
    if (mailState.done) {
      scroller.appendChild(ce('div', 'mbx-end', '— 共 ' + list.length + ' 封 —'));
    }
    scroller.scrollTop = keepTop;
  }

  function mailRow(m) {
    var outgoing = m.direction === 'out' || m.direction === 'draft';
    var row = ce('div', 'mbx-row' +
      ((!m.isRead && !outgoing) ? ' is-unread' : '') +
      (mailState.current === m.id ? ' is-on' : '') +
      (mailState.selected[m.id] ? ' is-sel' : ''));
    row.setAttribute('data-id', m.id);

    var check = ce('label', 'mbx-check');
    var cb = ce('input');
    cb.type = 'checkbox';
    cb.checked = !!mailState.selected[m.id];
    cb.addEventListener('click', function (e) { e.stopPropagation(); });
    cb.addEventListener('change', function () {
      mailState.selected[m.id] = cb.checked;
      row.classList.toggle('is-sel', cb.checked);
      renderMailToolbar();
    });
    check.appendChild(cb);
    row.appendChild(check);

    var content = ce('div', 'mbx-content');
    var r1 = ce('div', 'mbx-r1');
    var who = m.fromName || m.fromAddr || '未知发件人';
    if (m.direction === 'draft') who = '草稿：' + (m.toAddr || '未填写收件人');
    else if (m.direction === 'out') who = '收件人：' + (m.toAddr || '(无收件人)');
    r1.appendChild(ce('span', 'mbx-from', who));
    var flags = ce('span', 'mbx-flags');
    if (m.starred) {
      var st = icon('i-star-solid');
      st.classList.add('is-star');
      flags.appendChild(st);
    }
    if (m.attachCount > 0) {
      var clip = icon('i-paperclip');
      clip.title = m.attachCount + ' 个附件';
      flags.appendChild(clip);
    }
    r1.appendChild(flags);
    r1.appendChild(ce('span', 'mbx-date', mailTimeText(m.receivedAt)));
    content.appendChild(r1);

    var r2 = ce('div', 'mbx-r2');
    r2.appendChild(ce('span', 'mbx-subj', m.subject || '(无主题)'));
    if (m.snippet) r2.appendChild(ce('span', 'mbx-snip', ' - ' + m.snippet));
    var star = ce('button', 'mbx-starbtn' + (m.starred ? ' is-on' : ''));
    star.title = m.starred ? '取消星标' : '标为星标';
    star.appendChild(icon(m.starred ? 'i-star-solid' : 'i-star'));
    star.addEventListener('click', function (e) {
      e.stopPropagation();
      api('/api/mail/' + m.id, { method: 'PATCH', body: { starred: !m.starred } }).then(function () {
        m.starred = !m.starred;
        if (mailState.folder === 'star' && !m.starred) {
          mailState.list = mailState.list.filter(function (x) { return x.id !== m.id; });
          if (mailState.current === m.id) { mailState.current = ''; renderReadPane(null); }
          renderMailRows();
        } else if (row.parentNode) {
          row.parentNode.replaceChild(mailRow(m), row);
        }
        refreshMailCounts();
      }).catch(function (err) { toast(err.message, true); });
    });
    r2.appendChild(star);
    content.appendChild(r2);
    row.appendChild(content);

    row.addEventListener('click', function () { selectMail(m.id, false); });
    return row;
  }

  function selectMail(id, keepRead) {
    // 网页版/纯文本只对当前这封邮件生效，换一封就回到「纯文本优先」，避免一封信切到网页版后所有邮件都走 HTML
    if (mailState.current !== id) mailState.html = null;
    mailState.current = id;
    var seq = (mailState.readSeq || 0) + 1;
    mailState.readSeq = seq;
    Array.prototype.forEach.call(mailState.els.rows.querySelectorAll('.mbx-row'), function (n) {
      n.classList.toggle('is-on', n.getAttribute('data-id') === id);
    });
    api('/api/mail/' + id + (keepRead ? '?keep=1' : '')).then(function (d) {
      // 快速连点 / 打开后又返回：过期响应直接丢弃，避免正文被上一封覆盖
      if (seq !== mailState.readSeq || mailState.current !== id) return;
      var mail = d.mail || {};
      for (var i = 0; i < mailState.list.length; i++) {
        if (mailState.list[i].id === id) {
          if (!keepRead) mailState.list[i].isRead = true;
          mailState.list[i].starred = !!mail.starred;
        }
      }
      renderMailRows();
      renderReadPane(mail);
      if (!keepRead) refreshMailCounts();
    }).catch(function (e) {
      if (seq !== mailState.readSeq) return;
      toast(e.message, true);
    });
  }

  /** 批量操作后统一刷新 */
  function mailAct(ids, action) {
    if (!ids || !ids.length) return;
    api('/api/mail/batch', { method: 'POST', body: { ids: ids, action: action } }).then(function () {
      var msgs = {
        read: '已标为已读', unread: '已标为未读', star: '已加星标', unstar: '已取消星标',
        trash: '已移到已删除', restore: '已移回收件箱', delete: '已彻底删除'
      };
      toast(msgs[action] || '完成');
      if (action === 'trash' || action === 'restore' || action === 'delete' ||
        action === 'unstar' || action === 'star') {
        if (ids.indexOf(mailState.current) >= 0) {
          mailState.current = '';
          renderReadPane(null);
        }
        loadMailList(true);
      } else {
        renderMailRows();
      }
      mailState.selected = {};
      renderMailToolbar();
      refreshMailCounts();
    }).catch(function (e) { toast(e.message, true); });
  }

  /* 网页版正文直接渲染在页面里（不再用 iframe）：Via / Android WebView 对
     srcdoc + sandbox 的 iframe 支持不稳定，会把正文渲染成整块白屏。
     渲染前清掉脚本、样式和可能撑破布局的属性，避免邮件 HTML 影响主页面。 */
  var MAIL_DROP_TAGS = {
    script: 1, style: 1, link: 1, meta: 1, base: 1, iframe: 1, frame: 1, frameset: 1,
    object: 1, embed: 1, applet: 1, form: 1, input: 1, button: 1, textarea: 1, select: 1,
    option: 1, svg: 1, math: 1, video: 1, audio: 1, canvas: 1, template: 1, noscript: 1
  };

  function mailSafeNode(html) {
    var doc = null;
    try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch (e) { doc = null; }
    var frag = document.createDocumentFragment();
    if (!doc || !doc.body) return frag;
    var all = doc.body.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var tag = el.tagName.toLowerCase();
      if (MAIL_DROP_TAGS[tag]) { el.parentNode.removeChild(el); continue; }
      var attrs = Array.prototype.slice.call(el.attributes);
      for (var j = 0; j < attrs.length; j++) {
        var name = attrs[j].name.toLowerCase();
        var val = String(attrs[j].value || '');
        if (name.indexOf('on') === 0 || name === 'style' || name === 'class' || name === 'id'
          || name === 'srcset' || name === 'background' || name === 'bgcolor' || name === 'color'
          || name === 'face' || name === 'width' || name === 'height') {
          el.removeAttribute(attrs[j].name);
          continue;
        }
        if ((name === 'href' || name === 'src' || name === 'action')
          && /^\s*(javascript|vbscript|data:text\/html)/i.test(val)) {
          el.removeAttribute(attrs[j].name);
        }
      }
      if (tag === 'a') {
        var href = el.getAttribute('href') || '';
        if (href && !/^(https?:|mailto:)/i.test(href)) el.removeAttribute('href');
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      } else if (tag === 'img') {
        var src = el.getAttribute('src') || '';
        if (src && !/^(https?:|data:image\/|\/api\/)/i.test(src)) el.removeAttribute('src');
        el.setAttribute('loading', 'lazy');
        if (!el.getAttribute('src')) el.parentNode.removeChild(el);
      }
    }
    while (doc.body.firstChild) frag.appendChild(doc.body.firstChild);
    return frag;
  }

  /* ---------- 右侧阅读窗格 ---------- */
  /** 手机上列表与正文互斥：打开邮件后正文占满整屏，返回键回到列表 */
  function setMailReading(on) {
    var wrap = mailState.els && mailState.els.wrap;
    if (wrap) wrap.classList.toggle('is-reading', !!on);
  }

  /** HTML 邮件抽一份纯文本，网页版 iframe 白屏时可以切换查看 */
  function mailHtmlToText(html) {
    var raw = String(html || '');
    if (!raw) return '';
    try {
      var doc = new DOMParser().parseFromString(raw, 'text/html');
      var text = doc.body ? doc.body.textContent : '';
      return String(text || '').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    } catch (e) {
      return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
  }

  function renderReadPane(mail) {
    var read = mailState.els && mailState.els.read;
    if (!read) return;
    clear(read);
    if (!mail) {
      setMailReading(false);
      var empty = ce('div', 'mbx-rempty');
      var pic = ce('div', 'mbx-rempty-icon');
      pic.appendChild(icon('i-mail'));
      empty.appendChild(pic);
      empty.appendChild(ce('div', '', '未选中任何邮件'));
      read.appendChild(empty);
      return;
    }

    try {

    var head = ce('div', 'mbx-rhead');
    var subjRow = ce('div', 'mbx-rsubj');
    var rback = ce('button', 'icon-btn mbx-rback');
    rback.type = 'button';
    rback.title = '返回列表';
    rback.setAttribute('aria-label', '返回列表');
    rback.appendChild(icon('i-back'));
    rback.addEventListener('click', function () {
      mailState.current = '';
      renderReadPane(null);
      renderMailRows();
    });
    subjRow.appendChild(rback);
    subjRow.appendChild(ce('h3', '', mail.subject || '(无主题)'));
    var star = ce('button', 'icon-btn mbx-rstar' + (mail.starred ? ' is-on' : ''));
    star.title = mail.starred ? '取消星标' : '标为星标';
    star.appendChild(icon(mail.starred ? 'i-star-solid' : 'i-star'));
    star.addEventListener('click', function () {
      api('/api/mail/' + mail.id, { method: 'PATCH', body: { starred: !mail.starred } }).then(function () {
        mail.starred = !mail.starred;
        for (var i = 0; i < mailState.list.length; i++) {
          if (mailState.list[i].id === mail.id) mailState.list[i].starred = mail.starred;
        }
        renderMailRows();
        refreshMailCounts();
        // 星标文件夹里取消星标后，这封邮件就不该再留在当前列表
        if (mailState.folder === 'star' && !mail.starred) {
          mailState.current = '';
          loadMailList(true);
          renderReadPane(null);
          return;
        }
        renderReadPane(mail);
      }).catch(function (err) { toast(err.message, true); });
    });
    subjRow.appendChild(star);
    head.appendChild(subjRow);

    var meta = ce('div', 'mbx-rmeta');
    var initial = ce('span', 'mbx-ravatar', (mail.fromName || mail.fromAddr || '?').charAt(0).toUpperCase());
    initial.style.background = 'hsl(' + (hashHue(mail.fromAddr || '') ) + ',58%,52%)';
    meta.appendChild(initial);
    var metaMain = ce('div', 'mbx-rmeta-main');
    var line1 = ce('div', 'mbx-rmeta-line');
    line1.appendChild(ce('b', '', mail.fromName || ''));
    line1.appendChild(ce('span', 'mbx-raddr', '<' + (mail.fromAddr || '') + '>'));
    line1.appendChild(ce('span', 'mbx-rtime', mailFullTime(mail.receivedAt)));
    metaMain.appendChild(line1);
    var line2 = ce('div', 'mbx-rmeta-line is-sub');
    var toText = mail.direction === 'out' || mail.direction === 'draft'
      ? (mail.toAddr || '（未填写收件人）')
      : (mail.toAddr || mailState.address);
    line2.appendChild(ce('span', '', '收件人：' + toText));
    if (mail.ccAddr) line2.appendChild(ce('span', '', '抄送：' + mail.ccAddr));
    metaMain.appendChild(line2);
    meta.appendChild(metaMain);

    var acts = ce('div', 'mbx-racts');
    function act(iconId, title, onClick, label) {
      var b = ce('button', 'mbx-rbtn');
      b.title = title;
      if (iconId) b.appendChild(icon(iconId));
      if (label) b.appendChild(ce('span', '', label));
      b.addEventListener('click', onClick);
      acts.appendChild(b);
      return b;
    }
    if (mail.direction === 'draft') {
      act('i-edit', '继续编辑草稿', function () {
        go('/mail/compose?draft=' + encodeURIComponent(mail.id));
      }, '继续编辑');
    } else {
      if (mail.direction !== 'out') {
        act('i-reply', '回复', function () {
          go('/mail/compose?reply=' + encodeURIComponent(mail.id));
        }, '回复');
      }
      act('i-forward', '转发', function () {
        go('/mail/compose?forward=' + encodeURIComponent(mail.id));
      }, '转发');
    }
    act(null, '标为未读', function () {
      api('/api/mail/' + mail.id, { method: 'PATCH', body: { isRead: false } }).then(function () {
        mail.isRead = false;
        for (var i = 0; i < mailState.list.length; i++) {
          if (mailState.list[i].id === mail.id) mailState.list[i].isRead = false;
        }
        renderMailRows();
        refreshMailCounts();
        toast('已标为未读');
      }).catch(function (err) { toast(err.message, true); });
    }, '标为未读');
    act('i-trash', mail.deletedAt ? '彻底删除' : '移到已删除', function () {
      if (mail.deletedAt) {
        uiConfirm({ message: '彻底删除这封邮件？删除后无法恢复。', okText: '彻底删除' })
          .then(function (ok) { if (ok) mailAct([mail.id], 'delete'); });
      } else {
        mailAct([mail.id], 'trash');
      }
    }, mail.deletedAt ? '彻底删除' : '删除');
    var hasTextBody = String(mail.bodyText || '').trim().length > 0;
    var htmlTooBig = String(mail.bodyHtml || '').length > 200000;
    var showingHtml = !!mail.bodyHtml && mailState.html !== false &&
      (mailState.html === true || (!hasTextBody && !htmlTooBig));
    var more = act('i-more', '更多', function () {
      var items = [];
      if (mail.bodyHtml) {
        items.push({
          label: showingHtml ? '查看纯文本' : '查看网页版',
          onClick: function () {
            mailState.html = !showingHtml;
            renderReadPane(mail);
          }
        });
        items.push('-');
      }
      items.push({ label: '复制发件人地址', onClick: function () { copyText(mail.fromAddr || ''); toast('已复制'); } });
      items.push({
        label: '复制正文',
        onClick: function () {
          copyText(String(mail.bodyText || '').trim() || mailHtmlToText(mail.bodyHtml));
          toast('已复制');
        }
      });
      items.push('-');
      items.push(mail.deletedAt
        ? {
          label: '彻底删除',
          danger: true,
          onClick: function () {
            uiConfirm({ message: '彻底删除这封邮件？', okText: '彻底删除' })
              .then(function (ok) { if (ok) mailAct([mail.id], 'delete'); });
          }
        }
        : { label: '移到已删除', danger: true, onClick: function () { mailAct([mail.id], 'trash'); } });
      openPop(more, items, { align: 'right' });
    });
    more.appendChild(icon('i-down'));
    head.appendChild(meta);
    head.appendChild(acts);
    read.appendChild(head);

    // 只有站外来信才提示「外部邮件」；站内互发不吓人
    if (mail.direction === 'in' && mail.external) {
      var notice = ce('div', 'mbx-notice');
      notice.appendChild(ce('span', '', '外部邮件，注意识别钓鱼与诈骗。'));
      var nx = ce('button', 'mbx-notice-x', '×');
      nx.addEventListener('click', function () { read.removeChild(notice); });
      notice.appendChild(nx);
      read.appendChild(notice);
    }

    var bodyEl = ce('div', 'mbx-rbody');
    var hasHtml = !!mail.bodyHtml;
    var bodyText = String(mail.bodyText || '').trim();
    // HTML-only 的邮件默认走网页版；同时抽取一份纯文本，作为网页版白屏时的兜底。
    // 超大的 HTML 默认不渲染，避免低端手机直接卡成白屏。
    var htmlTooBig = String(mail.bodyHtml || '').length > 200000;
    var plainText = bodyText || mailHtmlToText(mail.bodyHtml);
    var showHtml = hasHtml && mailState.html !== false &&
      (mailState.html === true || (!bodyText && !htmlTooBig));
    if (showHtml) {
      bodyEl.classList.add('is-html');
      // 顶部留一个「查看纯文本」入口，网页版排版不理想时随时能切回可读文本
      var htmlBar = ce('div', 'mbx-html-bar');
      htmlBar.appendChild(ce('span', '', '网页版正文'));
      var fb = ce('button', 'mbx-html-fallback', '查看纯文本');
      fb.type = 'button';
      fb.addEventListener('click', function () {
        mailState.html = false;
        renderReadPane(mail);
      });
      htmlBar.appendChild(fb);
      bodyEl.appendChild(htmlBar);

      var htmlWrap = ce('div', 'mbx-rhtml');
      htmlWrap.appendChild(mailSafeNode(mail.bodyHtml));
      bodyEl.appendChild(htmlWrap);
    } else {
      bodyEl.classList.add('is-text');
      // 有网页版时给个入口，默认先显示纯文本，避免手机浏览器把 iframe 渲染成白屏
      if (hasHtml) {
        var textBar = ce('div', 'mbx-html-bar');
        textBar.appendChild(ce('span', '', '纯文本正文'));
        var htmlBtn = ce('button', 'mbx-html-fallback', '查看网页版');
        htmlBtn.type = 'button';
        htmlBtn.addEventListener('click', function () {
          mailState.html = true;
          renderReadPane(mail);
        });
        textBar.appendChild(htmlBtn);
        bodyEl.appendChild(textBar);
      }
      bodyEl.appendChild(ce('pre', '', plainText || '（没有正文）'));
    }
    read.appendChild(bodyEl);

    if (mail.attachments && mail.attachments.length) {
      var att = ce('div', 'mbx-rattach');
      att.appendChild(ce('div', 'mbx-rattach-title', '附件（' + mail.attachments.length + '）'));
      mail.attachments.forEach(function (a) {
        var mime = String(a.mime || '').toLowerCase();
        var src = '/api/mail/attachment/' + a.id;
        var isImg = mime.indexOf('image/') === 0 && mime !== 'image/svg+xml';
        var isVid = mime.indexOf('video/') === 0;
        // 图片 / 视频附件直接点开预览，其它类型照旧下载
        if (isImg || isVid) {
          var pv = ce('button', 'mbx-attach');
          pv.type = 'button';
          pv.appendChild(icon(isImg ? 'i-image' : 'i-play'));
          pv.appendChild(ce('span', 'mbx-attach-name', a.filename || (isImg ? '图片' : '视频')));
          pv.appendChild(ce('small', '', fmtSize(a.size || 0)));
          pv.addEventListener('click', function () {
            if (isImg) openViewerList([{ src: src, kind: 'image', name: a.filename }], 0);
            else openVideoPlayer({ src: src, name: a.filename || '视频' });
          });
          att.appendChild(pv);
          return;
        }
        var link = ce('a', 'mbx-attach');
        link.href = src;
        link.setAttribute('download', a.filename || 'attachment');
        link.appendChild(icon('i-paperclip'));
        link.appendChild(ce('span', 'mbx-attach-name', a.filename || '附件'));
        link.appendChild(ce('small', '', fmtSize(a.size || 0)));
        att.appendChild(link);
      });
      read.appendChild(att);
    }
    bodyEl.scrollTop = 0;
    setMailReading(true);
    } catch (err) {
      // 任何渲染异常都不要留下空白页：给出可读的兜底内容
      console.error('[mail] read pane failed', err);
      clear(read);
      setMailReading(true);
      var failBox = ce('div', 'mbx-rempty');
      var failIcon = ce('div', 'mbx-rempty-icon');
      failIcon.appendChild(icon('i-mail'));
      failBox.appendChild(failIcon);
      failBox.appendChild(ce('div', '', '邮件内容加载失败'));
      failBox.appendChild(ce('div', 'field-hint', '请返回列表重试，或下载原始邮件查看'));
      read.appendChild(failBox);
    }
  }

  function hashHue(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return h;
  }
