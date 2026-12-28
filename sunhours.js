/* GeoAI Milano: hours of sun on the walls next door, before and after a design.
   MIT licence. For many points on the outside walls, a line is drawn to the sun
   every 10 minutes and tested against the surveyed heights of the city.
   Not included: trees, clouds, sloping ground, and light that is reflected. */
'use strict';
const SunHours = (() => {
  const LOW = 5, STEP = 10, REACH = 700, AROUND = 500, GAP = 3, DAYS = [{name: '21 December', day: 355}, {name: '21 March', day: 80}, {name: '21 June', day: 172}];
  const el = id => document.getElementById(id);

  // ---- This part runs in the background, in a worker ----
  function engine() {
    const LAT = 45.4642, LON = 9.19, rad = Math.PI / 180;
    function sun(day, minute) {           // NOAA formula, minute in UTC
      const g = 2 * Math.PI / 365 * (day - 1 + (minute / 60 - 12) / 24);
      const shift = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
      const tilt = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
      const hour = ((minute + shift + 4 * LON) / 4 - 180) * rad, up = Math.sin(LAT * rad) * Math.sin(tilt) + Math.cos(LAT * rad) * Math.cos(tilt) * Math.cos(hour);
      const east = -Math.cos(tilt) * Math.sin(hour), north = Math.cos(LAT * rad) * Math.sin(tilt) - Math.sin(LAT * rad) * Math.cos(tilt) * Math.cos(hour), f = Math.hypot(east, north);
      return {x: east / f, y: north / f, high: Math.asin(up) / rad, tan: up / f, flat: f};
    }
    // Buildings on a grid, so that a line meets only the few that are near it.
    const CELL = 16;
    function world(list) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const u of list) { x0 = Math.min(x0, u.box[0]); y0 = Math.min(y0, u.box[1]); x1 = Math.max(x1, u.box[2]); y1 = Math.max(y1, u.box[3]); }
      const nx = Math.max(1, Math.ceil((x1 - x0) / CELL)), ny = Math.max(1, Math.ceil((y1 - y0) / CELL)), cells = Array.from({length: nx * ny}, () => []), tops = new Float32Array(nx * ny);
      list.forEach(u => { for (let i = Math.floor((u.box[0] - x0) / CELL); i <= Math.min(nx - 1, Math.floor((u.box[2] - x0) / CELL)); i++) for (let j = Math.floor((u.box[1] - y0) / CELL); j <= Math.min(ny - 1, Math.floor((u.box[3] - y0) / CELL)); j++) { const k = i + j * nx; cells[k].push(u); tops[k] = Math.max(tops[k], u.top); } u.seen = 0; });
      return {x0, y0, nx, ny, cells, tops, high: list.reduce((m, u) => Math.max(m, u.top), 0)};
    }
    const cuts = [];
    function meets(u, x, y, z, s) {       // does the line from (x, y, z) to the sun pass through this building?
      if (u.top <= z) return false;
      const far = (u.top - z) / s.tan;    // above the roof after this distance
      cuts.length = 0;
      for (const r of u.rings) for (let i = 2; i < r.length; i += 2) {
        const ax = r[i - 2] - x, ay = r[i - 1] - y, bx = r[i] - x, by = r[i + 1] - y, ca = s.x * ay - s.y * ax, cb = s.x * by - s.y * bx;
        if ((ca > 0) === (cb > 0)) continue;
        const k = ca / (ca - cb), t = (ax + k * (bx - ax)) * s.x + (ay + k * (by - ay)) * s.y;
        if (t > 0) cuts.push(t);
      }
      if (!cuts.length) return false;
      cuts.sort((a, b) => a - b);
      const near = Math.max(0, (u.b - z) / s.tan);
      for (let i = cuts.length % 2 ? -1 : 0; i < cuts.length; i += 2) { const from = i < 0 ? 0 : cuts[i], to = cuts[i + 1]; if (Math.max(from, near) < Math.min(to, far) - 1e-6) return true; }
      return false;
    }
    let stamp = 0;
    function blocked(w, x, y, z, s) {
      stamp++;
      const far = (w.high - z) / s.tan;
      if (far <= 0) return false;
      let i = Math.floor((x - w.x0) / CELL), j = Math.floor((y - w.y0) / CELL), t = 0;
      const si = s.x > 0 ? 1 : -1, sj = s.y > 0 ? 1 : -1, di = Math.abs(CELL / s.x), dj = Math.abs(CELL / s.y);
      let ti = Math.abs(s.x) < 1e-9 ? Infinity : (w.x0 + (i + (si > 0 ? 1 : 0)) * CELL - x) / s.x, tj = Math.abs(s.y) < 1e-9 ? Infinity : (w.y0 + (j + (sj > 0 ? 1 : 0)) * CELL - y) / s.y;
      while (t < far) {
        if (i >= 0 && j >= 0 && i < w.nx && j < w.ny) {
          const k = i + j * w.nx;
          if (w.tops[k] > z + t * s.tan) for (const u of w.cells[k]) { if (u.seen === stamp) continue; u.seen = stamp; if (meets(u, x, y, z, s)) return true; }
        } else if ((i < 0 && si < 0) || (j < 0 && sj < 0) || (i >= w.nx && si > 0) || (j >= w.ny && sj > 0)) return false;
        if (ti < tj) { t = ti; ti += di; i += si; } else { t = tj; tj += dj; j += sj; }
      }
      return false;
    }
    function within(u, x, y) { let hit = false; for (const r of u.rings) for (let i = 2; i < r.length; i += 2) if ((r[i - 1] > y) !== (r[i + 1] > y) && x < (r[i] - r[i - 2]) * (y - r[i - 1]) / (r[i + 1] - r[i - 1]) + r[i - 2]) hit = !hit; return hit; }
    const covered = (w, x, y, z) => { const i = Math.floor((x - w.x0) / CELL), j = Math.floor((y - w.y0) / CELL); return i >= 0 && j >= 0 && i < w.nx && j < w.ny && w.cells[i + j * w.nx].some(u => u.top > z && u.b < z && within(u, x, y)); };

    return function run({city, gone, rest, mine, days, LOW, STEP, REACH, GAP, keep}, tell) {
      const box = u => { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (const r of u.rings) for (let i = 0; i < r.length; i += 2) b = [Math.min(b[0], r[i]), Math.min(b[1], r[i + 1]), Math.max(b[2], r[i]), Math.max(b[3], r[i + 1])]; u.box = b; return u; };
      [city, rest, mine].forEach(l => l.forEach(box));
      const out = new Set(gone), stay = city.filter(u => !out.has(u.id)), left = city.filter(u => out.has(u.id));
      const before = world(city), after = world([...stay, ...rest, ...mine]), change = [...left, ...mine], times = [];
      if (!change.length) return {units: [], points: 0, possible: days.map(() => 0)};
      days.forEach((day, d) => { for (let m = STEP / 2; m < 1440; m += STEP) { const s = sun(day, m); if (s.high >= LOW) times.push({...s, d}); } });
      const possible = days.map((_, d) => times.filter(t => t.d === d).length * STEP / 60);
      const edge = change.reduce((b, u) => [Math.min(b[0], u.box[0]), Math.min(b[1], u.box[1]), Math.max(b[2], u.box[2]), Math.max(b[3], u.box[3])], [Infinity, Infinity, -Infinity, -Infinity]), top = Math.max(...change.map(u => u.top)), low = Math.tan(LOW * Math.PI / 180), diff = world(change), units = new Map();
      let points = 0;
      stay.forEach((u, n) => {
        if (n % 200 === 0) tell(n / stay.length);
        if (u.top - u.b < 2.5) return;
        const gap = Math.hypot(Math.max(0, edge[0] - u.box[2], u.box[0] - edge[2]), Math.max(0, edge[1] - u.box[3], u.box[1] - edge[3]));
        if (gap > Math.min(REACH, (top - u.b) / low)) return;
        const levels = Math.max(1, Math.round((u.top - u.b) / GAP)), high = (u.top - u.b) / levels, places = [];
        for (const r of u.rings) for (let i = 2; i < r.length; i += 2) {
          const ax = r[i - 2], ay = r[i - 1], dx = r[i] - ax, dy = r[i + 1] - ay, l = Math.hypot(dx, dy);
          if (l < 0.5) continue;
          const side = u.turn, nx = side * dy / l, ny = -side * dx / l, k = Math.max(1, Math.round(l / GAP));
          for (let q = 0; q < k; q++) {
            const f = (q + 0.5) / k, x = ax + dx * f, y = ay + dy * f;
            if (u.tile && (x < u.tile[0] || y < u.tile[1] || x >= u.tile[2] || y >= u.tile[3])) continue;      // counted in the next tile
            for (let v = 0; v < levels; v++) places.push([x + nx * 0.15, y + ny * 0.15, u.b + high * (v + 0.5), nx, ny, l / k * high]);
          }
        }
        if (!places.length) return;
        // Does anything here change at all? Only then count everything.
        const facing = p => times.filter(t => t.x * p[3] + t.y * p[4] > 0.01);
        if (!places.some(p => facing(p).some(t => blocked(diff, p[0], p[1], p[2], t)))) return;
        let g = units.get(u.id);
        if (!g) units.set(u.id, g = {id: u.id, top: u.top, area: 0, before: days.map(() => 0), after: days.map(() => 0), worst: days.map(() => 0), points: [], at: [(u.box[0] + u.box[2]) / 2, (u.box[1] + u.box[3]) / 2]});
        for (const p of places) {
          const inB = covered(before, p[0], p[1], p[2]), inA = covered(after, p[0], p[1], p[2]);
          if (inB && inA) continue;       // a shared wall, not an outside wall
          points++;
          const a = days.map(() => 0), b = days.map(() => 0);
          for (const t of facing(p)) {
            const touched = blocked(diff, p[0], p[1], p[2], t), old = !inB && !blocked(before, p[0], p[1], p[2], t);
            if (old) b[t.d] += STEP / 60;
            if (touched ? !inA && !blocked(after, p[0], p[1], p[2], t) : old) a[t.d] += STEP / 60;
          }
          g.area += p[5];
          days.forEach((_, d) => { g.before[d] += b[d] * p[5]; g.after[d] += a[d] * p[5]; g.worst[d] = Math.max(g.worst[d], b[d] - a[d]); });
          if (keep) g.points.push([...p.slice(0, 5), b, a]);
        }
      });
      const list = [...units.values()].filter(g => g.area > 1);
      for (const g of list) { g.before = g.before.map(v => v / g.area); g.after = g.after.map(v => v / g.area); }
      return {units: list, points, possible};
    };
  }

  // ---- Collecting the buildings ----
  const flat = rings => rings.map(r => r.flatMap(p => [p[0], p[1]]));
  function solids(o, from) {              // a created building as simple blocks; a pitched roof in 8 layers
    if (o.kind === 'park') return [];
    const go = shape => shape.map(p => p.map(r => r.map(q => [q[0] - from[0], q[1] - from[1]]))), out = [], add = (shape, b, top) => shape.forEach(p => out.push({id: -o.id, b, top, rings: flat(p)}));
    add(go(o.shape), 0, o.walls);
    for (const t of o.tiers || []) add(go(t.shape), 0, t.walls);
    if (o.plan) {
      const {axis, v0, half, spans, rise, eaves} = o.plan, c = Math.cos(axis), s = Math.sin(axis), far = 2000, N = 8, m = o.shape[0][0][0], local = o.shape.map(p => p.map(r => r.map(q => [q[0] - m[0], q[1] - m[1]])));
      for (let k = 0; k < N; k++) {
        const w = half * (1 - (k + 0.5) / N), strips = [];
        for (let i = 0; i < spans; i++) { const v = v0 + half * (2 * i + 1), at = (a, b) => [a * c - b * s, a * s + b * c], mid = m[0] * c + m[1] * s; strips.push([[[mid - far, v - w], [mid + far, v - w], [mid + far, v + w], [mid - far, v + w], [mid - far, v - w]].map(p => { const q = at(p[0], p[1]); return [q[0] - m[0], q[1] - m[1]]; })]); }
        const cut = Libs.clip.intersection(local, Libs.clip.union(...strips.map(x => [x])));
        add(cut.map(p => p.map(r => r.map(q => [q[0] + m[0] - from[0], q[1] + m[1] - from[1]]))), eaves + rise * k / N, eaves + rise * (k + 1) / N);
      }
    }
    return out;
  }
  const seen = new Map();                 // the survey's facts about each building, for the panel
  async function collect(s) {
    const from = s.utm[0], mine = Create.on(s).flatMap(o => solids(o, from)), gone = s.hidden && s.found ? s.found.ids : [];
    const rest = s.hidden && s.found ? s.found.rest.flatMap(f => f.geometry.coordinates.map(p => ({id: f.id, b: f.properties.b, top: f.properties.top, rings: flat(p.map(r => r.map(q => { const u = Geo.toUtm(q[0], q[1]); return [u[0] - from[0], u[1] - from[1]]; })))}))) : [];
    const high = Math.max(0, ...mine.map(u => u.top), gone.length ? s.found.top : 0), reach = Math.min(REACH, high / Math.tan(LOW * Math.PI / 180)) + AROUND, b = Site.box(s.utm.map(p => [p[0] - from[0], p[1] - from[1]])), city = [];
    await Around.tiles([b[0] - reach, b[1] - reach, b[2] + reach, b[3] + reach], from, 15, (z, x, y) => Around.city(z, x, y), (layers, place) => {
      const l = layers.dbt;
      for (let i = 0; l && i < l.length; i++) {
        const f = l.feature(i), go = place(f.extent), E = f.extent, c0 = go([0, E]), c1 = go([E, 0]), p = f.properties;
        // Tile edges are not exactly parallel to the metre grid: at an edge, up to 2 m of wall can count twice or not at all.
        for (const poly of Around.polygons(f.loadGeometry().map(r => r.map(q => [q.x, q.y])))) city.push({id: f.id, b: p.b, top: p.top, rings: flat(poly.map(r => r.map(go))), tile: [c0[0], c0[1], c1[0], c1[1]], turn: 1}); seen.set(f.id, p);
      }
    });
    for (const u of city) {               // which side is outside
      const r = u.rings[0]; let a = 0;
      for (let i = 2; i < r.length; i += 2) a += (r[i - 2] - r[0]) * (r[i + 1] - r[1]) - (r[i] - r[0]) * (r[i - 1] - r[1]);
      u.turn = a > 0 ? 1 : -1;
    }
    return {city, gone, rest, mine, days: DAYS.map(d => d.day), LOW, STEP, REACH, GAP};
  }

  let worker = null;
  function work(data, tell) {
    if (!worker) worker = new Worker(URL.createObjectURL(new Blob(['const run = (' + engine + ')(); onmessage = e => { try { postMessage({done: run(e.data, p => postMessage({part: p}))}); } catch (x) { postMessage({error: String(x && x.stack || x)}); } };'], {type: 'text/javascript'})));
    return new Promise((yes, no) => {
      worker.onmessage = ({data: d}) => { if (d.part !== undefined) tell(d.part); else if (d.error) no(new Error(d.error)); else yes(d.done); };
      worker.onerror = e => no(new Error(e.message));
      worker.postMessage(data);
    });
  }
  const stop = () => { if (worker) { worker.terminate(); worker = null; } };

  // ---- Panel ----
  const LEAST = 1 / 6, COLOURS = [[2, '#7a1f4d', 'over 2 h'], [1, '#d1432b', '1 to 2 h'], [0.5, '#ee8f3a', '30 min to 1 h'], [LEAST, '#f5d27c', '10 to 30 min']], GAIN = '#1fa58f';
  let map = null, site = null, day = 0, on = false, job = 0;
  const hours = h => { const m = Math.round(Math.abs(h) * 60); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : ''); };
  const sign = s => JSON.stringify([Create.save([s]).filter(o => o.site === 0 && o.kind !== 'park').map(o => [o.shape, o.walls, o.height, o.tiers, o.plan]), !!s.hidden]);
  const lost = (u, d = day) => u.before[d] - u.after[d];
  const result = s => s && s.sun && s.sun.sign === sign(s) ? s.sun : null;
  const ranked = (r, d = day) => r.units.filter(u => u.area >= 50 && lost(u, d) >= LEAST).sort((a, b) => lost(b, d) - lost(a, d));
  const add = (tag, text, to) => { const e = document.createElement(tag); if (text) e.textContent = text; to.append(e); return e; };
  const say = (t, bad) => { el('sunhint').textContent = t; el('sunhint').classList.toggle('problem', !!bad); };

  function paint() {                      // the neighbours in the colour of what they lose
    const r = on && result(site), tones = new Map();
    if (r) for (const u of r.units) { const l = lost(u), c = COLOURS.find(q => l >= q[0]); if (c) tones.set(u.id, c[1]); else if (l <= -LEAST) tones.set(u.id, GAIN); }
    City.tone(r ? tones : null);
    if (map.getLayer('dbt')) map.setPaintProperty('dbt', 'fill-extrusion-color', r ? ['match', ['id'], ...[...tones].flat(), ...(tones.size ? [] : [-1, '#ffffff']), '#d9d5cd'] : officialColour($('uncertain').checked));
  }
  function legend(to, more) {
    const one = (c, t) => { const s = add('span', '', to), i = add('i', '', s); i.className = 'tier'; i.style.background = c; s.append(t); };
    [...COLOURS].reverse().forEach(c => one(c[1], c[2]));
    if (more) one(GAIN, 'gains sun');
  }
  function draw() {
    el('sun').hidden = !site;
    const box = el('suninfo'), r = result(site);
    box.replaceChildren();
    el('sunlook').textContent = r ? (on ? 'Hide the result' : 'Show the result') : 'Measure the sun'; el('sunlook').setAttribute('aria-pressed', !!(r && on));
    if (map) paint();
    if (!r || !on) return;
    const pick = add('div', '', box); pick.className = 'row days'; pick.setAttribute('role', 'group'); pick.setAttribute('aria-label', 'Day of the year');
    DAYS.forEach((d, i) => { const b = add('button', d.name, pick); b.type = 'button'; b.setAttribute('aria-pressed', i === day); b.onclick = () => { day = i; draw(); el('suninfo').querySelectorAll('.days button')[i].focus(); }; });
    const list = ranked(r), more = r.units.filter(u => u.area >= 50 && lost(u) <= -LEAST).length;
    if (!list.length) add('strong', 'No neighbour loses 10 minutes or more', box);
    else {
      add('strong', list.length + ' building part' + (list.length > 1 ? 's lose' : ' loses') + ' sun', box);
      add('p', 'Average over the outside walls, 10 minutes or more on a clear ' + DAYS[day].name + '. Most affected:', box);
      const ol = add('ol', '', box);
      list.slice(0, 5).forEach(u => { const b = add('button', hours(u.before[day]) + ' → ' + hours(u.after[day]), add('li', '', ol)); b.type = 'button'; add('small', 'loses ' + hours(lost(u)) + ', its worst wall point ' + hours(u.worst[day]), b); b.onclick = () => go(u); });
    }
    if (more) add('p', more + ' part' + (more > 1 ? 's gain' : ' gains') + ' 10 minutes or more, because buildings on the site are removed.', box);
    const key = add('p', '', box); key.className = 'keys';
    legend(key, more);
    add('p', 'For early ideas, not an official sunlight study. Trees, clouds and sloping ground are not included.', box).className = 'warn';
    const d = add('details', '', box); add('summary', 'How this is measured', d);
    add('p', 'Points every ' + GAP + ' m on the outside walls, tested every ' + STEP + ' minutes against the surveyed heights within at least ' + AROUND + ' m. The sun counts when it is ' + LOW + '° or more above the horizon and shines on the front of the wall: ' + r.possible.map((h, i) => hours(h) + ' on ' + DAYS[i].name).join(', ') + ' at most. Neighbours up to ' + REACH + ' m away are checked. Parts with less than 50 m² of outside wall are coloured, but not counted or listed.', d);
  }
  function go(u) {
    const p = Geo.fromUtm(u.at[0] + site.utm[0][0], u.at[1] + site.utm[0][1]), f = seen.get(u.id);
    calm ? map.jumpTo({center: p}) : map.easeTo({center: p, duration: 700});
    if (f) { const x = {id: u.id, source: City.on() ? 'city' : 'dbt', properties: f}; show(x); describe(u.id, el('info')); }
  }
  // Added below the measurements of a building that was clicked.
  function describe(id, box) {
    const r = on && result(site), u = r && r.units.find(x => x.id === id);
    if (!r) return;
    const d = add('div', '', box); d.className = 'cafebox'; add('strong', 'Sun on its walls', d);
    if (!u) { add('p', 'Your design does not change it.', d); return; }
    const dl = add('dl', '', d);
    DAYS.forEach((q, i) => { add('dt', q.name, dl); add('dd', hours(u.before[i]) + ' → ' + hours(u.after[i]), dl); });
  }

  async function measure(s, tell = () => {}) {
    const old = result(s);
    if (old) return old;
    if (!Create.on(s).some(o => o.kind !== 'park') && !(s.hidden && s.found && s.found.ids.length)) throw new Error('Create a building first, or hide the buildings inside the site.');
    const mark = sign(s), r = await work(await collect(s), tell);
    return s.sun = {...r, sign: mark};
  }
  async function look() {
    if (result(site)) { on = !on; draw(); return; }
    const s = site, mine = ++job;
    el('sunlook').disabled = true; say('Reading the buildings…');
    try {
      await measure(s, p => { if (mine === job) say('Counting the hours of sun… ' + Math.round(100 * p) + '%'); });
      if (mine !== job) return;
      say(''); on = true;
    } catch (e) { if (mine !== job) return; console.warn(e); say(/^Create a building/.test(e.message) ? e.message : 'The sun could not be measured. Check the connection and try again.', true); }
    el('sunlook').disabled = false; draw();
  }
  function refresh(s) {
    if (s !== site || (job && el('sunlook').disabled)) { if (el('sunlook').disabled) stop(); job++; el('sunlook').disabled = false; say(''); }
    if (s !== site) on = false;
    else if (s && s.sun && !result(s) && on) { on = false; say('The design changed. Measure again.'); }
    site = s; draw();
  }
  function start(m) { map = m; el('sunlook').onclick = look; }
  return {DAYS, LOW, start, refresh, describe, measure, ranked, hours, result, collect, work, stop, key: legend, on: () => on, show: (yes, d = day) => { on = yes; day = d; draw(); }};
})();
