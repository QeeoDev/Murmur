  /* ---------------------- 富文本输入框：文字 + 行内图片 ---------------------- */
  // 输入框是 contenteditable：粘贴/选择图片后缩略图直接停在光标处，
  // 文字可以在图片前后继续输入（对齐 QQ）。这里把「DOM ↔ 纯文本」与光标操作集中起来，
  // 其它分片只调用 composerText / setComposerText / insertTextAtCaret 等函数。

  var ZWSP = '\u200b';

  function composerEl() {
    return $('#input');
  }

  function isComposerChip(node) {
    if (!node || node.nodeType !== 1) return false;
    return String(node.className || '').indexOf('composer-media') >= 0;
  }

  function stripZwsp(text) {
    return String(text || '').replace(/\u200b/g, '');
  }

  // 逐字符遍历输入框：文本节点按字吐字符，<br> 与块级边界吐换行。
  // composerText 与 composerPointAt 共用这份规则，偏移量才不会对不上。
  function composerWalk(root, handlers) {
    var last = '';
    function pushChar(ch, node, index) {
      handlers.char(ch, node, index);
      last = ch;
    }
    function pushBreak(node, index) {
      handlers.brk(node, index);
      last = '\n';
    }
    function onlyBreak(node) {
      return node.childNodes.length === 1 && node.firstChild &&
        node.firstChild.nodeType === 1 && node.firstChild.tagName === 'BR';
    }
    function walk(node) {
      for (var i = 0; i < node.childNodes.length; i++) {
        var child = node.childNodes[i];
        if (child.nodeType === 3) {
          var raw = child.nodeValue || '';
          for (var c = 0; c < raw.length; c++) {
            var ch = raw.charAt(c);
            if (ch === ZWSP) continue;
            pushChar(ch, child, c);
          }
          continue;
        }
        if (child.nodeType !== 1) continue;
        if (isComposerChip(child)) continue;
        var tag = child.tagName;
        if (tag === 'BR') { pushBreak(node, i); continue; }
        if (tag === 'DIV' || tag === 'P') {
          if (last && last !== '\n') pushBreak(node, i);
          // <div><br></div> 是浏览器表示的空行，块级换行已经算过一次
          if (onlyBreak(child)) continue;
        }
        walk(child);
      }
    }
    walk(root);
  }

  // 输入框内容 → 纯文本（行内附件缩略图不占文字）
  function composerText(root) {
    var el = root || composerEl();
    if (!el) return '';
    var out = '';
    composerWalk(el, {
      char: function (ch) { out += ch; },
      brk: function () { out += '\n'; }
    });
    return out;
  }

  // 纯文本 → 输入框内容（草稿恢复、发送后清空）
  function setComposerText(text, root) {
    var el = root || composerEl();
    if (!el) return;
    clear(el);
    var value = String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n');
    if (!value) return;
    var lines = value.split('\n');
    for (var i = 0; i < lines.length; i++) {
      if (i) el.appendChild(document.createElement('br'));
      if (lines[i]) el.appendChild(document.createTextNode(lines[i]));
    }
  }

  function composerHasText() {
    return composerText().replace(/\s+$/, '').replace(/^\s+/, '') !== '';
  }

  // 光标在纯文本中的偏移（换行算 1 个字符，缩略图不算）
  function composerCaretOffset(root) {
    var el = root || composerEl();
    if (!el) return 0;
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel || !sel.rangeCount) return composerText(el).length;
    var range = sel.getRangeAt(0);
    if (!el.contains(range.startContainer)) return composerText(el).length;
    var pre = document.createRange();
    pre.selectNodeContents(el);
    try {
      pre.setEnd(range.startContainer, range.startOffset);
    } catch (e) {
      return composerText(el).length;
    }
    var holder = document.createElement('div');
    holder.appendChild(pre.cloneContents());
    return composerText(holder).length;
  }

  // 纯文本偏移 → DOM 位置（替换 @ 提及用）
  function composerPointAt(root, offset) {
    var found = null;
    var acc = 0;
    composerWalk(root, {
      char: function (ch, node, index) {
        if (found) return;
        if (acc === offset) found = { node: node, offset: index };
        acc++;
      },
      brk: function (node, index) {
        if (found) return;
        if (acc === offset) found = { node: node, offset: index };
        acc++;
      }
    });
    return found || { node: root, offset: root.childNodes.length };
  }

  function focusComposerEnd() {
    var el = composerEl();
    if (!el) return;
    try { el.focus(); } catch (e) { /* 忽略 */ }
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel) return;
    var range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // 光标处插入纯文本（表情、@、粘贴）
  function insertTextAtCaret(text) {
    var el = composerEl();
    if (!el || text === null || text === undefined) return;
    var value = String(text);
    try { el.focus(); } catch (e) { /* 忽略 */ }
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) focusComposerEnd();
    var ok = false;
    try { ok = document.execCommand('insertText', false, value); } catch (e) { ok = false; }
    if (!ok) {
      el.appendChild(document.createTextNode(value));
      focusComposerEnd();
    }
  }

  // 光标处插入行内附件缩略图，并把光标移到缩略图之后
  function insertNodeAtCaret(node) {
    var el = composerEl();
    if (!el) return;
    try { el.focus(); } catch (e) { /* 忽略 */ }
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) {
      el.appendChild(node);
      el.appendChild(document.createTextNode(ZWSP));
      focusComposerEnd();
      return;
    }
    var range = sel.getRangeAt(0);
    range.deleteContents();
    range.insertNode(node);
    var tail = document.createTextNode(ZWSP);
    if (node.parentNode) node.parentNode.insertBefore(tail, node.nextSibling);
    var after = document.createRange();
    after.setStart(tail, 1);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
  }

  function removeAttachChip() {
    var el = composerEl();
    if (!el) return;
    var chips = el.querySelectorAll('.composer-media');
    for (var i = 0; i < chips.length; i++) {
      if (chips[i].parentNode) chips[i].parentNode.removeChild(chips[i]);
    }
  }

  // Shift + Enter 换行
  function insertComposerBreak() {
    var el = composerEl();
    var sel = window.getSelection ? window.getSelection() : null;
    if (!el || !sel) return;
    try { el.focus(); } catch (e) { /* 忽略 */ }
    if (!sel.rangeCount || !el.contains(sel.anchorNode)) focusComposerEnd();
    var ok = false;
    try { ok = document.execCommand('insertLineBreak'); } catch (e) { ok = false; }
    if (!ok && sel.rangeCount) {
      var range = sel.getRangeAt(0);
      range.deleteContents();
      var br = document.createElement('br');
      range.insertNode(br);
      var tail = document.createTextNode(ZWSP);
      if (br.parentNode) br.parentNode.insertBefore(tail, br.nextSibling);
      var after = document.createRange();
      after.setStart(tail, 1);
      after.collapse(true);
      sel.removeAllRanges();
      sel.addRange(after);
    }
    composerChanged();
  }

  // 用 text 替换 [start, end) 这段纯文本（@ 提及补全）
  function replaceComposerRange(start, end, text) {
    var el = composerEl();
    if (!el || end < start) return;
    var p1 = composerPointAt(el, start);
    var p2 = composerPointAt(el, end);
    try { el.focus(); } catch (e) { /* 忽略 */ }
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel) return;
    var range = document.createRange();
    try {
      range.setStart(p1.node, p1.offset);
      range.setEnd(p2.node, p2.offset);
    } catch (e) {
      focusComposerEnd();
      insertTextAtCaret(text);
      composerChanged();
      return;
    }
    sel.removeAllRanges();
    sel.addRange(range);
    insertTextAtCaret(text);
    composerChanged();
  }

  // 按顺序把输入框拆成文字块与图片块（混合消息用）
  function composerBlocks() {
    var el = composerEl();
    if (!el) return [];
    var out = [];
    var buf = '';
    function flushText() {
      if (!buf) return;
      out.push({ t: 'text', v: buf });
      buf = '';
    }
    function walk(node) {
      for (var i = 0; i < node.childNodes.length; i++) {
        var child = node.childNodes[i];
        if (child.nodeType === 3) {
          buf += stripZwsp(child.nodeValue);
          continue;
        }
        if (child.nodeType !== 1) continue;
        if (isComposerChip(child)) {
          flushText();
          // 待发的表情和文字一起发成一条消息，顺序按光标位置保留
          var stickerId = child.getAttribute('data-sticker');
          if (stickerId) { out.push({ t: 'sticker', id: stickerId }); continue; }
          var stickerEmoji = child.getAttribute('data-sticker-emoji');
          if (stickerEmoji) { out.push({ t: 'sticker', v: stickerEmoji }); continue; }
          out.push({ t: 'img', id: child.getAttribute('data-attach') || '' });
          continue;
        }
        var tag = child.tagName;
        if (tag === 'BR') { buf += '\n'; continue; }
        if (tag === 'DIV' || tag === 'P') {
          if (buf && buf.charAt(buf.length - 1) !== '\n') buf += '\n';
          if (child.childNodes.length === 1 && child.firstChild &&
            child.firstChild.nodeType === 1 && child.firstChild.tagName === 'BR') continue;
        }
        walk(child);
      }
    }
    walk(el);
    flushText();
    return out;
  }

  // 输入框内容变化后的统一收尾：草稿、高度、发送按钮
  function composerChanged() {
    if (S.activeId) S.drafts[S.activeId] = composerText();
    resizeInput();
  }
