  /* -------------------------------- 朋友圈 --------------------------------- */
  /* 版式参照微信：封面 + 自己的头像；每条动态 = 头像 + 名字 + 正文 + 九宫格；
     底部一行是时间和「··」，点赞与评论收在同一条灰底框里。 */

  function mmTime(ts) {
    if (!ts) return '';
    var now = Math.floor(Date.now() / 1000);
    var diff = now - ts;
    var d = new Date(ts * 1000);
    var n = new Date();
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + '分钟前';
    if (sameDay(d, n)) return fmtClock(ts);
    if (sameDay(d, new Date(now * 1000 - 86400000))) return '昨天' + fmtClock(ts);
    if (diff < 7 * 86400) return Math.floor(diff / 86400) + '天前';
    if (d.getFullYear() === n.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function momentAvatar(author, size) {
    return userAvatar({
      displayName: author.name,
      avatarHue: author.avatarHue,
      avatar: author.avatar
    }, size);
  }

  function gridClass(n) {
    return n === 1 ? ' n1' : (n === 2 ? ' n2' : (n === 4 ? ' n4' : ''));
  }

  var mmState = {
    list: [], before: 0, beforeId: '', done: false, loading: false,
    loadSeq: 0,
    reply: null, openId: ''
  };

  // 封面样式：图片 > 纯色 > CSS 里的默认渐变
  function coverShade(hex) {
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return hex;
    var parts = [1, 2, 3].map(function (i) {
      var v = Math.round(parseInt(m[i], 16) * 0.78);
      return ('0' + v.toString(16)).slice(-2);
    });
    return '#' + parts.join('');
  }

  function coverStyle(user) {
    if (!user) return '';
    if (user.coverImage) {
      return 'background-image:linear-gradient(rgba(0,0,0,0.14),rgba(0,0,0,0.14)),url("' +
        user.coverImage + '");background-size:cover;background-position:center;';
    }
    if (user.coverColor) {
      return 'background-image:linear-gradient(135deg,' + user.coverColor + ' 0%,' +
        coverShade(user.coverColor) + ' 100%);';
    }
    return '';
  }

  function openCoverEditor(user, coverEl) {
    var body = ce('div', 'cover-editor');
    var my = user || S.me || {};

    function applyUser(u) {
      S.me = u;
      if (coverEl) coverEl.setAttribute('style', coverStyle(u));
    }
    function saveColor(color) {
      api('/api/me/cover', { method: 'POST', body: { color: color } }).then(function (d) {
        applyUser(d.user);
        toast('封面已更新');
        closeModal();
      }).catch(function (e) { toast(e.message, true); });
    }

    body.appendChild(ce('div', 'cover-label', '纯色封面'));
    var row = ce('div', 'cover-colors');
    ['#4d6bfe', '#7c5cff', '#ff7a59', '#12a06a', '#e0483f', '#c47a00', '#2b6cb0', '#374151']
      .forEach(function (c) {
        var dot = ce('button', 'cover-dot' + ((my.coverColor || '') === c ? ' is-on' : ''));
        dot.type = 'button';
        dot.style.background = c;
        dot.title = c;
        dot.addEventListener('click', function () { saveColor(c); });
        row.appendChild(dot);
      });
    body.appendChild(row);

    var custom = ce('div', 'cover-custom');
    custom.appendChild(ce('span', '', '自定义颜色'));
    var colorInput = ce('input');
    colorInput.type = 'color';
    colorInput.value = /^#[0-9a-f]{6}$/i.test(my.coverColor || '') ? my.coverColor : '#4d6bfe';
    custom.appendChild(colorInput);
    var applyColor = ce('button', 'btn btn-sm', '应用');
    applyColor.addEventListener('click', function () { saveColor(colorInput.value); });
    custom.appendChild(applyColor);
    body.appendChild(custom);

    body.appendChild(ce('div', 'cover-label', '图片封面'));
    var fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif';
    fileInput.hidden = true;
    var pickImg = ce('button', 'btn btn-sm', '上传图片');
    pickImg.addEventListener('click', function () { fileInput.click(); });
    body.appendChild(pickImg);
    body.appendChild(fileInput);
    body.appendChild(ce('div', 'field-hint', '横图效果最好，单张不超过 6MB；上传后自动铺满封面。'));

    fileInput.addEventListener('change', function () {
      var file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      var fd = new FormData();
      fd.append('file', file);
      toast('正在上传封面…');
      fetch('/api/me/cover', {
        method: 'POST',
        headers: { 'x-mm-csrf': '1' },
        body: fd,
        credentials: 'same-origin'
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (!d.ok) throw new Error(d.error || '上传失败');
        applyUser(d.user);
        toast('封面已更新');
        closeModal();
      }).catch(function (e) { toast(e.message, true); });
    });

    var actions = ce('div', 'settings-actions');
    var reset = ce('button', 'btn btn-sm', '恢复默认');
    reset.addEventListener('click', function () {
      api('/api/me/cover', { method: 'DELETE' }).then(function (d) {
        applyUser(d.user);
        toast('封面已恢复默认');
        closeModal();
      }).catch(function (e) { toast(e.message, true); });
    });
    actions.appendChild(reset);
    body.appendChild(actions);

    openModal({ title: '朋友圈封面', body: body, narrow: true });
  }

  function openMoments() {
    var me = S.me || {};
    var body = openPanel({
      title: '朋友圈',
      subtitle: '和好友分享生活',
      actions: [{ icon: 'i-refresh', title: '刷新', onClick: function () { mmLoad(true); } }]
    });
    var scroller = ce('div', 'mmx');
    // 封面通栏；昵称在封面右下，头像压在封面下沿，和内容列右对齐
    var cover = ce('div', 'mmx-cover');
    cover.setAttribute('style', coverStyle(me));
    var coverEdit = ce('button', 'mmx-cover-edit');
    coverEdit.type = 'button';
    coverEdit.title = '更换封面';
    coverEdit.setAttribute('aria-label', '更换封面');
    coverEdit.appendChild(icon('i-camera'));
    coverEdit.addEventListener('click', function (e) {
      e.stopPropagation();
      openCoverEditor(S.me, cover);
    });
    cover.appendChild(coverEdit);
    var coverInner = ce('div', 'mmx-cover-inner');
    coverInner.appendChild(ce('span', 'mmx-me-name', me.displayName || ''));
    var meAv = ce('div', 'mmx-me-avatar');
    meAv.appendChild(userAvatar(me, 62));
    coverInner.appendChild(meAv);
    cover.appendChild(coverInner);
    scroller.appendChild(cover);
    var inner = ce('div', 'mmx-inner');

    // 快捷发表：头像 + 「这一刻的想法…」+ 相机
    var quick = ce('div', 'mmx-quick');
    quick.appendChild(userAvatar(me, 38));
    var think = ce('button', 'mmx-think', '这一刻的想法…');
    think.addEventListener('click', function () { go('/moments/new'); });
    var cam = ce('button', 'mmx-cam');
    cam.title = '发一张图片';
    cam.appendChild(icon('i-camera'));
    cam.addEventListener('click', function () { go('/moments/new'); });
    quick.appendChild(think);
    quick.appendChild(cam);
    inner.appendChild(quick);

    var feed = ce('div', 'mmx-feed');
    inner.appendChild(feed);
    scroller.appendChild(inner);
    body.appendChild(scroller);

    // 评论输入条：点「评论」或点某条评论时出现在面板底部
    var bar = ce('div', 'mmx-bar');
    var replyHint = ce('span', 'mmx-bar-hint');
    var input = ce('input', 'mmx-bar-input');
    input.maxLength = 500;
    var send = ce('button', 'btn btn-sm btn-primary', '发送');
    var cancel = ce('button', 'mmx-bar-cancel', '取消');
    bar.appendChild(replyHint);
    bar.appendChild(input);
    bar.appendChild(send);
    bar.appendChild(cancel);
    S.panel.el.appendChild(bar);

    function closeBar() {
      bar.classList.remove('is-on');
      replyHint.textContent = '';
      input.value = '';
      mmState.reply = null;
    }
    function openBar(reply) {
      mmState.reply = reply || { momentId: '', to: '', name: '' };
      replyHint.textContent = reply && reply.name ? '回复 ' + reply.name + '：' : '';
      input.placeholder = reply && reply.name ? '' : '评论';
      bar.classList.add('is-on');
      setTimeout(function () { input.focus(); }, 30);
    }
    cancel.addEventListener('click', closeBar);
    function submit() {
      var text = input.value.trim();
      var r = mmState.reply;
      if (!text || !r || !r.momentId) return;
      send.disabled = true;
      api('/api/moments/' + r.momentId + '/comments', {
        method: 'POST',
        body: { body: text, replyTo: r.to || '' }
      }).then(function (d) {
        send.disabled = false;
        closeBar();
        // 服务端直接返回这条动态的最新状态，原地替换即可，不再拉整页
        mmApplyMoment(d.moment);
      }).catch(function (e) {
        send.disabled = false;
        toast(e.message, true);
      });
    }
    send.addEventListener('click', submit);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      if (e.key === 'Escape') { e.stopPropagation(); closeBar(); }
    });

    mmState.scroller = scroller;
    mmState.feed = feed;
    mmState.openBar = openBar;
    mmState.closeBar = closeBar;

    // 点空白处收起「··」弹出的操作条
    scroller.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('.mom-more-wrap')) return;
      mmState.openId = '';
      Array.prototype.forEach.call(feed.querySelectorAll('.mom-more-wrap.is-open'), function (n) {
        n.classList.remove('is-open');
      });
    });
    scroller.addEventListener('scroll', function () {
      if (scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 200) mmLoad(false);
    }, { passive: true });

    clearMomentDot();
    mmLoad(true);
  }

  function mmEmpty(text) {
    var box = ce('div', 'mmx-empty');
    box.appendChild(icon('i-moments'));
    box.appendChild(ce('div', '', text));
    return box;
  }

  /** 用服务端返回的最新数据原地替换一条动态（不整页重排，也不触发进入动画） */
  function mmApplyMoment(m) {
    if (!m || !m.id) return;
    var idx = -1;
    mmState.list.forEach(function (x, i) { if (x.id === m.id) idx = i; });
    if (idx >= 0) mmState.list[idx] = m;
    var node = mmState.feed && mmState.feed.querySelector('.mom[data-id="' + m.id + '"]');
    if (node && node.parentNode) node.parentNode.replaceChild(mmCard(m, false), node);
  }

  function mmLoad(reset) {
    // 上拉加载防抖；刷新永远允许，并让在途的旧请求作废
    if (!reset && (mmState.loading || mmState.done)) return;
    var seq = (mmState.loadSeq || 0) + 1;
    mmState.loadSeq = seq;
    mmState.loading = true;
    var url = '/api/moments?limit=15';
    if (!reset && mmState.before) {
      url += '&before=' + mmState.before;
      if (mmState.beforeId) url += '&beforeId=' + encodeURIComponent(mmState.beforeId);
    }
    api(url).then(function (d) {
      if (seq !== mmState.loadSeq) return;
      var items = d.moments || [];
      if (reset) {
        mmState.list = [];
        mmState.before = 0;
        mmState.beforeId = '';
        mmState.done = false;
        clear(mmState.feed);
        mmState.scroller.scrollTop = 0;
      }
      var seen = {};
      mmState.list.forEach(function (m) { seen[m.id] = 1; });
      var added = 0;
      items.forEach(function (m) {
        if (!m || !m.id || seen[m.id]) return;
        seen[m.id] = 1;
        added++;
        mmState.list.push(m);
        mmState.feed.appendChild(mmCard(m, true));
      });
      if (!items.length && reset && !mmState.list.length) {
        mmState.feed.appendChild(mmEmpty('还没有动态，写下这一刻的想法吧'));
      }
      if (items.length) {
        var last = items[items.length - 1];
        mmState.before = last.createdAt;
        mmState.beforeId = last.id || '';
      }
      if (!d.hasMore) {
        mmState.done = true;
        if (mmState.list.length) mmState.feed.appendChild(ce('div', 'mmx-end', '— 到底了 —'));
      } else if (!reset && items.length && !added) {
        // 极端情况下服务端返回了重复的一页：直接停住，避免滚动加载死循环
        mmState.done = true;
      }
      if (reset) markMomentsSeen(d.now, items);
      mmState.loading = false;
      return added;
    }).catch(function (e) {
      if (seq !== mmState.loadSeq) return;
      mmState.loading = false;
      toast(e.message, true);
    });
  }

  function mmHeartFly(anchor) {
    if (!anchor || !anchor.parentNode) return;
    var r = anchor.getBoundingClientRect();
    var h = ce('span', 'mm-heartfly', '♥');
    h.style.left = (r.left + r.width / 2 - 10) + 'px';
    h.style.top = (r.top - 4) + 'px';
    document.body.appendChild(h);
    setTimeout(function () {
      if (h.parentNode) h.parentNode.removeChild(h);
    }, 900);
  }

  function mmCard(m, animate) {
    var box = ce('div', 'mom' + (animate ? ' is-new' : ''));
    box.setAttribute('data-id', m.id);

    var avatarWrap = ce('div', 'mom-avatar');
    var av = momentAvatar(m.author, 42);
    av.style.cursor = 'pointer';
    av.title = '查看资料';
    av.addEventListener('click', function () { openUserProfile(m.author.id); });
    avatarWrap.appendChild(av);
    box.appendChild(avatarWrap);

    var main = ce('div', 'mom-main');
    var name = ce('button', 'mom-name', m.author.name);
    name.type = 'button';
    name.addEventListener('click', function () { openUserProfile(m.author.id); });
    main.appendChild(name);

    // 正文：太长先折叠，点「全文」展开
    if (m.body) {
      var text = ce('div', 'mom-text');
      text.appendChild(document.createTextNode(m.body));
      var needFold = m.body.length > 96 || (m.body.split('\n').length > 6);
      if (needFold) {
        text.classList.add('is-fold');
        var toggle = ce('span', 'mom-toggle', '全文');
        toggle.addEventListener('click', function () {
          text.classList.toggle('is-fold');
          toggle.textContent = text.classList.contains('is-fold') ? '全文' : '收起';
        });
        text.appendChild(toggle);
      }
      main.appendChild(text);
    }

    // 图片：单图保持原比例，多图方形九宫格
    if (m.images && m.images.length) {
      var grid = ce('div', 'mom-grid' + gridClass(m.images.length));
      m.images.forEach(function (md) {
        var img = ce('img');
        img.src = '/api/media/' + md.id;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        if (m.images.length === 1 && md.width && md.height) {
          img.style.aspectRatio = md.width + ' / ' + md.height;
        }
        img.addEventListener('click', function () {
          openViewerList(imageViewerList(m.images.map(function (x) { return x.id; })),
            m.images.indexOf(md));
        });
        grid.appendChild(img);
      });
      main.appendChild(grid);
    }

    // 底部：时间 + 「··」
    var foot = ce('div', 'mom-foot');
    foot.appendChild(ce('span', 'mom-time', mmTime(m.createdAt)));
    var moreWrap = ce('div', 'mom-more-wrap');
    var more = ce('button', 'mom-more');
    more.appendChild(ce('span', '', '•••'));
    more.title = '点赞 / 评论';
    more.addEventListener('click', function (e) {
      e.stopPropagation();
      var willOpen = !moreWrap.classList.contains('is-open');
      Array.prototype.forEach.call(mmState.feed.querySelectorAll('.mom-more-wrap.is-open'), function (n) {
        n.classList.remove('is-open');
      });
      moreWrap.classList.toggle('is-open', willOpen);
      mmState.openId = willOpen ? m.id : '';
    });
    moreWrap.appendChild(more);

    var acts = ce('div', 'mom-acts');
    var like = ce('button', 'mom-act');
    like.appendChild(icon(m.liked ? 'i-heart-solid' : 'i-heart'));
    like.appendChild(ce('span', '', m.liked ? '取消' : '赞'));
    like.addEventListener('click', function (e) {
      e.stopPropagation();
      var was = !!m.liked;
      // 先本地翻转，点赞手感跟着手指走；服务端返回后再用最新数据校准
      m.liked = !was;
      if (m.liked) {
        m.likes = m.likes || [];
        if (!m.likes.some(function (x) { return x.userId === S.me.id; })) {
          m.likes.push({ userId: S.me.id, name: '我' });
        }
        mmHeartFly(like);
      } else {
        m.likes = (m.likes || []).filter(function (x) { return x.userId !== S.me.id; });
      }
      mmApplyMoment(m);
      api('/api/moments/' + m.id + '/like', { method: 'POST', body: {} }).then(function (d) {
        if (d.moment) mmApplyMoment(d.moment);
      }).catch(function (err) {
        m.liked = was;
        if (was) {
          m.likes = m.likes || [];
          if (!m.likes.some(function (x) { return x.userId === S.me.id; })) {
            m.likes.push({ userId: S.me.id, name: '我' });
          }
        } else {
          m.likes = (m.likes || []).filter(function (x) { return x.userId !== S.me.id; });
        }
        mmApplyMoment(m);
        toast(err.message, true);
      });
    });
    acts.appendChild(like);

    var cmt = ce('button', 'mom-act');
    cmt.appendChild(icon('i-comment'));
    cmt.appendChild(ce('span', '', '评论'));
    cmt.addEventListener('click', function (e) {
      e.stopPropagation();
      moreWrap.classList.remove('is-open');
      mmState.openBar({ momentId: m.id, to: '', name: '' });
    });
    acts.appendChild(cmt);

    if (m.mine) {
      var del = ce('button', 'mom-act is-danger');
      del.appendChild(icon('i-trash'));
      del.appendChild(ce('span', '', '删除'));
      del.addEventListener('click', function (e) {
        e.stopPropagation();
        uiConfirm({ message: '删除这条朋友圈？', okText: '删除' }).then(function (ok) {
          if (!ok) return;
          api('/api/moments/' + m.id, { method: 'DELETE' }).then(function () {
            toast('已删除');
            mmState.list = mmState.list.filter(function (x) { return x.id !== m.id; });
            var node = mmState.feed.querySelector('.mom[data-id="' + m.id + '"]');
            if (node && node.parentNode) node.parentNode.removeChild(node);
            if (!mmState.list.length) mmState.feed.appendChild(mmEmpty('还没有动态，写下这一刻的想法吧'));
          }).catch(function (err) { toast(err.message, true); });
        });
      });
      acts.appendChild(del);
    }
    moreWrap.appendChild(acts);
    foot.appendChild(moreWrap);
    main.appendChild(foot);

    // 点赞 + 评论：同一条灰底框
    var hasLikes = m.likes && m.likes.length;
    var hasComments = m.comments && m.comments.length;
    if (hasLikes || hasComments) {
      var boxGray = ce('div', 'mom-box');
      if (hasLikes) {
        var likes = ce('div', 'mom-likes');
        var heart = icon('i-heart-solid');
        heart.classList.add('is-heart');
        likes.appendChild(heart);
        m.likes.forEach(function (x, i) {
          var a = ce('button', 'mom-link', x.name || '好友');
          a.type = 'button';
          if (x.userId === S.me.id) a.classList.add('is-me');
          a.addEventListener('click', function (e) {
            e.preventDefault();
            if (x.userId !== S.me.id) openUserProfile(x.userId);
          });
          likes.appendChild(a);
          if (i < m.likes.length - 1) likes.appendChild(document.createTextNode('，'));
        });
        boxGray.appendChild(likes);
      }
      if (hasComments) {
        var clist = ce('div', 'mom-clist');
        m.comments.forEach(function (c) {
          var row = ce('div', 'mom-citem');
          var b = ce('button', 'mom-link', c.name || '用户');
          b.type = 'button';
          b.addEventListener('click', function (e) {
            e.preventDefault();
            if (c.userId !== S.me.id) openUserProfile(c.userId);
          });
          row.appendChild(b);
          if (c.replyToName) {
            row.appendChild(document.createTextNode(' 回复 '));
            var b2 = ce('button', 'mom-link', c.replyToName);
            b2.type = 'button';
            b2.addEventListener('click', function (e) {
              e.preventDefault();
              if (c.replyTo !== S.me.id) openUserProfile(c.replyTo);
            });
            row.appendChild(b2);
          }
          row.appendChild(document.createTextNode('：' + c.body));
          if (c.userId === S.me.id || m.mine) {
            var delc = ce('button', 'mom-cdel', '删除');
            delc.title = '删除这条评论';
            delc.addEventListener('click', function (e) {
              e.stopPropagation();
              api('/api/moments/comments/' + c.id, { method: 'DELETE' })
                .then(function (d) { mmApplyMoment(d.moment); })
                .catch(function (err) { toast(err.message, true); });
            });
            row.appendChild(delc);
          }
          // 点评论 = 回复这个人
          row.addEventListener('click', function () {
            mmState.openBar({ momentId: m.id, to: c.userId, name: c.name || '' });
          });
          clist.appendChild(row);
        });
        boxGray.appendChild(clist);
      }
      main.appendChild(boxGray);
    }

    box.appendChild(main);
    return box;
  }

  /* 发表：整页界面（文字 + 最多 9 张图，图片先传再发） */
  function openMomentComposer(onDone, pickImage) {
    var me = S.me || {};
    var draft = { files: [], urls: [] };
    var publishBtn = ce('button', 'btn btn-sm btn-primary', '发表');
    var body = openPanel({
      title: '发表动态',
      subtitle: '只有你的好友能看到',
      headRight: publishBtn,
      back: '/moments'
    });

    var wrap = ce('div', 'mmcompose');
    var inner = ce('div', 'mmcompose-inner');
    wrap.appendChild(inner);
    body.appendChild(wrap);

    var author = ce('div', 'mmcompose-author');
    author.appendChild(userAvatar(me, 40));
    author.appendChild(ce('span', '', me.displayName || ''));
    inner.appendChild(author);

    var area = ce('textarea', 'mmcompose-text');
    area.placeholder = '这一刻的想法…';
    area.maxLength = 2000;
    inner.appendChild(area);

    var thumbs = ce('div', 'mm-pick-thumbs');
    var picker = ce('button', 'mm-pick');
    picker.appendChild(icon('i-camera'));
    picker.appendChild(ce('span', '', '图片'));
    thumbs.appendChild(picker);
    inner.appendChild(thumbs);

    var fileInput = ce('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/png,image/jpeg,image/gif,image/webp';
    fileInput.multiple = true;
    fileInput.hidden = true;
    inner.appendChild(fileInput);

    var tip = ce('div', 'mmcompose-tip', '最多 9 张图片');
    inner.appendChild(tip);

    function updateComposeState() {
      picker.hidden = draft.files.length >= 9;
      tip.textContent = draft.files.length
        ? ('已选 ' + draft.files.length + '/9 张')
        : '最多 9 张图片';
      publishBtn.disabled = !draft.files.length && !area.value.trim();
    }

    function renderThumbs() {
      Array.prototype.slice.call(thumbs.querySelectorAll('.mm-pick-thumb')).forEach(function (n) {
        thumbs.removeChild(n);
      });
      draft.urls.forEach(function (url, i) {
        var cell = ce('div', 'mm-pick-thumb');
        var img = ce('img');
        img.src = url;
        img.alt = '';
        cell.appendChild(img);
        var x = ce('button', 'mm-pick-x', '×');
        x.title = '移除';
        x.addEventListener('click', function () {
          URL.revokeObjectURL(url);
          draft.files.splice(i, 1);
          draft.urls.splice(i, 1);
          renderThumbs();
        });
        cell.appendChild(x);
        thumbs.insertBefore(cell, picker);
      });
      updateComposeState();
    }

    picker.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      var files = fileInput.files ? Array.prototype.slice.call(fileInput.files) : [];
      fileInput.value = '';
      files.forEach(function (file) {
        if (draft.files.length >= 9) { toast('最多 9 张图片'); return; }
        if (file.size > 10 * 1024 * 1024) { toast('单张图片不能超过 10MB', true); return; }
        draft.files.push(file);
        draft.urls.push(URL.createObjectURL(file));
      });
      renderThumbs();
    });
    area.addEventListener('input', updateComposeState);
    renderThumbs();

    publishBtn.addEventListener('click', function () {
      var text = area.value.replace(/\s+$/, '');
      if (!text && !draft.files.length) { toast('写点什么或选张图片', true); return; }
      publishBtn.disabled = true;
      publishBtn.textContent = '发表中…';
      var ids = [];
      var chain = Promise.resolve();
      draft.files.forEach(function (file) {
        chain = chain.then(function () {
          // 复用聊天图片的压缩逻辑：朋友圈图片也压到 1600px，减少上传体积与列表解码卡顿
          return new Promise(function (resolve, reject) {
            compressImage(file, function (ready, w, h) {
              var fd = new FormData();
              fd.append('file', ready);
              fd.append('width', String(w || 0));
              fd.append('height', String(h || 0));
              fetch('/api/moments/upload', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'x-mm-csrf': '1' },
                body: fd
              }).then(function (res) {
                return res.json().catch(function () { return {}; }).then(function (d) {
                  if (!res.ok || !d.ok) throw new Error(d.error || '图片上传失败');
                  ids.push(d.media.id);
                  resolve();
                });
              }).catch(reject);
            });
          });
        });
      });
      chain.then(function () {
        return api('/api/moments', { method: 'POST', body: { body: text, mediaIds: ids } });
      }).then(function () {
        draft.urls.forEach(function (url) { URL.revokeObjectURL(url); });
        toast('已发表');
        go('/moments', true);
        if (onDone) onDone(true);
      }).catch(function (e) {
        publishBtn.disabled = false;
        publishBtn.textContent = '发表';
        toast(e.message, true);
      });
    });

    setTimeout(function () {
      if (pickImage) fileInput.click();
      else area.focus();
    }, 80);
  }

  /* 朋友圈小红点：记住「看到过的最新动态」并存在本机。
     以前只记在内存里，刷新后归零，所有好友动态都会被重新当成未读。 */
  function momentSeenKey() {
    return 'murmur:moments:' + (S.me ? S.me.id : 'guest');
  }

  function loadMomentSeen() {
    try {
      var v = parseInt(localStorage.getItem(momentSeenKey()), 10);
      S.momentSeenAt = isNaN(v) || v < 0 ? 0 : v;
    } catch (e) {
      S.momentSeenAt = 0;
    }
  }

  function markMomentsSeen(serverNow, items) {
    var newest = 0;
    (items || []).forEach(function (m) {
      if (m && m.createdAt > newest) newest = m.createdAt;
    });
    // 优先用服务端时间，手机时钟不准也不会误亮或漏亮
    var ts = Math.max(newest, serverNow || 0);
    if (!ts) return;
    S.momentSeenAt = Math.max(S.momentSeenAt || 0, ts);
    try { localStorage.setItem(momentSeenKey(), String(S.momentSeenAt)); } catch (e) { /* 忽略 */ }
    var dot = $('#momentsDot');
    if (dot) dot.hidden = true;
  }

  function clearMomentDot() {
    var dot = $('#momentsDot');
    if (dot) dot.hidden = true;
  }
