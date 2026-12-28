/* GeoAI Milano, step 4: draw a site, measure it, and hide what stands on it.
   MIT licence. All measuring is done in metres, in UTM 32N (EPSG:7791). */
'use strict';
const Site = (() => {
  const RED = '#b3202c', LARGEST = 1e6, SMALLEST = 10, Z = 15;
  const el = id => document.getElementById(id);
  const none = {type: 'FeatureCollection', features: []};
  let map, draw, readTile, onChange, site = null, before = null, mode = 'idle', tilted = false, job = 0;
  let sites = [];                         // every site with objects on it, and the current one

  // ---- Measuring ----
  const ringArea = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[0][0]) * (r[i][1] - r[0][1]) - (r[i][0] - r[0][0]) * (r[j][1] - r[0][1]); return s / 2; };
  const area = polys => polys.reduce((sum, p) => sum + p.reduce((a, r, i) => a + (i ? -1 : 1) * Math.abs(ringArea(r)), 0), 0);
  const box = pts => pts.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
  const number = (n, d = 0) => n.toLocaleString('en', {minimumFractionDigits: d, maximumFractionDigits: d});
  const size = m2 => number(m2, m2 < 1000 ? 1 : 0) + ' m²';

  function measure(ring) {
    const utm = ring.map(p => Geo.toUtm(p[0], p[1]));
    let edge = 0;
    for (let i = 1; i < utm.length; i++) edge += Math.hypot(utm[i][0] - utm[i - 1][0], utm[i][1] - utm[i - 1][1]);
    return {ring, utm, area: Math.abs(ringArea(utm)), edge};
  }

  // ---- Which city buildings stand inside the border ----
  function inside(p, ring) {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
    }
    return hit;
  }

  function edgeMeets(a, b, r) {           // does segment a-b touch rectangle r?
    let t0 = 0, t1 = 1;
    const d = [b[0] - a[0], b[1] - a[1]];
    for (const [p, q] of [[-d[0], a[0] - r[0]], [d[0], r[2] - a[0]], [-d[1], a[1] - r[1]], [d[1], r[3] - a[1]]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
    return true;
  }

  const tileX = lon => (lon + 180) / 360 * 2 ** Z;
  const tileY = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** Z;

  async function buildingsIn(s) {
    const o = s.utm[0], local = s.utm.map(p => [p[0] - o[0], p[1] - o[1]]), sbox = box(local);
    const lb = box(s.ring), units = new Map(), tiles = new Map();

    async function open(x, y) {
      const key = x + '/' + y;
      if (!tiles.has(key)) {
        const {data} = await readTile({url: 'dbt://' + Z + '/' + key});
        tiles.set(key, data.byteLength ? new Libs.VectorTile(new Libs.Pbf(new Uint8Array(data))).layers.dbt : null);
      }
      return tiles.get(key);
    }
    function piece(f, x, y) {
      const E = f.extent, polys = [];
      for (const r of f.loadGeometry()) {
        const ring = r.map(p => {
          const lon = (x + p.x / E) / 2 ** Z * 360 - 180;
          const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + p.y / E) / 2 ** Z))) * 180 / Math.PI;
          const u = Geo.toUtm(lon, lat);
          return [u[0] - o[0], u[1] - o[1]];
        });
        // In a tile, outer rings turn one way and holes the other.
        if (ringArea(r.map(p => [p.x, p.y])) > 0) polys.push([ring]); else if (polys.length) polys[polys.length - 1].push(ring);
      }
      return polys;
    }

    const x0 = Math.floor(tileX(lb[0])), x1 = Math.floor(tileX(lb[2])), y0 = Math.floor(tileY(lb[3])), y1 = Math.floor(tileY(lb[1]));
    const wide = new Set();
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const layer = await open(x, y);
      for (let i = 0; layer && i < layer.length; i++) {
        const f = layer.feature(i), polys = piece(f, x, y), b = box(polys.flat(2));
        if (b[0] > sbox[2] || b[2] < sbox[0] || b[1] > sbox[3] || b[3] < sbox[1]) continue;
        const crossed = local.some((p, k) => k && edgeMeets(local[k - 1], p, b));
        if (!crossed && !inside([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], local)) continue;
        const u = units.get(f.id) || {p: {...f.properties}, parts: [], crossed: false, tiles: new Set()};
        u.parts.push(...polys); u.crossed = u.crossed || crossed; u.tiles.add(x + '/' + y);
        units.set(f.id, u);
        const g = f.bbox();
        if (g[0] <= 0 || g[1] <= 0 || g[2] >= f.extent || g[3] >= f.extent) wide.add(f.id);
      }
    }
    // Large units continue in the next tile: fetch the rest of them.
    if (wide.size) for (let x = x0 - 1; x <= x1 + 1; x++) for (let y = y0 - 1; y <= y1 + 1; y++) {
      const layer = await open(x, y);
      for (let i = 0; layer && i < layer.length; i++) {
        const f = layer.feature(i), u = wide.has(f.id) && units.get(f.id);
        if (u && !u.tiles.has(x + '/' + y)) { u.parts.push(...piece(f, x, y)); u.tiles.add(x + '/' + y); u.crossed = true; }
      }
    }

    const ids = [], rest = [], sitePoly = [local];
    let covered = 0, cut = 0, top = 0;
    for (const [id, u] of units) {
      const whole = u.tiles.size > 1 ? Libs.clip.union(...u.parts.map(p => [p])) : u.parts;
      const full = area(whole);
      let within = full, left = [];
      if (u.crossed) {
        within = area(Libs.clip.intersection(whole, sitePoly));
        // Tiles are exact to about 5 cm. Do not count a neighbour that only touches.
        const b = box(whole.flat(2)), reach = Math.hypot(b[2] - b[0], b[3] - b[1]);
        if (within < 0.5 * full && within < 0.5 + 0.15 * reach) continue;
        if (full - within > 0.5 + 0.1 * reach) left = Libs.clip.difference(whole, sitePoly).filter(p => area([p]) > 0.5);
      }
      ids.push(id);
      covered += within;
      top = Math.max(top, u.p.top);
      if (left.length) {
        cut++;
        rest.push({type: 'Feature', id, properties: u.p, geometry: {type: 'MultiPolygon', coordinates: left.map(p => p.map(r => r.map(q => Geo.fromUtm(q[0] + o[0], q[1] + o[1]))))}});
      }
    }
    return {ids, cut, covered, top, rest};
  }

  // ---- Panel ----
  const hint = (text, problem) => { el('sitehint').textContent = text; el('sitehint').classList.toggle('problem', !!problem); };

  function refresh() {
    const busy = mode === 'drawing', editing = mode === 'editing';
    document.body.classList.toggle('drawing', busy || editing);
    el('newsite').hidden = busy || !!site;
    el('stopdraw').hidden = !busy;
    el('siteinfo').hidden = !site || busy;
    el('editsite').textContent = editing ? 'Done' : 'Move corners';
    el('hideinside').disabled = editing || !(site && site.found && site.found.ids.length);
    el('hideinside').setAttribute('aria-pressed', !!(site && site.hidden));
    const used = !!site && Create.on(site).length > 0;
    el('editsite').disabled = used;
    el('editsite').title = used ? 'Remove the objects on this site first' : '';
    el('anothersite').hidden = !used;
    Create.refresh(mode === 'idle' && site && site.found ? site : null);
    Around.refresh(mode === 'idle' && site && site.found ? site : null);
    Cafe.refresh(mode === 'idle' && site && site.found ? site : null);
    Report.refresh(mode === 'idle' && site && site.found && Create.on(site).length ? site : null);
    SunHours.refresh(mode === 'idle' && site && site.found ? site : null);
    el('design').hidden = !(mode === 'idle' && site && site.found);
    Design.refresh(mode === 'idle' && site && site.found ? site : null);
    if (!site) return;
    el('sitearea').textContent = size(site.area);
    const f = site.found, lines = ['Border ' + number(site.edge, 1) + ' m, ' + (site.ring.length - 1) + ' corners'];
    if (editing) lines.push('');
    else if (!f) lines.push('Checking the buildings inside…');
    else if (!f.ids.length) lines.push('No surveyed buildings inside');
    else lines.push(number(f.ids.length) + ' building unit' + (f.ids.length > 1 ? 's' : '') + ' inside, covering ' + size(f.covered) + ' (' + number(100 * f.covered / site.area) + '%), up to ' + number(f.top, 1) + ' m high' + (f.cut ? '. ' + number(f.cut) + ' cross the border.' : ''));
    el('sitefacts').textContent = lines.join('\n');
  }

  function paint() {
    const seen = sites.filter(s => s !== site || mode !== 'editing');
    map.getSource('site').setData({type: 'FeatureCollection', features: seen.map(s => ({type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [s.ring]}}))});
    const ids = new Set(), rest = new Map();
    for (const s of seen) if (s.hidden && s.found) {
      const left = new Map(s.found.rest.map(f => [f.id, f]));
      for (const id of s.found.ids) {
        let f = left.get(id);
        if (ids.has(id)) {               // cut by two sites: keep what both leave
          const old = rest.get(id), both = old && f ? Libs.clip.intersection(old.geometry.coordinates, f.geometry.coordinates) : [];
          f = both.length ? {...f, geometry: {type: 'MultiPolygon', coordinates: both}} : null;
        }
        ids.add(id);
        if (f) rest.set(id, f); else rest.delete(id);
      }
    }
    map.setFilter('dbt', ids.size ? ['match', ['id'], [...ids], false, true] : null);
    map.getSource('cut').setData({type: 'FeatureCollection', features: [...rest.values()]});
    City.hide(ids, [...rest.values()]);
    onChange(); Work.touch();
  }

  async function check() {
    const mine = ++job, s = site;
    refresh(); paint();
    try {
      const [found, trees] = await Promise.all([buildingsIn(s), Trees.inside(s.utm).catch(e => { console.warn(e); return null; })]);
      if (mine !== job) return;
      s.found = found; s.trees = trees;
      if (!found.ids.length) s.hidden = false;
    } catch (e) {
      console.error(e);
      if (mine === job) hint('The buildings inside could not be checked. Check the connection and move a corner to try again.', true);
      return;
    }
    refresh(); paint();
  }

  function problem(m) {
    const [w, s, e, n] = window.DBT_META.bounds;
    if (m.ring.some(p => p[0] < w || p[0] > e || p[1] < s || p[1] > n)) return 'The border goes outside Milan. Draw it inside the city.';
    if (m.area < SMALLEST) return 'That site is under ' + SMALLEST + ' m². Draw a larger one.';
    if (m.area > LARGEST) return 'That site is over 1 km². Draw a smaller one.';
    return '';
  }

  // ---- Drawing ----
  const current = () => draw.getSnapshot().find(f => f.geometry.type === 'Polygon');
  function flat(on) {
    if (on) { tilted = map.getPitch() > 5; map.easeTo({pitch: 0, duration: 500}); }
    else if (tilted) map.easeTo({pitch: 55, duration: 700});
  }

  // Leave the current site: it stays on the map only if something stands on it.
  function leave() {
    job++; stop();
    if (site && !Create.on(site).length) sites = sites.filter(s => s !== site);
    site = null; hint('');
  }

  function begin(tool) {
    leave();
    mode = 'drawing';
    flat(true);
    draw.start(); draw.setMode(tool);
    hint(tool === 'polygon' ? 'Click each corner. To finish, click the last corner again or press Enter.' : 'Click the two ends of one side, then click again to set the width.');
    el('drawnarea').textContent = '';
    refresh(); paint();
  }

  function stop() {
    if (draw.enabled) { draw.clear(); draw.stop(); }
    mode = 'idle';
    map.getCanvas().style.cursor = '';
  }

  function finish() {
    const f = current();
    if (!f) return;
    const m = measure(f.geometry.coordinates[0]), bad = problem(m);
    stop(); flat(false);
    if (bad) { site = null; hint(bad, true); refresh(); paint(); return; }
    site = m; sites.push(m); hint('');
    check();
  }

  function edit() {
    if (mode === 'editing') {
      const f = current(), m = f && measure(f.geometry.coordinates[0]), bad = m ? problem(m) : 'The border was lost. Draw it again.';
      if (bad) { hint(bad, true); return; }
      stop(); flat(false);
      m.hidden = site.hidden;
      sites = sites.map(s => s === before ? m : s); site = m; hint('');
      check();
      return;
    }
    job++;
    mode = 'editing'; before = site;
    flat(true);
    draw.start(); draw.setMode('select');
    const ring = site.ring.map(p => p.map(v => +v.toFixed(9)));
    const [r] = draw.addFeatures([{type: 'Feature', properties: {mode: 'polygon'}, geometry: {type: 'Polygon', coordinates: [ring]}}]);
    if (!r || !r.valid) { stop(); flat(false); hint('This border cannot be edited. Delete it and draw again.', true); refresh(); paint(); return; }
    draw.selectFeature(r.id);
    hint('Drag a corner to move it, or a small dot to add one. Right-click a corner to remove it.');
    refresh(); paint();
  }

  function remove() {
    job++;
    stop();
    if (site) { Create.removeFrom(site); sites = sites.filter(s => s !== site); }
    site = null;
    hint(''); refresh(); paint();
  }

  // Put saved sites back. A site that was measured before is used again.
  async function restore(list, at) {
    const mine = ++job, made = list.map(q => Object.assign(q.old || measure(q.ring), {hidden: q.hidden}));
    let failed = false;
    stop(); hint('');
    await Promise.all(made.filter(s => !s.found).map(async s => {
      try { [s.found, s.trees] = await Promise.all([buildingsIn(s), Trees.inside(s.utm).catch(e => { console.warn(e); return null; })]); } catch (e) { console.error(e); failed = true; }
    }));
    if (mine !== job) return null;
    sites = made; site = made[at] || null;
    if (failed) hint('The buildings inside could not be checked. Check the connection and reload the page.', true);
    return made;
  }

  function open(s) {
    if (s === site || mode !== 'idle') return;
    leave(); site = s; refresh(); paint();
  }

  function copy() {
    const text = "area(geom_from_wkt('POLYGON((" + site.utm.map(p => p[0].toFixed(3) + ' ' + p[1].toFixed(3)).join(', ') + "))'))";
    navigator.clipboard.writeText(text).then(
      () => hint('Copied. In QGIS, paste it into any expression box (EPSG:7791) to see the same area.'),
      () => hint('The browser did not allow copying.', true));
  }

  function start(m, tile, label, colour, credit, changed) {
    map = m; readTile = tile; onChange = changed;
    map.addSource('site', {type: 'geojson', data: none, attribution: credit});
    map.addSource('cut', {type: 'geojson', data: none, maxzoom: 17});
    map.addLayer({id: 'site-fill', type: 'fill', source: 'site', paint: {'fill-color': RED, 'fill-opacity': 0.16}}, 'dbt');
    map.addLayer({id: 'site-line', type: 'line', source: 'site', paint: {'line-color': RED, 'line-width': 3}}, 'dbt');
    map.addLayer({id: 'cut', type: 'fill-extrusion', source: 'cut', paint: {'fill-extrusion-color': colour, 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-base': ['get', 'b']}}, label);
    // The same border, faint, on top of the buildings that stand in front of it.
    map.addLayer({id: 'site-over', type: 'line', source: 'site', paint: {'line-color': RED, 'line-width': 2, 'line-opacity': 0.45}}, label);

    const look = {fillColor: RED, fillOpacity: 0.16, outlineColor: RED, outlineWidth: 3, closingPointColor: RED, closingPointWidth: 6, closingPointOutlineColor: '#ffffff', closingPointOutlineWidth: 2};
    const valid = f => Libs.ValidateNotSelfIntersecting(f);
    draw = new Libs.TerraDraw({
      adapter: new Libs.TerraDrawMapLibreGLAdapter({map, coordinatePrecision: 9}),
      modes: [
        new Libs.TerraDrawPolygonMode({styles: look, validation: valid, keyEvents: {cancel: null, finish: 'Enter'}}),
        new Libs.TerraDrawAngledRectangleMode({styles: look, keyEvents: {cancel: null, finish: 'Enter'}}),
        new Libs.TerraDrawSelectMode({
          allowManualDeselection: false, pointerDistance: 20,
          keyEvents: {deselect: null, delete: null, rotate: null, scale: null},
          flags: {polygon: {feature: {validation: valid, draggable: false, coordinates: {midpoints: {draggable: true}, draggable: true, deletable: true}}}},
          styles: {selectedPolygonColor: RED, selectedPolygonFillOpacity: 0.16, selectedPolygonOutlineColor: RED, selectedPolygonOutlineWidth: 3,
            selectionPointColor: '#ffffff', selectionPointOutlineColor: RED, selectionPointOutlineWidth: 3, selectionPointWidth: 6,
            midPointColor: RED, midPointOutlineColor: '#ffffff', midPointOutlineWidth: 1, midPointWidth: 4},
        }),
      ],
    });
    draw.on('finish', () => { if (mode === 'drawing') setTimeout(finish); });
    draw.on('change', () => {
      const f = mode !== 'idle' && current();
      if (!f || f.geometry.coordinates[0].length < 4) return;
      const now = measure(f.geometry.coordinates[0]);
      if (mode === 'editing') { el('sitearea').textContent = size(now.area); el('sitefacts').textContent = 'Border ' + number(now.edge, 1) + ' m, ' + (now.ring.length - 1) + ' corners'; } else el('drawnarea').textContent = 'Now ' + size(now.area);
    });

    el('drawborder').onclick = () => begin('polygon');
    el('drawrect').onclick = () => begin('angled-rectangle');
    el('canceldraw').onclick = () => { flat(false); remove(); };
    el('editsite').onclick = edit;
    el('deletesite').onclick = () => { if (mode === 'editing') flat(false); remove(); };
    el('hideinside').onclick = () => { site.hidden = !site.hidden; refresh(); paint(); };
    el('anothersite').onclick = () => { leave(); refresh(); paint(); };
    el('copysite').onclick = copy;
    addEventListener('keydown', e => { if (e.key === 'Escape' && mode === 'drawing') { flat(false); remove(); } });
    el('drawborder').disabled = el('drawrect').disabled = false;
    refresh();
  }
  return {start, open, area, ringArea, edgeMeets, inside, box, size, number, refresh: () => { sites = sites.filter(s => s === site || Create.on(s).length); refresh(); paint(); },
    clear: s => { if (s.found && s.found.ids.length) s.hidden = true; },
    busy: () => mode !== 'idle', get: () => site, all: () => ({sites, now: sites.indexOf(site)}), restore,
    problem: ring => { const f = {type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [ring]}}; return problem(measure(ring)) || (Libs.ValidateNotSelfIntersecting(f).valid ? '' : 'A border in this file crosses itself.'); }};
})();
