/* GeoAI Milano, put a building, park or warehouse on a site.
   MIT licence. Sizes are metres in UTM 32N (EPSG:7791). */
'use strict';
const Create = (() => {
  const KINDS = {
    building: {name: 'Building', colour: '#3f7cac', width: 25, depth: 15},
    park: {name: 'Park', colour: '#6da24f', width: 40, depth: 30},
    warehouse: {name: 'Warehouse', colour: '#5d7386', width: 60, depth: 30},
  };
  const TOUCH = 0.02;                     // metres: allowed contact with the border
  const el = id => document.getElementById(id);
  let map, objects = [], next = 1, shown = null;

  // ---- Fitting a rectangle ----
  const turn = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const solids = () => objects.filter(o => o.kind !== 'park');

  function gap(p, a, b) {                 // distance from point p to segment a-b
    const d = [b[0] - a[0], b[1] - a[1]], l = d[0] ** 2 + d[1] ** 2;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l)) : 0;
    return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
  }

  // Best centre for a w x d rectangle turned by angle a, or null.
  function placeAt(ring, blocks, w, d, a) {
    const R = ring.map(p => turn(p, -a)), B = blocks.map(b => b.map(p => turn(p, -a)));
    const rings = [R, ...B], b = Site.box(R);
    const free = (x, y) => {
      const r = [x - w / 2 + TOUCH, y - d / 2 + TOUCH, x + w / 2 - TOUCH, y + d / 2 - TOUCH];
      if (!Site.inside([x, y], R)) return false;
      for (const g of rings) for (let i = 1; i < g.length; i++) if (Site.edgeMeets(g[i - 1], g[i], r)) return false;
      return !B.some(g => Site.inside([x, y], g));
    };
    const room = (x, y) => {
      const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(s => [x + s[0] * w / 2, y + s[1] * d / 2]);
      let m = Infinity;
      for (const g of rings) for (let i = 1; i < g.length; i++) {
        for (const p of c) m = Math.min(m, gap(p, g[i - 1], g[i]));
        for (let k = 0; k < 4; k++) m = Math.min(m, gap(g[i], c[k], c[(k + 1) % 4]));
      }
      return m;
    };
    let best = null;
    const test = (x, y) => { if (free(x, y)) { const m = room(x, y); if (!best || m > best.room + 1e-6) best = {x, y, room: m}; } };
    const N = 24, sx = b[2] - b[0] - w, sy = b[3] - b[1] - d;
    if (sx < -2 * TOUCH || sy < -2 * TOUCH) return null;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) test(b[0] + w / 2 + sx * i / N, b[1] + d / 2 + sy * j / N);
    if (!best) {                          // a tight fit: try sides against corners
      const v = rings.flatMap(g => g.slice(1)).slice(0, 40);
      const xs = v.flatMap(p => [p[0] - w / 2, p[0] + w / 2]), ys = v.flatMap(p => [p[1] - d / 2, p[1] + d / 2]);
      for (const x of xs) for (const y of ys) test(x, y);
    }
    if (!best) return null;
    return {a, room: best.room, centre: turn([best.x, best.y], a)};
  }

  function place(ring, blocks, w, d, fixed) {
    let angles = [fixed];
    if (fixed === null) {                 // line up with the sides, longest first
      angles = [];
      const sides = ring.slice(1).map((p, i) => [Math.hypot(p[0] - ring[i][0], p[1] - ring[i][1]), Math.atan2(p[1] - ring[i][1], p[0] - ring[i][0])]).sort((x, y) => y[0] - x[0]);
      for (const [, s] of sides.slice(0, 6)) for (const t of [s, s + Math.PI / 2]) {
        const m = ((t % Math.PI) + Math.PI) % Math.PI;
        if (!angles.some(x => Math.abs(x - m) < 0.01 || Math.abs(Math.abs(x - m) - Math.PI) < 0.01)) angles.push(m);
      }
    }
    let best = null;
    for (const a of angles) { const p = placeAt(ring, blocks, w, d, a); if (p && (!best || p.room > best.room + 0.05)) best = p; }
    return best;
  }

  // ---- Making ----
  const say = (text, problem) => { el('makehint').textContent = text; el('makehint').classList.toggle('problem', !!problem); };
  const kind = () => document.querySelector('#kind input:checked').value;
  const m = (n, d = 1) => (+n.toFixed(d)).toLocaleString('en');

  function read(id, name) {
    const i = el(id), v = i.valueAsNumber;
    if (!Number.isFinite(v) || v < +i.min || v > +i.max || (i.step === '1' && v % 1)) { i.focus(); throw new Error(name + ' must be ' + (i.step === '1' ? 'a whole number ' : '') + 'from ' + i.min + ' to ' + i.max + '.'); }
    return v;
  }

  function make(site) {
    const k = kind(), o = {id: next, kind: k, site, colour: el('colour').value};
    if (k === 'building') { o.floors = read('floors', 'Floors'); o.storey = read('storey', 'Floor height'); o.walls = o.height = +(o.floors * o.storey).toFixed(2); o.roof = el('roof').value; }
    if (k === 'warehouse') { o.floors = 1; o.walls = o.height = read('height', 'Height'); o.roof = 'pitched'; }
    if (k === 'park') { o.height = 0; o.trees = el('trees').value === '' ? null : read('trees', 'Trees'); }
    const z = site.utm[0], ring = site.utm.map(p => [p[0] - z[0], p[1] - z[1]]);
    const b = Site.box(site.utm), close = x => { const c = Site.box(x.shape.flat(2)); return c[0] < b[2] && c[2] > b[0] && c[1] < b[3] && c[3] > b[1]; };
    const near = solids().filter(close).map(s => s.shape.map(p => p.map(r => r.map(q => [q[0] - z[0], q[1] - z[1]]))));

    if (el('fill').checked) {
      const left = near.length ? Libs.clip.difference([ring], ...near) : [[ring]];
      const big = left.filter(p => Site.area([p]) > 1);
      if (Site.area(big) < 10) throw new Error('There is no free space left on this site.');
      o.shape = big;
    } else {
      const w = read('width', 'Width'), d = read('depth', 'Depth');
      const t = el('turn').value === '' ? null : read('turn', 'Turn') * Math.PI / 180;
      const blocks = k === 'park' ? [] : near.flatMap(s => s.map(p => p[0]));
      const spot = place(ring, blocks, w, d, t);
      if (!spot) {
        let lo = 0, hi = 1;
        for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; if (place(ring, blocks, w * mid, d * mid, t)) lo = mid; else hi = mid; }
        const fits = lo * Math.min(w, d) >= 2 ? ' The largest with these proportions is about ' + m(Math.floor(w * lo * 10) / 10) + ' × ' + m(Math.floor(d * lo * 10) / 10) + ' m.' : '';
        throw new Error(m(w) + ' × ' + m(d) + ' m does not fit' + (blocks.length ? ' in the free space' : ' inside the border') + (t === null ? '.' : ' at this angle.') + fits);
      }
      o.width = w; o.depth = d;
      o.turn = +(spot.a * 180 / Math.PI).toFixed(2);
      const c = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(s => { const p = turn([s[0] * w / 2, s[1] * d / 2], spot.a); return [p[0] + spot.centre[0], p[1] + spot.centre[1]]; });
      o.shape = [[c]];
    }
    o.shape = o.shape.map(p => p.map(r => r.map(q => [q[0] + z[0], q[1] + z[1]])));
    if (o.roof === 'pitched') {           // a warehouse height is its highest point
      o.plan = Scene.roofPlan(o.shape, k, o.walls, o.height);
      o.walls = o.plan.eaves;
      o.height = +(o.plan.eaves + o.plan.rise).toFixed(2);
    }
    next++;
    objects.push(o);
    return o;
  }

  // Make what the form says, and draw it.
  function add(site) {
    const o = make(site), before = site.hidden;
    Site.clear(site);
    draw(); Site.refresh();
    return {o, text: KINDS[o.kind].name + ' created.' + (site.hidden && !before ? ' The existing buildings on the site are hidden.' : '')
      + (o.trees && o.garden && o.garden.trees.length < o.trees ? ' There is room for ' + o.garden.trees.length + ' trees.' : '')};
  }

  // Put a checked design on the site, in place of the design shown before.
  function apply(site, list, name) {
    objects = objects.filter(o => o.site !== site || !o.ai);
    const z = site.utm[0], ring = site.utm.map(p => [p[0] - z[0], p[1] - z[1]]);
    for (const d of list) {
      const o = {...d, id: next++, site, ai: true, design: name};
      if (d.fill) {
        const near = solids().filter(x => x.site === site).map(s => s.shape.map(p => p.map(r => r.map(q => [q[0] - z[0], q[1] - z[1]]))));
        o.shape = (near.length ? Libs.clip.difference([ring], ...near) : [[ring]]).filter(p => Site.area([p]) > 1).map(p => p.map(r => r.map(q => [q[0] + z[0], q[1] + z[1]])));
        if (!o.shape.length) continue;
      }
      if (o.roof === 'pitched') { o.plan = Scene.roofPlan(o.shape, o.kind, o.walls, o.height); o.walls = o.plan.eaves; o.height = +(o.plan.eaves + o.plan.rise).toFixed(2); }
      objects.push(o);
    }
    if (list.length) Site.clear(site);
    draw(); Site.refresh();
  }

  // A sentence fills in the form, so both ways give the same result.
  function fillForm(r) {
    document.querySelector('#kind input[value=' + r.kind + ']').checked = true;
    form(true);
    el('fill').checked = !!r.fill;
    const set = (id, v) => { el(id).value = v ?? ''; };
    if (!r.fill) { set('width', r.width); set('depth', r.depth); }
    set('turn', r.turn); set('trees', r.trees);
    if (r.kind === 'building') { set('floors', r.floors); set('storey', r.storey); el('roof').value = r.roof; }
    if (r.kind === 'warehouse') set('height', r.height);
    if (r.colour) el('colour').value = r.colour;
    form(false);
  }

  async function fromText() {
    const text = el('words').value.trim(), site = Site.get();
    if (!site || Site.busy()) return;
    if (!text) { say('Write what you want to create first.', true); return; }
    let got = Reader.read(text), by = '';
    if (AI.ready()) {
      el('tellit').disabled = true; say('The AI is reading…');
      try { const a = Reader.fromAI(await AI.read(text), text); if (a.list.length) { got = a; by = 'Read by the AI. '; } else by = 'The AI found nothing, so the simple reader was used. '; }
      catch (x) { console.warn(x); by = 'The AI did not answer, so the simple reader was used. '; }
      el('tellit').disabled = false;
      if (Site.get() !== site || Site.busy()) { say('The site changed. Try again.', true); return; }
    }
    if (!got.list.length) {
      say([...got.notes, 'Name a building, a park or a warehouse. For example: a 6-floor building, 25 by 15 m.' + (AI.possible() && !AI.ready() ? ' For other languages or free text, turn on the AI below.' : '')].join(' '), true);
      return;
    }
    const lines = [];
    let failed = '';
    for (const r of got.list) {
      fillForm(r);
      try {
        const {o, text: done} = add(site), f = Object.fromEntries(facts(o));
        lines.push(KINDS[o.kind].name + ': ' + (f.Size || f.Area || f.Footprint) + (f.Height ? ', ' + f.Height.replace(/ m/, ' m high') : '') + (o.garden ? ', ' + f.Trees + ' trees' : '') + '.'
          + (r.chosen.length ? ' I chose ' + r.chosen.join(', ') + '.' : '') + done.replace(/^.*? created\./, ''));
      } catch (x) { failed = KINDS[r.kind].name + ' not created: ' + x.message; break; }
    }
    const left = got.list.length - lines.length - 1;
    say([by + lines.join('\n'), failed + (failed && left > 0 ? ' ' + left + ' more not tried.' : ''), ...got.notes].filter(Boolean).join('\n'), !!failed);
  }

  // A park gives way to whatever stands on it.
  function visible(o) {
    if (o.kind !== 'park') return o.shape;
    const s = solids();
    return s.length ? Libs.clip.difference(o.shape, ...s.map(x => x.shape)) : o.shape;
  }

  const lonlat = polys => polys.map(p => p.map(r => r.map(q => Geo.fromUtm(q[0], q[1]).map(v => +v.toFixed(9)))));

  const top = o => o.tiers ? Math.max(...o.tiers.map(t => t.floors)) : o.floors;

  function facts(o) {
    const base = Site.area(visible(o)), rows = [];
    if (o.width) rows.push(['Size', m(o.width, 2) + ' × ' + m(o.depth, 2) + ' m']);
    if (o.height) rows.push(['Height', m(o.height, 2) + ' m' + (o.kind === 'building' ? ', ' + top(o) + ' floor' + (top(o) > 1 ? 's' : '') : '')]);
    if (o.roof === 'pitched') rows.push(['Walls', m(o.walls, 2) + ' m, then a pitched roof']);
    rows.push([o.kind === 'park' ? 'Area' : 'Footprint', Site.size(base)]);
    if (o.garden) rows.push(['Trees', o.garden.trees.length.toLocaleString('en')]);
    if (o.kind === 'warehouse') rows.push(['Loading doors', String(doors(o))]);
    if (o.garden && o.site.trees) { const s = solids(), stay = o.site.trees.filter(t => o.shape.some(p => Site.inside([t.x, t.y], p[0])) && !s.some(x => x.shape.some(p => Site.inside([t.x, t.y], p[0])))).length; if (stay) rows.push(['Real trees kept', stay.toLocaleString('en')]); }
    if (o.kind === 'building') rows.push(['Floor area', Site.size(base * o.floors + (o.tiers || []).reduce((s, t) => s + Site.area(t.shape) * (t.floors - o.floors), 0))]);
    if (o.design) rows.push(['Design', o.design], ['Use', o.use]);
    return rows;
  }

  const doors = o => Scene.doorsOn(Scene.dockWall(o.shape, o.site.utm).l);

  function draw() {
    Scene.update(objects.map(o => ({o, shape: visible(o)})).filter(x => x.shape.length));
    map.getSource('mine').setData({type: 'FeatureCollection', features: objects.flatMap(o => [{shape: visible(o), h: (o.tiers ? o.walls : o.height) || 0.3}, ...(o.tiers || []).map(t => ({shape: t.shape, h: t.walls}))].map(p => ({
      type: 'Feature', id: o.id, properties: {colour: o.colour, h: p.h},
      geometry: {type: 'MultiPolygon', coordinates: lonlat(p.shape)}})))});
    el('saverow').hidden = el('minekey').hidden = !objects.length;
  }

  function removeOne(id) {
    objects = objects.filter(o => o.id !== id);
    draw(); say(''); Site.refresh();
  }

  function removeButton(o) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = 'Remove'; b.onclick = () => removeOne(o.id);
    b.setAttribute('aria-label', 'Remove ' + KINDS[o.kind].name.toLowerCase());
    return b;
  }

  function refresh(site) {
    if (site !== shown) say('');
    shown = site;
    el('create').hidden = !site;
    if (!site) return;
    el('objects').replaceChildren(...on(site).map(o => {
      const li = document.createElement('li'), t = document.createElement('span');
      const r = Object.fromEntries(facts(o));
      t.textContent = (o.use || KINDS[o.kind].name) + ', ' + (r.Size || r.Footprint || r.Area) + (o.height ? ', ' + m(o.height, 2) + ' m high' : '');
      li.append(t, removeButton(o));
      return li;
    }));
  }

  function describe(id, box) {
    const o = objects.find(x => x.id === id);
    if (!o) return;
    const add = (tag, text, to = box) => { const e = document.createElement(tag); e.textContent = text; to.append(e); return e; };
    add('strong', KINDS[o.kind].name);
    const dl = add('dl', '');
    facts(o).forEach(([a, b]) => { add('dt', a, dl); add('dd', b, dl); });
    add('p', 'Your idea, not a real plan.');
    box.append(removeButton(o));
  }

  function download() {
    const features = objects.map(o => {
      const g = lonlat(visible(o));
      return {type: 'Feature', id: o.id, properties: {type: o.kind, width_m: o.width ?? null, depth_m: o.depth ?? null, height_m: o.height, walls_m: o.walls ?? null, roof: o.roof ?? null, floors: o.floors ?? null, trees: o.garden ? o.garden.trees.length : null, loading_doors: o.kind === 'warehouse' ? doors(o) : null,
        footprint_m2: +Site.area(visible(o)).toFixed(2), turn_deg: o.turn ?? null, colour: o.colour, use: o.use ?? null, design: o.design ?? null, tower: o.tiers ? o.tiers.map(t => ({floors: t.floors, height_m: t.walls, footprint_m2: +Site.area(t.shape).toFixed(2), coordinates: lonlat(t.shape)})) : null, status: 'idea, not a real plan'},
        geometry: g.length === 1 ? {type: 'Polygon', coordinates: g[0]} : {type: 'MultiPolygon', coordinates: g}};
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({type: 'FeatureCollection', features}, null, 1)], {type: 'application/geo+json'}));
    a.download = 'geoai-milano.geojson';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function form(fresh) {
    const k = kind(), fill = el('fill').checked;
    if (fresh) { el('colour').value = KINDS[k].colour; el('width').value = KINDS[k].width; el('depth').value = KINDS[k].depth; say(''); }
    document.querySelectorAll('#make .sized').forEach(x => { x.hidden = fill; });
    document.querySelectorAll('#make .for-building').forEach(x => { x.hidden = k !== 'building'; });
    document.querySelectorAll('#make .for-park').forEach(x => { x.hidden = k !== 'park'; });
    document.querySelectorAll('#make .for-warehouse').forEach(x => { x.hidden = k !== 'warehouse'; });
    el('makeit').textContent = 'Create ' + k;
  }

  const on = site => objects.filter(o => o.site === site);

  function start(mapThere, label) {
    map = mapThere;
    map.addSource('mine', {type: 'geojson', data: {type: 'FeatureCollection', features: []}, maxzoom: 17});
    map.addLayer({id: 'mine', type: 'fill-extrusion', source: 'mine', paint: {
      'fill-extrusion-opacity': 0, 'fill-extrusion-height': ['get', 'h']}}, label);   // only for clicks; Scene draws them
    Scene.start(map, label);
    el('kind').onchange = () => form(true);
    el('fill').onchange = () => form(false);
    el('make').noValidate = true;
    el('make').onsubmit = e => {
      e.preventDefault();
      if (!Site.get() || Site.busy()) return;
      try { const r = add(Site.get()); say(r.text); } catch (x) { say(x.message, true); }
    };
    el('tell').onsubmit = e => { e.preventDefault(); fromText(); };
    el('words').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); el('tell').requestSubmit(); } };
    el('aistart').onclick = async () => {
      el('aistart').disabled = true;
      try { await AI.start(p => { el('ainote').textContent = p; }); el('aistart').hidden = true; el('ainote').textContent = 'The AI is on. It reads your next text.'; }
      catch (x) { console.warn(x); el('aistart').disabled = false; el('ainote').textContent = x.message; }
    };
    if (!AI.possible()) { el('aistart').hidden = true; el('ainote').textContent = 'This browser cannot run the AI. Simple sentences still work.'; }
    el('download').onclick = download;
    form(true);
  }

  const open = id => { const o = objects.find(x => x.id === id); if (o) Site.open(o.site); };

  // Set the number of floors that comes closest to a height.
  function floorsFor(height) {
    const b = document.querySelector('#kind input[value=building]');
    if (!b.checked) b.click();
    el('floors').value = Math.max(1, Math.min(80, Math.round(height / (+el('storey').value || 3.2))));
    el('floors').scrollIntoView({block: 'center'}); el('floors').focus({preventScroll: true});
  }

  return {apply, start, on, open, refresh, floorsFor, describe, removeFrom: site => { objects = objects.filter(o => o.site !== site); draw(); }, all: () => objects};
})();
