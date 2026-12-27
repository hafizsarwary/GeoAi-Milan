/* GeoAI Milano, step 8: a day of public transport, played from the timetable.
   MIT licence. The timetable gives one time for each stop, when the vehicle
   leaves. How long it waits there, and how it speeds up and slows down, is estimated.
   They are not live. Data: AMAT / ATM timetable, Comune di Milano. */
'use strict';
const Transport = (() => {
  // Sizes in metres: length of one car, number of cars, width, height.
  const KINDS = {Metro: {name: 'Metro', colour: '#c0392b', car: 17.5, cars: 6, wide: 2.85, high: 3.6}, Tram: {name: 'Tram', colour: '#e8590c', car: 7, cars: 4, wide: 2.4, high: 3.5},
    Bus: {name: 'Bus', colour: '#0b7285', car: 12, cars: 1, wide: 2.55, high: 3.2}, Night: {name: 'Night bus', colour: '#6741d9', car: 12, cars: 1, wide: 2.55, high: 3.2}};
  const LINES = {M1: '#d6262b', M2: '#4a9c3e', M3: '#d9a400', M4: '#1c4fa1', M5: '#8c6bb1'};
  // Seconds at a stop: an estimate, because the timetable does not say. Never
  // more than a third of the time since the stop before, and shorter when the
  // vehicle would have to drive faster than PACE (metres a second, on average).
  const WAIT = {Metro: 25, Tram: 20, Bus: 15, Night: 15}, PACE = {Metro: 14, Tram: 8.5, Bus: 9, Night: 10}, RAMP = 12;
  const DAY = 86400, el = id => document.getElementById(id);
  let map, gl, program, vao, cars, at, flat, spots, halo, d = null, on = false, loading = false;
  let clock = 0, shown = new Set(Object.keys(KINDS)), picked = null, follow = false, live = [];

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

  // ---- Drawing: every car is one rounded body, drawn many times ----
  const VERTEX = `#version 300 es
    uniform mat4 u_matrix; uniform float u_flat; in vec3 a_box; in vec3 a_normal; in vec4 a_place; in vec4 a_size; in vec4 a_colour; in vec4 a_look; uniform vec3 u_sun; uniform vec2 u_cast;
    out vec3 v_box; out vec3 v_normal; out float v_light; flat out vec4 v_colour; flat out vec4 v_look; flat out vec3 v_size;
    void main() {
      float c = cos(a_place.w), s = sin(a_place.w);
      vec3 p = a_box * a_size.xyz;
      // A slanted front on the first car, and a slanted back on the last.
      if (a_box.x > 0.49) p.x -= a_look.y * a_box.z * a_size.z * 0.30;
      if (a_box.x < -0.49) p.x += a_look.z * a_box.z * a_size.z * 0.22;
      vec2 at = a_place.xy + vec2(p.x * c - p.y * s, p.x * s + p.y * c);
      at += u_flat * u_cast * p.z;                  // the shadow, flat on the street
      gl_Position = u_matrix * vec4(at, mix(a_place.z + p.z, 0.05, u_flat), 1.0);
      vec3 n = vec3(a_normal.x * c - a_normal.y * s, a_normal.x * s + a_normal.y * c, a_normal.z);
      v_light = 0.70 + 0.36 * max(0.0, dot(n, u_sun));
      v_box = a_box; v_normal = a_normal; v_colour = a_colour; v_look = a_look; v_size = vec3(a_size.xy, a_size.w);
    }`;
  const FRAGMENT = `#version 300 es
    precision highp float; uniform float u_flat; uniform float u_dark; uniform vec3 u_tint; uniform vec4 u_awake; in vec3 v_box; in vec3 v_normal; in float v_light; flat in vec4 v_colour; flat in vec4 v_look; flat in vec3 v_size; out vec4 colour;
    float span(float x, float a, float b) { float w = max(fwidth(x), 1e-4) * 0.8; return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
    void main() {
      if (u_flat > 0.5) { colour = vec4(0.05, 0.07, 0.13, 1.0) * u_dark; return; }
      vec3 paint = v_colour.rgb, glass = vec3(0.10, 0.13, 0.17), c = paint, glow = vec3(0.0); float z = v_box.z, kind = v_look.x, light = v_light, night = u_awake.w;
      if (kind > 2.5) { c = vec3(0.17, 0.18, 0.20) * (0.8 + 0.4 * step(0.5, fract(v_box.x * 5.0))); }      // the joint between two cars
      else if (v_normal.z > 0.9) {                            // roof, with its machines
        c = mix(paint, vec3(0.98), 0.86);
        float unit = max(span(v_box.x, -0.36, -0.12), span(v_box.x, 0.12, 0.36)) * span(v_box.y, -0.20, 0.20);
        c = mix(c, vec3(0.55, 0.58, 0.61), unit * 0.9);
      } else if (abs(v_normal.x) > 0.6) {                     // front, back, or the end of a middle car
        bool face = v_normal.x > 0.0 ? v_look.y > 0.5 : v_look.z > 0.5;
        if (!face) c = vec3(0.2);
        else {
          c = mix(c, glass, span(z, 0.42, 0.86) * span(v_box.y, -0.40, 0.40));
          float lamp = 1.0 - smoothstep(0.045, 0.065, length(vec2((abs(v_box.y) - 0.33) * 0.8, z - 0.27)));
          vec3 bulb = v_normal.x > 0.0 ? vec3(1.0, 0.97, 0.82) : vec3(0.95, 0.10, 0.08);
          c = mix(c, bulb, lamp); light = mix(light, 1.0, lamp); glow = bulb * lamp + vec3(1.0, 0.86, 0.60) * 0.35 * span(z, 0.42, 0.86) * span(v_box.y, -0.40, 0.40);
        }
      } else {                                                // sides: skirt, stripe, windows, doors
        float cars = v_look.w, m = v_box.x * cars, near = 1.0 - smoothstep(0.15, 0.6, fwidth(m));
        c = mix(c, vec3(0.97), span(z, 0.34, 0.40));
        float post = near * (1.0 - smoothstep(0.05, 0.08, abs(fract(m / 1.5) - 0.5) * 1.5)), windows = span(z, 0.45, 0.82) * span(v_box.x, -0.46, 0.46);
        c = mix(c, mix(glass, paint, post), windows); glow = vec3(1.0, 0.90, 0.68) * windows * (1.0 - post);
        float doors = kind < 0.5 ? 4.4 : kind < 1.5 ? 3.5 : 5.2, q = abs(fract(m / doors) - 0.5) * doors, door = near * (1.0 - smoothstep(0.62, 0.68, q)) * span(z, 0.13, 0.86) * span(v_box.x, -0.45, 0.45);
        vec3 leaf = mix(mix(paint, vec3(1.0), 0.72), glass, span(z, 0.40, 0.80) * smoothstep(0.08, 0.12, q));
        c = mix(c, leaf, door); glow = mix(glow, vec3(1.0, 0.90, 0.68) * span(z, 0.40, 0.80) * smoothstep(0.08, 0.12, q), door);
        c = mix(c, vec3(0.16), 1.0 - smoothstep(0.13, 0.16, z));
        if (kind > 1.5) { float wheel = length(vec2(abs(m) - cars * 0.29, (z - 0.13) * 3.2)); c = mix(c, wheel < 0.22 ? vec3(0.62) : vec3(0.08), near * (1.0 - smoothstep(0.46, 0.52, wheel))); }
      }
      if (v_size.z > 0.5) c = mix(c, vec3(1.0), 0.32);        // the chosen one
      colour = vec4(c * light * max(u_tint, vec3(0.24)) + glow * night, 1.0);
    }`;
  // Light around a vehicle and in front of it, added to the street at night.
  const HALO = [`#version 300 es
    layout(location=0) in vec2 a_at; layout(location=1) in vec4 a_place; layout(location=2) in vec4 a_size; layout(location=3) in vec4 a_tone; uniform mat4 u_matrix; out vec2 v_at; flat out vec4 v_tone;
    void main() { float c = cos(a_place.w), s = sin(a_place.w); vec2 p = a_at * a_size.xy; v_at = a_at; v_tone = a_tone; gl_Position = u_matrix * vec4(a_place.x + p.x * c - p.y * s, a_place.y + p.x * s + p.y * c, a_place.z, 1.0); }`,
    `#version 300 es
    precision highp float; uniform vec4 u_awake; in vec2 v_at; flat in vec4 v_tone; out vec4 colour;
    void main() {
      float r = dot(v_at, v_at), light = v_tone.a < 0.5 ? exp(-r * 4.5) * 0.55 + exp(-r * 55.0) * 0.8 : exp(-v_at.y * v_at.y / (0.02 + 0.16 * (v_at.x + 1.0))) * smoothstep(-1.0, -0.86, v_at.x) * pow(max(0.0, 0.5 - 0.5 * v_at.x), 1.3) * 0.8;
      colour = vec4(v_tone.rgb * light * (1.0 - smoothstep(0.8, 1.0, v_tone.a < 0.5 ? r : v_at.x)) * u_awake.w, 0.0);
    }`];

  function box() {                        // a car from -0.5 to 0.5, with rounded edges
    const side = [[-0.45, 0.07], [-0.5, 0.16], [-0.5, 0.80], [-0.43, 0.95], [-0.27, 1], [0.27, 1], [0.43, 0.95], [0.5, 0.80], [0.5, 0.16], [0.45, 0.07]], out = [];
    const ring = (x, k) => side.map(([y, z]) => [x, y * k, 0.07 + (z - 0.07) * (k < 1 ? 0.97 : 1)]), rings = [ring(-0.5, 0.86), ring(-0.475, 1), ring(0.475, 1), ring(0.5, 0.86)];
    const face = (n, ...p) => p.forEach(q => out.push(...q, ...n));
    for (let i = 0; i < 3; i++) for (let j = 0; j < side.length; j++) {
      const k = (j + 1) % side.length, dy = side[k][0] - side[j][0], dz = side[k][1] - side[j][1], l = Math.hypot(dy, dz), tilt = i === 1 ? 0 : i ? 0.5 : -0.5, w = Math.hypot(1, tilt), n = [tilt / w, -dz / l / w, dy / l / w];
      face(n, rings[i][j], rings[i + 1][j], rings[i + 1][k], rings[i][j], rings[i + 1][k], rings[i][k]);
    }
    for (const [r, x] of [[rings[0], -1], [rings[3], 1]]) for (let j = 1; j < side.length - 1; j++) face([x, 0, 0], r[0], r[j], r[j + 1]);
    return new Float32Array(out);
  }
  let corners = 0;

  const layer = {
    id: 'vehicles', type: 'custom', renderingMode: '3d',
    onAdd(_, context) {
      gl = context;
      const make = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      program = gl.createProgram();
      gl.attachShader(program, make(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, make(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      spots = {}; for (const n of ['u_sun', 'u_tint', 'u_awake', 'u_cast', 'u_dark']) spots[n] = gl.getUniformLocation(program, n);
      halo = {p: gl.createProgram()}; gl.attachShader(halo.p, make(gl.VERTEX_SHADER, HALO[0])); gl.attachShader(halo.p, make(gl.FRAGMENT_SHADER, HALO[1])); gl.linkProgram(halo.p);
      if (!gl.getProgramParameter(halo.p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(halo.p));
      halo.matrix = gl.getUniformLocation(halo.p, 'u_matrix'); halo.u_awake = gl.getUniformLocation(halo.p, 'u_awake');
      halo.vao = gl.createVertexArray(); halo.list = gl.createBuffer(); gl.bindVertexArray(halo.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, halo.list); [1, 2, 3].forEach(i => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, 16 * (i - 1)); gl.vertexAttribDivisor(i, 1); });
      at = gl.getUniformLocation(program, 'u_matrix'); flat = gl.getUniformLocation(program, 'u_flat');
      vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); const body = box(); corners = body.length / 6; gl.bufferData(gl.ARRAY_BUFFER, body, gl.STATIC_DRAW);
      const link = (name, n, stride, offset, each) => { const l = gl.getAttribLocation(program, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, stride, offset); gl.vertexAttribDivisor(l, each); };
      link('a_box', 3, 24, 0, 0); link('a_normal', 3, 24, 12, 0);
      cars = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cars);
      link('a_place', 4, 64, 0, 1); link('a_size', 4, 64, 16, 1); link('a_colour', 4, 64, 32, 1); link('a_look', 4, 64, 48, 1);
      gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    },
    render(_, args) {
      if (!on || !d) return;
      const c = map.getCenter(), mid = maplibregl.MercatorCoordinate.fromLngLat(c, 0), cx = (mid.x - d.origin.x) / d.unit, cy = (mid.y - d.origin.y) / d.unit;
      // Far away, vehicles are drawn larger than life, or nobody would see them.
      const pixel = 40075016.7 * Math.cos(c.lat * Math.PI / 180) / (512 * 2 ** map.getZoom()), zoom = map.getZoom();
      // A vehicle is at least as wide as its line on the screen, so it stands out; its length grows less.
      const onLine = (w0, w1) => pixel * (w0 + (w1 - w0) * Math.max(0, Math.min(1, (1.4 ** (zoom - 11) - 1) / (1.4 ** 7 - 1)))), least = {Metro: onLine(4.6, 13), Tram: onLine(3.4, 10.5), Bus: onLine(2.8, 7), Night: onLine(2.8, 7)};
      const street = [], under = [], glows = [], deep = [], sky = City.on() ? Light.state() : null, night = sky ? sky.lamps : 0;
      live = running(clock);
      for (const v of live) {
        const k = KINDS[v.route[1]], p = d.paths[v.trip.path], metro = v.route[1] === 'Metro', list = metro ? under : street, col = rgb(colourOf(v.route));
        // From far away a long train becomes three cars, so its shape stays readable.
        const size = Math.max(1, least[v.route[1]] / k.wide), far = size > 3, many = far ? Math.min(k.cars, 3) : k.cars, wide = k.wide * size, high = k.high * size, long = Math.max(k.car * (1 + (size - 1) * 0.45) * (far ? Math.min(k.cars, 2.6) / many : 1), wide * 1.9), hot = picked && picked.trip === v.trip ? 1 : 0, type = metro ? 0 : v.route[1] === 'Tram' ? 1 : 2;
        for (let i = 0; i < many; i++) {
          // Each car stands on two points of the track, so the train bends in curves.
          const a = point(p, v.go - (i + 0.18) * long), b = point(p, v.go - (i + 0.82) * long), x = (a[0] + b[0]) / 2 - cx, y = (a[1] + b[1]) / 2 - cy, turn = Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.1 ? Math.atan2(a[1] - b[1], a[0] - b[0]) : a[2];
          list.push(x, y, 0.1, turn, long * (many > 1 ? 0.95 : 1), wide, high, hot, ...col, 1, type, i ? 0 : 1, i === many - 1 ? 1 : 0, k.car);
          if (i) { const j = point(p, v.go - i * long); list.push(j[0] - cx, j[1] - cy, 0.1, j[2], long * 0.12, wide * 0.8, high * 0.92, 0, ...col, 1, 3, 0, 0, 1); }
          if (!i) { v.x = x + cx; v.y = y + cy; }
          if (night > 0 && !i) {          // headlights
            const f = point(p, v.go), reach = Math.max(11, wide * 3.2);
            (metro ? deep : glows).push(f[0] - cx + Math.cos(turn) * reach, f[1] - cy + Math.sin(turn) * reach, 0.2, turn, reach, reach * 0.42, 0, 0, 1, 0.94, 0.76, 1);
          }
          if (night > 0 && (i === many >> 1 || many === 1)) { const r = Math.max(long * many * 0.5, pixel * 15); (metro ? deep : glows).push(x, y, 0.15, turn, r + wide, Math.max(wide * 2.6, pixel * 13), 0, 0, ...col.map(q => 0.25 + 0.75 * q), 0); }
        }
      }
      const m = args.defaultProjectionData.mainMatrix, s = d.unit, t = new Float32Array(16);
      for (let i = 0; i < 4; i++) { t[i] = m[i] * s; t[4 + i] = m[4 + i] * s; t[8 + i] = m[8 + i] * s; t[12 + i] = m[i] * mid.x + m[4 + i] * mid.y + m[12 + i]; }
      const shine = (list, front) => {
        if (!list.length) return;
        gl.useProgram(halo.p); gl.uniformMatrix4fv(halo.matrix, false, t); gl.uniform4fv(halo.u_awake, sky.awake); gl.bindVertexArray(halo.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, halo.list); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.DYNAMIC_DRAW);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false); if (front) gl.depthRange(0, 0.02);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, list.length / 12);
        gl.depthRange(0, 1); gl.depthMask(true); gl.disable(gl.BLEND);
      };
      gl.disable(gl.CULL_FACE); shine(glows); shine(deep, true);
      gl.useProgram(program); gl.uniformMatrix4fv(at, false, t); gl.bindVertexArray(vao);
      gl.uniform3fv(spots.u_sun, sky ? sky.dir : [-0.45, 0.6, 0.66]); gl.uniform3fv(spots.u_tint, sky ? sky.tint : [1, 1, 1]); gl.uniform4fv(spots.u_awake, sky ? sky.awake : [0, 0, 0, 0]); gl.uniform2fv(spots.u_cast, sky ? sky.shadow : [0.5, -0.66]); gl.uniform1f(spots.u_dark, sky ? 0.34 * sky.day : 0.34);
      const fill = list => { gl.bindBuffer(gl.ARRAY_BUFFER, cars); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.DYNAMIC_DRAW); };
      const paint = (list, shadow) => { gl.uniform1f(flat, shadow); gl.drawArraysInstanced(gl.TRIANGLES, 0, corners, list.length / 16); };
      if (street.length) {
        fill(street);
        gl.disable(gl.BLEND); paint(street, 0);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); paint(street, 1); gl.depthMask(true);
      }
      // The metro shows through the city: it gets the front slice of the depth range.
      if (under.length) { fill(under); gl.disable(gl.BLEND); gl.depthRange(0, 0.02); paint(under, 0); gl.depthRange(0, 1); }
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
    // Each line is a dark edge, the colour, and a light middle.
    const width = (z0, w0, z1, w1) => ['interpolate', ['exponential', 1.4], ['zoom'], z0, w0, z1, w1], bus = ['in', ['get', 'kind'], ['literal', ['Bus', 'Night']]], tram = ['==', ['get', 'kind'], 'Tram'], metro = ['==', ['get', 'kind'], 'Metro'];
    line('t-bus', bus, {'line-width': width(12.5, 0.7, 18, 5), 'line-opacity': 0.55}, 'dbt', {minzoom: 12.5});
    line('t-tram-edge', tram, {'line-color': '#7c2d06', 'line-width': width(11, 1.4, 18, 10)}, 'dbt');
    line('t-tram', tram, {'line-width': width(11, 0.9, 18, 7)}, 'dbt');
    line('t-tram-mid', tram, {'line-color': '#ffc9a3', 'line-width': width(14, 0.4, 18, 2.2)}, 'dbt', {minzoom: 14.5});
    line('t-metro-edge', metro, {'line-color': '#ffffff', 'line-width': width(11, 3.4, 18, 12), 'line-opacity': 0.85}, label);
    line('t-metro', metro, {'line-width': width(11, 2, 18, 8), 'line-opacity': 0.9}, label);
    line('t-picked', ['==', ['get', 'path'], -1], {'line-width': width(11, 4, 18, 12), 'line-opacity': 0.9}, label);
    const dot = (id, filter, radius, ring, stroke, minzoom) => map.addLayer({id, type: 'circle', source: 'stops', filter, minzoom, paint: {'circle-radius': radius, 'circle-color': '#ffffff', 'circle-stroke-color': stroke, 'circle-stroke-width': ring, 'circle-pitch-alignment': 'map'}}, label);
    dot('t-stops', ['!', ['get', 'metro']], width(14.5, 2.4, 18, 7), width(14.5, 1.5, 18, 3.5), '#2a2622', 14.5);
    dot('t-stations', ['get', 'metro'], width(11.5, 2.2, 18, 11), width(11.5, 1.4, 18, 5), '#2a2622', 11.5);
    map.addLayer(layer, label);
    ['t-stops', 't-stations'].forEach(l => { map.on('mouseenter', l, () => { map.getCanvas().style.cursor = 'pointer'; }); map.on('mouseleave', l, () => { map.getCanvas().style.cursor = ''; }); });
  }

  function layers() {
    const see = (id, yes) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', yes ? 'visible' : 'none');
    ['t-metro', 't-metro-edge', 't-stations'].forEach(i => see(i, on && shown.has('Metro'))); ['t-tram', 't-tram-edge', 't-tram-mid'].forEach(i => see(i, on && shown.has('Tram'))); see('t-stops', on); see('t-picked', on); see('vehicles', on);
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
    const s = map.queryRenderedFeatures([[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]], {layers: ['t-stations', 't-stops']})[0];
    if (s) { box.replaceChildren(); board(s.id, box); return true; }
    return false;
  }

  // ---- The clock (see light.js) moves everything ----
  // When does each kind run? The longest pause of the day, longer than 30 minutes.
  function hours() {
    for (const k of Object.keys(KINDS)) {
      const list = d.trips.filter(t => t.path >= 0 && d.patterns[t.pattern].route[1] === k).map(t => [t.start, t.end]).sort((a, b) => a[0] - b[0]);
      const busy = new Uint8Array(1440);
      for (const [a, b] of list) for (let m = Math.max(0, Math.floor(a / 60)); m <= Math.min(1439, Math.floor((b - 1) / 60)); m++) busy[m] = 1;
      let best = 0, from = -1;
      for (let i = 0, run = 0; i < 2880; i++) { run = busy[i % 1440] ? 0 : run + 1; if (run > best && run < 1440) { best = run; from = i - run + 1; } }
      KINDS[k].open = best > 30 ? {last: from % 1440, first: (from + best) % 1440} : null;
    }
  }
  const at2 = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

  function label() {
    const count = {};
    for (const t of all) count[t] = (count[t] || 0) + 1;
    for (const [k, v] of Object.entries(KINDS)) {
      const e = document.querySelector('#tkinds input[value=' + k + ']').parentNode.querySelector('span'), n = count[k] || 0, m = Math.floor(clock / 60);
      const soon = v.open && n && (v.open.last - m + 1440) % 1440 <= 180;
      e.textContent = n ? n.toLocaleString('en') + (soon ? ', until ' + at2(v.open.last) : '') : v.open ? 'from ' + at2(v.open.first) : '0';
      e.parentNode.classList.toggle('closed', !n);
    }
    el('tcount').textContent = live.length.toLocaleString('en') + ' running';
    if (picked && Math.floor(clock / 5) !== minute) { minute = Math.floor(clock / 5); if (!box2.contains(document.activeElement)) describe(); }
  }
  let all = [];
  function count() {                      // also the kinds that are switched off
    const out = [], end = from(clock + 1);
    for (let i = from(clock - d.longest); i < end; i++) { const t = d.trips[i]; if (t.path >= 0 && clock < t.end) out.push(d.patterns[t.pattern].route[1]); }
    return out;
  }

  function moved(s, still) {
    clock = s;
    if (!on || !d) return;
    live = running(clock); all = count();
    if (follow && picked && !still && !map.isMoving()) {
      const t = picked.trip;
      if (clock >= t.end || clock < t.start) { follow = false; describe(); }
      else { const q = point(d.paths[t.path], where(t, clock).go), c = new maplibregl.MercatorCoordinate(d.origin.x + q[0] * d.unit, d.origin.y + q[1] * d.unit, 0); map.jumpTo({center: c.toLngLat()}); }
    }
    label(); if (still && picked) describe();
  }

  async function toggle(say) {
    if (loading) return;
    if (!map.getSource('lines')) {
      loading = true; el('transport').textContent = 'Loading…';
      try {
        await prepare();
        hours();
        addMap(toggle.label);
      } catch (e) { console.error(e); say('The transport data did not load. Check the connection and try again.', true); return; }
      finally { loading = false; el('transport').textContent = 'Transport'; }
    }
    on = !on;
    el('transport').setAttribute('aria-pressed', on);
    drop(); layers();
    if (on) { if (Light.speed() > 60) Light.pace(10); clock = Light.clock(); live = running(clock); all = count(); label(); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) Light.play(true); }
    Light.bar();
  }

  function start(m, before, say, cleared) {
    map = m; toggle.label = before;
    el('transport').disabled = false;
    el('transport').onclick = async () => { cleared(); await toggle(say); };
    document.querySelectorAll('#tkinds input').forEach(i => { i.onchange = () => { if (i.checked) shown.add(i.value); else shown.delete(i.value); live = running(clock); layers(); label(); }; });
    map.on('dragstart', () => { if (follow) { follow = false; describe(); } });
  }

  return {start, click, drop, near, moved, on: () => on, test: {at: s => Light.go(s, true), play: yes => Light.play(yes), live: () => live, data: () => d, where, point}};
})();
