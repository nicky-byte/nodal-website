/* The Nodal app's Home starfield (HomeView.swift StarField), ported 1:1:
   short dust dashes at fixed places that only twinkle in brightness.
   Same mulberry32 seed, length, angle, twinkle rate and dim skew as the app.
   One fixed canvas behind the whole page; the dark sections are see-through. */
(() => {
  'use strict';
  const canvas = document.getElementById('stars');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const COLOR = '207, 224, 247';   // app: 0xCFE0F7 in dark
  const BRIGHTNESS = 0.85;          // app: 0.85 in dark
  const TIERS = 8;
  const PHONE_AREA = 393 * 852;     // the app draws 280 stars on a phone screen
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  let stars = [], w = 0, h = 0, dpr = 1, raf = 0, last = 0, t0 = performance.now();

  function build() {
    let a = 917531 >>> 0;
    const n = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let x = Math.imul(a ^ (a >>> 15), 1 | a);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    const count = Math.round(Math.min(1400, Math.max(280, 280 * (w * h) / PHONE_AREA)));
    stars = [];
    for (let i = 0; i < count; i++) {
      const ang = n() * 2 * Math.PI;
      const len = 1.1 + 2.3 * n();
      stars.push({
        x: n(), y: n(),
        dx: Math.cos(ang) * len, dy: Math.sin(ang) * len,
        phase: n() * 2 * Math.PI,
        rate: 1.3 + 1.4 * n(),
        base: 0.12 + 0.85 * Math.pow(n(), 1.7)
      });
    }
  }

  function size() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const nw = canvas.clientWidth, nh = canvas.clientHeight;   // 100vw x 100lvh: no jump when a phone toolbar slides
    if (nw === w && nh === h && stars.length) return false;
    w = nw; h = nh;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    build();
    return true;
  }

  function draw(now) {
    const t = (now - t0) / 1000;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    const paths = [];
    for (let i = 0; i < TIERS; i++) paths.push(new Path2D());
    for (const s of stars) {
      const tw = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * s.rate + s.phase));
      const al = s.base * tw * BRIGHTNESS;
      if (al < 0.05) continue;
      const ti = Math.min(TIERS - 1, Math.floor(al * TIERS));
      const x = s.x * w, y = s.y * h;
      paths[ti].moveTo(x, y);
      paths[ti].lineTo(x - s.dx, y + s.dy);
    }
    for (let i = 0; i < TIERS; i++) {
      ctx.strokeStyle = 'rgba(' + COLOR + ',' + ((i + 0.5) / TIERS).toFixed(3) + ')';
      ctx.stroke(paths[i]);
    }
  }

  function frame(now) {
    raf = 0;
    if (now - last >= 33) { last = now; draw(now); }   // 30 fps, like the app
    if (!reduce.matches && !document.hidden) raf = requestAnimationFrame(frame);
  }

  function start() {
    if (raf) return;
    if (reduce.matches) { draw(performance.now()); return; }   // still frame
    raf = requestAnimationFrame(frame);
  }

  size();
  draw(performance.now());
  start();
  window.addEventListener('resize', () => { if (size()) draw(performance.now()); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) start(); });
  if (reduce.addEventListener) reduce.addEventListener('change', start);
})();
