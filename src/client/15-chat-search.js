  /* ------------------------------ 聊天记录 -------------------------------- */
  // 输入框右侧的「时钟」按钮打开：搜索 + 全部 / 图片视频 / 表情 / 文件 / 链接 分类。
  // 列表按日期分组，点条目直接跳到会话里的那条消息。

  var HIST_TABS = [
    { id: 'all', label: '全部' },
    { id: 'media', label: '图片/视频' },
    { id: 'sticker', label: '表情' },
    { id: 'file', label: '文件' },
    { id: 'link', label: '链接' }
  ];

  function histTextPreview(m) {
    var text = String(m.body || '');
    if (m.kind === 'mix') {
      var parts = [];
      mixBlocks(m).forEach(function (b) {
        if (b && b.t === 'text' && b.v) parts.push(String(b.v));
      });
      text = parts.join('\n');
    }
    if (m.kind === 'contact') {
      try {
        var card = JSON.parse(m.body || '{}');
        return '[名片] ' + (card.displayName || '用户');
      } catch (e) {
        return '[名片]';
      }
    }
    return text;
  }

  function histBody(m) {
    var wrap = ce('div', 'hist-body');
    if (m.revokedAt) {
      wrap.appendChild(ce('div', 'hist-text is-muted', '消息已撤回'));
      return wrap;
    }
    if (m.kind === 'sticker') {
      if (m.media && m.media.id) {
        var st = ce('img', 'hist-sticker');
        st.src = '/api/media/' + m.media.id;
        st.alt = '表情';
        st.setAttribute('data-act', 'view');
        st.setAttribute('data-media-id', m.media.id);
        wrap.appendChild(st);
      } else {
        wrap.appendChild(ce('div', 'hist-sticker-emoji', m.body || '🙂'));
      }
      return wrap;
    }
    if (m.kind === 'image' || m.kind === 'mix' || m.kind === 'video') {
      // 混合消息里可能带表情：和图片一起展示
      if (m.kind === 'mix') {
        var mixedStickers = [];
        mixBlocks(m).forEach(function (b) {
          if (b && b.t === 'sticker') mixedStickers.push(b);
        });
        if (mixedStickers.length) {
          var srow = ce('div', 'hist-thumbs');
          mixedStickers.slice(0, 6).forEach(function (b) {
            if (b.id) {
              var si = ce('img', 'hist-sticker');
              si.src = '/api/media/' + b.id;
              si.alt = '表情';
              si.loading = 'lazy';
              srow.appendChild(si);
            } else if (b.v) {
              srow.appendChild(ce('span', 'hist-sticker-emoji', b.v));
            }
          });
          wrap.appendChild(srow);
        }
      }
      var ids = messageImageIds(m);
      if (ids.length) {
        var thumbs = ce('div', 'hist-thumbs');
        ids.slice(0, 4).forEach(function (id) {
          var img = ce('img', 'hist-thumb');
          img.src = '/api/media/' + id;
          img.alt = '图片';
          img.loading = 'lazy';
          img.setAttribute('data-act', 'view');
          img.setAttribute('data-media-id', id);
          thumbs.appendChild(img);
        });
        wrap.appendChild(thumbs);
        if (ids.length > 4) wrap.appendChild(ce('div', 'hist-text is-muted', '共 ' + ids.length + ' 张图片'));
      } else if (m.kind === 'video') {
        wrap.appendChild(ce('div', 'hist-text is-muted', '[视频]'));
      }
      var caption = histTextPreview(m);
      if (caption) wrap.appendChild(ce('div', 'hist-text', caption));
      return wrap;
    }
    if (m.kind === 'file') {
      var chip = ce('div', 'hist-file');
      chip.appendChild(icon('i-file'));
      chip.appendChild(ce('span', '', (m.media && m.media.name) || '文件'));
      wrap.appendChild(chip);
      if (m.body) wrap.appendChild(ce('div', 'hist-text', m.body));
      return wrap;
    }
    if (m.kind === 'voice') {
      wrap.appendChild(ce('div', 'hist-text is-muted', '[语音]'));
      if (m.body) wrap.appendChild(ce('div', 'hist-text', m.body));
      return wrap;
    }
    var text = histTextPreview(m);
    if (text) wrap.appendChild(ce('div', 'hist-text', text));
    return wrap;
  }

  function openChatHistory(focusSearch) {
    if (!S.activeId) { toast('先打开一个会话', true); return; }

    var convId = S.activeId;
    var state = { tab: 'all', q: '', before: 0, loading: false, done: false, timer: 0 };
    var body = ce('div', 'hist');
    var searchRow = ce('div', 'hist-search');
    searchRow.appendChild(icon('i-search'));
    var input = ce('input');
    input.placeholder = '搜索聊天记录';
    searchRow.appendChild(input);
    var reset = ce('button', 'hist-reset');
    reset.type = 'button';
    reset.title = '清空搜索';
    reset.appendChild(icon('i-close'));
    searchRow.appendChild(reset);
    body.appendChild(searchRow);

    var tabsRow = ce('div', 'hist-tabs');
    body.appendChild(tabsRow);

    var scroll = ce('div', 'hist-scroll');
    body.appendChild(scroll);

    var list = ce('div', 'hist-list');
    scroll.appendChild(list);

    var more = ce('button', 'btn btn-sm hist-more', '加载更多');
    more.hidden = true;
    body.appendChild(more);

    function setTab(id) {
      state.tab = id;
      $$('.hist-tab', tabsRow).forEach(function (n) {
        n.className = 'hist-tab' + (n.getAttribute('data-tab') === id ? ' is-on' : '');
      });
      load(true);
    }

    HIST_TABS.forEach(function (t) {
      var btn = ce('button', 'hist-tab' + (t.id === state.tab ? ' is-on' : ''), t.label);
      btn.type = 'button';
      btn.setAttribute('data-tab', t.id);
      btn.addEventListener('click', function () { setTab(t.id); });
      tabsRow.appendChild(btn);
    });

    function load(backToTop) {
      if (state.loading) return;
      state.loading = true;
      if (backToTop) {
        state.before = 0;
        state.done = false;
        clear(list);
        list.appendChild(ce('div', 'hist-hint', '加载中…'));
      }
      var url = '/api/conversations/' + convId + '/messages?type=' + encodeURIComponent(state.tab) + '&limit=30';
      if (state.q) url += '&q=' + encodeURIComponent(state.q);
      if (state.before) url += '&before=' + state.before;
      api(url).then(function (d) {
        state.loading = false;
        // 接口按时间正序返回，面板里最新的放最前面
        var items = (d.messages || []).slice().reverse();
        if (backToTop) clear(list);
        else {
          var hint = $('.hist-hint', list);
          if (hint) list.removeChild(hint);
        }
        if (!items.length && !list.children.length) {
          list.appendChild(ce('div', 'hist-hint', state.q ? '没有找到相关记录' : '这里还没有记录'));
        }
        var lastDay = '';
        if (!backToTop && list.lastChild && list.lastChild.getAttribute) {
          // 继续加载时沿用上一批的最后一天，避免重复日期头
          lastDay = list.getAttribute('data-last-day') || '';
        }
        items.forEach(function (m) {
          var day = fmtDay(m.createdAt);
          if (day !== lastDay) {
            list.appendChild(ce('div', 'hist-day', day));
            lastDay = day;
          }
          var row = ce('button', 'hist-item');
          row.type = 'button';
          row.appendChild(userAvatar(m.sender || {}, 34));
          var main = ce('div', 'hist-main');
          var head = ce('div', 'hist-head');
          head.appendChild(ce('span', 'hist-name', (m.sender && m.sender.displayName) || ''));
          head.appendChild(ce('span', 'hist-time', fmtClock(m.createdAt)));
          main.appendChild(head);
          main.appendChild(histBody(m));
          row.appendChild(main);
          row.addEventListener('click', function () {
            closeModal();
            jumpToMessage(m.seq);
          });
          list.appendChild(row);
        });
        list.setAttribute('data-last-day', lastDay);
        // 下次「加载更多」从这批里最旧的一条继续往前翻，否则会重复拿到同一页
        state.before = items.length ? (items[items.length - 1].seq || 0) : state.before;
        state.done = !d.hasMore || !items.length;
        more.hidden = state.done;
        scroll.scrollTop = backToTop ? 0 : scroll.scrollTop;
      }).catch(function (e) {
        state.loading = false;
        if (backToTop) clear(list);
        list.appendChild(ce('div', 'hist-hint', e.message));
      });
    }

    input.addEventListener('input', function () {
      clearTimeout(state.timer);
      state.timer = setTimeout(function () {
        state.q = input.value.trim();
        load(true);
      }, 300);
    });
    reset.addEventListener('click', function () {
      input.value = '';
      state.q = '';
      load(true);
    });
    more.addEventListener('click', function () { load(false); });
    searchRow.addEventListener('click', function () { input.focus(); });

    var modal = openModal({
      title: (S.conv && (S.conv.title || S.conv.name)) || '聊天记录',
      body: body
    });
    modal.className = 'modal hist-modal';
    load(true);
    if (focusSearch) {
      try { input.focus(); } catch (e) { /* 忽略 */ }
    }
  }

  // 会话头部的搜索按钮也用这个面板
  function openSearchMessages() {
    openChatHistory(true);
  }

  function flashMessage(seq) {
    var i;
    for (i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].seq === seq) break;
    }
    if (i >= S.msgs.length) return;
    var node = document.querySelector('.msg[data-id="' + S.msgs[i].id + '"]');
    if (!node) return;
    node.scrollIntoView({ block: 'center' });
    node.style.transition = 'background 0.2s';
    node.style.background = 'var(--brand-soft)';
    setTimeout(function () { node.style.background = ''; }, 1400);
  }

  function jumpToMessage(seq) {
    if (!S.activeId || !seq) return;
    var convId = S.activeId;
    var inWindow = false;
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].seq === seq) { inWindow = true; break; }
    }

    // 目标之后的消息总是补拉一次：以前跳转只取 before，窗口会被截到目标为止，
    // 之后再点同一条引用就只剩「之前的消息」。
    var afterPromise = api('/api/conversations/' + convId + '/messages?after=' + seq + '&limit=60');
    var beforePromise = inWindow ? Promise.resolve(null)
      : api('/api/conversations/' + convId + '/messages?before=' + (seq + 1) + '&limit=60');

    Promise.all([afterPromise, beforePromise]).then(function (res) {
      if (S.activeId !== convId) return;
      var older = res[1] ? (res[1].messages || []).slice().reverse() : []; // 接口倒序 → 正序
      var newer = res[0].messages || [];                                  // after 本来就是正序

      var map = {};
      function add(m) {
        if (!m || S.hidden[m.id] || map[m.id]) return;
        map[m.id] = m;
      }
      older.forEach(add);
      S.msgs.forEach(add);
      newer.forEach(add);

      S.msgs = Object.keys(map).map(function (id) { return map[id]; })
        .sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
      S.msgIds = {};
      S.msgs.forEach(function (m) { S.msgIds[m.id] = true; });
      if (res[1]) S.hasMore = !!res[1].hasMore;
      S.firstSeq = S.msgs.length ? (S.msgs[0].seq || 0) : 0;
      S.lastSeq = S.msgs.length ? S.msgs[S.msgs.length - 1].seq : 0;
      $('#loadMoreBtn').hidden = !S.hasMore;
      renderMessages();
      flashMessage(seq);
      saveActiveCache();
    }).catch(function (e) { toast(e.message, true); });
  }
