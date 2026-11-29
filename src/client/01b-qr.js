  /* -------------------------------- 二维码渲染 -------------------------------- */
  /* 编码由 01a-qrcode-vendor.js 里的 qrcode-generator 负责（MIT）；
     这里只负责画到 canvas，并在中心叠项目图标 / 群头像。 */

  function qrEncode(text) {
    if (typeof qrcode !== 'function') return null;
    var qr = qrcode(0, 'Q');
    qr.addData(String(text || ''), 'Byte');
    qr.make();
    var size = qr.getModuleCount();
    var modules = [];
    for (var r = 0; r < size; r++) {
      var row = [];
      for (var c = 0; c < size; c++) row.push(qr.isDark(r, c));
      modules.push(row);
    }
    return { size: size, modules: modules };
  }

  function qrRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** 把二维码画到 canvas；opts: icon / label / size / color / brand */
  function qrDraw(canvas, text, opts) {
    var qr = qrEncode(text);
    if (!qr || !canvas) return false;
    var o = opts || {};
    var px = o.size || 640;
    canvas.width = px;
    canvas.height = px;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, px, px);
    var margin = 4;
    var total = qr.size + margin * 2;
    var cell = px / total;
    ctx.fillStyle = o.color || '#1f2329';
    for (var r = 0; r < qr.size; r++) {
      for (var c = 0; c < qr.size; c++) {
        if (!qr.modules[r][c]) continue;
        var x = Math.floor((c + margin) * cell);
        var y = Math.floor((r + margin) * cell);
        var w = Math.ceil((c + margin + 1) * cell) - x;
        var h = Math.ceil((r + margin + 1) * cell) - y;
        ctx.fillRect(x, y, w, h);
      }
    }

    var box = Math.round(px * (o.logoScale || 0.2));
    var bx = Math.round((px - box) / 2);
    function fallback() {
      qrRoundRect(ctx, bx, bx, box, box, Math.round(box * 0.24));
      ctx.fillStyle = o.brand || '#4d6bfe';
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '600 ' + Math.round(box * 0.48) + 'px -apple-system, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(o.label || 'M').slice(0, 1), bx + box / 2, bx + box / 2 + 1);
    }
    if (!o.icon) {
      fallback();
      return true;
    }
    var img = new Image();
    img.onload = function () {
      var pad = Math.round(box * 0.12);
      qrRoundRect(ctx, bx, bx, box, box, Math.round(box * 0.24));
      ctx.fillStyle = '#fff';
      ctx.fill();
      try {
        var side = box - pad * 2;
        ctx.save();
        qrRoundRect(ctx, bx + pad, bx + pad, side, side, Math.round(side * 0.18));
        ctx.clip();
        ctx.drawImage(img, bx + pad, bx + pad, side, side);
        ctx.restore();
      } catch (e) {
        fallback();
      }
    };
    img.onerror = fallback;
    img.src = o.icon;
    return true;
  }
