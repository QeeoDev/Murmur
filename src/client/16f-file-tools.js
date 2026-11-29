  /* --------------------------- 视频播放 / 文件预览与编辑器 --------------------------- */
  // 视频：消息里只放首帧封面，点开用完整播放器（进度、音量、倍速、全屏、下载）。
  // 文件：点击消息里的文件卡片打开预览；文本/代码直接在应用内编辑，
  //       可保存到记录、发布到当前会话或下载。

  /* --------------------------------- 下载 ---------------------------------- */

  // 同源 fetch 拿 blob 再存：链接带 content-disposition 时最稳，也能带上原始文件名
  function saveMediaAs(src, name) {
    var fallback = function () {
      var a = ce('a');
      a.href = src;
      a.setAttribute('download', name || 'file');
      a.setAttribute('rel', 'noopener');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };
    fetch(src, { credentials: 'same-origin' }).then(function (res) {
      if (!res.ok) throw new Error('下载失败');
      return res.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = ce('a');
      a.href = url;
      a.download = name || 'file';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    }).catch(fallback);
  }

  /* -------------------------------- 视频气泡 -------------------------------- */

  function videoBubbleEl(m) {
    var media = m.media || {};
    var wrap = ce('div', 'bubble media video-bubble');
    var box = ce('button', 'vb');
    box.type = 'button';
    box.setAttribute('aria-label', '播放视频');
    var video = ce('video', 'vb-frame');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    // #t=0.1 让 Safari / Chrome 把首帧当封面显示出来
    video.src = '/api/media/' + media.id + '#t=0.1';
    if (media.width && media.height) video.style.aspectRatio = media.width + ' / ' + media.height;
    box.appendChild(video);

    var play = ce('span', 'vb-play');
    play.appendChild(icon('i-play'));
    box.appendChild(play);

    var dur = ce('span', 'vb-dur', '0:00');
    box.appendChild(dur);
    box.appendChild(ce('span', 'vb-tag', '视频'));

    video.addEventListener('loadedmetadata', function () {
      if (isFinite(video.duration) && video.duration > 0) dur.textContent = fmtVoiceDur(video.duration);
      onMediaLoaded();
    });

    box.addEventListener('click', function () {
      openVideoPlayer({ src: '/api/media/' + media.id, name: media.name || '视频' });
    });
    wrap.appendChild(box);
    return bubbleWithText(wrap, m);
  }

  /* ------------------------------- 视频播放器 ------------------------------- */

  var videoPlayerCleanup = null;

  function closeVideoPlayer() {
    var fn = videoPlayerCleanup;
    videoPlayerCleanup = null;
    if (fn) fn();
  }

  function openVideoPlayer(item) {
    if (!item || !item.src) return;
    closeVideoPlayer();
    var root = $('#viewerRoot');
    clear(root);

    var mask = ce('div', 'vp');
    var stage = ce('div', 'vp-stage');
    var video = ce('video', 'vp-video');
    video.src = item.src;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    // 打开播放器就是要看视频：让浏览器尽量提前缓冲，播放/拖动都更跟手
    video.preload = 'auto';
    video.setAttribute('preload', 'auto');
    stage.appendChild(video);

    // 缓冲中显示的转圈：网络慢时给出明确反馈，不会看起来像卡死
    var spin = ce('div', 'vp-spin');
    stage.appendChild(spin);

    var bigPlay = ce('button', 'vp-bigplay');
    bigPlay.type = 'button';
    bigPlay.setAttribute('aria-label', '播放');
    bigPlay.appendChild(icon('i-play'));
    stage.appendChild(bigPlay);

    var top = ce('div', 'vp-top');
    var nameNode = ce('span', 'vp-name', item.name || '视频');
    top.appendChild(nameNode);
    var close = ce('button', 'vp-close');
    close.type = 'button';
    close.title = '关闭';
    close.setAttribute('aria-label', '关闭');
    close.appendChild(icon('i-close'));
    top.appendChild(close);

    var bar = ce('div', 'vp-bar');
    var seekWrap = ce('div', 'vp-seekwrap');
    var buffer = ce('i', 'vp-buffer');
    var seek = ce('input', 'vp-seek');
    seek.type = 'range';
    seek.min = '0';
    seek.max = '1000';
    seek.step = '1';
    seek.value = '0';
    seek.setAttribute('aria-label', '播放进度');
    seekWrap.appendChild(buffer);
    seekWrap.appendChild(seek);

    var row = ce('div', 'vp-row');
    var toggle = ce('button', 'vp-btn');
    toggle.type = 'button';
    toggle.title = '播放 / 暂停';
    toggle.appendChild(icon('i-play'));
    var time = ce('span', 'vp-time', '0:00 / 0:00');
    var mute = ce('button', 'vp-btn');
    mute.type = 'button';
    mute.title = '静音';
    mute.appendChild(icon('i-volume'));
    var speed = ce('button', 'vp-btn vp-speed', '1x');
    speed.type = 'button';
    speed.title = '播放速度';
    var dl = ce('button', 'vp-btn');
    dl.type = 'button';
    dl.title = '下载视频';
    dl.appendChild(icon('i-download'));
    var full = ce('button', 'vp-btn');
    full.type = 'button';
    full.title = '全屏';
    full.appendChild(icon('i-full'));

    row.appendChild(toggle);
    row.appendChild(time);
    row.appendChild(ce('span', 'vp-grow'));
    row.appendChild(mute);
    row.appendChild(speed);
    row.appendChild(dl);
    row.appendChild(full);
    bar.appendChild(seekWrap);
    bar.appendChild(row);

    mask.appendChild(stage);
    mask.appendChild(top);
    mask.appendChild(bar);
    root.appendChild(mask);

    var speeds = [1, 1.25, 1.5, 2, 0.75];
    var speedAt = 0;
    var dragging = false;
    var idleTimer = 0;
    var lastTimeText = '';
    var rafId = 0;
    var seekTimer = 0;
    var seekPending = -1;
    var buffering = false;

    // rAF 刷新进度：timeupdate 一秒只有约 4 次，拖动条会一跳一跳；
    // 自己按帧刷新既顺滑又能减少无意义的 DOM 写入。
    function tick() {
      rafId = 0;
      paintTime();
      if (!video.paused && !video.ended) rafId = requestAnimationFrame(tick);
    }
    function startTick() {
      if (!rafId && window.requestAnimationFrame) rafId = requestAnimationFrame(tick);
    }

    function setBuffering(on) {
      if (buffering === !!on) return;
      buffering = !!on;
      spin.classList.toggle('is-on', buffering);
    }

    // 拖动进度条时最多每 90ms 写一次 currentTime，避免高频 seek 把播放卡住
    function applySeek() {
      seekTimer = 0;
      if (seekPending < 0) return;
      var total = video.duration;
      if (isFinite(total) && total > 0) video.currentTime = (seekPending / 1000) * total;
      seekPending = -1;
    }

    function setToggleIcon(playing) {
      clear(toggle);
      toggle.appendChild(icon(playing ? 'i-pause' : 'i-play'));
      bigPlay.classList.toggle('is-hidden', playing);
      mask.classList.toggle('is-playing', playing);
    }

    function fmtTime(sec) {
      if (!isFinite(sec) || sec < 0) sec = 0;
      var s = Math.floor(sec);
      return Math.floor(s / 60) + ':' + pad2(s % 60);
    }

    function paintTime() {
      var total = video.duration;
      var now = video.currentTime || 0;
      if (!isFinite(total) || total < 0) total = 0;
      var text = fmtTime(now) + ' / ' + fmtTime(total);
      if (text !== lastTimeText) {
        lastTimeText = text;
        time.textContent = text;
      }
      if (!dragging && isFinite(total) && total > 0) {
        var pct = Math.round((now / total) * 1000);
        if (Math.abs(Number(seek.value) - pct) >= 2) seek.value = String(pct);
      }
      if (isFinite(total) && total > 0 && video.buffered && video.buffered.length) {
        var end = video.buffered.end(video.buffered.length - 1);
        var bufPct = Math.min(100, (end / total) * 100);
        if (Math.abs((buffer._pct || 0) - bufPct) > 0.5) {
          buffer._pct = bufPct;
          // 用 transform 代替 width：每帧更新不会触发重排，进度更顺滑
          buffer.style.width = '100%';
          buffer.style.transform = 'scaleX(' + (bufPct / 100) + ')';
        }
      }
    }

    function showControls() {
      mask.classList.remove('is-idle');
      clearTimeout(idleTimer);
      if (video.paused) return;
      idleTimer = setTimeout(function () {
        if (!video.paused) mask.classList.add('is-idle');
      }, 2600);
    }

    function togglePlay() {
      if (video.paused) {
        var p = video.play();
        if (p && p.catch) p.catch(function () { toast('无法播放这个视频', true); });
      } else {
        video.pause();
      }
      showControls();
    }

    function onKey(e) {
      var k = e.key;
      if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); closeVideoPlayer(); return; }
      if (k === ' ' || k === 'k') { e.preventDefault(); togglePlay(); return; }
      if (k === 'ArrowLeft') { e.preventDefault(); video.currentTime = Math.max(0, video.currentTime - 5); return; }
      if (k === 'ArrowRight') { e.preventDefault(); video.currentTime = Math.min(video.duration || 0, video.currentTime + 5); return; }
      if (k === 'ArrowUp') { e.preventDefault(); video.volume = Math.min(1, video.volume + 0.1); return; }
      if (k === 'ArrowDown') { e.preventDefault(); video.volume = Math.max(0, video.volume - 0.1); return; }
      if (k === 'm') { muteClick(); return; }
      if (k === 'f') { fullClick(); }
    }

    function muteClick() {
      video.muted = !video.muted;
      clear(mute);
      mute.appendChild(icon(video.muted ? 'i-mute' : 'i-volume'));
      mute.title = video.muted ? '取消静音' : '静音';
    }

    function fullClick() {
      // iOS 只支持 video 元素自带的全屏接口
      if (video.webkitEnterFullscreen && /iP(hone|ad|od)/.test(navigator.userAgent)) {
        video.webkitEnterFullscreen();
        return;
      }
      var target = stage;
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(function () { /* 忽略 */ });
        return;
      }
      if (target.requestFullscreen) {
        target.requestFullscreen().catch(function () { /* 忽略 */ });
      }
    }

    toggle.addEventListener('click', togglePlay);
    bigPlay.addEventListener('click', togglePlay);
    stage.addEventListener('click', function (e) {
      if (e.target === stage || e.target === video) togglePlay();
    });
    stage.addEventListener('pointermove', showControls);
    close.addEventListener('click', closeVideoPlayer);
    video.addEventListener('play', function () { setToggleIcon(true); showControls(); setBuffering(false); startTick(); });
    video.addEventListener('pause', function () { setToggleIcon(false); showControls(); paintTime(); });
    video.addEventListener('timeupdate', function () {
      // 有 rAF 时暂停状态才需要补一次；播放中由 tick 负责
      if (!window.requestAnimationFrame || video.paused) paintTime();
    });
    video.addEventListener('loadedmetadata', paintTime);
    video.addEventListener('progress', paintTime);
    video.addEventListener('waiting', function () { setBuffering(true); });
    video.addEventListener('stalled', function () { setBuffering(true); });
    video.addEventListener('seeking', function () { setBuffering(true); });
    video.addEventListener('playing', function () { setBuffering(false); startTick(); });
    video.addEventListener('canplay', function () { if (!video.paused) setBuffering(false); });
    video.addEventListener('seeked', function () {
      if (video.readyState >= 3) setBuffering(false);
      paintTime();
    });
    video.addEventListener('ended', function () { setToggleIcon(false); showControls(); paintTime(); });
    seek.addEventListener('input', function () {
      dragging = true;
      seekPending = Number(seek.value);
      if (!seekTimer) seekTimer = setTimeout(applySeek, 90);
      paintTime();
    });
    seek.addEventListener('change', function () {
      dragging = false;
      if (seekPending >= 0) {
        clearTimeout(seekTimer);
        seekTimer = 0;
        applySeek();
      }
    });
    mute.addEventListener('click', muteClick);
    speed.addEventListener('click', function () {
      speedAt = (speedAt + 1) % speeds.length;
      video.playbackRate = speeds[speedAt];
      speed.textContent = speeds[speedAt] + 'x';
    });
    dl.addEventListener('click', function () { saveMediaAs(item.src, item.name || 'video.mp4'); });
    full.addEventListener('click', fullClick);

    document.addEventListener('keydown', onKey, true);
    setToggleIcon(false);
    paintTime();
    var p = video.play();
    if (p && p.catch) p.catch(function () { /* 自动播放被拦，等用户点播放 */ });

    videoPlayerCleanup = function () {
      document.removeEventListener('keydown', onKey, true);
      clearTimeout(idleTimer);
      clearTimeout(seekTimer);
      if (rafId) cancelAnimationFrame(rafId);
      try { video.pause(); } catch (e) { /* 忽略 */ }
      video.removeAttribute('src');
      video.load();
      clear(root);
    };
  }

  /* ------------------------------ 文件类型判定 ------------------------------ */

  var FILE_TEXT_EXT = {
    txt: 1, log: 1, md: 1, markdown: 1, csv: 1, tsv: 1, json: 1, jsonc: 1, xml: 1,
    yml: 1, yaml: 1, toml: 1, ini: 1, conf: 1, env: 1, properties: 1,
    html: 1, htm: 1, css: 1, scss: 1, less: 1, vue: 1, svelte: 1,
    js: 1, mjs: 1, cjs: 1, jsx: 1, ts: 1, tsx: 1,
    py: 1, java: 1, c: 1, h: 1, cpp: 1, cc: 1, hpp: 1, cs: 1, go: 1, rs: 1,
    rb: 1, php: 1, sh: 1, bash: 1, zsh: 1, ps1: 1, bat: 1, cmd: 1,
    sql: 1, kt: 1, swift: 1, lua: 1, r: 1, srt: 1, vtt: 1, gitignore: 1
  };

  var FILE_LANG = {
    js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'React JSX',
    ts: 'TypeScript', tsx: 'TSX', json: 'JSON', jsonc: 'JSON', map: 'JSON',
    html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'SCSS', less: 'Less',
    md: 'Markdown', txt: '纯文本', log: '日志', csv: 'CSV', tsv: 'TSV',
    py: 'Python', java: 'Java', c: 'C', h: 'C 头文件', cpp: 'C++', cc: 'C++', hpp: 'C++',
    cs: 'C#', go: 'Go', rs: 'Rust', rb: 'Ruby', php: 'PHP',
    sh: 'Shell', bash: 'Shell', zsh: 'Shell', ps1: 'PowerShell', bat: '批处理', cmd: '批处理',
    sql: 'SQL', kt: 'Kotlin', swift: 'Swift', lua: 'Lua', r: 'R',
    yml: 'YAML', yaml: 'YAML', toml: 'TOML', ini: 'INI', xml: 'XML',
    vue: 'Vue', svelte: 'Svelte', env: '环境变量', conf: '配置', properties: '配置'
  };

  function fileExt(name) {
    var s = String(name || '');
    var i = s.lastIndexOf('.');
    if (i < 0) return s === '.gitignore' ? 'gitignore' : '';
    return s.slice(i + 1).toLowerCase();
  }

  function mediaKindOf(media) {
    var mime = String((media && media.mime) || '').toLowerCase();
    var ext = fileExt(media && media.name);
    // SVG 可以内嵌脚本，不放进看图器，一律按普通文件下载
    if (mime === 'image/svg+xml' || ext === 'svg') return 'other';
    if (mime.indexOf('image/') === 0) return 'image';
    if (mime.indexOf('video/') === 0) return 'video';
    if (mime.indexOf('audio/') === 0) return 'audio';
    if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
    if (mime.indexOf('text/') === 0) return 'text';
    if (mime === 'application/json' || mime === 'application/xml' ||
      mime === 'application/sql' || mime === 'application/x-sh') return 'text';
    if (FILE_TEXT_EXT[ext]) return 'text';
    return 'other';
  }

  function findMediaById(id) {
    if (!id) return null;
    for (var i = 0; i < S.msgs.length; i++) {
      var m = S.msgs[i];
      if (m.media && m.media.id === id) return m.media;
      if (m.mediaList) {
        for (var j = 0; j < m.mediaList.length; j++) {
          if (m.mediaList[j].id === id) return m.mediaList[j];
        }
      }
    }
    return null;
  }

  /** 统一下载/预览入口：图片走看图器，视频走播放器，文本进编辑器，其余给下载页 */
  function openFileViewer(media) {
    if (!media || !media.id) return;
    var kind = mediaKindOf(media);
    var src = '/api/media/' + media.id;
    if (kind === 'image') {
      openViewerList([{ src: src, kind: 'image', name: media.name }], 0);
      return;
    }
    if (kind === 'video') {
      openVideoPlayer({ src: src, name: media.name || '视频' });
      return;
    }
    if (kind === 'audio') {
      openViewer(src, 'voice');
      return;
    }
    if (kind === 'text') {
      openTextFile(media);
      return;
    }
    openNoPreview(media, kind === 'pdf'
      ? 'PDF 暂不支持在应用内预览，下载后用系统应用打开。'
      : '这种文件暂不支持预览，可以直接下载。');
  }

  /* ------------------------------ 无预览提示页 ------------------------------ */

  function openNoPreview(media, tip) {
    var root = $('#viewerRoot');
    clear(root);
    var mask = ce('div', 'fv-simple');
    var card = ce('div', 'fv-card');
    var ic = ce('div', 'fv-card-icon');
    ic.appendChild(icon('i-file'));
    card.appendChild(ic);
    card.appendChild(ce('div', 'fv-card-name', media.name || '文件'));
    card.appendChild(ce('div', 'fv-card-meta',
      (FILE_LANG[fileExt(media.name)] ? FILE_LANG[fileExt(media.name)] + ' · ' : '') +
      (media.mime || '未知类型') + ' · ' + fmtSize(media.size || 0)));
    card.appendChild(ce('div', 'fv-card-tip', tip || ''));

    var ops = ce('div', 'fv-card-ops');
    var dl = ce('button', 'btn btn-sm btn-primary', '下载文件');
    dl.type = 'button';
    dl.addEventListener('click', function () { saveMediaAs('/api/media/' + media.id, media.name); });
    var close = ce('button', 'btn btn-sm', '关闭');
    close.type = 'button';
    close.addEventListener('click', function () { clear(root); });
    ops.appendChild(dl);
    ops.appendChild(close);
    card.appendChild(ops);
    mask.appendChild(card);
    mask.addEventListener('click', function (e) { if (e.target === mask) clear(root); });
    root.appendChild(mask);
  }

  /* -------------------------------- 读文本文件 ------------------------------- */

  // 超过这个大小就不在线编辑了：高亮、查找、替换在手机上会把页面拖垮，
  // 直接给下载页比打开一个卡死的编辑器更可靠。
  var FE_EDIT_MAX_BYTES = 512 * 1024;
  var FE_PROBE_BYTES = 8192;

  /** 常见二进制文件头：改后缀也骗不过去 */
  function binaryMagic(bytes) {
    function at(i, arr) {
      for (var j = 0; j < arr.length; j++) if (bytes[i + j] !== arr[j]) return false;
      return true;
    }
    if (at(0, [0x89, 0x50, 0x4e, 0x47])) return '图片';
    if (at(0, [0xff, 0xd8, 0xff])) return '图片';
    if (at(0, [0x47, 0x49, 0x46, 0x38])) return '图片';
    if (at(0, [0x25, 0x50, 0x44, 0x46])) return 'PDF';
    if (at(0, [0x50, 0x4b, 0x03, 0x04]) || at(0, [0x50, 0x4b, 0x05, 0x06])) return '压缩包';
    if (at(0, [0x52, 0x49, 0x46, 0x46])) return '媒体文件';
    if (at(0, [0x1f, 0x8b])) return '压缩包';
    if (at(0, [0x7f, 0x45, 0x4c, 0x46])) return '程序文件';
    return '';
  }

  /** 控制字符过多的基本可以判定为二进制（允许 Tab/换行/回车等排版字符） */
  function looksBinary(bytes) {
    if (!bytes || !bytes.length) return false;
    var n = Math.min(bytes.length, FE_PROBE_BYTES);
    var control = 0;
    for (var i = 0; i < n; i++) {
      var b = bytes[i];
      if (b === 0) return true;
      if (b < 9 || (b > 13 && b < 32)) control++;
    }
    return control / n > 0.05;
  }

  function openTextFile(media) {
    // 大文件连下载都省了：先按记录里的大小拦掉，不浪费流量
    if ((media.size || 0) > FE_EDIT_MAX_BYTES) {
      openNoPreview(media, '文件较大（' + fmtSize(media.size) + '），已关闭在线编辑，请下载后用本地编辑器打开。');
      return;
    }
    var root = $('#viewerRoot');
    clear(root);
    var loading = ce('div', 'fv-simple');
    var box = ce('div', 'fv-card');
    box.appendChild(ce('div', 'fv-card-tip', '正在读取文件…'));
    loading.appendChild(box);
    root.appendChild(loading);

    fetch('/api/media/' + media.id, { credentials: 'same-origin' }).then(function (res) {
      if (!res.ok) throw new Error('文件读取失败');
      return res.blob();
    }).then(function (blob) {
      if (blob.size > FE_EDIT_MAX_BYTES) {
        openNoPreview(media, '文件较大（' + fmtSize(blob.size) + '），已关闭在线编辑，请下载后用本地编辑器打开。');
        return;
      }
      return blob.arrayBuffer().then(function (buf) {
        var probe = new Uint8Array(buf.slice(0, FE_PROBE_BYTES));
        var magic = binaryMagic(probe);
        if (magic) {
          openNoPreview(media, magic + '属于二进制文件，无法在线编辑，请下载后查看。');
          return;
        }
        if (looksBinary(probe)) {
          openNoPreview(media, '这是二进制文件，无法在线编辑，请下载后查看。');
          return;
        }
        var text = '';
        try {
          // 严格按 UTF-8 解码：解不开的编码一律按二进制处理，避免满屏乱码
          text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        } catch (e) {
          openNoPreview(media, '文件编码不是 UTF-8，无法在线编辑，请下载后查看。');
          return;
        }
        openTextEditor(media, text);
      });
    }).catch(function (e) {
      clear(root);
      toast(e.message || '文件读取失败', true);
    });
  }

  /* -------------------------------- 文本编辑器 ------------------------------- */

  function feOutline(text, ext) {
    var lines = text.split('\n');
    var out = [];
    var push = function (i, depth, label) {
      if (out.length >= 300) return;
      out.push({ line: i + 1, depth: depth, label: label });
    };
    var i;
    if (ext === 'md' || ext === 'markdown') {
      for (i = 0; i < lines.length; i++) {
        var h = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
        if (h) push(i, h[1].length - 1, h[2].slice(0, 60));
      }
      return out;
    }
    if (ext === 'css' || ext === 'scss' || ext === 'less') {
      for (i = 0; i < lines.length; i++) {
        var sel = /^\s*([.#][A-Za-z0-9_\-\[\]="'.: >]+)\s*\{/.exec(lines[i]);
        if (sel) push(i, 0, sel[1].trim().slice(0, 60));
      }
      return out;
    }
    var isPy = ext === 'py';
    var reClass = isPy ? /^\s*class\s+([A-Za-z0-9_]+)/ : /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z0-9_$]+)/;
    var reFunc = isPy
      ? /^\s*(?:async\s+)?def\s+([A-Za-z0-9_]+)/
      : /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/;
    var reArrow = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>/;
    var reMethod = /^\s{0,4}(?:async\s+)?([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{/;
    for (i = 0; i < lines.length; i++) {
      var line = lines[i];
      var hit = reClass.exec(line) || reFunc.exec(line) || reArrow.exec(line);
      if (hit) { push(i, 0, hit[1]); continue; }
      if (!isPy) {
        var m = reMethod.exec(line);
        if (m && ['if', 'for', 'while', 'switch', 'catch', 'function', 'return'].indexOf(m[1]) < 0) {
          push(i, 1, m[1] + '()');
        }
      }
    }
    return out;
  }

  /* ------------------------------ 语法高亮 ------------------------------ */
  // 轻量高亮：按语言拼一个组合正则一次扫全文，转义后用 span 渲染。
  // 只对文本类、且不超过 160KB / 6000 行的文件启用，避免低端手机卡顿。

  var HL_MAX_CHARS = 160 * 1024;
  var HL_MAX_LINES = 6000;

  var HL_LANG = {
    js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js',
    json: 'json', jsonc: 'json', map: 'json',
    html: 'html', htm: 'html', xml: 'html', svg: 'html', vue: 'html', svelte: 'html',
    css: 'css', scss: 'css', less: 'css',
    md: 'md', markdown: 'md',
    py: 'py', go: 'go', rs: 'rs', java: 'java', kt: 'java', swift: 'java',
    c: 'c', h: 'c', cpp: 'c', cc: 'c', hpp: 'c', cs: 'c',
    php: 'php', rb: 'rb', sh: 'sh', bash: 'sh', zsh: 'sh', ps1: 'sh',
    sql: 'sql',
    yml: 'yaml', yaml: 'yaml', toml: 'yaml', ini: 'yaml', conf: 'yaml', env: 'yaml', properties: 'yaml',
  };

  var HL_DEFS = {
    js: {
      comment: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: "'(?:\\\\.|[^'\\\\\\n])*'|\"(?:\\\\.|[^\"\\\\\\n])*\"|`(?:\\\\[\\s\\S]|[^`\\\\])*`",
      number: '\\b0[xX][0-9a-fA-F]+\\b|\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b',
      keyword: '\\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|super|this|typeof|instanceof|in|of|try|catch|finally|throw|async|await|yield|import|export|default|from|as|delete|void|static|get|set|true|false|null|undefined)\\b',
      type: '\\b(?:Promise|Array|Object|Map|Set|JSON|String|Number|Boolean|Symbol|Error|Date|RegExp)\\b',
      func: '\\b[A-Za-z_$][\\w$]*(?=\\s*\\()',
    },
    json: {
      string: '"(?:\\\\.|[^"\\\\\\n])*"(?=\\s*:)|"(?:\\\\.|[^"\\\\\\n])*"',
      number: '-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b',
      keyword: '\\b(?:true|false|null)\\b',
    },
    html: {
      comment: '<!--[\\s\\S]*?-->',
      string: '"(?:[^"\\n]|\\\\.)*"|\'(?:[^\'\\n]|\\\\.)*\'',
      keyword: '</?[A-Za-z][\\w:-]*|/?>|<!DOCTYPE[^>]*>',
      type: '\\b(?:class|id|href|src|rel|type|name|value|style|data-[\\w-]+)\\b(?==)',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
    },
    css: {
      comment: '\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:[^"\\n]|\\\\.)*"|\'(?:[^\'\\n]|\\\\.)*\'',
      keyword: '@[\\w-]+|\\.[A-Za-z_-][\\w-]*|#[A-Za-z_-][\\w-]*(?=[\\s,{])',
      type: '[A-Za-z-]+(?=\\s*:)',
      number: '#[0-9a-fA-F]{3,8}\\b|-?\\b\\d+(?:\\.\\d+)?(?:px|rem|em|vh|vw|%|s|ms|deg)?\\b',
    },
    md: {
      comment: '^\\s{0,3}>.*$|```[\\s\\S]*?```',
      keyword: '^#{1,6}\\s.*$',
      string: '\\*\\*[^*\\n]+\\*\\*|`[^`\\n]+`|\\[[^\\]\\n]*\\]\\([^)\\n]*\\)',
      number: '^\\s*(?:[-*+]|\\d+\\.)\\s',
    },
    py: {
      comment: '#[^\\n]*',
      string: "'(?:\\.|[^'\\\\\\n])*'|\"(?:\\.|[^\"\\\\\\n])*\"|'''[\\s\\S]*?'''|\"\"\"[\\s\\S]*?\"\"\"",
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:def|class|return|if|elif|else|for|while|break|continue|import|from|as|try|except|finally|raise|with|lambda|and|or|not|in|is|None|True|False|global|nonlocal|pass|yield|async|await|self)\\b',
      func: '\\b[A-Za-z_][\\w]*(?=\\s*\\()',
    },
    go: {
      comment: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|`[^`]*`',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:package|import|func|var|const|type|struct|interface|map|chan|go|defer|select|case|default|switch|if|else|for|range|break|continue|return|nil|true|false|make|new|len|cap|append|delete)\\b',
      func: '\\b[A-Za-z_][\\w]*(?=\\s*\\()',
    },
    rs: {
      comment: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:\\\\.|[^"\\\\\\n])*"',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:fn|let|mut|const|struct|enum|impl|trait|pub|use|mod|match|if|else|loop|while|for|in|return|break|continue|self|Self|super|crate|as|where|move|ref|type|static|unsafe|async|await|dyn|true|false|None|Some|Ok|Err)\\b',
      func: '\\b[A-Za-z_][\\w]*(?=\\s*\\()',
    },
    java: {
      comment: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
      number: '\\b\\d+(?:\\.\\d+)?[fFdDlL]?\\b',
      keyword: '\\b(?:public|private|protected|class|interface|enum|extends|implements|static|final|void|new|return|if|else|for|while|do|switch|case|break|continue|try|catch|finally|throw|throws|import|package|this|super|abstract|synchronized|volatile|transient|native|instanceof|null|true|false|var|record|sealed)\\b',
      type: '\\b(?:int|long|short|byte|char|float|double|boolean|String|Object|List|Map|Set|Integer|Long|Boolean|Double)\\b',
      func: '\\b[A-Za-z_][\\w]*(?=\\s*\\()',
    },
    c: {
      comment: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
      number: '\\b0[xX][0-9a-fA-F]+\\b|\\b\\d+(?:\\.\\d+)?[fFuUlL]*\\b',
      keyword: '\\b(?:auto|break|case|char|const|continue|default|do|double|else|enum|extern|float|for|goto|if|inline|int|long|register|return|short|signed|sizeof|static|struct|switch|typedef|union|unsigned|void|volatile|while|class|public|private|protected|namespace|template|typename|using|new|delete|try|catch|throw|constexpr|nullptr|true|false|override|virtual|friend)\\b',
      func: '\\b[A-Za-z_][\\w]*(?=\\s*\\()',
    },
    php: {
      comment: '\\/\\/[^\\n]*|#[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:function|class|public|private|protected|static|return|if|else|elseif|foreach|for|while|switch|case|break|continue|new|echo|print|use|namespace|extends|implements|try|catch|finally|throw|as|and|or|not|true|false|null|array|isset|unset|empty)\\b',
      type: '\\$[A-Za-z_][\\w]*',
    },
    rb: {
      comment: '#[^\\n]*',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:def|class|module|end|if|elsif|else|unless|while|until|for|in|do|begin|rescue|ensure|return|yield|require|include|extend|attr_accessor|attr_reader|attr_writer|nil|true|false|self|then|case|when|and|or|not)\\b',
      type: ':[A-Za-z_][\\w]*|@@?[A-Za-z_][\\w]*',
    },
    sh: {
      comment: '#[^\\n]*',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:[^\'\\n])*\'',
      number: '\\b\\d+\\b',
      keyword: '\\b(?:if|then|else|elif|fi|for|in|do|done|while|until|case|esac|function|return|exit|export|local|readonly|source|alias|echo|printf|cd|set|unset|shift|trap)\\b',
      type: '\\$\\{?[A-Za-z_][\\w]*\\}?',
    },
    sql: {
      comment: '--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/',
      string: "'(?:''|[^'\\n])*'",
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '\\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|INDEX|ALTER|DROP|JOIN|LEFT|RIGHT|INNER|OUTER|ON|GROUP|BY|ORDER|LIMIT|OFFSET|HAVING|AS|AND|OR|NOT|NULL|PRIMARY|KEY|UNIQUE|DEFAULT|IF|EXISTS|BEGIN|COMMIT|ROLLBACK|COUNT|SUM|AVG|MIN|MAX|LIKE|IN|IS|CASE|WHEN|THEN|ELSE|END|DISTINCT|UNION|ALL|ADD|COLUMN)\\b',
    },
    yaml: {
      comment: '#[^\\n]*',
      string: '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:[^\'\\n])*\'',
      number: '\\b\\d+(?:\\.\\d+)?\\b',
      keyword: '^\\s*[A-Za-z_][\\w.-]*(?=\\s*:)|^\\s*-\\s|\\b(?:true|false|null|yes|no)\\b',
    },
  };

  var HL_CACHE = {};

  function hlRules(lang) {
    if (HL_CACHE[lang]) return HL_CACHE[lang];
    var def = HL_DEFS[lang];
    if (!def) return null;
    var order = ['comment', 'string', 'number', 'keyword', 'type', 'func'];
    var parts = [];
    var kinds = [];
    order.forEach(function (k) {
      if (!def[k]) return;
      parts.push('(' + def[k] + ')');
      kinds.push(k);
    });
    var made = { rx: new RegExp(parts.join('|'), 'gm'), kinds: kinds };
    HL_CACHE[lang] = made;
    return made;
  }

  function escHtml(s) {
    return String(s).replace(/[&<>]/g, function (c) {
      return c === '&' ? '&amp;' : (c === '<' ? '&lt;' : '&gt;');
    });
  }

  function hlSpan(kind, text) {
    return '<span class="hl-' + kind + '">' + escHtml(text) + '</span>';
  }

  function highlightCode(text, ext) {
    var lang = HL_LANG[ext] || '';
    var rules = lang ? hlRules(lang) : null;
    if (!rules) return escHtml(text);
    var out = '';
    var last = 0;
    var m;
    rules.rx.lastIndex = 0;
    while ((m = rules.rx.exec(text))) {
      if (!m[0]) { rules.rx.lastIndex++; continue; }
      if (m.index > last) out += escHtml(text.slice(last, m.index));
      var kind = 'text';
      for (var i = 1; i < m.length; i++) {
        if (m[i] !== undefined) { kind = rules.kinds[i - 1]; break; }
      }
      out += hlSpan(kind, m[0]);
      last = m.index + m[0].length;
      if (rules.rx.lastIndex <= m.index) rules.rx.lastIndex = m.index + 1;
    }
    out += escHtml(text.slice(last));
    return out;
  }

  function openTextEditor(media, text) {
    var root = $('#viewerRoot');
    clear(root);
    var ext = fileExt(media.name);
    var lang = FILE_LANG[ext] || '纯文本';

    var mask = ce('div', 'fe');
    var head = ce('div', 'fe-head');
    var back = ce('button', 'icon-btn fe-back');
    back.type = 'button';
    back.title = '关闭';
    back.appendChild(icon('i-back'));
    head.appendChild(back);

    var titleBox = ce('div', 'fe-title');
    titleBox.appendChild(ce('b', '', media.name || '文件'));
    var sub = ce('span', 'fe-sub', lang + ' · ' + fmtSize(media.size || 0));
    titleBox.appendChild(sub);
    head.appendChild(titleBox);

    var actions = ce('div', 'fe-actions');
    function headBtn(iconId, title, fn) {
      var b = ce('button', 'icon-btn');
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.appendChild(icon(iconId));
      b.addEventListener('click', fn);
      actions.appendChild(b);
      return b;
    }
    var editBtn = headBtn('i-edit', '编辑文件', function (e) {
      e.stopPropagation();
      setEditing(!editing);
    });
    var outlineBtn = headBtn('i-list', '代码大纲', function (e) {
      e.stopPropagation();
      mask.classList.toggle('show-outline');
    });
    headBtn('i-search', '查找（Ctrl+F）', function (e) { e.stopPropagation(); openFind(); });
    headBtn('i-download', '下载文件', function (e) {
      e.stopPropagation();
      saveMediaAs('/api/media/' + media.id, media.name);
    });

    var saveBtn = ce('button', 'btn btn-sm', '保存');
    saveBtn.type = 'button';
    saveBtn.title = '保存到记录（Ctrl+S）';
    actions.appendChild(saveBtn);
    var publishBtn = ce('button', 'btn btn-sm btn-primary', '发布');
    publishBtn.type = 'button';
    publishBtn.title = '发送到当前会话（Ctrl+Enter）';
    actions.appendChild(publishBtn);
    head.appendChild(actions);

    var findBar = ce('div', 'fe-find');
    findBar.hidden = true;
    var findInput = ce('input', 'fe-find-in');
    findInput.placeholder = '查找内容';
    var findCount = ce('span', 'fe-find-count', '');
    var prevBtn = ce('button', 'fe-mini', '↑');
    prevBtn.type = 'button';
    prevBtn.title = '上一个';
    var nextBtn = ce('button', 'fe-mini', '↓');
    nextBtn.type = 'button';
    nextBtn.title = '下一个';
    var replaceInput = ce('input', 'fe-replace-in');
    replaceInput.placeholder = '替换为';
    var replaceBtn = ce('button', 'fe-mini', '替换');
    replaceBtn.type = 'button';
    var replaceAllBtn = ce('button', 'fe-mini', '全部替换');
    replaceAllBtn.type = 'button';
    var findClose = ce('button', 'fe-mini', '关闭');
    findClose.type = 'button';
    findBar.appendChild(findInput);
    findBar.appendChild(findCount);
    findBar.appendChild(prevBtn);
    findBar.appendChild(nextBtn);
    findBar.appendChild(replaceInput);
    findBar.appendChild(replaceBtn);
    findBar.appendChild(replaceAllBtn);
    findBar.appendChild(findClose);

    var main = ce('div', 'fe-main');
    var gutter = ce('pre', 'fe-gutter');
    var codeWrap = ce('div', 'fe-codewrap');
    var hl = ce('pre', 'fe-hl');
    var hlCode = ce('code', 'fe-hl-code');
    hl.appendChild(hlCode);
    var ta = ce('textarea', 'fe-code');
    ta.spellcheck = false;
    ta.setAttribute('autocapitalize', 'off');
    ta.setAttribute('autocorrect', 'off');
    ta.setAttribute('wrap', 'off');
    ta.value = text;
    var outline = ce('aside', 'fe-outline');
    codeWrap.appendChild(hl);
    codeWrap.appendChild(ta);
    main.appendChild(gutter);
    main.appendChild(codeWrap);
    main.appendChild(outline);

    var lineTotal = text ? text.split('\n').length : 1;
    var hlOn = !!(HL_LANG[ext] && text.length <= HL_MAX_CHARS && lineTotal <= HL_MAX_LINES);
    if (hlOn) codeWrap.classList.add('has-hl');
    else codeWrap.classList.add('no-hl');

    var foot = ce('div', 'fe-foot');
    var stats = ce('span', 'fe-stats', '');
    var hintText = ce('span', 'fe-hint', 'Tab 缩进 · Ctrl+S 保存到记录 · Ctrl+Enter 发布');
    foot.appendChild(stats);
    foot.appendChild(hintText);

    mask.appendChild(head);
    mask.appendChild(findBar);
    mask.appendChild(main);
    mask.appendChild(foot);
    root.appendChild(mask);

    var dirty = false;
    var editing = false;
    var outlineTimer = 0;
    var hlTimer = 0;
    function close() {
      clearTimeout(outlineTimer);
      clearTimeout(hlTimer);
      if (dirty && !window.confirm('还有未保存的修改，确定关闭吗？')) return;
      document.removeEventListener('keydown', onKey, true);
      clear(root);
    }

    function lineCount() {
      return ta.value ? ta.value.split('\n').length : 1;
    }

    function syncScroll() {
      gutter.scrollTop = ta.scrollTop;
      gutter.scrollLeft = ta.scrollLeft;
      if (hlOn) hl.style.transform = 'translate(' + (-ta.scrollLeft) + 'px,' + (-ta.scrollTop) + 'px)';
    }

    // 高亮层只负责显示，真正的内容仍在 textarea 里
    function paintHighlight() {
      if (!hlOn) return;
      hlCode.innerHTML = highlightCode(ta.value, ext);
      syncScroll();
    }
    function scheduleHighlight() {
      if (!hlOn) return;
      clearTimeout(hlTimer);
      hlTimer = setTimeout(paintHighlight, 160);
    }

    // 默认只读：看文件不会被误改，点铅笔才进入编辑
    function setEditing(on) {
      editing = !!on;
      ta.readOnly = !editing;
      mask.classList.toggle('is-editing', editing);
      clear(editBtn);
      editBtn.appendChild(icon(editing ? 'i-check' : 'i-edit'));
      editBtn.title = editing ? '完成编辑' : '编辑文件';
      editBtn.setAttribute('aria-label', editBtn.title);
      hintText.textContent = editing
        ? (hlOn ? 'Tab 缩进 · Ctrl+S 保存到记录 · Ctrl+Enter 发布' : 'Tab 缩进 · Ctrl+S 保存 · Ctrl+Enter 发布')
        : '只读模式 · 点右上角铅笔开始编辑';
      if (editing) setTimeout(function () { ta.focus(); }, 30);
      else ta.blur();
    }

    function renderGutter() {
      var n = lineCount();
      var out = '';
      for (var i = 1; i <= n; i++) out += i + '\n';
      gutter.textContent = out;
      gutter.style.width = Math.max(38, String(n).length * 9 + 16) + 'px';
      syncScroll();
    }

    function updateStats() {
      var v = ta.value;
      var pos = ta.selectionStart || 0;
      var before = v.slice(0, pos);
      var line = before.split('\n').length;
      var col = pos - before.lastIndexOf('\n');
      var selLen = Math.abs((ta.selectionEnd || 0) - pos);
      stats.textContent = '行 ' + line + '，列 ' + col + ' · 共 ' + lineCount() + ' 行 · ' +
        v.length + ' 字符' + (selLen ? ' · 选中 ' + selLen : '') + ' · ' + lang;
    }

    function afterEdit() {
      dirty = true;
      renderGutter();
      updateStats();
      scheduleHighlight();
      // 大纲要扫全文，输入时做个防抖，长文件才不会卡
      clearTimeout(outlineTimer);
      outlineTimer = setTimeout(renderOutline, 400);
    }

    function insert(str) {
      ta.focus();
      var ok = false;
      try { ok = document.execCommand('insertText', false, str); } catch (e) { ok = false; }
      if (!ok) {
        var s = ta.selectionStart;
        var e2 = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + str + ta.value.slice(e2);
        ta.selectionStart = ta.selectionEnd = s + str.length;
      }
      afterEdit();
    }

    function replaceRange(start, end, str, selStart, selEnd) {
      ta.setSelectionRange(start, end);
      insert(str);
      if (typeof selStart === 'number') ta.setSelectionRange(selStart, typeof selEnd === 'number' ? selEnd : selStart);
      updateStats();
    }

    var PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };

    function handleKey(e) {
      var meta = e.ctrlKey || e.metaKey;
      if (meta && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); openFind(); return; }
      if (meta && (e.key === 's' || e.key === 'S')) { e.preventDefault(); saveToNotes(); return; }
      if (meta && e.key === 'Enter') { e.preventDefault(); publish(); return; }
      if (e.key === 'Escape') {
        if (!findBar.hidden) { closeFind(); return; }
        e.preventDefault();
        close();
        return;
      }
      // 只读模式下不拦截 Tab / Enter / 括号，保持浏览器默认的选中与滚动
      if (!editing) return;
      if (e.key === 'Tab') { e.preventDefault(); indentSelection(e.shiftKey); return; }
      if (e.key === 'Enter') { smartEnter(e); return; }
      if (!meta && !e.altKey && PAIRS[e.key]) {
        var next = ta.value.charAt(ta.selectionStart);
        var prev = ta.value.charAt(ta.selectionStart - 1);
        var isQuote = e.key === '"' || e.key === "'" || e.key === '`';
        // 引号紧跟在字母/数字后面时不自动补全（避免 don't 变成 don''t）
        if (isQuote && /[A-Za-z0-9_$\u4e00-\u9fa5]/.test(prev)) return;
        if (next === PAIRS[e.key]) {
          e.preventDefault();
          ta.setSelectionRange(ta.selectionStart + 1, ta.selectionEnd + 1);
          return;
        }
        if (!next || /[\s)\]}>,;]/.test(next)) {
          e.preventDefault();
          var s = ta.selectionStart;
          var en = ta.selectionEnd;
          var sel = ta.value.slice(s, en);
          replaceRange(s, en, e.key + sel + PAIRS[e.key], s + 1 + sel.length);
        }
      }
    }

    function smartEnter(e) {
      var pos = ta.selectionStart;
      var lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
      var line = ta.value.slice(lineStart, pos);
      var indentStr = (line.match(/^[ \t]*/) || [''])[0];
      var prevChar = ta.value.charAt(pos - 1);
      var nextChar = ta.value.charAt(pos);
      var extra = '';
      if (/[{([]/.test(prevChar)) extra = '  ';
      else if (prevChar === ':' && /^\s*[^#\s].*:/.test(line)) extra = '  ';
      e.preventDefault();
      if (extra && /[})\]]/.test(nextChar)) {
        replaceRange(pos, pos, '\n' + indentStr + extra + '\n' + indentStr, pos + 1 + indentStr.length + extra.length);
        return;
      }
      replaceRange(pos, pos, '\n' + indentStr + extra, pos + 1 + indentStr.length + extra.length);
    }

    function indentSelection(out) {
      var s = ta.selectionStart;
      var en = ta.selectionEnd;
      var v = ta.value;
      if (s === en && !out) { insert('  '); return; }
      var lineStart = v.lastIndexOf('\n', s - 1) + 1;
      var block = v.slice(lineStart, en);
      var lines = block.split('\n');
      var out2 = [];
      var firstDelta = 0;
      var totalDelta = 0;
      for (var i = 0; i < lines.length; i++) {
        if (out) {
          var removed = lines[i].replace(/^(\t| {1,2})/, '');
          var d = lines[i].length - removed.length;
          if (i === 0) firstDelta = -d;
          totalDelta -= d;
          out2.push(removed);
        } else {
          if (i === 0) firstDelta = 2;
          totalDelta += 2;
          out2.push('  ' + lines[i]);
        }
      }
      replaceRange(lineStart, en, out2.join('\n'),
        Math.max(lineStart, s + firstDelta), Math.max(lineStart, en + totalDelta));
    }

    /* ---- 查找 / 替换 ---- */
    function openFind() {
      findBar.hidden = false;
      findInput.focus();
      findInput.select();
      updateFindCount();
    }
    function closeFind() {
      findBar.hidden = true;
      ta.focus();
    }
    function updateFindCount() {
      var q = findInput.value;
      if (!q) { findCount.textContent = ''; return; }
      var n = 0;
      var idx = ta.value.indexOf(q);
      while (idx >= 0 && n < 9999) { n++; idx = ta.value.indexOf(q, idx + q.length); }
      findCount.textContent = (n ? '共 ' + n + ' 处' : '无匹配');
    }
    function findNext(back) {
      var q = findInput.value;
      if (!q) return;
      var v = ta.value;
      var idx;
      if (back) {
        idx = v.lastIndexOf(q, Math.max(0, ta.selectionStart - 1));
        if (idx < 0) idx = v.lastIndexOf(q);
      } else {
        idx = v.indexOf(q, ta.selectionEnd);
        if (idx < 0) idx = v.indexOf(q);
      }
      if (idx < 0) { findCount.textContent = '无匹配'; return; }
      ta.focus();
      ta.setSelectionRange(idx, idx + q.length);
      scrollSelectionIntoView();
      updateFindCount();
    }
    function scrollSelectionIntoView() {
      var pos = ta.selectionStart;
      var line = ta.value.slice(0, pos).split('\n').length;
      var lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 20;
      var top = (line - 1) * lineHeight;
      if (top < ta.scrollTop || top > ta.scrollTop + ta.clientHeight - lineHeight * 2) {
        ta.scrollTop = Math.max(0, top - ta.clientHeight / 2);
        syncScroll();
      }
    }
    function replaceOne() {
      var q = findInput.value;
      if (!q) return;
      var s = ta.selectionStart;
      var en = ta.selectionEnd;
      if (ta.value.slice(s, en) !== q) { findNext(false); return; }
      replaceRange(s, en, replaceInput.value, s + replaceInput.value.length);
      findNext(false);
    }
    function replaceAll() {
      var q = findInput.value;
      if (!q) return;
      var v = ta.value;
      var parts = v.split(q);
      if (parts.length < 2) { findCount.textContent = '无匹配'; return; }
      var replaced = parts.join(replaceInput.value);
      replaceRange(0, v.length, replaced, 0);
      findCount.textContent = '已替换 ' + (parts.length - 1) + ' 处';
    }

    /* ---- 代码大纲：点一下跳到对应行 ---- */
    function renderOutline() {
      var items = feOutline(ta.value, ext);
      clear(outline);
      var headBox = ce('div', 'fe-outline-head', items.length ? '代码大纲（' + items.length + '）' : '代码大纲');
      outline.appendChild(headBox);
      if (!items.length) {
        outline.appendChild(ce('div', 'fe-outline-empty', '没有识别到函数 / 类 / 标题'));
        return;
      }
      items.forEach(function (it) {
        var btn = ce('button', 'fe-outline-item', it.label);
        btn.type = 'button';
        btn.style.paddingLeft = (8 + it.depth * 10) + 'px';
        btn.title = '第 ' + it.line + ' 行';
        btn.addEventListener('click', function () {
          var lines = ta.value.split('\n');
          var offset = 0;
          for (var i = 0; i < it.line - 1 && i < lines.length; i++) offset += lines[i].length + 1;
          ta.focus();
          ta.setSelectionRange(offset, offset);
          scrollSelectionIntoView();
          updateStats();
          if (window.innerWidth <= 760) mask.classList.remove('show-outline');
        });
        outline.appendChild(btn);
      });
    }

    /* ---- 保存 / 发布 ---- */
    function saveToNotes() {
      var content = ta.value;
      if (!content.trim()) { toast('内容为空', true); return; }
      if (content.length > 20000) { toast('内容超过 20000 字，先精简再保存', true); return; }
      saveBtn.disabled = true;
      api('/api/notes', { method: 'POST', body: { title: media.name || '新笔记', summary: '', body: content } })
        .then(function () {
          saveBtn.disabled = false;
          dirty = false;
          toast('已保存到「记录」');
        })
        .catch(function (e) {
          saveBtn.disabled = false;
          toast(e.message, true);
        });
    }

    function publish() {
      if (!S.activeId) { toast('先在左侧打开一个会话再发布', true); return; }
      var convId = S.activeId;
      var content = ta.value;
      var fileName = media.name || 'file.txt';
      var file = new File([content], fileName, { type: media.mime || 'text/plain' });
      if (file.size > 25 * 1024 * 1024) { toast('文件太大了', true); return; }
      publishBtn.disabled = true;
      S.uploading = true;
      uploadOne({ file: file, width: 0, height: 0 }, convId).then(function (up) {
        S.uploading = false;
        publishBtn.disabled = false;
        if (S.activeId !== convId) { toast('已切换到其他会话，没有发布', true); return; }
        sendMessage('file', '', up);
        dirty = false;
        toast('已发布到当前会话');
        close();
      }).catch(function (e) {
        S.uploading = false;
        publishBtn.disabled = false;
        toast(e.message || '发布失败', true);
      });
    }

    saveBtn.addEventListener('click', saveToNotes);
    publishBtn.addEventListener('click', publish);
    back.addEventListener('click', close);
    setEditing(false);
    findClose.addEventListener('click', closeFind);
    prevBtn.addEventListener('click', function () { findNext(true); });
    nextBtn.addEventListener('click', function () { findNext(false); });
    replaceBtn.addEventListener('click', replaceOne);
    replaceAllBtn.addEventListener('click', replaceAll);
    findInput.addEventListener('input', updateFindCount);
    findInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); findNext(e.shiftKey); }
      if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    });
    replaceInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); replaceOne(); }
    });
    ta.addEventListener('keydown', handleKey);
    ta.addEventListener('input', afterEdit);
    ta.addEventListener('scroll', syncScroll);
    ta.addEventListener('click', updateStats);
    ta.addEventListener('keyup', updateStats);
    document.addEventListener('keydown', onKey, true);

    function onKey(e) {
      if (e.key !== 'Escape') return;
      var host = $('#viewerRoot');
      if (!host || !host.firstChild) return;
      // 一律拦下：否则会落到全局 Esc 处理里，直接把编辑器 DOM 清掉
      e.stopPropagation();
      if (!findBar.hidden) return; // 查找条打开时先只收起查找条
      e.preventDefault();
      close();
    }

    renderGutter();
    updateStats();
    renderOutline();
    paintHighlight();
  }
