/* GeoAI Milano, all of Milan in 3D. MIT licence. */
'use strict';
const BASE = 'https://tiles.openfreemap.org/styles/liberty';
const CREDIT = 'Buildings: <a href="https://dati.comune.milano.it/dataset/6c60b571-5143-4a1b-a125-23b062da474a" target="_blank" rel="noopener">Comune di Milano, DBT 2020</a>, trees: <a href="https://dati.comune.milano.it/dataset/ds2484_infogeo_alberi_localizzazione" target="_blank" rel="noopener">Comune di Milano, 2026</a>, adapted';
const PLACES = {
  duomo: {center: [9.1905, 45.4636], zoom: 16.1, pitch: 60, bearing: 35},
  velasca: {center: [9.1908, 45.4602], zoom: 16.6, pitch: 62, bearing: -25},
  castello: {center: [9.1800, 45.4702], zoom: 15.8, pitch: 58, bearing: -45},
  porta: {center: [9.1905, 45.4835], zoom: 15.6, pitch: 62, bearing: 20},
  centrale: {center: [9.2035, 45.4845], zoom: 15.8, pitch: 60, bearing: 30},
  citylife: {center: [9.1560, 45.4770], zoom: 15.7, pitch: 62, bearing: -20},
  area: {center: [9.18, 45.468], zoom: 11.9, pitch: 40, bearing: 0},
};
const TYPES = {'01': 'Stands on the ground', '02': 'Overhang', '03': 'Above a portico', '04': 'Above a passage', '05': 'Raised part'};
const $ = id => document.getElementById(id);
const say = (text, problem) => { $('status').textContent = text; $('status').classList.toggle('problem', !!problem); };
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let selected = null, map;

addEventListener('error', e => { if (e.message) say('Something failed: ' + e.message, true); });

// Every city tile is a small script file, so the map also works by
// double-clicking index.html. Each file is loaded when it is needed.
const cache = new Map();
const waiting = {};
window.dbtPack = (name, text) => waiting[name] && waiting[name](text);
const known = new Set(window.DBT_META ? window.DBT_META.tiles : []);

function loadTile(name) {
  let p = cache.get(name);
  if (!p) {
    p = new Promise((resolve, reject) => {
      waiting[name] = resolve;
      const tag = document.createElement('script');
      tag.src = 'data/city/' + name + '.js';
      tag.onerror = () => { tag.remove(); reject(new Error('A building file did not load: ' + tag.src)); };
      tag.onload = () => tag.remove();
      document.head.append(tag);
    }).then(text => {
      delete waiting[name];
      const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0));
      return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    });
    p.catch(() => cache.delete(name));   // allow another try later
  }
  cache.delete(name); cache.set(name, p);  // the latest used last
  if (cache.size > 80) cache.delete(cache.keys().next().value);
  return p;
}

async function cityTile({url}) {
  const name = url.replace('dbt://', '').replaceAll('/', '_');
  return {data: known.has(name) ? (await loadTile(name)).slice(0) : new ArrayBuffer(0)};
}

async function readBase() {
  try {
    const r = await fetch(BASE, {signal: AbortSignal.timeout(10000)});
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } catch (e) { console.warn('Base map unavailable:', e.message); return null; }
}

function officialColour(highlight) {
  const byHeight = ['interpolate', ['linear'], ['get', 'top'], 4, '#f2dcae', 25, '#e3b04b', 70, '#bd7f22'];
  const normal = highlight ? ['case', ['==', ['get', 'c'], 1], '#6a3fa0', byHeight] : byHeight;
  return ['case', ['boolean', ['feature-state', 'selected'], false], '#b3202c', normal];
}

function addLayers(base, yellow) {
  if (base) {
    // One-way arrows show through the roofs.
    base.layers.filter(l => /one_?way/i.test(l.id)).forEach(l => map.getLayer(l.id) && map.removeLayer(l.id));
    // Shops, bins and similar icons hide the map: keep only public transport.
    base.layers.filter(l => l['source-layer'] === 'poi' && !/transit/.test(l.id)).forEach(l => map.getLayer(l.id) && map.removeLayer(l.id));
  }
  // Look for the first label only after removing layers: buildings go below it.
  const label = map.getStyle().layers.find(l => l.type === 'symbol'), before = label && label.id;
  if (base) {
    // OpenStreetMap buildings are drawn only outside the city survey area.
    const old = base.layers.filter(l => l['source-layer'] === 'building');
    old.forEach(l => map.getLayer(l.id) && map.removeLayer(l.id));
    if (old.length) {
      map.addLayer({id: 'osm-buildings', type: 'fill-extrusion', source: old[0].source, 'source-layer': 'building', minzoom: 13,
        filter: ['all', ['!=', ['get', 'hide_3d'], true], ['>', ['distance', window.DBT_META.area], 0]],
        paint: {'fill-extrusion-color': '#b9bfc4',
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 5],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0]}}, before);
      $('osmkey').hidden = false;
    }
  } else {
    map.addSource('ground', {type: 'geojson', data: window.DBT_META.area});
    map.addLayer({id: 'ground', type: 'fill', source: 'ground', paint: {'fill-color': '#f7f6f2'}});
  }
  map.addSource('dbt', {type: 'vector', tiles: ['dbt://{z}/{x}/{y}'], minzoom: 11, maxzoom: 15, bounds: window.DBT_META.bounds, attribution: CREDIT});
  map.addLayer({id: 'dbt', type: 'fill-extrusion', source: 'dbt', 'source-layer': 'dbt', layout: {visibility: yellow ? 'visible' : 'none'}, paint: {
    'fill-extrusion-color': officialColour(false),
    'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-base': ['get', 'b']}}, before);
  return before;
}

const mark = (f, on) => { if (f.source === 'tree') { Trees.select(on ? f.id : null); return; } if (f.source !== 'mine') City.select(on ? f.id : null); return paintMark(f, on); };
const paintMark = (f, on) => f.source === 'mine' ? Scene.select(on ? f.id : null) : f.source === 'city' ? null : map.setFeatureState(f.source === 'dbt' ? {source: 'dbt', sourceLayer: 'dbt', id: f.id} : {source: f.source, id: f.id}, {selected: on});
function show(f) {
  Create.still();
  Cafe.clear();
  if (selected) mark(selected, false);
  selected = f ? {id: f.id, source: f.source} : null;
  const box = $('info');
  box.replaceChildren();
  const add = (tag, text, parent = box, cls) => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; parent.append(e); return e; };
  if (!f) { add('p', 'Click a building to see its measurements.'); return; }
  mark(selected, true);
  if (f.source === 'mine') { Create.describe(f.id, box); return; }
  if (f.source === 'tree') {
    const p = f.properties;
    add('strong', p.name);
    const dl = add('dl', '');
    [['Species', p.latin], ['Height', p.h.toFixed(1) + ' m' + (p.guess ? ', estimated' : '')], ['Crown', p.d.toFixed(1) + ' m wide' + (p.guess ? ', estimated' : '')], ['City ID', 'Tree ' + f.id]].forEach(([a, b]) => { add('dt', a, dl); add('dd', b, dl); });
    add('p', p.guess ? 'A size is missing or impossible in the city list. It was estimated from similar trees.' : 'From the city tree list, 31 March 2026. The recorded size can be some years old.');
    return;
  }
  const p = f.properties, m = n => Number(n).toFixed(1) + ' m';
  add('strong', m(p.h) + ' high');
  if (Duomo.IDS.includes(f.id)) add('p', 'This is one of ' + Duomo.IDS.length + ' surveyed parts of the Duomo. The Madonnina stands at 108.5 m.');
  const dl = add('dl', '');
  const rows = [['Type', TYPES[p.t] || 'Code ' + p.t]];
  if (p.b > 0) rows.push(['From, to', m(p.b) + ' to ' + m(p.top) + ' above ground']);
  rows.push(['Footprint', Math.round(p.a).toLocaleString('en') + ' m²'], ['City ID', 'UN_VOL_' + f.id]);
  rows.forEach(([a, b]) => { add('dt', a, dl); add('dd', b, dl); });
  if (p.c) add('p', 'Uncertain: the height field in the city file disagrees by more than 1 m. This height comes from the surveyed roof and base.', box, 'warn');
}

// The licences of the map and the city data ask for these credits. They stay
// one small link, and open when clicked.
class Sources {
  onAdd() {
    const box = this.box = document.createElement('details');
    box.className = 'maplibregl-ctrl sources';
    box.innerHTML = '<summary>© OpenStreetMap, sources</summary><p>Map: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a>, data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a></p><p>' + CREDIT + '</p><p>Timetable: <a href="https://dati.comune.milano.it/dataset/ds929-orari-del-trasporto-pubblico-locale-nel-comune-di-milano-in-formato-gtfs" target="_blank" rel="noopener">AMAT / ATM, Comune di Milano</a>, adapted</p><p>Night lights: <a href="https://www.earthdata.nasa.gov/data/projects/black-marble" target="_blank" rel="noopener">NASA Black Marble</a> 2016, via NASA GIBS</p>';
    return box;
  }
  onRemove() { this.box.remove(); }
}

// Realistic buildings, or the yellow survey view, whose colours show heights.
async function realistic(yes) {
  try { await City.show(yes); } catch (e) { console.error(e); say('The realistic view did not load. Showing the survey view.', true); return; }
  if (yes && $('uncertain').checked) { $('uncertain').checked = false; $('uncertain').onchange({target: $('uncertain')}); }
  $('real').setAttribute('aria-pressed', yes);
  $('realnote').hidden = !yes; $('surveykey').hidden = yes;
  $('treebutton').disabled = !yes;
  await green(yes && wanted);
}

// The public trees, shown in the realistic view.
let wanted = true;
async function green(yes) {
  try { await Trees.show(yes); } catch (e) { console.error(e); yes = false; say('The trees did not load. Check the connection and try again.', true); }
  $('treebutton').setAttribute('aria-pressed', yes);
  $('treenote').hidden = !yes;
}

// Start on the buildings in view while the background map is still on its way.
function early() {
  const h = location.hash.slice(1).split('/').map(Number), at = h.length > 2 && h.every(isFinite) ? {zoom: h[0], center: [h[2], h[1]]} : PLACES.duomo, z = Math.max(11, Math.min(15, Math.floor(at.zoom))), n = 2 ** z;
  const x = Math.floor((at.center[0] + 180) / 360 * n), y = Math.floor((1 - Math.asinh(Math.tan(at.center[1] * Math.PI / 180)) / Math.PI) / 2 * n), name = z + '_' + x + '_' + y;
  if (known.has(name)) loadTile(name).catch(() => {});
  City.load().catch(() => {}); Trees.load().catch(() => {});
}

async function start() {
  const meta = window.DBT_META, light = matchMedia('(max-width: 600px)').matches;      // phones start with the lighter view
  if (!meta) { say('The data folder is missing. Extract the whole ZIP before opening index.html.', true); return; }
  $('uncertainlabel').textContent = 'Highlight ' + meta.uncertain.toLocaleString('en') + ' uncertain heights';
  if (!light) early();
  const base = await readBase();
  const plain = {version: 8, sources: {}, layers: [{id: 'bg', type: 'background', paint: {'background-color': '#dfe3e3'}}]};
  try {
    maplibregl.addProtocol('dbt', cityTile);
    map = new maplibregl.Map({container: 'map', style: base || plain, ...PLACES.duomo, minZoom: 10.5, maxPitch: 70, hash: true, maxTileCacheSize: 30, attributionControl: false});
  } catch (e) { say('This browser cannot show 3D maps. Turn on hardware acceleration or try another browser.', true); console.error(e); return; }
  window.map = map;
  map.addControl(new maplibregl.NavigationControl({visualizePitch: true}));
  map.addControl(new Sources(), 'bottom-right');
  map.addControl(new maplibregl.ScaleControl({unit: 'metric'}), 'bottom-right');
  map.on('error', e => { console.warn(e.error); if (e.sourceId === 'dbt') say('Some buildings did not load. Check the connection and move the map to try again.', true); else if (base && e.sourceId) say('Part of the background map did not load. The buildings are not affected.', true); });
  map.once('style.load', () => {
    const before = addLayers(base, light);
    if (!map.getLayer('dbt')) { say('The buildings could not be shown. Please reload the page.', true); return; }
    say(base ? meta.units.toLocaleString('en') + ' building units from the city survey' : 'Background map unavailable. Showing the survey buildings only.', !base);
    map.on('click', async e => { if (Site.busy() || Create.moving()) return; show(null); if (Transport.click(e, $('info'))) { $('info').scrollIntoView({block: 'nearest'}); return; } const hit = City.on() ? await City.pick(e.point) : null, f = City.on() && hit !== 'mine' ? hit : map.queryRenderedFeatures(e.point, {layers: City.on() ? ['mine'] : ['mine', 'dbt', 'cut']})[0]; if (f && f.source === 'mine') Create.open(f.id); show(f); if (f && f.source !== 'mine' && f.source !== 'tree') SunHours.describe(f.id, $('info')); if (!f || f.source !== 'mine') Cafe.describe([e.lngLat.lng, e.lngLat.lat], $('info'), !!f); if (f || Cafe.on()) $('info').scrollIntoView({block: 'nearest'}); });
    ['dbt', 'mine'].forEach(l => map.on('mouseenter', l, () => { if (!Site.busy()) map.getCanvas().style.cursor = 'pointer'; }));
    ['dbt', 'mine'].forEach(l => map.on('mouseleave', l, () => { if (!Site.busy()) map.getCanvas().style.cursor = ''; }));
    Search.start(map);
    City.start(map, cityTile, before);
    Transport.start(map, before, say, () => show(null));
    Light.start(map);
    Picture.start(map);
    Create.start(map, before);
    Design.start();
    Around.start(map, cityTile, before);
    Cafe.start(map, before, say);
    SunHours.start(map);
    Report.start(map);
    Site.start(map, cityTile, before, officialColour(false), CREDIT, () => { Transport.drop(); show(null); });
    Work.start();
    $('real').disabled = false;
    $('treebutton').onclick = () => { wanted = !Trees.on(); show(null); green(wanted); };
    $('real').onclick = () => realistic(!City.on());
    if (!light) realistic(true);
    $('uncertain').onchange = async e => { if (e.target.checked) await realistic(false); ['dbt', 'cut'].forEach(l => map.setPaintProperty(l, 'fill-extrusion-color', officialColour(e.target.checked))); };
  });
  map.on('pitchend', () => $('tilt').setAttribute('aria-pressed', map.getPitch() > 5));
  $('tilt').setAttribute('aria-pressed', map.getPitch() > 5);
  $('tilt').onclick = () => map.easeTo({pitch: map.getPitch() > 5 ? 0 : 60, duration: calm ? 0 : 700});
  $('places').onclick = e => {
    const place = PLACES[e.target.dataset.place];
    if (place) calm ? map.jumpTo(place) : map.flyTo({...place, duration: 1800});
  };
}
start();
