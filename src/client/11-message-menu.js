  /* ------------------------------- 消息菜单 -------------------------------- */

  function closeMenu() {
    var root = $('#menuRoot');
    clear(root);
    S.menu = null;
  }

  function openMenu(m, anchor, px, py) {
    closeMenu();
    var menu = ce('div', 'msg-menu');

    var reactionRow = ce('div', 'reaction-row');
    ['👍', '❤️', '😂', '😮', '😢', '🙏'].forEach(function (emoji) {
      var btn = ce('button', '', emoji);
      btn.addEventListener('click', function () {
        toggleReaction(m.id, emoji);
        closeMenu();
      });
      reactionRow.appendChild(btn);
    });
    var moreEmoji = ce('button', 'more-emoji', '＋');
    moreEmoji.title = '更多表情';
    moreEmoji.addEventListener('click', function () {
      closeMenu();
      openReactionPicker(m);
    });
    reactionRow.appendChild(moreEmoji);
    menu.appendChild(reactionRow);

    // 撤回放在最上面：手机上菜单可能很长，常用操作不该被挤到需要滚动才能点到
    if (canRevoke(m)) {
      menu.appendChild(menuButton('i-undo', '撤回消息', function () {
        closeMenu();
        uiConfirm({ message: '撤回后消息会从所有人的聊天里消失，确定吗？', okText: '撤回' })
          .then(function (ok) {
            if (ok) revokeMessage(m.id);
          });
      }));
      menu.appendChild(ce('div', 'menu-sep'));
    }

    // 文件和视频：菜单里也能直接打开预览
    if (!m.revokedAt && m.media && (m.kind === 'file' || m.kind === 'video')) {
      menu.appendChild(menuButton('i-file', m.kind === 'video' ? '播放视频' : '打开文件', function () {
        closeMenu();
        openFileViewer(m.media);
      }));
    }

    if (!m.revokedAt) {
      menu.appendChild(menuButton('i-copy', '复制', function () {
        closeMenu();
        copyMessage(m);
      }));
    }

    if (m.id && !m.revokedAt) {
      menu.appendChild(menuButton('i-forward', '转发', function () {
        closeMenu();
        openForwardPicker(m);
      }));
      menu.appendChild(menuButton('i-star', '收藏', function () {
        closeMenu();
        markMessage(m, 'fav');
      }));
    }

    if (m.id) {
      menu.appendChild(menuButton('i-check', '多选', function () {
        closeMenu();
        startMultiSelect(m);
      }));
    }

    menu.appendChild(menuButton('i-reply', '引用', function () {
      setReply(m);
      closeMenu();
    }));

    // 拍一拍：私聊拍对方；群聊拍这条消息的发送者（自己的消息不显示）
    if (!m.revokedAt && m.kind !== 'system') {
      var pokeTarget = null;
      if (S.conv && S.conv.kind === 'dm' && S.conv.peer) {
        pokeTarget = {
          id: S.conv.peer.id,
          name: S.conv.peer.displayName,
          label: '拍一拍 ' + (S.conv.peer.displayName || 'TA')
        };
      } else if (m.senderId && m.senderId !== S.me.id) {
        pokeTarget = {
          id: m.senderId,
          name: m.sender ? m.sender.displayName : '',
          label: '拍一拍 ' + ((m.sender && m.sender.displayName) || 'TA')
        };
      }
      if (pokeTarget) {
        menu.appendChild(menuButton('i-poke', pokeTarget.label, function () {
          closeMenu();
          pokeUser(pokeTarget.id, pokeTarget.name);
        }));
      }
    }

    // 只有图片消息才有「加为表情包」（表情本身就不用再加了）
    if (!m.revokedAt && m.id && m.kind !== 'sticker' && messageImageIds(m).length) {
      menu.appendChild(menuButton('i-emoji', '添加为表情包', function () {
        closeMenu();
        addStickerFromMessage(m);
      }));
    }

    // 精华是群聊功能：单聊里不出现
    if (!m.revokedAt && canEssence(m)) {
      menu.appendChild(menuButton('i-essence', m.essence ? '取消精华' : '设为精华', function () {
        closeMenu();
        markMessage(m, 'essence');
      }));
    }

    if (m.id) {
      menu.appendChild(ce('div', 'menu-sep'));
      menu.appendChild(menuButton('i-trash', '删除', function () {
        closeMenu();
        hideMessages([m.id]);
        toast('消息已成功删除');
      }));
    }

    var root = $('#menuRoot');
    root.appendChild(menu);
    S.menu = menu;

    var w = menu.offsetWidth || 160;
    var h = menu.offsetHeight || 180;
    var left;
    var top;
    if (typeof px === 'number' && typeof py === 'number') {
      // 长按弹出的位置稍微避开手指，避免松手时又被当成点到了菜单项
      left = px - 10;
      top = py + 14;
    } else {
      var rect = anchor.getBoundingClientRect();
      left = rect.left - w + 20;
      top = rect.bottom + 6;
      if (top + h > window.innerHeight - 8) top = rect.top - h - 6;
    }
    if (left < 8) left = 8;
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
    if (top < 8) top = 8;
    if (top + h > window.innerHeight - 8) top = window.innerHeight - h - 8;
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }

  function menuButton(iconId, label, onClick) {
    var btn = ce('button', '');
    btn.appendChild(icon(iconId));
    btn.appendChild(document.createTextNode(label));
    btn.addEventListener('click', onClick);
    return btn;
  }

  /* 收藏 / 精华 / 撤回 */
  // 精华是群聊功能：单聊没有这个概念；群聊里只有群主和管理员能改
  function canEssence(m) {
    if (!m.id || m.revokedAt || m.kind === 'system') return false;
    if (!S.conv || S.conv.kind !== 'group') return false;
    return S.conv.role === 'owner' || S.conv.role === 'admin';
  }

  // 撤回：自己的消息；群主/管理员还能撤别人的（不限时间）
  function canRevoke(m) {
    if (!m.id || m.revokedAt) return false;
    if (m.senderId === S.me.id) return true;
    if (!S.conv || S.conv.kind !== 'group') return false;
    return S.conv.role === 'owner' || S.conv.role === 'admin';
  }

  function localMessage(id) {
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].id === id) return S.msgs[i];
    }
    return null;
  }

  function markMessage(m, kind) {
    if (!m || !m.id) return;
    api('/api/messages/' + m.id + '/mark', { method: 'POST', body: { kind: kind } })
      .then(function (d) {
        if (kind === 'fav') {
          toast(d.on ? '已收藏，可在「记录 · 收藏」查看' : '已取消收藏');
          return;
        }
        var msg = localMessage(m.id);
        if (msg) {
          msg.essence = !!d.on;
          msg.essenceBy = d.on ? S.me.id : '';
          var node = document.querySelector('.msg[data-id="' + m.id + '"]');
          if (node && node.parentNode) node.parentNode.replaceChild(msgNode(msg), node);
          renderReadState();
        }
        toast(d.on ? '已设为精华' : '已取消精华');
      })
      .catch(function (e) { toast(e.message, true); });
  }

  function mediaAbsUrl(id) {
    return location.origin + '/api/media/' + id;
  }

  // 文字版内容：图片是地址、文件是下载链接，附带说明文字（剪贴板不支持图片时兜底）
  function copyPayload(m) {
    if (!m || m.revokedAt) return '';
    if (m.kind === 'mix') {
      var parts = [];
      mixBlocks(m).forEach(function (b) {
        if (!b) return;
        if (b.t === 'text' && b.v) parts.push(String(b.v));
        else if (b.t === 'img' && b.id) parts.push(mediaAbsUrl(b.id));
      });
      return parts.join('\n');
    }
    var caption = mediaCaption(m);
    if (m.kind === 'image' || m.kind === 'video' || m.kind === 'voice' || m.kind === 'file') {
      var ids = (m.mediaList && m.mediaList.length)
        ? m.mediaList.map(function (x) { return x.id; })
        : (m.media ? [m.media.id] : []);
      if (!ids.length) return caption;
      var urls = ids.map(mediaAbsUrl).join('\n');
      return caption ? caption + '\n' + urls : urls;
    }
    if (m.kind === 'contact') {
      try {
        var card = JSON.parse(m.body || '{}');
        var who = card.displayName || '';
        if (card.number) who += ' · ID ' + card.number;
        return who || m.body || '';
      } catch (e) {
        return m.body || '';
      }
    }
    return m.body || '';
  }

  // 把任意图片 blob 转成 PNG（系统剪贴板只稳定支持 PNG）
  function blobToPng(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || 1;
          canvas.height = img.naturalHeight || 1;
          canvas.getContext('2d').drawImage(img, 0, 0);
          canvas.toBlob(function (out) {
            URL.revokeObjectURL(url);
            if (out) resolve(out);
            else reject(new Error('转码失败'));
          }, 'image/png');
        } catch (e) {
          URL.revokeObjectURL(url);
          reject(e);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('图片解码失败'));
      };
      img.src = url;
    });
  }

  function loadImageEl(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('图片加载失败')); };
      img.src = url;
    });
  }

  function fetchPngBlob(mediaId) {
    return fetch('/api/media/' + mediaId, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('图片读取失败');
        return res.blob();
      })
      .then(function (blob) {
        if (!blob || !/^image\//.test(blob.type || '')) throw new Error('不是图片');
        return blob.type === 'image/png' ? blob : blobToPng(blob);
      });
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    var lines = [];
    String(text || '').split('\n').forEach(function (para) {
      if (!para) { lines.push(''); return; }
      var line = '';
      for (var i = 0; i < para.length; i++) {
        var next = line + para.charAt(i);
        if (ctx.measureText(next).width > maxWidth && line) {
          lines.push(line);
          line = para.charAt(i);
        } else {
          line = next;
        }
      }
      lines.push(line);
    });
    return lines;
  }

  // 一条消息（多图 / 图文混排）画成一张 PNG：文字和图片按发送顺序排好，
  // 这样复制出来的是完整内容，而不是只有第一张图。
  function composeMessageImage(m) {
    var WIDTH = 720;
    var PAD = 16;
    var GAP = 10;
    var LINE = 23;
    var FONT = '15px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    var contentW = WIDTH - PAD * 2;

    var blocks = [];
    if (m.kind === 'mix') {
      mixBlocks(m).forEach(function (b) {
        if (!b) return;
        if (b.t === 'text' && b.v) blocks.push({ t: 'text', v: String(b.v) });
        else if (b.t === 'img' && b.id) blocks.push({ t: 'img', id: b.id });
      });
    } else {
      messageImageIds(m).forEach(function (id) { blocks.push({ t: 'img', id: id }); });
      var caption = mediaCaption(m);
      if (caption) blocks.push({ t: 'text', v: caption });
    }
    if (!blocks.length) return Promise.reject(new Error('这条消息没有可复制的内容'));

    var loads = blocks.map(function (b) {
      if (b.t !== 'img') return Promise.resolve(null);
      return loadImageEl('/api/media/' + b.id).catch(function () { return null; });
    });

    return Promise.all(loads).then(function (imgs) {
      var canvas = document.createElement('canvas');
      var ctx = canvas.getContext('2d');
      ctx.font = FONT;
      var plan = [];
      var y = PAD;
      blocks.forEach(function (b, i) {
        if (b.t === 'img') {
          var img = imgs[i];
          if (!img || !img.naturalWidth) return;
          var scale = Math.min(1, contentW / img.naturalWidth);
          var w = Math.max(1, Math.round(img.naturalWidth * scale));
          var h = Math.max(1, Math.round(img.naturalHeight * scale));
          plan.push({ t: 'img', img: img, x: PAD + Math.round((contentW - w) / 2), y: y, w: w, h: h });
          y += h + GAP;
          return;
        }
        var lines = wrapCanvasText(ctx, b.v, contentW);
        plan.push({ t: 'text', lines: lines, x: PAD, y: y });
        y += lines.length * LINE + GAP;
      });
      var totalH = Math.max(1, y - GAP + PAD);
      canvas.width = WIDTH;
      canvas.height = totalH;
      var c = canvas.getContext('2d');
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, WIDTH, totalH);
      c.font = FONT;
      c.textBaseline = 'top';
      plan.forEach(function (p) {
        if (p.t === 'img') {
          c.drawImage(p.img, p.x, p.y, p.w, p.h);
          return;
        }
        c.fillStyle = '#16181b';
        p.lines.forEach(function (line, i) { c.fillText(line, p.x, p.y + i * LINE); });
      });
      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (blob) {
          if (blob) resolve(blob);
          else reject(new Error('生成图片失败'));
        }, 'image/png');
      });
    });
  }

  // 纯文字部分（不含图片地址），作为 text/plain 一起写进剪贴板
  function messageCopyText(m) {
    if (!m) return '';
    if (m.kind === 'mix') {
      var parts = [];
      mixBlocks(m).forEach(function (b) {
        if (b && b.t === 'text' && b.v) parts.push(String(b.v));
      });
      return parts.join('\n');
    }
    if (m.kind === 'sticker') return m.media ? '' : (m.body || '');
    if (m.kind === 'contact') {
      try {
        var card = JSON.parse(m.body || '{}');
        var who = card.displayName || '';
        if (card.number) who += ' · ID ' + card.number;
        return who || m.body || '';
      } catch (e) {
        return m.body || '';
      }
    }
    return mediaCaption(m) || (m.kind === 'text' ? String(m.body || '') : '');
  }

  function writeClipboard(pngPromise, text) {
    function write(data) {
      return navigator.clipboard.write([new window.ClipboardItem(data)]);
    }
    var withText = { 'image/png': pngPromise };
    if (text) withText['text/plain'] = new Blob([text], { type: 'text/plain' });
    // 有的浏览器不接受一个 item 里同时放图片和文字，退回只写图片
    return write(withText).catch(function () {
      return write({ 'image/png': pngPromise });
    });
  }

  // 复制：把整条消息复制成图片（多图/图文混排会合成一张），没有图片才复制文字
  function copyMessage(m) {
    if (!m || m.revokedAt) { toast('这条消息没有可复制的内容', true); return; }
    if (!navigator.clipboard || !window.ClipboardItem) {
      var plainOnly = copyPayload(m);
      if (!plainOnly) { toast('这个浏览器不支持复制图片', true); return; }
      copyText(plainOnly);
      toast('已复制');
      return;
    }

    var ids = messageImageIds(m);
    var text = messageCopyText(m);

    if (!ids.length) {
      var plain = copyPayload(m);
      if (!plain) { toast('这条消息没有可复制的内容', true); return; }
      copyText(plain);
      toast('已复制');
      return;
    }

    // 单图直接用原图（不重新编码），多图或图文混排合成一张
    var pngPromise = (ids.length > 1 || (m.kind === 'image' && text))
      ? composeMessageImage(m)
      : fetchPngBlob(ids[0]);

    writeClipboard(pngPromise, text).then(function () {
      if (ids.length > 1) toast('已复制 ' + ids.length + ' 张图片（合成一张）');
      else toast('已复制图片' + (text ? '和文字' : ''));
    }).catch(function (err) {
      var fallback = copyPayload(m);
      if (!fallback) { toast(err && err.message ? err.message : '复制失败', true); return; }
      copyText(fallback);
      toast('没能复制图片，已复制文字和图片地址', true);
    });
  }

  function openEditMessage(m) {
    var isMedia = m.kind === 'image' || m.kind === 'video' || m.kind === 'voice' || m.kind === 'file';
    var body = ce('div');
    var field = ce('label', 'field');
    field.appendChild(ce('span', '', isMedia ? '编辑说明文字' : '编辑消息'));
    var input = ce('textarea');
    input.value = m.body || '';
    input.maxLength = 4000;
    field.appendChild(input);
    body.appendChild(field);
    if (isMedia) {
      body.appendChild(ce('div', 'field-hint', '可以留空只保留附件；图片和文件本身不会被替换。'));
    }
    openModal({
      title: isMedia ? '编辑说明文字' : '编辑消息',
      body: body,
      actions: [{
        label: '保存',
        primary: true,
        onClick: function () {
          var text = input.value.trim();
          if (!text && !isMedia) { toast('消息不能为空', true); return; }
          api('/api/messages/' + m.id, { method: 'PATCH', body: { body: text } })
            .then(function (d) {
              closeModal();
              applyEditMessage({ id: m.id, body: text, editedAt: d.message ? d.message.editedAt : Math.floor(Date.now() / 1000) });
            }).catch(function (e) { toast(e.message, true); });
        }
      }]
    });
    input.focus();
  }

  function applyEditMessage(d) {
    var msg = null;
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].id === d.id) { msg = S.msgs[i]; break; }
    }
    if (!msg) return;
    msg.body = d.body;
    msg.editedAt = d.editedAt;
    var node = document.querySelector('.msg[data-id="' + d.id + '"]');
    if (node && node.parentNode) node.parentNode.replaceChild(msgNode(msg), node);
    renderReadState();
    var c = findConv(msg.conversationId);
    if (c && c.lastSeq === msg.seq) {
      // 媒体消息的摘要走 messagePreview，否则会显示成一段纯文字
      c.lastPreview = messagePreview(msg);
      renderConvs();
    }
  }

  function openForwardPicker(m) {
    var body = ce('div');
    var list = ce('div', 'result-list');
    var convs = S.convs.filter(function (c) { return c.id !== m.conversationId && !c.archived; });
    if (!convs.length) {
      body.appendChild(ce('div', 'field-hint', '还没有其他会话可以转发'));
    } else {
      convs.forEach(function (c) {
        var row = ce('button', 'result');
        row.appendChild(userAvatar(c.kind === 'group'
          ? { displayName: c.title, avatarHue: hueFor(c.id), avatar: '' }
          : (c.peer || { displayName: c.title, avatarHue: hueFor(c.id), avatar: '' }), 32));
        var main = ce('div', 'result-main');
        main.appendChild(ce('div', 'result-name', c.title || (c.peer ? c.peer.displayName : '会话')));
        main.appendChild(ce('div', 'result-sub', c.kind === 'group' ? '群聊' : '私聊'));
        row.appendChild(main);
        row.addEventListener('click', function () {
          api('/api/messages/' + m.id + '/forward', {
            method: 'POST',
            body: { conversationId: c.id }
          }).then(function () {
            closeModal();
            toast('已转发');
            refreshConversations();
          }).catch(function (e) { toast(e.message, true); });
        });
        list.appendChild(row);
      });
    }
    body.appendChild(list);
    openModal({ title: '转发到', body: body, wide: true });
  }

  function startMultiSelect(m) {
    S.selectMode = true;
    S.selected = {};
    if (m && m.id) S.selected[m.id] = m;
    document.body.classList.add('multi-select');
    renderMessages();
    renderMultiBar();
    scrollBottom(false);
  }

  function exitMultiSelect() {
    S.selectMode = false;
    S.selected = {};
    document.body.classList.remove('multi-select');
    $('#multiBar').hidden = true;
    renderMessages();
  }

  function toggleSelect(m) {
    if (!m || !m.id) return;
    if (S.selected[m.id]) delete S.selected[m.id];
    else S.selected[m.id] = m;
    renderMessages();
    renderMultiBar();
  }

  function renderMultiBar() {
    var bar = $('#multiBar');
    var count = Object.keys(S.selected).length;
    bar.hidden = !S.selectMode;
    $('#multiCount').textContent = '已选 ' + count + ' 条';
    $('#multiForward').disabled = count === 0;
    $('#multiDelete').disabled = count === 0;
    var revokable = Object.keys(S.selected).filter(function (id) {
      return S.selected[id].senderId === S.me.id && !S.selected[id].revokedAt;
    }).length;
    $('#multiRevoke').disabled = revokable === 0;
  }

  function openMultiForward() {
    var items = Object.keys(S.selected).map(function (id) { return S.selected[id]; });
    if (!items.length) return;
    var body = ce('div');
    var list = ce('div', 'result-list');
    S.convs.filter(function (c) { return c.id !== S.activeId && !c.archived; }).forEach(function (c) {
      var row = ce('button', 'result');
      row.appendChild(userAvatar(c.kind === 'group'
        ? { displayName: c.title, avatarHue: hueFor(c.id), avatar: '' }
        : (c.peer || { displayName: c.title, avatarHue: hueFor(c.id), avatar: '' }), 32));
      var main = ce('div', 'result-main');
      main.appendChild(ce('div', 'result-name', c.title || (c.peer ? c.peer.displayName : '会话')));
      main.appendChild(ce('div', 'result-sub', items.length + ' 条消息'));
      row.appendChild(main);
      row.addEventListener('click', function () {
        var tasks = items.map(function (m) {
          return api('/api/messages/' + m.id + '/forward', {
            method: 'POST',
            body: { conversationId: c.id }
          });
        });
        Promise.all(tasks).then(function () {
          closeModal();
          toast('已转发 ' + items.length + ' 条');
          exitMultiSelect();
          refreshConversations();
        }).catch(function (e) { toast(e.message, true); });
      });
      list.appendChild(row);
    });
    body.appendChild(list);
    openModal({ title: '批量转发', body: body, wide: true });
  }

  function multiDelete() {
    var ids = Object.keys(S.selected);
    if (!ids.length) return;
    var count = hideMessages(ids);
    exitMultiSelect();
    toast('已成功删除 ' + count + ' 条消息');
  }

  function multiRevoke() {
    var privileged = !!S.conv && S.conv.kind === 'group' &&
      (S.conv.role === 'owner' || S.conv.role === 'admin');
    var ids = Object.keys(S.selected).filter(function (id) {
      var m = S.selected[id];
      if (!m || m.revokedAt) return false;
      return m.senderId === S.me.id || privileged;
    });
    if (!ids.length) return;
    Promise.all(ids.map(function (id) {
      return api('/api/messages/' + id + '/revoke', { method: 'POST' }).catch(function () { return null; });
    })).then(function () {
      toast('已撤回 ' + ids.length + ' 条');
      exitMultiSelect();
      if (S.activeId) loadMessages(S.activeId);
    });
  }

  function openReactionPicker(m) {
    var body = ce('div', 'reaction-picker');
    EMOJI_LIST.forEach(function (emoji) {
      var btn = ce('button', '', emoji);
      btn.title = emoji;
      btn.addEventListener('click', function () {
        toggleReaction(m.id, emoji);
        closeModal();
      });
      body.appendChild(btn);
    });
    openModal({ title: '选择表情回应', body: body });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    var ta = ce('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* 忽略 */ }
    document.body.removeChild(ta);
  }

  function toggleReaction(id, emoji) {
    // 乐观更新：先在本地翻转，WS 回显到达时 applyReaction 是幂等的，不会重复。
    // 这样断线/高延迟时点表情也有即时反馈，失败再回滚。
    var msg = null;
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].id === id) { msg = S.msgs[i]; break; }
    }
    var had = false;
    if (msg) {
      var list = msg.reactions || [];
      for (var j = 0; j < list.length; j++) {
        if (list[j].emoji === emoji && list[j].userId === S.me.id) { had = true; break; }
      }
      applyReaction({ id: id, u: S.me.id, e: emoji, add: !had });
    }
    api('/api/messages/' + id + '/reactions', { method: 'POST', body: { emoji: emoji } })
      .catch(function (e) {
        if (msg) applyReaction({ id: id, u: S.me.id, e: emoji, add: had });
        toast(e.message, true);
      });
  }

  function revokeMessage(id) {
    api('/api/messages/' + id + '/revoke', { method: 'POST' })
      .then(function () {
        // 不依赖 WS 回显：断线 / 弱网时自己的界面也要立刻变成「已撤回」
        applyRevoke(id);
      })
      .catch(function (e) { toast(e.message, true); });
  }

  /* ------------------------------- 拍一拍 -------------------------------- */

  /**
   * 拍一拍：不依赖右键 / 长按菜单，头像双击、好友菜单、私聊资料卡都能直接触发。
   * convId 省略时拍当前打开的会话。
   */
  function pokeUser(userId, name, convId) {
    var target = convId || S.activeId;
    if (!target) return;
    var inPlace = S.activeId === target;
    api('/api/conversations/' + target + '/poke', {
      method: 'POST',
      body: { userId: userId || '' }
    }).then(function (d) {
      var msg = d.message;
      if (msg) {
        if (inPlace && !S.msgIds[msg.id]) receiveMessage(msg);
        updateConvFromMessage(msg);
      }
      toast('已拍了拍' + (name ? ' ' + name : ''));
    }).catch(function (e) { toast(e.message, true); });
  }

  /** 被拍时轻轻晃一下聊天区，给一个不打断输入的反馈 */
  function pokeShake() {
    var pane = $('#chatPane');
    if (!pane) return;
    pane.classList.remove('poke-shake');
    void pane.offsetWidth;
    pane.classList.add('poke-shake');
    setTimeout(function () { pane.classList.remove('poke-shake'); }, 720);
  }

  /** 这条系统消息是不是「拍我」：由服务端拼好的 A 拍了拍 B 文案判断 */
  function isPokeToMe(m) {
    if (!m || m.kind !== 'system' || !S.me) return false;
    if (m.senderId === S.me.id) return false;
    var name = String(S.me.displayName || '');
    if (!name) return false;
    // 服务端文案固定以目标昵称结尾；用结尾匹配避免 bob 误命中 bobby
    var tail = '拍了拍 ' + name;
    var body = String(m.body || '');
    return body.length >= tail.length && body.slice(body.length - tail.length) === tail;
  }

  /** 收到拍一拍：前台晃一下 + toast，后台用系统通知 */
  function handlePokeNotice(m) {
    if (!isPokeToMe(m)) return;
    var who = (m.sender && m.sender.displayName) || '有人';
    if (document.hidden) {
      if (notifyEnabled()) {
        showSystemNotification('拍一拍', {
          body: who + ' 拍了拍你',
          tag: 'mm-poke',
          data: { conv: m.conversationId, url: '/?conv=' + encodeURIComponent(m.conversationId) }
        });
      }
      return;
    }
    pokeShake();
    toast(who + ' 拍了拍你');
  }

