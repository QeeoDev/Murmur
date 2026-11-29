  /* -------------------------------- 上传 ---------------------------------- */

  function attachmentKind(file) {
    var mime = String(file.type || '');
    if (mime.indexOf('image/') === 0) return 'image';
    if (mime.indexOf('video/') === 0) return 'video';
    if (mime.indexOf('audio/') === 0) return 'voice';
    return 'file';
  }

  function getImageMeta(file, cb) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var w = img.naturalWidth || 0;
      var h = img.naturalHeight || 0;
      URL.revokeObjectURL(url);
      cb(w, h);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      cb(0, 0);
    };
    img.src = url;
  }

  function getVideoMeta(file, cb) {
    var url = URL.createObjectURL(file);
    var video = document.createElement('video');
    var done = false;
    function finish(w, h) {
      if (done) return;
      done = true;
      URL.revokeObjectURL(url);
      cb(w || 0, h || 0);
    }
    video.preload = 'metadata';
    video.onloadedmetadata = function () { finish(video.videoWidth, video.videoHeight); };
    video.onerror = function () { finish(0, 0); };
    setTimeout(function () { finish(0, 0); }, 3000);
    video.src = url;
  }

  function compressImage(file, cb) {
    if (file.type === 'image/gif') {
      getImageMeta(file, function (w, h) { cb(file, w, h); });
      return;
    }
    getImageMeta(file, function (w, h) {
      if (!w || !h) { cb(file, 0, 0); return; }
      var max = 1600;
      var scale = Math.min(1, max / Math.max(w, h));
      var outW = Math.max(1, Math.round(w * scale));
      var outH = Math.max(1, Math.round(h * scale));
      if (file.size < 450 * 1024 && scale === 1) { cb(file, w, h); return; }
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, outW, outH);
        URL.revokeObjectURL(url);
        canvas.toBlob(function (blob) {
          if (!blob) { cb(file, w, h); return; }
          var name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
          cb(new File([blob], name, { type: 'image/jpeg' }), outW, outH);
        }, 'image/jpeg', 0.86);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        cb(file, w, h);
      };
      img.src = url;
    });
  }

  // 待发送附件是一个列表：粘贴/选择多张图片就是多个行内缩略图，不再互相替换。
  function findAttachment(id) {
    for (var i = 0; i < S.attach.length; i++) {
      if (S.attach[i].id === id) return S.attach[i];
    }
    return null;
  }

  function prepareAttachment(file) {
    if (!file || !S.activeId) return;
    if (file.size > 25 * 1024 * 1024) {
      toast('文件不能超过 25MB', true);
      return;
    }
    // 单张模式沿用旧交互：一次一张，预览显示在输入框上方
    var single = (S.imgMode || 'single') === 'single';
    if (single) clearAttachment();
    var item = {
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      file: file,
      kind: attachmentKind(file),
      width: 0,
      height: 0
    };
    S.attach.push(item);
    // 先出预览，压缩/取元信息在后台完成，用户不用等
    if (single) renderAttachStrip();
    else renderAttachChip(item);
    if (item.kind === 'image') {
      compressImage(file, function (ready, w, h) {
        if (findAttachment(item.id) !== item) return;
        item.file = ready;
        item.width = w || 0;
        item.height = h || 0;
        if (single) renderAttachStrip();
      });
    } else if (item.kind === 'video') {
      getVideoMeta(file, function (w, h) {
        if (findAttachment(item.id) !== item) return;
        item.width = w || 0;
        item.height = h || 0;
      });
    }
  }

  // 单张模式：输入框上方的附件预览条
  function renderAttachStrip() {
    var strip = $('#attachStrip');
    if (!strip) return;
    var item = S.attach[0];
    if (!item || (S.imgMode || 'single') !== 'single') {
      strip.hidden = true;
      return;
    }
    strip.hidden = false;
    var thumb = $('#attachThumb');
    clear(thumb);
    if (item.kind === 'image') {
      if (item.url) URL.revokeObjectURL(item.url);
      item.url = URL.createObjectURL(item.file);
      var img = ce('img');
      img.src = item.url;
      img.alt = '待发送图片';
      img.addEventListener('load', function () { resizeInput(); });
      thumb.appendChild(img);
    } else {
      thumb.appendChild(ce('div', 'attach-icon',
        item.kind === 'video' ? '▶' : (item.kind === 'voice' ? '♪' : '📄')));
    }
    $('#attachName').textContent = item.file.name || '附件';
    $('#attachSize').textContent = fmtSize(item.file.size) +
      (item.width ? ' · ' + item.width + '×' + item.height : '');
    var bar = $('#uploadBar');
    if (bar) bar.style.width = '0%';
    item.bar = bar;
    resizeInput();
  }

  // 单个附件以缩略图的形式停在输入框光标处（和 QQ 一样）
  function renderAttachChip(item) {
    var input = composerEl();
    if (!input) return;
    var file = item.file;
    var isImage = item.kind === 'image';
    var chip = ce('span', 'composer-media' + (isImage ? '' : ' composer-media-file'));
    chip.setAttribute('contenteditable', 'false');
    chip.setAttribute('data-attach', item.id);
    chip.title = (file.name || '附件') + ' · ' + fmtSize(file.size);
    if (isImage) {
      item.url = URL.createObjectURL(file);
      var img = ce('img');
      img.src = item.url;
      img.alt = '待发送图片';
      // 图片解码完成后才知道真实尺寸，这时重新量一次输入框高度，
      // 否则缩略图会撑出边框（高度看起来“不会变”）。
      img.addEventListener('load', function () { resizeInput(); });
      chip.appendChild(img);
    } else {
      chip.appendChild(ce('span', 'composer-media-icon',
        item.kind === 'video' ? '▶' : (item.kind === 'voice' ? '♪' : '📄')));
      chip.appendChild(ce('span', 'composer-media-name', file.name || '附件'));
    }
    var track = ce('span', 'composer-media-bar');
    item.bar = ce('i');
    track.appendChild(item.bar);
    chip.appendChild(track);
    var cancel = ce('button', 'composer-media-x', '×');
    cancel.type = 'button';
    cancel.title = '取消这张附件';
    cancel.setAttribute('aria-label', '取消这张附件');
    cancel.addEventListener('mousedown', function (e) { e.preventDefault(); });
    cancel.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      removeAttachment(item.id);
      composerChanged();
    });
    chip.appendChild(cancel);
    item.node = chip;
    insertNodeAtCaret(chip);
    resizeInput();
  }

  function detachChipNode(item) {
    if (item.url) {
      URL.revokeObjectURL(item.url);
      item.url = '';
    }
    if (item.node && item.node.parentNode) item.node.parentNode.removeChild(item.node);
    item.node = null;
  }

  function removeAttachment(id) {
    for (var i = 0; i < S.attach.length; i++) {
      if (S.attach[i].id !== id) continue;
      detachChipNode(S.attach[i]);
      S.attach.splice(i, 1);
      return;
    }
  }

  function clearAttachment() {
    S.attach.forEach(detachChipNode);
    S.attach = [];
    removeAttachChip();
    var strip = $('#attachStrip');
    if (strip) strip.hidden = true;
    var bar = $('#uploadBar');
    if (bar) bar.style.width = '0%';
  }

  // 切换「单张 / 多图 / 混合」发送方式
  function setImgMode(mode) {
    if (mode !== 'single' && mode !== 'grid' && mode !== 'mixed') return;
    if (S.imgMode === mode) return;
    // 单张模式只保留一张：切换过去时丢掉多出来的
    if (mode === 'single' && S.attach.length > 1) {
      while (S.attach.length > 1) {
        var extra = S.attach.pop();
        detachChipNode(extra);
      }
    }
    S.imgMode = mode;
    try { localStorage.setItem('murmur:imgmode', mode); } catch (e) { /* 忽略 */ }
    var fileInput = $('#imgInput');
    if (fileInput) fileInput.multiple = mode !== 'single';
    // 预览形式要跟着换：单张走上方预览条，其它走输入框行内缩略图
    var items = S.attach.slice();
    S.attach = [];
    removeAttachChip();
    items.forEach(function (item) {
      S.attach.push(item);
      if (mode === 'single') {
        if (item.node && item.node.parentNode) item.node.parentNode.removeChild(item.node);
        item.node = null;
      } else {
        if (item.node && item.node.parentNode) item.node.parentNode.removeChild(item.node);
        item.node = null;
        renderAttachChip(item);
      }
    });
    if (mode === 'single') renderAttachStrip();
    else {
      var strip = $('#attachStrip');
      if (strip) strip.hidden = true;
    }
    if (typeof updateImgModeLabel === 'function') updateImgModeLabel();
    resizeInput();
  }

  // 用户直接在输入框里删掉缩略图时，同步丢掉对应的待发送附件
  function syncAttachments() {
    if (!S.attach.length) return;
    var input = composerEl();
    var alive = [];
    S.attach.forEach(function (item) {
      // 单张模式走上方预览条，本来就没有行内节点
      if (!item.node) { alive.push(item); return; }
      if (input && input.contains(item.node)) {
        alive.push(item);
        return;
      }
      if (item.url) {
        URL.revokeObjectURL(item.url);
        item.url = '';
      }
    });
    if (alive.length !== S.attach.length) S.attach = alive;
  }

  function uploadOne(item, convId) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload?conv=' + encodeURIComponent(convId));
      xhr.withCredentials = true;
      xhr.setRequestHeader('x-mm-csrf', '1');
      xhr.upload.onprogress = function (e) {
        if (!e.lengthComputable || !item.bar) return;
        item.bar.style.width = Math.round((e.loaded / e.total) * 100) + '%';
      };
      xhr.onload = function () {
        var d = {};
        try { d = JSON.parse(xhr.responseText || '{}'); } catch (err) { /* 忽略 */ }
        if (xhr.status >= 200 && xhr.status < 300 && d.ok) {
          if (item.bar) item.bar.style.width = '100%';
          resolve(d.media);
        } else {
          reject(new Error(d.error || '上传失败'));
        }
      };
      xhr.onerror = function () { reject(new Error('网络异常，上传失败')); };
      var fd = new FormData();
      fd.append('file', item.file);
      fd.append('width', String(item.width || 0));
      fd.append('height', String(item.height || 0));
      xhr.send(fd);
    });
  }

  // 依次上传全部待发送附件，返回和 S.attach 同序的媒体列表
  function uploadPending() {
    if (!S.attach.length || !S.activeId) return Promise.reject(new Error('没有待发送附件'));
    var convId = S.activeId;
    var items = S.attach.slice();
    var media = [];
    S.uploading = true;
    var btn = $('#sendBtn');
    if (btn) btn.disabled = true;
    var chain = Promise.resolve();
    items.forEach(function (item) {
      chain = chain.then(function () {
        return uploadOne(item, convId);
      }).then(function (m) { media.push(m); });
    });
    return chain.then(function () {
      S.uploading = false;
      resizeInput();
      return { items: items, media: media };
    }, function (e) {
      S.uploading = false;
      resizeInput();
      throw e;
    });
  }

  /* --------------------------------- 语音 ---------------------------------- */
  // 点麦克风开始录音，输入框上方出现录音条：计时、波形、取消/发送。
  // 录完直接上传并发成一条语音消息，不再先塞进输入框等回车。

  var VOICE_MAX_SEC = 60;
  var voiceRecorder = null;
  var voiceChunks = [];
  var voiceTick = 0;
  var voiceStartedAt = 0;
  var voiceStream = null;
  var voiceCancelled = false;

  function voiceClock(sec) {
    var s = Math.max(0, Math.round(sec || 0));
    return Math.floor(s / 60) + ':' + pad2(s % 60);
  }

  function showRecordBar(on) {
    var bar = $('#recordBar');
    if (bar) bar.hidden = !on;
    var btn = $('#micBtn');
    if (btn) btn.classList.toggle('is-recording', !!on);
    var time = $('#recordTime');
    if (on && time) time.textContent = '0:00';
  }

  function stopVoiceTick() {
    if (voiceTick) clearInterval(voiceTick);
    voiceTick = 0;
  }

  function startVoiceTick() {
    stopVoiceTick();
    voiceStartedAt = Date.now();
    voiceTick = setInterval(function () {
      var sec = (Date.now() - voiceStartedAt) / 1000;
      var time = $('#recordTime');
      if (time) time.textContent = voiceClock(sec);
      if (sec >= VOICE_MAX_SEC) stopVoiceRecord(true);
    }, 200);
  }

  function stopVoiceRecord(send) {
    if (voiceRecorder && voiceRecorder.state === 'recording') {
      voiceCancelled = !send;
      voiceRecorder.stop();
    }
  }

  // 语音上传完直接作为一条消息发出去
  function sendVoiceBlob(blob, sec) {
    if (!S.activeId || !blob) return;
    var convId = S.activeId;
    var name = 'voice-' + Date.now() + '.webm';
    var file = new File([blob], name, { type: blob.type || 'audio/webm' });
    S.uploading = true;
    resizeInput();
    uploadOne({ file: file, width: 0, height: 0 }, convId).then(function (media) {
      S.uploading = false;
      resizeInput();
      if (S.activeId !== convId) { toast('已切换到其他会话，语音没有发送', true); return; }
      if (sec) media.seconds = sec;
      sendMessage('voice', '', media);
    }).catch(function (e) {
      S.uploading = false;
      resizeInput();
      toast(e.message || '语音发送失败', true);
    });
  }

  function toggleVoiceRecord() {
    if (voiceRecorder && voiceRecorder.state === 'recording') {
      stopVoiceRecord(true);
      return;
    }
    if (!S.activeId) { toast('先打开一个会话', true); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) {
      toast('当前浏览器不支持录音', true);
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      voiceChunks = [];
      voiceCancelled = false;
      voiceStream = stream;
      var recorder = new MediaRecorder(stream);
      voiceRecorder = recorder;
      recorder.ondataavailable = function (e) {
        if (e.data && e.data.size) voiceChunks.push(e.data);
      };
      recorder.onstop = function () {
        stopVoiceTick();
        if (voiceStream) voiceStream.getTracks().forEach(function (t) { t.stop(); });
        voiceStream = null;
        showRecordBar(false);
        var cancelled = voiceCancelled;
        voiceCancelled = false;
        voiceRecorder = null;
        var blob = new Blob(voiceChunks, { type: recorder.mimeType || 'audio/webm' });
        voiceChunks = [];
        var sec = Math.round((Date.now() - voiceStartedAt) / 1000);
        if (cancelled) return;
        if (blob.size < 800 || sec < 1) { toast('录音太短了', true); return; }
        sendVoiceBlob(blob, sec);
      };
      recorder.start();
      showRecordBar(true);
      startVoiceTick();
    }).catch(function () { toast('无法访问麦克风', true); });
  }

  function downloadMedia(id, name) {
    var a = document.createElement('a');
    a.href = '/api/media/' + id;
    a.setAttribute('download', name || 'file');
    a.setAttribute('rel', 'noopener');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }



  /* -------------------------------- 查看器 -------------------------------- */

  // 当前会话里的全部图片，按消息先后排列（查看器里左右翻的就是这个序列）
  function conversationImages() {
    var list = [];
    (S.msgs || []).forEach(function (m) {
      if (m.revokedAt) return;
      messageImageIds(m).forEach(function (id) {
        if (list.indexOf(id) < 0) list.push(id);
      });
    });
    return list;
  }

  function imageViewerList(ids) {
    return (ids || []).map(function (id) {
      return { src: '/api/media/' + id, kind: 'image' };
    });
  }

  // 打开会话里第几张图片：范围是整个会话，不只是当前这条消息
  function openConversationViewer(imageId) {
    var ids = conversationImages();
    var at = imageId ? ids.indexOf(imageId) : -1;
    if (at < 0) {
      ids = imageId ? [imageId] : [];
      at = 0;
    }
    openViewerList(imageViewerList(ids), at);
  }

  function openViewer(src, kind) {
    openViewerList([{ src: src, kind: kind || 'image' }], 0);
  }

  /* 多图查看器：左右翻页不循环，到头/到底给提示；支持键盘、滑动、缩放、旋转、下载 */
  function openViewerList(list, index) {
    var items = (list || []).filter(function (it) { return it && it.src; });
    if (!items.length) return;
    var at = Math.max(0, Math.min(items.length - 1, index || 0));
    var root = $('#viewerRoot');
    clear(root);
    var mask = ce('div', 'viewer');
    var kind = items[at].kind || 'image';

    function onKey(e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
      else if (e.key === 'Escape') { closeViewer(); }
      else if (e.key === '+' || e.key === '=') { zoomBy(1.18); }
      else if (e.key === '-') { zoomBy(0.85); }
    }
    function closeViewer() {
      document.removeEventListener('keydown', onKey);
      clear(root);
    }

    // 视频走完整播放器；语音还是单素材的音频条
    if (kind === 'video') {
      openVideoPlayer({ src: items[at].src, name: items[at].name || '视频' });
      return;
    }
    if (kind === 'voice') {
      var av = ce('audio', 'viewer-audio');
      av.controls = true;
      av.autoplay = true;
      av.src = items[at].src;
      mask.appendChild(av);
      var avClose = ce('button', 'viewer-btn viewer-close');
      avClose.title = '关闭';
      avClose.appendChild(icon('i-close'));
      avClose.addEventListener('click', closeViewer);
      mask.appendChild(avClose);
      mask.addEventListener('click', function (e) {
        if (e.target === mask) closeViewer();
      });
      document.addEventListener('keydown', onKey);
      root.appendChild(mask);
      return;
    }

    var stage = ce('div', 'viewer-stage');
    var media = ce('img', 'viewer-image');
    stage.appendChild(media);
    mask.appendChild(stage);

    var state = { scale: 1, rotate: 0, x: 0, y: 0 };
    function applyTransform() {
      media.style.transform = 'translate(' + state.x + 'px,' + state.y + 'px) rotate(' +
        state.rotate + 'deg) scale(' + state.scale + ')';
    }
    var zoomLabel = ce('span', 'viewer-zoom', '100%');
    function resetState() {
      state.scale = 1;
      state.rotate = 0;
      state.x = 0;
      state.y = 0;
      applyTransform();
      zoomLabel.textContent = '100%';
    }
    function zoomBy(factor) {
      state.scale = Math.max(0.25, Math.min(6, state.scale * factor));
      applyTransform();
      zoomLabel.textContent = Math.round(state.scale * 100) + '%';
    }
    function rotate(delta) {
      state.rotate += delta;
      applyTransform();
    }

    /* ---- 顶部：页码 + 关闭 ---- */
    var top = ce('div', 'viewer-top');
    var counter = null;
    if (items.length > 1) {
      counter = ce('div', 'viewer-count');
      top.appendChild(counter);
    }
    var close = ce('button', 'viewer-btn viewer-close');
    close.title = '关闭（Esc）';
    close.setAttribute('aria-label', '关闭');
    close.appendChild(icon('i-close'));
    close.addEventListener('click', closeViewer);
    top.appendChild(close);
    mask.appendChild(top);

    /* ---- 左右箭头：到头/到底变暗但仍可点，点了给提示 ---- */
    function arrowButton(dir) {
      var btn = ce('button', 'viewer-arrow viewer-' + dir);
      btn.setAttribute('aria-label', dir === 'prev' ? '上一张' : '下一张');
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', dir === 'prev' ? 'M15 5 8 12l7 7' : 'M9 5l7 7-7 7');
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', '2.2');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(path);
      btn.appendChild(svg);
      btn.addEventListener('click', function (e) { e.stopPropagation(); go(dir === 'prev' ? -1 : 1); });
      return btn;
    }
    var prev = null;
    var next = null;
    if (items.length > 1) {
      prev = arrowButton('prev');
      next = arrowButton('next');
      mask.appendChild(prev);
      mask.appendChild(next);
    }

    var hint = ce('div', 'viewer-hint');
    mask.appendChild(hint);
    var hintTimer = 0;
    function showHint(text) {
      hint.textContent = text;
      hint.classList.add('is-on');
      clearTimeout(hintTimer);
      hintTimer = setTimeout(function () { hint.classList.remove('is-on'); }, 1500);
    }
    function nudge(el) {
      if (!el) return;
      el.classList.remove('is-nudge');
      // 强制重排后再加类，动画才能重播
      void el.offsetWidth;
      el.classList.add('is-nudge');
    }

    /* ---- 底部工具条 ---- */
    var toolbar = ce('div', 'viewer-toolbar');
    function toolButton(iconId, title, fn) {
      var btn = ce('button', 'viewer-tool');
      btn.title = title;
      btn.setAttribute('aria-label', title);
      btn.appendChild(icon(iconId));
      btn.addEventListener('click', function (e) { e.stopPropagation(); fn(); });
      toolbar.appendChild(btn);
      return btn;
    }
    toolButton('i-zoom-out', '缩小（-）', function () { zoomBy(0.85); });
    toolbar.appendChild(zoomLabel);
    toolButton('i-zoom-in', '放大（+）', function () { zoomBy(1.18); });
    toolButton('i-rot-left', '向左旋转', function () { rotate(-90); });
    toolButton('i-rot-right', '向右旋转', function () { rotate(90); });
    // 点缩放数字可还原 1:1；这里换成下载（原来那枚按钮看着像全屏，容易误会）
    var dl = ce('button', 'viewer-tool viewer-download');
    dl.type = 'button';
    dl.title = '下载原图';
    dl.setAttribute('aria-label', '下载原图');
    dl.appendChild(icon('i-download'));
    dl.addEventListener('click', function (e) {
      e.stopPropagation();
      saveMediaAs(items[at].src, items[at].name || 'image');
    });
    toolbar.appendChild(dl);
    zoomLabel.addEventListener('click', resetState);
    mask.appendChild(toolbar);

    /* ---- 切换图片：预加载完成后再换，避免闪白 ---- */
    var token = 0;
    function show(index) {
      at = index;
      var my = ++token;
      media.classList.add('is-loading');
      var pre = new Image();
      var done = function () {
        if (my !== token) return;
        media.src = pre.src;
        media.classList.remove('is-loading');
        resetState();
      };
      pre.onload = done;
      pre.onerror = done;
      pre.src = items[at].src;
      renderNav();
    }
    function renderNav() {
      if (counter) counter.textContent = (at + 1) + ' / ' + items.length;
      if (prev) prev.classList.toggle('is-off', at <= 0);
      if (next) next.classList.toggle('is-off', at >= items.length - 1);
    }
    function go(delta) {
      if (items.length < 2) return;
      var target = at + delta;
      if (target < 0) {
        showHint('已经是第一张了');
        nudge(prev);
        return;
      }
      if (target >= items.length) {
        showHint('已经是最后一张了');
        nudge(next);
        return;
      }
      show(target);
    }
    document.addEventListener('keydown', onKey);

    /* ---- 滚轮缩放、拖动平移、双指捏合、单指左右滑动翻页、轻点关闭 ---- */
    stage.addEventListener('wheel', function (e) {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.12 : 0.89);
    }, { passive: false });

    var pointers = {};
    var dragStart = null;
    var pinchStart = null;
    var swipe = null;
    // 这次触摸里出现过双指（捏合）：抬手时不能当成「点击关闭 / 滑动翻页」。
    // 以前双指放大后松开，最后一根手指会被判成轻点，直接把看图器关掉。
    var pinched = false;
    function pointerList() { return Object.keys(pointers).map(function (k) { return pointers[k]; }); }
    stage.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      // 指针已经抬起（或来自合成事件）时这里会抛错，不能让手势逻辑中断
      try { stage.setPointerCapture && stage.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (pointerList().length === 1) {
        dragStart = { x: e.clientX - state.x, y: e.clientY - state.y };
        swipe = { x: e.clientX, y: e.clientY, moved: 0 };
        stage.classList.add('is-dragging');
      } else if (pointerList().length === 2) {
        var pts = pointerList();
        pinchStart = {
          dist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
          scale: state.scale
        };
        pinched = true;
        dragStart = null;
        swipe = null;
      }
    });
    stage.addEventListener('pointermove', function (e) {
      if (!pointers[e.pointerId]) return;
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var pts = pointerList();
      if (pts.length >= 2 && pinchStart) {
        var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        state.scale = Math.max(0.25, Math.min(6, pinchStart.scale * dist / pinchStart.dist));
        applyTransform();
        zoomLabel.textContent = Math.round(state.scale * 100) + '%';
        return;
      }
      if (swipe) {
        swipe.moved = Math.max(swipe.moved, Math.hypot(e.clientX - swipe.x, e.clientY - swipe.y));
      }
      if (dragStart) {
        state.x = e.clientX - dragStart.x;
        state.y = e.clientY - dragStart.y;
        applyTransform();
      }
    });
    function endPointer(e) {
      var hadPointer = !!pointers[e.pointerId];
      var dx = swipe ? e.clientX - swipe.x : 0;
      var dy = swipe ? e.clientY - swipe.y : 0;
      var moved = swipe ? swipe.moved : 0;
      delete pointers[e.pointerId];
      if (pointerList().length) {
        // 捏合过程中抬起一根手指：剩下的那根继续当拖动用，不要把状态清空
        if (hadPointer && pointerList().length === 1) {
          var rest = pointerList()[0];
          pinchStart = null;
          dragStart = { x: rest.x - state.x, y: rest.y - state.y };
          swipe = { x: rest.x, y: rest.y, moved: 999 };
        }
        return;
      }
      var wasPinch = pinched;
      dragStart = null;
      pinchStart = null;
      swipe = null;
      pinched = false;
      stage.classList.remove('is-dragging');
      if (!hadPointer || wasPinch) return;
      if (moved < 6) {
        closeViewer();
        return;
      }
      if (items.length > 1 && Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) && state.scale <= 1.15) {
        go(dx < 0 ? 1 : -1);
      }
    }
    stage.addEventListener('pointerup', endPointer);
    stage.addEventListener('pointercancel', function (e) {
      delete pointers[e.pointerId];
      if (!pointerList().length) {
        dragStart = null;
        pinchStart = null;
        swipe = null;
        pinched = false;
        stage.classList.remove('is-dragging');
      }
    });

    show(at);
    root.appendChild(mask);
  }
