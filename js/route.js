import { dist, bearing, dirName } from './geo.js';

export function buildGraph({ nodes, edges }) {
  const adj = nodes.map(() => []);
  for (const [a, b, name] of edges) {
    const d = dist(nodes[a], nodes[b]);
    adj[a].push([b, d, name]);
    adj[b].push([a, d, name]);
  }
  return { nodes, edges, adj };
}

/** Punto de la red más cercano a p: proyección sobre el segmento más próximo. */
export function snap(graph, p) {
  const k = Math.cos(p[0] * Math.PI / 180);
  let best = null;
  for (const [a, b, name] of graph.edges) {
    const A = graph.nodes[a], B = graph.nodes[b];
    const dx = (B[1] - A[1]) * k, dy = B[0] - A[0];
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, (((p[1] - A[1]) * k) * dx + (p[0] - A[0]) * dy) / len)) : 0;
    const q = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t];
    const d = dist(p, q);
    if (!best || d < best.d) best = { a, b, name, point: q, d };
  }
  return best;
}

class Heap {
  items = [];
  push(cost, node) {
    const h = this.items;
    h.push([cost, node]);
    for (let i = h.length - 1; i > 0;) {
      const up = (i - 1) >> 1;
      if (h[up][0] <= h[i][0]) break;
      [h[up], h[i]] = [h[i], h[up]];
      i = up;
    }
  }
  pop() {
    const h = this.items, top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      for (let i = 0; ;) {
        let m = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < h.length && h[c][0] < h[m][0]) m = c;
        if (m === i) break;
        [h[m], h[i]] = [h[i], h[m]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Camino a pie por las calles. Devuelve { points, names, length } donde names[i]
 * es el índice del nombre de calle del tramo points[i] → points[i+1], o null si no hay camino.
 */
export function route(graph, from, to) {
  const s = snap(graph, from), e = snap(graph, to);
  if (!s || !e) return null;
  const sameEdge = (s.a === e.a && s.b === e.b);
  let mid = null;
  if (!sameEdge) {
    const cost = new Map(), prev = new Map(), heap = new Heap();
    for (const n of [s.a, s.b]) {
      cost.set(n, dist(s.point, graph.nodes[n]));
      heap.push(cost.get(n), n);
    }
    const exit = new Map([e.a, e.b].map(n => [n, dist(graph.nodes[n], e.point)]));
    let bestEnd = null, bestTotal = Infinity;
    while (heap.items.length) {
      const [c, n] = heap.pop();
      if (c >= bestTotal) break;
      if (c > cost.get(n)) continue;
      if (exit.has(n) && c + exit.get(n) < bestTotal) { bestTotal = c + exit.get(n); bestEnd = n; }
      for (const [m, d, name] of graph.adj[n]) {
        if (c + d < (cost.get(m) ?? Infinity)) {
          cost.set(m, c + d);
          prev.set(m, [n, name]);
          heap.push(c + d, m);
        }
      }
    }
    if (bestEnd === null) return null;
    mid = { nodes: [bestEnd], names: [] };
    for (let n = bestEnd; prev.has(n);) {
      const [p, name] = prev.get(n);
      mid.nodes.unshift(p);
      mid.names.unshift(name);
      n = p;
    }
  }
  const points = mid ? [s.point, ...mid.nodes.map(n => graph.nodes[n]), e.point] : [s.point, e.point];
  const names = mid ? [s.name, ...mid.names, e.name] : [s.name];
  let length = 0;
  for (let i = 1; i < points.length; i++) length += dist(points[i - 1], points[i]);
  return { points, names, length };
}

function turnWord(delta, lang) {
  const a = Math.abs(delta), en = lang === 'en';
  if (a < 35) return en ? 'Continue' : 'Seguí';
  if (a > 150) return en ? 'Turn around' : 'Pegá la vuelta';
  if (en) return `${a < 60 ? 'Bear' : 'Turn'} ${delta > 0 ? 'right' : 'left'}`;
  return `Doblá ${a < 60 ? 'levemente ' : ''}${delta > 0 ? 'a la derecha' : 'a la izquierda'}`;
}

const DIRS_EN = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

const MIN_STEP = 18; // metros: tramos más cortos no merecen una indicación propia

const pathLength = pts => pts.reduce((sum, p, i) => i ? sum + dist(pts[i - 1], p) : 0, 0);

/** Punto a `meters` del comienzo de la polilínea. */
function along(pts, meters) {
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1], pts[i]);
    if (d >= meters) {
      const k = meters / d;
      return [0, 1].map(c => pts[i - 1][c] + (pts[i][c] - pts[i - 1][c]) * k);
    }
    meters -= d;
  }
  return pts.at(-1);
}

const outBearing = s => bearing(s.pts[0], along(s.pts, 20));
const inBearing = s => { const r = [...s.pts].reverse(); return (bearing(r[0], along(r, 20)) + 180) % 360; };
const turn = (a, b) => ((outBearing(b) - inBearing(a) + 540) % 360) - 180;
const join = (a, b) => ({ name: a.length >= b.length ? a.name || b.name : b.name || a.name, pts: [...a.pts, ...b.pts.slice(1)], length: a.length + b.length });

/** Indicaciones giro a giro. Cada paso: { at: [lat, lon], text, length }. */
export function directions(path, names, lang = 'es') {
  // 1) Un tramo por cada cambio de calle o esquina marcada.
  let steps = [];
  for (let i = 0; i + 1 < path.points.length; i++) {
    const a = path.points[i], b = path.points[i + 1];
    const length = dist(a, b);
    if (length < 1) continue;
    const seg = { name: names[path.names[i]] || '', pts: [a, b], length };
    const prev = steps.at(-1);
    const corner = prev && Math.abs(((bearing(a, b) - bearing(...prev.pts.slice(-2)) + 540) % 360) - 180) >= 40;
    if (!prev || corner || (seg.name && seg.name !== prev.name)) steps.push(seg);
    else steps[steps.length - 1] = { ...join(prev, seg), name: prev.name };
  }
  // 2) Absorber los tramos diminutos (cruces, veredas) en el vecino.
  while (steps.length > 1) {
    const i = steps.findIndex(s => s.length < MIN_STEP);
    if (i < 0) break;
    const j = i === 0 ? 0 : i - 1;
    steps.splice(j, 2, join(steps[j], steps[j + 1]));
  }
  // 3) Unir lo que en la práctica es seguir derecho.
  for (let i = steps.length - 1; i > 0; i--) {
    const a = steps[i - 1], b = steps[i];
    if (Math.abs(turn(a, b)) < 35 && (!b.name || !a.name || a.name === b.name)) steps.splice(i - 1, 2, join(a, b));
  }
  return steps.map((s, i) => {
    const en = lang === 'en';
    const where = s.name ? ` ${en ? 'on' : 'por'} ${s.name}` : '';
    const start = en ? `Head ${DIRS_EN[Math.round(outBearing(s) / 45) % 8]}` : `Salí hacia ${dirName(outBearing(s))}`;
    const text = i === 0 ? `${start}${where}` : `${turnWord(turn(steps[i - 1], s), lang)}${where}`;
    return { at: s.pts[0], text, length: s.length };
  });
}

/** Distancia en metros de p al camino, índice del tramo más cercano y metros que faltan. */
export function progress(points, p) {
  const k = Math.cos(p[0] * Math.PI / 180);
  let best = { off: Infinity, seg: 0, remaining: 0 };
  let tail = 0;
  for (let i = points.length - 2; i >= 0; i--) {
    const A = points[i], B = points[i + 1];
    const dx = (B[1] - A[1]) * k, dy = B[0] - A[0];
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, (((p[1] - A[1]) * k) * dx + (p[0] - A[0]) * dy) / len)) : 0;
    const q = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t];
    const off = dist(p, q);
    if (off < best.off) best = { off, seg: i, remaining: tail + dist(q, B) };
    tail += dist(A, B);
  }
  return best;
}
