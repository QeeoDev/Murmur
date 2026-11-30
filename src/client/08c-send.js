  /* ------------------------------ 发送与重试 ------------------------------ */
  /* 从 08-messages.js 拆出来，只放「发消息」这条链路 */

  function sendCurrent() {
    if (!S.activeId || S.uploading) return;
    var text = composerText().replace(/\s+$/, '');
    var stickers = stickerPending().slice();
    if (!text && !S.attach.length && !stickers.length) return;

    var convId = S.activeId;
    var mode = S.imgMode || 'single';
    // 先在清空输入框之前取好文字 / 表情的先后顺序：两者要发成同一条消息
    var blocks = composerBlocks();

    function clearComposer() {
      setComposerText('');
      clearStickerPending();
      resizeInput();
      delete S.drafts[convId];
    }

    // 没有待上传的附件：文字 + 表情一条消息发完
    if (!S.attach.length) {
      if (!stickers.length) {
        clearComposer();
        sendMessage('text', text, null);
        if (window.innerWidth > 760) focusComposerEnd();
        return;
      }
      // 只有一个表情、没有文字：保留原本的大图「贴纸」气泡
      var lone = (stickers.length === 1 && !text && blocks.length === 1) ? stickers[0] : null;
      var payload = lone ? null : stickerMixBody(blocks);
      clearComposer();
      if (lone) {
        if (lone.media) sendMessage('sticker', '', lone.media);
        else sendMessage('sticker', lone.emoji || '', null);
      } else if (payload && payload.blocks.length) {
        sendMessage('mix', payload.body, payload.media);
      }
      if (window.innerWidth > 760) focusComposerEnd();
      return;
    }

    if (S.attach.length) {
      var stickerBlocks = blocks.filter(function (b) { return b && b.t === 'sticker'; });
      uploadPending().then(function (up) {
        if (S.activeId !== convId) {
          // 上传期间切换了会话：附件预览已被 clearAttachment 清掉，把文字退回草稿并明确提示，
          // 避免用户以为消息已发出（静默丢弃）。
          if (text) S.drafts[convId] = text;
          toast('已切换到其他会话，这些附件没有发送', true);
          return;
        }
        var items = up.items;
        var media = up.media;
        var allImages = items.every(function (item) { return item.kind === 'image'; });
        var mediaOf = {};
        items.forEach(function (item, i) {
          if (media[i]) mediaOf[item.id] = media[i].id;
        });
        setComposerText('');
        clearStickerPending();
        clearAttachment();
        resizeInput();
        delete S.drafts[convId];

        var mix = null;
        if (allImages && (mode === 'mixed' || stickerBlocks.length)) {
          mix = [];
          (blocks || []).forEach(function (b) {
            if (!b) return;
            if (b.t === 'img') {
              var mid = mediaOf[b.id];
              if (!mid) return;
              var last = mix[mix.length - 1];
              if (!last || last.t !== 'img' || last.id !== mid) mix.push({ t: 'img', id: mid });
              return;
            }
            if (b.t === 'sticker') {
              if (b.id) mix.push({ t: 'sticker', id: b.id });
              else if (b.v) mix.push({ t: 'sticker', v: b.v });
              return;
            }
            if (b.t !== 'text') return;
            var v = String(b.v || '').replace(/\s+$/, '');
            if (!v) return;
            var prev = mix[mix.length - 1];
            if (prev && prev.t === 'text') prev.v += '\n' + v;
            else mix.push({ t: 'text', v: v });
          });
        }

        if (mix && mix.length) {
          // 图文混合：一条消息里按顺序放文字、图片和表情
          var hasImage = mix.some(function (b) { return b.t === 'img'; });
          if (hasImage) {
            sendMessage('mix', JSON.stringify(mix), media[0], media);
          } else {
            var joined = mix.filter(function (b) { return b.t === 'text'; })
              .map(function (b) { return b.v || ''; }).join('\n').trim();
            if (joined) sendMessage('text', joined, null);
          }
        } else if (mode === 'grid' && allImages && items.length > 1) {
          // 多图：一条消息，图片横向排开左右滑动
          sendMessage('image', text, media[0], media);
        } else {
          // 单张 / 混合附件：一条消息一个媒体，文字挂在第一个上
          items.forEach(function (item, i) {
            sendMessage(item.kind, i === 0 ? text : '', media[i]);
          });
        }
        // 表情没法塞进文件/视频消息：附件先发，表情单独一条
        if (!allImages && stickerBlocks.length) {
          var rest = stickerMixBody(stickerBlocks);
          if (rest.blocks.length) sendMessage('mix', rest.body, rest.media);
        }
        // 桌面端发完继续留在输入框里，方便连着说话（移动端不弹键盘）
        if (window.innerWidth > 760) focusComposerEnd();
      }).catch(function (e) {
        toast(e.message || '上传失败', true);
      });
      return;
    }
  }

  /** 文字 + 表情合成一条消息的 body（按输入框里的先后顺序） */
  function stickerMixBody(blocks) {
    var list = [];
    var media = null;
    (blocks || []).forEach(function (b) {
      if (!b) return;
      if (b.t === 'sticker') {
        if (b.id) {
          if (!media) media = { id: b.id };
          list.push({ t: 'sticker', id: b.id });
        } else if (b.v) {
          list.push({ t: 'sticker', v: b.v });
        }
        return;
      }
      if (b.t !== 'text') return;
      var v = String(b.v || '').replace(/\s+$/, '');
      if (!v) return;
      var prev = list[list.length - 1];
      if (prev && prev.t === 'text') prev.v += '\n' + v;
      else list.push({ t: 'text', v: v });
    });
    return { blocks: list, body: JSON.stringify(list), media: media };
  }

  function clientMsgId() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) { /* 忽略 */ }
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }

  function sendMessage(kind, body, media, mediaList) {
    if (!S.activeId) return;
    var convId = S.activeId;
    var now = Math.floor(Date.now() / 1000);
    var tempId = 't' + Date.now() + Math.floor(Math.random() * 1000);
    var replyTo = S.replyTo ? S.replyTo.id : '';
    var album = (mediaList && mediaList.length > 1) ? mediaList.slice(0, 9) : null;
    setReply(null);

    var temp = {
      tempId: tempId,
      clientMsgId: clientMsgId(),
      id: '',
      conversationId: convId,
      senderId: S.me.id,
      kind: kind,
      body: body || '',
      media: media || null,
      mediaList: album,
      createdAt: now,
      seq: 0,
      reactions: [],
      replyTo: replyTo,
      failed: false,
      sender: { id: S.me.id, displayName: S.me.displayName, avatarHue: S.me.avatarHue, avatar: S.me.avatar || '' }
    };

    S.msgs.push(temp);
    appendMessageNode(temp);
    scrollBottom(true);
    postTempMessage(temp);
  }

  function postTempMessage(temp) {
    var convId = temp.conversationId;
    var tempId = temp.tempId;
    S.pending.push({ tempId: tempId, kind: temp.kind, body: temp.body || '', mediaId: temp.media ? temp.media.id : '' });

    var payload = {
      kind: temp.kind,
      body: temp.body || '',
      clientMsgId: temp.clientMsgId
    };
    if (temp.mediaList && temp.mediaList.length > 1) {
      payload.mediaIds = temp.mediaList.map(function (md) { return md.id; });
    } else if (temp.media) {
      payload.mediaId = temp.media.id;
    }
    if (temp.replyTo) payload.replyTo = temp.replyTo;

    api('/api/conversations/' + convId + '/messages', { method: 'POST', body: payload })
      .then(function (d) {
        var real = d.message;
        S.pending = S.pending.filter(function (p) { return p.tempId !== tempId; });
        if (S.activeId !== convId) {
          updateConvFromMessage(real);
          return;
        }
        if (S.msgIds[real.id]) dropTemp(tempId);
        else upgradeTemp(tempId, real);
        updateConvFromMessage(real);
        // 私聊发完消息后刷新火花（群聊会自动忽略）
        refreshSpark(convId, 600);
        renderReadState();
        scrollBottom(true);
        markRead(S.lastSeq);
        saveActiveCache();
      })
      .catch(function (e) {
        S.pending = S.pending.filter(function (p) { return p.tempId !== tempId; });
        if (S.activeId !== convId) {
          toast(e.message || '发送失败', true);
          return;
        }
        temp.failed = true;
        markTempFailed(temp);
        toast(e.message || '发送失败', true);
      });
  }

  function markTempFailed(temp) {
    var node = document.querySelector('[data-temp-id="' + temp.tempId + '"]');
    if (!node) return;
    node.className = node.className.replace(/\s*pending\b/g, '') + ' failed';
    var main = node.querySelector('.msg-main');
    if (!main || main.querySelector('.msg-retry')) return;
    var retry = ce('button', 'msg-retry', '发送失败，点击重发');
    retry.addEventListener('click', function () {
      if (S.uploading) return;
      retry.disabled = true;
      temp.failed = false;
      node.className = node.className.replace(/\s*failed\b/g, '');
      if (retry.parentNode) retry.parentNode.removeChild(retry);
      node.className += ' pending';
      postTempMessage(temp);
    });
    main.appendChild(retry);
  }

