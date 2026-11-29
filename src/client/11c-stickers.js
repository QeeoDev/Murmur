  /* ---------------------------- 表情 / 贴纸 / 表情包 ---------------------------- */
  // 一个面板、底栏三个 tab：
  //   表情   —— 插入小 emoji 到输入框
  //   贴纸   —— 大号 emoji，塞进输入框，随消息一起发
  //   表情包 —— 自己添加的图片表情（最长边 240px，小图不放大），也是塞进输入框
  // 图片本体存 R2（/api/upload?scope=sticker），索引在 stickers 表。

  var STICKER_MAX_PX = 240;
  var STICKER_FILE_MAX = 8 * 1024 * 1024;

  var STICKER_TABS = [
    { id: 'emoji', icon: 'i-smile', label: '表情' },
    { id: 'sticker', icon: 'i-emoji', label: '贴纸' },
    { id: 'kaomoji', icon: 'i-chat', label: '颜文字' },
    { id: 'mine', icon: 'i-heart', label: '表情包' }
  ];

  var KAOMOJI_LIST = [
    '(・ω・)', '(￣▽￣)', '(≧▽≦)', '(¬‿¬)', '(⊙_⊙)', '(°ロ°)',
    '(╯°□°）╯︵ ┻━┻', '┬─┬ ノ( ゜-゜ノ)', '(づ｡◕‿‿◕｡)づ', '(｡•́︿•̀｡)',
    '(๑•̀ㅂ•́)و✧', '(ง •̀_•́)ง', '( ͡° ͜ʖ ͡°)', '(´･ω･`)', '(｡･ω･｡)',
    '(๑>؂<๑)', '(⁄ ⁄•⁄ω⁄•⁄ ⁄)', '(＾▽＾)', '(；一_一)', '(¯﹃¯)',
    '( ఠ_ఠ )', '(☞ﾟヮﾟ)☞', '☜(ﾟヮﾟ☜)', '(ノಠ益ಠ)ノ', 'ಠ_ಠ',
    '(•‿•)', '(◕‿◕✿)', '(｡◕‿◕｡)', '(づ￣ ³￣)づ', '(っ˘ω˘ς)',
    '(=^･ω･^=)', '(๑•́ ₃ •̀๑)', '( ˘ ³˘)♥', 'ヾ(≧▽≦*)o', '(o´▽`o)',
    '(＾ω＾)', '(・∀・)', '(°∀°)', '(￣ω￣;)', '(；´д｀)ゞ',
    '༼ つ ◕_◕ ༽つ', '(☞ﾟ∀ﾟ)☞', '(╥﹏╥)', '(ಥ_ಥ)', '(๑•́ω•̀๑)',
    '(๑˃̵ᴗ˂̵)و', '(｡・ω・｡)ﾉ♡', '(๑•̀ㅁ•́๑)✧', '(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧'
  ];

  function stickerState() {
    if (!S.stickers) S.stickers = { loaded: false, loading: false, list: [], tab: 'mine' };
    return S.stickers;
  }

  function loadStickers(force) {
    var st = stickerState();
    if (st.loading || (st.loaded && !force)) return Promise.resolve(st.list);
    st.loading = true;
    return api('/api/stickers').then(function (d) {
      st.list = d.stickers || [];
      st.loaded = true;
      st.loading = false;
      return st.list;
    }).catch(function (e) {
      st.loading = false;
      toast(e.message, true);
      return st.list;
    });
  }

  function hideStickerPop() {
    var pop = $('#stickerPop');
    if (pop) pop.hidden = true;
  }

  /* ------------------------- 输入框里的待发表情 ------------------------- */

  function stickerPending() {
    if (!S.stickerPending) S.stickerPending = [];
    return S.stickerPending;
  }

  function removePendingSticker(item) {
    var list = stickerPending();
    var at = list.indexOf(item);
    if (at >= 0) list.splice(at, 1);
    if (item && item.node && item.node.parentNode) item.node.parentNode.removeChild(item.node);
  }

  function clearStickerPending() {
    stickerPending().forEach(function (it) {
      if (it && it.node && it.node.parentNode) it.node.parentNode.removeChild(it.node);
    });
    S.stickerPending = [];
  }

  // 用户直接在输入框里删掉表情时，同步丢掉待发列表
  function syncPendingStickers() {
    var list = stickerPending();
    if (!list.length) return;
    var input = composerEl();
    S.stickerPending = list.filter(function (it) {
      return !!(it && it.node && input && input.contains(it.node));
    });
  }

  function addPendingSticker(item) {
    if (!S.activeId) { toast('先打开一个会话', true); return; }
    var list = stickerPending();
    if (list.length >= 20) { toast('一次最多放 20 个表情', true); return; }
    var chip = ce('span', 'composer-media composer-sticker');
    chip.setAttribute('contenteditable', 'false');
    if (item.media) {
      chip.setAttribute('data-sticker', item.media.id);
      var img = ce('img');
      img.src = '/api/media/' + item.media.id;
      img.alt = '表情';
      chip.appendChild(img);
    } else {
      chip.setAttribute('data-sticker-emoji', item.emoji || '');
      chip.appendChild(ce('span', 'composer-sticker-emoji', item.emoji || '🙂'));
    }
    var pending = { media: item.media || null, emoji: item.emoji || '', node: chip };
    var cancel = ce('button', 'composer-media-x', '×');
    cancel.type = 'button';
    cancel.title = '取消这个表情';
    cancel.setAttribute('aria-label', '取消这个表情');
    cancel.addEventListener('mousedown', function (e) { e.preventDefault(); });
    cancel.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      removePendingSticker(pending);
      composerChanged();
    });
    chip.appendChild(cancel);
    list.push(pending);
    insertNodeAtCaret(chip);
    resizeInput();
    composerChanged();
  }

  // 点表情 / 贴纸：面板立刻收起；输入框里已经有内容时插到光标处跟着一起发，
  // 否则直接发出去（点一下即发，不用再按发送）
  function stickerClicked(item) {
    hideStickerPop();
    var busy = composerHasText() || S.attach.length > 0 || stickerPending().length > 0;
    if (busy) {
      addPendingSticker(item);
      return;
    }
    if (!S.activeId) { toast('先打开一个会话', true); return; }
    if (item.media) sendMessage('sticker', '', item.media);
    else sendMessage('sticker', item.emoji || '', null);
    if (window.innerWidth > 760) focusComposerEnd();
  }

  /* ------------------------------ 表情包管理 ------------------------------ */

  // 表情包尺寸：最长边不超过 240px，原图更小就保持原样
  function resizeStickerBlob(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth || 0;
        var h = img.naturalHeight || 0;
        if (!w || !h) {
          URL.revokeObjectURL(url);
          reject(new Error('图片无法识别'));
          return;
        }
        var scale = Math.min(1, STICKER_MAX_PX / Math.max(w, h));
        var outW = Math.max(1, Math.round(w * scale));
        var outH = Math.max(1, Math.round(h * scale));
        // 动图必须原样上传：canvas 重绘会把多帧压成一张静态图
        if (blob.type === 'image/gif') {
          URL.revokeObjectURL(url);
          if (blob.size > STICKER_FILE_MAX) {
            reject(new Error('动图太大了（上限 8MB）'));
            return;
          }
          resolve({ blob: blob, width: w, height: h, name: 'sticker.gif' });
          return;
        }
        try {
          var canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          canvas.getContext('2d').drawImage(img, 0, 0, outW, outH);
          URL.revokeObjectURL(url);
          canvas.toBlob(function (out) {
            if (!out) { reject(new Error('处理图片失败')); return; }
            resolve({ blob: out, width: outW, height: outH, name: 'sticker.png' });
          }, 'image/png');
        } catch (e) {
          URL.revokeObjectURL(url);
          reject(e);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('图片无法识别'));
      };
      img.src = url;
    });
  }

  function uploadStickerData(blob, name, width, height) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload?scope=sticker');
      xhr.withCredentials = true;
      xhr.setRequestHeader('x-mm-csrf', '1');
      xhr.onload = function () {
        var d = {};
        try { d = JSON.parse(xhr.responseText || '{}'); } catch (e) { d = {}; }
        if (xhr.status >= 200 && xhr.status < 300 && d.ok) resolve(d.media);
        else reject(new Error(d.error || '上传失败'));
      };
      xhr.onerror = function () { reject(new Error('网络异常，上传失败')); };
      var fd = new FormData();
      fd.append('file', blob, name || ('sticker-' + Date.now() + '.png'));
      fd.append('width', String(width || 0));
      fd.append('height', String(height || 0));
      xhr.send(fd);
    });
  }

  // 图片 → 表情包：先缩到表情尺寸再上传，最后登记到 stickers
  function saveStickerFromBlob(blob) {
    if (!blob) return Promise.reject(new Error('没有图片'));
    if (blob.size > STICKER_FILE_MAX) return Promise.reject(new Error('图片太大了（上限 8MB）'));
    return resizeStickerBlob(blob)
      .then(function (out) { return uploadStickerData(out.blob, out.name, out.width, out.height); })
      .then(function (media) {
        return api('/api/stickers', { method: 'POST', body: { mediaId: media.id } });
      })
      .then(function (d) {
        var st = stickerState();
        if (d && d.sticker) st.list.unshift(d.sticker);
        st.loaded = true;
        st.loading = false;
        renderStickerPanel($('#stickerPop'));
        return d;
      });
  }

  function addStickerFromMessage(m) {
    var ids = messageImageIds(m);
    if (!ids.length) { toast('这条消息里没有图片', true); return; }
    toast('正在添加为表情包…');
    fetch('/api/media/' + ids[0], { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('图片读取失败');
        return res.blob();
      })
      .then(saveStickerFromBlob)
      .then(function (d) {
        toast(d && d.duplicate ? '这个表情已经有了' : '已添加为表情包');
      })
      .catch(function (e) { toast(e.message, true); });
  }

  function stickerFileInput() {
    var input = $('#stickerInput');
    if (input) return input;
    input = document.createElement('input');
    input.type = 'file';
    input.id = 'stickerInput';
    input.accept = 'image/jpeg,image/png,image/gif,image/webp';
    input.multiple = true;
    input.hidden = true;
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.value = '';
      files.slice(0, 9).forEach(function (file) {
        saveStickerFromBlob(file).then(function (d) {
          toast(d && d.duplicate ? '这个表情已经有了' : '已添加表情包');
        }).catch(function (e) { toast(e.message, true); });
      });
    });
    document.body.appendChild(input);
    return input;
  }

  /* -------------------------------- 面板渲染 -------------------------------- */

  function stickerTile(sticker) {
    var tile = ce('button', 'sticker-tile');
    tile.type = 'button';
    tile.title = (sticker.name || '表情') + '（右键删除）';
    var img = ce('img');
    img.src = '/api/media/' + sticker.media.id;
    img.alt = sticker.name || '表情';
    img.loading = 'lazy';
    tile.appendChild(img);
    tile.addEventListener('click', function (e) {
      e.stopPropagation();
      stickerClicked({ media: sticker.media });
    });
    tile.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      e.stopPropagation();
      uiConfirm({ message: '删除这个表情包？', okText: '删除' }).then(function (ok) {
        if (!ok) return;
        api('/api/stickers/' + sticker.id, { method: 'DELETE' }).then(function () {
          var st = stickerState();
          st.list = st.list.filter(function (x) { return x.id !== sticker.id; });
          renderStickerPanel($('#stickerPop'));
          toast('已删除表情');
        }).catch(function (err) { toast(err.message, true); });
      });
    });
    return tile;
  }

  function renderStickerPanel(panel) {
    if (!panel) return;
    var st = stickerState();
    clear(panel);

    var grid = ce('div', 'sticker-grid');
    if (st.tab === 'emoji') {
      EMOJI_LIST.forEach(function (emoji) {
        var btn = ce('button', 'sticker-emoji', emoji);
        btn.type = 'button';
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          hideStickerPop();
          insertEmojiAtCursor(emoji);
        });
        grid.appendChild(btn);
      });
    } else if (st.tab === 'sticker') {
      STICKER_LIST.forEach(function (emoji) {
        var btn = ce('button', 'sticker-emoji is-big', emoji);
        btn.type = 'button';
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          stickerClicked({ emoji: emoji });
        });
        grid.appendChild(btn);
      });
    } else if (st.tab === 'kaomoji') {
      grid.className = 'sticker-grid is-kao';
      KAOMOJI_LIST.forEach(function (kao) {
        var btn = ce('button', 'sticker-kao', kao);
        btn.type = 'button';
        btn.title = '插入颜文字';
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          hideStickerPop();
          insertEmojiAtCursor(kao);
        });
        grid.appendChild(btn);
      });
    } else {
      var add = ce('button', 'sticker-tile is-add');
      add.type = 'button';
      add.title = '添加表情包图片';
      add.appendChild(icon('i-plus'));
      add.addEventListener('click', function (e) {
        e.stopPropagation();
        stickerFileInput().click();
      });
      grid.appendChild(add);
      st.list.forEach(function (s) { grid.appendChild(stickerTile(s)); });
      if (!st.loaded) grid.appendChild(ce('div', 'sticker-hint', '加载中…'));
      else if (!st.list.length) {
        grid.appendChild(ce('div', 'sticker-hint', '右键图片消息「添加为表情包」，或点 ＋ 上传'));
      }
    }
    panel.appendChild(grid);

    var bar = ce('div', 'sticker-bar');
    STICKER_TABS.forEach(function (t) {
      var btn = ce('button', 'sticker-tab' + (st.tab === t.id ? ' is-on' : ''));
      btn.type = 'button';
      btn.title = t.label;
      btn.appendChild(icon(t.icon));
      btn.appendChild(ce('span', '', t.label));
      // 切 tab 会重绘面板：必须阻止冒泡，否则 document 的「点外部关闭」会把卡片关掉
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (st.tab === t.id) return;
        st.tab = t.id;
        renderStickerPanel(panel);
        if (t.id === 'mine' && !st.loaded) {
          loadStickers().then(function () { renderStickerPanel(panel); });
        }
      });
      bar.appendChild(btn);
    });
    panel.appendChild(bar);
  }

  function openStickerPicker() {
    var pop = $('#stickerPop');
    if (!pop) return;
    if (!pop.hidden) { pop.hidden = true; return; }
    var mention = $('#mentionPop');
    if (mention) mention.hidden = true;
    var modePop = $('#imgModePop');
    if (modePop) modePop.hidden = true;
    pop.hidden = false;
    var st = stickerState();
    renderStickerPanel(pop);
    if (!st.loaded) loadStickers().then(function () { renderStickerPanel(pop); });
  }
