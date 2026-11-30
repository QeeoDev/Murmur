  /* ------------------------------- 实时通道 -------------------------------- */

  function connectWS(convId) {
    closeWS();
    if (!convId || !window.WebSocket) {
      S.wsOpen = false;
      return;
    }
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    var url = proto + '//' + location.host + '/api/ws?conv=' + encodeURIComponent(convId);
    var ws;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      S.wsOpen = false;
      return;
    }
    S.ws = ws;

    ws.onopen = function () {
      if (S.ws !== ws) return;
      S.wsOpen = true;
      S.wsFail = 0;
      clearInterval(S.hbTimer);
      S.hbTimer = setInterval(function () {
        if (ws.readyState === 1) {
          try { ws.send(JSON.stringify({ t: 'ping' })); } catch (e) { /* 忽略 */ }
        }
      }, 25000);
    };

    ws.onmessage = function (event) {
      if (S.ws !== ws) return;
      var data;
      try { data = JSON.parse(event.data); } catch (e) { return; }
      handleRealtime(data);
    };

    ws.onclose = function () {
      if (S.ws !== ws) return;
      S.wsOpen = false;
      clearInterval(S.hbTimer);
      S.ws = null;
      if (!S.activeId) return;
      S.wsFail++;
      var delay = Math.min(15000, 1000 * Math.pow(2, Math.min(4, S.wsFail)));
      clearTimeout(S.wsTimer);
      S.wsTimer = setTimeout(function () {
        if (S.activeId) connectWS(S.activeId);
      }, delay);
    };

    ws.onerror = function () {
      try { ws.close(); } catch (e) { /* 忽略 */ }
    };
  }

  function closeWS() {
    clearTimeout(S.wsTimer);
    clearInterval(S.hbTimer);
    if (S.ws) {
      var ws = S.ws;
      S.ws = null;
      S.wsOpen = false;
      try { ws.close(); } catch (e) { /* 忽略 */ }
    }
  }

  function stopRealtime() {
    closeWS();
    clearInterval(S.pollTimer);
    clearInterval(S.convTimer);
    clearInterval(S.friendTimer);
  }

  function handleRealtime(d) {
    if (!d || !d.t) return;
    if (d.t === 'msg') {
      if (S.hidden[d.m.id]) return;
      // 拍一拍是系统消息：即使不在当前会话，也要给被拍的人一个提示
      var pokeForMe = isPokeToMe(d.m);
      if (pokeForMe) handlePokeNotice(d.m);
      if (viewingConv(d.m.conversationId)) {
        receiveMessage(d.m);
      } else if (!pokeForMe) {
        // 拍我别再走普通新消息通知，避免同一次拍一拍卖弹两条
        notifyMessage(d.m);
      }
      updateConvFromMessage(d.m);
      if (d.m.kind !== 'system') {
        var sparkConv = findConv(d.m.conversationId);
        if (sparkConv && sparkConv.kind === 'dm') refreshSpark(d.m.conversationId, 900);
      }
    } else if (d.t === 'typing') {
      if (d.u === S.me.id) return;
      S.typing[d.u] = Date.now();
      renderHeader();
      setTimeout(function () {
        if (Date.now() - (S.typing[d.u] || 0) > 3800) renderHeader();
      }, 4000);
    } else if (d.t === 'read') {
      S.reads[d.u] = d.seq;
      renderReadState();
    } else if (d.t === 'presence') {
      // 会话级 presence 只能证明「在线」：下线交给好友轮询判断，
      // 否则用户只是关掉这个会话的 WS 就会被误判为离线。
      var was = S.friendPresence[d.u];
      if (d.on) S.friendPresence[d.u] = 1;
      else if (was === undefined) S.friendPresence[d.u] = 0;
      var friend = friendById(d.u);
      if (friend && d.on) friend.online = true;
      if (d.on && was === 0 && friend) notifyFriendOnline(friend);
      renderHeader();
      if (S.tab === 'contacts') renderContacts();
      if (S.tab === 'chats') renderConvs();
    } else if (d.t === 'revoke') {
      applyRevoke(d.id);
    } else if (d.t === 'edit') {
      applyEditMessage(d);
    } else if (d.t === 'react') {
      applyReaction(d);
    } else if (d.t === 'mark') {
      applyMark(d);
    } else if (d.t === 'members') {
      if (S.activeId) loadConversation(S.activeId);
    } else if (d.t === 'dissolved') {
      S.convs = S.convs.filter(function (c) { return c.id !== d.id; });
      if (S.activeId === d.id) {
        S.activeId = '';
        S.conv = null;
        S.detail = null;
        $('#chatHead').hidden = true;
        $('#msgScroll').hidden = true;
        $('#composer').hidden = true;
        $('#chatEmpty').hidden = false;
        document.body.classList.remove('chat-open');
      }
      renderConvs();
      renderRailDot();
      toast('群聊已被群主解散');
    }
  }

  function applyRevoke(id) {
    for (var i = 0; i < S.msgs.length; i++) {
      var m = S.msgs[i];
      if (m.id !== id) continue;
      // 撤回前把正文记下来，「重新编辑」能把内容放回输入框
      rememberRevokedBody(m.id, m.body);
      m.revokedAt = Math.floor(Date.now() / 1000);
      m.body = '';
      m.media = null;
      var node = document.querySelector('.msg[data-id="' + id + '"]');
      if (node && node.parentNode) {
        var replacement = msgNode(m);
        node.parentNode.replaceChild(replacement, node);
      }
      // 引用了这条消息的其他消息：引用里要变成「该消息已撤回」
      S.msgs.forEach(function (other) {
        if (!other || !other.id || other.replyTo !== id) return;
        if (other.revokedAt) return;
        var on = document.querySelector('.msg[data-id="' + other.id + '"]');
        if (on && on.parentNode) on.parentNode.replaceChild(msgNode(other), on);
      });
      var c = findConv(m.conversationId);
      if (c && c.lastSeq === m.seq) {
        c.lastPreview = '消息已撤回';
        c.lastKind = 'system';
        renderConvs();
      }
      break;
    }
    renderReadState();
  }

  function applyReaction(d) {
    for (var i = 0; i < S.msgs.length; i++) {
      var m = S.msgs[i];
      if (m.id !== d.id) continue;
      var list = m.reactions || [];
      if (d.add) {
        var exists = false;
        for (var j = 0; j < list.length; j++) {
          if (list[j].emoji === d.e && list[j].userId === d.u) exists = true;
        }
        if (!exists) list.push({ emoji: d.e, userId: d.u });
      } else {
        list = list.filter(function (r) { return !(r.emoji === d.e && r.userId === d.u); });
      }
      m.reactions = list;
      var node = document.querySelector('.msg[data-id="' + d.id + '"]');
      if (node) {
        var old = node.querySelector('.reactions');
        if (old) node.querySelector('.msg-main').replaceChild(reactionsEl(m), old);
      }
      break;
    }
  }

  /** 精华状态变更：本地立刻改标记并重绘那条消息 */
  function applyMark(d) {
    if (!d || !d.id || d.kind !== 'essence') return;
    for (var i = 0; i < S.msgs.length; i++) {
      var m = S.msgs[i];
      if (m.id !== d.id) continue;
      m.essence = !!d.on;
      m.essenceBy = d.on ? (d.by || '') : '';
      var node = document.querySelector('.msg[data-id="' + d.id + '"]');
      if (node && node.parentNode) node.parentNode.replaceChild(msgNode(m), node);
      renderReadState();
      break;
    }
  }

  function startLoops() {
    clearInterval(S.pollTimer);
    clearInterval(S.convTimer);
    clearInterval(S.clockTimer);
    clearInterval(S.friendTimer);

    S.pollTimer = setInterval(function () {
      if (!S.activeId || document.hidden || !viewingConv(S.activeId)) return;
      if (S.wsOpen) return;
      api('/api/conversations/' + S.activeId + '/messages?after=' + (S.lastSeq || 0))
        .then(function (d) {
          (d.messages || []).forEach(function (m) { receiveMessage(m); });
        })
        .catch(function () { /* 静默 */ });
    }, 4000);

    S.convTimer = setInterval(function () {
      if (document.hidden || !S.me) return;
      refreshConversations();
    }, 8000);

    S.clockTimer = setInterval(renderHeader, 30000);

    // 好友申请没有实时通道，轮询一下：新申请要弹通知 + 联系人红点
    S.friendTimer = setInterval(function () {
      if (document.hidden || !S.me) return;
      loadFriends();
    }, 30000);
  }

  function sendTyping() {
    if (!S.activeId) return;
    var now = Date.now();
    if (now - S.typingSentAt < 2600) return;
    S.typingSentAt = now;
    api('/api/conversations/' + S.activeId + '/typing', { method: 'POST' }).catch(function () { /* 静默 */ });
  }

