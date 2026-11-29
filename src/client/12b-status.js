  /* -------------------------------- 在线状态 -------------------------------- */
  /* 预设状态 + 自定义 emoji/文字；保存到 users.status_emoji / status_text。 */

  var STATUS_PRESETS = [
    { emoji: '🟢', text: '在线' },
    { emoji: '😊', text: 'Q我吧' },
    { emoji: '🕐', text: '离开' },
    { emoji: '🔴', text: '忙碌' },
    { emoji: '⛔', text: '请勿打扰' },
    { emoji: '🕶️', text: '隐身' },
    { emoji: '🎧', text: '听歌中' },
    { emoji: '🛠️', text: '做好事' },
    { emoji: '🏖️', text: '出去浪' },
    { emoji: '🧳', text: '去旅行' },
    { emoji: '🫠', text: '被掏空' },
    { emoji: '👟', text: '今日步数' },
    { emoji: '☁️', text: '今日天气' },
    { emoji: '💗', text: '我crush了' },
    { emoji: '🔋', text: '我的电量' }
  ];

  var STATUS_EMOJIS = [
    '🤔', '😳', '😎', '🎉', '👺', '🕶️', '😞', '🙃',
    '🥀', '😯', '🥳', '🐷', '🍰', '🎱', '🌞', '😂',
    '🐻', '🤪', '🐮', '🥱', '😵', '🍼', '😊', '🐶',
    '🤤', '😐', '🫠', '🎈', '✌️', '😴', '🥹', '🙂'
  ];

  function statusLabel(u) {
    if (!u) return '';
    var emoji = String(u.statusEmoji || '').trim();
    var text = String(u.statusText || '').trim();
    return (emoji ? emoji + ' ' : '') + text;
  }

  function saveUserStatus(emoji, text, onDone) {
    api('/api/me', {
      method: 'PATCH',
      body: { statusEmoji: emoji || '', statusText: text || '' }
    }).then(function (d) {
      S.me = d.user;
      paintRailMe();
      toast(emoji || text ? '状态已更新' : '状态已清除');
      closeModal();
      if (onDone) onDone();
      renderHeader();
    }).catch(function (e) { toast(e.message, true); });
  }

  function openStatusPicker(onDone) {
    var body = ce('div', 'status-picker');

    var preview = ce('div', 'status-preview');
    var big = ce('div', 'big', S.me.statusEmoji || '🙂');
    var pText = ce('div', 'status-preview-text',
      S.me.statusText || (S.me.statusEmoji ? '在线状态' : '未设置状态'));
    preview.appendChild(big);
    preview.appendChild(pText);
    body.appendChild(preview);

    var grid = ce('div', 'status-grid');
    STATUS_PRESETS.forEach(function (p) {
      var on = (S.me.statusEmoji || '') === p.emoji && (S.me.statusText || '') === p.text;
      var btn = ce('button', 'status-item' + (on ? ' is-on' : ''));
      btn.type = 'button';
      btn.appendChild(ce('span', 'status-item-emoji', p.emoji));
      btn.appendChild(ce('span', '', p.text));
      btn.addEventListener('click', function () { saveUserStatus(p.emoji, p.text, onDone); });
      grid.appendChild(btn);
    });
    body.appendChild(grid);

    var actions = ce('div', 'status-actions');
    var custom = ce('button', 'btn btn-sm', '自定义状态');
    custom.type = 'button';
    custom.addEventListener('click', function () {
      openCustomStatus(onDone);
    });
    actions.appendChild(custom);
    var clear = ce('button', 'btn btn-sm btn-ghost', '清除状态');
    clear.type = 'button';
    clear.addEventListener('click', function () { saveUserStatus('', '', onDone); });
    actions.appendChild(clear);
    body.appendChild(actions);

    openModal({ title: '在线状态', body: body, narrow: true });
  }

  function openCustomStatus(onDone) {
    var body = ce('div', 'status-custom');
    var emoji = S.me.statusEmoji || '🙂';
    var text = S.me.statusText || '';

    var preview = ce('div', 'status-custom-preview');
    var previewEmoji = ce('button', 'status-custom-emoji', emoji);
    previewEmoji.type = 'button';
    previewEmoji.title = '换个表情';
    preview.appendChild(previewEmoji);
    var input = ce('input', 'status-custom-input');
    input.maxLength = 20;
    input.placeholder = '一句话状态（最多 20 字）';
    input.value = text;
    preview.appendChild(input);
    body.appendChild(preview);

    var grid = ce('div', 'status-emoji-grid');
    STATUS_EMOJIS.forEach(function (e) {
      var btn = ce('button', 'status-emoji' + (e === emoji ? ' is-on' : ''), e);
      btn.type = 'button';
      btn.addEventListener('click', function () {
        emoji = e;
        previewEmoji.textContent = e;
        $$('.status-emoji', grid).forEach(function (n) { n.className = 'status-emoji'; });
        btn.className = 'status-emoji is-on';
      });
      grid.appendChild(btn);
    });
    body.appendChild(grid);

    var actions = ce('div', 'status-actions');
    var cancel = ce('button', 'btn btn-sm', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', function () { openStatusPicker(onDone); });
    actions.appendChild(cancel);
    var ok = ce('button', 'btn btn-sm btn-primary', '就这个');
    ok.type = 'button';
    ok.addEventListener('click', function () {
      saveUserStatus(emoji, input.value.trim(), onDone);
    });
    actions.appendChild(ok);
    body.appendChild(actions);

    openModal({ title: '自定义状态', body: body, narrow: true });
  }
