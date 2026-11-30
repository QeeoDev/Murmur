  /* -------------------------------- 弹层 ---------------------------------- */

  function closeModal() {
    if (!S.modal) return;
    var modal = S.modal;
    S.modal = null;
    if (modal.mask && modal.mask.parentNode) modal.mask.parentNode.removeChild(modal.mask);
    if (modal.onClose) modal.onClose();
  }

  function openModal(opts) {
    closeModal();
    var mask = ce('div', 'mask');
    var modal = ce('div', 'modal' + (opts.wide ? ' wide' : '') + (opts.narrow ? ' narrow' : ''));

    var head = ce('div', 'modal-head');
    head.appendChild(ce('h3', '', opts.title || ''));
    var close = ce('button', 'icon-btn');
    close.appendChild(icon('i-close'));
    close.addEventListener('click', closeModal);
    head.appendChild(close);
    modal.appendChild(head);

    var body = ce('div', 'modal-body');
    if (opts.body) body.appendChild(opts.body);
    modal.appendChild(body);

    if (opts.actions && opts.actions.length) {
      var foot = ce('div', 'modal-foot');
      foot.appendChild(ce('div', 'grow'));
      opts.actions.forEach(function (a) {
        var btn = ce('button', 'btn' + (a.primary ? ' btn-primary' : '') + (a.danger ? ' btn-danger' : ''), a.label);
        if (a.disabled) btn.disabled = true;
        btn.addEventListener('click', function () { a.onClick(btn); });
        foot.appendChild(btn);
      });
      modal.appendChild(foot);
    }

    mask.appendChild(modal);
    $('#modalRoot').appendChild(mask);
    mask.addEventListener('click', function (e) {
      if (e.target === mask) closeModal();
    });
    S.modal = { mask: mask, onClose: opts.onClose };
    if (opts.onOpen) opts.onOpen(modal);
    return modal;
  }

  /**
   * 自研确认框：替代 window.confirm，样式跟应用一致。
   * uiConfirm({ message, title, okText, cancelText }) -> Promise<boolean>
   */
  function uiConfirm(opts) {
    var options = opts || {};
    return new Promise(function (resolve) {
      var settled = false;
      function done(ok) {
        if (settled) return;
        settled = true;
        resolve(!!ok);
      }
      var body = ce('div', 'confirm-body');
      body.appendChild(ce('div', 'confirm-text', options.message || '确定要继续吗？'));
      var modal = openModal({
        title: options.title || '提示',
        body: body,
        narrow: true,
        onClose: function () { done(false); },
        actions: [
          {
            label: options.cancelText || '取消',
            onClick: function () { done(false); closeModal(); }
          },
          {
            label: options.okText || '确定',
            primary: !options.danger,
            danger: !!options.danger,
            onClick: function () { done(true); closeModal(); }
          }
        ]
      });
      modal.className = 'modal confirm-modal';
      // 回车 = 确定，Esc = 取消（openModal 的关闭按钮也走 onClose）
      modal.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        done(true);
        closeModal();
      });
      var okBtn = modal.querySelector('.modal-foot .btn-primary, .modal-foot .btn-danger');
      if (okBtn) {
        setTimeout(function () {
          try { okBtn.focus(); } catch (e) { /* 忽略 */ }
        }, 30);
      }
    });
  }

  function birthdayLabel(birthday) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthday || ''));
    if (!m) return '';
    var age = discoverAge(birthday);
    return Number(m[2]) + '月' + Number(m[3]) + '日' + (age ? ' · ' + age : '');
  }

  function openUserProfile(uid) {
    if (!uid) return;
    if (uid === S.me.id) {
      openSettings('profile');
      return;
    }
    api('/api/users/' + uid).then(function (d) {
      var u = d.user;
      var online = u.online === true || S.friendPresence[u.id] === 1 ||
        Math.floor(Date.now() / 1000) - (u.lastSeenAt || 0) < 120;
      var body = ce('div', 'user-card');
      var head = ce('div', 'user-card-head');
      head.appendChild(presenceAvatar({
        displayName: u.displayName,
        avatarHue: u.avatarHue,
        avatar: u.avatar || '',
        online: online
      }, 72, 'lg'));
      var info = ce('div', 'user-card-info');
      info.appendChild(ce('div', 'user-card-name', u.displayName));
      info.appendChild(ce('div', 'user-card-id', 'ID ' + (u.number || '—') + ' · @' + u.username));
      info.appendChild(ce('div', 'user-card-status' + (online ? ' is-online' : ''),
        online ? '在线' : fmtLastSeen(u.lastSeenAt)));
      var userStatus = statusLabel(u);
      if (userStatus) info.appendChild(ce('div', 'user-card-statusline', userStatus));
      head.appendChild(info);
      body.appendChild(head);

      if (u.bio) body.appendChild(ce('div', 'user-card-bio', u.bio));
      var meta = ce('div', 'user-card-meta');
      if (u.gender) {
        meta.appendChild(ce('span', '', u.gender === 'male' ? '男' : (u.gender === 'female' ? '女' : u.gender)));
      }
      if (u.location) meta.appendChild(ce('span', '', u.location));
      if (u.birthday) {
        var bLabel = birthdayLabel(u.birthday);
        if (bLabel) meta.appendChild(ce('span', '', '生日 ' + bLabel));
      }
      if (meta.children.length) body.appendChild(meta);

      var actions = ce('div', 'user-card-actions');
      var rel = u.relation || 'none';

      function actBtn(label, primary, fn, danger) {
        var btn = ce('button', 'btn' + (primary ? ' btn-primary' : '') + (danger ? ' btn-danger' : ''), label);
        btn.addEventListener('click', fn);
        actions.appendChild(btn);
        return btn;
      }

      if (rel === 'friend') {
        actBtn('发消息', true, function () { closeModal(); startDM(u.id); });
        actBtn('删除好友', false, function () {
          closeModal();
          friendAction(u.id, 'delete');
        });
      } else if (rel === 'outgoing') {
        var pendingBtn = actBtn('好友申请已发送', false, function () {});
        pendingBtn.disabled = true;
      } else if (rel === 'incoming') {
        actBtn('同意好友申请', true, function () {
          closeModal();
          friendAction(u.id, 'accept');
        });
        actBtn('拒绝', false, function () {
          closeModal();
          friendAction(u.id, 'reject');
        });
      } else if (rel === 'blocked') {
        actBtn('解除拉黑', false, function () {
          api('/api/blocks/' + encodeURIComponent(u.id), { method: 'DELETE' })
            .then(function () { closeModal(); toast('已解除拉黑'); })
            .catch(function (e) { toast(e.message, true); });
        });
      } else {
        actBtn('加好友', true, function () { closeModal(); addFriend(u); });
      }

      if (rel !== 'blocked') {
        actBtn('分享名片', false, function () {
          closeModal();
          openCardSharePicker(u);
        });
        actBtn('拉黑', false, function () {
          uiConfirm({ message: '拉黑后你们将无法互相发送私聊消息，确定吗？', okText: '拉黑' })
            .then(function (ok) {
              if (!ok) return;
              api('/api/blocks/' + encodeURIComponent(u.id), { method: 'POST' })
                .then(function () { closeModal(); toast('已拉黑'); loadFriends(); })
                .catch(function (e) { toast(e.message, true); });
            });
        });
      }
      body.appendChild(actions);

      openModal({ title: '', body: body, narrow: true });
    }).catch(function (e) { toast(e.message, true); });
  }

  function openSettings(tab) {
    var wrap = ce('div', 'settings-wrap');
    var nav = ce('div', 'settings-nav');
    var pane = ce('div', 'settings-pane');
    wrap.appendChild(nav);
    wrap.appendChild(pane);

    var tabs = [];
    function addTab(key, label, build) {
      var btn = ce('button', '', label);
      btn.addEventListener('click', function () { selectTab(key); });
      nav.appendChild(btn);
      tabs.push({ key: key, btn: btn, build: build, node: null });
    }
    function selectTab(key) {
      tabs.forEach(function (t) {
        t.btn.className = t.key === key ? 'is-on' : '';
        if (t.key !== key) return;
        if (!t.node) t.node = t.build();
        clear(pane);
        pane.appendChild(t.node);
      });
    }

    // 设置页统一的分区卡片：标题 + 说明 + 内容
    function section(title, iconId, desc) {
      var sec = ce('div', 'settings-sec');
      var head = ce('div', 'settings-sec-head');
      if (iconId) head.appendChild(icon(iconId));
      head.appendChild(ce('div', 'settings-sec-title', title));
      sec.appendChild(head);
      if (desc) sec.appendChild(ce('div', 'settings-sec-desc', desc));
      return sec;
    }

    addTab('general', '通用设置', function () {
      var box = ce('div');
      var lookSec = section('外观', 'i-sun', '主题只保存在当前浏览器，换设备需要重新选择。');
      box.appendChild(lookSec);
      var radioRow = ce('div', 'radio-row');
      [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']].forEach(function (pair) {
        var btn = ce('button', 'radio-opt' + (themeMode() === pair[0] ? ' is-on' : ''), pair[1]);
        btn.addEventListener('click', function () {
          try { localStorage.setItem('mm-theme', pair[0]); } catch (e) { /* 忽略 */ }
          applyTheme();
          $$('.radio-opt', radioRow).forEach(function (n) { n.className = 'radio-opt'; });
          btn.className = 'radio-opt is-on';
        });
        radioRow.appendChild(btn);
      });
      lookSec.appendChild(radioRow);

      if (notifySupported()) {
        var prefs = notifyPrefs();
        var permState = notifyPermissionState();
        var notifySec = section('通知', 'i-bell-off', '页面在后台时用系统通知提醒你，设置只保存在当前浏览器。');
        box.appendChild(notifySec);
        var notifyRow = switchRow('桌面通知', prefs.on && permState === 'ok', function (on) {
          if (!on) {
            saveNotifyPrefs({ on: false });
            return;
          }
          requestNotifyPermission().then(function (state) {
            if (state === 'ok') {
              saveNotifyPrefs({ on: true });
              registerServiceWorker();
              toast('已开启系统通知');
              return;
            }
            saveNotifyPrefs({ on: false });
            var sw = notifyRow.querySelector('.switch input');
            if (sw) sw.checked = false;
            toast(notifyPermissionHint(state) || '没有拿到通知权限', true);
          });
        });
        notifySec.appendChild(notifyRow);
        var hintText = notifyPermissionHint(permState);
        if (hintText) notifySec.appendChild(ce('div', 'field-hint', hintText));
        notifySec.appendChild(switchRow('新消息', prefs.messages, function (on) {
          saveNotifyPrefs({ messages: on });
        }));
        notifySec.appendChild(switchRow('群消息', prefs.groups, function (on) {
          saveNotifyPrefs({ groups: on });
        }));
        notifySec.appendChild(switchRow('好友申请', prefs.requests, function (on) {
          saveNotifyPrefs({ requests: on });
        }));
        notifySec.appendChild(switchRow('显示消息内容', prefs.preview, function (on) {
          saveNotifyPrefs({ preview: on });
        }));
        notifySec.appendChild(ce('div', 'field-hint',
          '关掉「显示消息内容」后，通知里只写「你收到一条新消息」，适合在公共场合使用。'));
      }
      return box;
    });

    addTab('profile', '个人资料', function () {
      var wrap = ce('div');
      var box = section('基本资料', 'i-user-plus', '头像、昵称和签名会展示给好友。');
      wrap.appendChild(box);
      var preview = ce('div', 'settings-row');
      var fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/jpeg,image/png,image/webp';
      fileInput.hidden = true;

      // 头像本身就是按钮：点一下换头像，悬停显示相机遮罩
      var avatarBtn = ce('button', 'avatar-edit');
      avatarBtn.type = 'button';
      avatarBtn.title = '点击更换头像';
      avatarBtn.setAttribute('aria-label', '更换头像');
      var meAvatar = userAvatar(S.me, 64);
      avatarBtn.appendChild(meAvatar);
      var avatarMask = ce('span', 'avatar-edit-mask');
      avatarMask.appendChild(icon('i-camera'));
      avatarBtn.appendChild(avatarMask);
      avatarBtn.addEventListener('click', function () { fileInput.click(); });
      preview.appendChild(avatarBtn);

      var previewText = ce('div', 'grow');
      previewText.style.marginLeft = '12px';
      var previewName = ce('div', '', S.me.displayName);
      previewText.appendChild(previewName);
      var previewSub = ce('div', 'muted',
        '@' + S.me.username + (S.me.number ? ' · ID ' + S.me.number : ''));
      previewText.appendChild(previewSub);
      previewText.appendChild(ce('div', 'field-hint', '点击头像可以更换'));
      preview.appendChild(previewText);
      box.appendChild(preview);

      // 在线状态：点一下打开预设 / 自定义状态面板
      var statusRow = ce('button', 'status-row');
      statusRow.type = 'button';
      function paintStatusRow() {
        clear(statusRow);
        var hasStatus = !!(S.me.statusEmoji || S.me.statusText);
        statusRow.appendChild(ce('span', 'status-row-emoji', S.me.statusEmoji || '＋'));
        statusRow.appendChild(ce('span', 'status-row-text',
          S.me.statusText || (hasStatus ? '在线状态' : '设置在线状态')));
        statusRow.appendChild(icon('i-down'));
      }
      paintStatusRow();
      statusRow.addEventListener('click', function () {
        // 状态面板会覆盖设置弹窗；保存后回到个人资料页
        openStatusPicker(function () { openSettings('profile'); });
      });
      box.appendChild(statusRow);

      function applyMe(user) {
        S.me = user;
        paintRailMe();
        var freshAvatar = userAvatar(user, 64);
        if (meAvatar.parentNode) meAvatar.parentNode.replaceChild(freshAvatar, meAvatar);
        meAvatar = freshAvatar;
        previewName.textContent = user.displayName;
        previewSub.textContent = '@' + user.username + (user.number ? ' · ID ' + user.number : '');
        S.msgs.forEach(function (m) {
          if (m.sender && m.sender.id === user.id) {
            m.sender.displayName = user.displayName;
            m.sender.username = user.username;
            m.sender.avatar = user.avatar;
          }
        });
        if (S.detail && S.detail.members) {
          S.detail.members.forEach(function (m) {
            if (m.id === user.id) {
              m.displayName = user.displayName;
              m.username = user.username;
              m.avatar = user.avatar;
            }
          });
        }
        if (S.activeId) {
          renderMessages();
          renderAside();
        }
        renderHeader();
      }

      fileInput.addEventListener('change', function () {
        var file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (!file) return;
        openCropModal(file, function (user) {
          applyMe(user);
          toast('头像已更新');
          openSettings('profile');
        });
      });

      var hueList = ce('div', 'hue-list');
      var currentHue = S.me.avatarHue;
      [210, 245, 280, 315, 345, 20, 45, 90, 150, 175, 195, 225].forEach(function (hue) {
        var dot = ce('button', 'hue' + (hue === currentHue ? ' is-on' : ''));
        dot.style.background = 'hsl(' + hue + ', 52%, 50%)';
        dot.setAttribute('data-hue', String(hue));
        dot.addEventListener('click', function () {
          currentHue = hue;
          $$('.hue', hueList).forEach(function (n) { n.className = 'hue'; });
          dot.className = 'hue is-on';
          meAvatar.style.background = 'hsl(' + hue + ', 52%, 50%)';
        });
        hueList.appendChild(dot);
      });
      box.appendChild(hueList);
      box.appendChild(fileInput);

      var usernameField = ce('label', 'field');
      usernameField.appendChild(ce('span', '', '用户名（可修改，不用于登录）'));
      var usernameInput = ce('input');
      usernameInput.value = S.me.username;
      usernameInput.maxLength = 20;
      usernameField.appendChild(usernameInput);
      box.appendChild(usernameField);

      var nameField = ce('label', 'field');
      nameField.appendChild(ce('span', '', '昵称'));
      var nameInput = ce('input');
      nameInput.value = S.me.displayName;
      nameInput.maxLength = 24;
      nameField.appendChild(nameInput);
      box.appendChild(nameField);

      var genderField = ce('label', 'field');
      genderField.appendChild(ce('span', '', '性别'));
      var genderInput = ce('select');
      [['', '未设置'], ['male', '男'], ['female', '女']].forEach(function (pair) {
        var opt = ce('option', '', pair[1]);
        opt.value = pair[0];
        if ((S.me.gender || '') === pair[0]) opt.selected = true;
        genderInput.appendChild(opt);
      });
      genderField.appendChild(genderInput);
      box.appendChild(genderField);

      var locField = ce('label', 'field');
      locField.appendChild(ce('span', '', '所在地'));
      var locInput = ce('input');
      locInput.value = S.me.location || '';
      locInput.maxLength = 40;
      locInput.placeholder = '例如：广东 珠海';
      locField.appendChild(locInput);
      box.appendChild(locField);

      var birthdayField = ce('label', 'field');
      birthdayField.appendChild(ce('span', '', '生日'));
      var birthdayInput = ce('input');
      birthdayInput.type = 'date';
      birthdayInput.value = S.me.birthday || '';
      birthdayField.appendChild(birthdayInput);
      box.appendChild(birthdayField);

      var bioField = ce('label', 'field');
      bioField.appendChild(ce('span', '', '个性签名'));
      var bioInput = ce('textarea');
      bioInput.value = S.me.bio || '';
      bioInput.maxLength = 120;
      bioField.appendChild(bioInput);
      box.appendChild(bioField);

      var actions = ce('div', 'settings-actions');
      var saveProfile = ce('button', 'btn btn-sm btn-primary', '保存资料');
      saveProfile.addEventListener('click', function () {
        api('/api/me', {
          method: 'PATCH',
          body: {
            username: usernameInput.value,
            displayName: nameInput.value,
            gender: genderInput.value,
            location: locInput.value,
            birthday: birthdayInput.value,
            bio: bioInput.value,
            avatarHue: currentHue
          }
        }).then(function (d) {
          applyMe(d.user);
          toast('资料已更新');
        }).catch(function (e) { toast(e.message, true); });
      });
      actions.appendChild(saveProfile);
      var myQr = ce('button', 'btn btn-sm', '我的二维码');
      myQr.type = 'button';
      myQr.addEventListener('click', function () {
        closeModal();
        openUserQr(S.me);
      });
      actions.appendChild(myQr);
      box.appendChild(actions);
      wrap.appendChild(ce('div', 'field-hint', '登录邮箱、密码与第三方登录都在「账号安全」里管理。'));
      return wrap;
    });

    addTab('security', '账号安全', function () {
      var wrap = ce('div');

      /* 1) 登录邮箱 */
      var emailSec = section('登录邮箱', 'i-mail', '邮箱同时用于登录和收信，修改前需要验证当前密码。');
      var emailField = ce('label', 'field');
      emailField.appendChild(ce('span', '', '邮箱地址'));
      var emailInput = ce('input');
      emailInput.type = 'email';
      emailInput.value = S.me.email || '';
      emailField.appendChild(emailInput);
      emailSec.appendChild(emailField);

      var emailPwField = ce('label', 'field');
      emailPwField.appendChild(ce('span', '', '当前密码'));
      var emailPwInput = ce('input');
      emailPwInput.type = 'password';
      emailPwInput.autocomplete = 'current-password';
      emailPwInput.placeholder = '修改邮箱时需要';
      emailPwField.appendChild(emailPwInput);
      emailSec.appendChild(emailPwField);

      var emailActions = ce('div', 'settings-actions');
      var saveEmail = ce('button', 'btn btn-sm', '保存邮箱');
      saveEmail.addEventListener('click', function () {
        var next = emailInput.value.trim();
        if (!next) return toast('请填写邮箱地址', true);
        if (next.toLowerCase() === String(S.me.email || '').toLowerCase()) {
          return toast('邮箱没有变化');
        }
        if (!emailPwInput.value) return toast('修改邮箱需要输入当前密码', true);
        api('/api/me', {
          method: 'PATCH',
          body: { email: next, currentPassword: emailPwInput.value }
        }).then(function (d) {
          S.me = d.user;
          emailPwInput.value = '';
          toast('邮箱已更新');
        }).catch(function (e) { toast(e.message, true); });
      });
      emailActions.appendChild(saveEmail);
      emailSec.appendChild(emailActions);
      wrap.appendChild(emailSec);

      /* 2) 登录密码 */
      var pwdSec = section('登录密码', 'i-key', '改完密码后，其它设备上的登录会立即失效。');
      var oldField = ce('label', 'field');
      oldField.appendChild(ce('span', '', '当前密码'));
      var oldInput = ce('input');
      oldInput.type = 'password';
      oldInput.autocomplete = 'current-password';
      oldField.appendChild(oldInput);
      pwdSec.appendChild(oldField);

      var newField = ce('label', 'field');
      newField.appendChild(ce('span', '', '新密码（8-32 位，支持特殊字符）'));
      var newInput = ce('input');
      newInput.type = 'password';
      newInput.maxLength = 32;
      newInput.autocomplete = 'new-password';
      newField.appendChild(newInput);
      pwdSec.appendChild(newField);

      var pwdActions = ce('div', 'settings-actions');
      var pwdBtn = ce('button', 'btn btn-sm', '更新密码');
      pwdBtn.addEventListener('click', function () {
        api('/api/me/password', {
          method: 'POST',
          body: { oldPassword: oldInput.value, newPassword: newInput.value }
        }).then(function () {
          oldInput.value = '';
          newInput.value = '';
          toast('密码已更新');
        }).catch(function (e) { toast(e.message, true); });
      });
      pwdActions.appendChild(pwdBtn);
      pwdSec.appendChild(pwdActions);
      wrap.appendChild(pwdSec);

      /* 3) 退出登录 */
      var exitSec = section('退出登录', 'i-logout', '退出后需要重新登录才能进入。');
      var logout = ce('button', 'btn btn-sm btn-danger', '退出登录');
      logout.addEventListener('click', function () {
        api('/api/auth/logout', { method: 'POST' }).then(function () {
          closeModal();
          showAuth({ brand: S.brand });
        }).catch(function () { showAuth({ brand: S.brand }); });
      });
      var logoutActions = ce('div', 'settings-actions');
      logoutActions.appendChild(logout);
      exitSec.appendChild(logoutActions);
      wrap.appendChild(exitSec);

      return wrap;
    });

    addTab('privacy', '隐私设置', function () {
      var wrap = ce('div');

      var findSec = section('发现方式', 'i-compass',
        '决定别人能通过哪些方式在「发现」和搜索里找到你；全部关掉等于隐身。');
      wrap.appendChild(findSec);
      var chosen = {};
      var initial = String(S.me.discoverBy || 'email,id,username');
      if (initial !== 'none') {
        initial.split(',').forEach(function (k) { if (k) chosen[k] = true; });
      }
      [['email', '邮箱'], ['id', '数字 ID'], ['username', '用户名 / 昵称']].forEach(function (pair) {
        findSec.appendChild(switchRow(pair[1], !!chosen[pair[0]], function (on) {
          chosen[pair[0]] = on;
        }));
      });

      var reqSec = section('好友申请', 'i-user-plus', '别人加你好友时的处理方式，默认需要验证。');
      wrap.appendChild(reqSec);
      var policy = S.me.friendPolicy || 'verify';
      var policyRow = ce('div', 'radio-row');
      [['verify', '需要验证'], ['open', '全部通过'], ['none', '禁止']].forEach(function (pair) {
        var btn = ce('button', 'radio-opt' + (policy === pair[0] ? ' is-on' : ''), pair[1]);
        btn.addEventListener('click', function () {
          policy = pair[0];
          $$('.radio-opt', policyRow).forEach(function (n) { n.className = 'radio-opt'; });
          btn.className = 'radio-opt is-on';
        });
        policyRow.appendChild(btn);
      });
      reqSec.appendChild(policyRow);
      reqSec.appendChild(ce('div', 'field-hint',
        '「禁止」时别人无法向你发送好友申请；「全部通过」会直接成为好友。'));

      var actions = ce('div', 'settings-actions');
      var save = ce('button', 'btn btn-sm btn-primary', '保存隐私设置');
      save.addEventListener('click', function () {
        var list = ['email', 'id', 'username'].filter(function (k) { return chosen[k]; });
        save.disabled = true;
        api('/api/me', { method: 'PATCH', body: { discoverBy: list, friendPolicy: policy } })
          .then(function (d) {
            S.me = d.user;
            save.disabled = false;
            toast('隐私设置已保存');
          })
          .catch(function (e) {
            save.disabled = false;
            toast(e.message, true);
          });
      });
      actions.appendChild(save);
      wrap.appendChild(actions);
      return wrap;
    });

    if (S.me.isAdmin) {
      addTab('invites', '邀请码', function () {
        var wrap = ce('div');
        var box = section('生成邀请码', 'i-key', '邀请码是 8 位字母或数字，有效期填 0 表示长期有效。');
        wrap.appendChild(box);

        var row = ce('div', 'form-row');
        var usesField = ce('label', 'field');
        usesField.appendChild(ce('span', '', '可用次数'));
        var usesInput = ce('input');
        usesInput.type = 'number';
        usesInput.min = '1';
        usesInput.max = '50';
        usesInput.value = '1';
        usesField.appendChild(usesInput);
        row.appendChild(usesField);

        var daysField = ce('label', 'field');
        daysField.appendChild(ce('span', '', '有效期（天）'));
        var daysInput = ce('input');
        daysInput.type = 'number';
        daysInput.min = '0';
        daysInput.max = '365';
        daysInput.value = '7';
        daysField.appendChild(daysInput);
        row.appendChild(daysField);

        var noteField = ce('label', 'field');
        noteField.appendChild(ce('span', '', '备注'));
        var noteInput = ce('input');
        noteInput.placeholder = '给谁用（可选）';
        noteInput.maxLength = 40;
        noteField.appendChild(noteInput);
        row.appendChild(noteField);
        box.appendChild(row);

        var actions = ce('div', 'settings-actions');
        var genBtn = ce('button', 'btn btn-sm btn-primary', '生成邀请码');
        var list = ce('div');
        list.style.marginTop = '12px';
        genBtn.addEventListener('click', function () {
          var maxUses = parseInt(usesInput.value, 10) || 1;
          var ttlDays = parseInt(daysInput.value, 10) || 0;
          genBtn.disabled = true;
          api('/api/admin/invites', {
            method: 'POST',
            body: { maxUses: maxUses, ttlDays: ttlDays, note: noteInput.value }
          }).then(function (d) {
            noteInput.value = '';
            toast('已生成 ' + d.invite.code);
            loadInvites(list);
          }).catch(function (e) { toast(e.message, true); })
            .then(function () { genBtn.disabled = false; });
        });
        actions.appendChild(genBtn);
        box.appendChild(actions);
        box.appendChild(list);
        loadInvites(list);
        return wrap;
      });
    }

    addTab('about', '关于项目', function () {
      var wrap = ce('div');
      var box = section('Murmur', 'i-info', '私密聊天 · 版本 0.1.0');
      var info = ce('div', 'settings-about');
      info.appendChild(ce('div', '', '前端：原生 HTML / CSS / JavaScript，无构建、无第三方依赖'));
      info.appendChild(ce('div', '', '后端：Cloudflare Workers · D1 · R2 · Durable Objects'));
      box.appendChild(info);
      var link = ce('div', 'field-hint');
      link.textContent = '当前站点：' + location.origin;
      box.appendChild(link);
      wrap.appendChild(box);
      return wrap;
    });

    selectTab(tab || 'general');
    var modal = openModal({ title: '设置', body: wrap });
    modal.className = 'modal settings';
  }

  function loadInvites(container) {
    clear(container);
    container.appendChild(ce('div', 'field-hint', '加载中…'));
    api('/api/admin/invites').then(function (d) {
      clear(container);
      var list = d.invites || [];
      if (!list.length) {
        container.appendChild(ce('div', 'field-hint', '还没有邀请码，生成一个发给朋友。'));
        return;
      }
      list.forEach(function (inv) {
        var row = ce('div', 'invite-item' + (inv.usable ? '' : ' is-off'));
        var main = ce('div', 'grow');
        main.appendChild(ce('div', 'invite-code', inv.code));
        var used = inv.usedCount + '/' + inv.maxUses;
        var exp = inv.expiresAt ? ('· ' + fmtDay(inv.expiresAt) + ' 到期') : '· 长期有效';
        main.appendChild(ce('div', 'invite-meta', used + ' ' + exp + (inv.note ? ' · ' + inv.note : '')));
        row.appendChild(main);

        var actions = ce('div', 'invite-actions');
        var copy = ce('button', 'btn btn-sm', '复制');
        copy.addEventListener('click', function () {
          copyText(inv.code);
          toast('邀请码已复制');
        });
        actions.appendChild(copy);

        var del = ce('button', 'btn btn-sm btn-danger', '删除');
        del.addEventListener('click', function () {
          del.disabled = true;
          api('/api/admin/invites/' + inv.id, { method: 'DELETE' }).then(function () {
            toast('已删除');
            loadInvites(container);
          }).catch(function (e) {
            del.disabled = false;
            toast(e.message, true);
          });
        });
        actions.appendChild(del);
        row.appendChild(actions);
        container.appendChild(row);
      });
    }).catch(function (e) {
      clear(container);
      container.appendChild(ce('div', 'field-hint', e.message));
    });
  }

