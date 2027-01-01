import { dist, fmtDist, walkMinutes, bearing, dirName } from './geo.js';
import { buildGraph, route, directions, progress } from './route.js';
import { StreetMap } from './map.js';
import * as voice from './voice.js';
import * as compass from './compass.js';
import { CameraView } from './camera.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TRIP_KEY = 'guia-viaje';
const MAP_CACHE = 'guia-mapas';
const NEAR_CITY = 3000;
const OFF_ROUTE = 35;

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
let tripId = read(TRIP_KEY, 'amsterdam');
const key = () => `guia-${tripId}-v1`;
let saved = read(key(), {});
const S = {
  day: saved.day || 0, idx: saved.idx || 0, done: saved.done || {},
  autoVoice: saved.autoVoice ?? true, turnVoice: saved.turnVoice ?? true,
  autoCurio: read('guia-curiosidades', true), lang: read('guia-idioma', 'es'),
  tab: 'story', open: true, me: null, accuracy: 0, walking: false, sim: null,
  dest: null, curio: null, path: null, steps: [], stepIdx: 0, arrived: null
};
const save = () => {
  const { day, idx, done, autoVoice, turnVoice } = S;
  write(key(), { day, idx, done, autoVoice, turnVoice });
};

const heard = new Set();
let trips = [], trip, curios = [], camera, data, graph, map, watch = null, wake = null;
const cache = new Map();
const stops = () => trip.days[S.day].stops;
const stop = () => stops()[S.idx];
/* Nombre, relato y curiosidad en el idioma elegido. */
const tr = (item, field) => (S.lang === 'en' && item.en?.[field]) || item[field];
const say = (es, en) => S.lang === 'en' ? en : es;
const target = () => S.dest || stop();
const pos = t => [t.lat, t.lon];

async function loadDay(i, { keepIdx = false } = {}) {
  S.day = i;
  if (!keepIdx) S.idx = 0;
  S.dest = null;
  S.arrived = null;
  const url = trip.days[i].map;
  if (!cache.has(url)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`No pude cargar el mapa del ${trip.days[i].title}`);
    cache.set(url, await res.json());
  }
  if (S.day !== i) return;
  data = cache.get(url);
  graph = buildGraph(data.graph);
  map.setData(data);
  reroute();
  render();
  frame();
}

/* Fuera del mapa del día no hay calles: una ruta desde ahí sería falsa. */
const onMap = p => p[0] > data.box[0] && p[1] > data.box[1] && p[0] < data.box[2] && p[1] < data.box[3];

/* Ruta: desde tu posición si estás dentro del mapa; si no, desde la parada anterior. */
function origin() {
  if (S.me && onMap(S.me)) return S.me;
  if (S.dest) return pos(stop());
  return S.idx > 0 ? pos(stops()[S.idx - 1]) : null;
}

function reroute() {
  const from = origin();
  S.path = from && graph ? route(graph, from, pos(target())) : null;
  S.steps = S.path ? directions(S.path, data.names, S.lang) : [];
  S.stepIdx = 0;
  syncMap();
}

function syncMap() {
  map.set({ stops: stops(), current: S.idx, done: S.done, route: S.path, me: S.me, accuracy: S.accuracy, picked: S.dest, curios });
}

function frame() {
  const pts = S.path ? [...S.path.points] : stops().map(pos);
  if (!S.path) pts.push(pos(target()));
  map.fit(pts);
}

function selectStop(i) {
  voice.stop();
  S.idx = i;
  S.dest = null;
  S.arrived = null;
  S.tab = 'story';
  reroute();
  render();
  frame();
  $('content').scrollTop = 0;
}

function arrive(i) {
  const s = stops()[i];
  S.idx = i;
  S.dest = null;
  S.done[s.id] = true;
  S.arrived = s.id;
  S.tab = 'story';
  S.open = true;
  S.path = null;
  S.steps = [];
  navigator.vibrate?.(200);
  syncMap();
  render();
  $('content').scrollTop = 0;
  if (S.autoVoice) voice.say(`${say('Llegaste a', 'You have arrived at')} ${tr(s, 'name')}. ${tr(s, 'story')}`, { interrupt: true });
}

function onPosition(p, accuracy, { simulated = false } = {}) {
  if (S.sim && !simulated) return;
  S.me = p;
  S.accuracy = accuracy;
  const away = dist(p, pos(target()));
  if (away > NEAR_CITY) {
    status(`Estás a ${fmtDist(away)} de ${target().name}. La guía en vivo funciona estando en ${trip.city}.`);
    syncMap();
    return;
  }
  status('');
  if (accuracy <= 60) {
    // Llegada: primero la parada elegida, después cualquier otra sin visitar.
    // En la simulación solo cuenta la parada elegida.
    const order = simulated ? [S.idx] : [S.idx, ...stops().map((_, i) => i).filter(i => i !== S.idx)];
    const hit = order.find(i => {
      const s = stops()[i];
      return !S.done[s.id] && dist(p, pos(s)) <= s.radius;
    });
    if (hit !== undefined && !(S.dest && hit === S.idx)) return arrive(hit);
    if (S.dest && away <= 25) {
      voice.say(`${say('Llegaste a', 'You have arrived at')} ${tr(S.dest, 'name')}.`);
      status(`Llegaste a ${S.dest.name}.`);
      S.dest = null;
      S.arrived = S.done[stop().id] ? stop().id : null;
      S.path = null;
      S.steps = [];
      syncMap();
      render();
      return;
    }
  }
  if (S.arrived !== target().id) follow(p);
  // Después de la llegada y de los giros, que tienen prioridad.
  if (accuracy <= 40) nearbyCurio(p);
  syncMap();
  renderLive();
}

/* Al pasar cerca elige la curiosidad más próxima sin contar, la muestra y la lee. */
function nearbyCurio(p) {
  const c = curios.filter(c => !heard.has(c.name) && dist(p, pos(c)) < 35)
    .sort((a, b) => dist(p, pos(a)) - dist(p, pos(b)))[0];
  // Si todavía está hablando, se vuelve a intentar en la próxima posición.
  if (!c || voice.speaking()) return;
  heard.add(c.name);
  S.near = c;
  if (!S.autoCurio) {
    $('nearby').textContent = `? Curiosidad cerca: ${tr(c, 'name')}`;
    $('nearby').hidden = false;
    return;
  }
  $('nearby').hidden = true;
  showCurio(c);
  voice.say(`${tr(c, 'name')}. ${tr(c, 'text')}`);
}

function follow(p) {
  if (!onMap(p)) {
    S.path = null;
    S.steps = [];
    status(`Estás fuera del mapa de este día. ${target().name} queda a ${fmtDist(dist(p, pos(target())))} hacia ${dirName(bearing(p, pos(target())))}.`);
    return;
  }
  if (!S.path || progress(S.path.points, p).off > OFF_ROUTE) {
    reroute();
    render();
    return;
  }
  // Avisa el próximo giro cuando faltan pocos metros.
  const next = S.steps[S.stepIdx + 1];
  if (!next) return;
  const d = dist(p, next.at);
  if (d < 20) {
    S.stepIdx++;
    if (S.turnVoice) voice.urgent(next.text);
  } else if (d < 55 && d > 35 && !next.warned) {
    next.warned = true;
    if (S.turnVoice) voice.urgent(`${say('En', 'In')} ${Math.round(d / 10) * 10} ${say('metros', 'metres')}, ${next.text[0].toLowerCase()}${next.text.slice(1)}`);
  }
}

function startWalking() {
  voice.unlock();
  compass.start(onHeading);
  stopSim();
  if (!navigator.geolocation) return status('Este navegador no da la ubicación.');
  S.walking = true;
  S.open = false;
  map.follow = true;
  map.view.s = Math.max(map.view.s, 2);
  status('Buscando tu ubicación…');
  watch = navigator.geolocation.watchPosition(
    g => {
      // Sin brújula, usa el rumbo del GPS mientras caminás.
      if (!compass.active() && g.coords.speed > 0.6 && g.coords.heading >= 0) onHeading(g.coords.heading);
      onPosition([g.coords.latitude, g.coords.longitude], g.coords.accuracy);
    },
    err => {
      if (err.code === 1) {
        stopWalking();
        status('No tengo permiso de ubicación. Activalo en Ajustes → Privacidad y seguridad → Localización.');
      } else status('Sin señal de GPS todavía. Probá a cielo abierto.');
    },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  keepAwake();
  render();
}

function stopWalking() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
  S.walking = false;
  map.follow = false;
  wake?.release().catch(() => {});
  wake = null;
  status('');
  render();
}

async function keepAwake() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* no disponible */ }
}

/* Simulación: recorre la ruta para probar la guía desde casa. */
function simulate() {
  voice.unlock();
  stopWalking();
  const s = stop();
  delete S.done[s.id];
  S.arrived = null;
  S.dest = null;
  S.me = S.idx > 0 ? pos(stops()[S.idx - 1]) : [s.lat - 0.0012, s.lon - 0.001];
  S.open = false;
  reroute();
  if (!S.path) return;
  const points = S.path.points;
  let seg = 0, along = 0;
  S.sim = setInterval(() => {
    along += 7;
    while (seg < points.length - 1 && along > dist(points[seg], points[seg + 1])) {
      along -= dist(points[seg], points[seg + 1]);
      seg++;
    }
    if (seg >= points.length - 1) {
      stopSim();
      arrive(S.idx);
      return;
    }
    const a = points[seg], b = points[seg + 1], k = along / dist(a, b);
    onPosition([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], 5, { simulated: true });
    if (S.arrived === s.id) stopSim();
  }, 250);
  render();
  map.fit(points);
}

function stopSim() {
  if (!S.sim) return;
  clearInterval(S.sim);
  S.sim = null;
  render();
}

function onHeading(deg) {
  S.heading = deg;
  map.setHeading(deg);
  camera?.setHeading(deg);
  if (!$('banner').hidden) pointArrow();
}

function pointArrow() {
  if (!S.me || !S.path) return;
  const next = S.steps[S.stepIdx + 1];
  const to = next ? next.at : pos(target());
  // Con brújula la flecha es relativa a hacia dónde mirás; sin ella, al norte del mapa.
  const base = map.headingUp || compass.active() ? S.heading || 0 : 0;
  $('bArrow').style.transform = `rotate(${bearing(S.me, to) - base}deg)`;
}

/* Lo que la cámara señala: la próxima esquina, las paradas y las curiosidades cercanas. */
function cameraScene() {
  if (!S.me) return { message: 'Buscando tu ubicación…' };
  if (dist(S.me, pos(target())) > NEAR_CITY) return { message: `La cámara guía funciona estando en ${trip.city}.` };
  const next = S.path && S.steps[S.stepIdx + 1];
  const goal = next ? next.at : pos(target());
  const places = [
    ...stops().map(s => ({ name: s.short, lat: s.lat, lon: s.lon, kind: 'stop' })),
    ...curios.map(c => ({ ...c, kind: 'curio' }))
  ].map(p => ({ ...p, d: dist(S.me, pos(p)), brg: bearing(S.me, pos(p)) })).filter(p => p.d < 350);
  return {
    places,
    goal: { brg: bearing(S.me, goal), d: dist(S.me, goal), text: next ? next.text : `Hacia ${target().short || target().name}` }
  };
}

function openCamera() {
  // iOS exige pedir la brújula dentro del mismo toque.
  compass.start(onHeading);
  camera.open();
  if (!S.walking && !S.sim) startWalking();
}

function showCurio(c) {
  S.curio = c;
  S.tab = 'curio';
  S.open = true;
  map.set({ picked: c });
  render();
  $('content').scrollTop = 0;
}

function curioView() {
  const c = S.curio;
  return `<p class="arrived curio">Curiosidad</p><h2>${esc(tr(c, 'name'))}</h2><p class="story">${esc(tr(c, 'text'))}</p>
    <div class="row"><button data-act="curio-speak">▶︎ Escuchar</button><button data-act="curio-go">Llevame</button></div>
    <p class="meta"><a href="${esc(encodeURI(c.url))}" target="_blank" rel="noopener">Fuente: Wikipedia</a></p>`;
}

function goTo(place) {
  stopSim();
  S.dest = place;
  S.arrived = null;
  S.tab = 'route';
  S.open = true;
  reroute();
  render();
  frame();
  $('content').scrollTop = 0;
}

/* ---------- Vista ---------- */
function status(text) { $('status').textContent = text; $('status').hidden = !text; }

function nextStopLabel() {
  if (S.idx < stops().length - 1) return `Ir a ${stops()[S.idx + 1].short}`;
  return S.day < trip.days.length - 1 ? `Ver el ${trip.days[S.day + 1].title}` : 'Empezar de nuevo';
}

function goNext() {
  if (S.idx < stops().length - 1) return selectStop(S.idx + 1);
  if (S.day < trip.days.length - 1) return loadDay(S.day + 1).catch(e => status(e.message));
  S.done = {};
  loadDay(0).catch(e => status(e.message));
}

function storyView() {
  const s = stop();
  return `${S.arrived === s.id ? `<p class="arrived">Llegaste</p>` : ''}
    <h2>${esc(tr(s, 'name'))}</h2>
    <p class="meta">Parada ${S.idx + 1} de ${stops().length} · ${esc(s.meta)}</p>
    <p class="story">${esc(tr(s, 'story'))}</p>
    <div class="row">
      <button data-act="speak">▶︎ Escuchar</button>
      <button data-act="hush">■ Callar</button>
    </div>
    <div class="row"><button class="primary" data-act="next">${esc(nextStopLabel())}</button></div>`;
}

function routeView() {
  const t = target();
  let head = `<h2>${esc(t.name)}</h2>`;
  if (!S.path) {
    return head + (S.arrived === t.id
      ? '<p class="meta">Ya estás acá.</p>'
      : '<p class="meta">Tocá “Caminar” y te indico el camino desde donde estés.</p>');
  }
  const left = S.me ? progress(S.path.points, S.me).remaining : S.path.length;
  head += `<p class="meta"><b id="left">${fmtDist(left)}</b> · unos <span id="mins">${walkMinutes(left)}</span> min a pie por las calles${S.me && onMap(S.me) ? '' : ' desde la parada anterior'}</p>`;
  const items = S.steps.map((st, i) => `<li class="${i === S.stepIdx && S.walking ? 'now' : ''}">
    <span>${esc(st.text)}</span><small>${fmtDist(st.length)}</small></li>`).join('');
  return `${head}<ol class="steps">${items}</ol>${S.dest ? '<div class="row"><button data-act="cancel-food">Volver al recorrido</button></div>' : ''}`;
}

const DAY_ES = { Mo: 'lun', Tu: 'mar', We: 'mié', Th: 'jue', Fr: 'vie', Sa: 'sáb', Su: 'dom', PH: 'feriados', off: 'cerrado' };
const hours = h => h.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH|off)\b/g, m => DAY_ES[m]);

function foodView() {
  const ref = S.me && dist(S.me, pos(stop())) < NEAR_CITY ? S.me : pos(stop());
  // Primero los recomendados a menos de 600 m; después, lo más cercano.
  const all = data.food.map(f => ({ ...f, m: dist(ref, pos(f)) })).sort((a, b) => a.m - b.m);
  const picks = all.filter(f => f.pick && f.m < 600);
  const list = [...picks, ...all.filter(f => !picks.includes(f)).slice(0, 10)];
  const items = list.map(f => `<li>
    <button data-act="food" data-i="${data.food.findIndex(x => x.name === f.name && x.lat === f.lat)}">
      <span class="info"><b>${esc(f.name)}${f.pick ? ' <em>Recomendado</em>' : ''}</b>
        <small>${esc([f.kind, f.note].filter(Boolean).join(' · '))}</small>
        <small>${esc([f.addr, f.hours && hours(f.hours)].filter(Boolean).join(' · '))}</small></span>
      <span class="dist">${fmtDist(f.m)}<small>${walkMinutes(f.m)} min</small></span>
    </button></li>`).join('');
  return `<h2>Comida cerca</h2><p class="meta">Tocá un lugar para ir. Precios y horarios pueden haber cambiado: confirmalos.</p><ul class="food">${items}</ul>`;
}

function moreView() {
  const maps = trip.days.map((d, i) => `<li><span>Mapa del ${esc(d.title)}</span><b id="saved${i}">Revisando…</b></li>`).join('');
  return `<h2>Ajustes</h2>
    <label><input type="checkbox" data-set="autoVoice" ${S.autoVoice ? 'checked' : ''}> Leer el relato al llegar</label>
    <label><input type="checkbox" data-set="autoCurio" ${S.autoCurio ? 'checked' : ''}> Contar las curiosidades al pasar</label>
    <label>Idioma de la voz y los relatos <select data-lang><option value="es" ${S.lang === 'es' ? 'selected' : ''}>Español</option><option value="en" ${S.lang === 'en' ? 'selected' : ''}>English</option></select></label>
    <label><input type="checkbox" data-set="turnVoice" ${S.turnVoice ? 'checked' : ''}> Avisar los giros en voz alta</label>
    <h3>Sin conexión</h3><ul class="saved">${maps}</ul>
    <div class="row"><button data-act="save-maps">Guardar de nuevo</button></div>
    <h3>Probar desde casa</h3>
    <p class="meta">Simula la caminata hasta la parada elegida, con giros y relato.</p>
    <div class="row"><button data-act="simulate">Simular caminata</button><button data-act="reset">Borrar mi avance</button></div>
    <h3>Para tener en cuenta</h3>
    <p class="meta">Con la pantalla bloqueada o en otra app, el iPhone deja de dar la ubicación: dejá la guía abierta mientras caminás. Los horarios de los monumentos no están verificados.</p>
    <h3>Fuentes</h3>
    <ul class="sources">${trip.sources.map(([n, u]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a></li>`).join('')}
    <li><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">Mapa y lugares: © colaboradores de OpenStreetMap (ODbL)</a></li></ul>`;
}

const VIEWS = { story: storyView, route: routeView, food: foodView, more: moreView, curio: curioView };

function render() {
  if (!data) return;
  save();
  $('days').innerHTML = trip.days.map((d, i) => `<button data-day="${i}" aria-pressed="${i === S.day}">${esc(d.title)}</button>`).join('');
  $('chips').innerHTML = stops().map((s, i) => `<button data-stop="${i}" class="${S.done[s.id] ? 'done' : ''}" aria-current="${i === S.idx}"><span>${i + 1}</span>${esc(s.short)}</button>`).join('');
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === S.tab));
  $('sheet').classList.toggle('closed', !S.open);
  const scroll = $('content').scrollTop;
  $('content').innerHTML = VIEWS[S.tab]();
  $('content').scrollTop = scroll;
  $('walk').textContent = S.sim || S.walking ? 'Parar' : 'Caminar';
  $('walk').classList.toggle('on', S.walking || !!S.sim);
  if (S.tab === 'more') checkSaved();
  renderLive();
  layout();
}

function renderLive() {
  const t = target(), banner = $('banner');
  const live = (S.walking || S.sim) && S.path && S.me;
  banner.hidden = !live;
  if (live) $('install').hidden = true;
  if (!live) return;
  const left = progress(S.path.points, S.me).remaining;
  const next = S.steps[S.stepIdx + 1];
  const here = S.steps[S.stepIdx];
  $('bText').textContent = next ? next.text : `Seguí hasta ${t.short || t.name}`;
  $('bSub').textContent = next ? `en ${fmtDist(dist(S.me, next.at))} · faltan ${fmtDist(left)}` : `faltan ${fmtDist(left)}`;
  pointArrow();
  $('banner').title = here?.text || '';
  if (S.tab === 'route' && $('left')) {
    $('left').textContent = fmtDist(left);
    $('mins').textContent = walkMinutes(left);
    document.querySelectorAll('.steps li').forEach((li, i) => li.classList.toggle('now', i === S.stepIdx));
  }
}

function layout() {
  const inset = window.innerWidth >= 820 ? 0 : $('sheet').offsetHeight;
  document.documentElement.style.setProperty('--sheet', `${inset}px`);
  map.insetBottom = inset;
  map.draw();
}

/* ---------- Sin conexión ---------- */
const allMaps = async () => (await Promise.all(trips.map(async t =>
  (await (await fetch(`data/${t.id}/trip.json`)).json()).days.map(d => d.map)))).flat();

async function saveMaps(force = false) {
  if (!('caches' in window)) return;
  const store = await caches.open(MAP_CACHE);
  for (const url of await allMaps()) {
    if (!force && await store.match(url)) continue;
    try { await store.add(new Request(url, { cache: 'reload' })); } catch { /* sin señal: queda pendiente */ }
  }
  checkSaved();
}

async function checkSaved() {
  let count = 0;
  for (const [i, d] of trip.days.entries()) {
    const ok = 'caches' in window && !!(await caches.match(d.map));
    if (ok) count++;
    const el = $(`saved${i}`);
    if (el) el.textContent = ok ? '✓ Guardado' : 'Falta guardar';
  }
  const shell = 'serviceWorker' in navigator && !!navigator.serviceWorker.controller;
  const ready = count === trip.days.length && shell;
  $('offline').textContent = ready ? '✓ Lista sin señal' : navigator.onLine ? 'Guardando…' : 'Sin conexión';
}

/* ---------- Eventos ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const { day, stop: i, tab, act } = b.dataset;
  if (day !== undefined) { voice.stop(); stopSim(); return loadDay(+day).catch(err => status(err.message)); }
  if (i !== undefined) { stopSim(); return selectStop(+i); }
  if (tab) {
    S.open = !(S.open && S.tab === tab);
    S.tab = tab;
    $('content').scrollTop = 0;
    return render();
  }
  if (b.id === 'walk') return S.sim ? stopSim() : S.walking ? stopWalking() : startWalking();
  if (b.id === 'recenter') {
    if (S.me && S.walking) { map.follow = true; map.view.s = Math.max(map.view.s, 2); return map.center(S.me); }
    return frame();
  }
  if (b.id === 'camera') return openCamera();
  if (b.id === 'nearby') { b.hidden = true; return showCurio(S.near); }
  if (b.id === 'compass') {
    compass.start(onHeading);
    map.toggleHeadingUp();
    b.classList.toggle('on', map.headingUp);
    if (!map.headingUp) return;
    if (!S.walking && !S.sim) startWalking();
    S.open = false;
    return render();
  }
  if (act === 'curio-speak') { voice.unlock(); voice.say(`${tr(S.curio, 'name')}. ${tr(S.curio, 'text')}`, { interrupt: true }); }
  if (act === 'curio-go') goTo(S.curio);
  if (b.id === 'zoomin') return map.zoom(1.4);
  if (b.id === 'zoomout') return map.zoom(1 / 1.4);
  if (act === 'speak') { voice.unlock(); voice.say(`${tr(stop(), 'name')}. ${tr(stop(), 'story')}`, { interrupt: true }); if (!voice.available) status('Este navegador no tiene voz.'); }
  if (act === 'hush') voice.stop();
  if (act === 'next') { stopSim(); goNext(); }
  if (act === 'food') goTo(data.food[+b.dataset.i]);
  if (act === 'cancel-food') selectStop(S.idx);
  if (act === 'simulate') simulate();
  if (act === 'reset') { S.done = {}; selectStop(0); }
  if (act === 'save-maps') saveMaps(true);
});
document.addEventListener('change', e => {
  const key = e.target.dataset.set;
  if (key) { S[key] = e.target.checked; save(); write('guia-curiosidades', S.autoCurio); }
  if (e.target.dataset.lang !== undefined) {
    S.lang = e.target.value;
    write('guia-idioma', S.lang);
    voice.stop();
    voice.setLang(S.lang);
    reroute();
    render();
  }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.walking) keepAwake(); });
addEventListener('online', () => saveMaps());
addEventListener('offline', () => checkSaved());
addEventListener('resize', () => map && layout());

async function loadTrip(id) {
  voice.stop();
  stopSim();
  if (S.walking) stopWalking();
  tripId = trips.some(t => t.id === id) ? id : trips[0].id;
  write(TRIP_KEY, tripId);
  const res = await fetch(`data/${tripId}/trip.json`);
  trip = await res.json();
  curios = await (await fetch(`data/${tripId}/curios.json`)).json();
  saved = read(key(), {});
  heard.clear();
  $('nearby').hidden = true;
  Object.assign(S, { day: saved.day || 0, idx: saved.idx || 0, done: saved.done || {}, tab: 'story', open: true,
    dest: null, curio: null, path: null, steps: [], arrived: null });
  if (S.day >= trip.days.length) S.day = 0;
  if (S.idx >= trip.days[S.day].stops.length) S.idx = 0;
  document.title = trip.title;
  $('trip').value = tripId;
  status('');
  await loadDay(S.day, { keepIdx: true });
  checkSaved();
}

async function init() {
  trips = await (await fetch('data/trips.json')).json();
  voice.setLang(S.lang);
  $('trip').innerHTML = trips.map(t => `<option value="${esc(t.id)}">${esc(t.title)}</option>`).join('');
  $('trip').addEventListener('change', e => loadTrip(e.target.value).catch(err => status(err.message)));
  map = new StreetMap($('map'), {
    onTap: hit => {
      if (hit.type === 'stop') return selectStop(hit.index);
      if (hit.type === 'curio') return showCurio(hit.curio);
      goTo(hit.food);
    }
  });
  camera = new CameraView($('camera-view'), { scene: cameraScene, onPick: c => { camera.close(); showCurio(c); } });
  map.resize();
  await loadTrip(tripId);
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  $('install').hidden = standalone || !/iPhone|iPad/.test(navigator.userAgent);
  $('installClose').onclick = () => { $('install').hidden = true; };
  if ('serviceWorker' in navigator) {
    await navigator.serviceWorker.register('sw.js');
    navigator.serviceWorker.addEventListener('controllerchange', () => checkSaved());
    await navigator.serviceWorker.ready;
    navigator.storage?.persist?.();
  }
  await saveMaps();
}

init().catch(e => status(`No pude iniciar la guía: ${e.message}`));
