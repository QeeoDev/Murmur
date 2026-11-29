/* Murmur · 管理后台交互 */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var S = { me: null, view: 'overview', invites: [], users: [], settings: null };

  function ce(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function icon(id, cls) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', cls || 'ic');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + id);
    use.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#' + id);
    svg.appendChild(use);
    return svg;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function fmtDay(ts) {
    if (!ts) return '长期';
    var d = new Date(ts * 1000);
    return d.getFullYear() + '/' + pad2(d.getMonth() + 1) + '/' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function initial(name) {
    var s = String(name || '?').trim();
    return s ? s.charAt(0).toUpperCase() : '?';
  }

  function avatar(name, hue, size, url) {
    var node = ce('div', 'av');
    node.style.width = size + 'px';
    node.style.height = size + 'px';
    node.style.fontSize = Math.round(size * 0.42) + 'px';
    node.style.background = 'hsl(' + (typeof hue === 'number' ? hue : 210) + ', 52%, 50%)';
    if (url) {
      var img = ce('img', 'av-img');
      img.src = url;
      img.alt = name || '';
      node.appendChild(img);
    } else {
      node.textContent = initial(name);
    }
    return node;
  }

  var toastTimer = 0;
  function toast(text, isErr) {
    var node = $('#toast');
    node.textContent = text;
    node.className = 'toast is-on' + (isErr ? ' is-err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.className = 'toast'; }, 2600);
  }

  // 自研确认/输入框，替代 window.confirm / window.prompt
  function askBox(opts) {
    var options = opts || {};
    return new Promise(function (resolve) {
      var mask = ce('div', 'adm-ask-mask');
      var box = ce('div', 'adm-ask');
      box.appendChild(ce('div', 'adm-ask-title', options.title || '提示'));
      box.appendChild(ce('div', 'adm-ask-text', options.message || ''));
      var input = null;
      if (options.input) {
        input = ce('input', 'adm-ask-input');
        input.value = options.value || '';
        if (options.placeholder) input.placeholder = options.placeholder;
        box.appendChild(input);
      }
      var foot = ce('div', 'adm-ask-foot');
      var cancel = ce('button', 'btn btn-sm', options.cancelText || '取消');
      var ok = ce('button', 'btn btn-sm btn-primary', options.okText || '确定');
      var settled = false;
      function done(val) {
        if (settled) return;
        settled = true;
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        resolve(val);
      }
      cancel.addEventListener('click', function () { done(options.input ? null : false); });
      ok.addEventListener('click', function () {
        done(options.input ? String(input.value || '').trim() : true);
      });
      if (input) {
        input.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); ok.click(); }
        });
      }
      foot.appendChild(cancel);
      foot.appendChild(ok);
      box.appendChild(foot);
      mask.appendChild(box);
      mask.addEventListener('click', function (e) {
        if (e.target === mask) done(options.input ? null : false);
      });
      document.body.appendChild(mask);
      setTimeout(function () { try { (input || ok).focus(); } catch (e) { /* 忽略 */ } }, 30);
    });
  }

  function api(path, opts) {
    var options = opts || {};
    var method = options.method || 'GET';
    var headers = {};
    var body = options.body;
    if (body) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    if (method !== 'GET') headers['x-mm-csrf'] = '1';

    return fetch(path, { method: method, headers: headers, body: body, credentials: 'same-origin' })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok || data.ok === false) {
            var err = new Error(data.error || '请求失败');
            err.status = res.status;
            throw err;
          }
          return data;
        });
      });
  }

  var THEME_KEY = 'mm-theme';

  function applyTheme() {
    var mode = 'auto';
    try { mode = localStorage.getItem(THEME_KEY) || 'auto'; } catch (e) { /* 忽略 */ }
    var dark = mode === 'dark';
    if (mode === 'auto' && window.matchMedia) dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var btn = $('#themeBtn');
    if (btn) {
      clear(btn);
      btn.appendChild(icon(dark ? 'i-sun' : 'i-moon'));
    }
  }

  function toggleTheme() {
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    try { localStorage.setItem(THEME_KEY, dark ? 'light' : 'dark'); } catch (e) { /* 忽略 */ }
    applyTheme();
  }

  /* -------------------------------- 概览 ---------------------------------- */

  function renderOverview(root) {
    clear(root);
    root.appendChild(ce('div', 'muted', '正在加载…'));

    api('/api/admin/overview').then(function (d) {
      clear(root);
      var grid = ce('div', 'stat-grid');
      var labels = [
        ['用户', d.stats.users],
        ['会话', d.stats.conversations],
        ['消息', d.stats.messages],
        ['附件', d.stats.media],
        ['可用邀请码', d.stats.activeInvites]
      ];
      labels.forEach(function (pair) {
        var box = ce('div', 'stat');
        box.appendChild(ce('div', 'stat-num', String(pair[1])));
        box.appendChild(ce('div', 'stat-label', pair[0]));
        grid.appendChild(box);
      });
      root.appendChild(grid);

      root.appendChild(ce('div', 'card-title', '最近注册'));
      var table = ce('table', 'table');
      var thead = ce('thead');
      var tr = ce('tr');
      ['用户', '简介', '角色', '注册时间'].forEach(function (t) { tr.appendChild(ce('th', '', t)); });
      thead.appendChild(tr);
      table.appendChild(thead);
      var tbody = ce('tbody');
      (d.recentUsers || []).forEach(function (u) {
        var row = ce('tr');
        var cell = ce('td');
        var wrap = ce('div', 'user-cell');
        wrap.appendChild(avatar(u.displayName, u.avatarHue, 28, u.avatar));
        var who = ce('div', 'who');
        who.appendChild(ce('b', '', u.displayName));
        who.appendChild(ce('span', '', '@' + u.username));
        wrap.appendChild(who);
        cell.appendChild(wrap);
        row.appendChild(cell);
        row.appendChild(ce('td', '', u.bio || '—'));
        row.appendChild(ce('td', '', u.isAdmin ? '管理员' : '成员'));
        row.appendChild(ce('td', 'mono', fmtDay(u.createdAt)));
        tbody.appendChild(row);
      });
      if (!(d.recentUsers || []).length) {
        var empty = ce('tr');
        var td = ce('td', 'empty-row', '还没有用户');
        td.colSpan = 4;
        empty.appendChild(td);
        tbody.appendChild(empty);
      }
      table.appendChild(tbody);
      root.appendChild(table);
    }).catch(function (e) {
      clear(root);
      root.appendChild(ce('div', 'card', e.message));
    });
  }

  /* -------------------------------- 邀请码 -------------------------------- */

  function renderInvites(root) {
    clear(root);
    var form = ce('div', 'admin-form');
    var noteField = ce('label', 'field');
    noteField.appendChild(ce('span', '', '备注'));
    var note = ce('input');
    note.placeholder = '给谁用的（可留空）';
    noteField.appendChild(note);
    form.appendChild(noteField);

    var usesField = ce('label', 'field');
    usesField.appendChild(ce('span', '', '可用次数'));
    var uses = ce('input');
    uses.type = 'number';
    uses.min = '1';
    uses.max = '50';
    uses.value = '1';
    usesField.appendChild(uses);
    form.appendChild(usesField);

    var ttlField = ce('label', 'field');
    ttlField.appendChild(ce('span', '', '有效期（天）'));
    var ttl = ce('input');
    ttl.type = 'number';
    ttl.min = '0';
    ttl.max = '365';
    ttl.value = '7';
    ttlField.appendChild(ttl);
    form.appendChild(ttlField);

    var createBtn = ce('button', 'btn btn-primary', '生成邀请码');
    createBtn.addEventListener('click', function () {
      createBtn.disabled = true;
      api('/api/admin/invites', {
        method: 'POST',
        body: {
          note: note.value,
          maxUses: parseInt(uses.value, 10) || 1,
          ttlDays: parseInt(ttl.value, 10) || 0
        }
      }).then(function (d) {
        toast('邀请码：' + d.invite.code);
        note.value = '';
        loadInvites(root);
      }).catch(function (e) {
        toast(e.message, true);
      }).then(function () { createBtn.disabled = false; });
    });
    form.appendChild(createBtn);
    root.appendChild(form);

    var listWrap = ce('div');
    root.appendChild(listWrap);
    loadInvites(listWrap);
  }

  function loadInvites(root) {
    clear(root);
    root.appendChild(ce('div', 'muted', '加载中…'));
    api('/api/admin/invites').then(function (d) {
      clear(root);
      var table = ce('table', 'table');
      var thead = ce('thead');
      var tr = ce('tr');
      ['邀请码', '备注', '使用', '到期', '创建人', '操作'].forEach(function (t) { tr.appendChild(ce('th', '', t)); });
      thead.appendChild(tr);
      table.appendChild(thead);

      var tbody = ce('tbody');
      var invites = d.invites || [];
      if (!invites.length) {
        var empty = ce('tr');
        var td = ce('td', 'empty-row', '还没有邀请码');
        td.colSpan = 6;
        empty.appendChild(td);
        tbody.appendChild(empty);
      }
      invites.forEach(function (inv) {
        var row = ce('tr');
        var codeCell = ce('td', 'invite-code-cell', inv.code);
        if (!inv.usable) codeCell.style.color = 'var(--muted)';
        row.appendChild(codeCell);
        row.appendChild(ce('td', '', inv.note || '—'));
        row.appendChild(ce('td', 'mono', inv.usedCount + ' / ' + inv.maxUses));
        row.appendChild(ce('td', 'mono', fmtDay(inv.expiresAt)));
        row.appendChild(ce('td', '', inv.creator || '—'));

        var actions = ce('td');
        var box = ce('div', 'table-actions');
        var copy = ce('button', 'btn btn-sm', '复制');
        copy.addEventListener('click', function () {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(inv.code);
          } else {
            var ta = ce('textarea');
            ta.value = inv.code;
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand('copy'); } catch (e) { /* 忽略 */ }
            document.body.removeChild(ta);
          }
          toast('已复制');
        });
        box.appendChild(copy);

        var del = ce('button', 'btn btn-sm btn-danger', '删除');
        del.addEventListener('click', function () {
          askBox({ message: '删除邀请码 ' + inv.code + '？', okText: '删除' }).then(function (ok) {
            if (!ok) return;
            api('/api/admin/invites/' + inv.id, { method: 'DELETE' }).then(function () {
              toast('已删除');
              loadInvites(root);
            }).catch(function (e) { toast(e.message, true); });
          });
        });
        box.appendChild(del);
        actions.appendChild(box);
        row.appendChild(actions);
        tbody.appendChild(row);
      });
      table.appendChild(tbody);
      root.appendChild(table);
    }).catch(function (e) {
      clear(root);
      root.appendChild(ce('div', 'card', e.message));
    });
  }

  /* --------------------------------- 用户 --------------------------------- */

  function renderUsers(root) {
    clear(root);
    var bar = ce('div', 'admin-form');
    var q = ce('input', 'q-input');
    q.placeholder = '搜索用户名或昵称';
    bar.appendChild(q);
    var searchBtn = ce('button', 'btn', '搜索');
    searchBtn.style.marginLeft = '8px';
    bar.appendChild(searchBtn);
    root.appendChild(bar);

    var tableWrap = ce('div');
    root.appendChild(tableWrap);

    function load() {
      clear(tableWrap);
      tableWrap.appendChild(ce('div', 'muted', '加载中…'));
      api('/api/admin/users?q=' + encodeURIComponent(q.value.trim())).then(function (d) {
        clear(tableWrap);
        var table = ce('table', 'table');
        var thead = ce('thead');
        var tr = ce('tr');
        ['用户', '角色', '状态', '注册时间', '操作'].forEach(function (t) { tr.appendChild(ce('th', '', t)); });
        thead.appendChild(tr);
        table.appendChild(thead);

        var tbody = ce('tbody');
        var users = d.users || [];
        if (!users.length) {
          var empty = ce('tr');
          var td = ce('td', 'empty-row', '没有匹配的用户');
          td.colSpan = 5;
          empty.appendChild(td);
          tbody.appendChild(empty);
        }
        users.forEach(function (u) {
          var row = ce('tr');

          var cell = ce('td');
          var wrap = ce('div', 'user-cell');
          wrap.appendChild(avatar(u.displayName, u.avatarHue, 28, u.avatar));
          var who = ce('div', 'who');
          who.appendChild(ce('b', '', u.displayName));
          who.appendChild(ce('span', '', '@' + u.username + ' · ID ' + (u.number || '—')));
          if (u.email) who.appendChild(ce('span', '', u.email));
          wrap.appendChild(who);
          cell.appendChild(wrap);
          row.appendChild(cell);

          row.appendChild(ce('td', '', u.isAdmin ? '管理员' : '成员'));

          var stateCell = ce('td');
          var dot = ce('span', 'state-dot' + (u.disabled ? ' bad' : ''));
          stateCell.appendChild(dot);
          stateCell.appendChild(document.createTextNode(u.disabled ? '已禁用' : '正常'));
          row.appendChild(stateCell);

          row.appendChild(ce('td', 'mono', fmtDay(u.createdAt)));

          var actions = ce('td');
          var box = ce('div', 'table-actions');

          var toggle = ce('button', 'btn btn-sm', u.disabled ? '启用' : '禁用');
          toggle.addEventListener('click', function () {
            api('/api/admin/users/' + u.id, { method: 'PATCH', body: { disabled: !u.disabled } })
              .then(function () { toast('已更新'); load(); })
              .catch(function (e) { toast(e.message, true); });
          });
          box.appendChild(toggle);

          var adminBtn = ce('button', 'btn btn-sm', u.isAdmin ? '取消管理员' : '设为管理员');
          adminBtn.addEventListener('click', function () {
            api('/api/admin/users/' + u.id, { method: 'PATCH', body: { isAdmin: !u.isAdmin } })
              .then(function () { toast('已更新'); load(); })
              .catch(function (e) { toast(e.message, true); });
          });
          box.appendChild(adminBtn);

          var pwdBtn = ce('button', 'btn btn-sm', '重置密码');
          pwdBtn.addEventListener('click', function () {
            askBox({
              title: '重置密码',
              message: '给 ' + u.displayName + ' 设置新密码（8-32 位）',
              input: true,
              okText: '重置'
            }).then(function (pwd) {
              if (!pwd) return;
              api('/api/admin/users/' + u.id, { method: 'PATCH', body: { password: pwd } })
                .then(function () { toast('密码已重置'); })
                .catch(function (e) { toast(e.message, true); });
            });
          });
          box.appendChild(pwdBtn);

          var nameBtn = ce('button', 'btn btn-sm', '改昵称');
          nameBtn.addEventListener('click', function () {
            askBox({
              title: '修改昵称',
              message: '新的昵称',
              input: true,
              value: u.displayName,
              okText: '保存'
            }).then(function (name) {
              if (!name) return;
              api('/api/admin/users/' + u.id, { method: 'PATCH', body: { displayName: name } })
                .then(function () { toast('已更新'); load(); })
                .catch(function (e) { toast(e.message, true); });
            });
          });
          box.appendChild(nameBtn);

          actions.appendChild(box);
          row.appendChild(actions);
          tbody.appendChild(row);
        });
        table.appendChild(tbody);
        tableWrap.appendChild(table);
      }).catch(function (e) {
        clear(tableWrap);
        tableWrap.appendChild(ce('div', 'card', e.message));
      });
    }

    searchBtn.addEventListener('click', load);
    q.addEventListener('keydown', function (e) { if (e.key === 'Enter') load(); });
    load();
  }

  /* ------------------------------- 站点设置 -------------------------------- */

  function renderSettings(root) {
    clear(root);
    root.appendChild(ce('div', 'muted', '加载中…'));
    api('/api/admin/settings').then(function (d) {
      clear(root);
      var s = d.settings || {};
      var card = ce('div', 'card');
      card.appendChild(ce('div', 'card-title', '站点信息'));

      var brandField = ce('label', 'field');
      brandField.appendChild(ce('span', '', '站点名称（显示在登录页与左上角）'));
      var brand = ce('input');
      brand.value = s.brand || 'Murmur';
      brand.maxLength = 24;
      brandField.appendChild(brand);
      card.appendChild(brandField);

      var titleField = ce('label', 'field');
      titleField.appendChild(ce('span', '', '浏览器标题'));
      var title = ce('input');
      title.value = s.title || s.brand || 'Murmur';
      title.maxLength = 60;
      titleField.appendChild(title);
      card.appendChild(titleField);

      var iconField = ce('label', 'field');
      iconField.appendChild(ce('span', '', '站点图标（可上传图片或填图片地址）'));
      var iconRow = ce('div', 'admin-icon-row');
      var iconPrev = ce('img', 'admin-icon-preview');
      if (s.icon) iconPrev.src = s.icon;
      iconRow.appendChild(iconPrev);
      var icon = ce('input');
      icon.value = s.icon || '';
      icon.placeholder = '站内路径（/icon.png）或 data:image/…';
      iconRow.appendChild(icon);
      iconField.appendChild(iconRow);
      var iconFile = document.createElement('input');
      iconFile.type = 'file';
      iconFile.accept = 'image/png,image/jpeg,image/webp,image/gif';
      iconFile.hidden = true;
      var iconBtn = ce('button', 'btn btn-sm', '上传图标');
      iconBtn.addEventListener('click', function () { iconFile.click(); });
      iconField.appendChild(iconBtn);
      iconField.appendChild(iconFile);
      iconFile.addEventListener('change', function () {
        var file = iconFile.files && iconFile.files[0];
        iconFile.value = '';
        if (!file) return;
        if (file.size > 200000) { toast('图标不能超过 200KB', true); return; }
        var reader = new FileReader();
        reader.onload = function () {
          icon.value = reader.result;
          iconPrev.src = reader.result;
        };
        reader.readAsDataURL(file);
      });
      card.appendChild(iconField);

      var noticeField = ce('label', 'field');
      noticeField.appendChild(ce('span', '', '公告（显示在登录页底部，可留空）'));
      var notice = ce('textarea');
      notice.value = s.notice || '';
      notice.maxLength = 200;
      noticeField.appendChild(notice);
      card.appendChild(noticeField);

      var regField = ce('label', 'field');
      regField.appendChild(ce('span', '', '注册方式'));
      var reg = ce('select');
      [['open', '开放注册'], ['invite', '仅邀请码注册'], ['closed', '关闭注册']].forEach(function (pair) {
        var opt = ce('option', '', pair[1]);
        opt.value = pair[0];
        if ((s.registration || 'invite') === pair[0]) opt.selected = true;
        reg.appendChild(opt);
      });
      regField.appendChild(reg);
      card.appendChild(regField);

      var save = ce('button', 'btn btn-primary', '保存');
      save.addEventListener('click', function () {
        save.disabled = true;
        api('/api/admin/settings', {
          method: 'PATCH',
          body: {
            brand: brand.value,
            title: title.value,
            icon: icon.value,
            notice: notice.value,
            registration: reg.value
          }
        }).then(function (d) {
          if (d.settings) {
            var fav = document.getElementById('siteFavicon');
            if (fav && d.settings.icon) fav.href = d.settings.icon;
            document.title = d.settings.title || d.settings.brand || document.title;
          }
          toast('已保存');
        }).catch(function (e) {
          toast(e.message, true);
        }).then(function () { save.disabled = false; });
      });
      card.appendChild(save);
      root.appendChild(card);

      var info = ce('div', 'card');
      info.appendChild(ce('div', 'card-title', '运行说明'));
      info.appendChild(ce('div', 'muted', '消息以明文存储在 D1，附件保存在 R2。清理任务每 17 分钟运行一次，回收 7 天前未被引用的附件。'));
      info.appendChild(ce('div', 'field-hint', '邀请码在「邀请码」页生成；注册方式可在上方切换为开放、邀请码或关闭。'));
      root.appendChild(info);
    }).catch(function (e) {
      clear(root);
      root.appendChild(ce('div', 'card', e.message));
    });
  }

  /* --------------------------------- 路由 --------------------------------- */

  function setView(view) {
    S.view = view;
    Array.prototype.slice.call(document.querySelectorAll('#adminTabs button')).forEach(function (btn) {
      btn.className = btn.getAttribute('data-view') === view ? 'is-on' : '';
    });
    var root = $('#viewRoot');
    if (view === 'overview') renderOverview(root);
    else if (view === 'invites') renderInvites(root);
    else if (view === 'users') renderUsers(root);
    else renderSettings(root);
  }

  function boot() {
    applyTheme();
    $('#themeBtn').addEventListener('click', toggleTheme);
    $('#refreshBtn').addEventListener('click', function () { setView(S.view); });

    $('#adminTabs').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-view]') : null;
      if (btn) setView(btn.getAttribute('data-view'));
    });

    fetch('/api/me', { credentials: 'same-origin' })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (d) {
          // 站点图标与前台保持一致（后台也可以随时在设置里改）
          var fav = document.getElementById('adminFavicon');
          if (fav && d.icon) fav.href = d.icon;
          if (!res.ok || !d.ok) {
            $('#adminGate').hidden = false;
            $('#gateText').textContent = '请先用管理员账号登录 Murmur，再回到这个页面。';
            return;
          }
          if (!d.user.isAdmin) {
            $('#adminGate').hidden = false;
            $('#gateText').textContent = '当前账号（@' + d.user.username + '）不是管理员，无法访问后台。';
            return;
          }
          S.me = d.user;
          $('#adminMain').hidden = false;
          setView('overview');
        });
      })
      .catch(function () {
        $('#adminGate').hidden = false;
      });
  }

  boot();
})();
