import { dist } from './geo.js';

const M = 111320;

/** Mapa de calles propio sobre canvas: no usa teselas ni servicios externos. */
export class StreetMap {
  constructor(canvas, { onTap } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.view = { x: 0, y: 0, s: 1.6 };
    this.state = { stops: [], current: 0, done: {}, route: null, me: null, picked: null };
    this.follow = false;
    this.heading = null;
    this.headingUp = false;
    this.insetBottom = 0;
    this.onTap = onTap;
    this.bindGestures();
    new ResizeObserver(() => this.resize()).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { this.base = null; this.draw(); });
  }

  setData(data, city) {
    this.data = data;
    this.base = null;
    const [s, w, n, e] = data.box;
    this.lat0 = (s + n) / 2;
    this.lon0 = (w + e) / 2;
    this.k = Math.cos(this.lat0 * Math.PI / 180);
    const line = pts => pts.map(p => this.world(p));
    const box = pts => {
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      pts.box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      return pts;
    };
    // La base de la ciudad va debajo del detalle del día: fuera del recorrido también hay calles.
    const layers = [city, data].filter(Boolean);
    const all = key => layers.flatMap(l => l[key] || []);
    this.geo = {
      water: all('water').map(shape => shape.map(r => box(line(r)))),
      canals: all('canals').map(l => box(line(l))),
      streets: layers.flatMap(l => l.streets.map(([kind, name, pts]) => ({ kind, name: l.names[name], pts: box(line(pts)) }))),
      buildings: data.buildings.map(l => box(line(l))),
      parks: all('parks').map(l => box(line(l))),
      rails: all('rails').map(l => box(line(l)))
    };
  }

  world(p) { return [(p[1] - this.lon0) * this.k * M, (this.lat0 - p[0]) * M]; }

  /** Giro del mapa en radianes: en modo brújula, hacia donde mirás queda arriba. */
  rot() { return this.headingUp && this.heading !== null ? -this.heading * Math.PI / 180 : 0; }

  screen(w) {
    const r = this.rot(), c = Math.cos(r), s = Math.sin(r);
    const x = (w[0] - this.view.x) * this.view.s, y = (w[1] - this.view.y) * this.view.s;
    return [x * c - y * s + this.w / 2, x * s + y * c + this.cy()];
  }

  /** Desplazamiento en pantalla → metros en el mapa. */
  unrotate(dx, dy) {
    const r = -this.rot(), c = Math.cos(r), s = Math.sin(r);
    return [(dx * c - dy * s) / this.view.s, (dx * s + dy * c) / this.view.s];
  }

  setHeading(deg) {
    if (this.heading !== null && Math.abs(((deg - this.heading + 540) % 360) - 180) < 2) return;
    this.heading = deg;
    this.draw();
  }

  toggleHeadingUp() {
    this.headingUp = !this.headingUp;
    this.follow = this.headingUp || this.follow;
    if (this.headingUp) this.view.s = Math.max(this.view.s, 2);
    if (this.state.me) this.center(this.state.me); else this.draw();
  }

  cy() { return (this.h - this.insetBottom) / 2; }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.base) this.base.s = 0;
    this.render();
  }

  set(patch) { Object.assign(this.state, patch); if (this.follow && this.state.me) this.center(this.state.me); else this.draw(); }

  center(p) { [this.view.x, this.view.y] = this.world(p); this.draw(); }

  /** Encuadra un conjunto de puntos [lat, lon]. */
  fit(points) {
    if (!points.length || !this.w) return;
    const ws = points.map(p => this.world(p));
    const xs = ws.map(p => p[0]), ys = ws.map(p => p[1]);
    const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
    const usable = Math.max(120, this.h - this.insetBottom - 110);
    this.view.s = Math.min(3, Math.max(0.3, Math.min((this.w - 100) / (maxx - minx || 1), usable / (maxy - miny || 1))));
    this.view.x = (minx + maxx) / 2;
    this.view.y = (miny + maxy) / 2;
    this.draw();
  }

  zoom(factor, px = this.w / 2, py = this.cy()) {
    const s = Math.min(6, Math.max(0.15, this.view.s * factor));
    const dx = px - this.w / 2, dy = py - this.cy();
    const before = this.unrotate(dx, dy);
    this.view.s = s;
    const after = this.unrotate(dx, dy);
    this.view.x += before[0] - after[0];
    this.view.y += before[1] - after[1];
    this.draw();
  }

  bindGestures() {
    const c = this.canvas, pointers = new Map();
    let moved = 0;
    const at = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture(e.pointerId);
      if (!pointers.size) moved = 0;
      pointers.set(e.pointerId, at(e));
    });
    c.addEventListener('pointermove', e => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const now = at(e);
      moved += Math.hypot(now[0] - prev[0], now[1] - prev[1]);
      if (moved > 6 && this.follow) { this.follow = false; this.onFollowLost?.(); }
      if (pointers.size === 1) {
        const [mx, my] = this.unrotate(now[0] - prev[0], now[1] - prev[1]);
        this.view.x -= mx;
        this.view.y -= my;
        this.draw();
      } else {
        const other = [...pointers].find(([id]) => id !== e.pointerId)[1];
        const before = Math.hypot(prev[0] - other[0], prev[1] - other[1]);
        const after = Math.hypot(now[0] - other[0], now[1] - other[1]);
        if (before) this.zoom(after / before, (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
      }
      pointers.set(e.pointerId, now);
    });
    const end = e => {
      if (e.type === 'pointerup' && pointers.size === 1 && moved <= 6) this.tap(at(e));
      pointers.delete(e.pointerId);
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY / 400), ...at(e)); }, { passive: false });
  }

  tap([x, y]) {
    const near = p => { const [a, b] = this.screen(this.world(p)); return Math.hypot(a - x, b - y); };
    const stops = this.state.stops.map((s, i) => ({ type: 'stop', index: i, d: near([s.lat, s.lon]) }));
    const food = this.data.food.map(f => ({ type: 'food', food: f, d: near([f.lat, f.lon]) }));
    const curios = (this.curioSpots || []).map(p => ({ type: 'curio', curio: p.c, d: Math.hypot(p.x - x, p.y - y) - 4 }));
    const hit = [...stops, ...curios, ...food].filter(h => h.d < 24).sort((a, b) => a.d - b.d)[0];
    if (hit) this.onTap?.(hit);
  }

  /** ¿Puede verse? Usa un círculo alrededor del centro para que valga también con el mapa girado. */
  visible(pts) {
    const r = Math.hypot(this.w, this.h) / this.view.s, [a, b, c, d] = pts.box;
    return c > this.view.x - r && a < this.view.x + r && d > this.view.y - r && b < this.view.y + r;
  }

  trace(pts) {
    const ctx = this.ctx;
    pts.forEach((p, i) => { const [x, y] = this.screen(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  }

  /** Agrupa los pedidos de dibujo: como mucho uno por cuadro. */
  draw() {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => { this.pending = 0; this.render(); });
  }

  colors() {
    const css = getComputedStyle(this.canvas);
    return n => css.getPropertyValue(n).trim();
  }

  /** El fondo (agua, edificios, calles, nombres) se pinta una vez, más grande que la pantalla. */
  paintBase() {
    const radius = Math.hypot(this.w / 2, this.h - this.cy());
    const size = Math.ceil(2 * (radius + 160));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const canvas = this.base?.canvas || document.createElement('canvas');
    if (canvas.width !== Math.ceil(size * dpr)) canvas.width = canvas.height = Math.ceil(size * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.base = { canvas, size, x: this.view.x, y: this.view.y, s: this.view.s };

    // Las funciones de dibujo usan this.ctx/w/h: se apuntan al lienzo de fondo un momento.
    const screen = { ctx: this.ctx, w: this.w, h: this.h, inset: this.insetBottom, up: this.headingUp };
    Object.assign(this, { ctx, w: size, h: size, insetBottom: 0, headingUp: false });
    this.drawBase();
    Object.assign(this, { ctx: screen.ctx, w: screen.w, h: screen.h, insetBottom: screen.inset, headingUp: screen.up });
  }

  baseUsable() {
    const b = this.base;
    if (!b) return false;
    const k = this.view.s / b.s;
    const radius = Math.hypot(this.w / 2, this.h - this.cy());
    const shift = Math.hypot(b.x - this.view.x, b.y - this.view.y) * this.view.s;
    return k > 0.6 && k < 1.7 && shift + radius <= (b.size / 2) * k;
  }

  drawBase() {
    const ctx = this.ctx, v = this.colors();
    const { s } = this.view;
    ctx.fillStyle = v('--map');
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.lineJoin = ctx.lineCap = 'round';
    const fill = (polys, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const p of polys) { if (!this.visible(p)) continue; this.trace(p); ctx.closePath(); }
      ctx.fill();
    };
    fill(this.geo.parks, v('--park'));
    // Canales: primero la línea del cauce y encima las superficies (evenodd respeta las islas).
    ctx.strokeStyle = ctx.fillStyle = v('--water');
    ctx.lineWidth = Math.max(2, 14 * s);
    ctx.beginPath();
    for (const c of this.geo.canals) if (this.visible(c)) this.trace(c);
    ctx.stroke();
    for (const shape of this.geo.water) {
      ctx.beginPath();
      for (const r of shape) { if (!this.visible(r)) continue; this.trace(r); ctx.closePath(); }
      ctx.fill('evenodd');
    }
    // De lejos no se distinguen edificios ni senderos: no se dibujan.
    if (s > 0.9) fill(this.geo.buildings, v('--building'));

    const width = { main: 11, street: 7, path: 2.5, steps: 5 };
    const strokeAll = (kinds, color, extra) => {
      ctx.strokeStyle = color;
      for (const kind of kinds) {
        if (s <= 0.9 && (kind === 'path' || kind === 'steps')) continue;
        if (s < 0.45 && kind === 'street') continue;
        ctx.lineWidth = Math.max(1, width[kind] * s * 0.8 + extra);
        ctx.setLineDash(kind === 'steps' ? [3, 4] : []);
        ctx.beginPath();
        for (const st of this.geo.streets) if (st.kind === kind && this.visible(st.pts)) this.trace(st.pts);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    };
    if (s > 0.9) strokeAll(['main', 'street'], v('--casing'), 2);
    strokeAll(['main', 'street', 'path'], v('--road'), 0);
    strokeAll(['steps'], v('--steps'), 0);
    ctx.strokeStyle = v('--steps');
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    for (const r of this.geo.rails) if (this.visible(r)) this.trace(r);
    ctx.stroke();
    ctx.setLineDash([]);
    if (s > 1.1) this.labels(v('--label'), v('--road'));
  }

  render() {
    if (!this.data || !this.w) return;
    const ctx = this.ctx, v = this.colors();
    if (!this.baseUsable()) this.paintBase();
    // Si cambió el zoom, se estira la imagen y se vuelve a pintar nítida al soltar.
    clearTimeout(this.sharpen);
    if (this.base.s !== this.view.s) this.sharpen = setTimeout(() => { this.base.s = 0; this.draw(); }, 180);
    const b = this.base, k = this.view.s / (b.s || this.view.s);
    ctx.fillStyle = v('--map');
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.save();
    ctx.translate(this.w / 2, this.cy());
    ctx.rotate(this.rot());
    ctx.translate((b.x - this.view.x) * this.view.s, (b.y - this.view.y) * this.view.s);
    ctx.drawImage(b.canvas, -b.size * k / 2, -b.size * k / 2, b.size * k, b.size * k);
    ctx.restore();

    ctx.lineJoin = ctx.lineCap = 'round';
    this.drawRoute(v('--accent'));
    this.drawFood(v);
    this.drawCurios(v);
    this.drawStops(v);
    this.drawMe();
    this.drawScale(v('--label'), v('--map'));
  }

  labels(color, halo) {
    const ctx = this.ctx, placed = [], used = new Set();
    ctx.font = '500 11px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const st of this.geo.streets) {
      if (!st.name || used.has(st.name) || !this.visible(st.pts)) continue;
      const need = ctx.measureText(st.name).width + 8;
      for (let i = 1; i < st.pts.length; i++) {
        const a = this.screen(st.pts[i - 1]), b = this.screen(st.pts[i]);
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
        if (len < need * 0.7 || x < 0 || x > this.w || y < 0 || y > this.h) continue;
        if (placed.some(p => Math.hypot(p[0] - x, p[1] - y) < 60)) continue;
        let angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (angle > Math.PI / 2) angle -= Math.PI;
        if (angle < -Math.PI / 2) angle += Math.PI;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        ctx.strokeStyle = halo;
        ctx.lineWidth = 3;
        ctx.strokeText(st.name, 0, 0);
        ctx.fillStyle = color;
        ctx.fillText(st.name, 0, 0);
        ctx.restore();
        placed.push([x, y]);
        used.add(st.name);
        break;
      }
    }
  }

  drawRoute(color) {
    const r = this.state.route;
    if (!r) return;
    const ctx = this.ctx, pts = r.points.map(p => this.world(p));
    for (const [c, w] of [['#fff', 9], [color, 5]]) {
      ctx.strokeStyle = c;
      ctx.lineWidth = w;
      ctx.beginPath();
      this.trace(pts);
      ctx.stroke();
    }
  }

  dot(p, radius, color, border = '#fff') {
    const ctx = this.ctx, [x, y] = this.screen(this.world(p));
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 7);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = radius > 6 ? 3 : 1.5;
    ctx.strokeStyle = border;
    ctx.stroke();
    return [x, y];
  }

  text(str, x, y, color, halo, align = 'left', weight = 600) {
    const ctx = this.ctx;
    ctx.font = `${weight} 12px -apple-system, system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = halo;
    ctx.strokeText(str, x, y);
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }

  drawFood(v) {
    const picked = this.state.picked;
    for (const f of this.data.food) {
      const isPicked = picked?.name === f.name && picked?.lat === f.lat;
      if (this.view.s < 1.2 && !f.pick && !isPicked) continue;
      const [sx, sy] = this.screen(this.world([f.lat, f.lon]));
      if (sx < -10 || sx > this.w + 10 || sy < -10 || sy > this.h + 10) continue;
      const [x, y] = this.dot([f.lat, f.lon], isPicked ? 10 : f.pick ? 6 : 3.5, v(isPicked ? '--accent' : '--food'));
      if (isPicked || (f.pick && this.view.s > 1.4)) this.text(f.name, x + 12, y, v('--ink'), v('--map'), 'left', 500);
    }
  }

  /* Marcadores de curiosidades. Los nombres aparecen al acercarse y solo si no pisan a otros. */
  drawCurios(v) {
    const ctx = this.ctx, chosen = this.state.picked?.name, color = v('--curio');
    const stops = this.state.stops.map(s => this.screen(this.world([s.lat, s.lon])));
    const shown = [];
    for (const c of this.state.curios || []) {
      let [x, y] = this.screen(this.world([c.lat, c.lon]));
      if (x < -20 || x > this.w + 20 || y < -20 || y > this.h + 20) continue;
      // Si quedaría tapada por una parada, se corre hacia un costado.
      for (const [sx, sy] of stops) {
        const d = Math.hypot(x - sx, y - sy);
        if (d >= 24) continue;
        const a = d > 1 ? Math.atan2(y - sy, x - sx) : -Math.PI / 4;
        x = sx + Math.cos(a) * 25;
        y = sy + Math.sin(a) * 25;
      }
      shown.push({ c, x, y, picked: c.name === chosen });
    }
    this.curioSpots = shown;
    // La elegida va última, encima de todas.
    shown.sort((a, b) => a.picked - b.picked);
    const radius = this.view.s < 0.8 ? 7 : 10;
    for (const { x, y, picked } of shown) {
      const r = picked ? 15 : radius;
      ctx.beginPath();
      ctx.arc(x, y, r + (picked ? 3 : 1), 0, 7);
      ctx.fillStyle = picked ? v('--accent') : 'rgba(0,0,0,.28)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 7);
      ctx.fillStyle = color;
      ctx.fill();
      const a = r * 0.7, b = r * 0.17;
      ctx.beginPath();
      ctx.moveTo(x, y - a);
      ctx.quadraticCurveTo(x + b, y - b, x + a, y);
      ctx.quadraticCurveTo(x + b, y + b, x, y + a);
      ctx.quadraticCurveTo(x - b, y + b, x - a, y);
      ctx.quadraticCurveTo(x - b, y - b, x, y - a);
      ctx.fillStyle = v('--curio-mark');
      ctx.fill();
    }
    const taken = [
      ...shown.map(p => [p.x - radius, p.y - radius, p.x + radius, p.y + radius]),
      ...stops.map(([x, y]) => [x - 16, y - 24, x + 90, y + 16])
    ];
    for (let i = shown.length - 1; i >= 0; i--) {
      const { c, x, y, picked } = shown[i];
      if (!picked && this.view.s < 1.7) continue;
      const full = (this.state.lang === 'en' && c.en?.name) || c.name;
      const name = full.length > 28 ? `${full.slice(0, 27).trimEnd()}…` : full;
      ctx.font = '600 12px -apple-system, system-ui, sans-serif';
      const width = ctx.measureText(name).width;
      const right = x + 16 + width < this.w;
      const left = right ? x + 16 : x - 16 - width;
      const box = [left, y - 9, left + width, y + 9];
      if (!picked && taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
      taken.push(box);
      this.text(name, left, y, v('--ink'), v('--map'));
    }
  }

  drawStops(v) {
    this.state.stops.forEach((s, i) => {
      const current = i === this.state.current;
      if (current) this.dot([s.lat, s.lon], 23, v('--accent-soft'), v('--accent'));
      const [x, y] = this.dot([s.lat, s.lon], 14, v(this.state.done[s.id] ? '--done' : '--accent'));
      this.ctx.font = '700 13px -apple-system, system-ui, sans-serif';
      this.ctx.textAlign = 'center';
      this.ctx.textBaseline = 'middle';
      this.ctx.fillStyle = '#fff';
      this.ctx.fillText(i + 1, x, y + 0.5);
      if (current || this.view.s > 1) {
        const right = x < this.w - 110;
        this.text(s.short, x + (right ? 19 : -19), y - 12, v('--ink'), v('--map'), right ? 'left' : 'right');
      }
    });
  }

  drawMe() {
    const me = this.state.me;
    if (!me) return;
    const ctx = this.ctx, [x, y] = this.screen(this.world(me));
    ctx.beginPath();
    ctx.arc(x, y, Math.max(14, (this.state.accuracy || 0) * this.view.s), 0, 7);
    ctx.fillStyle = 'rgba(47,123,246,.18)';
    ctx.fill();
    if (this.heading !== null) {
      const a = this.heading * Math.PI / 180 + this.rot() - Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, 42, a - 0.45, a + 0.45);
      ctx.closePath();
      ctx.fillStyle = 'rgba(47,123,246,.35)';
      ctx.fill();
    }
    this.dot(me, 8, '#2f7bf6');
  }

  drawScale(color, halo) {
    const ctx = this.ctx, meters = this.view.s >= 2 ? 50 : this.view.s > 0.8 ? 100 : 200;
    const y = Math.max(40, this.h - this.insetBottom - 14), px = meters * this.view.s;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(12, y);
    ctx.lineTo(12 + px, y);
    ctx.stroke();
    this.text(`${meters} m · © OpenStreetMap`, 12, y - 10, color, halo, 'left', 500);
  }
}

export const distanceTo = (me, place) => dist(me, [place.lat, place.lon]);
