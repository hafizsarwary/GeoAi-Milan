/* GeoAI Milano: one clock for daylight, city lights and transport. MIT licence.
   Real: the position of the sun over Milan on 9 December 2026 (the day of the
   timetable), and how bright each part of the city is at night (NASA Black
   Marble, 2016, about 500 m a pixel, loaded from NASA's map service).
   Estimated: which windows are lit at which hour, and where the lamps stand
   along the real streets. The city publishes no list of lamp positions. */
'use strict';
const Light = (() => {
  const LAT = 45.4642, LON = 9.19, DAYS = 343, DAY = 86400, el = id => document.getElementById(id);      // 9 December is day 343
  const MARBLE = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/8/';
  let map, clock = 12 * 3600, playing = false, speed = 10, last = 0, looping = false, now = null, sky = '';
  const mix = (a, b, t) => a + (b - a) * t, step = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const table = (rows, x) => { let i = 0; while (i < rows.length - 2 && x > rows[i + 1][0]) i++; const [a, b] = [rows[i], rows[i + 1]], t = Math.max(0, Math.min(1, (x - a[0]) / (b[0] - a[0]))); return a.slice(1).map((v, k) => mix(v, b[k + 1], t)); };
  const time = s => String(Math.floor(s / 3600) % 24).padStart(2, '0') + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0');

  // ---- The sun over Milan: height and direction in degrees, for a local (winter) time in seconds ----
  function sun(s) {
    const g = 2 * Math.PI / 365 * (DAYS - 1 + (s / 3600 - 13) / 24), rad = Math.PI / 180;
    const shift = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const tilt = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const hour = ((s / 60 + shift + 4 * LON - 60) / 4 - 180) * rad, up = Math.sin(LAT * rad) * Math.sin(tilt) + Math.cos(LAT * rad) * Math.cos(tilt) * Math.cos(hour);
    const east = -Math.cos(tilt) * Math.sin(hour), north = Math.cos(LAT * rad) * Math.sin(tilt) - Math.sin(LAT * rad) * Math.cos(tilt) * Math.cos(hour);
    return {high: Math.asin(up) / rad, turn: (Math.atan2(east, north) / rad + 360) % 360};
  }
  function edge(from, to) {               // sunrise or sunset: the upper edge of the sun at the horizon
    for (let i = 0; i < 24; i++) { const m = (from + to) / 2; if ((sun(m).high > -0.833) === (sun(from).high > -0.833)) from = m; else to = m; }
    return from;
  }
  const rise = edge(4 * 3600, 12 * 3600), set = edge(12.5 * 3600, 20 * 3600);

  // ---- What that means for the colours ----
  // Sun height in degrees, then the light on everything: red, green, blue.
  const TINT = [[-14, 0.125, 0.145, 0.225], [-7, 0.20, 0.23, 0.35], [-2, 0.44, 0.43, 0.53], [1, 0.84, 0.73, 0.68], [5, 1, 0.91, 0.81], [12, 1, 0.97, 0.93], [20, 1, 1, 1]];
  const SKY = [[-14, 10, 14, 30, 30, 32, 52], [-7, 24, 34, 66, 92, 74, 96], [-2, 62, 84, 128, 232, 150, 106], [2, 112, 148, 190, 246, 200, 150], [8, 133, 174, 212, 226, 226, 220], [20, 143, 184, 220, 223, 233, 239]];
  // Hour, then the share of lit windows: homes, offices, shops. Estimated.
  const AWAKE = [[0, 0.17, 0.07, 0.30], [1, 0.09, 0.05, 0.22], [3, 0.04, 0.04, 0.18], [5, 0.06, 0.05, 0.20], [6.5, 0.28, 0.15, 0.35], [7.5, 0.38, 0.45, 0.7], [9, 0.22, 0.85, 0.95], [16, 0.28, 0.9, 1], [18, 0.48, 0.72, 1], [20, 0.58, 0.28, 0.75], [22, 0.46, 0.13, 0.42], [23, 0.30, 0.09, 0.34], [24, 0.17, 0.07, 0.30]];

  function work() {
    const s = sun(clock), rad = Math.PI / 180, flat = Math.cos(s.high * rad), lamps = 1 - step(-5, 1.5, s.high), day = step(-0.5, 4, s.high);
    // Below the horizon there is no sun; a soft light from above keeps the shapes readable.
    const from = s.high > 0 ? s : {high: 60, turn: s.turn}, f = Math.cos(from.high * rad);
    const dir = [f * Math.sin(from.turn * rad), -f * Math.cos(from.turn * rad), Math.sin(from.high * rad)];      // y points south
    const long = 1 / Math.tan(Math.max(2, s.high) * rad);      // metres of shadow for each metre of height; the last 2 degrees fade out
    now = {s, dir, lamps, day, tint: table(TINT, s.high), awake: [...table(AWAKE, clock / 3600), lamps], shadow: [-Math.sin(s.turn * rad) * long, Math.cos(s.turn * rad) * long], dark: 0.36 * day};
    return now;
  }
  const state = () => now || work();

  // ---- Night lights measured from space ----
  const N = 256, tx = Math.floor((LON + 180) / 360 * N), ty = Math.floor((1 - Math.asinh(Math.tan(LAT * Math.PI / 180)) / Math.PI) / 2 * N);
  let texture = null, picture = null, measured = false, failed = false, range = [-0.3, 1.1];
  function fetchMarble() {
    if (picture) return;
    picture = new Image(); picture.crossOrigin = 'anonymous';
    picture.onload = () => { measured = true; range = spread(); label(); if (texture) { texture.old = true; } if (map) map.triggerRepaint(); };
    picture.onerror = () => { failed = true; label(); console.warn('The NASA night lights did not load. The lights are the same everywhere.'); };
    picture.src = MARBLE + ty + '/' + tx + '.png';
  }
  // The darkest and brightest 5% inside the city set the scale, so that differences can be seen.
  function spread() {
    try {
      const c = document.createElement('canvas'), w = c.width = picture.naturalWidth, h = c.height = picture.naturalHeight, g = c.getContext('2d', {willReadFrequently: true}), v = [];
      g.drawImage(picture, 0, 0);
      const at = (lon, lat) => [((lon + 180) / 360 * N - tx) * w, ((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * N - ty) * h], a = at(9.04, 45.54), b = at(9.28, 45.39);
      const d = g.getImageData(Math.floor(a[0]), Math.floor(a[1]), Math.ceil(b[0] - a[0]), Math.ceil(b[1] - a[1])).data;
      for (let i = 0; i < d.length; i += 4) v.push((0.34 * d[i] + 0.33 * d[i + 1] + 0.33 * d[i + 2]) / 255);
      v.sort((x, y) => x - y);
      const lo = v[Math.floor(v.length * 0.05)], hi = v[Math.floor(v.length * 0.95)];
      return hi - lo > 0.03 ? [lo, hi] : [lo - 1, lo + 0.4];
    } catch (e) { console.warn(e); return [0.12, 0.92]; }
  }
  function bind(gl) {
    gl.activeTexture(gl.TEXTURE1);
    if (!texture || texture.old) {
      const ok = measured;
      if (!texture) texture = {t: gl.createTexture()};
      texture.old = false;
      gl.bindTexture(gl.TEXTURE_2D, texture.t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      if (ok) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([200, 200, 200, 255]));
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    } else gl.bindTexture(gl.TEXTURE_2D, texture.t);
    gl.activeTexture(gl.TEXTURE0);
  }

  // For the shaders. seen() gives the brightness of a place at night, 0 to 1.
  const GLSL = 'uniform vec3 u_sun; uniform vec3 u_tint; uniform vec4 u_awake;';
  const FIELD = 'uniform sampler2D u_marble; uniform vec2 u_range; float seen(vec2 p) { return mix(0.22, 1.0, clamp((dot(texture(u_marble, p).rgb, vec3(0.34, 0.33, 0.33)) - u_range.x) / (u_range.y - u_range.x), 0.0, 1.0)); }';
  const place = p => [(p[0] * N - tx), (p[1] * N - ty)];      // mercator 0..1 to the picture
  function uniforms(gl, at) {
    const n = state();
    if (at.u_sun) gl.uniform3fv(at.u_sun, n.dir);
    if (at.u_tint) gl.uniform3fv(at.u_tint, n.tint);
    if (at.u_awake) gl.uniform4fv(at.u_awake, n.awake);
    if (at.u_marble) { bind(gl); gl.uniform1i(at.u_marble, 1); gl.uniform2fv(at.u_range, range); }
  }

  // ---- Street lamps, along the real streets of the background map ----
  const WIDE = {motorway: 13, trunk: 12, primary: 11, secondary: 10, tertiary: 9, minor: 7, busway: 7, path: 5}, GAP = 28;
  const streets = new Map();
  let lamp = null, busy = 0;
  const LAMP = [`#version 300 es
    layout(location=0) in vec2 a_pos; layout(location=1) in vec3 a_way; uniform mat4 u_matrix; uniform vec3 u_tile; out vec2 v_pos; out vec3 v_way; out vec2 v_place;
    void main() { v_pos = a_pos; v_way = a_way; v_place = u_tile.xy + a_pos * u_tile.z; gl_Position = u_matrix * vec4(a_pos, 0.12, 1.0); }`,
    `#version 300 es
    precision highp float; uniform vec4 u_clip; uniform vec4 u_awake; ${FIELD} in vec2 v_pos; in vec3 v_way; in vec2 v_place; out vec4 colour;
    void main() {
      if (v_pos.x < u_clip.x || v_pos.y < u_clip.y || v_pos.x >= u_clip.z || v_pos.y >= u_clip.w) discard;
      float i = floor(v_way.x / ${GAP}.0), side = mod(i, 2.0) < 0.5 ? -0.42 : 0.42, px = max(fwidth(v_way.x), fwidth(v_way.y));
      vec2 d = vec2(v_way.x - (i + 0.5) * ${GAP}.0, v_way.y - side * v_way.z);
      float r = dot(d, d), pool = exp(-r / 95.0) * 0.62 + exp(-r / 1.6) * 0.9, edge = 1.0 - smoothstep(0.55, 1.0, abs(v_way.y) / v_way.z);
      float light = mix(pool, 0.52, smoothstep(2.5, 9.0, px)) * edge;
      colour = vec4(vec3(1.0, 0.84, 0.60) * light * seen(v_place) * u_awake.w * 0.85, 0.0);
    }`];

  async function street(t, url) {
    const r = await fetch(url.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y), {signal: AbortSignal.timeout(15000)});
    const data = r.ok && r.status !== 204 ? await r.arrayBuffer() : new ArrayBuffer(0), out = [], index = [], l = data.byteLength ? new Libs.VectorTile(new Libs.Pbf(new Uint8Array(data))).layers.transportation : null;
    t.extent = l ? l.extent : 4096;
    const m = City.metres(t.z, t.y, t.extent);
    for (let i = 0; l && i < l.length; i++) {
      const f = l.feature(i), p = f.properties, wide = WIDE[p.class];
      if (f.type !== 2 || !wide || p.brunnel === 'tunnel' || (p.class === 'path' && p.subclass !== 'pedestrian')) continue;
      for (const line of f.loadGeometry()) {
        let run = 0;
        for (let k = 1; k < line.length; k++) {
          const a = line[k - 1], b = line[k], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
          if (!d) continue;
          const nx = -dy / d * wide / m, ny = dx / d * wide / m, n = out.length / 5, end = run + d * m;
          out.push(a.x + nx, a.y + ny, run, wide, wide, a.x - nx, a.y - ny, run, -wide, wide, b.x - nx, b.y - ny, end, -wide, wide, b.x + nx, b.y + ny, end, wide, wide);
          index.push(n, n + 1, n + 2, n, n + 2, n + 3); run = end;
        }
      }
    }
    t.mesh = {data: new Float32Array(out), index: new Uint32Array(index)};
  }

  function lamps(gl, matrix) {
    if (!lamp || !lamp.at || state().lamps < 0.01 || map.getZoom() < 12.6) return;
    const source = Object.entries(map.getStyle().sources).find(([k, v]) => k !== 'dbt' && v.type === 'vector'), src = source && map.getSource(source[0]);
    if (!src || !src.tiles) return;
    gl.useProgram(lamp.p); uniforms(gl, lamp.at);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
    const stamp = Date.now();
    for (const c of map.coveringTiles({tileSize: 512, minzoom: 13, maxzoom: 14, roundZoom: false})) {
      const {z, x, y} = c.canonical || c.tileID.canonical, k = z + '/' + x + '/' + y;
      let t = streets.get(k);
      if (!t) streets.set(k, t = {z, x, y});
      t.used = stamp;
      if (!t.asked && busy < 4) { t.asked = true; busy++; street(t, src.tiles[0]).catch(() => { setTimeout(() => { t.asked = false; }, 5000); }).finally(() => { busy--; map.triggerRepaint(); }); }
      if (t.mesh && !t.vao) {
        t.vao = gl.createVertexArray(); t.buffers = [gl.createBuffer(), gl.createBuffer()]; t.count = t.mesh.index.length;
        gl.bindVertexArray(t.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, t.buffers[0]); gl.bufferData(gl.ARRAY_BUFFER, t.mesh.data, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, t.buffers[1]); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, t.mesh.index, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
        t.mesh = {};
      }
      if (!t.count) continue;
      const n = 2 ** z, o = place([x / n, y / n]);
      gl.uniformMatrix4fv(lamp.at.u_matrix, false, City.place(matrix, t)); gl.uniform4f(lamp.at.u_clip, 0, 0, t.extent, t.extent); gl.uniform3f(lamp.at.u_tile, o[0], o[1], N / n / t.extent);
      gl.bindVertexArray(t.vao); gl.drawElements(gl.TRIANGLES, t.count, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null); gl.depthMask(true); gl.disable(gl.BLEND);
    if (streets.size > 40) for (const [k, t] of [...streets].sort((a, b) => a[1].used - b[1].used).slice(0, streets.size - 40)) if (t.used !== stamp && !(t.asked && !t.vao)) { if (t.vao) { gl.deleteVertexArray(t.vao); t.buffers.forEach(b => gl.deleteBuffer(b)); } streets.delete(k); }
  }

  // ---- The clock and its bar ----
  const css = c => 'rgb(' + c.map(v => Math.round(v)).join(',') + ')';
  function apply(force) {                 // colours that belong to the map itself
    const n = work();
    if (City.on()) {
      const c = table(SKY, n.s.high), top = css(c.slice(0, 3)), low = css(c.slice(3)), key = top + low;
      if (force || key !== sky) {
        sky = key; map.setSky({'sky-color': top, 'horizon-color': low, 'fog-color': low, 'sky-horizon-blend': 0.7});
        if (map.getLayer('osm-buildings')) map.setPaintProperty('osm-buildings', 'fill-extrusion-color', css([207, 198, 184].map((v, i) => v * n.tint[i])));
      }
      if (n.lamps > 0) fetchMarble();
    }
    map.triggerRepaint();
  }

  function label() {
    const n = state(), slide = el('tslide'), h = n.s.high;
    el('tclock').textContent = time(clock);
    if (document.activeElement !== slide || playing) slide.value = Math.floor(clock / 60);
    slide.setAttribute('aria-valuetext', time(clock));
    const morning = clock < 12 * 3600;
    el('tsky').textContent = (h > 6 ? 'Day' : h > -0.833 ? (morning ? 'Early sun' : 'Evening sun') : h > -6 ? (morning ? 'Dawn' : 'Dusk') : 'Night') + (n.lamps > 0.5 ? ', lights on' : '') + '. Sunrise ' + time(rise) + ', sunset ' + time(set) + (n.lamps > 0.5 ? (measured ? '. Area brightness: NASA, 2016' : failed ? '. The NASA night picture did not load' : '') : '');
  }

  function go(s, still) {
    clock = ((s % DAY) + DAY) % DAY;
    apply(); Transport.moved(clock, still); label();
  }
  function tick(t) {
    if (!playing) { looping = false; return; }
    requestAnimationFrame(tick);
    const gone = t - last;
    if (gone < 32) return;                // about 30 pictures a second is enough
    last = t;
    if (!document.hidden) go(clock + Math.min(gone, 200) / 1000 * speed);
  }
  function play(yes) {
    playing = yes; el('tplay').textContent = yes ? 'Pause' : 'Play';
    if (yes && !looping) { looping = true; last = performance.now(); requestAnimationFrame(tick); }
  }
  function pace(v) { speed = v; el('tspeed').value = String(v); }

  function bar() {                        // shown when there is something for the clock to change
    const yes = City.on() || Transport.on();
    el('timebar').hidden = !yes; el('timebar').classList.toggle('alone', !Transport.on());
    document.body.classList.toggle('clocked', yes); document.body.classList.toggle('timed', Transport.on());
    if (!yes) play(false);
    apply(true); label();
  }

  function start(m) {
    map = m;
    const p = s => (100 * s / DAY).toFixed(1) + '%', dusk = 2700;
    el('tslide').style.setProperty('--day', `linear-gradient(90deg,#1b2440 0 ${p(rise - dusk)},#e59a62 ${p(rise)},#f3dc9a ${p(rise + dusk)} ${p(set - dusk)},#e59a62 ${p(set)},#1b2440 ${p(set + dusk)})`);
    el('tplay').onclick = () => { if (!playing && !Transport.on() && speed < 600) pace(600); play(!playing); };
    el('tslide').oninput = e => go(+e.target.value * 60, true);
    el('tspeed').onchange = e => { speed = +e.target.value; };
    el('tnow').onclick = () => { const v = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'}).format(new Date()).split(':').map(Number); go(v[0] * 3600 + v[1] * 60 + v[2], true); };
    label();
  }

  return {GLSL, FIELD, start, state, uniforms, lamps, bar, play, pace, go, apply, place, programs: compile => { lamp = compile(...LAMP); return [lamp]; },
    N, clock: () => clock, playing: () => playing, speed: () => speed, test: {sun, rise, set, measured: () => measured, range: () => range, busy: () => busy, streets}};
})();
