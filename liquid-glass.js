/* ==========================================================================
   Liquid-glass interaction layer for MedSeg Studio (plain JS, no library).
   Follows the interaction principles of Liquid Glass UI
   (liquidglass.onemorethink.dev/docs), reimplemented from scratch:
   - glass belongs on controls; the panels that hold them stay plain
   - a selection travels as a lens that magnifies what it passes
   - springs move only while something changes, and stop at rest
   - with motion off, springs snap; without support, plain CSS remains
   Exposes window.LG = { toast, confirm, openDialog, closeDialog, sweep }.
   ========================================================================== */
(() => {
  'use strict';
  const root = document.documentElement;
  const still = () => root.dataset.motion === 'off';
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- Springs: one shared ticker, idle when nothing moves ---------- */
  const moving = new Set();
  const dirty = new Set();
  let raf = 0, lastT = 0;
  function tick(t) {
    const dt = Math.min(1 / 30, Math.max(1 / 240, (t - lastT) / 1000));
    lastT = t;
    for (const s of moving) if (s.step(dt)) moving.delete(s);
    for (const r of dirty) r();
    dirty.clear();
    raf = moving.size ? requestAnimationFrame(tick) : 0;
  }
  class Spring {
    constructor(value, { stiffness = 320, damping = 26, eps = 0.01, render } = {}) {
      Object.assign(this, { x: value, v: 0, target: value, k: stiffness, c: damping, eps, render });
    }
    set(target, snap = false) {
      this.target = target;
      if (snap || still()) {
        this.x = target; this.v = 0; moving.delete(this);
        if (this.render) this.render();
        return;
      }
      this.wake();
    }
    kick(velocity) { if (!still()) { this.v += velocity; this.wake(); } }
    wake() {
      moving.add(this);
      if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(tick); }
    }
    step(dt) {
      const h = dt / 4;
      for (let i = 0; i < 4; i++) {
        const a = -this.k * (this.x - this.target) - this.c * this.v;
        this.v += a * h; this.x += this.v * h;
      }
      const done = Math.abs(this.v) < this.eps && Math.abs(this.x - this.target) < this.eps;
      if (done) { this.x = this.target; this.v = 0; }
      if (this.render) dirty.add(this.render);
      return done;
    }
  }

  /* ---------- Pointer-following specular light on glass ---------- */
  let lightRaf = 0, lightEvt = null;
  document.addEventListener('pointermove', e => {
    lightEvt = e;
    if (lightRaf) return;
    lightRaf = requestAnimationFrame(() => {
      lightRaf = 0;
      const el = lightEvt.target.closest && lightEvt.target.closest('.lg-glass');
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${lightEvt.clientX - r.left}px`);
      el.style.setProperty('--my', `${lightEvt.clientY - r.top}px`);
    });
  }, { passive: true });

  /* ---------- Rim refraction (Chromium: SVG displacement in backdrop-filter) ---------- */
  const canRefract = !!(navigator.userAgentData && navigator.userAgentData.brands &&
    navigator.userAgentData.brands.some(b => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand))) &&
    !matchMedia('(prefers-reduced-transparency: reduce)').matches;
  let defs = null, filterId = 0;
  function ensureDefs() {
    if (defs) return defs;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    defs = document.createElementNS(svg.namespaceURI, 'defs');
    svg.append(defs);
    document.body.append(svg);
    return defs;
  }
  // Displacement map for a rounded rectangle: inside a rim band, each pixel samples the
  // backdrop a little further in along the inward normal, so colour and type stretch at the edge.
  function rimMap(w, h, radius, rim) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    const hx = w / 2, hy = h / 2, r = Math.min(radius, hx, hy);
    const sdf = (px, py) => {
      const qx = Math.abs(px - hx) - (hx - r), qy = Math.abs(py - hy) - (hy - r);
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = x + 0.5, py = y + 0.5, d = -sdf(px, py);
        const i = (y * w + x) * 4;
        let dx = 0, dy = 0;
        if (d > 0 && d < rim) {
          const gx = sdf(px + 1, py) - sdf(px - 1, py), gy = sdf(px, py + 1) - sdf(px, py - 1);
          const len = Math.hypot(gx, gy) || 1, s = (1 - d / rim) ** 2;
          dx = (-gx / len) * s; dy = (-gy / len) * s;
        }
        img.data[i] = 128 + dx * 127; img.data[i + 1] = 128 + dy * 127; img.data[i + 2] = 128; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL();
  }
  function refract(el, { rim = 16, depth = 14, blur = 6, saturate = 1.6 } = {}) {
    if (!canRefract || !el) return;
    const ns = 'http://www.w3.org/2000/svg';
    const id = `lg-refract-${++filterId}`;
    const filter = document.createElementNS(ns, 'filter');
    filter.id = id;
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    filter.setAttribute('filterUnits', 'userSpaceOnUse');
    const image = document.createElementNS(ns, 'feImage');
    image.setAttribute('result', 'map');
    image.setAttribute('preserveAspectRatio', 'none');
    const disp = document.createElementNS(ns, 'feDisplacementMap');
    disp.setAttribute('in', 'SourceGraphic');
    disp.setAttribute('in2', 'map');
    disp.setAttribute('xChannelSelector', 'R');
    disp.setAttribute('yChannelSelector', 'G');
    disp.setAttribute('scale', String(depth * 2));
    filter.append(image, disp);
    ensureDefs().append(filter);
    let lastKey = '';
    const build = () => {
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
      if (!w || !h) return;
      const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
      const key = `${w}x${h}x${radius}`;
      if (key === lastKey) return;
      lastKey = key;
      for (const [k, v] of [['x', 0], ['y', 0], ['width', w], ['height', h]]) {
        filter.setAttribute(k, v); image.setAttribute(k, v);
      }
      image.setAttribute('href', rimMap(w, h, radius, Math.min(rim, w / 2, h / 2)));
      el.style.backdropFilter = el.style.webkitBackdropFilter = `url(#${id}) blur(${blur}px) saturate(${saturate})`;
      el.classList.add('lg-refracting');
    };
    let t = 0;
    new ResizeObserver(() => { clearTimeout(t); t = setTimeout(build, 90); }).observe(el);
    build();
  }

  /* ---------- Segmented tabs: the selection travels as a magnifying lens ---------- */
  function initTabs(group) {
    const options = $$(':scope > [role=radio]', group);
    if (!options.length) return;
    const select = group.dataset.select ? document.getElementById(group.dataset.select) : null;
    const lens = document.createElement('span');
    lens.className = 'lg-lens';
    lens.setAttribute('aria-hidden', 'true');
    const inner = document.createElement('span');
    inner.className = 'lg-lens-inner';
    const ghosts = options.map(o => {
      const g = document.createElement('span');
      g.className = 'lg-ghost';
      g.innerHTML = o.innerHTML;
      inner.append(g);
      return g;
    });
    lens.append(inner);
    group.prepend(lens);

    const geo = { y: 0, h: 0 };
    const x = new Spring(0, { stiffness: 380, damping: 30, eps: 0.05, render: () => paint() });
    const w = new Spring(0, { stiffness: 380, damping: 30, eps: 0.05, render: () => paint() });
    const swell = new Spring(0, { stiffness: 300, damping: 20, eps: 0.002, render: () => paint() });
    const stretch = new Spring(0, { stiffness: 420, damping: 22, eps: 0.002, render: () => paint() });
    let pressed = null, dragging = false, travelling = false, relax = 0;

    const selected = () => options.find(o => o.getAttribute('aria-checked') === 'true') || options[0];
    function measure() {
      options.forEach((o, i) => {
        Object.assign(ghosts[i].style, { left: `${o.offsetLeft}px`, top: `${o.offsetTop}px`, width: `${o.offsetWidth}px`, height: `${o.offsetHeight}px` });
        o.style.setProperty('--ox', `${o.offsetLeft}px`);
      });
      inner.style.width = `${group.clientWidth}px`;
      inner.style.height = `${group.clientHeight}px`;
    }
    function paint() {
      const s = swell.x, st = stretch.x, lx = x.x, lw = w.x;
      const cx = lx + lw / 2, cy = geo.y + geo.h / 2;
      const sx = 1 + 0.07 * s + st, sy = 1 + 0.2 * s - st * 0.45;
      lens.style.transform = `translate3d(${lx}px, ${geo.y}px, 0) scale(${sx}, ${sy})`;
      lens.style.width = `${lw}px`;
      lens.style.height = `${geo.h}px`;
      lens.style.setProperty('--clear', s.toFixed(3));
      const m = 1;   // no magnification: a word half under the lens lines up with its other half
      inner.style.transformOrigin = `${cx}px ${cy}px`;
      // inverse of the lens' own swell so the labels inside stay registered, then magnify
      inner.style.transform = `translate3d(${-lx}px, ${-geo.y}px, 0) scale(${m / sx}, ${m / sy})`;
      // the labels underneath are cut away where the lens lies: only one copy of a word shows
      const vwid = lw * sx;
      group.style.setProperty('--lx', `${(cx - vwid / 2).toFixed(2)}px`);
      group.style.setProperty('--lw', `${vwid.toFixed(2)}px`);
      if (travelling) settle();
    }
    // once the lens has arrived (and nobody holds it) it settles back into a flat pill
    function settle() {
      travelling = true;
      if (pressed || Math.abs(x.x - x.target) >= 1.5 || Math.abs(w.x - w.target) >= 1.5) return;
      travelling = false;
      if (swell.target !== 0) swell.set(0);
    }
    function moveTo(opt, snap) {
      geo.y = opt.offsetTop; geo.h = opt.offsetHeight;
      x.set(opt.offsetLeft, snap); w.set(opt.offsetWidth, snap);
    }
    function sync(snap) {
      const sel = selected();
      options.forEach(o => { o.tabIndex = o === sel ? 0 : -1; });
      if (!group.clientWidth) return;
      measure();
      if (!snap && Math.abs(x.target - sel.offsetLeft) > 1) swell.set(1);
      moveTo(sel, snap);
      if (snap) { travelling = false; swell.set(0, true); paint(); } else settle();
    }
    function choose(opt) {
      if (!opt || opt.getAttribute('aria-checked') === 'true') { sync(false); return; }
      if (select) {
        options.forEach(o => o.setAttribute('aria-checked', String(o === opt)));
        select.value = opt.dataset.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        opt.click();
      }
    }
    if (select) {
      // keep the tabs in step when code sets the hidden select directly
      const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
      Object.defineProperty(select, 'value', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) { desc.set.call(this, v); options.forEach(o => o.setAttribute('aria-checked', String(o.dataset.value === v))); }
      });
      options.forEach(o => o.addEventListener('click', () => choose(o)));
      options.forEach(o => o.setAttribute('aria-checked', String(o.dataset.value === select.value)));
    }
    new MutationObserver(() => sync(false)).observe(group, { attributes: true, subtree: true, attributeFilter: ['aria-checked'] });
    new ResizeObserver(() => sync(true)).observe(group);

    // press and hold opens the lens; drag it and release to choose
    const optionAt = clientX => {
      let best = options[0], bd = Infinity;
      for (const o of options) {
        const r = o.getBoundingClientRect(), d = Math.abs(clientX - (r.left + r.width / 2));
        if (d < bd) { bd = d; best = o; }
      }
      return best;
    };
    group.addEventListener('pointerdown', e => {
      const opt = e.target.closest('[role=radio]');
      if (!opt || e.button !== 0) return;
      pressed = { opt, x0: e.clientX, gx: group.getBoundingClientRect().left, px: e.clientX, pt: e.timeStamp };
      dragging = false;
      // while held, the lens follows the finger almost rigidly
      x.k = 1500; x.c = 78; w.k = 900; w.c = 60;
      if (opt === selected()) swell.set(1);
      else { measure(); travelling = true; swell.set(1); moveTo(opt); }
      const move = ev => {
        if (!pressed) return;
        if (!dragging && Math.abs(ev.clientX - pressed.x0) > 5) dragging = true;
        if (dragging) {
          const under = optionAt(ev.clientX);
          const cx = ev.clientX - pressed.gx, lw = under.offsetWidth;
          w.set(lw);
          x.set(clamp(cx - lw / 2, options[0].offsetLeft, options[options.length - 1].offsetLeft + options[options.length - 1].offsetWidth - lw));
          // the faster it is pulled, the more the drop of glass stretches along the pull
          const dt = Math.max(8, ev.timeStamp - pressed.pt), speed = Math.abs(ev.clientX - pressed.px) / dt * 1000;
          pressed.px = ev.clientX; pressed.pt = ev.timeStamp;
          stretch.set(clamp(speed / 5200, 0, 0.18));
          clearTimeout(relax);
          relax = setTimeout(() => stretch.set(0), 70);
        }
      };
      const up = ev => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        const wasDrag = dragging, start = pressed && pressed.opt;
        pressed = null; dragging = false;
        x.k = 380; x.c = 30; w.k = 380; w.c = 30;
        clearTimeout(relax); stretch.set(0);
        const target = wasDrag ? optionAt(ev.clientX) : start;
        if (ev.type === 'pointercancel') { sync(false); return; }
        settle();
        // a plain tap is handled by the option's own click; a drag chooses here
        if (wasDrag && target !== start) choose(target);
        else if (wasDrag) setTimeout(() => sync(false), 0);
        else if (target === selected()) sync(false);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    // radiogroup keyboard pattern: one tab stop, arrows move the selection
    group.addEventListener('keydown', e => {
      const i = options.indexOf(document.activeElement);
      if (i < 0) return;
      let n = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % options.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i - 1 + options.length) % options.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = options.length - 1;
      if (n < 0) return;
      e.preventDefault();
      options[n].focus();
      choose(options[n]);
    });
    sync(true);
  }

  /* ---------- Range sliders: a small pill that opens into a lens while held ---------- */
  function initRange(input) {
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    const span = () => (+input.max || 100) - (+input.min || 0) || 1;
    const fill = () => input.style.setProperty('--pct', `${((desc.get.call(input) - (+input.min || 0)) / span()) * 100}%`);
    Object.defineProperty(input, 'value', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) { desc.set.call(this, v); fill(); }
    });
    const stretch = new Spring(0, { stiffness: 260, damping: 14, eps: 0.002, render: () => input.style.setProperty('--st', stretch.x.toFixed(3)) });
    let last = +input.value, lastT = performance.now();
    input.addEventListener('input', () => {
      fill();
      const now = performance.now(), v = +input.value;
      if (input.classList.contains('lg-held')) {
        const speed = Math.abs(v - last) / span() / Math.max(8, now - lastT) * 1000;
        stretch.kick(clamp(speed * 1.6, 0, 3));
        stretch.set(0);
      }
      last = v; lastT = now;
    });
    const release = () => { input.classList.remove('lg-held'); window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release); };
    input.addEventListener('pointerdown', () => {
      input.classList.add('lg-held');
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
    });
    fill();
  }

  /* ---------- Switches: the knob swells into clear glass while it crosses ---------- */
  function initSwitch(input) {
    input.addEventListener('change', () => {
      if (still()) return;
      input.classList.remove('lg-crossing');
      void input.offsetWidth;
      input.classList.add('lg-crossing');
      setTimeout(() => input.classList.remove('lg-crossing'), 520);
    });
  }

  /* ---------- Icon buttons that show their word under a finger, too ---------- */
  document.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    const b = e.target.closest && e.target.closest('.lg-reveal');
    if (!b) return;
    b.classList.add('lg-show');
    clearTimeout(b._lgHide);
    b._lgHide = setTimeout(() => b.classList.remove('lg-show'), 1400);
  }, { passive: true });

  /* ---------- Ripple + gather ring: the page leans in where news arrives ---------- */
  function gather(cx, cy, size = 360) {
    if (still()) return;
    const ring = document.createElement('div');
    ring.className = 'lg-gather';
    ring.style.cssText = `left:${cx - size / 2}px;top:${cy - size / 2}px;width:${size}px;height:${size}px`;
    const ripple = document.createElement('div');
    ripple.className = 'lg-ripple';
    ripple.style.cssText = `left:${cx - size / 4}px;top:${cy - size / 4}px;width:${size / 2}px;height:${size / 2}px`;
    document.body.append(ring, ripple);
    ring.animate([{ opacity: 0, transform: 'scale(.55)' }, { opacity: 1, transform: 'scale(.8)', offset: 0.45 }, { opacity: 0, transform: 'scale(1.15)' }], { duration: 560, easing: 'ease-out' }).onfinish = () => ring.remove();
    ripple.animate([{ opacity: 0.9, transform: 'scale(.4)' }, { opacity: 0, transform: 'scale(1.9)' }], { duration: 700, delay: 170, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'backwards' }).onfinish = () => ripple.remove();
  }

  /* ---------- Toaster ---------- */
  const toaster = $('#lgToaster');
  const live = $('#lgLive');
  const toasts = [];
  let paused = false;
  const ICONS = {
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 7v6M12 17h.01"/></svg>'
  };
  const kindFor = m => /报告|导出|参考|手帐|CSV|TXT|记/.test(m) ? 'fish' : /样本|导入|载入|切换|影像/.test(m) ? 'chi' : 'nai';
  const typeFor = m => /受限|没有|还没有|空の|失败|请先/.test(m) ? 'warn' : 'ok';
  function layoutToasts() {
    if (!toaster) return;
    const expanded = toaster.classList.contains('lg-expanded') && toasts.length > 1;
    let y = 0;
    toasts.forEach((t, i) => {
      const h = t.slot.offsetHeight;
      let ty, sc, op;
      if (expanded) { ty = y; sc = 1; op = 1; y += h + 8; }
      else { ty = i * 10; sc = 1 - i * 0.05; op = i > 2 ? 0 : 1; }
      t.slot.style.transform = `translateY(${ty}px) scale(${sc})`;
      t.slot.style.opacity = op;
      t.slot.style.zIndex = String(50 - i);
      t.slot.inert = !expanded && i > 0;
    });
    const first = toasts[0] ? toasts[0].slot.offsetHeight : 0;
    toaster.style.height = toasts.length ? `${expanded ? y : first + Math.min(2, toasts.length - 1) * 10}px` : '0px';
  }
  function startTimer(t) {
    clearTimeout(t.timer);
    if (paused || t.remaining === Infinity) return;
    t.started = performance.now();
    t.timer = setTimeout(() => dismiss(t), t.remaining);
  }
  function pauseAll(p) {
    if (p === paused) return;
    paused = p;
    for (const t of toasts) {
      if (p) { clearTimeout(t.timer); t.remaining -= performance.now() - (t.started || performance.now()); }
      else startTimer(t);
    }
  }
  function dismiss(t, quick) {
    const i = toasts.indexOf(t);
    if (i < 0) return;
    toasts.splice(i, 1);
    clearTimeout(t.timer);
    const done = () => { t.slot.remove(); layoutToasts(); if (!toasts.length) toaster.classList.remove('lg-expanded'); };
    if (still() || quick) { done(); return; }
    t.pane.querySelector('p').animate([{ filter: 'blur(0)' }, { filter: 'blur(6px)' }], { duration: 140, fill: 'forwards' });
    t.pane.animate([{ opacity: 1, transform: getComputedStyle(t.pane).transform }, { opacity: 0, transform: 'scale(1.06)' }], { duration: 150, easing: 'ease-out', fill: 'forwards' }).onfinish = done;
  }
  function toast(message, opts = {}) {
    if (!toaster) return;
    const type = opts.type || typeFor(message);
    const slot = document.createElement('div');
    slot.className = 'lg-toast-slot';
    const pane = document.createElement('div');
    pane.className = 'lg-glass lg-toast';
    pane.dataset.type = type;
    pane.tabIndex = -1;
    pane.innerHTML = `<i aria-hidden="true" class="pal-sticker" data-kind="${kindFor(message)}"></i><span class="lg-toast-badge" aria-hidden="true">${ICONS[type] || ICONS.ok}</span><p></p><button aria-label="关闭通知" class="lg-toast-x" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M17 7 7 17M7 7l10 10"/></svg></button>`;
    pane.querySelector('p').textContent = message;
    slot.append(pane);
    toaster.prepend(slot);
    const t = { slot, pane, remaining: opts.duration ?? 4600 };
    toasts.unshift(t);
    while (toasts.length > 5) dismiss(toasts[toasts.length - 1], true);
    pane.querySelector('.lg-toast-x').addEventListener('click', () => dismiss(t));
    pane.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); dismiss(t); } });
    enableSwipe(t);
    layoutToasts();
    if (live) { live.textContent = ''; setTimeout(() => { live.textContent = message; }, 30); }
    if (!still()) {
      const r = pane.getBoundingClientRect();
      gather(r.left + r.width / 2, r.top + r.height / 2);
      pane.animate([
        { opacity: 0, transform: 'scale(.8)', filter: 'blur(4px)' },
        { opacity: 1, transform: 'scale(1.035)', filter: 'blur(0)', offset: 0.62 },
        { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }
      ], { duration: 480, delay: 150, easing: 'cubic-bezier(.2,.75,.3,1)', fill: 'backwards' });
    }
    startTimer(t);
    return t;
  }
  function enableSwipe(t) {
    const pane = t.pane;
    pane.addEventListener('pointerdown', e => {
      if (e.target.closest('button') || e.button !== 0) return;
      const x0 = e.clientX, t0 = performance.now();
      let dx = 0;
      pane.setPointerCapture(e.pointerId);
      pane.classList.add('lg-dragging');
      const move = ev => {
        dx = ev.clientX - x0;
        const eased = dx > 0 ? dx : dx / 4;
        pane.style.transform = `translateX(${eased}px)`;
        pane.style.opacity = String(clamp(1 - Math.max(0, dx) / 260, 0.2, 1));
      };
      const up = () => {
        pane.removeEventListener('pointermove', move);
        pane.removeEventListener('pointerup', up);
        pane.removeEventListener('pointercancel', up);
        pane.classList.remove('lg-dragging');
        const v = dx / Math.max(1, performance.now() - t0);
        if (dx > 90 || v > 0.55) {
          const i = toasts.indexOf(t);
          if (i >= 0) toasts.splice(i, 1);
          clearTimeout(t.timer);
          const fin = () => { t.slot.remove(); layoutToasts(); };
          if (still()) fin();
          else pane.animate([{ transform: `translateX(${dx}px)`, opacity: pane.style.opacity }, { transform: 'translateX(420px)', opacity: 0, filter: 'blur(4px)' }], { duration: 220, easing: 'ease-in', fill: 'forwards' }).onfinish = fin;
        } else {
          pane.style.transform = '';
          pane.style.opacity = '';
        }
      };
      pane.addEventListener('pointermove', move);
      pane.addEventListener('pointerup', up);
      pane.addEventListener('pointercancel', up);
    });
  }
  if (toaster) {
    const setExpanded = on => { toaster.classList.toggle('lg-expanded', on); pauseAll(on); layoutToasts(); };
    toaster.addEventListener('pointerenter', () => setExpanded(true));
    toaster.addEventListener('pointerleave', () => { if (!toaster.contains(document.activeElement)) setExpanded(false); });
    toaster.addEventListener('focusin', () => setExpanded(true));
    toaster.addEventListener('focusout', e => { if (!toaster.contains(e.relatedTarget) && !toaster.matches(':hover')) setExpanded(false); });
    document.addEventListener('visibilitychange', () => pauseAll(document.hidden || toaster.classList.contains('lg-expanded')));
    // F6 moves focus to the newest toast and back
    let before = null;
    document.addEventListener('keydown', e => {
      if (e.key !== 'F6' || !toasts.length) return;
      e.preventDefault();
      if (toaster.contains(document.activeElement)) { (before || document.body).focus && before && before.focus(); }
      else { before = document.activeElement; toasts[0].pane.focus(); }
    });
  }

  /* ---------- Dialogs: a pane of glass rises over the dimmed page ---------- */
  const openLayers = [];
  const focusables = el => $$('button:not([disabled]),[href],input:not([type=hidden]):not([disabled]),select:not([tabindex="-1"]),textarea,[tabindex]:not([tabindex="-1"])', el).filter(n => n.offsetParent !== null || n === document.activeElement);
  function openDialog(layer, initial) {
    layer._lgReturn = document.activeElement;
    layer.classList.remove('hidden');
    layer.classList.add('flex', 'lg-dialog-open');
    openLayers.push(layer);
    const pane = layer.firstElementChild;
    if (!still()) {
      layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
      pane.animate([
        { opacity: 0, transform: 'translateY(22px) scale(.93)' },
        { opacity: 1, transform: 'translateY(-3px) scale(1.015)', offset: 0.62 },
        { opacity: 1, transform: 'none' }
      ], { duration: 460, easing: 'cubic-bezier(.2,.75,.3,1)' });
    }
    (initial || focusables(layer)[0] || pane).focus();
  }
  function closeDialog(layer, returnTo) {
    const i = openLayers.indexOf(layer);
    if (i >= 0) openLayers.splice(i, 1);
    layer.classList.remove('lg-dialog-open');
    const done = () => {
      layer.classList.add('hidden');
      layer.classList.remove('flex');
      const back = returnTo || layer._lgReturn;
      if (back && back.focus) back.focus();
      layer.dispatchEvent(new Event('lg-closed'));
    };
    if (still()) { done(); return; }
    layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-in', fill: 'forwards' });
    layer.firstElementChild.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.97)' }], { duration: 170, easing: 'ease-in', fill: 'forwards' })
      .onfinish = () => { layer.getAnimations().forEach(a => a.cancel()); layer.firstElementChild.getAnimations().forEach(a => a.cancel()); done(); };
  }
  document.addEventListener('keydown', e => {
    const top = openLayers[openLayers.length - 1];
    if (!top) return;
    if (e.key === 'Escape') { e.preventDefault(); top.dispatchEvent(new Event('lg-dismiss')); return; }
    if (e.key !== 'Tab') return;
    const f = focusables(top);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || !top.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !top.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
  });
  document.addEventListener('pointerdown', e => {
    const top = openLayers[openLayers.length - 1];
    if (top && e.target === top) top.dispatchEvent(new Event('lg-dismiss'));
  });
  function confirmDialog({ title, message = '', confirmText = '确定', cancelText = '取消', destructive = false, returnFocus } = {}) {
    return new Promise(resolve => {
      const layer = document.createElement('div');
      layer.className = 'lg-dialog-layer hidden';
      layer.setAttribute('role', 'alertdialog');
      layer.setAttribute('aria-modal', 'true');
      const tid = `lg-dt-${Date.now()}`, mid = `${tid}-m`;
      layer.setAttribute('aria-labelledby', tid);
      layer.setAttribute('aria-describedby', mid);
      layer.innerHTML = `<div class="lg-pane lg-alert"><i aria-hidden="true" class="pal-sticker lg-alert-icon" data-kind="whale"></i><h3 id="${tid}"></h3><p id="${mid}"></p><div class="lg-dialog-actions"><button class="lg-capsule" data-answer="no" type="button"></button><button class="lg-capsule lg-main${destructive ? ' lg-destructive' : ''}" data-answer="yes" type="button"></button></div></div>`;
      $('h3', layer).textContent = title;
      $('p', layer).textContent = message;
      $('[data-answer=no]', layer).textContent = cancelText;
      $('[data-answer=yes]', layer).textContent = confirmText;
      document.body.append(layer);
      let answered = false;
      const finish = ok => {
        if (answered) return;
        answered = true;
        layer.addEventListener('lg-closed', () => layer.remove(), { once: true });
        closeDialog(layer, returnFocus);
        resolve(ok);
      };
      layer.addEventListener('lg-dismiss', () => finish(false));
      $('[data-answer=no]', layer).addEventListener('click', () => finish(false));
      $('[data-answer=yes]', layer).addEventListener('click', () => finish(true));
      openDialog(layer, $('[data-answer=no]', layer));
    });
  }

  /* ---------- Sweep: the view turns behind a wave of colour ---------- */
  if (window.CSS && CSS.registerProperty) {
    try { CSS.registerProperty({ name: '--lg-wave', syntax: '<length>', inherits: true, initialValue: '0px' }); } catch (e) { /* already registered */ }
  }
  function edgeGlow() {
    const glow = document.createElement('div');
    glow.className = 'lg-edge-glow';
    document.body.append(glow);
    glow.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, easing: 'ease-out', fill: 'forwards' }).onfinish = () => glow.remove();
  }
  let sweeping = false;
  function sweep(fromEl, work) {
    if (still() || sweeping) { work(); return; }
    sweeping = true;
    const r = fromEl && fromEl.getBoundingClientRect();
    const cx = r ? r.left + r.width / 2 : innerWidth / 2, cy = r ? r.top + r.height / 2 : innerHeight / 2;
    const R = Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy)) + 140;
    gather(cx, cy, 300);
    if (fromEl) fromEl.animate([{ transform: 'scale(1)' }, { transform: 'scale(.94)' }, { transform: 'scale(1)' }], { duration: 300, easing: 'ease-out' });
    const finish = () => { sweeping = false; root.classList.remove('lg-sweeping'); edgeGlow(); };
    setTimeout(() => {
      if (document.startViewTransition) {
        root.style.setProperty('--lg-cx', `${cx}px`);
        root.style.setProperty('--lg-cy', `${cy}px`);
        root.classList.add('lg-sweeping');
        let vt;
        try { vt = document.startViewTransition(() => work()); } catch (e) { finish(); work(); return; }
        vt.ready.then(() => {
          root.animate({ '--lg-wave': ['0px', `${R}px`] }, { duration: 980, easing: 'cubic-bezier(.55,0,.25,1)' });
        }).catch(() => {});
        vt.finished.then(finish, finish);
      } else {
        // no view transitions: the wave covers the screen, the view changes, the wave leaves
        const veil = document.createElement('div');
        veil.className = 'lg-sweep-veil';
        veil.style.setProperty('--lg-cx', `${cx}px`);
        veil.style.setProperty('--lg-cy', `${cy}px`);
        document.body.append(veil);
        veil.animate([{ clipPath: `circle(0px at ${cx}px ${cy}px)` }, { clipPath: `circle(${R}px at ${cx}px ${cy}px)` }], { duration: 460, easing: 'cubic-bezier(.6,0,.4,1)', fill: 'forwards' }).onfinish = () => {
          work();
          veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'ease-out', fill: 'forwards' }).onfinish = () => { veil.remove(); finish(); };
        };
      }
    }, 240);
  }

  /* ---------- Boot ---------- */
  function boot() {
    $$('.lg-tabs').forEach(initTabs);
    $$('input[type=range]').forEach(initRange);
    $$('input.lg-switch').forEach(initSwitch);
    refract($('.navbar'), { rim: 14, depth: 12, blur: 12, saturate: 1.5 });
    refract($('#probeReadout'), { rim: 10, depth: 8, blur: 5, saturate: 1.5 });
    $$('.cover-actions .lg-glass').forEach(el => refract(el, { rim: 14, depth: 10, blur: 3, saturate: 1.5 }));
    // the panels are drawn by the WebGL glass engine (silk-bg.js); without it they refract here
    if (!root.classList.contains('gl-glass')) {
      $$('.case-list .case-tab').forEach(el => refract(el, { rim: 16, depth: 12, blur: 3, saturate: 1.5 }));
      refract($('.foot'), { rim: 16, depth: 10, blur: 3, saturate: 1.5 });
      refract($('.cover'), { rim: 20, depth: 16, blur: 3, saturate: 1.5 });
      $$('.desk .studio-card, .notes > .studio-card').forEach(el => refract(el, { rim: 18, depth: 14, blur: 3, saturate: 1.5 }));
    }
    root.classList.add('lg-ready');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.LG = { toast, confirm: confirmDialog, openDialog, closeDialog, sweep, Spring };
})();
