  /* --------------------------- 写信 / 回复 / 转发 --------------------------- */
  /* 整页编辑器：发件地址、收件人（可联想最近联系人）、抄送密送、富文本正文、附件。
     附件随发送请求一起以 base64 传给服务端（单件 10MB / 合计 20MB）。 */

  var mailCompose = null;

  var MAIL_MAX_FILE = 10 * 1024 * 1024;
  var MAIL_MAX_TOTAL = 28 * 1024 * 1024;

  function mailEscape(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function mailTextToHtml(text) {
    var lines = String(text || '').split('\n');
    var out = '';
    lines.forEach(function (line) {
      out += '<div>' + (line ? mailEscape(line) : '<br>') + '</div>';
    });
    return out;
  }

  function mailSplitAddr(value) {
    return String(value || '').split(/[,;]/).map(function (x) {
      return x.trim().toLowerCase();
    }).filter(function (x) { return x && x.indexOf('@') > 0; });
  }

  function mailQuoteText(mail) {
    var who = mail.fromName ? (mail.fromName + ' <' + mail.fromAddr + '>') : mail.fromAddr;
    var head = '\n\n------------------ 原始邮件 ------------------\n'
      + '发件人: ' + (who || '') + '\n'
      + '发送时间: ' + mailFullTime(mail.receivedAt) + '\n'
      + '收件人: ' + (mail.toAddr || '') + '\n'
      + '主题: ' + (mail.subject || '') + '\n\n';
    return head + String(mail.bodyText || '');
  }

  function mailEsc(text) {
    return String(text || '').replace(/[&<>]/g, function (c) {
      return c === '&' ? '&amp;' : (c === '<' ? '&lt;' : '&gt;');
    });
  }

  /** 回复引用：一句「在…写道」+ 左侧竖线的引用块，正文只保留纯文本 */
  function mailQuoteHtml(mail) {
    var who = mail.fromName ? (mail.fromName + ' <' + mail.fromAddr + '>') : mail.fromAddr;
    var body = String(mail.bodyText || '').trim();
    if (!body) {
      body = String(mail.bodyHtml || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
    var text = mailEsc(body).replace(/\n/g, '<br>');
    return '<div class="mail-quote">'
      + '<div class="mail-quote-head">在 ' + mailEsc(mailFullTime(mail.receivedAt)) + '，'
      + mailEsc(who || '') + ' 写道：</div>'
      + '<blockquote>' + text + '</blockquote>'
      + '</div>';
  }

  function mailStripPrefix(subject, prefix) {
    var s = String(subject || '').trim();
    var rx = new RegExp('^' + prefix + '\\s*:\\s*', 'i');
    return s.replace(rx, '');
  }

  /* ------------------------------ 页面骨架 ------------------------------ */

  /** 可发信的地址：启用中的地址，默认地址排在最前 */
  function enabledAddresses() {
    var list = (mailState.addresses || []).filter(function (a) { return a.enabled !== false; });
    if (!list.length) {
      return [mailState.defaultAddress || mailState.address].concat(mailState.aliases || []).filter(Boolean);
    }
    var names = list.map(function (a) { return a.address; });
    var def = mailState.defaultAddress;
    if (def && names.indexOf(def) >= 0) {
      names = [def].concat(names.filter(function (a) { return a !== def; }));
    }
    return names;
  }

  function openMailComposer(opts) {
    var o = opts || {};
    var st = {
      id: o.draftId || '',
      from: '',
      addresses: enabledAddresses(),
      to: [], cc: [], bcc: [],
      subject: '',
      replyToId: '',
      files: [],
      dirty: false,
      rev: 0,
      saving: false,
      savePromise: null,
      savePending: false,
      saveTimer: 0,
      sending: false,
      sendQueued: false,
      discardQueued: false,
      editor: null
    };
    mailCompose = st;

    var sendBtn = ce('button', 'btn btn-sm btn-primary', '发送');
    sendBtn.disabled = true;
    sendBtn.addEventListener('click', function () { mailComposeSend(st); });
    st.sendBtn = sendBtn;

    var title = '写信';
    if (o.forwardId) title = '转发邮件';
    else if (o.replyId) title = '回复邮件';
    else if (o.draftId) title = '编辑草稿';

    var body = openPanel({
      title: title,
      subtitle: '从自己的邮箱地址发出',
      className: 'panel-mail-compose',
      back: '/mail',
      headRight: sendBtn
    });

    var wrap = ce('div', 'mailc');
    var inner = ce('div', 'mailc-inner');
    wrap.appendChild(inner);
    body.appendChild(wrap);

    /* 发件人 */
    var fromRow = ce('div', 'mailc-row');
    fromRow.appendChild(ce('span', 'mailc-label', '发件人'));
    var fromBtn = ce('button', 'mailc-frombtn');
    fromRow.appendChild(fromBtn);
    inner.appendChild(fromRow);

    function renderFrom() {
      clear(fromBtn);
      fromBtn.appendChild(ce('span', '', st.from || '加载中…'));
      if (st.addresses.length > 1) fromBtn.appendChild(icon('i-down'));
    }
    fromBtn.addEventListener('click', function () {
      if (st.addresses.length < 2) return;
      openPop(fromBtn, st.addresses.map(function (addr) {
        return {
          label: addr,
          onClick: function () {
            st.from = addr;
            renderFrom();
            mailComposeTouch(st);
          }
        };
      }));
    });
    renderFrom();
    st.renderFrom = renderFrom;

    /* 收件人 / 抄送 / 密送 */
    var toRow = ce('div', 'mailc-row');
    toRow.appendChild(ce('span', 'mailc-label', '收件人'));
    var toHost = ce('div', 'mailc-host');
    toRow.appendChild(toHost);
    var ccToggle = ce('button', 'mailc-cctoggle', '抄送');
    var bccToggle = ce('button', 'mailc-cctoggle', '密送');
    toRow.appendChild(ccToggle);
    toRow.appendChild(bccToggle);
    inner.appendChild(toRow);
    st.toField = mailAddrField(st, 'to', toHost);

    var ccRow = ce('div', 'mailc-row is-hidden');
    ccRow.appendChild(ce('span', 'mailc-label', '抄送'));
    var ccHost = ce('div', 'mailc-host');
    ccRow.appendChild(ccHost);
    inner.appendChild(ccRow);
    st.ccField = mailAddrField(st, 'cc', ccHost);

    var bccRow = ce('div', 'mailc-row is-hidden');
    bccRow.appendChild(ce('span', 'mailc-label', '密送'));
    var bccHost = ce('div', 'mailc-host');
    bccRow.appendChild(bccHost);
    inner.appendChild(bccRow);
    st.bccField = mailAddrField(st, 'bcc', bccHost);

    st.ccRow = ccRow;
    st.bccRow = bccRow;
    // 抄送、密送各自独立展开，点哪个只出现哪个
    st.showCc = function () {
      if (st.cc && st.cc.length) {
        ccRow.classList.remove('is-hidden');
        ccToggle.classList.add('is-on');
      }
      if (st.bcc && st.bcc.length) {
        bccRow.classList.remove('is-hidden');
        bccToggle.classList.add('is-on');
      }
    };
    ccToggle.addEventListener('click', function () {
      var show = ccRow.classList.contains('is-hidden');
      ccRow.classList.toggle('is-hidden', !show);
      ccToggle.classList.toggle('is-on', show);
      if (show) st.ccField.focus();
    });
    bccToggle.addEventListener('click', function () {
      var show = bccRow.classList.contains('is-hidden');
      bccRow.classList.toggle('is-hidden', !show);
      bccToggle.classList.toggle('is-on', show);
      if (show) st.bccField.focus();
    });

    /* 主题 */
    var subjRow = ce('div', 'mailc-row');
    subjRow.appendChild(ce('span', 'mailc-label', '主题'));
    var subject = ce('input', 'mailc-subject');
    subject.type = 'text';
    subject.placeholder = '邮件主题';
    subject.maxLength = 300;
    subjRow.appendChild(subject);
    inner.appendChild(subjRow);
    st.subjectEl = subject;
    subject.addEventListener('input', function () {
      st.subject = subject.value;
      mailComposeTouch(st);
    });

    /* 正文 */
    var editorWrap = ce('div', 'mailc-editor');
    var tools = ce('div', 'mailc-tools');
    editorWrap.appendChild(tools);
    var editor = ce('div', 'mailc-body');
    editor.setAttribute('contenteditable', 'true');
    editor.setAttribute('spellcheck', 'false');
    editorWrap.appendChild(editor);
    inner.appendChild(editorWrap);
    st.editor = editor;

    function tool(label, title, onClick, cls) {
      var b = ce('button', 'mailc-tool' + (cls ? ' ' + cls : ''), label);
      b.type = 'button';
      b.title = title;
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', onClick);
      tools.appendChild(b);
      return b;
    }
    tool('B', '加粗', function () { mailCmd('bold'); }, 'is-bold');
    tool('I', '斜体', function () { mailCmd('italic'); }, 'is-italic');
    tool('U', '下划线', function () { mailCmd('underline'); }, 'is-under');
    tool('S', '删除线', function () { mailCmd('strikeThrough'); }, 'is-strike');
    tool('A-', '字号变小', function () { mailCmd('fontSize', '2'); });
    tool('A+', '字号变大', function () { mailCmd('fontSize', '5'); });
    tool('A', '文字颜色', function () {
      var color = window.prompt('文字颜色（如 #d9534f 或 red）', '#d9534f');
      if (color) mailCmd('foreColor', color);
    }, 'is-color');
    tool('▨', '文字底色', function () {
      var color = window.prompt('底色（如 #fff3b0）', '#fff3b0');
      if (color) mailCmd('hiliteColor', color);
    });
    tool('≡左', '左对齐', function () { mailCmd('justifyLeft'); });
    tool('≡中', '居中', function () { mailCmd('justifyCenter'); });
    tool('≡右', '右对齐', function () { mailCmd('justifyRight'); });
    tool('• 列表', '无序列表', function () { mailCmd('insertUnorderedList'); });
    tool('1. 列表', '有序列表', function () { mailCmd('insertOrderedList'); });
    tool('引用', '引用块', function () { mailCmd('formatBlock', 'blockquote'); });
    tool('代码', '代码块', function () { mailCmd('formatBlock', 'pre'); });
    tool('链接', '插入链接', function () {
      var url = window.prompt('链接地址（以 http:// 或 https:// 开头）', 'https://');
      if (!url) return;
      if (!/^https?:\/\//i.test(url)) { toast('只支持 http/https 链接', true); return; }
      mailCmd('createLink', url);
    });
    tool('分割线', '插入分割线', function () { mailCmd('insertHorizontalRule'); });
    tool('清除格式', '清除格式', function () { mailCmd('removeFormat'); });

    editor.addEventListener('input', function () { mailComposeTouch(st); });
    editor.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        mailComposeSend(st);
      }
    });
    editor.addEventListener('paste', function (e) {
      var files = e.clipboardData && e.clipboardData.files;
      if (files && files.length) {
        e.preventDefault();
        mailAddFiles(st, files);
      }
    });

    /* 附件 */
    var attachBar = ce('div', 'mailc-attachbar');
    var pick = ce('button', 'mailc-attachbtn');
    pick.type = 'button';
    pick.appendChild(icon('i-paperclip'));
    pick.appendChild(ce('span', '', '添加附件'));
    var fileInput = ce('input');
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.hidden = true;
    pick.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      mailAddFiles(st, fileInput.files);
      fileInput.value = '';
    });
    attachBar.appendChild(pick);
    attachBar.appendChild(fileInput);
    var hint = ce('span', 'mailc-hint', '单个不超过 10MB，合计 20MB');
    attachBar.appendChild(hint);
    inner.appendChild(attachBar);
    st.attachHint = hint;

    var attBox = ce('div', 'mailc-files');
    inner.appendChild(attBox);
    st.attBox = attBox;

    /* 底部操作 */
    var foot = ce('div', 'mailc-foot');
    var saveBtn = ce('button', 'btn btn-sm', '存草稿');
    saveBtn.addEventListener('click', function () { mailComposeSave(st, false); });
    var dropBtn = ce('button', 'btn btn-sm btn-ghost', '丢弃');
    dropBtn.addEventListener('click', function () { mailComposeDiscard(st); });
    foot.appendChild(saveBtn);
    foot.appendChild(dropBtn);
    foot.appendChild(ce('span', 'mailc-tip', 'Ctrl / ⌘ + Enter 发送；自动保存草稿'));
    inner.appendChild(foot);

    /* 拖拽附件 */
    wrap.addEventListener('dragover', function (e) {
      e.preventDefault();
      wrap.classList.add('is-drag');
    });
    wrap.addEventListener('dragleave', function (e) {
      if (e.target === wrap) wrap.classList.remove('is-drag');
    });
    wrap.addEventListener('drop', function (e) {
      e.preventDefault();
      wrap.classList.remove('is-drag');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        mailAddFiles(st, e.dataTransfer.files);
      }
    });

    // 返回前先把没存完的内容落成草稿（SPA 跳转不会中断已发出的请求）
    var backBtn = $('#pageHost .panel-back');
    if (backBtn) {
      backBtn.addEventListener('click', function () {
        if (st.dirty && !st.sending) mailComposeSave(st, true);
      });
    }

    mailComposeLoad(st, o);
  }

  function mailCmd(cmd, value) {
    try { document.execCommand(cmd, false, value || null); } catch (e) { /* 忽略 */ }
  }

  /* ------------------------------ 地址输入框 ------------------------------ */

  function mailAddrField(st, key, host) {
    var field = ce('div', 'mailc-field');
    var chips = ce('div', 'mailc-chips');
    var input = ce('input', 'mailc-input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.placeholder = key === 'to' ? '填写收件人邮箱，回车确认'
      : (key === 'cc' ? '抄送地址' : '密送地址');
    field.appendChild(chips);
    field.appendChild(input);
    host.appendChild(field);

    var ac = ce('div', 'mailc-ac');
    ac.hidden = true;
    field.appendChild(ac);

    function render() {
      clear(chips);
      st[key].forEach(function (addr, i) {
        var chip = ce('span', 'mailc-chip');
        chip.appendChild(ce('span', '', addr));
        var x = ce('button', 'mailc-chip-x', '×');
        x.type = 'button';
        x.title = '移除';
        x.addEventListener('mousedown', function (e) { e.preventDefault(); });
        x.addEventListener('click', function () {
          st[key].splice(i, 1);
          render();
          mailComposeTouch(st);
        });
        chip.appendChild(x);
        chips.appendChild(chip);
      });
    }

    function add(raw) {
      var parts = String(raw || '').split(/[,;\s]+/);
      parts.forEach(function (raw1) {
        var a = raw1.trim().toLowerCase().replace(/^<|>$/g, '');
        if (!a) return;
        if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(a)) {
          toast('邮箱地址格式不对：' + a, true);
          return;
        }
        if (st[key].indexOf(a) >= 0) return;
        if (st[key].length >= 20) { toast('最多 20 个地址', true); return; }
        st[key].push(a);
      });
      input.value = '';
      ac.hidden = true;
      render();
      mailComposeTouch(st);
    }

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
        if (!input.value.trim()) return;
        e.preventDefault();
        add(input.value);
      } else if (e.key === 'Backspace' && !input.value && st[key].length) {
        st[key].pop();
        render();
        mailComposeTouch(st);
      } else if (e.key === 'Escape') {
        ac.hidden = true;
      }
    });

    var timer = 0;
    input.addEventListener('input', function () {
      var q = input.value.trim();
      clearTimeout(timer);
      if (q.length < 1) { ac.hidden = true; return; }
      timer = setTimeout(function () {
        api('/api/mail/contacts?q=' + encodeURIComponent(q)).then(function (d) {
          var list = d.contacts || [];
          clear(ac);
          if (!list.length) { ac.hidden = true; return; }
          list.forEach(function (c) {
            var item = ce('button', 'mailc-acitem');
            item.type = 'button';
            item.appendChild(ce('b', '', c.name || c.address));
            if (c.name) item.appendChild(ce('span', '', c.address));
            item.addEventListener('mousedown', function (e) { e.preventDefault(); });
            item.addEventListener('click', function () {
              add(c.address);
              input.focus();
            });
            ac.appendChild(item);
          });
          ac.hidden = false;
        }).catch(function () { ac.hidden = true; });
      }, 220);
    });
    input.addEventListener('blur', function () {
      setTimeout(function () { ac.hidden = true; }, 180);
    });
    field.addEventListener('click', function () { input.focus(); });

    render();
    return {
      field: field,
      render: render,
      add: add,
      focus: function () { input.focus(); },
      set: function (list) {
        st[key] = (list || []).slice();
        render();
      }
    };
  }

  /* ------------------------------ 附件 ------------------------------ */

  function mailAddFiles(st, fileList) {
    var list = Array.prototype.slice.call(fileList || []);
    if (!list.length) return;
    var total = st.files.reduce(function (n, f) { return n + f.content.length; }, 0);

    list.forEach(function (file) {
      if (st.files.length >= 5) { toast('最多 5 个附件', true); return; }
      if (file.size > MAIL_MAX_FILE) { toast('「' + file.name + '」超过 10MB', true); return; }
      var reader = new FileReader();
      reader.onload = function () {
        var raw = String(reader.result || '');
        var content = raw.slice(raw.indexOf(',') + 1);
        if (total + content.length > MAIL_MAX_TOTAL) { toast('附件总大小超过 20MB，请分开发送', true); return; }
        total += content.length;
        st.files.push({
          name: file.name || '附件',
          mime: file.type || 'application/octet-stream',
          size: file.size || 0,
          content: content
        });
        renderMailFiles(st);
        mailComposeTouch(st);
      };
      reader.onerror = function () { toast('读取「' + file.name + '」失败', true); };
      reader.readAsDataURL(file);
    });
  }

  function renderMailFiles(st) {
    if (!st.attBox) return;
    clear(st.attBox);
    st.files.forEach(function (f, i) {
      var row = ce('div', 'mailc-file');
      row.appendChild(icon('i-paperclip'));
      row.appendChild(ce('span', 'mailc-file-name', f.name));
      row.appendChild(ce('small', '', fmtSize(f.size)));
      var x = ce('button', 'mailc-file-x', '×');
      x.type = 'button';
      x.title = '移除附件';
      x.addEventListener('click', function () {
        st.files.splice(i, 1);
        renderMailFiles(st);
        mailComposeTouch(st);
      });
      row.appendChild(x);
      st.attBox.appendChild(row);
    });
    if (st.attachHint) st.attachHint.hidden = st.files.length > 0;
  }

  /* ------------------------------ 数据加载 ------------------------------ */

  function mailComposeLoad(st, opts) {
    var needMe = api('/api/mail/me').then(function (d) {
      mailState.address = d.address || '';
      mailState.defaultAddress = d.defaultAddress || d.address || '';
      mailState.aliases = d.aliases || [];
      mailState.addresses = d.addresses || [];
      var merged = enabledAddresses().concat(st.addresses || []);
      st.addresses = merged.filter(function (a, i) {
        return a && merged.indexOf(a) === i;
      });
      if (!st.from) st.from = mailState.defaultAddress || mailState.address;
      if (st.renderFrom) st.renderFrom();
    }).catch(function () { /* 忽略 */ });

    var needMail = null;
    if (opts.draftId) {
      needMail = api('/api/mail/' + encodeURIComponent(opts.draftId)).then(function (d) {
        var m = d.mail || {};
        st.id = m.id || st.id;
        st.from = m.fromAddr || st.from;
        st.subject = m.subject === '(无主题)' ? '' : (m.subject || '');
        st.replyToId = m.replyToId || '';
        st.toField.set(mailSplitAddr(m.toAddr));
        st.ccField.set(mailSplitAddr(m.ccAddr));
        st.bccField.set(mailSplitAddr(m.bccAddr));
        st.subjectEl.value = st.subject;
        if (m.bodyHtml) st.editor.innerHTML = m.bodyHtml;
        else st.editor.textContent = m.bodyText || '';
        st.files = (m.attachments || []).filter(function (a) { return a.content; }).map(function (a) {
          return { name: a.filename || '附件', mime: a.mime, size: a.size, content: a.content };
        });
        renderMailFiles(st);
      });
    } else if (opts.replyId || opts.forwardId) {
      var id = opts.replyId || opts.forwardId;
      needMail = api('/api/mail/' + encodeURIComponent(id)).then(function (d) {
        var m = d.mail || {};
        if (opts.replyId) {
          st.toField.set([m.fromAddr]);
          st.subjectEl.value = /^re\s*:/i.test(m.subject || '') ? m.subject : ('Re: ' + (m.subject || ''));
          st.replyToId = m.id || '';
          var extra = mailSplitAddr(m.ccAddr).filter(function (a) {
            return a !== m.fromAddr && st.addresses.indexOf(a) < 0;
          });
          if (extra.length) {
            st.ccField.set(extra);
            if (st.showCc) st.showCc();
          }
        } else {
          var subj = mailStripPrefix(m.subject === '(无主题)' ? '' : m.subject, 'fwd');
          st.subjectEl.value = 'Fwd: ' + subj;
        }
        st.subject = st.subjectEl.value;
        // 引用原文用 QQ 邮箱那种折叠块，比一串「原始邮件」横线清爽
        st.editor.innerHTML = '<div><br></div>' + mailQuoteHtml(m);
      });
    }

    Promise.all([needMe, needMail]).then(function () {
      // 草稿/回复内容加载完才允许发送，避免点到半加载状态
      st.ready = true;
      if (st.sendBtn) st.sendBtn.disabled = false;
      // 只把焦点放在收件人上：延迟聚焦正文会抢走正在输入的内容
      if (!st.to.length) st.toField.focus();
      else if (st.editor) st.editor.focus();
    }).catch(function (e) {
      st.ready = true;
      if (st.sendBtn) st.sendBtn.disabled = false;
      toast(e.message, true);
    });
  }

  /* ------------------------------ 草稿 ------------------------------ */

  function mailComposeTouch(st) {
    if (!st || st.sending) return;
    st.dirty = true;
    st.rev = (st.rev || 0) + 1;
    clearTimeout(st.saveTimer);
    st.saveTimer = setTimeout(function () { mailComposeSave(st, true); }, 900);
  }

  function mailComposeHtml(st) {
    var editor = st.editor;
    if (!editor) return '';
    var html = editor.innerHTML || '';
    if (!/<(div|br|p|b|i|u|span|ul|ol|li|a|blockquote)\b/i.test(html)) {
      return mailTextToHtml(editor.innerText || '');
    }
    return html.replace(/<br>\s*$/i, '');
  }

  function mailComposePayload(st) {
    var text = st.editor ? (st.editor.innerText || '') : '';
    return {
      id: st.id || '',
      draftId: st.id || '',
      from: st.from,
      to: st.to,
      cc: st.cc,
      bcc: st.bcc,
      subject: st.subjectEl ? st.subjectEl.value : '',
      text: text,
      html: mailComposeHtml(st),
      replyToId: st.replyToId || '',
      attachments: st.files.map(function (f) {
        return { name: f.name, mime: f.mime, content: f.content };
      })
    };
  }

  function mailComposeEmpty(payload) {
    return !payload.to.length && !payload.cc.length && !payload.bcc.length
      && !String(payload.subject || '').trim() && !String(payload.text || '').trim()
      && !payload.attachments.length;
  }

  function mailComposeSave(st, silent) {
    if (!st || st.sending) return Promise.resolve();
    clearTimeout(st.saveTimer);
    var payload = mailComposePayload(st);
    if (mailComposeEmpty(payload)) return Promise.resolve();
    // 上一笔保存还没回来：记一下，等它完成后把最新内容再存一次
    if (st.saving) {
      st.savePending = true;
      return st.savePromise || Promise.resolve();
    }
    var rev = st.rev || 0;
    st.saving = true;
    st.savePromise = api('/api/mail/drafts', { method: 'POST', body: payload }).then(function (d) {
      st.saving = false;
      st.savePromise = null;
      if (d.id) st.id = d.id;
      // 保存期间又改过内容就保持 dirty，下面会自动补存一次
      if (rev === (st.rev || 0)) st.dirty = false;
      if (!silent) toast('草稿已保存');
      if (st.savePending || (st.dirty && rev !== (st.rev || 0))) {
        st.savePending = false;
        return mailComposeSave(st, true);
      }
      return d;
    }).catch(function (e) {
      st.saving = false;
      st.savePromise = null;
      if (!silent) toast(e.message, true);
    });
    return st.savePromise;
  }

  function mailComposeSend(st) {
    if (!st || st.sending) return;
    if (!st.ready) { toast('内容还在加载，稍等一下', true); return; }
    // 草稿自动保存还在飞行中：先等它落库，否则发完信草稿可能又被写回来
    if (st.saving) {
      if (!st.sendQueued) {
        st.sendQueued = true;
        (st.savePromise || Promise.resolve()).then(function () {
          st.sendQueued = false;
          mailComposeSend(st);
        });
      }
      return;
    }
    var payload = mailComposePayload(st);
    if (!payload.to.length) { toast('请先填写收件人', true); st.toField.focus(); return; }
    if (!String(payload.text || '').trim() && payload.html.replace(/<[^>]+>/g, '').trim() === '') {
      toast('正文不能为空', true);
      st.editor.focus();
      return;
    }
    st.sending = true;
    clearTimeout(st.saveTimer);
    st.sendBtn.disabled = true;
    st.sendBtn.textContent = '发送中…';

    api('/api/mail/send', { method: 'POST', body: payload }).then(function () {
      st.dirty = false;
      toast('邮件已发送');
      if (mailState.folder === 'draft') mailState.folder = 'inbox';
      go('/mail');
    }).catch(function (e) {
      st.sending = false;
      st.sendBtn.disabled = false;
      st.sendBtn.textContent = '发送';
      toast(e.message, true);
      // 发送失败时把内容存成草稿，别让用户白写
      mailComposeSave(st, true);
    });
  }

  function mailComposeDiscard(st) {
    if (!st) return;
    clearTimeout(st.saveTimer);
    if (st.saving) {
      if (!st.discardQueued) {
        st.discardQueued = true;
        (st.savePromise || Promise.resolve()).then(function () {
          st.discardQueued = false;
          mailComposeDiscard(st);
        });
      }
      return;
    }
    if (!st.id) { go('/mail'); return; }
    uiConfirm({ message: '丢弃这封草稿？丢弃后无法恢复。', okText: '丢弃' }).then(function (ok) {
      if (!ok) return;
      api('/api/mail/drafts/' + encodeURIComponent(st.id), { method: 'DELETE' })
        .then(function () { toast('草稿已丢弃'); go('/mail'); })
        .catch(function (e) { toast(e.message, true); });
    });
  }
