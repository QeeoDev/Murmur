  /* ------------------------- 邮箱账号：卡片与独立页面 ------------------------- */
  /* 拆出来单独维护，避免 16c-mail.js 过长；页面地址是 /mail/account */

  /* 账号卡片：头像 + 昵称 + 地址（地址右边就是复制图标） */
  function accountCard() {
    var me = S.me || {};
    var box = ce('div', 'pop-account');
    var avatar = userAvatar(me, 40);
    avatar.className += ' pop-avatar';
    box.appendChild(avatar);
    var text = ce('div', 'pop-account-text');
    text.appendChild(ce('div', 'pop-account-name', me.displayName || '未命名'));
    var line = ce('div', 'pop-account-line');
    var addr = ce('span', '', mailState.defaultAddress || mailState.address || '（未开通）');
    addr.title = '点击复制邮箱地址';
    addr.addEventListener('click', function (e) {
      e.stopPropagation();
      copyText(addr.textContent || '');
      toast('邮箱地址已复制');
      closePop();
    });
    line.appendChild(addr);
    var copy = ce('button', 'copy-inline');
    copy.title = '复制邮箱地址';
    copy.setAttribute('aria-label', '复制邮箱地址');
    copy.appendChild(icon('i-copy'));
    copy.addEventListener('click', function (e) {
      e.stopPropagation();
      copyText(addr.textContent || '');
      toast('邮箱地址已复制');
      closePop();
    });
    line.appendChild(copy);
    text.appendChild(line);
    box.appendChild(text);
    return box;
  }

  /** 当前用户的所有地址（含默认 / 启停状态） */
  function myAddresses() {
    if (mailState.addresses && mailState.addresses.length) return mailState.addresses;
    var list = [{
      address: mailState.address || '',
      kind: 'id',
      isDefault: true,
      enabled: true,
      canDelete: false
    }];
    (mailState.aliases || []).forEach(function (a) {
      list.push({ address: a, kind: 'english', isDefault: false, enabled: true, canDelete: true });
    });
    return list;
  }

  /* ---------------------- 邮箱账号（独立页面） ---------------------- */

  function openMailAccount(tab) {
    var me = S.me || {};
    var body = openPanel({ title: '邮箱账号', subtitle: '地址与安全设置', back: '/mail' });
    var wrap = ce('div', 'macc');
    var nav = ce('aside', 'macc-nav');
    var main = ce('div', 'macc-main');
    wrap.appendChild(nav);
    wrap.appendChild(main);
    body.appendChild(wrap);

    var current = tab === 'security' ? 'security' : 'account';
    var TABS = [
      { id: 'account', name: '账号设置' },
      { id: 'security', name: '安全设置' }
    ];

    function renderNav() {
      clear(nav);
      var card = ce('div', 'macc-profile');
      card.appendChild(userAvatar(me, 64));
      card.appendChild(ce('div', 'macc-profile-name', me.displayName || ''));
      card.appendChild(ce('div', 'macc-profile-mail', mailState.defaultAddress || mailState.address || ''));
      nav.appendChild(card);
      TABS.forEach(function (t) {
        var b = ce('button', 'macc-tab' + (current === t.id ? ' is-on' : ''), t.name);
        b.addEventListener('click', function () {
          if (current === t.id) return;
          current = t.id;
          renderNav();
          render();
        });
        nav.appendChild(b);
      });
    }

    function section(title) {
      var box = ce('section', 'macc-section');
      box.appendChild(ce('h3', 'macc-h3', title));
      main.appendChild(box);
      return box;
    }

    function syncAddresses(d) {
      if (d && d.addresses) mailState.addresses = d.addresses;
      if (d && d.defaultAddress) mailState.defaultAddress = d.defaultAddress;
      if (d && d.aliases) mailState.aliases = d.aliases;
      renderNav();
      render();
    }

    function post(url, payload) {
      return api(url, { method: 'POST', body: payload }).then(syncAddresses);
    }

    function addressRow(item) {
      var row = ce('div', 'macc-addr' +
        (item.isDefault ? ' is-primary' : '') +
        (item.enabled === false ? ' is-off' : ''));
      row.appendChild(icon(item.kind === 'id' ? 'i-inbox' : 'i-mail'));

      var text = ce('div', 'macc-addr-text');
      text.appendChild(ce('b', '', item.address));
      text.appendChild(ce('span', '', item.kind === 'id' ? '数字 ID 地址' : '英文地址'));
      row.appendChild(text);

      if (item.isDefault) row.appendChild(ce('span', 'macc-tag', '默认'));
      if (item.enabled === false) row.appendChild(ce('span', 'macc-tag is-off', '已停用'));

      var ops = ce('div', 'macc-ops');
      var copy = ce('button', 'copy-inline');
      copy.title = '复制地址';
      copy.appendChild(icon('i-copy'));
      copy.addEventListener('click', function () {
        copyText(item.address);
        toast('地址已复制');
      });
      ops.appendChild(copy);

      if (!item.isDefault) {
        var setDef = ce('button', 'macc-op', '设为默认');
        setDef.addEventListener('click', function () {
          post('/api/mail/default', { address: item.address })
            .then(function () { toast('已设为默认地址'); })
            .catch(function (e) { toast(e.message, true); });
        });
        ops.appendChild(setDef);
      }

      var toggle = ce('button', 'macc-op', item.enabled === false ? '启用' : '停用');
      toggle.addEventListener('click', function () {
        post('/api/mail/addresses/toggle', { address: item.address, enabled: item.enabled === false })
          .then(function () {
            toast(item.enabled === false ? '已启用' : '已停用，发来的邮件会被退回');
          })
          .catch(function (e) { toast(e.message, true); });
      });
      ops.appendChild(toggle);

      if (item.canDelete) {
        var del = ce('button', 'macc-op is-danger', '删除');
        del.addEventListener('click', function () {
          uiConfirm({ message: '删除 ' + item.address + ' ？', okText: '删除' }).then(function (ok) {
            if (!ok) return;
            api('/api/mail/addresses', { method: 'DELETE', body: { address: item.address } })
              .then(function (d) {
                syncAddresses(d);
                toast('已删除');
              })
              .catch(function (e) { toast(e.message, true); });
          });
        });
        ops.appendChild(del);
      }
      row.appendChild(ops);
      return row;
    }

    function createForm(box) {
      var form = ce('div', 'macc-form');
      var field = ce('label', 'macc-field');
      var input = ce('input');
      input.placeholder = '想要的英文名，如 demo';
      input.maxLength = 24;
      input.autocomplete = 'off';
      input.name = 'mail-local';
      field.appendChild(input);
      field.appendChild(ce('span', 'macc-suffix', '@' + (mailState.domain || 'mail.example.com')));
      form.appendChild(field);

      var btn = ce('button', 'btn btn-primary', '创建');
      var tip = ce('div', 'macc-hint', '');
      btn.addEventListener('click', function () {
        var local = input.value.trim().toLowerCase();
        if (!local) { toast('先起个英文名', true); input.focus(); return; }
        btn.disabled = true;
        btn.textContent = '创建中…';
        api('/api/mail/addresses', { method: 'POST', body: { local: local } }).then(function (d) {
          btn.disabled = false;
          btn.textContent = '创建';
          toast('已创建 ' + d.address);
          syncAddresses(d);
        }).catch(function (e) {
          btn.disabled = false;
          btn.textContent = '创建';
          tip.textContent = e.message;
          tip.classList.add('is-error');
          input.focus();
        });
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); btn.click(); }
      });
      form.appendChild(btn);
      box.appendChild(form);
      box.appendChild(tip);
    }

    function render() {
      clear(main);
      var list = myAddresses();
      var english = list.filter(function (a) { return a.kind === 'english'; });

      if (current === 'account') {
        var sec = section('邮箱地址');
        var box = ce('div', 'macc-list');
        list.forEach(function (item) { box.appendChild(addressRow(item)); });
        sec.appendChild(box);
        if (!english.length) createForm(sec);
        return;
      }

      var s1 = section('邮箱安全');
      var rows = ce('div', 'macc-kv');
      rows.appendChild(ce('span', '', '已启用地址'));
      rows.appendChild(ce('b', '', String(list.filter(function (a) { return a.enabled !== false; }).length) + ' 个'));
      s1.appendChild(rows);
      var rows2 = ce('div', 'macc-kv');
      rows2.appendChild(ce('span', '', '未读邮件'));
      rows2.appendChild(ce('b', '', String(S.mailUnread || 0) + ' 封'));
      s1.appendChild(rows2);

      var s2 = section('登录密码');
      var pwd = ce('button', 'btn btn-sm', '前往账号设置');
      pwd.addEventListener('click', function () { openSettings(); });
      s2.appendChild(pwd);

      var s3 = section('清理数据');
      var clearBtn = ce('button', 'btn btn-sm btn-danger', '清空已删除');
      clearBtn.addEventListener('click', function () {
        uiConfirm({ message: '彻底删除「已删除」里的全部邮件？', okText: '清空' }).then(function (ok) {
          if (!ok) return;
          api('/api/mail?folder=trash&limit=80').then(function (d) {
            var ids = (d.mails || []).map(function (m) { return m.id; });
            if (!ids.length) { toast('已删除里是空的'); return null; }
            return api('/api/mail/batch', { method: 'POST', body: { ids: ids, action: 'delete' } });
          }).then(function (r) {
            if (!r) return;
            toast('已清空');
            refreshMailCounts();
          }).catch(function (e) { toast(e.message, true); });
        });
      });
      s3.appendChild(clearBtn);
    }

    api('/api/mail/me').then(function (d) {
      mailState.address = d.address || '';
      mailState.defaultAddress = d.defaultAddress || d.address || '';
      mailState.aliases = d.aliases || [];
      mailState.addresses = d.addresses || [];
      mailState.domain = d.domain || '';
      renderNav();
      render();
    }).catch(function (e) { toast(e.message, true); });

    renderNav();
    render();
  }
