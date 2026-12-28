/* GeoAI Milano, step 9: what surrounds a site. MIT licence.
   Buildings: city survey 2020. Transport: timetable. Green areas, water,
   streets and railways: OpenStreetMap, from the tiles of the background map. */
'use strict';
const Around = (() => {
  const REACH = 250, BESIDE = 30, STREET = 25, PARK = 1000, FLOOR = 3.2, HOUR = 8;
  const PARKS = ['park', 'village_green', 'recreation_ground'];
  const el = id => document.getElementById(id);
  const none = {type: 'FeatureCollection', features: []};
  let map, readTile, site = null, job = 0, open = false;

  // ---- Geometry, in metres ----
  const n0 = n => Site.number(n);
  const toSegment = (p, a, b) => { const x = b[0] - a[0], y = b[1] - a[1], l = x * x + y * y, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / l)) : 0; return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y); };
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const meet = (a, b, c, d) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
  const gap = (a, b) => Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]));   // between two boxes

  function lineGap(a, b) {                // between two lines or rings
    let best = Infinity;
    for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) {
      if (meet(a[i - 1], a[i], b[j - 1], b[j])) return 0;
      best = Math.min(best, toSegment(a[i], b[j - 1], b[j]), toSegment(b[j], a[i - 1], a[i]), toSegment(a[0], b[j - 1], b[j]), toSegment(b[0], a[i - 1], a[i]));
    }
    return best;
  }
  const within = (p, poly) => Site.inside(p, poly[0]) && !poly.slice(1).some(h => Site.inside(p, h));
  const polyGap = (ring, poly) => within(ring[0], poly) || Site.inside(poly[0][0], ring) ? 0 : Math.min(...poly.map(r => lineGap(ring, r)));

  const lineGapSafe = (a, b) => Site.inside(a[0], b) || Site.inside(b[0], a) ? 0 : lineGap(a, b);

  function hull(points) {                 // anticlockwise, not closed
    const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = list => { const h = []; for (const q of list) { while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
    return [...half(p), ...half(p.reverse())];
  }
  function widen(h, r) {                  // everything within r metres of the hull
    const out = [], n = h.length, turn = i => { const a = h[(i + n) % n], b = h[(i + 1) % n]; return Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.PI / 2; };
    for (let i = 0; i < n; i++) {
      const from = turn(i - 1); let sweep = turn(i) - from;
      while (sweep < 0) sweep += 2 * Math.PI;
      const steps = Math.max(1, Math.ceil(sweep / 0.05));
      for (let k = 0; k <= steps; k++) { const t = from + sweep * k / steps; out.push([h[i][0] + r * Math.cos(t), h[i][1] + r * Math.sin(t)]); }
    }
    return [...out, out[0]];
  }

  // ---- Map tiles ----
  const lonAt = (x, n) => x / n * 360 - 180;
  const latAt = (y, n) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
  async function tilesNear(box, o, z, get, use) {
    const n = 2 ** z, a = Geo.fromUtm(box[0] + o[0], box[1] + o[1]), b = Geo.fromUtm(box[2] + o[0], box[3] + o[1]);
    const X = lon => Math.floor((lon + 180) / 360 * n), Y = lat => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n), jobs = [];
    for (let x = X(a[0]); x <= X(b[0]); x++) for (let y = Y(b[1]); y <= Y(a[1]); y++) jobs.push(get(z, x, y).then(data => {
      if (!data || !data.byteLength) return;
      const place = E => p => { const u = Geo.toUtm(lonAt(x + p[0] / E, n), latAt(y + p[1] / E, n)); return [u[0] - o[0], u[1] - o[1]]; };
      use(new Libs.VectorTile(new Libs.Pbf(new Uint8Array(data))).layers, place);
    }));
    await Promise.all(jobs);
  }
  const each = (layer, f) => { for (let i = 0; layer && i < layer.length; i++) f(layer.feature(i)); };
  const lines = f => f.loadGeometry().map(r => r.map(p => [p.x, p.y]));
  function polygons(rings) {              // outer rings turn one way, holes the other
    const out = [];
    for (const r of rings) if (Site.ringArea(r) > 0) out.push([r]); else if (out.length) out[out.length - 1].push(r);
    return out;
  }
  function trim(ring, E) {                // the part of a ring inside its own tile, so nothing counts twice
    for (const [k, v, s] of [[0, 0, 1], [0, E, -1], [1, 0, 1], [1, E, -1]]) {
      const out = [];
      ring.forEach((b, i) => {
        const a = ring[(i || ring.length) - 1], ia = (a[k] - v) * s >= 0, ib = (b[k] - v) * s >= 0;
        if (ia !== ib) { const t = (v - a[k]) / (b[k] - a[k]); out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]); }
        if (ib) out.push(b);
      });
      ring = out;
      if (!ring.length) break;
    }
    return ring;
  }
  function moments(rings) {               // area and centre, with the sign of the first ring
    let A = 0, x = 0, y = 0;
    for (const r of rings) if (r.length > 2) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const c = r[j][0] * r[i][1] - r[i][0] * r[j][1]; A += c / 2; x += (r[j][0] + r[i][0]) * c / 6; y += (r[j][1] + r[i][1]) * c / 6; }
    return [A, x, y];
  }

  // Half of the built area is lower than this height.
  function typical(list) {
    const s = [...list].sort((a, b) => a.top - b.top), half = s.reduce((t, u) => t + u.area, 0) / 2;
    let sum = 0;
    for (const u of s) { sum += u.area; if (sum >= half) return u.top; }
    return 0;
  }

  // ---- Measuring ----
  async function buildings(s, g) {
    const units = new Map(), skip = new Set(s.found.ids);
    // Look 150 m further, so that long buildings on the edge are read whole.
    await tilesNear([g.box[0] - 150, g.box[1] - 150, g.box[2] + 150, g.box[3] + 150], g.o, 15, async (z, x, y) => (await readTile({url: 'dbt://' + z + '/' + x + '/' + y})).data, (layers, place) => each(layers.dbt, f => {
      if (skip.has(f.id)) return;
      const go = place(f.extent), raw = lines(f), m = moments(raw.map(r => trim(r, f.extent).map(go)));
      const u = units.get(f.id) || {top: f.properties.top, m: [0, 0, 0], parts: []}, sign = Math.sign(m[0]) || 1;
      m.forEach((v, i) => { u.m[i] += v * sign; });
      u.parts.push(...raw.map(r => r.map(go)));
      units.set(f.id, u);
    }));
    // What a site cuts off is still a neighbour.
    for (const f of s.found.rest) {
      const u = {top: f.properties.top, m: [0, 0, 0], parts: []};
      for (const p of f.geometry.coordinates) { const r = p.map(q => q.map(c => { const v = Geo.toUtm(c[0], c[1]); return [v[0] - g.o[0], v[1] - g.o[1]]; })), m = moments(r), sign = Math.sign(m[0]) || 1; m.forEach((v, i) => { u.m[i] += v * sign; }); u.parts.push(...r); }
      units.set('rest' + f.id, u);
    }
    const near = [], beside = [];
    for (const u of units.values()) {
      u.area = u.m[0];
      if (u.area <= 0) continue;
      if (Site.inside([u.m[1] / u.area, u.m[2] / u.area], g.wide)) near.push(u);
      if (u.area > 10 && gap(Site.box(u.parts.flat()), g.site) <= BESIDE && u.parts.some(r => lineGap(g.ring, r) <= BESIDE)) beside.push(u);
    }
    const covered = near.reduce((t, u) => t + u.area, 0), tops = beside.map(u => u.top);
    return {count: near.length, cover: 100 * covered / g.land, height: typical(near), highest: Math.max(0, ...near.map(u => u.top)),
      beside: beside.length ? {units: beside, count: beside.length, height: typical(beside), low: Math.min(...tops), high: Math.max(...tops)} : null};
  }

  async function surroundings(g) {        // from the background map
    const key = Object.entries(map.getStyle().sources).find(([k, v]) => k !== 'dbt' && v.type === 'vector'), source = key && map.getSource(key[0]);
    if (!source || !source.tiles) return null;
    const green = [], parks = [], names = [], streets = new Map();
    let water = Infinity, rail = Infinity;
    const get = async (z, x, y) => { const r = await fetch(source.tiles[0].replace('{z}', z).replace('{x}', x).replace('{y}', y), {signal: AbortSignal.timeout(15000)}); if (r.status === 204 || r.status === 404) return null; if (!r.ok) throw new Error('Map tile ' + r.status); return r.arrayBuffer(); };
    const wideBox = [g.site[0] - PARK, g.site[1] - PARK, g.site[2] + PARK, g.site[3] + PARK];
    const snap = p => p.map(v => Math.round(v * 1000) / 1000);
    await tilesNear(wideBox, g.o, 14, get, (layers, place) => {
      each(layers.landcover, f => {
        const p = f.properties, park = PARKS.includes(p.subclass);
        if (p.class !== 'grass' && p.class !== 'wood') return;
        const go = place(f.extent);
        for (const poly of polygons(lines(f))) {
          const q = poly.map(r => r.map(c => snap(go(c)))), b = Site.box(q[0]);
          if (gap(b, g.box) === 0) green.push(q);
          if (park && gap(b, g.site) <= PARK) parks.push(q);
        }
      });
      each(layers.poi, f => { if (f.properties.subclass === 'park' && f.properties.name) names.push({name: f.properties.name, at: place(f.extent)(lines(f)[0][0])}); });
      each(layers.water, f => { if (f.properties.brunnel === 'tunnel' || f.properties.class === 'swimming_pool') return; const go = place(f.extent); for (const p of polygons(lines(f))) { const q = p.map(r => r.map(go)); if (gap(Site.box(q[0]), g.site) < Math.min(water, REACH)) water = Math.min(water, polyGap(g.ring, q)); } });
      each(layers.transportation, f => { if (f.type !== 2 || f.properties.class !== 'rail' || f.properties.brunnel === 'tunnel') return; const go = place(f.extent); for (const l of lines(f)) { const q = l.map(go); if (gap(Site.box(q), g.site) < Math.min(rail, REACH)) rail = Math.min(rail, lineGap(g.ring, q)); } });
      each(layers.transportation_name, f => {
        const name = f.properties.name;
        if (f.type !== 2 || !name || /rail|transit|ferry|aerialway/.test(f.properties.class)) return;
        const go = place(f.extent);
        for (const l of lines(f)) { const q = l.map(go); if (gap(Site.box(q), g.site) <= STREET) { const m = lineGap(g.ring, q); if (m <= STREET) streets.set(name, Math.min(m, streets.get(name) ?? Infinity)); } }
      });
    });
    let share = null, park = null;
    try {
      share = green.length ? 100 * Site.area(Libs.clip.intersection(Libs.clip.union(...green.map(p => [p])), g.around)) / g.land : 0;
      const whole = parks.length ? Libs.clip.union(...parks.map(p => [p])).filter(p => Site.area([p]) >= 2000) : [];
      for (const p of whole) {
        const far = polyGap(g.ring, p);
        if (far <= PARK && (!park || far < park.far)) park = {far, area: Site.area([p]), name: (names.find(n => within(n.at, p)) || {}).name};
      }
    } catch (e) { console.warn('Green areas not measured:', e.message); }
    return {green: share, park, water: water <= REACH ? water : null, rail: rail <= REACH ? rail : null, streets: [...streets].sort((a, b) => a[1] - b[1]).map(v => v[0])};
  }

  async function measure(s) {
    const o = s.utm[0], ring = s.utm.map(p => [p[0] - o[0], p[1] - o[1]]), h = hull(ring.slice(0, -1)), wide = widen(h, REACH);
    const land = Math.abs(Site.ringArea(wide)) - s.area, c = moments([ring]);
    const g = {o, ring, wide, land, around: [[wide, ring]], site: Site.box(ring), box: Site.box(wide)};
    const middle = Geo.fromUtm(c[1] / c[0] + o[0], c[2] / c[0] + o[1]);
    const safe = p => p.catch(e => { console.warn(e); return null; });
    const [built, trees, base, transport] = await Promise.all([buildings(s, g), safe(Trees.count([wide, ring], o)), safe(surroundings(g)), safe(Transport.near(middle, HOUR))]);
    const edge = wide.map(p => Geo.fromUtm(p[0] + o[0], p[1] + o[1])), area = window.DBT_META.area, polys = area.type === 'MultiPolygon' ? area.coordinates : [area.coordinates];
    return {zero: o, built, trees, base, transport, edge, land, outside: edge.some(p => !polys.some(q => within(p, q)))};
  }

  // Share of places in Milan with a lower value, to the nearest 5%.
  function rank(kind, v) {
    const q = window.CITY_SCALE[kind];
    let i = q.findIndex(x => x > v);
    if (i < 0) return 100;
    if (!i) return 0;
    return 5 * Math.round(i - 1 + (v - q[i - 1]) / (q[i] - q[i - 1]));
  }
  const than = r => r >= 95 ? 'among the highest in Milan' : r <= 5 ? 'among the lowest in Milan' : r >= 45 && r <= 55 ? 'about average for Milan' : r > 50 ? 'higher than ' + r + '% of places in Milan' : 'lower than ' + (100 - r) + '% of places in Milan';
  const third = (r, a, b, c) => r < 33 ? a : r < 67 ? b : c;
  const metres = m => m < 1 ? 'touches the site' : m < 100 ? n0(m) + ' m away' : n0(Math.round(m / 10) * 10) + ' m away';

  // ---- Panel ----
  function draw() {
    const a = open && site && site.around;
    el('around').hidden = !site;
    el('look').setAttribute('aria-pressed', !!a);
    el('aroundinfo').replaceChildren();
    const s = map.getSource('around');
    if (s) s.setData(a ? {type: 'Feature', properties: {}, geometry: {type: 'LineString', coordinates: a.edge}} : none);
    if (!a) return;
    const box = el('aroundinfo'), add = (tag, text, to) => { const e = document.createElement(tag); e.textContent = text; to.append(e); return e; };
    const {built: b, base, transport: t} = a, cover = rank('cover', b.cover), busy = t && rank('trips', t.trips);
    const compare = r => a.outside ? '' : than(r);        // the comparison needs the whole circle
    add('strong', [third(cover, 'Open', 'Medium density', 'Dense'), b.count ? (b.height < 12 ? 'low-rise' : b.height < 25 ? 'mid-rise' : 'high-rise') : '', t ? third(busy, 'few connections', 'average connections', 'well connected') : ''].filter(Boolean).join(', '), box);
    const dl = add('dl', '', box), row = (k, ...v) => { add('dt', k, dl); add('dd', v.filter(Boolean).join('\n'), dl); };
    const h = v => Site.number(v, v < 10 ? 1 : 0) + ' m';
    row('Next door', b.beside ? 'Typically ' + h(b.beside.height) + ', about ' + Math.max(1, Math.round(b.beside.height / FLOOR)) + ' floors' : 'No buildings within ' + BESIDE + ' m', b.beside && 'From ' + h(b.beside.low) + ' to ' + h(b.beside.high));
    if (b.count) row('Heights', 'Typically ' + h(b.height) + ', highest ' + h(b.highest), compare(rank('height', b.height)));
    row('Built-up', n0(b.cover) + '% of the land', compare(cover));
    if (a.trees) row('Public trees', n0(a.trees[0] - a.trees[1]) + ' around it, ' + n0(a.trees[1]) + ' on the site');
    if (base) {
      row('Green', base.green === null ? 'Could not be measured' : n0(base.green) + '% of the land');
      row('Nearest park', base.park ? (base.park.name || 'Unnamed park') + ', ' + metres(base.park.far) : 'None within 1 km');
      if (base.water !== null) row('Water', metres(base.water));
      if (base.rail !== null) row('Railway', metres(base.rail));
      if (base.streets.length) row('Streets', base.streets.slice(0, 6).join(', ') + (base.streets.length > 6 ? ' and ' + (base.streets.length - 6) + ' more' : ''));
    }
    if (t) {
      row('Metro', t.metro ? t.metro.name + ' (' + t.metro.lines.join(', ') + '), ' + metres(t.metro.far) : 'None within 1.5 km');
      if (t.tram.length) row('Trams', t.tram.join(', '));
      if (t.bus.length) row('Buses', t.bus.slice(0, 8).join(', ') + (t.bus.length > 8 ? ' and ' + (t.bus.length - 8) + ' more' : ''));
      row('Service', n0(t.trips) + ' trips, 8:00 to 9:00', compare(busy));
    }
    const missing = [!a.trees && 'the tree list', !base && 'the background map', !t && 'the timetable'].filter(Boolean);
    if (missing.length) add('p', 'Could not read ' + missing.join(' and ') + '. Click Look around twice to try again.', box, '').className = 'warn';
    if (a.outside) add('p', 'Part of this area is outside Milan. Buildings there are not counted, so there is no comparison.', box).className = 'warn';
    if (b.beside) { const u = add('button', 'Use the height next door', box); u.type = 'button'; u.onclick = () => { Create.floorsFor(b.beside.height); }; }
    const d = add('details', '', box); add('summary', 'How this is measured', d);
    add('p', 'Next door means within ' + BESIDE + ' m of the border. Heights, built-up and green cover ' + REACH + ' m around the site (dashed line), without the site itself. Lines and trips are those stopping within 500 m of its middle on a Wednesday. Distances are straight lines, not walks. Typical height: half of the built area is lower. Milan is compared at 5,000 random buildings. Buildings are from 2020; public trees are from the city list of March 2026; parks, streets, water and railways are from OpenStreetMap.', d);
  }

  // Measure once, for the panel or for the design suggestions.
  async function ensure(s) { if (!s.around) s.around = await measure(s); return s.around; }

  async function look() {
    if (open && site.around) { open = false; if (!site.around.trees || !site.around.base || !site.around.transport) site.around = null; draw(); return; }
    open = true;
    if (!site.around) {
      const mine = ++job, s = site;
      el('look').disabled = true; el('aroundhint').textContent = 'Measuring…'; el('aroundhint').className = '';
      try { await ensure(s); if (mine !== job) return; el('aroundhint').textContent = ''; }
      catch (e) { console.error(e); if (mine !== job) return; open = false; el('aroundhint').textContent = 'The surroundings could not be measured. Check the connection and try again.'; el('aroundhint').className = 'problem'; }
      el('look').disabled = false;
    }
    draw();
  }

  function refresh(s) {                   // called when the site changes
    if (s === site) return;
    job++; site = s; open = !!(s && s.around && open);
    el('look').disabled = false; el('aroundhint').textContent = '';
    draw();
  }

  function start(m, tile, label) {
    map = m; readTile = tile;
    map.addSource('around', {type: 'geojson', data: none});
    map.addLayer({id: 'around', type: 'line', source: 'around', paint: {'line-color': '#2a2622', 'line-width': 2, 'line-dasharray': [3, 2]}}, label);
    el('look').onclick = look;
  }
  const city = async (z, x, y) => (await readTile({url: 'dbt://' + z + '/' + x + '/' + y})).data;
  return {start, refresh, ensure, tiles: tilesNear, polygons, city, gap: lineGapSafe, get: () => site && site.around};
})();
