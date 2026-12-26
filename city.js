/* GeoAI Milano, step 10: the surveyed buildings with walls, windows and roofs.
   MIT licence. Shapes and heights are the city survey, unchanged. Everything
   painted on them (colours, windows, shops, roof tiles) is invented here, from
   the likely type of each building in data/looks.js. No photos are used. */
'use strict';
const City = (() => {
  const STRIDE = 20, KEEP = 60, SUN = [-0.45, 0.6, 0.66];     // light from the south-west; y points south
  let map, readTile, gl, walls, shade, ground, on = false, looks = null, selected = -1;
  let hidden = new Set(), rest = [], tiles = new Map(), wanted = [], version = 0, frame = null, plane = null;
  const saved = [];

  // ---- One tile becomes one mesh ----
  const pause = () => new Promise(r => setTimeout(r));
  const key = p => (p[0] + 40000) * 100000 + p[1] + 40000;

  function split(rings) {                 // outer rings turn one way, holes the other
    const out = [];
    for (const r of rings) if (Site.ringArea(r) > 0) out.push([r]); else if (out.length) out[out.length - 1].push(r);
    return out;
  }

  // A long, narrow block gets one ridge along its middle.
  function ridge(ring, m) {
    let long = 0, a = 0;
    for (let i = 1; i < ring.length; i++) { const l = Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]); if (l > long) { long = l; a = Math.atan2(ring[i][1] - ring[i - 1][1], ring[i][0] - ring[i - 1][0]); } }
    const c = Math.cos(a), s = Math.sin(a);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of ring) { const u = p[0] * c + p[1] * s, v = p[1] * c - p[0] * s; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const wide = (v1 - v0) * m, full = Site.ringArea(ring) / ((u1 - u0) * (v1 - v0) || 1);
    return {c, s, v0, wide, one: full > 0.72 && wide > 5 && wide < 24};
  }

  // units: [{id, top, b, look, polys}], polys in tile units, m: metres in one tile unit.
  async function mesh(units, m, still) {
    let room = 4096, n = 0, data = new ArrayBuffer(room * STRIDE), view = new DataView(data), last = performance.now();
    const index = [], cm = v => Math.max(0, Math.min(65535, Math.round(v * 100)));
    const put = (x, y, z, u, len, top, id, look, kind, nx, ny) => {
      if (n === room) { room *= 2; const bigger = new ArrayBuffer(room * STRIDE); new Uint8Array(bigger).set(new Uint8Array(data)); data = bigger; view = new DataView(data); }
      const o = n * STRIDE;
      view.setInt16(o, x, true); view.setInt16(o + 2, y, true); view.setUint16(o + 4, cm(z), true); view.setUint16(o + 6, cm(u), true); view.setUint16(o + 8, cm(len), true); view.setUint16(o + 10, cm(top), true);
      view.setFloat32(o + 12, id, true); view.setUint8(o + 16, look); view.setUint8(o + 17, kind); view.setInt8(o + 18, Math.round(nx * 127)); view.setInt8(o + 19, Math.round(ny * 127));
      return n++;
    };
    // Walls shared by two units are hidden, or blank where they rise above another building.
    const edges = new Map();
    for (const u of units) for (const p of u.polys) for (const r of p) for (let i = 1; i < r.length; i++) edges.set(key(r[i - 1]) + ',' + key(r[i]), u);
    let done = 0;
    for (const u of units) {
      if (++done % 40 === 0 && performance.now() - last > 9) { await pause(); if (!still()) return null; last = performance.now(); }
      const small = u.top - u.b < 2.2;
      for (const p of u.polys) {
        for (const r of p) for (let i = 1; i < r.length; i++) {
          const a = r[i - 1], b = r[i], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy), len = l * m;
          if (!l) continue;
          const other = edges.get(key(b) + ',' + key(a)), from = other && other !== u && other.b <= u.b + 0.05 ? Math.max(u.b, other.top) : u.b;
          if (from >= u.top - 0.01) continue;
          const kind = small || len < 1.6 ? 1 : other && other !== u && other.look !== u.look ? 1 : 0, nx = dy / l, ny = -dx / l;
          const q = [put(a[0], a[1], from, 0, len, u.top, u.id, u.look, kind, nx, ny), put(b[0], b[1], from, len, len, u.top, u.id, u.look, kind, nx, ny), put(b[0], b[1], u.top, len, len, u.top, u.id, u.look, kind, nx, ny), put(a[0], a[1], u.top, 0, len, u.top, u.id, u.look, kind, nx, ny)];
          index.push(q[0], q[1], q[2], q[0], q[2], q[3]);
        }
        const rings = p.map(r => r.slice(0, -1)), all = rings.flat(), holes = [], f = ridge(p[0], m);
        let k = 0;
        rings.forEach((r, i) => { if (i) holes.push(k); k += r.length; });
        const first = n, kind = f.one && !holes.length ? 2 : 3;
        for (const q of all) put(q[0], q[1], u.top, ((q[1] * f.c - q[0] * f.s) - f.v0) * m, f.wide, u.top, u.id, u.look, kind, f.c, f.s);
        for (const t of Libs.earcut(all.flat(), holes)) index.push(first + t);
      }
    }
    return {data: new Uint8Array(data, 0, n * STRIDE), index: new Uint32Array(index), ids: new Set(units.map(u => u.id))};
  }

  const metres = (z, y, E) => { const s = Math.PI * (1 - 2 * (y + 0.5) / 2 ** z); return 40075016.686 / Math.cosh(s) / 2 ** z / E; };

  async function make(t) {
    const mine = t.job = {}, {data} = await readTile({url: 'dbt://' + t.z + '/' + t.x + '/' + t.y});
    const layer = data.byteLength ? new Libs.VectorTile(new Libs.Pbf(new Uint8Array(data))).layers.dbt : null, units = [];
    t.extent = layer ? layer.extent : 4096;
    for (let i = 0; layer && i < layer.length; i++) {
      const f = layer.feature(i);
      if (hidden.has(f.id)) continue;
      if (t.z < 14 && f.properties.a < 60 && f.properties.top < 30) continue;      // too small to see from far away
      units.push({id: f.id, top: f.properties.top, b: f.properties.b, look: looks[f.id], polys: split(f.loadGeometry().map(r => r.map(p => [p.x, p.y])))});
    }
    t.all = new Set(units.map(u => u.id));
    const m = await mesh(units, metres(t.z, t.y, t.extent), () => t.job === mine);
    if (t.job === mine && m) upload(t, m);
  }

  function free(t) { if (t.vao) { gl.deleteVertexArray(t.vao); gl.deleteBuffer(t.buffer); gl.deleteBuffer(t.elements); t.vao = null; } }
  function upload(t, m) {
    free(t);
    t.vao = gl.createVertexArray(); t.buffer = gl.createBuffer(); t.elements = gl.createBuffer(); t.count = m.index.length; t.ready = true; t.bytes = m.data.length + m.index.length * 4;
    gl.bindVertexArray(t.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, t.buffer); gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, t.elements); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.index, gl.STATIC_DRAW);
    [[2, gl.SHORT, 0], [4, gl.UNSIGNED_SHORT, 4], [1, gl.FLOAT, 12], [2, gl.UNSIGNED_BYTE, 16], [2, gl.BYTE, 18]].forEach(([n, type, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, type, false, STRIDE, at); });
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    map.triggerRepaint();
  }

  // ---- Shaders ----
  const VERTEX = `#version 300 es
    layout(location=0) in vec2 a_pos; layout(location=1) in vec4 a_cm; layout(location=2) in float a_id; layout(location=3) in vec2 a_look; layout(location=4) in vec2 a_dir;
    uniform mat4 u_matrix; uniform float u_unit; uniform vec2 u_shift; uniform float u_selected;
    out vec2 v_pos; out vec3 v_wall; flat out float v_top; flat out vec2 v_look; flat out vec2 v_dir; flat out float v_id; flat out float v_hot;
    void main() {
      vec4 c = a_cm * 0.01;
      v_pos = a_pos; v_wall = vec3(c.y, c.x, c.z); v_top = c.w; v_look = a_look; v_dir = a_dir / 127.0; v_id = a_id; v_hot = abs(a_id - u_selected) < 0.5 ? 1.0 : 0.0;
      // u_shift is zero for the building itself, and flattens it along the sunlight for its shadow.
      float flatten = step(1e-6, abs(u_shift.x));
      gl_Position = u_matrix * vec4(a_pos + u_shift * c.x / u_unit, c.x * (1.0 - flatten), 1.0);
      gl_Position.z -= mod(a_id, 16.0) * 1.2e-7 * gl_Position.w;     // where two walls coincide, one always wins
    }`;
  const CLIP = 'uniform vec4 u_clip; in vec2 v_pos; void inTile() { if (v_pos.x < u_clip.x || v_pos.y < u_clip.y || v_pos.x >= u_clip.z || v_pos.y >= u_clip.w) discard; }';
  const FRAGMENT = `#version 300 es
    precision highp float; ${CLIP}
    uniform float u_unit; in vec3 v_wall; flat in float v_top; flat in vec2 v_look; flat in vec2 v_dir; flat in float v_id; flat in float v_hot; out vec4 colour;
    float band(float x, float a, float b, float px) {
      float w = max(px, 1e-4) * 0.75, f = fract(x);
      return mix(smoothstep(a - w, a + w, f) * (1.0 - smoothstep(b - w, b + w, f)), b - a, smoothstep(0.35, 1.0, px));
    }
    float span(float x, float a, float b, float px) { float w = max(px, 1e-4) * 0.75; return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
    float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
    const vec3 OLD[8] = vec3[8](vec3(.86,.76,.57), vec3(.89,.84,.73), vec3(.82,.68,.56), vec3(.85,.81,.75), vec3(.79,.73,.64), vec3(.87,.79,.66), vec3(.76,.72,.67), vec3(.84,.73,.64));
    const vec3 NEW[8] = vec3[8](vec3(.80,.75,.67), vec3(.72,.62,.53), vec3(.86,.83,.77), vec3(.68,.66,.63), vec3(.61,.49,.42), vec3(.84,.77,.62), vec3(.76,.77,.76), vec3(.78,.67,.55));
    const vec3 TILE[4] = vec3[4](vec3(.60,.42,.34), vec3(.54,.39,.32), vec3(.63,.46,.38), vec3(.50,.40,.35));
    void main() {
      inTile();
      float s = mod(v_id, 211.0), type = floor(v_look.x / 32.0), pick = v_look.x - type * 32.0, kind = v_look.y;
      int tone = int(mod(pick, 8.0)); float r1 = hash(vec2(pick, type) + 3.7), r2 = hash(vec2(pick, type) + 9.1);
      vec3 c; float light;
      if (kind > 1.5) {                                      // ---- roofs
        vec2 w = v_pos * u_unit; float along = dot(w, v_dir), across = v_wall.x, wide = max(v_wall.z, 0.1);
        float pa = fwidth(along), pc = fwidth(across), near = 1.0 - smoothstep(0.15, 0.6, max(pa, pc));
        bool tiled = type < 0.5 || (type == 1.0 && r1 < 0.55) || (type == 4.0 && r1 < 0.35) || (type == 5.0 && r1 < 0.12);
        light = 1.0;
        if (tiled) {
          c = TILE[int(mod(pick, 4.0))] * (0.90 + 0.2 * noise(w * 0.35 + s));
          c *= 1.0 - 0.16 * near * band(along / 0.28, 0.0, 0.35, pa / 0.28) - 0.10 * near * band(across / 0.42, 0.0, 0.25, pc / 0.42);
          if (kind < 2.5) {                                  // two slopes, one in the light
            vec2 down = vec2(-v_dir.y, v_dir.x) * (across < wide * 0.5 ? -1.0 : 1.0);
            light = 0.94 + 0.20 * dot(down, normalize(vec2(${SUN[0]}, ${SUN[1]})));
            c = mix(c, c * 1.12, 1.0 - smoothstep(0.18, 0.18 + pc, abs(across - wide * 0.5)));
          }
          vec2 cell = floor(vec2(along / 5.5, across / 3.2)), f = fract(vec2(along / 5.5, across / 3.2));   // roof windows, chimneys
          float h = hash(cell + s * 1.7);
          float some = span(f.x, 0.42, 0.58, pa / 5.5) * span(f.y, 0.3, 0.66, pc / 3.2) * near;
          c = mix(c, h > 0.9 ? vec3(0.24, 0.30, 0.36) : vec3(0.72, 0.62, 0.52), some * step(0.82, h));
        } else {
          c = type == 6.0 ? vec3(.66, .65, .61) : type == 3.0 ? mix(vec3(.74, .74, .72), vec3(.58, .60, .61), r1) : mix(vec3(.70, .68, .64), vec3(.55, .55, .54), r1);
          c *= 0.90 + 0.14 * noise(w * 0.12 + s) + 0.06 * noise(w * 1.1);
          if (type == 3.0) c = mix(c, vec3(.80, .86, .88), band(along / 7.0, 0.40, 0.58, pa / 7.0) * band(across / 11.0, 0.12, 0.88, pc / 11.0) * 0.75);   // skylights
          else if (type != 6.0) {
            c *= 1.0 - 0.08 * near * band(across / 1.1, 0.0, 0.06, pc / 1.1);
            vec2 cell = floor(vec2(along / 4.0, across / 4.0)), f = fract(vec2(along / 4.0, across / 4.0)); float h = hash(cell + s * 1.7);
            c = mix(c, vec3(.86) * (0.72 + 0.28 * step(f.y, 0.55)), step(0.86, h) * span(f.x, 0.3, 0.62, pa / 4.0) * span(f.y, 0.3, 0.66, pc / 4.0) * near);   // machines
          }
        }
      } else {                                               // ---- walls
        float u = v_wall.x, v = v_wall.y, len = v_wall.z, pu = fwidth(u), pv = fwidth(v);
        vec3 n = vec3(v_dir, 0.0);
        light = 0.70 + 0.36 * max(0.0, dot(n, vec3(${SUN})));
        c = type < 0.5 ? OLD[tone] : type < 1.5 ? NEW[tone] : type == 3.0 ? mix(vec3(.80, .79, .75), vec3(.62, .68, .70), r1) : type == 6.0 ? vec3(.80, .76, .69) : type == 2.0 ? vec3(.55, .60, .63) : mix(OLD[tone], vec3(.80, .78, .74), 0.45);
        c *= 0.95 + 0.08 * noise(vec2(u * 0.5, v * 0.25) + s);
        bool open = kind < 0.5;
        float edge = step(0.3, u) * step(u, len - 0.3);
        if (type < 1.5 || type == 5.0) {
          float low = type == 5.0 ? max(v_top - 1.2, 1.6) : v_top > 8.0 ? 4.1 : v_top > 6.0 ? 3.3 : 0.0;    // ground floor
          float floors = max(1.0, floor((v_top - low - 0.5) / 3.1)), storey = (v_top - low - 0.5) / floors;
          float bays = max(1.0, floor((len - 0.6) / (type < 0.5 ? 2.7 : 3.2))), bay = (len - 0.6) / bays, x = (u - 0.3) / bay, px = pu / bay;
          float cell = floor(x), sharp = 1.0 - smoothstep(0.25, 0.7, px);
          if (open && type != 5.0 && v > low) {
            float y = (v - low) / storey, py = pv / storey, h = hash(vec2(cell + s, floor(y))), fits = edge * step(v, v_top - 0.5);
            vec3 pane = mix(vec3(.17, .21, .25), vec3(.42, .50, .56), sharp * 0.7 * h + 0.1);
            if (type < 0.5) {                                // tall windows with a frame and shutters
              c = mix(c, min(c * 1.14, vec3(.97)), fits * band(x, 0.27, 0.73, px) * band(y, 0.12, 0.84, py));
              if (r2 > 0.3) {
                vec3 blind = r2 > 0.7 ? vec3(.36, .27, .20) : r2 > 0.5 ? vec3(.27, .36, .29) : vec3(.52, .50, .45);
                blind *= 1.0 - 0.25 * band(y * storey / 0.14, 0.0, 0.4, pv / 0.14);
                c = mix(c, blind, fits * (band(x, 0.13, 0.31, px) + band(x, 0.69, 0.87, px)) * band(y, 0.16, 0.80, py));
                if (sharp > 0.01) pane = mix(pane, blind, step(0.78, h));
              }
              c = mix(c, pane, fits * band(x, 0.32, 0.68, px) * band(y, 0.16, 0.80, py));
              c = mix(c, vec3(.86, .84, .80), fits * sharp * band(x, 0.49, 0.51, px) * band(y, 0.16, 0.80, py));
              c *= 1.0 - 0.10 * band(y, 0.0, 0.05, py);
            } else {
              bool ribbon = r1 > 0.72;
              float wide = ribbon ? 0.06 : 0.27;
              if (hash(vec2(cell + s, floor(y) + 40.0)) > 0.7) pane = mix(pane, vec3(.80, .77, .71), sharp * step(0.45, fract(y)));   // roller blinds
              c = mix(c, pane, fits * band(x, wide, 1.0 - wide, px) * band(y, 0.33, 0.80, py));
              if (!ribbon && r2 > 0.35 && len > 6.0) {       // balconies, one above the other
                float has = step(0.55, hash(vec2(cell, s + 7.0))) * fits;
                vec3 rail = r2 > 0.7 ? vec3(.80, .79, .76) : mix(c, vec3(.30, .32, .33), 0.45 + 0.35 * band(x * bay / 0.16, 0.0, 0.45, pu / 0.16));
                c = mix(c, c * 0.62, has * band(x, 0.05, 0.95, px) * band(y, 0.86, 0.99, py));
                c = mix(c, rail, has * band(x, 0.05, 0.95, px) * band(y, 0.02, 0.33, py));
              }
              c *= 1.0 - 0.13 * band(y, 0.0, 0.06, py);
            }
          } else if (open && len > 3.5) {                    // shops, doors and small windows
            float ds = max(1.0, floor((len - 0.6) / 4.2)), d = (len - 0.6) / ds, q = (u - 0.3) / d, pq = pu / d, at = floor(q), h = hash(vec2(at + s, 3.0));
            float shops = type == 5.0 ? step(0.06, r1) : step(0.45, r2), high = min(3.0, low > 0.5 ? low - 0.7 : v_top * 0.7);
            vec3 lit = mix(vec3(.20, .23, .25), vec3(.80, .66, .42), (1.0 - smoothstep(0.25, 0.7, pq)) * 0.75 * h);
            c = mix(c, vec3(.60, .57, .53), type == 5.0 ? 0.35 : 0.5);
            if (shops > 0.5) {
              c = mix(c, vec3(.16, .17, .18), edge * band(q, 0.08, 0.92, pq) * span(v, 0.3, high + 0.15, pv));
              c = mix(c, lit, edge * band(q, 0.11, 0.89, pq) * span(v, 0.42, high, pv));
              c = mix(c, vec3(.16, .17, .18), edge * band(q, 0.49, 0.51, pq) * span(v, 0.42, high, pv));
              if (type != 5.0 && h > 0.55) c = mix(c, h > 0.85 ? vec3(.62, .24, .20) : h > 0.7 ? vec3(.24, .38, .32) : vec3(.86, .82, .74), edge * band(q, 0.06, 0.94, pq) * span(v, high + 0.05, high + 0.6, pv));
            } else {
              c = mix(c, vec3(.24, .28, .32), edge * band(q, 0.34, 0.66, pq) * span(v, 1.3, high, pv));
              if (len > 7.0) c = mix(c, vec3(.27, .20, .15), span(abs(u - len * 0.5), -1.0, 0.9, pu) * span(v, -1.0, 2.7, pv));
            }
          }
          if (type != 5.0 || v_top > 3.0) {                  // cornice
            c = mix(c, min(c * 1.12, vec3(.95)), smoothstep(v_top - 0.42 - pv, v_top - 0.42 + pv, v));
            c *= 1.0 - 0.18 * span(v, v_top - 0.62, v_top - 0.42, pv);
            if (low > 0.5) c = mix(c, c * 1.10, span(v, low - 0.28, low, pv));
          }
        } else if (type == 2.0) {                            // glass offices
          float x = u / 1.5, y = v / 3.6, px = pu / 1.5, py = pv / 3.6, h = hash(floor(vec2(x, y)) + s);
          vec3 sky = mix(vec3(.30, .40, .47), vec3(.62, .73, .80), clamp(v / max(v_top, 1.0), 0.0, 1.0) * 0.8 + 0.12 * r1);
          vec3 pane = sky * (0.86 + 0.26 * h * (1.0 - smoothstep(0.3, 0.8, max(px, py))));
          c = mix(mix(vec3(.72, .73, .73), vec3(.34, .37, .39), step(0.5, r2)), pane, band(x, 0.05, 0.95, px) * band(y, r1 > 0.5 ? 0.05 : 0.24, 0.97, py));
        } else if (type == 3.0) {                            // workshops and warehouses
          c *= 1.0 - 0.10 * band(u / 0.9, 0.0, 0.25, pu / 0.9);
          c = mix(c, vec3(.33, .40, .44), (open ? 1.0 : 0.0) * edge * band(u / 5.0, 0.06, 0.94, pu / 5.0) * span(v, v_top * 0.62, v_top * 0.84, pv));
          c = mix(c, vec3(.45, .48, .50), (open ? 1.0 : 0.0) * edge * step(12.0, len) * step(0.6, hash(vec2(floor(u / 10.0), s))) * band(u / 10.0, 0.32, 0.72, pu / 10.0) * span(v, -1.0, min(4.0, v_top * 0.55), pv));
        } else if (type == 4.0) {
          if (open && len > 2.6 && len < 9.0) c = mix(c, vec3(.45, .43, .40) * (1.0 - 0.15 * band(v / 0.3, 0.0, 0.2, pv / 0.3)), span(abs(u - len * 0.5), -1.0, min(1.25, len * 0.36), pu) * span(v, -1.0, min(2.2, v_top - 0.3), pv));
        } else {                                             // stone landmarks: quiet walls, tall windows
          c *= 1.0 - 0.06 * band(v / 0.8, 0.0, 0.06, pv / 0.8);
          float bays = max(1.0, floor(len / 6.0)), x = u / (len / bays), px = pu / (len / bays);
          if (open && len > 5.0) c = mix(c, vec3(.33, .32, .31), band(x, 0.38, 0.62, px) * span(v, v_top * 0.28, v_top * 0.70, pv));
          c *= 1.0 + 0.06 * band(x, 0.0, 0.1, px);
        }
        c *= mix(0.74, 1.0, smoothstep(0.0, 4.0, v));        // less light between the houses
      }
      c = mix(c * light, vec3(.70, .17, .17) * light, 0.6 * v_hot);
      colour = vec4(c, 1.0);
    }`;
  const SHADE = `#version 300 es
    precision highp float; ${CLIP} out vec4 colour; void main() { inTile(); colour = vec4(1.0); }`;
  const GROUND = [`#version 300 es
    layout(location=0) in vec2 a_pos; uniform mat4 u_matrix; void main() { gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0); }`,
    `#version 300 es
    precision highp float; uniform sampler2D u_shade; uniform vec2 u_size; uniform float u_dark; out vec4 colour;
    void main() { colour = vec4(0.05, 0.07, 0.13, 1.0) * texture(u_shade, gl_FragCoord.xy / u_size).r * u_dark; }`];

  function compile(vertex, fragment) {
    const add = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, add(gl.VERTEX_SHADER, vertex)); gl.attachShader(p, add(gl.FRAGMENT_SHADER, fragment)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const at = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; at[n] = gl.getUniformLocation(p, n); }
    return {p, at};
  }

  // ---- Which tiles to draw ----
  const name = (z, x, y) => z + '/' + x + '/' + y;
  let extra = null, working = false;

  function choose() {                     // the tiles in view, or what is loaded in their place
    const list = [], used = Date.now();
    wanted = [];
    for (const c of map.coveringTiles({tileSize: 512, minzoom: 11, maxzoom: 15, roundZoom: false})) {
      const {z, x, y} = c.canonical || c.tileID.canonical, k = name(z, x, y);
      let t = tiles.get(k);
      if (!t) { t = {z, x, y}; tiles.set(k, t); }
      t.used = used;
      if (!t.ready || t.version !== t.want) wanted.push(t);
      if (t.ready) { list.push([t, [0, 0, t.extent, t.extent]]); continue; }
      let found = false;
      for (let up = 1; z - up >= 11 && !found; up++) {
        const p = tiles.get(name(z - up, x >> up, y >> up));
        if (p && p.ready) { const s = p.extent / 2 ** up, a = (x - ((x >> up) << up)) * s, b = (y - ((y >> up) << up)) * s; p.used = used; list.push([p, [a, b, a + s, b + s]]); found = true; }
      }
      for (let i = 0; !found && i < 4; i++) { const q = tiles.get(name(z + 1, 2 * x + i % 2, 2 * y + (i >> 1))); if (q && q.ready) { q.used = used; list.push([q, [0, 0, q.extent, q.extent]]); } }
    }
    if (extra && extra.ready) list.push([extra, [-32768, -32768, 32768, 32768]]);
    const heavy = [...tiles.values()].reduce((s, t) => s + (t.vao ? t.bytes : 0), 0) > 160e6;
    if (tiles.size > KEEP || heavy) for (const [k, t] of [...tiles].sort((a, b) => a[1].used - b[1].used).slice(0, Math.max(tiles.size - KEEP, heavy ? 4 : 0))) if (t.used !== used) { t.job = null; free(t); tiles.delete(k); }
    if (wanted.length) work();
    return list;
  }

  async function work() {                 // one tile at a time, so the map keeps moving
    if (working) return;
    working = true;
    try {
      while (on && wanted.length) {
        const t = wanted.shift();
        if (t.failed && Date.now() - t.failed < 5000) continue;
        const want = t.want;
        try { await make(t); t.version = want; t.failed = 0; } catch (e) { console.warn('City tile:', e.message); t.failed = Date.now(); setTimeout(() => map.triggerRepaint(), 5100); }
        await pause();
      }
    } finally { working = false; }
    map.triggerRepaint();
  }

  // ---- Drawing ----
  function place(m, t) {                  // tile units and metres to the screen, in double precision
    const n = 2 ** t.z, s = 1 / n / t.extent, h = s / metres(t.z, t.y, t.extent), x = t.x / n, y = t.y / n, o = new Float32Array(16);
    for (let i = 0; i < 4; i++) { o[i] = m[i] * s; o[4 + i] = m[4 + i] * s; o[8 + i] = m[8 + i] * h; o[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i]; }
    return o;
  }
  function paint(program, m, list, shift) {
    gl.useProgram(program.p);
    gl.uniform2fv(program.at.u_shift, shift);
    if (program.at.u_selected) gl.uniform1f(program.at.u_selected, selected);
    for (const [t, clip] of list) {
      if (!t.count) continue;
      gl.uniformMatrix4fv(program.at.u_matrix, false, place(m, t));
      gl.uniform1f(program.at.u_unit, metres(t.z, t.y, t.extent)); gl.uniform4fv(program.at.u_clip, clip);
      gl.bindVertexArray(t.vao); gl.drawElements(gl.TRIANGLES, t.count, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
  }

  let now = [];
  const shadows = () => map.getZoom() >= 14.3;
  const layer = {
    id: 'city', type: 'custom', renderingMode: '3d',
    onAdd(_, context) {
      gl = context;
      walls = compile(VERTEX, FRAGMENT); shade = compile(VERTEX, SHADE); ground = compile(...GROUND);
      plane = {vao: gl.createVertexArray(), buffer: gl.createBuffer()};
      gl.bindVertexArray(plane.vao); gl.bindBuffer(gl.ARRAY_BUFFER, plane.buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    },
    prerender(_, args) {                  // shadows on the ground, drawn small and aside
      if (!on) return;
      now = choose();
      if (!shadows()) return;
      const w = Math.ceil(gl.drawingBufferWidth / 2), h = Math.ceil(gl.drawingBufferHeight / 2);
      if (!frame) { frame = {f: gl.createFramebuffer(), t: gl.createTexture()}; }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, frame.t);
      if (frame.w !== w || frame.h !== h) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        frame.w = w; frame.h = h;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, frame.t, 0);
      gl.viewport(0, 0, w, h); gl.colorMask(true, true, true, true); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      paint(shade, args.defaultProjectionData.mainMatrix, now, [0.5, -0.66]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    },
    render(_, args) {
      if (!on) return;
      const m = args.defaultProjectionData.mainMatrix;
      gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(FRONT());
      paint(walls, m, now, [0, 0]);
      gl.disable(gl.CULL_FACE); gl.frontFace(gl.CCW);
      if (!shadows() || !frame) return;
      const c = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter()), r = 16 / 2 ** map.getZoom(), o = new Float32Array(16);
      for (let i = 0; i < 4; i++) { o[i] = m[i] * r; o[4 + i] = m[4 + i] * r; o[8 + i] = m[8 + i]; o[12 + i] = m[i] * c.x + m[4 + i] * c.y + m[12 + i]; }
      gl.useProgram(ground.p); gl.uniformMatrix4fv(ground.at.u_matrix, false, o);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, frame.t); gl.uniform1i(ground.at.u_shade, 0);
      gl.uniform2f(ground.at.u_size, gl.drawingBufferWidth, gl.drawingBufferHeight); gl.uniform1f(ground.at.u_dark, 0.42 * Math.min(1, (map.getZoom() - 14.3) * 2));
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.bindVertexArray(plane.vao); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.bindVertexArray(null);
      gl.depthMask(true);
    },
  };
  const FRONT = () => gl.CW;

  // ---- Colours of the ground ----
  function base(yes) {
    if (!yes) { for (const [id, p, v] of saved.splice(0)) if (map.getLayer(id)) map.setPaintProperty(id, p, v); map.setSky({'sky-color': '#dfe6ea', 'horizon-color': '#eef1f2', 'fog-color': '#eef1f2'}); return; }
    const set = (id, p, v) => { saved.push([id, p, map.getPaintProperty(id, p)]); map.setPaintProperty(id, p, v); };
    for (const l of map.getStyle().layers) {
      const id = l.id;
      if (id === 'background') set(id, 'background-color', '#d6d2c9');
      else if (id === 'landuse_residential') set(id, 'fill-color', '#d6d2c9');
      else if (/^(park|landcover_grass|landcover_wood|landuse_pitch|landuse_cemetery)$/.test(id)) { set(id, 'fill-color', {park: '#a3bd7f', landcover_grass: '#9ab877', landcover_wood: '#7d9f60', landuse_pitch: '#93b98a', landuse_cemetery: '#a9bb8c'}[id]); set(id, 'fill-opacity', 0.85); }
      else if (id === 'water') set(id, 'fill-color', '#7e9fae');
      else if (/^waterway_(river|other)$/.test(id)) set(id, 'line-color', '#7e9fae');
      else if (l.type === 'line' && /^(road|bridge)_/.test(id) && !/rail|path/.test(id)) set(id, 'line-color', /casing/.test(id) ? '#c4c0b7' : /motorway|trunk|primary/.test(id) ? '#96979a' : /secondary|link/.test(id) ? '#9fa0a2' : '#a9a9aa');
      else if (id === 'osm-buildings') set(id, 'fill-extrusion-color', '#cfc6b8');
    }
    map.setSky({'sky-color': '#8fb8dc', 'horizon-color': '#dfe9ef', 'fog-color': '#dfe9ef', 'sky-horizon-blend': 0.7});
  }

  // ---- Used by the rest of the app ----
  async function load() {
    if (looks) return;
    await new Promise((yes, no) => { const t = document.createElement('script'); t.src = 'data/looks.js'; t.onload = yes; t.onerror = () => no(new Error('data/looks.js is missing')); document.head.append(t); });
    const bytes = Uint8Array.from(atob(window.CITY_LOOKS), c => c.charCodeAt(0));
    looks = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    window.CITY_LOOKS = null;
  }

  async function cuts() {                 // what a site leaves of the buildings on its border
    const mine = ++version;
    if (!rest.length || !looks) { if (extra) free(extra); extra = null; map.triggerRepaint(); return; }
    const n = 2 ** 15, E = 8192, go = p => [((p[0] + 180) / 360 * n), (1 - Math.asinh(Math.tan(p[1] * Math.PI / 180)) / Math.PI) / 2 * n], o = go(rest[0].geometry.coordinates[0][0][0]).map(Math.floor);
    const units = rest.map(f => ({id: f.id, top: f.properties.top, b: f.properties.b, look: looks[f.id], polys: f.geometry.coordinates.map(p => p.map((r, i) => { const q = r.map(c => { const v = go(c); return [Math.round((v[0] - o[0]) * E), Math.round((v[1] - o[1]) * E)]; }); return Site.ringArea(q) > 0 === !i ? q : q.reverse(); }))}));
    const t = {z: 15, x: o[0], y: o[1], extent: E}, m = await mesh(units, metres(15, o[1], E), () => mine === version);
    if (!m || mine !== version) return;
    upload(t, m); if (extra) free(extra); extra = t;
  }

  function hide(ids, features) {
    const changed = [...ids].filter(i => !hidden.has(i)).concat([...hidden].filter(i => !ids.has(i)));
    const before = hidden; hidden = new Set(ids); rest = features;
    if (changed.length) for (const t of tiles.values()) if (!t.ready || changed.some(i => t.all.has(i) || before.has(i))) t.want = (t.want || 0) + 1;
    cuts();
  }

  async function show(yes) {
    if (yes) await load();
    if (yes === on) return;
    on = yes;
    map.setPaintProperty('dbt', 'fill-extrusion-opacity', on ? 0 : 1); map.setPaintProperty('cut', 'fill-extrusion-opacity', on ? 0 : 1);
    base(on); if (on) cuts();
    map.triggerRepaint();
  }

  return {start(m, tile, before) { map = m; readTile = tile; map.addLayer(layer, before); }, show, hide, on: () => on,
    select: id => { selected = id ?? -1; map.triggerRepaint(); },
    test: () => ({ready: !working && !wanted.length && now.every(([t]) => t.ready), tiles: now.length, triangles: now.reduce((s, [t]) => s + (t.count || 0) / 3, 0), mb: Math.round([...tiles.values()].reduce((s, t) => s + (t.bytes || 0), 0) / 1e6)})};
})();
