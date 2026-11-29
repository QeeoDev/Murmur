  /* --------------------------------- 消息 ---------------------------------- */

  function daySep(text) {
    var node = ce('div', 'day-sep');
    node.appendChild(ce('span', '', text));
    return node;
  }

  function sysEl(m) {
    var body = m.body || '系统消息';
    var node = ce('div', 'sys' + (body.indexOf('欢迎 ') === 0 ? ' sys-welcome' : ''));
    node.appendChild(ce('span', '', body));
    return node;
  }

  // 媒体消息可以带一段说明文字（caption），摘要里也要体现出来
  function mediaCaption(m) {
    if (!m || (m.kind !== 'image' && m.kind !== 'video' && m.kind !== 'voice' && m.kind !== 'file')) return '';
    return String(m.body || '').replace(/\s+/g, ' ').trim();
  }

  // 混合消息的 body 是有序块：[{t:'text',v}|{t:'img',id}]
  function mixBlocks(m) {
    var list = [];
    try { list = JSON.parse((m && m.body) || '[]'); } catch (e) { list = []; }
    return Array.isArray(list) ? list : [];
  }

  function messageImageIds(m) {
    if (!m) return [];
    if (m.kind === 'mix') {
      var ids = [];
      mixBlocks(m).forEach(function (b) {
        if (b && b.t === 'img' && b.id) ids.push(b.id);
      });
      return ids;
    }
    if (m.mediaList && m.mediaList.length) {
      return m.mediaList.map(function (md) { return md.id; });
    }
    if ((m.kind === 'image' || m.kind === 'sticker') && m.media) return [m.media.id];
    return [];
  }

  function messagePreview(m) {
    if (!m) return '';
    if (m.revokedAt) return '消息已撤回';
    if (m.kind === 'mix') {
      var images = 0;
      var stickers = 0;
      var parts = [];
      mixBlocks(m).forEach(function (b) {
        if (!b) return;
        if (b.t === 'img') images++;
        else if (b.t === 'sticker') stickers++;
        else if (b.t === 'text' && b.v) parts.push(String(b.v).replace(/\s+/g, ' ').trim());
      });
      var base = images ? '[图片' + (images > 1 ? '×' + images : '') + ']' : '';
      if (stickers) base += '[表情' + (stickers > 1 ? '×' + stickers : '') + ']';
      if (!base) base = '[图文]';
      var joined = parts.join(' ');
      return joined ? base + ' ' + joined : base;
    }
    var caption = mediaCaption(m);
    function withCaption(base) {
      return caption ? base + ' ' + caption : base;
    }
    if (m.kind === 'image') return withCaption('[图片]');
    if (m.kind === 'video') return withCaption('[视频]');
    if (m.kind === 'voice') return withCaption('[语音]');
    if (m.kind === 'file') return withCaption('[文件]' + (m.media && m.media.name ? ' ' + m.media.name : ''));
    if (m.kind === 'sticker') return m.body || '[贴纸]';
    if (m.kind === 'contact') {
      try {
        var card = JSON.parse(m.body || '{}');
        return '[名片] ' + (card.displayName || '用户');
      } catch (e) { return '[名片]'; }
    }
    return String(m.body || '');
  }

  function contactCardEl(m) {
    var card;
    try { card = JSON.parse(m.body || '{}'); } catch (e) { card = {}; }
    var node = ce('div', 'contact-card');
    node.setAttribute('role', 'button');
    node.setAttribute('data-act', 'profile');
    node.setAttribute('data-uid', card.id || '');
    node.appendChild(userAvatar({
      displayName: card.displayName || '用户',
      avatarHue: card.avatarHue || 210,
      avatar: card.avatar || ''
    }, 42));
    var main = ce('div', 'contact-card-main');
    main.appendChild(ce('div', 'contact-card-name', card.displayName || '用户'));
    main.appendChild(ce('div', 'contact-card-sub',
      (card.number ? 'ID ' + card.number : '@' + (card.username || 'unknown'))));
    node.appendChild(main);

    // 名片点开是资料卡；不是好友时直接在卡片上给一个「加好友」入口
    var isMe = !!(S.me && card.id === S.me.id);
    var isFriend = false;
    for (var i = 0; i < (S.friends || []).length; i++) {
      if (S.friends[i].id === card.id) { isFriend = true; break; }
    }
    if (!isMe && card.id && !isFriend) {
      var addBtn = ce('button', 'contact-card-add', '加好友');
      addBtn.type = 'button';
      addBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        addBtn.disabled = true;
        addBtn.textContent = '发送中…';
        api('/api/friends/requests', { method: 'POST', body: { userId: card.id } })
          .then(function (d) {
            addBtn.textContent = d.accepted ? '已添加' : '已申请';
            if (d.accepted) loadFriends();
            toast(d.accepted ? '你们已成为好友' : '好友申请已发送');
          })
          .catch(function (err) {
            addBtn.disabled = false;
            addBtn.textContent = '加好友';
            toast(err.message, true);
          });
      });
      node.appendChild(addBtn);
    } else {
      node.appendChild(ce('span', 'contact-card-tag', isMe ? '我' : '个人名片'));
    }
    return node;
  }

  function quoteEl(msg) {
    if (!msg.replyTo) return null;
    var target = null;
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].id && S.msgs[i].id === msg.replyTo) { target = S.msgs[i]; break; }
    }
    if (!target) return null;
    var quote = ce('div', 'quote');
    var who = target.sender ? target.sender.displayName : '消息';
    var b = ce('b', '', who + '：');
    quote.appendChild(b);
    // 被引用的消息撤回后，引用里只剩这句提示
    var text = target.revokedAt ? '该消息已撤回' : messagePreview(target);
    if (target.revokedAt) quote.classList.add('is-revoked');
    quote.appendChild(document.createTextNode(text));
    // 点引用块跳到原消息
    if (!target.revokedAt && target.seq) {
      quote.classList.add('is-jump');
      quote.title = '点击查看原消息';
      quote.setAttribute('role', 'button');
      quote.setAttribute('tabindex', '0');
      var jump = function (e) {
        e.stopPropagation();
        if (S.selectMode) return;
        jumpToMessage(target.seq);
      };
      quote.addEventListener('click', jump);
      quote.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          jump(e);
        }
      });
    }
    return quote;
  }

  // 纯文本里的链接与 @ 提及一次扫完：链接走新标签页（CSP 只禁内联脚本，<a> 安全）
  var RICH_RE = /@[^\s@，。！？、,:;]{1,24}|(?:https?:\/\/|www\.)[^\s<>"'，。！？、；：（）【】]+/g;
  var URL_TAIL_RE = /[.,;:!?)\]}>'"、，。！？；：）》】]+$/;

  function appendUrl(container, raw) {
    var url = raw;
    var tail = '';
    var hit = URL_TAIL_RE.exec(url);
    if (hit) {
      tail = hit[0];
      url = url.slice(0, url.length - tail.length);
    }
    if (!url) {
      container.appendChild(document.createTextNode(raw));
      return;
    }
    var a = ce('a', 'msg-link', url);
    a.href = /^https?:\/\//i.test(url) ? url : 'http://' + url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer nofollow';
    container.appendChild(a);
    if (tail) container.appendChild(document.createTextNode(tail));
  }

  function renderTextWithMentions(container, text) {
    var value = String(text || '');
    var last = 0;
    var hit;
    RICH_RE.lastIndex = 0;
    while ((hit = RICH_RE.exec(value))) {
      if (hit.index > last) container.appendChild(document.createTextNode(value.slice(last, hit.index)));
      var token = hit[0];
      if (token.charAt(0) === '@') {
        var name = token.slice(1);
        var isAll = name === '全体成员' || name === 'all';
        var known = !!((S.detail && S.detail.members) || []).some(function (m) {
          return m.displayName === name || m.username === name;
        });
        if (isAll || known) {
          container.appendChild(ce('span', 'mention' + (isAll ? ' mention-all' : ''), token));
        } else {
          container.appendChild(document.createTextNode(token));
        }
      } else {
        appendUrl(container, token);
      }
      last = hit.index + token.length;
      // 零宽匹配保护：正则命中空串时强制前进，避免死循环
      if (RICH_RE.lastIndex <= hit.index) RICH_RE.lastIndex = hit.index + 1;
    }
    if (last < value.length) container.appendChild(document.createTextNode(value.slice(last)));
  }

  // 媒体气泡统一收尾：引用、说明文字、已编辑标记都放进同一个气泡里，
  // 这样「图片 + 文字」才会渲染成一条消息，而不是只剩图片。
  function bubbleWithText(bubble, m, skipCaption) {
    var quote = quoteEl(m);
    if (quote) bubble.insertBefore(quote, bubble.firstChild);
    var caption = skipCaption ? '' : String(m.body || '').replace(/\s+$/, '');
    if (caption) {
      var cap = ce('div', 'bubble-caption');
      renderTextWithMentions(cap, caption);
      bubble.appendChild(cap);
    }
    if (m.editedAt) bubble.appendChild(ce('span', 'msg-edited', '已编辑'));
    if (quote || caption || m.editedAt) bubble.classList.add('has-text');
    return bubble;
  }

  /* 语音气泡：播放键 + 波形 + 时长（点波形可以跳到想听的位置） */
  var voiceAudioPlaying = null;

  function fmtVoiceDur(sec) {
    if (!isFinite(sec) || sec <= 0) return '0:00';
    var s = Math.round(sec);
    return Math.floor(s / 60) + ':' + pad2(s % 60);
  }

  // 波形高度由消息 ID 生成：同一条消息每次都长一样
  function voiceWaveHeights(seed, count) {
    var h = 7;
    var str = String(seed || '0');
    for (var i = 0; i < str.length; i++) h = (h * 131 + str.charCodeAt(i)) % 9973;
    var out = [];
    for (var j = 0; j < count; j++) {
      h = Math.abs((h * 1103515245 + 12345) % 2147483648);
      out.push(28 + ((h >> 9) % 72));
    }
    return out;
  }

  function voiceBubbleEl(m) {
    var wrap = ce('div', 'bubble voice has-audio');
    var audio = ce('audio', 'voice-audio');
    audio.preload = 'metadata';
    audio.src = '/api/media/' + m.media.id;

    var play = ce('button', 'voice-play');
    play.type = 'button';
    play.title = '播放语音';
    play.setAttribute('aria-label', '播放语音');
    play.appendChild(icon('i-play'));

    var wave = ce('div', 'voice-wave');
    voiceWaveHeights(m.id || m.media.id, 20).forEach(function (h) {
      var bar = ce('i');
      bar.style.height = h + '%';
      wave.appendChild(bar);
    });

    var dur = ce('span', 'voice-dur', '0:00');

    function paint() {
      var total = audio.duration;
      var now = audio.currentTime || 0;
      if (isFinite(total) && total > 0) {
        dur.textContent = fmtVoiceDur(total);
      }
      var ratio = (isFinite(total) && total > 0) ? Math.min(1, now / total) : 0;
      var cells = wave.children;
      for (var i = 0; i < cells.length; i++) {
        var on = (i + 0.5) / cells.length <= ratio;
        var cls = on ? 'is-on' : '';
        if (cells[i].className !== cls) cells[i].className = cls;
      }
    }

    function setPlaying(on) {
      clear(play);
      play.appendChild(icon(on ? 'i-pause' : 'i-play'));
      play.title = on ? '暂停' : '播放语音';
      play.className = 'voice-play' + (on ? ' is-playing' : '');
    }

    play.addEventListener('click', function () {
      if (audio.paused) {
        if (voiceAudioPlaying && voiceAudioPlaying !== audio) {
          voiceAudioPlaying.pause();
          voiceAudioPlaying.currentTime = 0;
        }
        voiceAudioPlaying = audio;
        var p = audio.play();
        if (p && p.catch) p.catch(function () { toast('无法播放这段语音', true); setPlaying(false); });
        setPlaying(true);
      } else {
        audio.pause();
      }
    });
    audio.addEventListener('loadedmetadata', paint);
    audio.addEventListener('timeupdate', paint);
    audio.addEventListener('play', function () { setPlaying(true); });
    audio.addEventListener('pause', function () { setPlaying(false); });
    audio.addEventListener('ended', function () {
      setPlaying(false);
      audio.currentTime = 0;
      paint();
    });
    wave.addEventListener('click', function (e) {
      var total = audio.duration;
      if (!isFinite(total) || total <= 0) return;
      var box = wave.getBoundingClientRect();
      if (!box.width) return;
      var ratio = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
      audio.currentTime = ratio * total;
      paint();
    });

    wrap.appendChild(play);
    wrap.appendChild(wave);
    wrap.appendChild(dur);
    wrap.appendChild(audio);
    return wrap;
  }

  function bubbleEl(m) {
    if (m.revokedAt) {
      return ce('div', 'bubble revoked', '消息已撤回');
    }

    if (m.kind === 'mix') {
      // 混合消息：文字和图片按发送时的顺序排在同一条消息里
      var mixBox = ce('div', 'bubble media mix');
      var mixIds = [];
      mixBlocks(m).forEach(function (b) {
        if (!b) return;
        if (b.t === 'img' && b.id) {
          var mixImg = ce('img', 'msg-img mix-img');
          mixImg.src = '/api/media/' + b.id;
          mixImg.alt = '图片';
          mixImg.loading = 'lazy';
          mixImg.setAttribute('data-act', 'view');
          mixImg.setAttribute('data-media-id', b.id);
          mixImg.addEventListener('load', onMediaLoaded);
          mixBox.appendChild(mixImg);
          mixIds.push(b.id);
        } else if (b.t === 'sticker') {
          // 表情和文字发在同一条消息里：表情按贴纸尺寸渲染
          if (b.id) {
            var mixSticker = ce('img', 'mix-sticker');
            mixSticker.src = '/api/media/' + b.id;
            mixSticker.alt = '表情';
            mixSticker.loading = 'lazy';
            mixSticker.addEventListener('load', onMediaLoaded);
            mixBox.appendChild(mixSticker);
          } else if (b.v) {
            mixBox.appendChild(ce('span', 'mix-sticker-emoji', b.v));
          }
        } else if (b.t === 'text' && b.v) {
          var para = ce('div', 'bubble-caption');
          renderTextWithMentions(para, b.v);
          mixBox.appendChild(para);
        }
      });
      if (mixIds.length) mixBox.setAttribute('data-media-ids', mixIds.join(','));
      return bubbleWithText(mixBox, m, true);
    }

    if (m.kind === 'image' && m.media) {
      var wrap = ce('div', 'bubble media');
      var album = (m.mediaList && m.mediaList.length > 1) ? m.mediaList.slice(0, 9) : null;
      if (album) {
        // 多图消息：一条消息里横向排开，左右滑动查看
        var strip = ce('div', 'album-strip');
        var stripIds = [];
        album.forEach(function (md) {
          var cell = ce('img', 'album-img');
          cell.src = '/api/media/' + md.id;
          cell.alt = md.name || '图片';
          cell.loading = 'lazy';
          cell.setAttribute('data-act', 'view');
          cell.setAttribute('data-media-id', md.id);
          cell.addEventListener('load', onMediaLoaded);
          strip.appendChild(cell);
          stripIds.push(md.id);
        });
        wrap.setAttribute('data-media-ids', stripIds.join(','));
        wrap.appendChild(strip);
        if (stripIds.length > 1) wrap.appendChild(ce('span', 'album-count', stripIds.length + ' 张'));
        return bubbleWithText(wrap, m);
      }
      var img = ce('img', 'msg-img');
      img.src = '/api/media/' + m.media.id;
      img.alt = m.media.name || '图片';
      img.loading = 'lazy';
      if (m.media.width && m.media.height) {
        img.style.aspectRatio = m.media.width + ' / ' + m.media.height;
      }
      img.setAttribute('data-act', 'view');
      img.setAttribute('data-media-id', m.media.id);
      img.addEventListener('load', onMediaLoaded);
      wrap.setAttribute('data-media-ids', m.media.id);
      wrap.appendChild(img);
      return bubbleWithText(wrap, m);
    }

    if (m.kind === 'video' && m.media) {
      return videoBubbleEl(m);
    }

    if (m.kind === 'voice' && m.media) {
      return bubbleWithText(voiceBubbleEl(m), m);
    }

    if (m.kind === 'sticker') {
      // 自定义表情包是一张图片，内置表情还是大号 emoji
      if (m.media && m.media.id) {
        var stickerBox = ce('div', 'bubble sticker-image');
        var stickerImg = ce('img', 'sticker-img');
        stickerImg.src = '/api/media/' + m.media.id;
        stickerImg.alt = '表情';
        stickerImg.loading = 'lazy';
        stickerImg.setAttribute('data-act', 'view');
        stickerImg.setAttribute('data-media-id', m.media.id);
        stickerImg.addEventListener('load', onMediaLoaded);
        stickerBox.appendChild(stickerImg);
        return stickerBox;
      }
      return ce('div', 'bubble sticker', m.body || '🙂');
    }

    if (m.kind === 'contact') {
      var contactBubble = ce('div', 'bubble contact-bubble');
      contactBubble.appendChild(contactCardEl(m));
      // 名片正文是 JSON，不能当说明文字渲染
      return bubbleWithText(contactBubble, m, true);
    }

    if (m.kind === 'file' && m.media) {
      var bubble = ce('div', 'bubble');
      var card = ce('button', 'file-card');
      // 点开先预览/编辑，下载在预览页里
      card.setAttribute('data-act', 'file');
      card.setAttribute('data-media-id', m.media.id);
      card.setAttribute('data-name', m.media.name || 'file');
      var ic = ce('span', 'file-icon');
      ic.appendChild(icon('i-file'));
      card.appendChild(ic);
      var meta = ce('div', 'file-meta');
      meta.appendChild(ce('div', 'file-name', m.media.name || '文件'));
      meta.appendChild(ce('div', 'file-size', fmtSize(m.media.size)));
      card.appendChild(meta);
      bubble.appendChild(card);
      return bubbleWithText(bubble, m);
    }

    var textBubble = ce('div', 'bubble');
    var quote = quoteEl(m);
    if (quote) textBubble.appendChild(quote);
    renderTextWithMentions(textBubble, m.body || '');
    if (m.editedAt) textBubble.appendChild(ce('span', 'msg-edited', '已编辑'));
    return textBubble;
  }

  function reactionsEl(m) {
    var wrap = ce('div', 'reactions');
    var map = {};
    var order = [];
    (m.reactions || []).forEach(function (r) {
      if (!map[r.emoji]) { map[r.emoji] = []; order.push(r.emoji); }
      map[r.emoji].push(r.userId);
    });
    order.forEach(function (emoji) {
      var users = map[emoji];
      var btn = ce('button', 'react' + (users.indexOf(S.me.id) >= 0 ? ' mine' : ''));
      btn.setAttribute('data-act', 'react');
      btn.setAttribute('data-emoji', emoji);
      btn.setAttribute('data-id', m.id);
      btn.appendChild(ce('em', '', emoji));
      if (users.length > 1) btn.appendChild(ce('b', '', String(users.length)));
      wrap.appendChild(btn);
    });
    return wrap;
  }

  // 撤回后的消息：居中的浅色提示条（对齐 QQ），自己的还能一键「重新编辑」
  function revokedEl(m) {
    var mine = m.senderId === S.me.id;
    var who = mine ? '你' : ((m.sender && m.sender.displayName) || '对方');
    var row = ce('div', 'msg is-revoked' + (mine ? ' mine' : ''));
    row.setAttribute('data-id', m.id || '');
    row.setAttribute('data-seq', String(m.seq || 0));
    var pill = ce('div', 'revoked-pill');
    pill.appendChild(ce('span', 'revoked-text', who + '撤回了一条消息'));
    var lastBody = m._lastBody || revokedBodyOf(m.id);
    if (mine && lastBody) {
      var again = ce('button', 'revoked-again', '重新编辑');
      again.type = 'button';
      again.addEventListener('click', function (e) {
        e.stopPropagation();
        insertAtCursor(lastBody);
        focusComposerEnd();
      });
      pill.appendChild(again);
    }
    row.appendChild(pill);
    return row;
  }

  function revokedBodyOf(id) {
    if (!id || !S.revokedBodies) return '';
    return S.revokedBodies[id] || '';
  }

  function rememberRevokedBody(id, body) {
    if (!id || !body) return;
    if (!S.revokedBodies) S.revokedBodies = {};
    S.revokedBodies[id] = body;
    // 只留最近 200 条，避免一直占内存
    var keys = Object.keys(S.revokedBodies);
    if (keys.length > 200) {
      keys.slice(0, keys.length - 200).forEach(function (k) { delete S.revokedBodies[k]; });
    }
  }

  function msgNode(m) {
    var mine = m.senderId === S.me.id;
    if (m.kind === 'system') return sysEl(m);
    if (m.revokedAt) return revokedEl(m);

    var showName = !!(S.conv && (S.conv.kind === 'group' || !mine));
    var row = ce('div', 'msg' + (mine ? ' mine' : '') + (showName ? ' has-name' : '') +
      (m.tempId ? ' pending' : '') +
      (S.selectMode && m.id && S.selected[m.id] ? ' selected' : ''));
    row.setAttribute('data-id', m.id || '');
    row.setAttribute('data-seq', String(m.seq || 0));
    if (m.tempId) row.setAttribute('data-temp-id', m.tempId);
    if (S.selectMode && m.id) {
      row.appendChild(ce('span', 'msg-check', S.selected[m.id] ? '✓' : ''));
    }

    var name = m.sender ? m.sender.displayName : '未知';
    var av = avatarEl(name, m.sender ? m.sender.avatarHue : 210, 34, '', m.sender ? (m.sender.avatar || '') : '');
    av.setAttribute('data-uid', m.senderId || '');
    av.className += ' msg-avatar';
    row.appendChild(av);

    var main = ce('div', 'msg-main');
    if (showName) {
      main.appendChild(ce('div', 'msg-name', name));
    }
    // 精华是群聊功能：只有群聊里才显示这枚小标签
    var essenceOn = !!m.essence && !!S.conv && S.conv.kind === 'group';
    if (essenceOn) main.appendChild(ce('div', 'msg-essence', '精华'));

    // 自己的已读在气泡左侧，别人的已读在气泡右侧
    var line = ce('div', 'msg-line');
    var state = ce('span', 'msg-state');
    state.setAttribute('data-seq', String(m.seq || 0));
    state.setAttribute('data-mine', mine ? '1' : '0');
    var bubble = bubbleEl(m);
    if (essenceOn) bubble.classList.add('is-essence');
    // 操作入口只有右键（触屏长按），行内不再挂「更多」按钮
    if (mine) line.appendChild(state);
    if (mine) {
      line.appendChild(bubble);
    } else {
      line.appendChild(bubble);
    }
    if (!mine) line.appendChild(state);
    // 触屏上右键不可用：额外给一枚「更多」按钮，长按之外也能直接打开消息菜单
    if (m.id) {
      var moreBtn = ce('button', 'msg-more');
      moreBtn.type = 'button';
      moreBtn.title = '消息操作';
      moreBtn.setAttribute('aria-label', '消息操作');
      moreBtn.appendChild(icon('i-more'));
      moreBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        openMenu(m, moreBtn);
      });
      line.appendChild(moreBtn);
    }
    main.appendChild(line);
    main.appendChild(reactionsEl(m));
    row.appendChild(main);
    return row;
  }

  function timeSep(ts) {
    var node = ce('div', 'time-sep');
    node.appendChild(ce('span', '', fmtClock(ts)));
    return node;
  }

  function renderMessages(keepScroll) {
    var inner = $('#msgInner');
    var oldHeight = $('#msgScroll').scrollHeight;
    var oldTop = $('#msgScroll').scrollTop;
    clear(inner);

    var lastDay = '';
    var prev = null;
    S.msgs.forEach(function (m) {
      var day = fmtDay(m.createdAt);
      var dayChanged = day !== lastDay;
      if (dayChanged) {
        inner.appendChild(daySep(day));
        lastDay = day;
      }
      var gap = !prev || prev.kind === 'system' || dayChanged ||
        m.createdAt - prev.createdAt > 300;
      if (gap) inner.appendChild(timeSep(m.createdAt));
      inner.appendChild(msgNode(m));
      prev = m;
    });

    if (keepScroll) {
      var scroll = $('#msgScroll');
      scroll.scrollTop = scroll.scrollHeight - oldHeight + oldTop;
      // 往前插历史后下标整体后移，重新以当前位置为起点，避免误判成翻动
      resetScrollTrack();
    }
    renderReadState();
    updateScrollBtn();
  }

  function appendMessageNode(m) {
    if (S.hidden[m.id]) return;
    var inner = $('#msgInner');
    var day = fmtDay(m.createdAt);
    var seps = $$('.day-sep span', inner);
    var lastDayText = seps.length ? seps[seps.length - 1].textContent : '';
    var dayChanged = day !== lastDayText;
    if (dayChanged) inner.appendChild(daySep(day));
    var prev = S.msgs.length > 1 ? S.msgs[S.msgs.length - 2] : null;
    var gap = !prev || prev.kind === 'system' || dayChanged ||
      m.createdAt - prev.createdAt > 300;
    if (gap) inner.appendChild(timeSep(m.createdAt));
    inner.appendChild(msgNode(m));
    updateScrollBtn();
  }

  /** 把等待确认的临时消息原地升级为真实消息，避免整行重绘造成闪动 */
  function upgradeTemp(tempId, real) {
    var node = document.querySelector('[data-temp-id="' + tempId + '"]');
    if (node) {
      node.removeAttribute('data-temp-id');
      node.className = node.className.replace(/\s*(pending|failed)\b/g, '');
      var retry = node.querySelector('.msg-retry');
      if (retry && retry.parentNode) retry.parentNode.removeChild(retry);
      node.setAttribute('data-id', real.id || '');
      var state = node.querySelector('.msg-state');
      if (state) state.setAttribute('data-seq', String(real.seq || 0));
    }
    var replaced = false;
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].tempId === tempId) {
        S.msgs[i] = real;
        replaced = true;
        break;
      }
    }
    if (!replaced) S.msgs.push(real);
    S.msgIds[real.id] = true;
    if (real.seq > S.lastSeq) S.lastSeq = real.seq;
    S.pending = S.pending.filter(function (p) { return p.tempId !== tempId; });
  }

  function dropTemp(tempId) {
    var node = document.querySelector('[data-temp-id="' + tempId + '"]');
    if (node && node.parentNode) node.parentNode.removeChild(node);
    for (var i = 0; i < S.msgs.length; i++) {
      if (S.msgs[i].tempId === tempId) { S.msgs.splice(i, 1); break; }
    }
    S.pending = S.pending.filter(function (p) { return p.tempId !== tempId; });
  }

  function receiveMessage(m) {
    if (!m || !m.id) return;
    if (S.hidden[m.id]) return;
    if (S.msgIds[m.id]) return;

    var pending = null;
    for (var i = 0; i < S.pending.length; i++) {
      var p = S.pending[i];
      var same = p.kind === m.kind && (p.body || '') === (m.body || '');
      if (same && p.mediaId && m.media && m.media.id !== p.mediaId) same = false;
      if (same) { pending = p; break; }
    }

    if (pending) {
      upgradeTemp(pending.tempId, m);
    } else {
      S.msgIds[m.id] = true;
      S.msgs.push(m);
      if (m.seq > S.lastSeq) S.lastSeq = m.seq;
      appendMessageNode(m);
    }

    var atBottom = nearBottom();
    if (atBottom || m.senderId === S.me.id) {
      scrollBottom(true);
    } else {
      bumpScrollBadge();
      updateScrollBtn();
    }
    if (m.senderId !== S.me.id) {
      delete S.typing[m.senderId];
      renderHeader();
      markRead(S.lastSeq);
      // 拍我的系统消息已经由 handlePokeNotice 发过专门通知，不再走普通新消息通知
      if (!isPokeToMe(m)) notifyMessage(m);
    }
    renderReadState();
    saveActiveCache();
  }

  function updateConvFromMessage(m) {
    var c = findConv(m.conversationId);
    if (!c) { refreshConversations(); return; }
    c.lastSeq = m.seq;
    c.lastAt = m.createdAt;
    c.lastSenderId = m.senderId;
    c.lastKind = m.kind;
    c.lastSenderName = m.sender ? m.sender.displayName : '';
    c.lastPreview = m.kind === 'system' ? m.body : messagePreview(m);
    if (c.lastPreview && c.lastPreview.length > 60) c.lastPreview = c.lastPreview.slice(0, 60);
    if (!viewingConv(m.conversationId) && m.senderId !== S.me.id) c.unread = (c.unread || 0) + 1;
    sortConvs();
    renderConvs();
    renderRailDot();
  }

  function renderReadState() {
    var mineLast = null;
    for (var i = S.msgs.length - 1; i >= 0; i--) {
      if (S.msgs[i].senderId === S.me.id && S.msgs[i].kind !== 'system') { mineLast = S.msgs[i]; break; }
    }
    var seq = mineLast ? (mineLast.seq || 0) : 0;
    var isGroup = !!(S.conv && S.conv.kind === 'group');
    var members = (S.detail && S.detail.members) || [];
    var others = 0;
    var readers = 0;
    var peerRead = 0;

    if (isGroup) {
      members.forEach(function (m) {
        if (m.id === S.me.id) return;
        others++;
        var read = S.reads[m.id] || m.lastReadSeq || 0;
        if (read >= seq) readers++;
      });
    } else if (S.conv && S.conv.peer) {
      peerRead = S.reads[S.conv.peer.id] ||
        (S.detail && S.detail.peer ? S.detail.peer.lastReadSeq || 0 : 0);
    }

    $$('.msg-state').forEach(function (node) {
      var nodeSeq = parseInt(node.getAttribute('data-seq'), 10) || 0;
      var isMine = node.getAttribute('data-mine') === '1';
      clear(node);
      node.className = 'msg-state';
      node.removeAttribute('title');

      if (!isMine) {
        // 别人发来的消息：已读显示在气泡右侧
        var readByMe = S.readSeq >= nodeSeq;
        node.className = 'msg-state' + (readByMe ? ' is-read' : '');
        node.appendChild(ce('span', '', readByMe ? '已读' : '未读'));
        return;
      }

      if (nodeSeq !== seq) return;

      if (isGroup) {
        var unread = Math.max(0, others - readers);
        node.className = 'msg-state is-read' + (readers ? '' : ' is-zero');
        node.appendChild(icon('i-read'));
        node.appendChild(ce('span', '', String(readers)));
        node.title = readers + ' 人已读，' + unread + ' 人未读';
      } else {
        var read = peerRead >= seq;
        node.className = 'msg-state' + (read ? ' is-read' : '');
        node.appendChild(ce('span', '', read ? '已读' : '未读'));
      }
    });
  }

  // S.readSynced 记「服务端已确认」的最大 seq：界面先推进，发送失败要能再试，
  // 否则会话列表轮询会按服务端旧值把未读角标又画回来（已读还挂着提示）。
  function markRead(seq) {
    if (!S.activeId || !seq) return;
    if (seq > S.readSeq) S.readSeq = seq;
    if (seq <= (S.readSynced || 0)) return;
    var convId = S.activeId;
    clearTimeout(S.readTimer);
    S.readTimer = setTimeout(function () {
      api('/api/conversations/' + convId + '/read', { method: 'POST', body: { seq: seq } })
        .then(function () {
          if (convId === S.activeId && seq > (S.readSynced || 0)) S.readSynced = seq;
        })
        .catch(function () { /* 静默：下次新消息/切换会话时再重试 */ });
      var c = findConv(convId);
      if (c) {
        c.lastReadSeq = seq;
        c.unread = 0;
      }
      renderRailDot();
    }, 600);
  }

  function setReply(m) {
    S.replyTo = m || null;
    var strip = $('#replyStrip');
    if (!m) {
      strip.hidden = true;
      $('#replyText').textContent = '';
      return;
    }
    var name = m.sender ? m.sender.displayName : '消息';
    var text = m.revokedAt ? '消息已撤回' : messagePreview(m);
    $('#replyText').textContent = name + '：' + String(text || '').slice(0, 80);
    strip.hidden = false;
    if (window.innerWidth > 760) focusComposerEnd();
  }

  function resizeInput() {
    var input = $('#input');
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = Math.min(160, input.scrollHeight) + 'px';
    var hasText = composerHasText();
    // 输入框里待发的表情也算内容，否则发送按钮会一直灰着
    var pendingStickers = typeof stickerPending === 'function' ? stickerPending().length : 0;
    var hasContent = hasText || S.attach.length > 0 || pendingStickers > 0;
    input.className = 'composer-input' + (hasContent ? '' : ' is-empty');
    var send = $('#sendBtn');
    if (send) send.disabled = S.uploading || !hasContent || !S.activeId;
  }

  function updateComposerHint() {
    var input = $('#input');
    if (!input) return;
    input.setAttribute('data-placeholder', window.innerWidth <= 760
      ? '输入消息…'
      : '输入消息，Enter 发送，Shift + Enter 换行');
  }

  function hideMentionPop() {
    var pop = $('#mentionPop');
    if (pop) pop.hidden = true;
  }

  function updateMentionPop() {
    var pop = $('#mentionPop');
    var input = $('#input');
    if (!pop || !input) return;
    if (!S.conv || S.conv.kind !== 'group' || !S.detail) {
      pop.hidden = true;
      return;
    }
    var pos = composerCaretOffset(input);
    var before = composerText(input).slice(0, pos);
    var match = /@([^\s@]*)$/.exec(before);
    if (!match) { pop.hidden = true; return; }

    var q = match[1].toLowerCase();
    var candidates = (S.detail.members || []).filter(function (m) {
      if (m.id === S.me.id) return false;
      return !q || m.displayName.toLowerCase().indexOf(q) >= 0 || (m.username || '').toLowerCase().indexOf(q) >= 0;
    }).slice(0, 8);
    var items = [{ displayName: '全体成员', username: 'all', all: true }].concat(candidates);
    clear(pop);
    items.forEach(function (m) {
      var btn = ce('button', '', m.displayName);
      btn.type = 'button';
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        replaceComposerRange(match.index, pos, '@' + m.displayName + ' ');
        hideMentionPop();
      });
      pop.appendChild(btn);
    });
    pop.hidden = false;
  }

  var EMOJI_LIST = [
    '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣',
    '🙂', '🙃', '😉', '😊', '😍', '🥰', '😘', '😋',
    '😜', '🤪', '🤔', '🤨', '😐', '😑', '😶', '🙄',
    '😏', '😣', '😥', '😮', '😯', '😪', '😴', '😌',
    '😔', '🤗', '🤓', '😎', '😕', '😟', '🙁', '😲',
    '😖', '😞', '😤', '😭', '😢', '😨', '😰', '😱',
    '😳', '😡', '🥺', '😷', '🤒', '🤕', '🤢', '🤮',
    '🥵', '🥶', '😵', '🤯', '🤠', '🥳', '😇', '🤫',
    '🫡', '🫠', '🥹', '🤭', '🤐', '😬', '🫢', '🫣',
    '👍', '👎', '👏', '🙏', '💪', '🤝', '👌', '✌️',
    '🤞', '🫰', '👋', '🤙', '💅', '🫶', '❤️', '🧡',
    '💛', '💚', '💙', '💜', '🖤', '🤍', '💔', '💯',
    '🔥', '✨', '🎉', '🎊', '🎁', '🌹', '🌸', '🍀',
    '🌈', '☀️', '🌙', '⭐', '☁️', '🌧️', '❄️', '⚡',
    '🐱', '🐶', '🐼', '🐷', '🦊', '🐻', '🐰', '🐯',
    '🍺', '☕', '🍰', '🍜', '🍉', '🍓', '🍕', '🍔'
  ];

  function insertAtCursor(text) {
    insertTextAtCaret(text);
    composerChanged();
  }

  var STICKER_LIST = [
    '😂', '🥰', '😎', '🤔', '😭', '😡', '👍', '👏',
    '🙏', '💪', '❤️', '🔥', '🎉', '🌹', '🍺', '☕',
    '🐱', '🐶', '🌙', '⭐', '💯', '👌', '🤝', '😴',
    '🥳', '😜', '🤗', '🫡', '🙃', '😇', '🤩', '😋',
    '🤤', '🫠', '💔', '💖', '✨', '🎁', '🍀', '🌈',
    '☀️', '🌧️', '🐼', '🐷', '🦊', '👊', '✌️', '🤞'
  ];

  // 表情已经并进表情包面板（底栏「表情」tab），这里只留插入能力
  function insertEmojiAtCursor(emoji) {
    insertAtCursor(emoji);
  }
