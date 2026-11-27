(function () {
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hover = window.matchMedia('(hover:hover)').matches;
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };
  var clamp = function (v, a, b) { return Math.min(Math.max(v, a), b); };

  /* mobile nav */
  var burger = $('#burger'), mnav = $('#mnav');
  if (burger && mnav) {
    var setOpen = function (open) {
      mnav.hidden = !open; burger.setAttribute('aria-expanded', String(open));
      burger.textContent = open ? 'Close' : 'Menu'; document.body.style.overflow = open ? 'hidden' : '';
    };
    burger.addEventListener('click', function () { setOpen(mnav.hidden); });
    mnav.addEventListener('click', function (e) { if (e.target.closest('a')) setOpen(false); });
  }

  /* pricing toggle */
  var add = $('#funnelAdd');
  if (add) add.addEventListener('change', function () { $('#amt').textContent = add.checked ? '1,350' : '1,250'; });

  /* copy email */
  $$('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = b.getAttribute('data-copy');
      var done = function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1600); };
      var sel = function () { var c = b.parentNode.querySelector('code'); var r = document.createRange(); r.selectNodeContents(c); var s = getSelection(); s.removeAllRanges(); s.addRange(r); };
      try { navigator.clipboard.writeText(t).then(done, sel); } catch (e) { sel(); }
    });
  });

  /* ── scroll progress bar ── */
  var bar = $('#scrollbar'), hdr = $('.hdr');
  function progress() {
    var h = document.documentElement, max = h.scrollHeight - h.clientHeight;
    if (bar) bar.style.width = (max > 0 ? (window.scrollY / max) * 100 : 0) + '%';
    if (hdr) hdr.classList.toggle('scrolled', window.scrollY > 8);
  }

  /* ── parallax layers ── */
  var layers = $$('.px');
  function parallax() {
    layers.forEach(function (l) {
      var s = parseFloat(l.getAttribute('data-speed') || 0.2);
      var rect = l.parentElement.getBoundingClientRect();
      if (rect.bottom < -200 || rect.top > window.innerHeight + 200) return;
      var offset = (rect.top + rect.height / 2 - window.innerHeight / 2) * -s;
      l.style.transform = 'translate3d(0,' + offset.toFixed(1) + 'px,0)';
    });
  }

  /* ── sticky system timelines ── */
  var systems = $$('.sys').map(function (w) {
    return { wrap: w, steps: $$('.sys-step', w), fill: $('.sys-fill', w), num: $('.sys-num', w), lbl: $('.sys-lbl', w), list: $('.sys-steps', w) };
  });
  function timelines() {
    var mid = window.innerHeight * 0.55;
    systems.forEach(function (s) {
      var active = null;
      s.steps.forEach(function (st) {
        if (st.getBoundingClientRect().top < mid) { st.classList.add('on'); active = st; } else st.classList.remove('on');
      });
      var target = active || s.steps[0];
      if (s.num.textContent !== target.getAttribute('data-num')) {
        s.num.textContent = target.getAttribute('data-num'); s.lbl.textContent = target.getAttribute('data-lbl');
        s.num.classList.remove('pop'); void s.num.offsetWidth; s.num.classList.add('pop');
      }
      if (active) {
        var wr = s.list.getBoundingClientRect(), ar = active.getBoundingClientRect();
        s.fill.style.height = clamp(ar.top + 34 - wr.top, 0, wr.height) + 'px';
      } else s.fill.style.height = '0px';
    });
  }

  /* ── hero pixels: float at rest, burst outward on scroll ── */
  var heroEl = $('#hero'), pixWrap = $('#pixels'), pixels = [];
  if (heroEl && pixWrap && !reduce) {
    var dark = heroEl.classList.contains('navy');
    var COLORS = dark ? ['#098DEF', '#5CB8FF', '#C9C2FF', '#ffffff'] : ['#098DEF', '#7FC6FF', '#0B1C2E', '#C9C2FF'];
    var n = window.innerWidth < 700 ? 34 : 64;
    for (var i = 0; i < n; i++) {
      var d = document.createElement('i');
      var sz = 5 + Math.random() * 13, col = COLORS[i % COLORS.length];
      d.style.width = sz + 'px'; d.style.height = sz + 'px'; d.style.background = col;
      d.style.animationDelay = (-Math.random() * 6) + 's';
      var sx = (Math.random() - .5) * 420, sy = (Math.random() - .5) * 380;
      var ang = Math.atan2(sy, sx) + (Math.random() - .5) * .9;
      var dist = (0.45 + Math.random() * 0.8) * Math.max(window.innerWidth, window.innerHeight);
      pixels.push({ el: d, sx: sx, sy: sy, dx: Math.cos(ang) * dist, dy: Math.sin(ang) * dist, rz: (Math.random() - .5) * 900, base: .25 + Math.random() * .45 });
      pixWrap.appendChild(d);
    }
  }
  function burst() {
    if (!pixels.length) return;
    var p = clamp(window.scrollY / (heroEl.offsetHeight * 0.85 || 1), 0, 1);
    var e = 1 - Math.pow(1 - p, 3);
    pixels.forEach(function (px) {
      px.el.style.opacity = (px.base * (1 - clamp((p - .55) / .45, 0, 1))).toFixed(3);
      px.el.style.transform = 'translate(' + (px.sx + px.dx * e).toFixed(1) + 'px,' + (px.sy + px.dy * e).toFixed(1) + 'px) rotate(' + (px.rz * e).toFixed(1) + 'deg)';
    });
  }

  /* ── master scroll handler ── */
  var ticking = false;
  function onScroll() {
    if (ticking) return; ticking = true;
    requestAnimationFrame(function () {
      progress(); timelines();
      if (!reduce) { parallax(); burst(); }
      ticking = false;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  onScroll();

  /* ── reveal on scroll ── */
  var revealEls = $$('.rv,.rv-l,.rv-r');
  if (reduce || !('IntersectionObserver' in window)) revealEls.forEach(function (el) { el.classList.add('in'); });
  else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    revealEls.forEach(function (el) { io.observe(el); });
  }

  /* ── chart draw + counters on view ── */
  function runCount(c) {
    if (c.dataset.done) return; c.dataset.done = '1';
    var to = parseInt(c.getAttribute('data-to'), 10), from = parseInt(c.getAttribute('data-from') || '0', 10);
    var fmt = function (v) { return v.toLocaleString('en-US'); };
    if (reduce || to === from) { c.textContent = fmt(to); return; }
    var t0 = null, dur = from > to ? 2200 : 1600;
    (function tick(t) { if (!t0) t0 = t; var p = Math.min((t - t0) / dur, 1); c.textContent = fmt(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)))); if (p < 1) requestAnimationFrame(tick); })(performance.now());
  }
  var watch = $$('.chart-card,.stats,.g-numbers');
  if ('IntersectionObserver' in window) {
    var cio = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        $$('.chart-line,.big-line,.chart-area,.chart-endcap', en.target).forEach(function (p) { p.classList.add('draw'); });
        $$('.count', en.target).forEach(runCount);
        cio.unobserve(en.target);
      });
    }, { threshold: 0.35 });
    watch.forEach(function (el) { cio.observe(el); });
  } else watch.forEach(function (el) { $$('.count', el).forEach(runCount); });

  /* ── hero mouse parallax + tilt ── */
  var mxEls = $$('.mx'), dash = $('#heroDash');
  if (heroEl && !reduce && hover && mxEls.length) {
    heroEl.addEventListener('mousemove', function (e) {
      var cx = e.clientX / window.innerWidth - .5, cy = e.clientY / window.innerHeight - .5;
      mxEls.forEach(function (el) { var f = parseFloat(el.getAttribute('data-mx') || 15); el.style.translate = (cx * -f) + 'px ' + (cy * -f) + 'px'; });
      if (dash) dash.style.transform = 'rotateY(' + (cx * 6).toFixed(2) + 'deg) rotateX(' + (-cy * 5).toFixed(2) + 'deg)';
    });
    heroEl.addEventListener('mouseleave', function () { mxEls.forEach(function (el) { el.style.translate = ''; }); if (dash) dash.style.transform = ''; });
  }

  /* ── transformation stack tilt ── */
  var stack = $('#baStack'), clarity = $('.clarity');
  if (stack && clarity && !reduce && hover) {
    clarity.addEventListener('mousemove', function (e) {
      var r = stack.getBoundingClientRect();
      var dx = (e.clientX - (r.left + r.width / 2)) / r.width, dy = (e.clientY - (r.top + r.height / 2)) / r.height;
      stack.style.transform = 'rotateY(' + (dx * 5).toFixed(2) + 'deg) rotateX(' + (-dy * 4).toFixed(2) + 'deg)';
    });
    clarity.addEventListener('mouseleave', function () { stack.style.transform = ''; });
  }
})();
