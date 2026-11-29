  /* ----------------------------- 页面容器（路由） ----------------------------- */

  // 页面模式：聊天列表 + 会话区隐藏，右侧换成整页内容
  function pageMode(on) {
    var app = $('#appView');
    if (app) app.classList.toggle('is-page', !!on);
    var host = $('#pageHost');
    if (host) host.hidden = !on;
    // 手机上聊天页会占满整屏（chat-open），切到记录/朋友圈等整页时要把导轨放回来
    if (on) document.body.classList.remove('chat-open');
  }

  function closePanel(silent) {
    var prev = S.panel;
    var host = $('#pageHost');
    if (host) clear(host);
    S.panel = null;
    closePop();
    if (!silent && prev && prev.onClose) prev.onClose();
  }

  /**
   * 整页界面（真实路由）：记录 / 朋友圈 / 邮箱 / 发表动态 / 写笔记
   * opts: title / subtitle / className / headRight(节点) / actions([{icon,title,onClick}]) / back(返回路径)
   */
  function openPanel(opts) {
    closePanel(true);
    pageMode(true);
    var host = $('#pageHost');
    var page = ce('section', 'page' + (opts.className ? ' ' + opts.className : ''));
    var head = ce('header', 'panel-head page-head');

    var backPath = opts.back || S.panelBack || '/';
    var back = ce('button', 'icon-btn panel-back');
    back.title = '返回';
    back.setAttribute('aria-label', '返回');
    back.appendChild(icon('i-back'));
    back.addEventListener('click', function () { go(backPath, true); });
    head.appendChild(back);

    var titleBox = ce('div', 'panel-titlebox');
    titleBox.appendChild(ce('h2', 'panel-title', opts.title || ''));
    if (opts.subtitle) titleBox.appendChild(ce('div', 'panel-sub', opts.subtitle));
    head.appendChild(titleBox);
    head.appendChild(ce('div', 'panel-grow'));
    (opts.actions || []).forEach(function (a) {
      var btn = ce('button', 'icon-btn panel-action');
      btn.title = a.title || '';
      btn.appendChild(icon(a.icon));
      btn.addEventListener('click', a.onClick);
      head.appendChild(btn);
    });
    if (opts.headRight) head.appendChild(opts.headRight);

    var body = ce('div', 'panel-body page-body');
    page.appendChild(head);
    page.appendChild(body);
    host.appendChild(page);
    S.panel = { el: page, head: head, body: body, back: backPath, onClose: opts.onClose };
    return body;
  }

  /* 锚定下拉菜单：贴着某个按钮弹出，点外面自动收起 */
  function closePop() {
    var root = $('#popRoot');
    if (root) clear(root);
    S.pop = null;
    S.popAnchor = null;
    S.popAt = 0;
  }

  function openPop(anchor, items, opts) {
    // 同一个按钮再点一次 = 收起
    if (anchor && S.pop && S.popAnchor === anchor) {
      closePop();
      return;
    }
    closePop();
    S.popAnchor = anchor || null;
    var o = opts || {};
    var root = $('#popRoot');
    if (!root) {
      root = ce('div');
      root.id = 'popRoot';
      document.body.appendChild(root);
    }
    var menu = ce('div', 'pop-menu' + (o.select ? ' is-select' : ''));
    (items || []).forEach(function (it) {
      if (it === '-') {
        menu.appendChild(ce('div', 'pop-sep'));
        return;
      }
      if (it.text) {
        menu.appendChild(ce('div', 'pop-text', it.text));
        return;
      }
      if (it.headerNode) {
        menu.appendChild(it.headerNode);
        return;
      }
      if (it.header) {
        var h = ce('div', 'pop-header');
        if (it.avatar) h.appendChild(it.avatar);
        var ht = ce('div', 'pop-header-text');
        ht.appendChild(ce('b', '', it.header));
        if (it.sub) ht.appendChild(ce('span', '', it.sub));
        h.appendChild(ht);
        menu.appendChild(h);
        return;
      }
      var btn = ce('button', 'pop-item' + (it.danger ? ' is-danger' : '') +
        (it.checked ? ' is-checked' : ''));
      if (it.icon) btn.appendChild(icon(it.icon));
      var label = ce('span', '', it.label);
      btn.appendChild(label);
      if (it.checked) btn.appendChild(icon('i-check'));
      // 按下就收起，手感更直接；点击再执行动作
      btn.addEventListener('mousedown', function (e) { e.stopPropagation(); });
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        closePop();
        if (it.onClick) it.onClick();
      });
      menu.appendChild(btn);
    });
    root.appendChild(menu);

    var r = anchor.getBoundingClientRect();
    // 选择器样式：宽度跟随锚点（整行），看起来像 QQ 的下拉
    if (o.width === 'anchor') {
      menu.style.width = Math.max(140, Math.round(r.width)) + 'px';
      menu.style.minWidth = '0';
    }
    var mw = menu.offsetWidth;
    var mh = menu.offsetHeight;
    var left = o.align === 'right' ? r.right - mw : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
    var top = o.above ? (r.top - mh - 8) : (r.bottom + 6);
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 8);
    if (top < 8) top = 8;
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    S.pop = menu;
    S.popAt = Date.now();
  }

  /* --------------------------------- 记录 ---------------------------------- */

  var ARC_TABS = [
    { id: 'all', name: '全部', icon: 'i-grid' },
    { id: 'chat', name: '聊天记录', icon: 'i-chat' },
    { id: 'media', name: '图片与视频', icon: 'i-image' },
    { id: 'file', name: '文件', icon: 'i-file' },
    { id: 'link', name: '链接', icon: 'i-link' },
    { id: 'note', name: '笔记', icon: 'i-note' },
    { id: 'fav', name: '收藏', icon: 'i-star' },
    { id: 'other', name: '其他', icon: 'i-more' }
  ];

  function panelTimeText(ts) {
    if (!ts) return '';
    var d = new Date(ts * 1000);
    var n = new Date();
    if (sameDay(d, n)) return fmtClock(ts);
    var y = new Date(n.getTime() - 86400000);
    if (sameDay(d, y)) return '昨天';
    if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '-' + pad2(d.getDate());
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  /** 跳到某条消息：打开会话后等它渲染出来再滚动高亮 */
  function gotoMessage(convId, seq) {
    if (!convId) return;
    // 记录是独立页面：用 pushState 进聊天，浏览器返回可以直接回记录；
    // 同时记住来源，聊天页头部的返回键也回记录而不是会话列表。
    var from = currentPath();
    S.jumpBack = from !== '/' ? from : '';
    if (from !== '/') go('/');
    closePanel(true);
    if (S.activeId !== convId) openConv(convId);
    var tries = 0;
    function seek() {
      tries++;
      var node = seq ? document.querySelector('.msg[data-seq="' + seq + '"]') : null;
      if (node) {
        node.scrollIntoView({ block: 'center' });
        node.classList.add('msg-flash');
        setTimeout(function () { node.classList.remove('msg-flash'); }, 1600);
        return;
      }
      if (tries < 30) setTimeout(seek, 200);
      else toast('这条消息在更早的记录里，先点「加载更早的消息」');
    }
    setTimeout(seek, 300);
  }

  function arcTitle(item) {
    if (item.type === 'note') return item.title || '新笔记';
    if (item.kind === 'image') return item.body || '[图片]';
    if (item.kind === 'video') return item.body || '[视频]';
    if (item.kind === 'file') return (item.mediaName || '[文件]') + (item.body ? ' ' + item.body : '');
    if (item.kind === 'voice') return '[语音]' + (item.body ? ' ' + item.body : '');
    if (item.kind === 'sticker') return item.body || '[贴纸]';
    if (item.kind === 'contact') return '[个人名片]';
    if (item.kind === 'mix') {
      var parts = [];
      try {
        var blocks = JSON.parse(item.body || '[]');
        if (Array.isArray(blocks)) {
          blocks.forEach(function (b) {
            if (b && b.t === 'text' && b.v) parts.push(String(b.v).replace(/\s+/g, ' ').trim());
          });
        }
      } catch (e) { /* 忽略 */ }
      return '[图文] ' + (parts.join(' ').trim() || '图片');
    }
    return item.body || '（无内容）';
  }

  function arcSub(item) {
    if (item.type === 'note') {
      if (item.summary) return item.summary;
      return item.updatedAt ? '笔记 · 已编辑' : '笔记';
    }
    var mine = item.senderId && S.me && item.senderId === S.me.id;
    return (item.convTitle || '会话') + (mine ? '' : ' · ' + (item.senderName || ''));
  }

  function openArchive() {
    var body = openPanel({ title: '记录', subtitle: '聊天内容与笔记都在这里', back: '/' });
    var wrap = ce('div', 'arc');
    var nav = ce('aside', 'arc-nav');
    var main = ce('div', 'arc-main');
    var list = ce('div', 'arc-list');
    wrap.appendChild(nav);
    wrap.appendChild(main);
    body.appendChild(wrap);

    var state = { q: '', before: 0, done: false, loading: false };
    var type = S.arcType || 'all';

    function renderNav() {
      clear(nav);
      ARC_TABS.forEach(function (tab) {
        var btn = ce('button', 'arc-tab' + (type === tab.id ? ' is-on' : ''));
        btn.appendChild(icon(tab.icon));
        btn.appendChild(ce('span', '', tab.name));
        btn.addEventListener('click', function () {
          if (type === tab.id) return;
          type = tab.id;
          S.arcType = tab.id;
          renderNav();
          reset();
        });
        nav.appendChild(btn);
      });
      var foot = ce('div', 'arc-nav-foot');
      var noteBtn = ce('button', 'arc-newnote');
      noteBtn.appendChild(icon('i-note'));
      noteBtn.appendChild(ce('span', '', '创建笔记'));
      noteBtn.addEventListener('click', function () { go('/archive/note'); });
      foot.appendChild(noteBtn);
      nav.appendChild(foot);
    }

    function thumbNode(item) {
      var box = ce('div', 'arc-thumb');
      var iconId = item.type === 'note' ? 'i-note'
        : (item.kind === 'file' ? 'i-file'
          : (item.kind === 'voice' ? 'i-mic'
            : (item.kind === 'video' ? 'i-image' : (item.kind === 'contact' ? 'i-users' : 'i-chat'))));
      if (item.type === 'note' && item.images && item.images.length) {
        var noteImg = ce('img');
        noteImg.src = '/api/media/' + item.images[0];
        noteImg.alt = '';
        noteImg.loading = 'lazy';
        box.appendChild(noteImg);
      } else if (item.mediaId && item.kind === 'video') {
        // 视频没有封面图，用 <img> 去加载视频只会显示裂图，这里直接放播放图标
        box.classList.add('is-video');
        box.appendChild(icon('i-play'));
      } else if (item.mediaId && (item.kind === 'image' || item.kind === 'mix')) {
        var img = ce('img');
        img.src = '/api/media/' + item.mediaId;
        img.alt = '';
        img.loading = 'lazy';
        box.appendChild(img);
      } else {
        box.appendChild(icon(iconId));
      }
      return box;
    }

    function itemNode(item) {
      var node = ce('div', 'arc-item');
      var thumb = thumbNode(item);
      if (item.type === 'message' && item.kind !== 'file') {
        var isVideo = item.kind === 'video';
        thumb.style.cursor = 'pointer';
        thumb.title = isVideo ? '查看视频所在消息' : '查看图片';
        thumb.addEventListener('click', function (e) {
          e.stopPropagation();
          if (isVideo) gotoMessage(item.conversationId, item.seq);
          else if (item.mediaId) openConversationViewer(item.mediaId);
        });
      }
      node.appendChild(thumb);
      var text = ce('div', 'arc-maintext');
      text.appendChild(ce('div', 'arc-title', arcTitle(item)));
      text.appendChild(ce('div', 'arc-sub', arcSub(item)));
      node.appendChild(text);
      node.appendChild(ce('div', 'arc-time', panelTimeText(item.createdAt)));

      if (item.type === 'note') {
        var ops = ce('div', 'arc-ops');
        var edit = ce('button', 'arc-op', '编辑');
        edit.addEventListener('click', function (e) {
          e.stopPropagation();
          go('/archive/note/' + item.id);
        });
        var del = ce('button', 'arc-op is-danger', '删除');
        del.addEventListener('click', function (e) {
          e.stopPropagation();
          uiConfirm({ message: '删除这条笔记？', okText: '删除' }).then(function (ok) {
            if (!ok) return;
            api('/api/notes/' + item.id, { method: 'DELETE' }).then(function () {
              toast('已删除');
              reset();
            }).catch(function (err) { toast(err.message, true); });
          });
        });
        ops.appendChild(edit);
        ops.appendChild(del);
        node.appendChild(ops);
        node.addEventListener('click', function () { go('/archive/note/' + item.id); });
      } else {
        if (item.fav) {
          var favOps = ce('div', 'arc-ops');
          var unmark = ce('button', 'arc-op', '取消收藏');
          unmark.addEventListener('click', function (e) {
            e.stopPropagation();
            api('/api/messages/' + item.id + '/mark', { method: 'POST', body: { kind: 'fav' } })
              .then(function () {
                toast('已取消收藏');
                reset();
              }).catch(function (err) { toast(err.message, true); });
          });
          favOps.appendChild(unmark);
          node.appendChild(favOps);
        }
        node.setAttribute('tabindex', '0');
        node.setAttribute('role', 'button');
        function jump() { gotoMessage(item.conversationId, item.seq); }
        node.addEventListener('click', jump);
        node.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); jump(); }
        });
      }
      return node;
    }

    function emptyHint(text) {
      var box = ce('div', 'arc-empty');
      box.appendChild(icon(state.q ? 'i-search' : 'i-archive'));
      box.appendChild(ce('div', '', text));
      list.appendChild(box);
    }

    function reset() {
      state.before = 0;
      state.done = false;
      clear(list);
      load(true);
    }

    function load(isReset) {
      if (state.loading || (state.done && !isReset)) return;
      state.loading = true;
      var url = '/api/archive?type=' + encodeURIComponent(type) + '&limit=30';
      if (state.q) url += '&q=' + encodeURIComponent(state.q);
      if (state.before && !isReset && type !== 'note' && type !== 'fav') url += '&before=' + state.before;
      api(url).then(function (d) {
        var items = d.items || [];
        if (isReset) clear(list);
        if (!items.length && isReset) {
          emptyHint(state.q ? '没有找到「' + state.q + '」相关的内容' : '这里还什么都没有');
        } else {
          items.forEach(function (item) { list.appendChild(itemNode(item)); });
          var last = items[items.length - 1];
          if (last && last.seq) state.before = last.seq;
        }
        if (!d.hasMore) state.done = true;
        state.loading = false;
      }).catch(function (e) {
        state.loading = false;
        toast(e.message, true);
      });
    }

    // 顶部工具条：搜索
    var tools = ce('div', 'arc-tools');
    var search = ce('label', 'arc-search');
    search.appendChild(icon('i-search'));
    var input = ce('input');
    input.type = 'search';
    input.placeholder = '搜索聊天内容、笔记';
    search.appendChild(input);
    tools.appendChild(search);
    main.appendChild(tools);
    main.appendChild(list);

    list.addEventListener('scroll', function () {
      if (list.scrollTop + list.clientHeight > list.scrollHeight - 140) load(false);
    }, { passive: true });

    var timer = 0;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        state.q = input.value.trim();
        reset();
      }, 260);
    });

    renderNav();
    load(true);
  }

  /* -------------------------------- 笔记 ---------------------------------- */
  // 正文是 contenteditable：粘贴/选图会直接插进正文，保存时图片存成 ![](mm:媒体ID)
  // 标记，标题默认「新笔记」，摘要留空时由正文自动截取。

  var NOTE_IMG_RE = /!\[\]\(mm:([A-Za-z0-9_-]{1,40})\)/g;

  function notePlainText(text) {
    return String(text || '').replace(NOTE_IMG_RE, ' ').replace(/\s+/g, ' ').trim();
  }

  function noteImageChip(id) {
    var chip = ce('span', 'note-img');
    chip.setAttribute('contenteditable', 'false');
    var img = ce('img');
    img.src = '/api/media/' + id;
    img.alt = '图片';
    img.setAttribute('data-media-id', id);
    chip.appendChild(img);
    var del = ce('button', 'note-img-x', '×');
    del.type = 'button';
    del.title = '移除这张图片';
    del.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (chip.parentNode) chip.parentNode.removeChild(chip);
      var area = chip.closest ? chip.closest('.notepage-text') : null;
      if (area && area.dispatchEvent) area.dispatchEvent(new Event('input'));
    });
    chip.appendChild(del);
    return chip;
  }

  function fillNoteBody(el, text) {
    clear(el);
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    lines.forEach(function (line, i) {
      if (i) el.appendChild(document.createElement('br'));
      var hit = /^!\[\]\(mm:([A-Za-z0-9_-]{1,40})\)$/.exec(line.trim());
      if (hit) {
        el.appendChild(noteImageChip(hit[1]));
        return;
      }
      if (line) el.appendChild(document.createTextNode(line));
    });
  }

  function noteBodyText(el) {
    var out = '';
    function walk(node) {
      for (var i = 0; i < node.childNodes.length; i++) {
        var child = node.childNodes[i];
        if (child.nodeType === 3) {
          out += String(child.nodeValue || '').replace(/\u200b/g, '');
          continue;
        }
        if (child.nodeType !== 1) continue;
        if (child.tagName === 'IMG') {
          out += '\n![](mm:' + (child.getAttribute('data-media-id') || '') + ')\n';
          continue;
        }
        if (child.tagName === 'BUTTON') continue;
        if (child.tagName === 'BR') { out += '\n'; continue; }
        if (child.tagName === 'DIV' || child.tagName === 'P') {
          if (out && out.charAt(out.length - 1) !== '\n') out += '\n';
          if (child.childNodes.length === 1 && child.firstChild.nodeType === 1 &&
            child.firstChild.tagName === 'BR') continue;
        }
        walk(child);
      }
    }
    walk(el);
    return out.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+$/gm, '').replace(/\s+$/, '');
  }

  function noteInsertNode(el, node) {
    el.focus();
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) {
      el.appendChild(document.createElement('br'));
      el.appendChild(node);
      el.appendChild(document.createElement('br'));
      return;
    }
    var range = sel.getRangeAt(0);
    range.deleteContents();
    range.insertNode(node);
    var after = document.createRange();
    after.setStartAfter(node);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
  }

  function noteInsertText(el, text) {
    el.focus();
    var ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
    if (!ok) el.appendChild(document.createTextNode(text));
  }

  function noteUploadImage(el, file) {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { toast('图片太大了（上限 8MB）', true); return; }
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload?scope=note');
    xhr.withCredentials = true;
    xhr.setRequestHeader('x-mm-csrf', '1');
    xhr.onload = function () {
      var d = {};
      try { d = JSON.parse(xhr.responseText || '{}'); } catch (e) { d = {}; }
      if (xhr.status >= 200 && xhr.status < 300 && d.ok && d.media) {
        noteInsertNode(el, noteImageChip(d.media.id));
        if (el.dispatchEvent) el.dispatchEvent(new Event('input'));
      } else {
        toast(d.error || '图片上传失败', true);
      }
    };
    xhr.onerror = function () { toast('网络异常，图片上传失败', true); };
    var fd = new FormData();
    fd.append('file', file, file.name || ('note-' + Date.now() + '.png'));
    fd.append('width', '0');
    fd.append('height', '0');
    xhr.send(fd);
  }

  function openNoteEditor(note) {
    var saveBtn = ce('button', 'btn btn-sm btn-primary', '保存');
    var imgBtn = ce('button', 'icon-btn', '');
    imgBtn.type = 'button';
    imgBtn.title = '插入图片';
    imgBtn.setAttribute('aria-label', '插入图片');
    imgBtn.appendChild(icon('i-image'));
    var headRight = ce('div', 'notepage-head');
    headRight.appendChild(imgBtn);
    headRight.appendChild(saveBtn);

    var body = openPanel({
      title: note ? '编辑笔记' : '创建笔记',
      headRight: headRight,
      back: '/archive'
    });

    var wrap = ce('div', 'notepage');

    var titleInput = ce('input', 'notepage-title');
    titleInput.type = 'text';
    titleInput.maxLength = 60;
    titleInput.placeholder = '新笔记';
    titleInput.value = (note && note.title) || '';
    wrap.appendChild(titleInput);

    var summaryInput = ce('input', 'notepage-summary');
    summaryInput.type = 'text';
    summaryInput.maxLength = 120;
    summaryInput.placeholder = '摘要（留空自动截取正文）';
    summaryInput.value = (note && !note.summaryAuto) ? (note.summary || '') : '';
    wrap.appendChild(summaryInput);

    var hint = ce('div', 'field-hint notepage-hint');
    wrap.appendChild(hint);

    var area = ce('div', 'notepage-text');
    area.setAttribute('contenteditable', 'true');
    area.setAttribute('role', 'textbox');
    area.setAttribute('aria-multiline', 'true');
    area.setAttribute('data-placeholder', '随手记点什么…可以直接粘贴图片');
    fillNoteBody(area, (note && note.body) || '');
    wrap.appendChild(area);

    body.appendChild(wrap);

    function updateHint() {
      var raw = noteBodyText(area);
      area.className = 'notepage-text' + (raw ? '' : ' is-empty');
      var auto = notePlainText(raw).slice(0, 80);
      if (summaryInput.value.trim()) {
        hint.textContent = '摘要会显示在记录列表里';
        return;
      }
      hint.textContent = auto ? '摘要预览：' + auto : '摘要留空时自动截取正文';
    }

    var fileInput = ce('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/jpeg,image/png,image/gif,image/webp';
    fileInput.multiple = true;
    fileInput.hidden = true;
    fileInput.addEventListener('change', function () {
      var files = Array.prototype.slice.call(fileInput.files || []);
      fileInput.value = '';
      files.slice(0, 9).forEach(function (file) { noteUploadImage(area, file); });
    });
    wrap.appendChild(fileInput);
    imgBtn.addEventListener('click', function () { fileInput.click(); });

    area.addEventListener('input', updateHint);
    summaryInput.addEventListener('input', updateHint);
    // 图片直接粘进正文；外部富文本只取纯文字，避免带一堆样式
    area.addEventListener('paste', function (e) {
      var cd = e.clipboardData;
      if (!cd) return;
      e.preventDefault();
      var items = cd.items || [];
      var images = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var picked = items[i].getAsFile();
          if (picked) images.push(picked);
        }
      }
      var plain = cd.getData ? cd.getData('text/plain') : '';
      if (plain) noteInsertText(area, plain.replace(/\r\n?/g, '\n'));
      images.slice(0, 9).forEach(function (file) { noteUploadImage(area, file); });
      updateHint();
    });

    function save() {
      var text = noteBodyText(area);
      if (!text) { toast('写点内容再保存', true); area.focus(); return; }
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      var payload = {
        title: titleInput.value.trim() || '新笔记',
        summary: summaryInput.value.trim(),
        body: text
      };
      var req = note
        ? api('/api/notes/' + note.id, { method: 'PATCH', body: payload })
        : api('/api/notes', { method: 'POST', body: payload });
      req.then(function () {
        toast(note ? '笔记已更新' : '笔记已创建');
        go('/archive', true);
      }).catch(function (e) {
        saveBtn.disabled = false;
        saveBtn.textContent = '保存';
        toast(e.message, true);
      });
    }
    saveBtn.addEventListener('click', save);
    area.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); save(); }
    });
    updateHint();
    // 手机上不自动聚焦：页面切换和输入法同时弹出时容易把布局顶乱（表现为白屏），
    // 让用户点一下正文再弹键盘更稳。
    if (window.innerWidth > 760) setTimeout(function () { area.focus(); }, 80);
  }
