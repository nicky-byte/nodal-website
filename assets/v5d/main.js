(function () {
  'use strict';

  var root = document.documentElement;
  var video = document.getElementById('hero-video');
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  function isDuoBox(w, h) {
    var lo = Math.min(w, h), hi = Math.max(w, h);
    if (hi <= 0) return false;
    if ((lo === 466 && hi === 678) || (lo === 344 && hi === 678) || (lo === 669 && hi === 951)) return true;
    var r = lo / hi;
    if (lo <= 414 && hi <= 736 && Math.abs(r - 0.5625) < 0.014) return false;
    return r >= 0.62 || (r >= 0.495 && r <= 0.545);
  }

  function syncDeviceMode() {
    if (root.getAttribute('data-device-forced') === '1') return;
    var ua = navigator.userAgent || '';
    var mtp = navigator.maxTouchPoints || 0;
    var dpr = window.devicePixelRatio || 1;
    var sw = (window.screen && window.screen.width) || 0;
    var sh = (window.screen && window.screen.height) || 0;
    var sHi = Math.max(sw, sh);
    var vw = window.innerWidth || sw || 390;
    var vh = window.innerHeight || sh || 844;

    if (/\biPad\b/i.test(ua)) {
      root.setAttribute('data-device-mode', 'ipad');
      return;
    }
    if (/\bMacintosh\b/i.test(ua) && mtp > 1) {
      root.setAttribute('data-device-mode', sHi > 0 && sHi <= 980 && (dpr >= 2.8 || isDuoBox(sw, sh)) ? 'duo' : 'ipad');
      return;
    }
    var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    var isPhone = /\b(iPhone|iPod)\b/i.test(ua) || (coarse && mtp > 1 && Math.min(vw, vh) < 740);
    if (isPhone) {
      var duo = sHi > 0 && sHi <= 1000 ? isDuoBox(sw, sh) : isDuoBox(vw, vh);
      root.setAttribute('data-device-mode', duo ? 'duo' : 'iphone');
      return;
    }
    root.setAttribute('data-device-mode', vw < 960 ? 'iphone' : 'all');
  }

  function syncVideoMotion() {
    if (!video) return;
    if (reduceMotion && reduceMotion.matches) {
      video.pause();
      video.removeAttribute('autoplay');
      return;
    }
    var p = video.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function () {});
    }
  }

  function initActiveNav() {
    var navLinks = Array.prototype.slice.call(document.querySelectorAll('.header-nav a[href^="#"]'));
    if (!navLinks.length || !('IntersectionObserver' in window)) return;

    var map = {};
    var sections = [];
    navLinks.forEach(function (link) {
      var id = link.getAttribute('href').slice(1);
      var sec = document.getElementById(id);
      if (sec) {
        map[id] = link;
        sections.push(sec);
      }
    });

    // Engine sits inside the Controls section, so both can be in the band at once: the one further
    // down the page (the inner one) wins, and leaving it hands the highlight back to the outer one.
    var inView = {};
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) { inView[entry.target.id] = entry.isIntersecting; });
        var activeId = '';
        sections.forEach(function (sec) { if (inView[sec.id]) activeId = sec.id; });
        navLinks.forEach(function (link) {
          if (activeId && link === map[activeId]) {
            link.setAttribute('aria-current', 'true');
          } else {
            link.removeAttribute('aria-current');
          }
        });
      },
      { rootMargin: '-28% 0px -58% 0px', threshold: 0 }
    );

    sections.forEach(function (sec) {
      observer.observe(sec);
    });
  }

  window.addEventListener('resize', syncDeviceMode, { passive: true });
  if (reduceMotion && typeof reduceMotion.addEventListener === 'function') {
    reduceMotion.addEventListener('change', syncVideoMotion);
  }

  /* Dock card: pick iPhone or iPhone Duo; the pinned scroll scrubs through the render forwards and
     backwards, eased so it glides. The render is a sequence of still frames drawn to a canvas (the
     way Apple's product pages do it): any frame can be shown instantly in every browser, with no
     video seeking. Frames load coarse to fine, so the scrub works right away and sharpens. */
  var DOCK_FRAMES = 180;
  var DOCK_FRAMES_V = 1;
  var DOCK_SHARE = 0.3;   // the Dock owns the first half of the pinned scroll; keys and menu split the rest
  var dockCanvases = {
    iphone: document.getElementById('dock-canvas-iphone'),
    duo: document.getElementById('dock-canvas-duo')
  };
  var dockSeq = {};
  var dockTabs = Array.prototype.slice.call(document.querySelectorAll('[data-dock-pick]'));
  var dockHw = 'iphone';
  var scrubCur = 0;
  var scrubTarget = 0;
  var scrubRaf = 0;

  function clamp01(x) { return Math.max(0, Math.min(1, x)); }

  function scrubProgress() {
    var pin = document.getElementById('deck-pin');
    if (!pin) return 0;
    var r = pin.getBoundingClientRect();
    var vh = window.innerHeight || 800;
    var runway = r.height - vh;
    if (runway <= 0) return 0;
    return clamp01(-r.top / runway);
  }

  function frameURL(hw, i) {
    var n = String(i + 1);
    while (n.length < 3) n = '0' + n;
    return '/assets/v5d/dock-frames/' + hw + '/f' + n + '.webp?v=' + DOCK_FRAMES_V;
  }

  function makeSeq(hw) {
    var c = dockCanvases[hw];
    if (!c) return null;
    return { hw: hw, canvas: c, ctx: c.getContext('2d'), imgs: new Array(DOCK_FRAMES), drawn: -1, started: false };
  }

  // Closest frame to i that has finished loading, searching outwards.
  function nearestLoaded(seq, i) {
    for (var d = 0; d < DOCK_FRAMES; d++) {
      var a = seq.imgs[i - d], b = seq.imgs[i + d];
      if (a && a.__ok) return i - d;
      if (b && b.__ok) return i + d;
    }
    return -1;
  }

  function drawSeq(seq, p) {
    if (!seq) return;
    var want = Math.round(clamp01(p) * (DOCK_FRAMES - 1));
    var idx = nearestLoaded(seq, want);
    if (idx < 0 || idx === seq.drawn) return;
    var c = seq.canvas;
    seq.ctx.clearRect(0, 0, c.width, c.height);
    seq.ctx.drawImage(seq.imgs[idx], 0, 0, c.width, c.height);
    if (seq.drawn < 0) c.style.backgroundImage = 'none';
    seq.drawn = idx;
  }

  function render(p) {
    drawSeq(dockSeq[dockHw], clamp01(p / DOCK_SHARE));
  }

  // Coarse to fine: every 16th frame, then every 8th, 4th, 2nd, then the rest.
  function loadOrder() {
    var seen = {}, out = [];
    [16, 8, 4, 2, 1].forEach(function (step) {
      for (var i = 0; i < DOCK_FRAMES; i += step) {
        if (!seen[i]) { seen[i] = 1; out.push(i); }
      }
    });
    if (!seen[DOCK_FRAMES - 1]) out.splice(1, 0, DOCK_FRAMES - 1);
    return out;
  }

  function loadSeq(seq, done) {
    if (!seq || seq.started) { if (done) done(); return; }
    seq.started = true;
    var order = loadOrder();
    var next = 0, active = 0, finished = 0, PARALLEL = 6;
    function pump() {
      while (active < PARALLEL && next < order.length) {
        (function (i) {
          active++;
          var img = new Image();
          img.decoding = 'async';
          var settle = function (ok) {
            img.__ok = ok;
            active--; finished++;
            if (ok && seq.hw === dockHw) render(scrubCur);
            if (finished === order.length) { if (done) done(); } else pump();
          };
          img.onload = function () {
            if (img.decode) img.decode().then(function () { settle(true); }, function () { settle(true); });
            else settle(true);
          };
          img.onerror = function () { settle(false); };
          seq.imgs[i] = img;
          img.src = frameURL(seq.hw, i);
        })(order[next++]);
      }
    }
    pump();
  }

  function scrubTick() {
    scrubRaf = 0;
    var diff = scrubTarget - scrubCur;
    scrubCur += diff * 0.12;
    if (Math.abs(diff) < 0.0006) scrubCur = scrubTarget;
    render(scrubCur);
    if (scrubCur !== scrubTarget) scrubRaf = window.requestAnimationFrame(scrubTick);
  }

  function syncDockPlayback() {
    if (reduceMotion && reduceMotion.matches) {
      scrubTarget = scrubCur = 0.5;
      render(scrubCur);
      return;
    }
    scrubTarget = scrubProgress();
    if (!scrubRaf) scrubRaf = window.requestAnimationFrame(scrubTick);
  }

  function setDock(hw) {
    if (!dockCanvases[hw]) return;
    dockTabs.forEach(function (btn) {
      var on = btn.getAttribute('data-dock-pick') === hw;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    dockHw = hw;
    Object.keys(dockCanvases).forEach(function (k) {
      var c = dockCanvases[k];
      if (!c) return;
      c.classList.remove('is-second');
      c.classList.toggle('is-shown', k === hw);
      c.classList.toggle('is-hidden', k !== hw);
    });
    loadSeq(dockSeq[hw]);
    render(scrubCur);
  }

  function initDock() {
    if (!dockCanvases.iphone) return;
    Object.keys(dockCanvases).forEach(function (k) { dockSeq[k] = makeSeq(k); });
    dockTabs.forEach(function (btn) {
      btn.addEventListener('click', function () { setDock(btn.getAttribute('data-dock-pick')); });
    });
    var mode = root.getAttribute('data-device-mode');
    var first = mode === 'duo' ? 'duo' : 'iphone';
    var other = first === 'duo' ? 'iphone' : 'duo';
    scrubCur = scrubTarget = scrubProgress();
    // The shown device loads first; the other one follows once it has finished.
    loadSeq(dockSeq[first], function () { loadSeq(dockSeq[other]); });
    setDock(first);
    window.addEventListener('scroll', syncDockPlayback, { passive: true });
    window.addEventListener('resize', syncDockPlayback, { passive: true });
    if (reduceMotion && typeof reduceMotion.addEventListener === 'function') {
      reduceMotion.addEventListener('change', syncDockPlayback);
    }
    syncDockPlayback();
  }


  /* Held-app menu card: the Duo recording as still frames on a canvas, drawn by scroll position
     (the Dock card's technique). Frames load coarse to fine once the deck is near. */
  var MENU_FRAMES = 120;
  var MENU_V = 2;
  var menuCanvas = document.getElementById('menu-canvas');
  var menuCtx = menuCanvas ? menuCanvas.getContext('2d') : null;
  var menuImgs = new Array(MENU_FRAMES);
  var menuDrawn = -1;
  var menuStarted = false;

  function menuNearest(i) {
    for (var d = 0; d < MENU_FRAMES; d++) {
      var a = menuImgs[i - d], b = menuImgs[i + d];
      if (a && a.__ok) return i - d;
      if (b && b.__ok) return i + d;
    }
    return -1;
  }

  var menuLast = 0;
  function drawMenu(p) {
    if (!menuCtx) return;
    menuLast = p;
    var idx = menuNearest(Math.round(clamp01(p) * (MENU_FRAMES - 1)));
    if (idx < 0 || idx === menuDrawn) return;
    menuCtx.drawImage(menuImgs[idx], 0, 0, menuCanvas.width, menuCanvas.height);
    if (menuDrawn < 0) menuCanvas.style.backgroundImage = 'none';
    menuDrawn = idx;
  }

  function loadMenuFrames() {
    if (!menuCanvas || menuStarted) return;
    menuStarted = true;
    var seen = {}, order = [];
    [16, 8, 4, 2, 1].forEach(function (step) {
      for (var i = 0; i < MENU_FRAMES; i += step) if (!seen[i]) { seen[i] = 1; order.push(i); }
    });
    if (!seen[MENU_FRAMES - 1]) order.splice(1, 0, MENU_FRAMES - 1);
    var next = 0, active = 0;
    (function pump() {
      while (active < 6 && next < order.length) {
        (function (i) {
          active++;
          var img = new Image();
          img.decoding = 'async';
          var settle = function (ok) { img.__ok = ok; active--; if (ok) { menuDrawn = -1; drawMenu(menuLast); } pump(); };
          img.onload = function () { if (img.decode) img.decode().then(function () { settle(true); }, function () { settle(true); }); else settle(true); };
          img.onerror = function () { settle(false); };
          menuImgs[i] = img;
          var n = String(i + 1); while (n.length < 3) n = '0' + n;
          img.src = '/assets/v5d/menu-frames/f' + n + '.webp?v=' + MENU_V;
        })(order[next++]);
      }
    })();
  }


  /* Your Mac in Files card: the Files recording as still frames on a canvas, drawn by scroll position. */
  var FILES_FRAMES = 120;
  var FILES_V = 1;
  var filesCanvas = document.getElementById('files-canvas');
  var filesCtx = filesCanvas ? filesCanvas.getContext('2d') : null;
  var filesImgs = new Array(FILES_FRAMES);
  var filesDrawn = -1, filesStarted = false, filesLast = 0;

  function filesNearest(i) {
    for (var d = 0; d < FILES_FRAMES; d++) {
      var a = filesImgs[i - d], b = filesImgs[i + d];
      if (a && a.__ok) return i - d;
      if (b && b.__ok) return i + d;
    }
    return -1;
  }

  function drawFiles(p) {
    if (!filesCtx) return;
    filesLast = p;
    var idx = filesNearest(Math.round(clamp01(p) * (FILES_FRAMES - 1)));
    if (idx < 0 || idx === filesDrawn) return;
    filesCtx.clearRect(0, 0, filesCanvas.width, filesCanvas.height);
    filesCtx.drawImage(filesImgs[idx], 0, 0, filesCanvas.width, filesCanvas.height);
    if (filesDrawn < 0) filesCanvas.style.backgroundImage = 'none';
    filesDrawn = idx;
  }

  function loadFilesFrames() {
    if (!filesCanvas || filesStarted) return;
    filesStarted = true;
    var seen = {}, order = [];
    [16, 8, 4, 2, 1].forEach(function (step) {
      for (var i = 0; i < FILES_FRAMES; i += step) if (!seen[i]) { seen[i] = 1; order.push(i); }
    });
    if (!seen[FILES_FRAMES - 1]) order.splice(1, 0, FILES_FRAMES - 1);
    var next = 0, active = 0;
    (function pump() {
      while (active < 6 && next < order.length) {
        (function (i) {
          active++;
          var img = new Image();
          img.decoding = 'async';
          var settle = function (ok) { img.__ok = ok; active--; if (ok) { filesDrawn = -1; drawFiles(filesLast); } pump(); };
          img.onload = function () { if (img.decode) img.decode().then(function () { settle(true); }, function () { settle(true); }); else settle(true); };
          img.onerror = function () { settle(false); };
          filesImgs[i] = img;
          var n = String(i + 1); while (n.length < 3) n = '0' + n;
          img.src = '/assets/v5d/call-frames/f' + n + '.webp?v=' + FILES_V;
        })(order[next++]);
      }
    })();
  }

  /* Ask about a photo card: the photo clip as still frames on a canvas, drawn by scroll position. */
  var PHOTO_FRAMES = 120, PHOTO_V = 1;
  var photoCanvas = document.getElementById('photo-canvas');
  var photoCtx = photoCanvas ? photoCanvas.getContext('2d') : null;
  var photoImgs = new Array(PHOTO_FRAMES), photoDrawn = -1, photoStarted = false, photoLast = 0;

  function drawPhoto(p) {
    if (!photoCtx) return;
    photoLast = p;
    var want = Math.round(clamp01(p) * (PHOTO_FRAMES - 1)), idx = -1;
    for (var d = 0; d < PHOTO_FRAMES && idx < 0; d++) {
      if (photoImgs[want - d] && photoImgs[want - d].__ok) idx = want - d;
      else if (photoImgs[want + d] && photoImgs[want + d].__ok) idx = want + d;
    }
    if (idx < 0 || idx === photoDrawn) return;
    photoCtx.clearRect(0, 0, photoCanvas.width, photoCanvas.height);
    photoCtx.drawImage(photoImgs[idx], 0, 0, photoCanvas.width, photoCanvas.height);
    if (photoDrawn < 0) photoCanvas.style.backgroundImage = 'none';
    photoDrawn = idx;
  }

  function loadPhotoFrames() {
    if (!photoCanvas || photoStarted) return;
    photoStarted = true;
    var seen = {}, order = [];
    [16, 8, 4, 2, 1].forEach(function (step) {
      for (var i = 0; i < PHOTO_FRAMES; i += step) if (!seen[i]) { seen[i] = 1; order.push(i); }
    });
    if (!seen[PHOTO_FRAMES - 1]) order.splice(1, 0, PHOTO_FRAMES - 1);
    var next = 0, active = 0;
    (function pump() {
      while (active < 6 && next < order.length) {
        (function (i) {
          active++;
          var img = new Image();
          img.decoding = 'async';
          var settle = function (ok) { img.__ok = ok; active--; if (ok) { photoDrawn = -1; drawPhoto(photoLast); } pump(); };
          img.onload = function () { if (img.decode) img.decode().then(function () { settle(true); }, function () { settle(true); }); else settle(true); };
          img.onerror = function () { settle(false); };
          photoImgs[i] = img;
          var n = String(i + 1); while (n.length < 3) n = '0' + n;
          img.src = '/assets/v5d/photo-frames/f' + n + '.webp?v=' + PHOTO_V;
        })(order[next++]);
      }
    })();
  }

  /* Control deck as one scroll journey: while the deck is pinned, scrolling walks through the
     three features (Dock 0-30%, held-app menu 30-64%, Files 64-100%); the labels follow, and clicking a label
     scrolls to its part of the journey. */
  var DECK_STOPS = { dock: [0, 0.3], menu: [0.3, 0.64], keys: [0.64, 1] };

  function initDeck() {
    var deck = document.getElementById('deck');
    var pin = document.getElementById('deck-pin');
    if (!deck || !pin) return;
    var items = Array.prototype.slice.call(deck.querySelectorAll('.deck-item'));
    var scenes = Array.prototype.slice.call(deck.querySelectorAll('.deck-scene'));
    var caption = document.getElementById('deck-caption');

    function show(key) {
      if (deck.getAttribute('data-active') === key) return;
      deck.setAttribute('data-active', key);
      items.forEach(function (b) {
        var on = b.getAttribute('data-deck') === key;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
        b.setAttribute('tabindex', on ? '0' : '-1');
        if (on && caption) caption.textContent = b.getAttribute('data-caption') || '';
      });
      scenes.forEach(function (sc) {
        var on = sc.getAttribute('data-scene') === key;
        sc.classList.toggle('is-active', on);
        if (on) sc.removeAttribute('hidden'); else sc.setAttribute('hidden', '');
      });
    }

    function keyFor(p) {
      if (p < DECK_STOPS.menu[0]) return 'dock';
      if (p < DECK_STOPS.keys[0]) return 'menu';
      return 'keys';
    }

    // Keys and menu shots drift gently while their part of the journey scrolls by.
    function drift(p) {
      // The photo card plays its clip over the Dock's share of the journey.
      drawPhoto(clamp01((p - DECK_STOPS.dock[0]) / (DECK_STOPS.dock[1] - DECK_STOPS.dock[0])));
      ['keys', 'menu'].forEach(function (k) {
        var sc = deck.querySelector('.deck-scene[data-scene="' + k + '"] .scene-shot') || deck.querySelector('.deck-scene[data-scene="' + k + '"] .files-video');
        if (!sc) return;
        var r = DECK_STOPS[k];
        var local = clamp01((p - r[0]) / (r[1] - r[0]));
        if (k === 'menu') {
          // The Duo grows over the first part of its scroll, zooming in on the held app's menu, then the
          // scroll walks the finger across every item of the menu (forwards and backwards).
          var z = clamp01(local / 0.3);
          var e = z * z * (3 - 2 * z);
          var stage = sc.closest('.deck-stage');
          var fit = 1;
          if (stage && sc.offsetWidth && sc.offsetHeight) {
            fit = Math.min((stage.clientWidth - 24) / sc.offsetWidth, (stage.clientHeight - 24) / sc.offsetHeight);
          }
          var from = Math.min(1, fit) * 0.78;
          sc.style.transform = 'scale(' + (from + (fit - from) * e).toFixed(4) + ')';
          drawMenu(local);
        } else {
          drawFiles(local);
        }
      });
    }

    function onScroll() {
      if (!menuStarted && pin.getBoundingClientRect().top < (window.innerHeight || 800) * 2) { loadMenuFrames(); loadFilesFrames(); loadPhotoFrames(); }
      var p = scrubProgress();
      show(keyFor(p));
      if (!(reduceMotion && reduceMotion.matches)) drift(p);
    }

    function scrollToKey(key) {
      var r = pin.getBoundingClientRect();
      var runway = pin.offsetHeight - (window.innerHeight || 800);
      var stop = DECK_STOPS[key];
      var target = window.scrollY + r.top + runway * (key === 'dock' ? 0.02 : stop[0] + 0.04);
      window.scrollTo({ top: target, behavior: (reduceMotion && reduceMotion.matches) ? 'auto' : 'smooth' });
    }

    items.forEach(function (b, idx) {
      b.addEventListener('click', function () { scrollToKey(b.getAttribute('data-deck')); });
      b.addEventListener('keydown', function (e) {
        var d = (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : (e.key === 'ArrowUp' || e.key === 'ArrowLeft') ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        var next = items[(idx + d + items.length) % items.length];
        scrollToKey(next.getAttribute('data-deck'));
        next.focus();
      });
    });

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    onScroll();
  }


  /* Opening film: full screen and pinned while you scroll; scrolling plays it forwards, scrolling
     back plays it backwards. Same technique as the Dock card: still frames drawn to a canvas, so
     any moment shows instantly in every browser. Every screen shows the whole frame, fitted inside
     on the blue, never cropped. */
  var FILM_FRAMES = 150;
  var FILM_V = 1;

  // Upright screens (phones, iPads held upright): a camera over the full 16:9 film, so the film opens
  // on the whole iPhone like it does on a Mac, then moves in to the same close-up the vertical cut used.
  // Per frame: the iPhone's outline in the full film (x0, y0, x1; it runs off the bottom), the centre of
  // the close-up (cx), and where each 'port' frame was cut from the full film (ox, ow). Phones load the
  // 'port' frames (cut to what a phone can show); wider upright screens use the full 'wide' frames.
  var FILM_CAM = {"x0":[361,361,361,362,363,364,365,367,369,371,374,377,380,384,388,393,399,404,411,417,425,433,442,451,460,466,470,471,468,462,456,450,442,434,426,417,408,399,389,380,371,363,356,350,347,348,353,361,373,386,398,411,424,436,447,458,469,479,489,498,506,514,521,527,534,539,545,550,554,558,562,565,569,572,574,576,578,580,581,582,583,584,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585,585],"y0":[371,371,371,370,370,369,368,366,365,363,361,358,356,353,349,346,342,337,332,326,321,314,307,299,291,282,272,261,249,237,223,207,191,173,154,134,111,87,61,39,21,9,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"x1":[1563,1564,1564,1564,1565,1566,1568,1570,1572,1574,1577,1580,1583,1587,1592,1597,1602,1608,1615,1622,1629,1637,1646,1656,1666,1677,1688,1700,1713,1727,1741,1755,1770,1785,1800,1815,1830,1845,1860,1874,1887,1899,1908,1914,1918,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1920,1919,1919,1918,1917,1916,1915,1914,1914,1913,1913,1912,1912,1912,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911,1911],"cx":[962,962,963,963,964,965,966,968,970,972,975,978,982,986,990,995,1000,1006,1013,1020,1027,1035,1044,1054,1063,1072,1079,1085,1090,1094,1098,1102,1106,1109,1113,1116,1119,1122,1125,1127,1129,1131,1132,1132,1133,1134,1136,1141,1146,1153,1159,1166,1172,1178,1184,1189,1194,1200,1204,1209,1213,1217,1220,1224,1227,1230,1232,1235,1237,1239,1240,1242,1243,1244,1245,1245,1246,1246,1247,1247,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248,1248],"cc":[962.2,962.4,962.6,963.1,964.0,965.0,966.3,968.1,970.1,972.3,975.1,978.2,981.6,985.7,990.2,995.1,1000.5,1006.4,1012.6,1019.5,1026.9,1035.1,1043.9,1053.5,1062.9,1071.5,1079.0,1085.4,1090.4,1094.5,1098.5,1102.3,1105.9,1109.3,1112.8,1116.0,1119.1,1121.9,1124.6,1127.0,1129.2,1131.0,1131.9,1132.1,1132.6,1134.0,1136.4,1140.7,1146.4,1152.8,1159.2,1165.7,1171.8,1177.9,1183.6,1189.2,1194.5,1199.6,1204.4,1208.9,1213.0,1216.8,1220.4,1223.7,1226.8,1229.7,1232.4,1234.8,1236.9,1238.8,1240.4,1241.7,1242.8,1243.8,1244.6,1245.3,1245.9,1246.5,1247.0,1247.4,1247.7,1247.9,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0,1248.0],"ox":[312,312,312,316,318,322,326,334,340,346,356,364,374,384,396,408,420,434,448,462,478,494,510,528,546,562,576,588,598,608,616,626,634,644,652,662,672,680,690,698,708,716,724,732,738,748,756,766,778,790,800,812,822,830,840,848,854,862,868,872,876,880,884,888,890,894,896,898,900,902,904,906,906,908,908,910,910,910,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912,912],"ow":[1302,1302,1300,1296,1292,1286,1280,1270,1262,1252,1240,1230,1216,1204,1190,1176,1160,1146,1130,1114,1098,1082,1066,1050,1034,1020,1006,994,984,974,964,954,944,932,920,908,896,884,870,858,844,830,816,802,788,774,762,750,738,726,718,708,700,694,688,684,680,676,674,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672,672]};
  var FILM_MIN_FIT = 0.6;  // on short screens the iPhone may shrink to this share of the width to fit whole
  var FILM_FIT = 0.92;     // the whole iPhone fills this much of the screen's width at the start
  var FILM_ZOOM_END = 60;  // frame by which the camera has reached the close-up
  var FILM_PORT_MAX = 0.62; // upright screens up to this width/height use the phone-cut frames

  function initFilm() {
    // The film's scroll runway is its own track inside the hero band (the moments follow it on the same blue).
    var section = document.getElementById('film-track') || document.getElementById('film');
    var canvas = document.getElementById('film-canvas');
    if (!section || !canvas) return;
    var ctx = canvas.getContext('2d');
    var sets = {};
    var kind = '';
    var upright = false, topF = 0.34, visF = 1, visW = -1;
    var cur = 0, target = 0, raf = 0, last = 0, drawnKey = '';
    // Hidden until the frame for where the page actually is has been drawn in its final place, then
    // faded in. On a refresh it used to show a CSS stand-in first and then jump to the real one.
    var shown = false, shownAt = 0;
    function reveal() {
      if (shown) return;
      shown = true;
      shownAt = window.performance ? performance.now() : 0;
      canvas.classList.add('is-ready');
    }
    setTimeout(reveal, 2500);   // never stay hidden on a very slow connection

    function still() { return !!(reduceMotion && reduceMotion.matches); }

    var stage = section.querySelector('.film-stage');
    var HOLD = 0.1;   // the last tenth of the scroll holds the final frame before the page moves on

    // Measured against the pinned stage itself, so it matches exactly when the pin lets go, and
    // Safari's toolbar sliding in or out mid-scroll does not make the film jump.
    function progress() {
      var r = section.getBoundingClientRect();
      var runway = section.offsetHeight - (stage ? stage.offsetHeight : (window.innerHeight || 800));
      if (runway <= 0) return 0;
      return clamp01(clamp01(-r.top / runway) / (1 - HOLD));
    }

    function url(k, i) {
      var n = String(i + 1);
      while (n.length < 3) n = '0' + n;
      return '/assets/v5d/hero-frames/' + k + '/f' + n + '.webp?v=' + FILM_V;
    }

    function nearest(set, i) {
      for (var d = 0; d < FILM_FRAMES; d++) {
        var a = set.imgs[i - d], b = set.imgs[i + d];
        if (a && a.__ok) return i - d;
        if (b && b.__ok) return i + d;
      }
      return -1;
    }

    function size() {
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h; drawnKey = '';
      }
    }

    // Top to bottom on every screen, but never taller than 1000 points: on very big screens it gets
    // a little smaller and sits in the middle, with the blue around it.
    var MAX_H = 1000;

    function camAt(arr, f) {
      var i = Math.max(0, Math.min(FILM_FRAMES - 1, f)), a = Math.floor(i), b = Math.min(a + 1, FILM_FRAMES - 1), t = i - a;
      return arr[a] + (arr[b] - arr[a]) * t;
    }

    function smooth01(x) { x = clamp01(x); return x * x * (3 - 2 * x); }

    // The part of the full 16:9 film (in its own pixels) that fills an upright screen at film frame f.
    function camera(f) {
      var cw = canvas.width, ch = canvas.height, A = cw / Math.max(1, ch);
      var x0 = camAt(FILM_CAM.x0, f), y0 = camAt(FILM_CAM.y0, f), x1 = camAt(FILM_CAM.x1, f), cx = camAt(FILM_CAM.cx, f);
      var tall = 1080 - y0;
      // The whole iPhone fits between the buttons and the bottom of what you can see: on short screens
      // it gets narrower instead of running off the bottom (it used to be cut through its screen, dock
      // hidden). Never narrower than FILM_MIN_FIT of the width; past that it runs off as before.
      var wf = (x1 - x0) / FILM_FIT, gap = visF - topF;
      if (gap > 0.05) wf = Math.min((x1 - x0) / FILM_MIN_FIT, Math.max(wf, tall * A / gap));
      var hf = wf / A;
      // Centred in the space under the headline (the iPhone runs off the film's bottom edge at 1080).
      var room = gap * hf;
      var yf = y0 - topF * hf - Math.max(0, (room - tall) / 2);
      var wc = 1080 * A, t = smooth01(f / FILM_ZOOM_END);
      var w = Math.exp(Math.log(wf) + (Math.log(wc) - Math.log(wf)) * t);
      // cc: the same path, made to move one way only so the film never sways left and right.
      var c = FILM_CAM.cc ? camAt(FILM_CAM.cc, f) : (x0 + x1) / 2 + (cx - (x0 + x1) / 2) * t;
      return { x: c - w / 2, y: yf * (1 - t), s: cw / w };
    }

    // Where frame image i is drawn, given the film's position f.
    function box(i, f) {
      var set = sets[kind];
      if (upright) {
        var cam = camera(f), img = set && set.imgs[i];
        var ox = kind === 'port' ? FILM_CAM.ox[i] : 0;
        var iw = (img && img.naturalWidth) || (kind === 'port' ? FILM_CAM.ow[i] : 1920);
        return { x: (ox - cam.x) * cam.s, y: -cam.y * cam.s, w: iw * cam.s, h: 1080 * cam.s };
      }
      var img = set && set.imgs[0];
      var cw = canvas.width, ch = canvas.height, k = cw / Math.max(1, canvas.clientWidth);
      var aspect = (img && img.naturalWidth) ? img.naturalWidth / img.naturalHeight : 16 / 9;
      var h = Math.min(ch, MAX_H * k), w = h * aspect;
      // Short, wide screens (an iPhone on its side): the film moves right, out from under the headline.
      if (canvas.clientHeight < 560 && w < cw) return { x: cw - w, y: (ch - h) / 2, w: w, h: h };
      return { x: (cw - w) / 2, y: (ch - h) / 2, w: w, h: h };
    }

    function paint(img, alpha, i, f) {
      var b = box(i, f);
      ctx.globalAlpha = alpha;
      ctx.drawImage(img, b.x, b.y, b.w, b.h);
      ctx.globalAlpha = 1;
    }

    // Fade the film's edges out (the frames are cut out of their blue, so this erases rather than paints),
    // so there is no hard line where the phone runs off the frame.
    function softenEdges(b) {
      var fy = b.h * 0.07, fx = b.w * 0.04, k = 'rgba(0, 0, 0, ', g;
      ctx.globalCompositeOperation = 'destination-out';
      g = ctx.createLinearGradient(0, b.y, 0, b.y + fy); g.addColorStop(0, k + '1)'); g.addColorStop(1, k + '0)');
      ctx.fillStyle = g; ctx.fillRect(b.x, b.y, b.w, fy);
      g = ctx.createLinearGradient(0, b.y + b.h, 0, b.y + b.h - fy); g.addColorStop(0, k + '1)'); g.addColorStop(1, k + '0)');
      ctx.fillStyle = g; ctx.fillRect(b.x, b.y + b.h - fy, b.w, fy);
      g = ctx.createLinearGradient(b.x, 0, b.x + fx, 0); g.addColorStop(0, k + '1)'); g.addColorStop(1, k + '0)');
      ctx.fillStyle = g; ctx.fillRect(b.x, b.y, fx, b.h);
      g = ctx.createLinearGradient(b.x + b.w, 0, b.x + b.w - fx, 0); g.addColorStop(0, k + '1)'); g.addColorStop(1, k + '0)');
      ctx.fillStyle = g; ctx.fillRect(b.x + b.w - fx, b.y, fx, b.h);
      ctx.globalCompositeOperation = 'source-over';
    }

    // Where the top of the iPhone is on screen (CSS px from the stage's top), so the headline fades as
    // the phone actually rises over it, on every screen shape.
    var phoneTop = 1e9;
    function notePhoneTop(i, f) {
      var y0 = camAt(FILM_CAM.y0, f), px = canvas.clientHeight / Math.max(1, canvas.height), y;
      if (upright) { var cam = camera(f); y = (y0 - cam.y) * cam.s; }
      else { var b = box(i, f); y = b.y + y0 * b.h / 1080; }
      phoneTop = y * px;
    }

    // Between two frames, the next one is blended over the last by how far along it is, so a slow
    // scroll glides instead of stepping from frame to frame.
    function draw(p) {
      var set = sets[kind];
      if (!set) return;
      var f = clamp01(p) * (FILM_FRAMES - 1);
      var i0 = Math.floor(f), frac = f - i0;
      var a = set.imgs[i0], b = set.imgs[Math.min(i0 + 1, FILM_FRAMES - 1)];
      var key;
      if (a && a.__ok) {
        var blend = (frac > 0.02 && b && b.__ok && b !== a) ? Math.round(frac * 24) / 24 : 0;
        key = kind + i0 + ':' + blend;
        if (key === drawnKey) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        var fq = i0 + blend;
        notePhoneTop(i0, fq);
        paint(a, 1, i0, fq);
        if (blend) paint(b, blend, Math.min(i0 + 1, FILM_FRAMES - 1), fq);
        softenEdges(box(i0, fq));
        reveal();
      } else {
        if (!shown) return;   // the right frame is still loading: draw nothing rather than a wrong one
        var idx = nearest(set, Math.round(f));
        if (idx < 0) return;
        key = kind + idx + ':n';
        if (key === drawnKey) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        notePhoneTop(idx, idx);
        paint(set.imgs[idx], 1, idx, idx);
        softenEdges(box(idx, idx));
      }
      if (!drawnKey) canvas.style.backgroundImage = 'none';
      drawnKey = key;
    }

    // Coarse to fine: the first and last frame, then every 16th, 8th, 4th, 2nd, then the rest.
    function load(k) {
      if (sets[k]) return;
      var set = sets[k] = { imgs: new Array(FILM_FRAMES) };
      var here = Math.max(0, Math.min(FILM_FRAMES - 1, Math.floor(clamp01(progress()) * (FILM_FRAMES - 1))));
      var seen = {}, order = [here];
      seen[here] = 1;
      [0, FILM_FRAMES - 1].forEach(function (i) { if (!seen[i]) { seen[i] = 1; order.push(i); } });
      [16, 8, 4, 2, 1].forEach(function (step) {
        for (var i = 0; i < FILM_FRAMES; i += step) if (!seen[i]) { seen[i] = 1; order.push(i); }
      });
      var next = 0, active = 0;
      (function pump() {
        while (active < 6 && next < order.length) {
          (function (i) {
            active++;
            var img = new Image();
            img.decoding = 'async';
            var settle = function (ok) {
              img.__ok = ok; active--;
              if (ok && k === kind && !set.warm && set.imgs[0] && set.imgs[0].__ok && set.imgs[FILM_FRAMES - 1] && set.imgs[FILM_FRAMES - 1].__ok) {
                // Blend once right away, so the first scroll does not pay for setting that up.
                set.warm = true;
                paint(set.imgs[FILM_FRAMES - 1], 1, FILM_FRAMES - 1, FILM_FRAMES - 1);
                paint(set.imgs[0], 0.5, 0, 0);
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                drawnKey = '';
              }
              if (ok && k === kind) { drawnKey = ''; draw(cur); }
              pump();
            };
            img.onload = function () {
              if (img.decode) img.decode().then(function () { settle(true); }, function () { settle(true); });
              else settle(true);
            };
            img.onerror = function () { settle(false); };
            set.imgs[i] = img;
            img.src = url(k, i);
          })(order[next++]);
        }
      })();
    }

    function pickKind() {
      var w = canvas.clientWidth, h = canvas.clientHeight;
      upright = h > w;
      // The headline's bottom, as a share of the screen, so the iPhone starts just under it.
      var copy = document.getElementById('film-copy-block');
      if (copy && stage) {
        // Layout positions, not the screen rect: the headline is faded and lifted while the film plays.
        var sh = stage.offsetHeight || 1;
        // Capped at 0.9 (was 0.5): on short upright screens (a phone browser with its toolbars) the
        // headline and both buttons take more than half the height, and the phone used to start on top
        // of the buttons. Now it always starts under them and rises over them only once you scroll.
        topF = Math.max(0.12, Math.min(0.9, (copy.offsetTop + copy.offsetHeight + 18) / sh));
        // How much of the stage you can actually see (the stage is 100lvh; with a browser toolbar up the
        // bottom of it is hidden). Measured once per width, so the toolbar sliding away mid-scroll does
        // not resize the phone.
        if (visW !== w) { visW = w; visF = Math.max(0.3, Math.min(1, (window.innerHeight || sh) / sh)); }
      }
      var k = (upright && w / Math.max(1, h) <= FILM_PORT_MAX) ? 'port' : 'wide';
      drawnKey = '';
      if (k !== kind) { kind = k; load(k); }
    }

    // A light, frame-rate independent glide (same feel at 60 and 120 Hz). Short enough that the
    // film is always where the page is, so nothing is still moving when the pin lets go.
    function tick(now) {
      raf = 0;
      var dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      var diff = target - cur;
      cur += diff * (1 - Math.exp(-dt / 0.07));
      if (Math.abs(diff) < 0.0004) cur = target;
      draw(cur);
      fadeCopy(cur);
      if (cur !== target) raf = window.requestAnimationFrame(tick); else last = 0;
    }

    // The film is drawn in front of the headline: the iPhone rises over the words, and only then do the
    // headline and buttons fade out and lift away. (Reduced motion: no film to play, the words stay on top.)
    var copyEl = document.getElementById('film-copy-block');
    var copyParts = copyEl ? [copyEl.querySelector('.film-title'), copyEl.querySelector('.film-sub'), copyEl.querySelector('.get-stack')] : [];
    function fadeCopy(p) {
      if (!copyEl) return;
      // 0 while the phone is under the words, 1 once its top edge has passed the top of the headline.
      var top = copyEl.offsetTop, hgt = Math.max(1, copyEl.offsetHeight);
      var over = (top + hgt - phoneTop) / hgt;
      var o = still() ? 1 : Math.min(1 - smooth01((over - 0.35) / 0.65), 1 - smooth01((p - 0.3) / 0.08));
      // Upright screens open with the phone below the words, so it rises over all of them. Wide screens
      // open with the phone beside them, so the buttons stay on top there (never cut at rest), and on
      // short wide screens the headline does too.
      var shortWide = !upright && canvas.clientHeight < 560;
      var z = [still() || shortWide ? 3 : 1, still() || shortWide ? 3 : 1, still() || !upright ? 3 : 1];
      for (var k = 0; k < copyParts.length; k++) {
        var el = copyParts[k];
        if (!el) continue;
        el.style.zIndex = String(z[k]);
        el.style.opacity = o.toFixed(3);
        el.style.transform = o < 1 ? 'translateY(' + (-28 * (1 - o)).toFixed(1) + 'px)' : '';
      }
      copyEl.style.visibility = o < 0.01 ? 'hidden' : '';
    }

    function sync() {
      if (still()) { cur = target = 1; draw(1); return; }
      target = progress();
      // Before the film is on screen (a refresh restoring the scroll) go straight there, no glide.
      // The browser can also restore the scroll just after the first frame is up: snap that too.
      var fresh = shown && window.performance && performance.now() - shownAt < 700 && Math.abs(target - cur) > 0.05;
      if (!shown || fresh) { cur = target; drawnKey = ''; draw(cur); fadeCopy(cur); }
      if (!raf) raf = window.requestAnimationFrame(tick);
    }

    function relayout() { size(); pickKind(); draw(cur); fadeCopy(cur); sync(); }

    cur = target = still() ? 1 : progress();
    relayout();
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', relayout, { passive: true });
    if (reduceMotion && typeof reduceMotion.addEventListener === 'function') {
      reduceMotion.addEventListener('change', relayout);
    }
  }


  /* ---------- Engine demos ---------- */

  // 60 vs 120 frames a second: the same pointer crossing two lanes; the top one only moves on 1/60 s
  // steps, the bottom one on 1/120 s steps (what a 120 Hz screen shows).
  function initFpsDemo() {
    var canvases = Array.prototype.slice.call(document.querySelectorAll('.fps-canvas'));
    if (!canvases.length) return;
    var note = document.getElementById('fps-note');
    var visible = false, raf = 0, last = 0, simT = 0;
    // On a 120 Hz screen this runs at real speed. On a 60 Hz screen it plays at half speed, so every
    // one of the 120 frames still gets its own refresh: 30 updates a second against 60.
    var rate = 0.5, frames = 0, measureStart = 0, measured = false, locked = true;
    var SPEED = 1.25;                                  // lane widths per second of motion

    function pointer(ctx, x, y, s) {
      ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(0, 17); ctx.lineTo(4.2, 13); ctx.lineTo(7.2, 19.6); ctx.lineTo(10, 18.4);
      ctx.lineTo(7.1, 12); ctx.lineTo(12.4, 12); ctx.closePath();
      ctx.fillStyle = '#0e0f12'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.4; ctx.lineJoin = 'round';
      ctx.fill(); ctx.stroke(); ctx.restore();
    }

    function frame(now) {
      raf = 0;
      if (!visible) { last = 0; return; }
      if (!measured) {
        if (!measureStart) measureStart = now;
        frames++;
        if (now - measureStart > 700) {
          measured = true;
          var hz = frames * 1000 / (now - measureStart);
          rate = hz >= 100 ? 1 : 0.5;
          // On a 60 or 120 Hz screen, step exactly one 120 fps frame per refresh, so timer jitter
          // never makes the smooth lane skip or repeat a frame.
          locked = (hz > 55 && hz < 65) || (hz > 110 && hz < 130);
          if (note) note.hidden = rate === 1;
        }
      }
      if (locked) simT += 1 / 120;
      else if (last) simT += Math.min(now - last, 50) / 1000 * rate;
      last = now;
      var d = Math.min(window.devicePixelRatio || 1, 2);
      canvases.forEach(function (c) {
        var w = Math.round(c.clientWidth * d), h = Math.round(c.clientHeight * d);
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        var ctx = c.getContext('2d');
        var fps = Number(c.getAttribute('data-fps')) || 60;
        var q = Math.floor(simT * fps + 1e-6) / fps;   // epsilon: summed 1/120 steps must not land a hair short
        var travel = w + 40 * d;
        var x = ((q * SPEED * w) % travel) - 20 * d;
        ctx.clearRect(0, 0, w, h);
        pointer(ctx, x, h / 2 - 12 * d, d * 1.3);
      });
      raf = requestAnimationFrame(frame);
    }

    if (reduceMotion && reduceMotion.matches) {
      simT = 0.35; visible = true; frame(performance.now()); visible = false;
      return;
    }
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) {
        visible = es[0].isIntersecting;
        if (visible && !raf) raf = requestAnimationFrame(frame);
      }, { threshold: 0 }).observe(canvases[0].closest('.step-panel') || canvases[0]);
    } else {
      visible = true; raf = requestAnimationFrame(frame);
    }
  }

  // Shared vs full colour: the same small, coloured text drawn once, then (left) its colour averaged
  // over each 2 x 2 block of pixels the way a 4:2:0 stream carries it, and (right) left as it is.
  function initChromaDemo() {
    var canvases = Array.prototype.slice.call(document.querySelectorAll('.chroma-canvas'));
    if (!canvases.length) return;
    // A tiny crop of coloured text, blown up so single pixels are visible.
    var W = 66, H = 36, ZOOM = 10;
    var src = document.createElement('canvas'); src.width = W; src.height = H;
    var g = src.getContext('2d');
    g.fillStyle = '#16171d'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#0a5fd6'; g.fillRect(0, 18, W, 16);
    var base = g.getImageData(0, 0, W, H);
    // Crisp 1-pixel text: draw into a mask, then hard-threshold it (no grey antialiasing).
    function text(str, x, y, color, font) {
      var m = document.createElement('canvas'); m.width = W; m.height = H;
      var mg = m.getContext('2d');
      mg.font = font; mg.textBaseline = 'top'; mg.fillStyle = '#fff'; mg.fillText(str, x, y);
      var md = mg.getImageData(0, 0, W, H).data;
      var c = [parseInt(color.substr(1, 2), 16), parseInt(color.substr(3, 2), 16), parseInt(color.substr(5, 2), 16)];
      for (var i = 0; i < W * H; i++) if (md[i * 4 + 3] > 80) { base.data[i * 4] = c[0]; base.data[i * 4 + 1] = c[1]; base.data[i * 4 + 2] = c[2]; }
    }
    var F = '400 11px Menlo, "SF Mono", monospace';
    text('if', 4, 4, '#ff5fa2', F);
    text('err', 23, 4, '#ff453a', F);
    text('42', 50, 4, '#32d74b', F);
    text('Over', 4, 22, '#ffd60a', F);
    text('-9', 43, 22, '#ff453a', F);

    // 4:2:0: one colour per 2x2 block, then the decoder smooths it back up (bilinear), as real players do.
    function shared(img) {
      var d = img.data, out = new Uint8ClampedArray(d.length);
      var Y = new Float32Array(W * H), Cb = new Float32Array(W * H), Cr = new Float32Array(W * H);
      for (var i = 0; i < W * H; i++) {
        var r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2];
        Y[i] = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
        Cb[i] = (b - Y[i]) / 1.8556; Cr[i] = (r - Y[i]) / 1.5748;
      }
      var hw = W / 2, hh = H / 2, cb2 = new Float32Array(hw * hh), cr2 = new Float32Array(hw * hh);
      for (var y = 0; y < hh; y++) for (var x = 0; x < hw; x++) {
        var k = [(2 * y) * W + 2 * x, (2 * y) * W + 2 * x + 1, (2 * y + 1) * W + 2 * x, (2 * y + 1) * W + 2 * x + 1];
        cb2[y * hw + x] = (Cb[k[0]] + Cb[k[1]] + Cb[k[2]] + Cb[k[3]]) / 4;
        cr2[y * hw + x] = (Cr[k[0]] + Cr[k[1]] + Cr[k[2]] + Cr[k[3]]) / 4;
      }
      function samp(arr, fx, fy) {
        fx = Math.max(0, Math.min(hw - 1, fx)); fy = Math.max(0, Math.min(hh - 1, fy));
        var x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(hw - 1, x0 + 1), y1 = Math.min(hh - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
        return (arr[y0 * hw + x0] * (1 - tx) + arr[y0 * hw + x1] * tx) * (1 - ty) + (arr[y1 * hw + x0] * (1 - tx) + arr[y1 * hw + x1] * tx) * ty;
      }
      for (var py = 0; py < H; py++) for (var px = 0; px < W; px++) {
        var j = py * W + px, fx = (px - 0.5) / 2, fy = (py - 0.5) / 2;
        var cb = samp(cb2, fx, fy), cr = samp(cr2, fx, fy), yy = Y[j];
        var rr = yy + 1.5748 * cr, bb = yy + 1.8556 * cb, g2 = (yy - 0.2126 * rr - 0.0722 * bb) / 0.7152;
        out[j * 4] = rr; out[j * 4 + 1] = g2; out[j * 4 + 2] = bb; out[j * 4 + 3] = 255;
      }
      return new ImageData(out, W, H);
    }

    var sharedImg = shared(base);
    canvases.forEach(function (c) {
      c.width = W * ZOOM; c.height = H * ZOOM;
      var tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H;
      tmp.getContext('2d').putImageData(c.getAttribute('data-chroma') === '420' ? sharedImg : base, 0, 0);
      var ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tmp, 0, 0, W * ZOOM, H * ZOOM);
    });

    // Drag divider: shared colour on the left, full colour on the right.
    var cmp = document.querySelector('.cmp'), range = cmp && cmp.querySelector('.cmp-range');
    if (!cmp || !range) return;
    var touched = false;
    function setPos(v) { cmp.style.setProperty('--pos', v + '%'); }
    range.addEventListener('input', function () { touched = true; setPos(range.value); });
    if ((reduceMotion && reduceMotion.matches) || !('IntersectionObserver' in window)) return;
    // One gentle sweep the first time it comes into view, so people see it moves.
    var io = new IntersectionObserver(function (es) {
      if (!es[0].isIntersecting) return;
      io.disconnect();
      var t0 = 0, keys = [50, 82, 18, 50], seg = 900;
      function step(t) {
        if (touched) return;
        if (!t0) t0 = t;
        var e = (t - t0) / seg, i = Math.floor(e);
        if (i >= keys.length - 1) { setPos(50); range.value = 50; return; }
        var f = e - i, k = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
        var v = keys[i] + (keys[i + 1] - keys[i]) * k;
        setPos(v); range.value = Math.round(v);
        requestAnimationFrame(step);
      }
      setTimeout(function () { requestAnimationFrame(step); }, 400);
    }, { threshold: 0.6 });
    io.observe(cmp);
  }

  // One clipboard, always in sync: copy something on either side and both clipboards show it at once.
  function initClipDemo() {
    var panel = document.querySelector('.feat-clip');
    if (!panel) return;
    var boards = Array.prototype.slice.call(panel.querySelectorAll('.sync-board'));
    var items = Array.prototype.slice.call(panel.querySelectorAll('.sync-item'));
    var mid = panel.querySelector('.sync-mid'), state = panel.querySelector('.sync-state');
    var CONTENT = [
      { html: '12 Rua Augusta, Lisbon', label: 'an address' },
      { html: '<span class="sync-photo"></span>', label: 'a photo' },
      { html: 'usenodal<wbr>.app', label: 'a link' },
      { html: '<code>git push origin main</code>', label: 'some code' }
    ];
    var still = reduceMotion && reduceMotion.matches;
    var lastUser = 0, cycle = [0, 2, 1, 3], step = 0, timer = 0, visible = false;

    function show(i, from) {
      items.forEach(function (b) { b.classList.toggle('is-on', Number(b.getAttribute('data-item')) === i); });
      boards.forEach(function (bd) {
        var src = bd.getAttribute('data-side') === from;
        var put = function () {
          bd.innerHTML = CONTENT[i].html;
          if (!still) { bd.classList.remove('is-new'); void bd.offsetWidth; bd.classList.add('is-new'); }
        };
        if (src || still) put(); else setTimeout(put, 220);
      });
      if (!still && mid) { mid.classList.remove('is-pulse'); void mid.offsetWidth; mid.classList.add('is-pulse'); }
      if (state) state.textContent = 'In sync';
    }

    items.forEach(function (b) {
      b.addEventListener('click', function () {
        lastUser = Date.now();
        var i = Number(b.getAttribute('data-item'));
        show(i, i < 2 ? 'phone' : 'mac');
      });
    });

    show(0, 'phone');
    if (still) return;
    function tick() {
      timer = 0;
      if (!visible) return;
      if (Date.now() - lastUser > 7000) { step = (step + 1) % cycle.length; var i = cycle[step]; show(i, i < 2 ? 'phone' : 'mac'); }
      timer = setTimeout(tick, 2600);
    }
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) {
        visible = es[0].isIntersecting;
        if (visible && !timer) timer = setTimeout(tick, 2600);
      }).observe(panel);
    }
  }


  syncDeviceMode();
  syncVideoMotion();
  initActiveNav();
  initFilm();
  initDock();
  initDeck();
  initFpsDemo();
  initChromaDemo();
  initClipDemo();
})();
