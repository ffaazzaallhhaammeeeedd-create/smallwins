/* =================================================================
   SmallWins — jar.js
   Lays collectibles out inside the glass jar and animates new ones
   falling in.

   Layout: once at load, objects of varied sizes are "dropped" into the
   jar shape one by one and come to rest on whatever is below them
   (simple gravity packing, deterministic seed). That gives a natural
   heap with a domed top instead of a grid. Two layers are packed:
   a sparse, smaller BACK layer seen through a light haze, and the main
   FRONT layer — which gives the pile depth.
   Exposes window.SW.jar.
   ================================================================= */
(function (global) {
  'use strict';

  var SW = (global.SW = global.SW || {});
  var NS = 'http://www.w3.org/2000/svg';

  var CENTER_X = 160;
  var MOUTH_Y = 40;        // where falling things appear (just under the lifted lid)
  var FLOOR = 377;         // inner bottom of the glass
  var DROP_MS = 950;
  // 'sphere' = tinted glass marbles with the collectible inside; 'bare' = the shapes alone.
  var OBJECT_STYLE = 'sphere';
  var SPHERES = OBJECT_STYLE === 'sphere';

  // Inner wall of the jar: [y, x of left wall] (right wall mirrors around x=160)
  var WALL = [[108, 86], [120, 66], [132, 56], [150, 50], [168, 48], [340, 48]];

  function wallX(y) {
    if (y <= WALL[0][0]) return WALL[0][1];
    if (y > 340) { // rounded bottom corner
      var t = Math.min(1, (y - 340) / 42);
      return 92 - 48 * Math.sqrt(Math.max(0, 1 - t * t)) + 4;
    }
    for (var i = 1; i < WALL.length; i++) {
      if (y <= WALL[i][0]) {
        var a = WALL[i - 1], b = WALL[i];
        return a[1] + (b[1] - a[1]) * ((y - a[0]) / (b[0] - a[0]));
      }
    }
    return 48;
  }

  // Highest a pile may reach at x: a gentle dome, well below the shoulders and the tag.
  function topAt(x) {
    var d = (x - CENTER_X) / 110;
    return 158 + d * d * 26;
  }

  // Shapes don't fill their bounding circle, so allow ~10% into the walls.
  function fitsWalls(x, y, r) {
    var k = r * 0.9;
    var lb = Math.max(wallX(y - r * 0.6), wallX(y), wallX(y + r * 0.6));
    return x - k >= lb && x + k <= 320 - lb && y + k <= FLOOR;
  }

  // Deterministic PRNG so the layout is identical on every load.
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /** Where a circle dropped at x comes to rest on the floor or on placed circles. */
  function restY(x, r, placed, overlap) {
    var y = FLOOR - r * 0.9;
    while (y > 100 && !fitsWalls(x, y, r)) y -= 1; // rounded bottom corners
    for (var i = 0; i < placed.length; i++) {
      var c = placed[i];
      var d = overlap * (r + c.r);
      var dx = x - c.x;
      if (Math.abs(dx) < d) {
        var cy = c.y - Math.sqrt(d * d - dx * dx);
        if (cy < y) y = cy;
      }
    }
    return y;
  }

  /**
   * Gravity packing: each step tries several random drop points and keeps
   * the one that lands lowest, so hollows fill first and the surface stays organic.
   */
  function pack(seed, rMin, rMax, overlap, tries) {
    var rng = mulberry32(seed);
    var placed = [];
    var fails = 0;
    while (fails < 12 && placed.length < 200) {
      var best = null;
      for (var k = 0; k < tries; k++) {
        var r = rMin + rng() * (rMax - rMin);
        var x = 50 + r + rng() * (220 - 2 * r);
        var y = restY(x, r, placed, overlap);
        if (y < topAt(x) || !fitsWalls(x, y, r)) continue;
        if (!best || y > best.y) best = { x: x, y: y, r: r };
      }
      if (best) { placed.push(best); fails = 0; } else { fails++; }
    }
    return placed;
  }

  function buildSlots() {
    // Spheres are true circles, so they touch rather than overlap.
    var front = SPHERES
      ? pack(20261216, 15, 19.5, 0.97, 16).map(function (s) { s.layer = 'front'; return s; })
      : pack(20261216, 15.5, 20.5, 0.86, 16).map(function (s) { s.layer = 'front'; return s; });
    // Back layer: smaller and deliberately spaced out, so it peeks through the gaps.
    var back = pack(77, SPHERES ? 12.5 : 12, 15, SPHERES ? 1.28 : 1.32, 10).map(function (s) { s.layer = 'back'; return s; });
    // Fill order: lowest first, but a back slot only fills once the front pile has
    // risen ~50 units above it — so early entries are always crisp, front-row objects.
    var key = function (s) { return s.layer === 'back' ? s.y - 50 : s.y; };
    return front.concat(back).sort(function (a, b) { return key(b) - key(a); });
  }

  var slots = buildSlots();
  var svg, frontGroup, backGroup, stage, titleEl;
  var reduceMotion = global.matchMedia ? global.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var pending = [];

  function clearPending() {
    pending.forEach(clearTimeout);
    pending = [];
  }

  function look(entry, slot) {
    var h = hash(entry.id);
    return {
      x: slot.x.toFixed(1),
      y: slot.y.toFixed(1),
      r: slot.r,
      rot: ((h % 71) - 35)
    };
  }

  function markup(entry, slot) {
    var l = look(entry, slot);
    var size = (l.r * 2).toFixed(1);
    var off = (-l.r).toFixed(1);
    return '<g class="jar-obj' + (slot.layer === 'back' ? ' is-back' : '') + '" data-id="' + String(entry.id).replace(/"/g, '') + '" transform="translate(' + l.x + ' ' + l.y + ')">' +
      '<g class="fx"><g class="fy">' +
      (SPHERES ? sphere(entry.category, l) : '<use href="#c-' + entry.category + '" x="' + off + '" y="' + off + '" width="' + size + '" height="' + size + '" transform="rotate(' + l.rot + ')"/>') +
      '</g></g></g>';
  }

  // Tinted glass base, the collectible tilted inside, then a gloss layer that never rotates
  // (so the light always comes from the same direction).
  function sphere(cat, l) {
    var d = (l.r * 2).toFixed(1), o = (-l.r).toFixed(1);
    var ir = l.r * 0.64, id = (ir * 2).toFixed(1), io = (-ir).toFixed(1);
    return '<use href="#b-' + cat + '" x="' + o + '" y="' + o + '" width="' + d + '" height="' + d + '"/>' +
      '<use href="#c-' + cat + '" x="' + io + '" y="' + io + '" width="' + id + '" height="' + id + '" transform="rotate(' + Math.round(l.rot * 0.7) + ')"/>' +
      '<use href="#b-gloss" x="' + o + '" y="' + o + '" width="' + d + '" height="' + d + '"/>';
  }

  function toNode(html) {
    var tmp = document.createElementNS(NS, 'g');
    tmp.innerHTML = html;
    return tmp.firstElementChild;
  }

  function setTitle(n) {
    if (!titleEl) return;
    titleEl.textContent = n === 0
      ? 'An empty glass jar, ready for little things'
      : 'A glass jar holding ' + n + ' little ' + (n === 1 ? 'thing' : 'things');
  }

  /** Draw the jar contents with no animation. `list` is oldest-first. */
  function render(list) {
    if (filling && list !== filling.list) finishFill(false);
    clearPending();
    svg.classList.remove('lid-open');
    var front = '', back = '';
    var n = Math.min(list.length, slots.length);
    for (var i = 0; i < n; i++) {
      if (slots[i].layer === 'back') back += markup(list[i], slots[i]);
      else front += markup(list[i], slots[i]);
    }
    frontGroup.innerHTML = front;
    backGroup.innerHTML = back;
    svg.classList.toggle('is-empty', list.length === 0);
    setTitle(list.length);
  }

  /**
   * Re-draw everything except `newId`, then drop `newId` in from the mouth.
   * `onLand` runs once it has settled (immediately with reduced motion).
   */
  function drop(list, newId, onLand) {
    var index = -1;
    for (var i = 0; i < list.length; i++) if (list[i].id === newId) { index = i; break; }
    var done = function () { if (onLand) onLand(); };
    if (index === -1) { render(list); done(); return; }

    var entry = list[index];
    var others = list.slice(0, index).concat(list.slice(index + 1));
    var overflow = index >= slots.length;
    render(others);
    svg.classList.remove('is-empty');
    setTitle(list.length);

    var slot;
    if (overflow) {
      var tops = slots.filter(function (s) { return s.layer === 'front'; }).slice(-8);
      var s = tops[Math.floor(Math.random() * tops.length)];
      slot = { x: s.x, y: s.y - 10, r: s.r, layer: 'front' };
    } else {
      slot = slots[index];
    }
    var node = toNode(markup(entry, slot));
    var target = slot.layer === 'back' ? backGroup : frontGroup;

    if (reduceMotion.matches) {
      node.classList.add('pop');
      target.appendChild(node);
      if (overflow) pending.push(setTimeout(function () { node.classList.add('fade-away'); }, 900));
      done();
      return;
    }

    node.classList.add('dropping');
    node.style.setProperty('--dx', (CENTER_X - slot.x).toFixed(1) + 'px');
    node.style.setProperty('--dy', (MOUTH_Y - slot.y).toFixed(1) + 'px');

    svg.classList.add('lid-open');
    var landed = false;
    function land() {
      if (landed) return;
      landed = true;
      node.classList.remove('dropping');
      svg.classList.remove('lid-open');
      stage.classList.remove('bump');
      void stage.offsetWidth; // restart the wobble
      stage.classList.add('bump');
      pending.push(setTimeout(function () { stage.classList.remove('bump'); }, 600));
      if (overflow) {
        pending.push(setTimeout(function () {
          node.classList.add('fade-away');
          pending.push(setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 750));
        }, 900));
      }
      done();
    }
    pending.push(setTimeout(function () {
      target.appendChild(node);
      node.querySelector('.fy').addEventListener('animationend', land, { once: true });
      pending.push(setTimeout(land, DROP_MS + 400)); // safety net if animationend never fires
    }, 260));
  }

  /**
   * Fill the jar from empty, one ball after another (bottom first).
   * All balls are inserted at once with staggered CSS animation delays,
   * so there is no per-ball timer. `onLand(n)` fires as each one settles;
   * `onDone()` when all are in (or the user skips by tapping the jar).
   */
  var filling = null;

  function fill(list, onLand, onDone, opts) {
    finishFill(false);
    var n = Math.min(list.length, slots.length);
    if (!n || reduceMotion.matches) {
      render(list);
      if (onLand) onLand(list.length);
      if (onDone) onDone();
      return;
    }
    render([]);
    svg.classList.remove('is-empty');
    setTitle(list.length);

    var quick = opts && opts.total;
    // Whole fill takes ~4–5 s after a restore; `total` makes it brisker (switching jars).
    var stagger = quick ? Math.max(8, Math.min(60, opts.total / n)) : Math.max(45, Math.min(130, 4200 / n));
    var dur = quick ? 620 : 780;
    var front = '', back = '';
    for (var i = 0; i < n; i++) {
      var html = markup(list[i], slots[i]).replace('class="jar-obj', 'style="--dx:' + (CENTER_X - slots[i].x).toFixed(1) + 'px;--dy:' + (MOUTH_Y - slots[i].y).toFixed(1) + 'px;--delay:' + Math.round(i * stagger) + 'ms;--dur:' + dur + 'ms" class="jar-obj dropping');
      if (slots[i].layer === 'back') back += html; else front += html;
    }

    var landed = 0;
    function onEnd(ev) {
      if (!ev.target.classList || !ev.target.classList.contains('fy')) return;
      var obj = ev.target.parentNode.parentNode;
      obj.classList.remove('dropping');
      landed++;
      if (onLand) onLand(landed === n ? list.length : landed);
      if (landed === n) finishFill(true);
    }
    function skip() { finishFill(true); }

    filling = { list: list, onDone: onDone, onLand: onLand, onEnd: onEnd, skip: skip };
    svg.addEventListener('animationend', onEnd);
    stage.addEventListener('click', skip);
    svg.classList.add('lid-open');
    pending.push(setTimeout(function () {
      frontGroup.innerHTML = front;
      backGroup.innerHTML = back;
    }, 260));
    pending.push(setTimeout(skip, 260 + n * stagger + dur + 1500)); // safety net
  }

  function finishFill(completed) {
    if (!filling) return;
    var f = filling;
    filling = null;
    svg.removeEventListener('animationend', f.onEnd);
    stage.removeEventListener('click', f.skip);
    if (!completed) return;
    render(f.list); // settle everything exactly in place (also handles a skip)
    stage.classList.remove('bump');
    void stage.offsetWidth;
    stage.classList.add('bump');
    pending.push(setTimeout(function () { stage.classList.remove('bump'); }, 600));
    if (f.onLand) f.onLand(f.list.length);
    if (f.onDone) f.onDone();
  }

  function init(opts) {
    svg = opts.svg;
    frontGroup = opts.front;
    backGroup = opts.back;
    stage = opts.stage;
    titleEl = svg.querySelector('title');
  }

  SW.jar = {
    init: init,
    render: render,
    drop: drop,
    fill: fill,
    isFilling: function () { return !!filling; },
    capacity: slots.length
  };
})(window);
