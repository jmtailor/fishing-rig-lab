/*
 * Fishing Rig Lab — 위에서 본 화면 (평면도)
 *
 * 바다를 보고 선 낚시꾼 기준: 화면 아래 = 육지(나), 화면 위 = 바다(던지는 방향).
 * 물살 방향은 (조류 방위 − 바다 방향)으로 회전해서 그린다. 그래서 바다 방향(폰 나침반)을 바꾸면
 * 물살·북쪽 표시가 함께 돈다.
 * 원줄은 옆흐름만큼 배가 부르고, 봉돌은 밀림 등급만큼 물살 쪽으로 오가며,
 * 봉돌 위 목줄·가지줄은 물살 쪽으로 눕고, 봉돌 아래 가지줄은 바닥에 물살 방향으로 깔린다.
 * 채비 크기는 확대해서 그린 그림이다(거리 축척 아님).
 */
(function (global) {
  'use strict';

  var DIRS = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];
  function dirName(d) { return DIRS[Math.round((((d % 360) + 360) % 360) / 22.5) % 16]; }
  function r1(x) { return Math.round(x * 10) / 10; }

  function Top(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.o = null; this.t = 0; this.raf = 0; this.running = false;
    this.parts = [];
    for (var i = 0; i < 60; i++) this.parts.push({ x: Math.random(), y: Math.random(), a: Math.random() });
    this.reduce = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // o: { v, deg, cast, grade, rig:{pre:[{len, n, bLen}], post:[len], ho}, phase, wxText, live }
  Top.prototype.set = function (o) {
    this.o = o; this.draw();
    if (!this.reduce) this.start();
  };
  Top.prototype.start = function () {
    if (this.running) return;
    this.running = true;
    var self = this, last = 0;
    var loop = function (ts) {
      if (!self.running) return;
      if (ts - last > 30) { self.t += (last ? Math.min(ts - last, 100) : 33) / 1000; self.draw(); last = ts; }
      self.raf = global.requestAnimationFrame(loop);
    };
    this.raf = global.requestAnimationFrame(loop);
  };
  Top.prototype.stop = function () { this.running = false; if (this.raf) global.cancelAnimationFrame(this.raf); };

  function drift(t, grade) {
    var amp = grade === '밀림' ? 30 : grade === '주의' ? 11 : 0;
    if (!amp) return 0;
    var ph = (t % 4) / 4, f = ph < 0.45 ? ph / 0.45 : ph < 0.8 ? 1 : 1 - (ph - 0.8) / 0.2;
    return amp * (0.5 - 0.5 * Math.cos(Math.PI * f));
  }

  function hook(ctx, x, y, ang, col) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(5, 0); ctx.arc(5, 2.4, 2.4, -Math.PI / 2, Math.PI * 0.85); ctx.stroke();
    ctx.restore();
  }

  Top.prototype.draw = function () {
    var cv = this.cv, ctx = this.ctx, o = this.o; if (!o) return;
    var dpr = global.devicePixelRatio || 1, W = cv.clientWidth || 350, H = cv.clientHeight || 300;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var t = this.t, shoreY = H - 46;
    var has = o.v != null && o.deg != null;
    var rel = has ? (o.deg - o.cast) * Math.PI / 180 : 0;           // 0 = 바다쪽(화면 위)
    var ux = Math.sin(rel), uy = -Math.cos(rel);                     // 화면에서 물이 흘러가는 방향
    var v = has ? o.v : 0, along = v * Math.cos(rel), side = v * Math.sin(rel);

    // 바다
    var g = ctx.createLinearGradient(0, 0, 0, shoreY);
    g.addColorStop(0, '#BFDCE8'); g.addColorStop(1, '#DCEDF3');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, shoreY);
    // 물살 입자
    if (has && v >= 0.5) {
      var sp = Math.min(1, v / 30);
      ctx.strokeStyle = 'rgba(31,95,134,' + (0.25 + 0.35 * sp) + ')'; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
      for (var i = 0; i < this.parts.length; i++) {
        var p = this.parts[i], k = (t * (0.03 + 0.09 * sp) * (0.7 + p.a * 0.6));
        var px = ((p.x + ux * k) % 1 + 1) % 1 * W, py = ((p.y + uy * k) % 1 + 1) % 1 * shoreY;
        var l = 6 + 12 * sp;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - ux * l, py - uy * l); ctx.stroke();
      }
    }
    // 육지(갯바위·방파제)와 나
    ctx.fillStyle = '#A9B4B9'; ctx.beginPath(); ctx.moveTo(0, shoreY + 6);
    for (var x = 0; x <= W; x += 14) ctx.lineTo(x, shoreY + 3 * Math.sin(x * 0.09) + (x % 28 ? 2 : -1));
    ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
    var me = { x: W / 2, y: shoreY + 18 };
    ctx.fillStyle = '#0F2533'; ctx.beginPath(); ctx.arc(me.x, me.y, 6, 0, Math.PI * 2); ctx.fill();
    ctx.font = '700 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#0F2533';
    ctx.fillText('나', me.x + 16, me.y + 4);

    // 봉돌 위치 (밀림만큼 물살 방향으로 오감)
    var base = { x: W / 2, y: shoreY * 0.42 }, d = drift(t, o.grade);
    var sk = { x: base.x + ux * d, y: base.y + uy * d };
    // 원줄: 옆흐름만큼 배가 부름
    var belly = Math.max(-46, Math.min(46, side * 1.6)) * (1 + 0.08 * Math.sin(t * 1.3));
    var rod = { x: me.x, y: me.y - 10 };
    ctx.strokeStyle = '#0F2533'; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(rod.x, rod.y);
    ctx.quadraticCurveTo((rod.x + sk.x) / 2 + belly, (rod.y + sk.y) / 2, sk.x, sk.y); ctx.stroke(); ctx.setLineDash([]);
    if (d > 0.5) {   // 처음 자리
      ctx.strokeStyle = 'rgba(15,37,51,.35)'; ctx.beginPath(); ctx.arc(base.x, base.y, 5, 0, Math.PI * 2); ctx.stroke();
    }

    // 채비 (확대 그림): 목줄은 원줄 쪽(나 방향)으로, 물살 쪽으로 기울어짐
    var toMe = { x: rod.x - sk.x, y: rod.y - sk.y }, tl = Math.hypot(toMe.x, toMe.y) || 1; toMe.x /= tl; toMe.y /= tl;
    var S = 2.6;    // px/cm (확대)
    var lean = Math.min(0.9, v / 25), wig = function (ph) { return 0.12 * Math.sin(t * 2.2 + ph); };
    var cur = { x: sk.x, y: sk.y }, hookCol = '#B4561C';
    ctx.lineWidth = 1.3;
    (o.rig.pre || []).forEach(function (L, li) {
      // 75°로 선 목줄을 위에서 보면 짧게(cos75) 보이고, 물살에 밀린 만큼 옆으로 누움
      var proj = L.len * S * 0.26, push = L.len * S * 0.35 * lean;
      var top = { x: cur.x + toMe.x * proj + ux * push, y: cur.y + toMe.y * proj + uy * push };
      ctx.strokeStyle = '#0F2533'; ctx.beginPath(); ctx.moveTo(cur.x, cur.y); ctx.lineTo(top.x, top.y); ctx.stroke();
      for (var b = 1; b <= L.n; b++) {
        var f = b / (L.n + 1), ax = top.x + (cur.x - top.x) * f, ay = top.y + (cur.y - top.y) * f;
        var bl = L.bLen * S * (0.45 + 0.55 * lean) + 6;
        var ang = Math.atan2(uy, ux) + (has && v >= 0.5 ? wig(li * 3 + b) : 0.9);
        if (!(has && v >= 0.5)) ang = Math.atan2(toMe.y, toMe.x) + Math.PI / 2;
        var ex = ax + Math.cos(ang) * bl, ey = ay + Math.sin(ang) * bl;
        ctx.strokeStyle = '#0F2533'; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ex, ey); ctx.stroke();
        hook(ctx, ex, ey, ang, hookCol);
      }
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#0F2533'; ctx.beginPath(); ctx.arc(top.x, top.y, 2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      cur = top;
    });
    // 봉돌 아래 가지줄: 바닥에 물살 방향으로 깔림 (여러 개는 부채꼴)
    var post = o.rig.post || [], downAng = has && v >= 0.5 ? Math.atan2(uy, ux) : Math.atan2(-toMe.y, -toMe.x);
    post.forEach(function (len, i) {
      var spread = (i - (post.length - 1) / 2) * 0.22;
      var a = downAng + spread + (has && v >= 0.5 ? wig(i * 5) * 0.5 : 0), l = len * S * 0.95;
      var mx = sk.x + Math.cos(a + 0.08) * l * 0.5, my = sk.y + Math.sin(a + 0.08) * l * 0.5;
      var ex = sk.x + Math.cos(a) * l, ey = sk.y + Math.sin(a) * l;
      ctx.strokeStyle = '#0F2533'; ctx.beginPath(); ctx.moveTo(sk.x, sk.y); ctx.quadraticCurveTo(mx, my, ex, ey); ctx.stroke();
      hook(ctx, ex, ey, a, hookCol);
    });
    // 봉돌
    var col = o.grade === '밀림' ? '#B4561C' : o.grade === '주의' ? '#A26B00' : '#1F6B4A';
    var rad = 4.5 + (o.rig.ho || 20) / 10;
    var sg = ctx.createRadialGradient(sk.x - 2, sk.y - 2, 1, sk.x, sk.y, rad);
    sg.addColorStop(0, '#8FA0A8'); sg.addColorStop(1, '#2E3E46');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sk.x, sk.y, rad, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();

    // 위쪽 안내: 바다 방향
    ctx.textAlign = 'center'; ctx.fillStyle = '#1F4E66'; ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillText('↑ 바다 ' + dirName(o.cast) + ' ' + Math.round(o.cast) + '°' + (o.live ? ' (폰 방향 읽는 중)' : ''), W / 2, 18);
    ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = '#4A6170';
    ctx.textAlign = 'left'; ctx.fillText('← ' + dirName(o.cast - 90), 8, shoreY - 8);
    ctx.textAlign = 'right'; ctx.fillText(dirName(o.cast + 90) + ' →', W - 8, shoreY - 8);

    // 북쪽 표시 (오른쪽 위)
    var cx = W - 38, cy = 48, nr = -o.cast * Math.PI / 180;
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.strokeStyle = '#C8D5DB'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, 17, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(nr);
    ctx.fillStyle = '#B4561C'; ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(4, 0); ctx.lineTo(-4, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#9AA8AF'; ctx.beginPath(); ctx.moveTo(0, 13); ctx.lineTo(4, 0); ctx.lineTo(-4, 0); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#B4561C'; ctx.font = '700 9px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('N', cx + Math.sin(nr) * 23, cy - Math.cos(nr) * 23 + 3);

    // 물살 화살표 + 값 (왼쪽 위)
    var bx = 30, by = 48;
    ctx.fillStyle = 'rgba(255,255,255,.88)'; roundRect(ctx, 6, 28, 132, 52, 8); ctx.fill();
    if (has && v >= 0.5) {
      ctx.strokeStyle = '#1F5F86'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      var ax0 = bx - ux * 13, ay0 = by - uy * 13 + 6, ax1 = bx + ux * 13, ay1 = by + uy * 13 + 6, ha = Math.atan2(uy, ux);
      ctx.beginPath(); ctx.moveTo(ax0, ay0); ctx.lineTo(ax1, ay1);
      ctx.moveTo(ax1 - Math.cos(ha - 0.5) * 8, ay1 - Math.sin(ha - 0.5) * 8); ctx.lineTo(ax1, ay1); ctx.lineTo(ax1 - Math.cos(ha + 0.5) * 8, ay1 - Math.sin(ha + 0.5) * 8);
      ctx.stroke();
      ctx.textAlign = 'left'; ctx.fillStyle = '#1F5F86'; ctx.font = '700 12px system-ui, sans-serif';
      ctx.fillText(r1(v) + 'cm/s', 52, 46);
      ctx.font = '10.5px system-ui, sans-serif'; ctx.fillStyle = '#4A6170';
      ctx.fillText((along >= 0 ? '바다쪽 ' : '발앞쪽 ') + r1(Math.abs(along)), 52, 60);
      ctx.fillText((side >= 0 ? '오른쪽 ' : '왼쪽 ') + r1(Math.abs(side)), 52, 73);
    } else {
      ctx.textAlign = 'left'; ctx.fillStyle = '#4A6170'; ctx.font = '700 11px system-ui, sans-serif';
      ctx.fillText(has ? '물살 거의 없음' : '조류 정보 없음', 14, 58);
    }
    if (o.phase) {
      ctx.textAlign = 'left'; ctx.font = '700 11px system-ui, sans-serif'; ctx.fillStyle = '#1F5F86';
      ctx.fillText(o.phase, 10, 98);
    }
    // 판정 (아래)
    if (o.verdict) {
      ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'center';
      var tw = ctx.measureText(o.verdict).width + 16;
      ctx.fillStyle = 'rgba(255,255,255,.9)'; roundRect(ctx, W / 2 - tw / 2, shoreY - 34, tw, 20, 6); ctx.fill();
      ctx.fillStyle = col; ctx.fillText(o.verdict, W / 2, shoreY - 20);
    }
    ctx.font = '9.5px system-ui, sans-serif'; ctx.fillStyle = '#4A6170'; ctx.textAlign = 'right';
    ctx.fillText('위에서 본 그림 · 채비는 확대', W - 8, H - 6);
  };

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }

  global.TopView = { create: function (cv) { return new Top(cv); } };
})(window);
