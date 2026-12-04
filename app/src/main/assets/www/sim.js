/*
 * Fishing Rig Lab — 2D 채비 물리 시뮬레이터 (바닥 근처 확대)
 *
 * 원줄·목줄·가지줄을 짧은 마디(입자)로 나누고 Verlet 적분 + 거리 제약으로 줄을 표현한다.
 * 각 마디에는 물살이 끄는 힘(상대속도에 비례하는 항력), 수중 무게(줄<스냅<바늘·미끼<봉돌),
 * 바닥 충돌·마찰이 작용한다. 물살은 바닥에 가까울수록 느려지고(경계층) 약한 난류가 섞인다.
 * 봉돌은 밀림 등급(안정/주의/밀림)에 맞춰 바닥에서 움직이고 나머지 채비는 물리로 따라간다.
 *
 * 좌표: 세계 단위 cm, x = 바다쪽(+), y = 바닥에서 위(+). 계수는 모양을 위한 가정값이다.
 */
(function (global) {
  'use strict';

  var DT = 1 / 60, SUB = 2, ITER = 12;
  var SEG_TRUNK = 2.5, SEG_BRANCH = 1.5;

  // 마디 종류별 수중 무게(cm/s²)와 항력 계수(1/s)
  var KIND = {
    main: { g: 22, k: 3.2 },   // 원줄 (나일론)
    pe: { g: 8, k: 3.0 },      // 원줄 (합사: 물보다 약간 무거운 정도)
    leader: { g: 30, k: 3.4 }, // 목줄 (카본)
    branch: { g: 26, k: 3.8 }, // 가지줄
    snap: { g: 60, k: 2.0 },
    hook: { g: 70, k: 2.6 },   // 바늘 + 미끼
    sinker: { g: 900, k: 0.3 },
    bed: { g: 48, k: 3.0 }     // 봉돌 아래 가지줄: 바닥에 깔린다
  };
  // 원줄이 당겨 세우는 봉돌 위 채비 각도 (바닥 기준, 육지쪽으로 기울어짐)
  var PRE_DEG = 75, MAIN_DEG = 70;

  function World(spec) {
    // spec: { parts, line, bait, U, grade, scale, anchor }
    this.spec = spec;
    this.n = []; this.c = []; this.labels = []; this.hooks = [];
    this.t = 0;
    this.build();
  }

  World.prototype.add = function (x, y, kind, pinned) {
    var p = { x: x, y: y, px: x, py: y, kind: kind, inv: pinned ? 0 : 1 };
    this.n.push(p);
    return this.n.length - 1;
  };
  World.prototype.link = function (a, b, len, style) {
    this.c.push({ a: a, b: b, len: len, style: style });
  };
  // a에서 (dx,dy) 방향으로 총 길이 L을 seg 길이 마디로 이어 붙이고 마지막 입자 번호를 돌려준다
  World.prototype.chain = function (a, dx, dy, L, seg, kind, style, endKind) {
    var m = Math.max(1, Math.round(L / seg)), s = L / m, prev = a, x = this.n[a].x, y = this.n[a].y;
    for (var i = 1; i <= m; i++) {
      x += dx * s; y += dy * s;
      var k = this.add(x, Math.max(0.3, y), i === m && endKind ? endKind : kind);
      this.link(prev, k, s, style);
      prev = k;
    }
    return prev;
  };

  World.prototype.build = function () {
    var sp = this.spec, parts = sp.parts;
    var si = -1;
    parts.forEach(function (p, i) { if (p.kind === 'sinker') si = i; });
    var pre = si < 0 ? parts : parts.slice(0, si), post = si < 0 ? [] : parts.slice(si + 1);
    var mainKind = sp.line && sp.line.indexOf('합사') === 0 ? 'pe' : 'main';

    // 봉돌 위치(바닥)와 원줄이 들어오는 방향(육지·위쪽)
    var sinkH = sp.sinker ? 1.2 + sp.sinker.ho / 25 : 2;
    this.sink = this.add(0, sinkH, 'sinker', true);
    this.sinkBase = { x: 0, y: sinkH };
    var ang = PRE_DEG * Math.PI / 180, ux = -Math.cos(ang), uy = Math.sin(ang);

    // 봉돌 위 부품을 봉돌에서 원줄 쪽으로 거꾸로 쌓는다
    var cur = this.sink, self = this;
    this.link(this.sink, this.sink, 0, 'none');
    var revPre = pre.slice().reverse();
    var pendingBranches = [];
    revPre.forEach(function (p) {
      if (p.kind === 'trunk') {
        var end = self.chain(cur, ux, uy, p.len, SEG_TRUNK, 'leader', 'leader');
        if (p.joint) { self.n[end].kind = 'snap'; }
        if (p.label) self.labels.push({ node: end, text: p.label, total: p.total });
        cur = end;
      } else if (p.kind === 'branch') {
        pendingBranches.push({ at: cur, len: p.len });
      } else if (p.kind === 'hook') {
        var h = self.add(self.n[cur].x + ux * 1.2, self.n[cur].y + uy * 1.2, 'hook');
        self.link(cur, h, 1.2, 'leader');
        self.hooks.push({ node: h, from: cur });
        var nxt = self.add(self.n[h].x + ux * 1.2, self.n[h].y + uy * 1.2, 'snap');
        self.link(h, nxt, 1.2, 'leader');
        cur = nxt;
      }
    });
    // 봉돌 위 채비 꼭대기: 원줄 장력이 붙잡고 있다 (봉돌과 함께 움직이고 물살에 조금 흔들림)
    this.top = cur !== this.sink ? cur : -1;
    if (this.top >= 0) {
      var tp = this.n[this.top];
      var L = Math.hypot(tp.x - this.n[this.sink].x, tp.y - this.n[this.sink].y) * 0.995;
      this.topOff = { x: ux * L, y: uy * L };
      tp.inv = 0;
    }
    // 원줄: 꼭대기에서 위쪽 고정점까지 (약간 느슨하게)
    var start = this.n[cur];
    var ma = MAIN_DEG * Math.PI / 180;
    var ax = start.x - Math.cos(ma) * sp.mainLen, ay = start.y + Math.sin(ma) * sp.mainLen;
    this.anchor = this.add(ax, ay, mainKind, true);
    var d = Math.hypot(ax - start.x, ay - start.y);
    var m = Math.max(4, Math.round(d / 6)), prev = cur;
    for (var i = 1; i < m; i++) {
      var k = this.add(start.x + (ax - start.x) * i / m, start.y + (ay - start.y) * i / m, mainKind);
      this.link(prev, k, d * 1.003 / m, 'main'); prev = k;
    }
    this.link(prev, this.anchor, d * 1.003 / m, 'main');

    // 가지줄: 부착점에서 아래쪽으로 내린 상태에서 시작
    pendingBranches.forEach(function (b) {
      var end = self.chain(b.at, 0.3, -1, b.len, SEG_BRANCH, 'branch', 'branch', 'hook');
      self.hooks.push({ node: end, from: end - 1 });
    });
    // 봉돌 아래: 가지줄(바늘 포함)은 봉돌 고리에서 바닥을 따라, 끝바늘은 짧게
    var pdir = sp.U < 0 ? -1 : 1, tailNo = 0;
    post.forEach(function (p, i) {
      var spread = 0.15 * i;
      if (p.kind === 'tail' || p.kind === 'trunk') {
        var end = self.chain(self.sink, pdir, -0.05 + spread * 0.3, p.len, SEG_BRANCH * 1.4, 'bed', 'branch', 'hook');
        self.hooks.push({ node: end, from: end - 1 });
        self.labels.push({ node: end, text: '가지줄 ' + p.len + 'cm', below: true, row: tailNo++ });
      } else if (p.kind === 'hook') {
        var e2 = self.chain(self.sink, pdir, -0.05, 3, 1.5, 'bed', 'branch', 'hook');
        self.hooks.push({ node: e2, from: e2 - 1 });
      }
    });
    this.c = this.c.filter(function (c) { return c.style !== 'none'; });
  };

  // 수심(바닥 위 높이)별 물살: 바닥 근처는 느리다 (1/7 거듭제곱 경계층)
  World.prototype.flow = function (x, y, t) {
    var U = this.spec.U;
    var prof = Math.pow(Math.min(1, Math.max(0.02, y / 40)), 1 / 7);
    var turb = 1 + 0.22 * Math.sin(t * 2.3 + x * 0.11 + y * 0.29) + 0.12 * Math.sin(t * 5.1 - x * 0.27);
    var w = 0.12 * Math.abs(U) * Math.sin(t * 1.7 + x * 0.19 + y * 0.07);
    return { u: U * prof * turb, w: w };
  };

  World.prototype.sinkerDrift = function (t) {
    // 등급에 맞춘 봉돌 이동(cm): 4초 주기로 밀렸다 돌아옴 (화면 반복용)
    var dir = this.spec.U >= 0 ? 1 : -1, amp = this.spec.grade === '밀림' ? 22 : this.spec.grade === '주의' ? 7 : 0;
    if (!amp) return 0;
    var ph = (t % 4) / 4;
    var f = ph < 0.45 ? ph / 0.45 : ph < 0.8 ? 1 : 1 - (ph - 0.8) / 0.2;
    return dir * amp * (0.5 - 0.5 * Math.cos(Math.PI * f));
  };

  World.prototype.step = function () {
    var h = DT / SUB;
    for (var s = 0; s < SUB; s++) {
      this.t += h;
      var sk = this.n[this.sink];
      sk.x = this.sinkBase.x + this.sinkerDrift(this.t); sk.y = this.sinkBase.y; sk.px = sk.x; sk.py = sk.y;
      if (this.top >= 0) {
        var tp = this.n[this.top], U = this.spec.U;
        var sway = 0.05 * U * (1 + 0.25 * Math.sin(this.t * 1.3));
        tp.x = sk.x + this.topOff.x + sway; tp.y = sk.y + this.topOff.y - Math.abs(sway) * 0.2; tp.px = tp.x; tp.py = tp.y;
      }
      for (var i = 0; i < this.n.length; i++) {
        var p = this.n[i];
        if (!p.inv) continue;
        var K = KIND[p.kind] || KIND.main;
        var vx = (p.x - p.px) / h, vy = (p.y - p.py) / h;
        var f = this.flow(p.x, p.y, this.t);
        var ax = K.k * (f.u - vx), ay = K.k * (f.w - vy) - K.g;
        var nx = p.x + (p.x - p.px) * 0.985 + ax * h * h, ny = p.y + (p.y - p.py) * 0.985 + ay * h * h;
        p.px = p.x; p.py = p.y; p.x = nx; p.y = ny;
      }
      for (var it = 0; it < ITER; it++) {
        for (var j = 0; j < this.c.length; j++) {
          var c = this.c[j], a = this.n[c.a], b = this.n[c.b];
          var dx = b.x - a.x, dy = b.y - a.y, dist = Math.sqrt(dx * dx + dy * dy) || 1e-6;
          var w = a.inv + b.inv; if (!w) continue;
          // 줄은 늘어나지 않지만 접히는 건 자유 (dist > len 일 때만 당김) → 처짐·눕기가 자연스럽다
          if (dist <= c.len && c.style !== 'main') { if (dist > c.len * 0.98) continue; }
          var diff = (dist - c.len) / dist;
          if (dist < c.len && c.style !== 'main') diff *= 0.15;
          a.x += dx * diff * a.inv / w; a.y += dy * diff * a.inv / w;
          b.x -= dx * diff * b.inv / w; b.y -= dy * diff * b.inv / w;
        }
        // 바닥
        for (var q = 0; q < this.n.length; q++) {
          var r = this.n[q];
          if (r.inv && r.y < 0.4) { r.y = 0.4; r.px = r.x - (r.x - r.px) * 0.25; r.py = r.y; }
        }
      }
    }
  };
  World.prototype.settle = function (steps) { for (var i = 0; i < steps; i++) this.step(); };

  // ---------------------------------------------------------------- 그리기
  function hookDraw(ctx, x, y, angle, s, color) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
    ctx.strokeStyle = color; ctx.lineWidth = 1.7 * s; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(7 * s, 0);
    ctx.arc(7 * s, 3.2 * s, 3.2 * s, -Math.PI / 2, Math.PI * 0.85, false);
    ctx.stroke();
    ctx.restore();
  }

  function Sim(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.worlds = []; this.raf = 0; this.running = false;
    this.particles = [];
    for (var i = 0; i < 46; i++) this.particles.push({ x: Math.random(), y: Math.random(), l: 0.4 + Math.random() * 0.6 });
    this.reduce = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // opts: { base: worldSpec, compare: worldSpec|null, U, labels:{base, compare} }
  Sim.prototype.set = function (opts) {
    this.opts = opts;
    var rigLen = function (parts) {
      return parts.reduce(function (a, p) { return a + (p.kind === 'trunk' ? p.len : p.kind === 'tail' ? p.len * 0.9 : 0); }, 0);
    };
    var specs = [opts.base].concat(opts.compare ? [opts.compare] : []);
    var maxPre = 0, maxPost = 0;
    specs.forEach(function (sp) {
      var si = sp.parts.map(function (p) { return p.kind; }).indexOf('sinker');
      maxPre = Math.max(maxPre, rigLen(si < 0 ? sp.parts : sp.parts.slice(0, si)));
      maxPost = Math.max(maxPost, rigLen(si < 0 ? [] : sp.parts.slice(si + 1)) + 8);
    });
    var dir = opts.U >= 0 ? 1 : -1;
    var drift = specs.some(function (sp) { return sp.grade === '밀림'; }) ? 24 : specs.some(function (sp) { return sp.grade === '주의'; }) ? 9 : 0;
    // 화면에 들어올 범위(cm): 채비 길이에 맞추고 밀림 방향으로 여유
    var cosP = Math.cos(PRE_DEG * Math.PI / 180), sinP = Math.sin(PRE_DEG * Math.PI / 180);
    var left = -(maxPre * cosP + 14) - (dir < 0 ? drift + (maxPost > 8 ? maxPost : 0) : 0);
    var right = 16 + (dir > 0 ? drift + maxPost : 0);
    if (right - left < 45) { var add = (45 - (right - left)) / 2; left -= add; right += add; }
    // 세운 채비가 위로 잘리지 않게: 화면 높이에 맞춰 가로 범위를 넓힌다 (위쪽 글자 자리 64px 남김)
    var W0 = this.cv.clientWidth || 350, bed0 = (this.cv.clientHeight || 230) - 34;
    var needH = maxPre * sinP + 6, maxScale = (bed0 - 64) / Math.max(needH, 1);
    if (W0 / (right - left) > maxScale) { var add2 = (W0 / maxScale - (right - left)) / 2; left -= add2; right += add2; }
    this.view = { left: left, right: right };
    var mainLen = 400;
    this.worlds = specs.map(function (sp) { sp.U = opts.U; sp.mainLen = mainLen; var w = new World(sp); w.settle(300); return w; });
    this.draw();
    if (!this.reduce) this.start();
  };

  Sim.prototype.start = function () {
    if (this.running) return;
    this.running = true;
    var self = this, last = 0;
    var loop = function (ts) {
      if (!self.running) return;
      if (ts - last > 14) { self.worlds.forEach(function (w) { w.step(); }); self.draw(); last = ts; }
      self.raf = global.requestAnimationFrame(loop);
    };
    this.raf = global.requestAnimationFrame(loop);
  };
  Sim.prototype.stop = function () { this.running = false; if (this.raf) global.cancelAnimationFrame(this.raf); };

  Sim.prototype.draw = function () {
    var cv = this.cv, ctx = this.ctx, o = this.opts; if (!o) return;
    var dpr = global.devicePixelRatio || 1, W = cv.clientWidth || 350, H = cv.clientHeight || 230;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var v = this.view, bedPx = H - 34;
    var scale = W / (v.right - v.left);
    var top = bedPx / scale;                                  // 화면 위끝 높이(cm)
    var X = function (x) { return (x - v.left) * scale; }, Y = function (y) { return bedPx - y * scale; };

    // 물
    var g = ctx.createLinearGradient(0, 0, 0, bedPx);
    g.addColorStop(0, '#CFE4EE'); g.addColorStop(1, '#B9D6E2');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, bedPx);
    // 물살 입자 (높이별 속도 반영)
    var U = o.U, t = this.worlds[0] ? this.worlds[0].t : 0;
    ctx.strokeStyle = 'rgba(31,95,134,0.35)'; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
    for (var i = 0; i < this.particles.length; i++) {
      var pa = this.particles[i], hy = pa.y * top;
      var sp = U * Math.pow(Math.min(1, Math.max(0.02, hy / 40)), 1 / 7);
      if (this.running) pa.x += sp * DT / (v.right - v.left);
      if (pa.x > 1) pa.x -= 1; if (pa.x < 0) pa.x += 1;
      var px = pa.x * W, py = Y(hy), len = Math.min(16, Math.abs(sp) * 0.7 + 2) * pa.l;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - (U >= 0 ? len : -len), py); ctx.stroke();
    }
    // 바닥 (모래)
    var sg = ctx.createLinearGradient(0, bedPx, 0, H);
    sg.addColorStop(0, '#D6C7A6'); sg.addColorStop(1, '#C2B08A');
    ctx.fillStyle = sg; ctx.fillRect(0, bedPx, W, H - bedPx);
    ctx.fillStyle = 'rgba(120,100,70,0.25)';
    for (var sd = 0; sd < 60; sd++) { var sx = (sd * 97.13) % W, syy = bedPx + 4 + (sd * 37.7) % (H - bedPx - 6); ctx.fillRect(sx, syy, 1.5, 1.5); }

    // 채비들: 비교가 있으면 기준 채비는 흐리게, 비교 채비는 진하게
    var self = this;
    this.worlds.forEach(function (w, idx) {
      var dim = self.worlds.length > 1 && idx === 0;
      if (!dim) { ctx.save(); self.drawWorld(ctx, w, X, Y, scale, false); ctx.restore(); return; }
      // 흐린 채비: 별도 층에 한 번 그리고 층 전체를 한 번만 흐리게 (선마다 필터를 걸면 느림)
      var off = self.off || (self.off = global.document.createElement('canvas'));
      // 흐린 층은 어차피 번지므로 낮은 해상도(1배)로 그려 비용을 줄인다
      var ow = Math.round(W), oh = Math.round(H);
      if (off.width !== ow || off.height !== oh) { off.width = ow; off.height = oh; }
      var oc = off.getContext('2d');
      oc.setTransform(1, 0, 0, 1, 0, 0); oc.clearRect(0, 0, ow, oh);
      self.drawWorld(oc, w, X, Y, scale, true);
      ctx.save(); ctx.globalAlpha = 0.32;
      if ('filter' in ctx) ctx.filter = 'blur(1.3px)';
      ctx.drawImage(off, 0, 0, W, H); ctx.restore();
    });

    // 눈금·안내
    ctx.fillStyle = '#0F2533'; ctx.font = '11px system-ui, sans-serif';
    var bar = 10 * scale, bx = W - bar - 12, by = 58;
    ctx.fillRect(bx, by, bar, 2); ctx.fillText('10cm', bx, by - 4);
    ctx.fillStyle = '#4A6170'; ctx.font = '10px system-ui, sans-serif';
    ctx.fillText('← 육지(원줄 쪽)', 8, 14);
    ctx.textAlign = 'right'; ctx.fillText('바다 →', W - 8, 14); ctx.textAlign = 'left';
    ctx.fillStyle = '#1F5F86'; ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(Math.abs(U) < 0.5 ? '물살 거의 없음' : (U > 0 ? '바다쪽 → ' : '← 육지쪽 ') + Math.round(Math.abs(U) * 10) / 10 + 'cm/s (바닥 근처는 더 느려요)', W / 2, 30);
    ctx.textAlign = 'left';
    if (o.legend) {
      ctx.font = '10.5px system-ui, sans-serif'; ctx.fillStyle = '#4A6170';
      ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(6, 38, ctx.measureText(o.legend).width + 8, 16);
      ctx.fillStyle = '#0F2533'; ctx.fillText(o.legend, 10, 50);
    }
  };

  Sim.prototype.drawWorld = function (ctx, w, X, Y, scale, dim) {
    var n = w.n, sp = w.spec;
    // 줄
    w.c.forEach(function (c) {
      var a = n[c.a], b = n[c.b];
      ctx.strokeStyle = c.style === 'main' ? '#24323B' : '#0F2533';
      ctx.lineWidth = c.style === 'main' ? 1.1 : c.style === 'leader' ? 1.3 : 1.0;
      if (c.style === 'main' && sp.line && sp.line.indexOf('합사') === 0) ctx.strokeStyle = '#2E7D5B';
      ctx.beginPath(); ctx.moveTo(X(a.x), Y(a.y)); ctx.lineTo(X(b.x), Y(b.y)); ctx.stroke();
    });
    // 스냅도래
    n.forEach(function (p) {
      if (p.kind !== 'snap') return;
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = '#0F2533'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 2.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
    // 바늘·미끼
    var hs = Math.max(0.8, 1.3 * scale / 7);   // 바늘 길이 약 1.3cm
    w.hooks.forEach(function (hk) {
      var p = n[hk.node], f = n[hk.from] || p;
      var ang = Math.atan2(Y(p.y) - Y(f.y), X(p.x) - X(f.x));
      var bx = X(p.x), by = Y(p.y);
      // 미끼: 청/참갯지렁이는 길게 흐르고, 크릴은 짧고 둥글게
      var tail = Math.atan2(-(0.2), sp.U >= 0 ? 1 : -1);
      ctx.strokeStyle = sp.bait === '크릴' ? '#E39A70' : sp.bait === '참갯지렁이' ? '#A65A4E' : '#B9707A';
      ctx.lineWidth = Math.max(2, (sp.bait === '크릴' ? 0.55 : 0.4) * scale); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(bx, by);
      var L = (sp.bait === '크릴' ? 1.6 : 3.5) * scale, wig = Math.sin(w.t * 4 + hk.node) * 0.25 * scale;
      ctx.quadraticCurveTo(bx + Math.cos(tail + ang * 0.3) * L * 0.5, by + wig, bx + Math.cos(tail) * L, by + Math.sin(tail) * L + wig * 0.6);
      ctx.stroke();
      hookDraw(ctx, bx, by, ang, hs, '#B4561C');
    });
    // 봉돌
    var s = n[w.sink], ho = sp.sinker ? sp.sinker.ho : 20, flat = sp.sinker && sp.sinker.shape === '납작형';
    var rw = (flat ? 2.6 : 1.7) * (0.75 + ho / 70) * scale, rh = (flat ? 1.0 : 1.6) * (0.75 + ho / 70) * scale;
    var sg = ctx.createRadialGradient(X(s.x) - rw * 0.3, Y(s.y) - rh * 0.4, 1, X(s.x), Y(s.y), rw);
    sg.addColorStop(0, '#7C8E98'); sg.addColorStop(1, '#3A4B55');
    ctx.fillStyle = sg; ctx.beginPath();
    if (ctx.ellipse) ctx.ellipse(X(s.x), Y(s.y), rw, rh, 0, 0, Math.PI * 2); else ctx.arc(X(s.x), Y(s.y), rw, 0, Math.PI * 2);
    ctx.fill();
    // 이름표
    if (!dim) {
      ctx.fillStyle = '#4A6170'; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('봉돌 ' + ho + '호' + (flat ? ' 납작' : ''), X(s.x), Y(0) + 16);
      w.labels.forEach(function (lb) {
        var p = n[lb.node];
        if (lb.below) ctx.fillText(lb.text.replace('가지줄 ', ''), X(p.x), Y(p.y) - 12 - (lb.row || 0) * 11);
        else ctx.fillText(lb.text, X(p.x) + 10, Y(p.y) - 10);
      });
      ctx.textAlign = 'left';
    }
  };

  global.RigSim = { create: function (canvas) { return new Sim(canvas); }, World: World };
})(window);
