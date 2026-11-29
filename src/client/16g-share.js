  /* -------------------------------- 分享 / 二维码 -------------------------------- */
  /* 群二维码、个人二维码和「扫一扫加入群聊」落地页都收在这里。 */

  function qrSiteIcon() {
    var icon = String(S.icon || '');
    if (icon.indexOf('/') === 0 || icon.indexOf('data:') === 0) return icon;
    // 没有配置站点图标时用项目自带图标，保证二维码中心永远是 Murmur
    return '/icon.svg';
  }

  function downloadCanvas(canvas, name) {
    if (!canvas || !canvas.toBlob) {
      toast('这个浏览器不支持保存图片', true);
      return;
    }
    canvas.toBlob(function (blob) {
      if (!blob) { toast('图片生成失败，请重试', true); return; }
      var url = URL.createObjectURL(blob);
      var a = ce('a');
      a.href = url;
      a.download = name || 'qrcode.png';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
    }, 'image/png');
  }

  function shareLink(link, title) {
    if (navigator.share) {
      navigator.share({ title: title || 'Murmur', text: '扫码或打开链接加入', url: link })
        .catch(function () { /* 用户取消分享 */ });
      return;
    }
    copyText(link);
    toast('链接已复制，可以粘贴给好友');
  }

  /** 通用二维码弹窗：标题卡 + 二维码 + 转发/复制/保存 */
  function openQrModal(opts) {
    var body = ce('div', 'qr-body');

    var card = ce('div', 'qr-card');
    card.appendChild(avatarEl(opts.name, opts.hue, 42, '', opts.avatar || ''));
    var main = ce('div', 'qr-card-main');
    main.appendChild(ce('div', 'qr-card-name', opts.name || ''));
    var sub = ce('div', 'qr-card-sub');
    sub.appendChild(ce('span', '', opts.sub || ''));
    if (opts.copyValue) {
      var cp = ce('button', 'copy-inline');
      cp.type = 'button';
      cp.title = '复制';
      cp.appendChild(icon('i-copy'));
      cp.addEventListener('click', function () {
        copyText(opts.copyValue);
        toast('已复制');
      });
      sub.appendChild(cp);
    }
    main.appendChild(sub);
    card.appendChild(main);
    body.appendChild(card);

    var wrap = ce('div', 'qr-canvas-wrap');
    var canvas = ce('canvas', 'qr-canvas');
    wrap.appendChild(canvas);
    body.appendChild(wrap);
    body.appendChild(ce('div', 'qr-hint', opts.hint || '扫一扫二维码'));

    var actions = ce('div', 'qr-actions');
    function action(iconId, label, fn) {
      var btn = ce('button', 'qr-action');
      btn.type = 'button';
      btn.appendChild(icon(iconId));
      btn.appendChild(ce('span', '', label));
      btn.addEventListener('click', fn);
      actions.appendChild(btn);
    }
    action('i-forward', '转发', function () { shareLink(opts.link, opts.name); });
    action('i-link', '复制链接', function () {
      copyText(opts.link);
      toast('链接已复制');
    });
    action('i-download', '保存图片', function () {
      downloadCanvas(canvas, (opts.name || '名片') + '-二维码.png');
    });
    body.appendChild(actions);

    var modal = openModal({ title: opts.title || '二维码', body: body, narrow: true });
    modal.className += ' qr-modal';
    qrDraw(canvas, opts.link, {
      icon: opts.icon,
      label: opts.label,
      color: '#4d6bfe',
      size: 640
    });
    return modal;
  }

  function openGroupQr(c) {
    if (!c) return;
    var link = location.origin + '/join/' + encodeURIComponent(c.id);
    return openQrModal({
      title: '群二维码',
      name: c.title || '群聊',
      hue: hueFor(c.id),
      avatar: c.avatar || '',
      sub: '群号 ' + (c.number || '—'),
      copyValue: c.number || '',
      icon: qrSiteIcon(),
      label: 'M',
      link: link,
      hint: '扫一扫二维码，加入群聊'
    });
  }

  function openUserQr(u) {
    if (!u) return;
    var link = location.origin + '/?add=' + encodeURIComponent(u.id);
    return openQrModal({
      title: '我的二维码',
      name: u.displayName || u.username || '',
      hue: u.avatarHue || 210,
      avatar: u.avatar || '',
      sub: 'ID ' + (u.number || '—'),
      copyValue: u.number || '',
      icon: qrSiteIcon(),
      label: 'M',
      link: link,
      hint: '扫一扫二维码，加我为好友'
    });
  }

  /* ---------------------------- 扫一扫加入群聊 ---------------------------- */

  function openJoinGroup(id) {
    var body = openPanel({ title: '加入群聊', subtitle: '来自分享的群二维码', back: '/' });
    var wrap = ce('div', 'join-page');
    body.appendChild(wrap);
    wrap.appendChild(ce('div', 'list-empty', '正在读取群信息…'));

    api('/api/groups/' + encodeURIComponent(id) + '/preview').then(function (d) {
      var g = d.group;
      clear(wrap);
      var card = ce('div', 'join-card');
      card.appendChild(avatarEl(g.title, hueFor(g.id), 64, 'lg', g.avatar || ''));
      card.appendChild(ce('div', 'join-name', g.title));
      card.appendChild(ce('div', 'join-sub',
        '群号 ' + (g.number || '—') + ' · ' + g.memberCount + ' 位成员'));
      wrap.appendChild(card);

      var tipText = g.joined ? '你已经在这个群里了'
        : (g.joinMode === 'private' ? '该群不允许通过链接加入'
          : (g.joinMode === 'approval' ? '加入需要管理员验证' : '加入后即可查看群消息'));
      wrap.appendChild(ce('div', 'join-tip', tipText));

      var btn = ce('button', 'btn btn-primary join-btn', g.joined ? '进入群聊' : '加入群聊');
      if (g.joined) {
        btn.addEventListener('click', function () {
          go('/', true);
          openConv(g.id);
        });
      } else if (g.joinMode === 'private') {
        btn.disabled = true;
      } else {
        btn.addEventListener('click', function () {
          btn.disabled = true;
          btn.textContent = '正在加入…';
          api('/api/conversations/' + g.id + '/join', { method: 'POST' }).then(function (r) {
            if (r.pending) {
              btn.textContent = '已提交申请';
              toast('已提交进群申请，等待管理员通过');
              return;
            }
            toast('已加入群聊');
            go('/', true);
            loadConversations().then(function () { openConv(g.id); });
          }).catch(function (e) {
            btn.disabled = false;
            btn.textContent = '加入群聊';
            toast(e.message, true);
          });
        });
      }
      wrap.appendChild(btn);
    }).catch(function (e) {
      clear(wrap);
      wrap.appendChild(ce('div', 'list-empty', e.message || '群聊不存在'));
    });
  }
