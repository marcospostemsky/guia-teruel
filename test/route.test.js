import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dist, bearing, fmtDist } from '../web/js/geo.js';
import { buildGraph, route, directions, progress } from '../web/js/route.js';

const read = f => JSON.parse(readFileSync(new URL(`../web/data/${f}`, import.meta.url)));
const trips = read('trips.json').map(t => ({ id: t.id, trip: read(`${t.id}/trip.json`) }));

test('distancia, rumbo y formato', () => {
  assert.ok(Math.abs(dist([40, -1], [40.001, -1]) - 111) < 1);
  assert.equal(Math.round(bearing([40, -1], [41, -1])), 0);
  assert.equal(fmtDist(1234), '1,2 km');
});

test('ruta en L: dobla en la esquina', () => {
  const g = buildGraph({ nodes: [[0, 0], [0.001, 0], [0.001, 0.001]], edges: [[0, 1, 1], [1, 2, 2]] });
  const r = route(g, [0, 0], [0.001, 0.001]);
  assert.ok(Math.abs(r.length - 222) < 3);
  const steps = directions(r, ['', 'Calle A', 'Calle B']);
  assert.deepEqual(steps.map(s => s.text), ['Salí hacia el norte por Calle A', 'Doblá a la derecha por Calle B']);
  assert.ok(progress(r.points, [0.0005, 0]).off < 1);
  assert.ok(progress(r.points, [0.0005, 0.0005]).off > 40);
});

for (const { id, trip } of trips) {
trip.days.forEach((day, i) => {
  const data = read(`${id}/day${i + 1}.json`);
  const graph = buildGraph(data.graph);
  test(`${id} ${day.title}: cada tramo tiene ruta por calles razonable y se puede llegar`, () => {
    for (let k = 1; k < day.stops.length; k++) {
      const a = day.stops[k - 1], b = day.stops[k];
      const direct = dist([a.lat, a.lon], [b.lat, b.lon]);
      const r = route(graph, [a.lat, a.lon], [b.lat, b.lon]);
      assert.ok(r, `${a.id} → ${b.id} sin ruta`);
      assert.ok(r.length >= direct * 0.8 && r.length < direct * 2.2 + 100, `${a.id} → ${b.id}: ${r.length} vs ${direct}`);
      const end = r.points.at(-1);
      assert.ok(dist(end, [b.lat, b.lon]) <= b.radius, `${b.id}: la calle queda a ${dist(end, [b.lat, b.lon])} m, radio ${b.radius}`);
      console.log(`  ${a.id} → ${b.id}: ${Math.round(r.length)} m, ${directions(r, data.names).length} pasos`);
    }
  });
});
  test(`${id}: curiosidades dentro de algún mapa, con texto y fuente`, () => {
    const boxes = trip.days.map((_, i) => read(`${id}/day${i + 1}.json`).box);
    for (const c of read(`${id}/curios.json`)) {
      assert.ok(boxes.some(([s, w, n, e]) => c.lat > s && c.lat < n && c.lon > w && c.lon < e), `${c.name} fuera de los mapas`);
      assert.ok(c.text.length > 40 && c.en.text.length > 30 && c.url.includes('wikipedia.org/wiki/'), c.name);
    }
    for (const s of trip.days.flatMap(d => d.stops)) {
      assert.ok(s.en.story.length > 40, `${s.id} sin inglés`);
    }
  });
}
