/* GeoAI Milano, step 8: a day of public transport, played from the timetable.
   MIT licence. The timetable gives one time for each stop, when the vehicle
   leaves. How long it waits there, and how it speeds up and slows down, is estimated.
   They are not live. Data: AMAT / ATM timetable, Comune di Milano. */
'use strict';
const Transport = (() => {
  const KINDS = {Metro: {name: 'Metro', colour: '#c0392b', car: 17, cars: 6, wide: 2.8, high: 3.4}, Tram: {name: 'Tram', colour: '#e8590c', car: 7, cars: 4, wide: 2.4, high: 3.4},
    Bus: {name: 'Bus', colour: '#0b7285', car: 12, cars: 1, wide: 2.5, high: 3.1}, Night: {name: 'Night bus', colour: '#6741d9', car: 12, cars: 1, wide: 2.5, high: 3.1}};
  const LINES = {M1: '#d6262b', M2: '#4a9c3e', M3: '#d9a400', M4: '#1c4fa1', M5: '#8c6bb1'};
  // Seconds at a stop: an estimate, because the timetable does not say. Never
  // more than a third of the time since the stop before, and shorter when the
  // vehicle would have to drive faster than PACE (metres a second, on average).
  const WAIT = {Metro: 25, Tram: 20, Bus: 15, Night: 15}, PACE = {Metro: 14, Tram: 8.5, Bus: 9, Night: 10}, RAMP = 12;
  const DAY = 86400, el = id => document.getElementById(id);
  let map, gl, program, vao, cars, at, d = null, on = false, loading = false;
  let clock = 0, playing = false, speed = 10, last = 0, shown = new Set(Object.keys(KINDS)), picked = null, follow = false, live = [];

  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const colourOf = r => LINES[r[0]] || KINDS[r[1]].colour;
  const time = s => { s = ((Math.floor(s) % DAY) + DAY) % DAY; return String(Math.floor(s / 3600)).padStart(2, '0') + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0'); };
  // "p.za s. gioachimo" becomes "P.za S. Gioachimo"
  // and "P.TA GENOVA F.S." becomes "P.ta Genova F.S."
  const nice = s => s === s.toUpperCase() ? s.replace(/[A-ZÀ-Ù]+/g, w => w.length === 1 || /^(FN|FS|QT)$/.test(w) ? w : w[0] + w.slice(1).toLowerCase()).replace('P.Ta', 'P.ta') : s.replace(/(^|[\s'/(-])([a-zà-ù])/g, (_, a, b) => a + b.toUpperCase()).replace(/\.([a-zà-ù])(?=[a-zà-ù]{3})/g, (_, b) => '.' + b.toUpperCase());

  // ---- Data ----
  async function load() {
    await new Promise((yes, no) => { const t = document.createElement('script'); t.src = 'data/transport.js'; t.onload = yes; t.onerror = () => no(new Error('missing')); document.head.append(t); });
    const bytes = Uint8Array.from(atob(window.TRANSPORT), c => c.charCodeAt(0));
    window.TRANSPORT = null;
    const raw = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
    const [zx, zy] = raw.zero, origin = maplibregl.MercatorCoordinate.fromLngLat(Geo.fromUtm(zx, zy), 0), unit = origin.meterInMercatorCoordinateUnits();
    // Everything moves on a plane in metres, x east and y south, that matches the map exactly.
    const plane = (x, y) => { const ll = Geo.fromUtm(zx + x / 2, zy + y / 2), c = maplibregl.MercatorCoordinate.fromLngLat(ll, 0); return [(c.x - origin.x) / unit, (c.y - origin.y) / unit, ll]; };
    const stops = raw.stops.map(([x, y, name]) => { const p = plane(x, y); return {x: p[0], y: p[1], ll: p[2], name: nice(name)}; });
    const paths = raw.paths.map(([flat, steps]) => {
      const n = flat.length / 2, x = new Float64Array(n), y = new Float64Array(n), run = new Float64Array(n), ll = [];
      let px = 0, py = 0;
      for (let i = 0; i < n; i++) {
        px += flat[2 * i]; py += flat[2 * i + 1];
        const p = plane(px, py);
        x[i] = p[0]; y[i] = p[1]; ll.push(p[2]);
        if (i) run[i] = run[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]);
      }
      let k = 0;
      return {x, y, run, ll, stops: [0, ...steps.map(s => run[k += s])]};
    });
    const profiles = raw.profiles.map(p => { const t = new Int32Array(p.length + 1); p.forEach((v, i) => { t[i + 1] = t[i] + v; }); return t; });
    let start = 0;
    const trips = raw.trips[0].map((v, i) => { start += v; const times = profiles[raw.trips[3][i]]; return {id: i, start, end: start + times[times.length - 1], pattern: raw.trips[1][i], path: raw.trips[2][i], times}; });
    const patterns = raw.patterns.map(([route, ids]) => ({route: raw.routes[route], stops: ids}));
    const serves = stops.map(() => []), byPattern = patterns.map(() => []);
    patterns.forEach((p, i) => p.stops.forEach((s, k) => { if (k < p.stops.length - 1) serves[s].push([i, k]); }));
    trips.forEach(t => byPattern[t.pattern].push(t));
    d = {day: raw.day, origin, unit, stops, paths, trips, patterns, serves, byPattern, longest: Math.max(...trips.map(t => t.end - t.start))};
  }
  let ready = null;                       // load once, for the map or for the surroundings of a site
  const prepare = () => ready || (ready = load().catch(e => { ready = null; throw e; }));

  // Lines and trips that stop within 500 m of a point, in one hour of the day.
  async function near(ll, hour) {
    await prepare();
    const c = maplibregl.MercatorCoordinate.fromLngLat(ll, 0), x = (c.x - d.origin.x) / d.unit, y = (c.y - d.origin.y) / d.unit;
    const found = new Set(), lines = {Metro: new Set(), Tram: new Set(), Bus: new Set(), Night: new Set()};
    const stations = new Map();
    d.stops.forEach((s, i) => {
      const far = Math.hypot(s.x - x, s.y - y);
      if (far > 1500) return;
      const rails = [...new Set(d.serves[i].map(([p]) => d.patterns[p].route).filter(r => r[1] === 'Metro').map(r => r[0]))];
      if (rails.length) {                 // "Duomo M1" and "Duomo M3" are one station
        const name = s.name.replace(/ M\d$/, ''), m = stations.get(name) || {name, far, lines: []};
        m.far = Math.min(m.far, far); m.lines = [...new Set([...m.lines, ...rails])].sort(); stations.set(name, m);
      }
      if (far > 500) return;
      for (const [p, k] of d.serves[i]) {
        lines[d.patterns[p].route[1]].add(d.patterns[p].route[0]);
        for (const t of d.byPattern[p]) { const at = t.start + t.times[2 * k + 1]; if (at >= hour * 3600 && at < hour * 3600 + 3600) found.add(t.id); }
      }
    });
    const list = k => [...lines[k]].sort((a, b) => a.localeCompare(b, 'en', {numeric: true}));
    const metro = [...stations.values()].sort((a, b) => a.far - b.far)[0] || null;
    return {trips: found.size, metro, tram: list('Tram'), bus: list('Bus')};
  }

  // Trips are sorted by start, so only a slice of them can be running.
  function from(t) { let a = 0, b = d.trips.length; while (a < b) { const m = (a + b) >> 1; if (d.trips[m].start < t) a = m + 1; else b = m; } return a; }

  function where(trip, now) {
    const p = d.paths[trip.path], t = now - trip.start, s = trip.times;
    let a = 0, b = s.length / 2 - 1;      // last stop already reached
    while (a < b) { const m = (a + b + 1) >> 1; if (s[2 * m] <= t) a = m; else b = m - 1; }
    let go = p.stops[a], stop = a, waiting = t <= s[2 * a + 1];
    if (!waiting && a + 1 < p.stops.length) {
      // It arrives early enough to wait, and leaves at the time in the timetable.
      const all = s[2 * a + 2] - s[2 * a + 1], kind = d.patterns[trip.pattern].route[1], way = p.stops[a + 1] - p.stops[a], drive = Math.min(all, Math.max(1, way / PACE[kind], all - Math.min(WAIT[kind], all / 3))), u = (t - s[2 * a + 1]) / drive;
      if (u >= 1 && drive < all) { go = p.stops[a + 1]; stop = a + 1; waiting = true; }
      else go += way * ease(u, Math.min(0.4, RAMP / drive));
    }
    return {go, stop, waiting};
  }

  // Share of the way after share u of the time: speed up, keep going, slow down.
  function ease(u, r) {
    const top = 1 / (1 - r);
    return u < r ? top * u * u / (2 * r) : u > 1 - r ? 1 - top * (1 - u) * (1 - u) / (2 * r) : top * (u - r / 2);
  }

  function point(p, go) {                 // position and heading at a distance along a path
    const n = p.run.length;
    let a = 0, b = n - 2;
    while (a < b) { const m = (a + b + 1) >> 1; if (p.run[m] <= go) a = m; else b = m - 1; }
    while (a < n - 2 && p.run[a + 1] === p.run[a]) a++;
    const l = p.run[a + 1] - p.run[a] || 1, f = (go - p.run[a]) / l, dx = p.x[a + 1] - p.x[a], dy = p.y[a + 1] - p.y[a];
    return [p.x[a] + dx * f, p.y[a] + dy * f, Math.atan2(dy, dx)];
  }

  function running(now) {
    const out = [], end = from(now + 1);
    for (let i = from(now - d.longest); i < end; i++) {
      const t = d.trips[i];
      if (t.path < 0 || now >= t.end) continue;
      const route = d.patterns[t.pattern].route;
      if (shown.has(route[1])) out.push({trip: t, route, ...where(t, now)});
    }
    return out;
  }

  // ---- Drawing: every car is one box, drawn many times ----
  const VERTEX = `#version 300 es
    uniform mat4 u_matrix; in vec3 a_box; in vec3 a_normal; in vec4 a_place; in vec4 a_size; in vec4 a_colour;
    out vec3 v_colour; out vec3 v_box; out float v_shade; flat out vec4 v_kind;
    void main() {
      float c = cos(a_place.w), s = sin(a_place.w);
      vec2 p = vec2(a_box.x * a_size.x, a_box.y * a_size.y);
      gl_Position = u_matrix * vec4(a_place.x + p.x * c - p.y * s, a_place.y + p.x * s + p.y * c, a_place.z + a_box.z * a_size.z, 1.0);
      vec3 n = vec3(a_normal.x * c - a_normal.y * s, a_normal.x * s + a_normal.y * c, a_normal.z);
      v_shade = 0.68 + 0.36 * max(0.0, dot(n, vec3(-0.45, 0.6, 0.66)));
      v_colour = a_colour.rgb; v_box = a_box; v_kind = vec4(a_normal.z, a_colour.a, a_size.x, a_size.w);
    }`;
  const FRAGMENT = `#version 300 es
    precision highp float; in vec3 v_colour; in vec3 v_box; in float v_shade; flat in vec4 v_kind; out vec4 colour;
    void main() {
      vec3 c = v_colour;
      if (v_kind.x < 0.5) {
        float glass = smoothstep(0.42, 0.46, v_box.z) * (1.0 - smoothstep(0.80, 0.84, v_box.z));
        c = mix(c, vec3(0.13, 0.17, 0.21), glass * 0.9);
      } else c = mix(c, vec3(1.0), 0.25);
      if (v_kind.w > 0.5) c = mix(c, vec3(1.0), 0.45);
      colour = vec4(c * v_shade, 1.0) * v_kind.y;
    }`;

  function box() {
    const out = [], face = (n, a, b, c, e) => [a, b, c, a, c, e].forEach(p => out.push(...p, ...n));
    const [x0, x1, y0, y1] = [-0.485, 0.485, -0.5, 0.5];
    face([0, 0, 1], [x0, y0, 1], [x1, y0, 1], [x1, y1, 1], [x0, y1, 1]);
    face([1, 0, 0], [x1, y0, 0], [x1, y1, 0], [x1, y1, 1], [x1, y0, 1]); face([-1, 0, 0], [x0, y0, 0], [x0, y1, 0], [x0, y1, 1], [x0, y0, 1]);
    face([0, 1, 0], [x0, y1, 0], [x1, y1, 0], [x1, y1, 1], [x0, y1, 1]); face([0, -1, 0], [x0, y0, 0], [x1, y0, 0], [x1, y0, 1], [x0, y0, 1]);
    return new Float32Array(out);
  }

  const layer = {
    id: 'vehicles', type: 'custom', renderingMode: '3d',
    onAdd(_, context) {
      gl = context;
      const make = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      program = gl.createProgram();
      gl.attachShader(program, make(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, make(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      at = gl.getUniformLocation(program, 'u_matrix');
      vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, box(), gl.STATIC_DRAW);
      const link = (name, n, stride, offset, each) => { const l = gl.getAttribLocation(program, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, stride, offset); gl.vertexAttribDivisor(l, each); };
      link('a_box', 3, 24, 0, 0); link('a_normal', 3, 24, 12, 0);
      cars = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cars);
      link('a_place', 4, 48, 0, 1); link('a_size', 4, 48, 16, 1); link('a_colour', 4, 48, 32, 1);
      gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    },
    render(_, args) {
      if (!on || !d) return;
      const c = map.getCenter(), mid = maplibregl.MercatorCoordinate.fromLngLat(c, 0), cx = (mid.x - d.origin.x) / d.unit, cy = (mid.y - d.origin.y) / d.unit;
      // Far away, vehicles are drawn larger than life, or nobody would see them.
      const pixel = 40075016.7 * Math.cos(c.lat * Math.PI / 180) / (512 * 2 ** map.getZoom()), big = Math.max(1, pixel * 0.9);
      const street = [], under = [];
      live = running(clock);
      for (const v of live) {
        const k = KINDS[v.route[1]], p = d.paths[v.trip.path], metro = v.route[1] === 'Metro', list = metro ? under : street, col = rgb(colourOf(v.route));
        const many = big > 3 ? 1 : k.cars, long = big > 3 ? k.car * Math.min(k.cars, 2.5) : k.car, hot = picked && picked.trip === v.trip ? 1 : 0;
        for (let i = 0; i < many; i++) {
          const q = point(p, v.go - (i + 0.5) * long * big);
          list.push(q[0] - cx, q[1] - cy, metro ? 0.1 : 0.25, q[2], long * big, k.wide * Math.max(1, big * 1.25), metro ? 0.5 : k.high * big, hot, ...col, metro ? 0.8 : 1);
          if (!i) { v.x = q[0]; v.y = q[1]; }
        }
      }
      const m = args.defaultProjectionData.mainMatrix, s = d.unit, t = new Float32Array(16);
      for (let i = 0; i < 4; i++) { t[i] = m[i] * s; t[4 + i] = m[4 + i] * s; t[8 + i] = m[8 + i] * s; t[12 + i] = m[i] * mid.x + m[4 + i] * mid.y + m[12 + i]; }
      gl.useProgram(program); gl.uniformMatrix4fv(at, false, t); gl.bindVertexArray(vao); gl.disable(gl.CULL_FACE);
      const paint = list => { if (!list.length) return; gl.bindBuffer(gl.ARRAY_BUFFER, cars); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.DYNAMIC_DRAW); gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, list.length / 12); };
      gl.disable(gl.BLEND); paint(street);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST); paint(under);      // the metro shows through the city
      gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    },
  };

  // ---- Lines and stops ----
  function addMap(label) {
    const seen = new Map();
    for (const t of d.trips) if (t.path >= 0 && !seen.has(t.path)) seen.set(t.path, d.patterns[t.pattern].route);
    const lines = [...seen].map(([i, r]) => ({type: 'Feature', properties: {kind: r[1], line: r[0], colour: colourOf(r), path: i}, geometry: {type: 'LineString', coordinates: d.paths[i].ll}}));
    const rail = new Set(d.patterns.filter(p => p.route[1] === 'Metro').flatMap(p => p.stops));
    const credit = 'Timetable: <a href="https://dati.comune.milano.it/dataset/ds929-orari-del-trasporto-pubblico-locale-nel-comune-di-milano-in-formato-gtfs" target="_blank" rel="noopener">AMAT / ATM, Comune di Milano</a>, adapted';
    map.addSource('lines', {type: 'geojson', data: {type: 'FeatureCollection', features: lines}, attribution: credit});
    map.addSource('stops', {type: 'geojson', data: {type: 'FeatureCollection', features: d.stops.map((s, i) => ({type: 'Feature', id: i, properties: {name: s.name, metro: rail.has(i)}, geometry: {type: 'Point', coordinates: s.ll}}))}});
    const line = (id, filter, paint, before, extra) => map.addLayer({id, type: 'line', source: 'lines', filter, layout: {'line-join': 'round', 'line-cap': 'round'}, paint: {'line-color': ['get', 'colour'], ...paint}, ...extra}, before);
    line('t-bus', ['in', ['get', 'kind'], ['literal', ['Bus', 'Night']]], {'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.6, 17, 2.5], 'line-opacity': 0.45}, 'dbt', {minzoom: 12.5});
    line('t-tram', ['==', ['get', 'kind'], 'Tram'], {'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 17, 3.5], 'line-opacity': 0.75}, 'dbt');
    line('t-metro', ['==', ['get', 'kind'], 'Metro'], {'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 17, 5], 'line-opacity': 0.5}, label);
    line('t-picked', ['==', ['get', 'path'], -1], {'line-width': 5, 'line-opacity': 0.9}, label);
    map.addLayer({id: 't-stops', type: 'circle', source: 'stops', minzoom: 14.5, paint: {'circle-radius': ['interpolate', ['linear'], ['zoom'], 14.5, 2.5, 18, 6], 'circle-color': '#ffffff',
      'circle-stroke-color': ['case', ['get', 'metro'], '#c0392b', '#2a2622'], 'circle-stroke-width': 2, 'circle-pitch-alignment': 'map'}}, label);
    map.addLayer(layer, label);
    ['t-stops'].forEach(l => { map.on('mouseenter', l, () => { map.getCanvas().style.cursor = 'pointer'; }); map.on('mouseleave', l, () => { map.getCanvas().style.cursor = ''; }); });
  }

  function layers() {
    const see = (id, yes) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', yes ? 'visible' : 'none');
    see('t-metro', on && shown.has('Metro')); see('t-tram', on && shown.has('Tram')); see('t-stops', on); see('t-picked', on); see('vehicles', on);
    see('t-bus', on && (shown.has('Bus') || shown.has('Night')));
    if (map.getLayer('t-bus')) map.setFilter('t-bus', ['in', ['get', 'kind'], ['literal', ['Bus', 'Night'].filter(k => shown.has(k))]]);
    map.triggerRepaint();
  }

  // ---- What was clicked ----
  let box2 = null, minute = -1;
  const add = (tag, text, to) => { const e = document.createElement(tag); e.textContent = text; to.append(e); return e; };

  function describe() {
    if (!picked || !box2) return;
    const {trip} = picked, p = d.patterns[trip.pattern], v = where(trip, clock), next = v.waiting ? v.stop : v.stop + 1, over = clock >= trip.end || clock < trip.start;
    box2.replaceChildren();
    add('strong', KINDS[p.route[1]].name + ' ' + p.route[0], box2);
    const dl = add('dl', '', box2), row = (a, b) => { add('dt', a, dl); add('dd', b, dl); };
    row('To', d.stops[p.stops[p.stops.length - 1]].name);
    if (over) row('Status', 'This trip is not running at ' + time(clock));
    else if (next < p.stops.length) {
      const last = next === p.stops.length - 1;
      row(v.waiting ? 'At stop' : 'Next stop', d.stops[p.stops[next]].name);
      row(v.waiting ? (last ? 'Status' : 'Leaves') : 'Timetable', v.waiting && last ? 'End of the line' : time(trip.start + trip.times[2 * next + 1]));
    }
    add('p', 'Position and waiting time are estimated from the timetable, not live.' + (p.route[1] === 'Metro' ? ' Trains run underground; their depth is not known.' : ''), box2);
    const b = add('button', follow ? 'Stop following' : 'Follow', box2);
    b.type = 'button'; b.disabled = over; b.onclick = () => { follow = !follow; describe(); map.triggerRepaint(); };
  }

  function board(i, box) {                // next departures at a stop
    const list = [];
    for (const [pi, k] of d.serves[i]) for (const t of d.byPattern[pi]) { const at = t.start + t.times[2 * k + 1], wait = ((at - clock) % DAY + DAY) % DAY; if (at >= 0 && at < DAY + 14400 && wait < 5400 && at >= clock) list.push([at, d.patterns[pi]]); }
    list.sort((a, b) => a[0] - b[0]);
    add('strong', d.stops[i].name, box);
    const names = [...new Set(d.serves[i].map(([p]) => KINDS[d.patterns[p].route[1]].name + ' ' + d.patterns[p].route[0]))];
    add('p', names.slice(0, 12).join(', ') + (names.length > 12 ? ' and ' + (names.length - 12) + ' more' : ''), box);
    if (!list.length) add('p', 'No departures in the next 90 minutes.', box);
    else { add('p', 'Scheduled after ' + time(clock) + ':', box); const dl = add('dl', '', box); list.slice(0, 6).forEach(([t, p]) => { add('dt', time(t), dl); add('dd', p.route[0] + ' to ' + d.stops[p.stops[p.stops.length - 1]].name, dl); }); }
  }

  function drop() { picked = null; follow = false; box2 = null; if (map && map.getLayer('t-picked')) map.setFilter('t-picked', ['==', ['get', 'path'], -1]); }

  // Returns true when the click hit a vehicle or a stop.
  function click(e, box) {
    drop();
    if (!on || !d) return false;
    let best = null;
    for (const v of live) {
      if (v.x === undefined) continue;
      const c = new maplibregl.MercatorCoordinate(d.origin.x + v.x * d.unit, d.origin.y + v.y * d.unit, 0), s = map.project(c.toLngLat()), r = Math.hypot(s.x - e.point.x, s.y - e.point.y);
      if (r < 16 && (!best || r < best.r)) best = {r, trip: v.trip};
    }
    if (best) {
      picked = best; box2 = box;
      map.setFilter('t-picked', ['==', ['get', 'path'], best.trip.path]);
      describe();
      return true;
    }
    const s = map.getZoom() >= 14.5 && map.queryRenderedFeatures([[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]], {layers: ['t-stops']})[0];
    if (s) { box.replaceChildren(); board(s.id, box); return true; }
    return false;
  }

  // ---- Clock ----
  function label() {
    el('tclock').textContent = time(clock);
    if (document.activeElement !== el('tslide') || playing) el('tslide').value = Math.floor(clock / 60);
    el('tslide').setAttribute('aria-valuetext', time(clock));
    el('tcount').textContent = live.length.toLocaleString('en') + ' running';
    if (picked && Math.floor(clock / 5) !== minute) { minute = Math.floor(clock / 5); if (!box2.contains(document.activeElement)) describe(); }
  }

  function tick(now) {
    if (!on) return;
    requestAnimationFrame(tick);
    const gone = now - last;
    if (gone < 32) return;                // about 30 pictures a second is enough
    last = now;
    if (!playing || document.hidden) return;
    clock = (clock + Math.min(gone, 200) / 1000 * speed) % DAY;
    if (follow && picked && !map.isMoving()) {
      const t = picked.trip;
      if (clock >= t.end || clock < t.start) { follow = false; describe(); }
      else { const q = point(d.paths[t.path], where(t, clock).go), c = new maplibregl.MercatorCoordinate(d.origin.x + q[0] * d.unit, d.origin.y + q[1] * d.unit, 0); map.jumpTo({center: c.toLngLat()}); }
    }
    map.triggerRepaint(); label();
  }

  function play(yes) { playing = yes; el('tplay').textContent = yes ? 'Pause' : 'Play'; }

  async function toggle(say) {
    if (loading) return;
    if (!map.getSource('lines')) {
      loading = true; el('transport').textContent = 'Loading…';
      try {
        await prepare();
        const now = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'}).format(new Date()).split(':').map(Number);
        clock = now[0] * 3600 + now[1] * 60 + now[2];
        addMap(toggle.label);
      } catch (e) { console.error(e); say('The transport data did not load. Check the connection and try again.', true); return; }
      finally { loading = false; el('transport').textContent = 'Transport'; }
    }
    on = !on;
    el('transport').setAttribute('aria-pressed', on);
    el('timebar').hidden = !on;
    document.body.classList.toggle('timed', on);
    drop(); layers();
    if (on) { play(!matchMedia('(prefers-reduced-motion: reduce)').matches); live = running(clock); label(); requestAnimationFrame(tick); }
  }

  function start(m, before, say, cleared) {
    map = m; toggle.label = before;
    el('transport').disabled = false;
    el('transport').onclick = async () => { cleared(); await toggle(say); };
    el('tplay').onclick = () => play(!playing);
    el('tslide').oninput = e => { clock = +e.target.value * 60; live = running(clock); map.triggerRepaint(); label(); if (picked) describe(); };
    el('tspeed').onchange = e => { speed = +e.target.value; };
    document.querySelectorAll('#tkinds input').forEach(i => { i.onchange = () => { if (i.checked) shown.add(i.value); else shown.delete(i.value); live = running(clock); layers(); label(); }; });
    map.on('dragstart', () => { if (follow) { follow = false; describe(); } });
  }

  return {start, click, drop, near, test: {at: s => { clock = s; live = running(s); map.triggerRepaint(); label(); }, play, live: () => live, data: () => d, where, point}};
})();
