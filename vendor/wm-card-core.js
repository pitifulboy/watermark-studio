/* wm-card-core.js · 水印信息卡/动态数据共享核心（G-071/G-072 双端复用）
 * studio（信息卡布局）与 /checkin/（打卡页）共用；纯函数为主，node 可单测。
 * 预览与导出共用同一实现保证一致。 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.WMC = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const WMC = {};

  /* ── 1. 时间格式化 ── */
  function p2(n){ return String(n).padStart(2, '0'); }
  WMC.fmtDate = function (d){ return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
  WMC.fmtDateTime = function (d){ return WMC.fmtDate(d) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); };
  /* EXIF 时间 'YYYY:MM:DD HH:MM:SS' → 'YYYY-MM-DD HH:MM'；无法解析返回 '' */
  WMC.fmtExifTime = function (s){
    const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(s || '').trim());
    return m ? m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5] : '';
  };

  /* ── 2. EXIF GPS 度分秒 → 十进制字符串（每值 6 位小数） ── */
  WMC.rational = function (v){ return (v && typeof v === 'object' && v.numerator !== undefined) ? (v.numerator / (v.denominator || 1)) : (typeof v === 'number' ? v : 0); };
  WMC.dmsToDeg = function (dms, ref){
    if (!Array.isArray(dms) || dms.length < 3) return NaN;
    let deg = 0;
    for (let i = 0; i < 3; i++) deg += WMC.rational(dms[i]) / Math.pow(60, i);
    const s = String(ref || '').trim().toUpperCase();
    if (s === 'S' || s === 'W') deg = -deg;
    return deg;
  };
  WMC.exifCoord = function (tags){
    try {
      const lat = WMC.dmsToDeg(tags && tags.GPSLatitude, tags && tags.GPSLatitudeRef);
      const lng = WMC.dmsToDeg(tags && tags.GPSLongitude, tags && tags.GPSLongitudeRef);
      if (isNaN(lat) || isNaN(lng) || (!lat && !lng)) return '';
      return lat.toFixed(6) + ', ' + lng.toFixed(6);
    } catch(e){ return ''; }
  };
  /* 从 exifdata 摘出打卡用的 {time, coord}（缺项为 ''，不伪造） */
  WMC.exifPunch = function (tags){
    const t = (tags && (tags.DateTimeOriginal || tags.DateTime || tags.DateTimeDigitized)) || '';
    return { time: WMC.fmtExifTime(t), coord: WMC.exifCoord(tags) };
  };

  /* ── 3. 智能占位符解析 ──
   * data: { now:Date, exifTime:'', exifCoord:'', fileName:'', index:1 }
   * 未知 {…} 原样保留；EXIF 缺项显示 '--'（不编造） */
  WMC.TOKENS = ['当前时间', '当前日期', 'EXIF时间', 'EXIF坐标', '文件名', '序号'];
  WMC.resolveTokens = function (str, data){
    if (!str) return '';
    const now = (data && data.now instanceof Date) ? data.now : new Date();
    const exT = (data && data.exifTime) || '';
    const exC = (data && data.exifCoord) || '';
    return String(str)
      .replace(/\{当前时间\}/g, WMC.fmtDateTime(now))
      .replace(/\{当前日期\}/g, WMC.fmtDate(now))
      .replace(/\{EXIF时间\}/g, exT || '--')
      .replace(/\{EXIF坐标\}/g, exC || '--')
      .replace(/\{文件名\}/g, (data && data.fileName) || '')
      .replace(/\{序号\}/g, String((data && data.index) || 1));
  };

  /* ── 4. 文本宽度估算（CJK 1em / 其余 0.56em）——布局纯函数用，双端一致 ── */
  WMC.textW = function (str, size){
    let w = 0;
    for (const ch of String(str || '')) w += ch.charCodeAt(0) > 0x2E7F ? size : size * .56;
    return w;
  };

  /* ── 5. 信息卡布局（纯函数，node 可测） ──
   * rows: [{icon:'clock'|'pin'|null, label:'', value:'已解析文本'}]
   * style: { fontSize, padV, padH, lineGap, iconSize }
   * 返回 { w, h, lineH, rowsW:[] } */
  WMC.cardBox = function (rows, style){
    const fs = style.fontSize, iconSize = style.iconSize || fs * 1.1;
    const lineH = Math.max(fs * 1.35, iconSize * 1.25);
    let w = 0;
    const rowsW = rows.map(r => {
      let rw = 0;
      if (r.icon) rw += iconSize + fs * .45;
      if (r.label) rw += WMC.textW(r.label + '：', fs);
      rw += WMC.textW(r.value || '', fs);
      w = Math.max(w, rw);
      return rw;
    });
    return { w: w + style.padH * 2, h: rows.length * lineH + style.padV * 2, lineH, rowsW, iconSize };
  };

  /* ── 6. 8 个程序化图标（Path2D 手绘，0,0 为中心，size = 直径） ── */
  WMC.ICONS = ['clock', 'pin', 'lock', 'shield', 'camera', 'calendar', 'check', 'stamp'];
  WMC.drawIcon = function (ctx, name, cx, cy, size, color){
    const r = size / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = color; ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1, size * .09);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const u = size / 24;                       /* 24 基准单元 */
    if (name === 'clock'){
      ctx.beginPath(); ctx.arc(0, 0, r * .92, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -r * .5); ctx.lineTo(0, 0); ctx.lineTo(r * .42, r * .22); ctx.stroke();
    } else if (name === 'pin'){
      ctx.beginPath(); ctx.arc(0, -r * .28, r * .55, Math.PI, 0);
      ctx.lineTo(r * .55, -r * .28);
      /* 泪滴下半部：两翼向底尖收拢 */
      ctx.moveTo(-r * .55, -r * .28);
      ctx.quadraticCurveTo(-r * .55, r * .25, 0, r * .92);
      ctx.quadraticCurveTo(r * .55, r * .25, r * .55, -r * .28);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(0, -r * .28, r * .18, 0, 7); ctx.fill();
    } else if (name === 'lock'){
      ctx.beginPath(); ctx.arc(0, -r * .35, r * .38, Math.PI, 0); ctx.stroke();
      ctx.strokeRect(-r * .68, -r * .35, r * 1.36, r * 1.1);
      ctx.beginPath(); ctx.arc(0, r * .18, r * .14, 0, 7); ctx.fill();
    } else if (name === 'shield'){
      ctx.beginPath();
      ctx.moveTo(0, -r * .95);
      ctx.lineTo(r * .72, -r * .6);
      ctx.lineTo(r * .72, r * .15);
      ctx.quadraticCurveTo(r * .6, r * .7, 0, r * .95);
      ctx.quadraticCurveTo(-r * .6, r * .7, -r * .72, r * .15);
      ctx.lineTo(-r * .72, -r * .6);
      ctx.closePath(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-r * .3, 0); ctx.lineTo(-r * .06, r * .26); ctx.lineTo(r * .34, -r * .22); ctx.stroke();
    } else if (name === 'camera'){
      ctx.strokeRect(-r * .92, -r * .45, r * 1.84, r * 1.3);
      ctx.beginPath(); ctx.moveTo(-r * .3, -r * .45); ctx.lineTo(-r * .16, -r * .78); ctx.lineTo(r * .16, -r * .78); ctx.lineTo(r * .3, -r * .45); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, r * .18, r * .38, 0, 7); ctx.stroke();
    } else if (name === 'calendar'){
      ctx.strokeRect(-r * .85, -r * .6, r * 1.7, r * 1.5);
      ctx.beginPath(); ctx.moveTo(-r * .85, -r * .15); ctx.lineTo(r * .85, -r * .15); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-r * .35, -r * .85); ctx.lineTo(-r * .35, -r * .45); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(r * .35, -r * .85); ctx.lineTo(r * .35, -r * .45); ctx.stroke();
    } else if (name === 'check'){
      ctx.beginPath(); ctx.arc(0, 0, r * .92, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-r * .42, r * .05); ctx.lineTo(-r * .1, r * .4); ctx.lineTo(r * .45, -r * .32); ctx.stroke();
    } else if (name === 'stamp'){
      ctx.strokeRect(-r * .75, r * .25, r * 1.5, r * .5);
      ctx.beginPath(); ctx.moveTo(-r * .5, r * .25);
      ctx.quadraticCurveTo(-r * .3, -r * .4, -r * .1, -r * .4);
      ctx.quadraticCurveTo(r * .1, -r * .4, r * .1, -r * .15);
      ctx.stroke();
      ctx.strokeRect(-r * .5, -r * .05, r * .6, r * .18);
    }
    ctx.restore();
  };

  /* ── 7. 信息卡绘制（共享视觉：水印相机式半透明底板） ──
   * opts: { corner:'tl/tr/bl/br', margin(比例), bg:'#0f172a'|'#ffffff'|'none', bgAlpha:0-100,
   *         fontSize(px 相对画布已定), radius, textColor, iconColor, rows:[{icon,label,value}] } */
  WMC.paintCard = function (ctx, W, H, opts){
    const style = { fontSize: opts.fontSize, padV: opts.fontSize * .7, padH: opts.fontSize * .85,
      lineGap: 0, iconSize: opts.fontSize * 1.1 };
    const box = WMC.cardBox(opts.rows, style);
    const margin = Math.min(W, H) * (opts.margin == null ? .035 : opts.margin);
    const x = (opts.corner === 'tr' || opts.corner === 'br') ? W - box.w - margin : margin;
    const y = (opts.corner === 'bl' || opts.corner === 'br') ? H - box.h - margin : margin;
    ctx.save();
    if (opts.bg && opts.bg !== 'none'){
      ctx.globalAlpha = (opts.bgAlpha == null ? 62 : opts.bgAlpha) / 100;
      ctx.fillStyle = opts.bg;
      if (ctx.roundRect){
        ctx.beginPath(); ctx.roundRect(x, y, box.w, box.h, opts.radius == null ? 8 : opts.radius); ctx.fill();
      } else {
        ctx.fillRect(x, y, box.w, box.h);
      }
      ctx.globalAlpha = 1;
    }
    const light = !opts.bg || opts.bg === 'none' ? (opts.textColor || '#ffffff') : (opts.bg === '#ffffff' ? '#1f2937' : '#ffffff');
    const iconColor = opts.iconColor || light;
    ctx.font = '600 ' + opts.fontSize + 'px "PingFang SC","Segoe UI","Microsoft YaHei",sans-serif';
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const rowY0 = y + style.padV + box.lineH / 2;
    opts.rows.forEach((r, i) => {
      const cy = rowY0 + i * box.lineH;
      let cx = x + style.padH;
      if (r.icon){
        WMC.drawIcon(ctx, r.icon, cx + box.iconSize / 2, cy, box.iconSize, iconColor);
        cx += box.iconSize + opts.fontSize * .45;
      }
      if (r.label){
        ctx.fillStyle = (opts.bg === '#ffffff') ? '#64748b' : 'rgba(255,255,255,.78)';
        ctx.fillText(r.label + '：', cx, cy);
        cx += WMC.textW(r.label + '：', opts.fontSize);
      }
      ctx.fillStyle = light;
      ctx.fillText(r.value || '', cx, cy);
    });
    ctx.restore();
    return { x, y, w: box.w, h: box.h };
  };

  /* ── 8. 平铺文字底（grid/brick/random 精简版，与 studio 引擎同参逻辑） ──
   * opts: { text, size, color, alpha, rotate, tileMode:'grid'|'brick'|'random', gapX, gapY, jitter } */
  WMC.wmRand = function (seed){
    let s = (seed * 9301 + 49297) % 233280;
    return s / 233280;
  };
  WMC.paintTile = function (ctx, W, H, opts){
    if (!opts.text || !opts.text.trim()) return;
    const lineH = opts.size * 1.15;
    const th = lineH;
    ctx.save();
    ctx.font = '600 ' + opts.size + 'px "PingFang SC","Segoe UI","Microsoft YaHei",sans-serif';
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.globalAlpha = (opts.alpha == null ? 30 : opts.alpha) / 100;
    ctx.fillStyle = opts.color;
    const tw = ctx.measureText(opts.text).width;
    ctx.translate(W / 2, H / 2);
    ctx.rotate((opts.rotate == null ? -30 : opts.rotate) * Math.PI / 180);
    const diag = Math.sqrt(W * W + H * H);
    const stepX = Math.max(tw * .3, tw + (opts.gapX == null ? 220 : opts.gapX));
    const stepY = Math.max(th * .3, th + (opts.gapY == null ? 180 : opts.gapY));
    let row = 0;
    for (let y = -diag / 2 - th; y < diag / 2 + th; y += stepY, row++){
      let dx0 = (opts.tileMode === 'brick' && row % 2 === 1) ? stepX / 2 : 0;
      let col = 0;
      for (let x = -diag / 2 - tw; x < diag / 2 + tw; x += stepX, col++){
        let dx = dx0, dy = 0, dr = 0;
        if (opts.tileMode === 'random'){
          const seed = row * 131 + col + 1;
          const j = (opts.jitter == null ? 14 : opts.jitter) / 100;
          dx += (WMC.wmRand(seed) - .5) * 2 * stepX * j;
          dy += (WMC.wmRand(seed + 7919) - .5) * 2 * stepY * j;
          dr = 0;
        }
        ctx.save();
        ctx.translate(x + dx, y + dy);
        ctx.rotate(dr * Math.PI / 180);
        ctx.fillText(opts.text, 0, 0);
        ctx.restore();
      }
    }
    ctx.restore();
  };

  /* ── 9. HEIC 检测（ftyp brand） ── */
  WMC.isHeicName = function (name){ return /\.(heic|heif)$/i.test(String(name || '')); };
  WMC.heicBrand = function (buf){
    if (!buf || buf.length < 12 || buf.toString('ascii', 4, 8) !== 'ftyp') return '';
    return buf.toString('ascii', 8, 12).toLowerCase();
  };

  return WMC;
});
