/* GeoAI Milano, step 6: draws the created objects in detail. MIT licence.
   One WebGL layer that shares the map's depth, so city buildings hide the
   objects behind them. Shapes come in as UTM 32N metres. Windows, doors and
   cladding are painted by the shader; roofs, trees and paths are geometry. */
'use strict';
const Scene = (() => {
  const SUN = [-0.45, -0.6, 0.66];        // from the south-west
  const PLAIN = 0, WALL = 1, FRONT = 2, CLAD = 3, DOCK = 4;
  const STRIDE = 13;
  let map, gl, program, at, shadow, cast, version = 0, selected = null, parts = new Map();

  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const rot = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  function random(seed) {                 // the same object always looks the same
    let s = seed * 2654435761 >>> 0;
    return () => { s = s + 0x6D2B79F5 >>> 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }

  // ---- Roofs ----
  /* A pitched roof is a height above every point: ridges run along the longest
     side, and wide buildings get several spans. It works for any outline. */
  function roofPlan(shape, kind, walls, total) {
    let long = 0, axis = 0;
    for (const p of shape) for (let i = 1; i < p[0].length; i++) { const l = dist(p[0][i - 1], p[0][i]); if (l > long + 0.01) { long = l; axis = Math.atan2(p[0][i][1] - p[0][i - 1][1], p[0][i][0] - p[0][i - 1][0]); } }
    const v = shape.flatMap(p => p[0].map(q => rot(q, -axis)[1])), v0 = Math.min(...v), wide = Math.max(...v) - v0;
    const spans = Math.max(1, Math.round(wide / (kind === 'warehouse' ? 32 : 16))), half = wide / spans / 2;
    const rise = kind === 'warehouse' ? Math.min(half * 0.14, total * 0.35) : Math.min(half * 0.65, 7);
    return {axis, v0, half, spans, rise: +rise.toFixed(2), eaves: +(kind === 'warehouse' ? total - rise : walls).toFixed(2)};
  }
  const roofAt = (r, p) => { const t = ((rot(p, -r.axis)[1] - r.v0) / r.half) % 2; return r.eaves + r.rise * (1 - Math.abs(1 - Math.abs(t))); };

  // ---- Loading doors ----
  const doorsOn = l => l < 5 ? 0 : Math.max(1, Math.floor((l - 2) / 6));
  function dockWall(shape, site) {        // the long wall with most room in front
    let best = null;
    for (const p of shape) for (let i = 1; i < p[0].length; i++) {
      const a = p[0][i - 1], b = p[0][i], l = dist(a, b), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let room = 60;
      for (let k = 1; k < site.length; k++) {
        const c = site[k - 1], d = [site[k][0] - c[0], site[k][1] - c[1]], t = Math.max(0, Math.min(1, ((mid[0] - c[0]) * d[0] + (mid[1] - c[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
        room = Math.min(room, Math.hypot(mid[0] - c[0] - t * d[0], mid[1] - c[1] - t * d[1]));
      }
      const score = Math.round(l) * 1000 + room;
      if (!best || score > best.score) best = {score, a, b, l};
    }
    return best;
  }

  // ---- Mesh ----
  class Mesh {
    constructor(o) { this.o = o; this.data = []; }
    tri(a, b, c, colour, info, kind = PLAIN, storey = 1) {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...n) || 1;
      this.light([a, b, c], n.map(x => x / l), colour, info, kind, storey);
    }
    light(pts, n, colour, info, kind = PLAIN, storey = 1) {
      const shade = 0.68 + 0.36 * Math.max(0, n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2]);
      pts.forEach((p, i) => this.data.push(p[0] - this.o[0], p[1] - this.o[1], p[2], ...colour, shade, ...(info ? info[i] : [0, 0, 0, 0]), kind, storey));
    }
    flat(polys, z, colour) {              // z: a number, or a function of the point
      const h = typeof z === 'function' ? z : () => z;
      for (const p of polys) {
        const rings = p.map(r => r.slice(0, -1)), all = rings.flat(), holes = [];
        let n = 0;
        rings.forEach((r, i) => { if (i) holes.push(n); n += r.length; });
        const o = all[0], t = Libs.earcut(all.flatMap(q => [q[0] - o[0], q[1] - o[1]]), holes);
        for (let i = 0; i < t.length; i += 3) {
          let v = [all[t[i]], all[t[i + 1]], all[t[i + 2]]].map(q => [q[0], q[1], h(q)]);
          if ((v[1][0] - v[0][0]) * (v[2][1] - v[0][1]) - (v[1][1] - v[0][1]) * (v[2][0] - v[0][0]) < 0) v = [v[0], v[2], v[1]];
          this.tri(...v, colour);
        }
      }
    }
    // A wall from a to b. Tops may differ; "at" and "len" place it in a longer wall.
    wall(a, b, z, ta, tb, colour, out, kind = PLAIN, storey = 1, high = 0, at0 = 0, len = dist(a, b)) {
      const l = dist(a, b), n = [(b[1] - a[1]) / (l || 1) * out, -(b[0] - a[0]) / (l || 1) * out, 0];
      const A = [...a, z], B = [...b, z], C = [...b, tb], D = [...a, ta];
      const i = p => [p === A || p === D ? at0 : at0 + l, p[2], len, high];
      this.light([A, B, C, A, C, D], n, colour, [A, B, C, A, C, D].map(i), kind, storey);
    }
  }

  // Which way is out: +1 when the ring runs anticlockwise (holes the other way).
  const outward = (ring, hole) => (Site.ringArea(ring) > 0 ? 1 : -1) * (hole ? -1 : 1);

  function inset(ring, d) {               // small inward offset; null if it folds
    const r = ring.slice(0, -1), s = outward(ring), n = r.length, out = [];
    for (let i = 0; i < n; i++) {
      const p = r[(i + n - 1) % n], q = r[i], t = r[(i + 1) % n], a = dist(p, q), b = dist(q, t);
      if (a < 3 * d || b < 3 * d) return null;
      const u = [-(q[1] - p[1]) / a * s, (q[0] - p[0]) / a * s], v = [-(t[1] - q[1]) / b * s, (t[0] - q[0]) / b * s], k = 1 + u[0] * v[0] + u[1] * v[1];
      if (k < 0.3) return null;
      out.push([q[0] + (u[0] + v[0]) * d / k, q[1] + (u[1] + v[1]) * d / k]);
    }
    return [...out, out[0]];
  }

  function block(mesh, o, shape) {
    const wall = rgb(o.colour), store = o.kind === 'warehouse', r = o.roof === 'pitched' ? o.plan : null;
    const top = o.walls, front = dockWall(shape, o.site.utm);
    const cover = store ? mix(wall, [1, 1, 1], 0.35) : r ? [0.62, 0.33, 0.24] : mix(wall, [0.8, 0.8, 0.78], 0.75);
    const rim = !r && shape.length === 1 && shape[0].length === 1 ? inset(shape[0][0], 0.4) : null;

    for (const p of shape) p.forEach((ring, hole) => {
      const out = outward(ring, hole);
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1], b = ring[i], len = dist(a, b), main = a === front.a && b === front.b;
        const kind = store ? (main ? DOCK : CLAD) : (main ? FRONT : WALL), storey = store ? 1 : o.storey;
        const cuts = [0, 1];
        if (r) {                          // break the wall where the roof turns
          const va = (rot(a, -r.axis)[1] - r.v0) / r.half, vb = (rot(b, -r.axis)[1] - r.v0) / r.half;
          for (let k = Math.ceil(Math.min(va, vb)); k < Math.max(va, vb); k++) { const t = (k - va) / (vb - va); if (t > 1e-6 && t < 1 - 1e-6) cuts.push(t); }
          cuts.sort((x, y) => x - y);
        }
        const at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        for (let k = 1; k < cuts.length; k++) {
          const s = at(cuts[k - 1]), e = at(cuts[k]);
          mesh.wall(s, e, 0, r ? roofAt(r, s) : top, r ? roofAt(r, e) : top, wall, out, kind, storey, top, cuts[k - 1] * len, len);
        }
      }
    });

    if (r) {
      const c = shape.flatMap(p => p[0].map(q => rot(q, -r.axis))), x0 = Math.min(...c.map(q => q[0])) - 1, x1 = Math.max(...c.map(q => q[0])) + 1;
      for (let k = 0; k < r.spans * 2; k++) {
        const y0 = r.v0 + k * r.half - (k ? 0 : 1), y1 = r.v0 + (k + 1) * r.half + (k === r.spans * 2 - 1 ? 1 : 0), up = k % 2 === 0;
        const strip = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(q => rot(q, r.axis));
        const low = r.v0 + (up ? k : k + 1) * r.half;
        mesh.flat(clip('intersection', shape, [[strip]]), q => r.eaves + r.rise * Math.max(0, Math.abs(rot(q, -r.axis)[1] - low) / r.half), cover);
      }
    } else if (rim) {                     // a flat roof behind a low parapet
      mesh.flat([[shape[0][0], rim]], top, mix(wall, [1, 1, 1], 0.25));
      const out = outward(rim);
      for (let i = 1; i < rim.length; i++) mesh.wall(rim[i - 1], rim[i], top - 0.8, top, top, mix(wall, [1, 1, 1], 0.1), -out);
      mesh.flat([[rim]], top - 0.8, cover);
    } else mesh.flat(shape, top, cover);
  }

  // polygon-clipping works best close to zero, so move there and back.
  function clip(what, a, b) {
    const o = a[0][0][0], go = (x, s) => x.map(p => p.map(r => r.map(q => [q[0] + s * o[0], q[1] + s * o[1]])));
    return go(Libs.clip[what](go(a, -1), go(b, -1)), 1);
  }

  // ---- Parks ----
  // A paved yard, 14 m deep, in front of the loading doors.
  function yard(o) {
    const w = dockWall(o.shape, o.site.utm), ring = o.shape.find(p => p[0].includes(w.a))[0], s = outward(ring) * 14 / w.l;
    const n = [(w.b[1] - w.a[1]) * s, -(w.b[0] - w.a[0]) * s], go = p => [p[0] + n[0], p[1] + n[1]];
    return [[w.a, w.b, go(w.b), go(w.a), w.a]];
  }

  function parkPlan(o, shape, yards) {
    const whole = Site.area(o.shape), r = random(o.id + 7);
    let long = 0, axis = 0;
    for (let i = 1; i < o.shape[0][0].length; i++) { const l = dist(o.shape[0][0][i - 1], o.shape[0][0][i]); if (l > long) { long = l; axis = Math.atan2(o.shape[0][0][i][1] - o.shape[0][0][i - 1][1], o.shape[0][0][i][0] - o.shape[0][0][i - 1][0]); } }
    const q = o.shape.flatMap(p => p[0].map(x => rot(x, -axis))), b = Site.box(q), c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    let paths = [];
    if (whole > 150 || yards.length) {
      const w = whole > 2500 ? 1.5 : 1, far = Math.max(b[2] - b[0], b[3] - b[1]), strips = yards.map(y => [y]);
      const box = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(p => rot(p, axis))];
      if (whole > 150) {
      const step = 60, nx = Math.max(1, Math.round((b[2] - b[0]) / step)), ny = Math.max(1, Math.round((b[3] - b[1]) / step));
      for (let i = 0; i < nx; i++) { const x = b[0] + (b[2] - b[0]) * (i + 0.5) / nx; strips.push([box(x - w, c[1] - far, x + w, c[1] + far)]); }
      for (let i = 0; i < ny; i++) { const y = b[1] + (b[3] - b[1]) * (i + 0.5) / ny; strips.push([box(c[0] - far, y - w, c[0] + far, y + w)]); }
      if (whole > 1200) {                 // a round place where the paths meet
        const x = b[0] + (b[2] - b[0]) * (Math.floor(nx / 2) + 0.5) / nx, y = b[1] + (b[3] - b[1]) * (Math.floor(ny / 2) + 0.5) / ny, R = Math.min(9, Math.sqrt(whole) / 11);
        strips.push([[Array.from({length: 25}, (_, i) => rot([x + R * Math.cos(i % 24 * Math.PI / 12), y + R * Math.sin(i % 24 * Math.PI / 12)], axis))]]);
      }
      }
      const o0 = shape[0][0][0], near = x => x.map(p => p.map(g => g.map(t => [t[0] - o0[0], t[1] - o0[1]])));
      const back = x => x.map(p => p.map(g => g.map(t => [t[0] + o0[0], t[1] + o0[1]])));
      paths = back(Libs.clip.intersection(near(shape), Libs.clip.union(...strips.map(near))));
    }
    const grass = paths.length ? clip('difference', shape, paths) : shape;

    // Trees keep clear of the border, the paths and each other.
    const edges = grass.flatMap(p => p.flatMap(g => g.slice(1).map((x, i) => [g[i], x]))), trees = [], cells = new Map();
    const gap = (p, [a, e]) => { const d = [e[0] - a[0], e[1] - a[1]], l = d[0] ** 2 + d[1] ** 2, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l)) : 0; return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]); };
    const green = Site.area(grass), want = Math.min(2000, o.trees ?? Math.round(green / 75)), box = Site.box(grass.flat(2));
    const space = Math.max(3.2, Math.min(7, Math.sqrt(green / Math.max(1, want)) * 0.72));
    const real = (o.site.trees || []).filter(t => t.x > box[0] - 15 && t.x < box[2] + 15 && t.y > box[1] - 15 && t.y < box[3] + 15);
    const key = p => Math.floor(p[0] / space) + ' ' + Math.floor(p[1] / space);
    for (let i = 0; i < want * 40 && trees.length < want; i++) {
      const p = [box[0] + r() * (box[2] - box[0]), box[1] + r() * (box[3] - box[1])];
      if (!grass.some(g => Site.inside(p, g[0]) && !g.slice(1).some(h => Site.inside(p, h)))) continue;
      const cx = Math.floor(p[0] / space), cy = Math.floor(p[1] / space);
      let ok = true;
      for (let x = cx - 1; ok && x <= cx + 1; x++) for (let y = cy - 1; ok && y <= cy + 1; y++) ok = !(cells.get(x + ' ' + y) || []).some(t => dist(t, p) < space);
      if (!ok || edges.some(e => gap(p, e) < 1.6) || real.some(t => Math.hypot(t.x - p[0], t.y - p[1]) < space / 2 + Math.max(1.5, t.d / 2))) continue;
      cells.set(key(p), [...(cells.get(key(p)) || []), p]);
      trees.push([p[0], p[1], Math.min(1, space / 6) * (0.75 + 0.5 * r()), r()]);
    }
    return {grass, paths, trees};
  }

  function tree(mesh, [x, y, s, tint]) {
    const h = 9 * s, w = 2.7 * s, sides = 7, green = mix([0.2, 0.42, 0.2], [0.42, 0.58, 0.25], tint);
    const ring = (z, r) => Array.from({length: sides}, (_, i) => { const a = i / sides * Math.PI * 2 + tint * 6; return [x + r * Math.cos(a), y + r * Math.sin(a), z]; });
    const join = (a, b, c) => { for (let i = 0; i < sides; i++) { const j = (i + 1) % sides; mesh.tri(a[i], a[j], b[j], c); mesh.tri(a[i], b[j], b[i], c); } };
    join(ring(0, 0.22 * s), ring(h * 0.35, 0.18 * s), [0.4, 0.3, 0.22]);
    const r = [ring(h * 0.26, w * 0.45), ring(h * 0.45, w), ring(h * 0.72, w * 0.85), ring(h * 0.93, w * 0.35)];
    r.slice(1).forEach((b, i) => join(r[i], b, green));
    const tip = [x, y, h];
    for (let i = 0; i < sides; i++) mesh.tri(r[3][i], r[3][(i + 1) % sides], tip, green);
  }

  function park(mesh, o, shape, yards) {
    const p = o.garden = parkPlan(o, shape, yards), grass = rgb(o.colour);
    mesh.flat(p.grass, 0.15, grass);
    mesh.flat(p.paths, 0.15, [0.86, 0.8, 0.68]);
    p.trees.forEach(t => tree(mesh, t));
  }

  // ---- Shader ----
  const VERTEX = `#version 300 es
    uniform mat4 u_matrix; in vec3 a_pos; in vec3 a_colour; in float a_shade; in vec4 a_info; in vec2 a_kind;
    ${Shade.VERTEX} out vec3 v_here; out vec3 v_colour; out float v_shade; out vec4 v_info; flat out vec2 v_kind; out float v_z;
    void main() { v_sunpos = (u_light * vec4(a_pos, 1.0)).xyz; v_here = a_pos; gl_Position = u_matrix * vec4(a_pos, 1.0); v_colour = a_colour; v_shade = a_shade; v_info = a_info; v_kind = a_kind; v_z = a_pos.z; }`;
  const FRAGMENT = `#version 300 es
    precision highp float; ${Light.GLSL} ${Shade.GLSL} in vec3 v_here;
    uniform sampler2D u_shade; uniform vec2 u_size; uniform float u_dark; uniform float u_real; in float v_z;
    uniform float u_selected; in vec3 v_colour; in float v_shade; in vec4 v_info; flat in vec2 v_kind; out vec4 colour;
    // Share of a pixel between a and b on a repeating axis, smooth at any distance.
    float band(float x, float a, float b, float px) {
      float w = max(px, 1e-4) * 0.75, f = fract(x);
      float s = smoothstep(a - w, a + w, f) * (1.0 - smoothstep(b - w, b + w, f));
      return mix(s, b - a, smoothstep(0.35, 1.0, px));
    }
    float span(float x, float a, float b, float px) { float w = max(px, 1e-4) * 0.75; return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec3 c = v_colour, glow = vec3(0.0); float u = v_info.x, v = v_info.y, len = v_info.z, high = v_info.w, pu = fwidth(v_info.x), pv = fwidth(v_info.y);
      if (v_kind.x > 0.5 && v_kind.x < 2.5) {
        float storey = v_kind.y, bays = max(1.0, floor((len - 0.8) / 3.0)), bay = (len - 0.8) / bays;
        float x = (u - 0.4) / bay, y = v / storey, px = pu / bay, py = pv / storey;
        float on = step(0.4, u) * step(u, len - 0.4) * step(v, high - 0.02);
        float ground = 1.0 - step(1.0, y);
        float glass = on * mix(band(x, 0.22, 0.78, px) * band(y, 0.30, 0.82, py), band(x, 0.10, 0.90, px) * band(y, 0.14, 0.84, py), ground);
        float sharp = 1.0 - smoothstep(0.3, 0.8, max(px, py));
        vec3 pane = mix(vec3(0.17, 0.24, 0.31), vec3(0.45, 0.56, 0.64), sharp * 0.55 * hash(floor(vec2(x, y))) + 0.12);
        c *= 1.0 - 0.13 * band(y, 0.0, 0.07, py) * step(v, high);
        c = mix(c, pane, glass);
        float open = mix(u_awake.x, u_awake.z, ground); glow = glass * mix(open, step(hash(floor(vec2(x, y)) + 3.0), open), sharp) * vec3(1.0, 0.84, 0.58);
        if (v_kind.x > 1.5 && len > 5.0) {
          float d = abs(u - len * 0.5), e = max(pu, 1e-4);
          c = mix(c, vec3(0.93), (1.0 - smoothstep(1.7 - e, 1.7 + e, d)) * (1.0 - smoothstep(2.75, 2.75 + pv, v)));
          c = mix(c, vec3(0.13, 0.15, 0.17), (1.0 - smoothstep(1.3 - e, 1.3 + e, d)) * (1.0 - smoothstep(2.35, 2.35 + pv, v)));
        }
      } else if (v_kind.x > 2.5) {
        c *= 1.0 - 0.16 * band(u, 0.0, 0.22, pu);
        c *= 1.0 - 0.35 * (1.0 - smoothstep(0.5, 0.5 + pv, v));
        if (v_kind.x > 3.5 && len >= 5.0) {
          float doors = max(1.0, floor((len - 2.0) / 6.0)), pitch = (len - 2.0) / doors, x = (u - 1.0) / pitch, px = pu / pitch;
          float w = min(3.6, pitch * 0.8), top = min(4.2, high * 0.72), on = step(1.0, u) * step(u, len - 1.0);
          float side = (1.0 - w / pitch) * 0.5, f = 0.35 / pitch;
          float frame = on * band(x, side - f, 1.0 - side + f, px) * span(v, -1.0, top + 0.35, pv);
          float door = on * band(x, side, 1.0 - side, px) * span(v, -1.0, top, pv);
          c = mix(c, vec3(0.16, 0.17, 0.18), frame);
          c = mix(c, vec3(0.88, 0.89, 0.88) * (1.0 - 0.18 * band(v / 0.6, 0.0, 0.12, pv / 0.6)), door);
          c = mix(c, vec3(0.93, 0.72, 0.15), frame * (1.0 - door) * (1.0 - smoothstep(1.1, 1.1 + pv, v)));
        }
      }
      c = mix(c, vec3(0.70, 0.17, 0.17), 0.55 * u_selected);
      if (u_dark > 0.0 && v_z < 0.4 && v_kind.x < 0.5) c *= 1.0 - u_dark * texture(u_shade, gl_FragCoord.xy / u_size).r;      // grass and paths take the shadows
      float shade = v_shade;
      if (u_real > 0.5 && v_z >= 0.2) {                      // the same light as the city around it
        vec3 n = -normalize(cross(dFdx(v_here), dFdy(v_here))); float d = max(0.0, dot(n, u_sun)), lit = sunlit();
        shade = v_kind.x < 0.5 && v_z > 0.4 && abs(n.z) < 0.98 ? 0.66 + 0.40 * d * mix(0.25, 1.0, lit) + 0.08 * n.z : n.z > 0.98 ? (0.80 + 0.22 * min(1.0, u_sun.z / 0.6)) * mix(0.68, 1.0, lit) : 0.70 + 0.36 * d * lit;
      }
      c = c * shade * u_tint;
      if (v_kind.x > 0.5) c += v_colour * vec3(1.0, 0.84, 0.58) * 0.4 * exp(-v / 5.0) * u_awake.w;
      colour = vec4(c + glow * u_awake.w, 1.0);
    }`;

  function compile() {
    const make = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    program = gl.createProgram();
    gl.attachShader(program, make(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, make(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    at = {matrix: gl.getUniformLocation(program, 'u_matrix'), selected: gl.getUniformLocation(program, 'u_selected')};
    for (const n of ['u_sun', 'u_tint', 'u_awake', 'u_shade', 'u_size', 'u_dark', 'u_real', 'u_sunmap', 'u_sunon', 'u_light']) at[n] = gl.getUniformLocation(program, n);
    shadow = gl.createProgram();          // the same shapes, laid flat along the sunlight
    gl.attachShader(shadow, make(gl.VERTEX_SHADER, '#version 300 es\nuniform mat4 u_matrix; uniform vec2 u_shift; uniform float u_keep; in vec3 a_pos; out float v_z; void main() { v_z = a_pos.z; gl_Position = u_matrix * vec4(a_pos.xy + u_shift * a_pos.z, a_pos.z * u_keep, 1.0); }'));
    gl.attachShader(shadow, make(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; in float v_z; out vec4 colour; void main() { if (v_z < 0.4) discard; colour = vec4(1.0); }'));
    gl.bindAttribLocation(shadow, gl.getAttribLocation(program, 'a_pos'), 'a_pos'); gl.linkProgram(shadow);
    if (!gl.getProgramParameter(shadow, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(shadow));
    cast = {matrix: gl.getUniformLocation(shadow, 'u_matrix'), shift: gl.getUniformLocation(shadow, 'u_shift'), keep: gl.getUniformLocation(shadow, 'u_keep')};
  }

  function placed(m, p) {                 // move to the object and scale metres to map units, in double precision
    const [x, y] = p.origin, s = p.scale, t = new Float32Array(16);
    for (let i = 0; i < 4; i++) { t[i] = m[i] * s; t[4 + i] = m[4 + i] * s; t[8 + i] = m[8 + i] * s; t[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i]; }
    return t;
  }
  function shade(m, shift, keep = 0) {
    if (!parts.size || !shadow) return;
    gl.useProgram(shadow); gl.uniform2fv(cast.shift, shift); gl.uniform1f(cast.keep, keep);
    for (const p of parts.values()) { gl.uniformMatrix4fv(cast.matrix, false, placed(m, p)); gl.bindVertexArray(p.vao); gl.drawArrays(gl.TRIANGLES, 0, p.count); }
    gl.bindVertexArray(null);
  }

  function upload(part) {
    const buffer = gl.createBuffer(), vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, part.data, gl.STATIC_DRAW);
    let offset = 0;
    for (const [name, n] of [['a_pos', 3], ['a_colour', 3], ['a_shade', 1], ['a_info', 4], ['a_kind', 2]]) {
      const l = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, STRIDE * 4, offset); offset += n * 4;
    }
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    Object.assign(part, {buffer, vao});
  }

  const layer = {
    id: 'scene', type: 'custom', renderingMode: '3d',
    onAdd(_, context) { gl = context; compile(); parts.forEach(p => upload(p)); },
    onRemove() { gl.deleteProgram(program); gl.deleteProgram(shadow); },
    render(_, args) {
      if (!parts.size) return;
      const m = args.defaultProjectionData.mainMatrix;
      gl.useProgram(program); Light.uniforms(gl, City.on() ? at : {}); if (!City.on()) { gl.uniform3f(at.u_tint, 1, 1, 1); gl.uniform4f(at.u_awake, 0, 0, 0, 0); } gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
      const cast = City.cast(); gl.uniform1i(at.u_shade, 0); gl.uniform1f(at.u_dark, cast ? cast.dark : 0);
      if (cast) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cast.t); gl.uniform2f(at.u_size, gl.drawingBufferWidth, gl.drawingBufferHeight); }
      Shade.bind(at, City.on()); gl.uniform1f(at.u_real, City.on() ? 1 : 0);
      for (const [id, p] of parts) {
        gl.uniformMatrix4fv(at.matrix, false, placed(m, p)); gl.uniformMatrix4fv(at.u_light, false, Shade.place(l => placed(l, p)));
        gl.uniform1f(at.selected, id === selected ? 1 : 0);
        gl.bindVertexArray(p.vao); gl.drawArrays(gl.TRIANGLES, 0, p.count);
      }
      gl.bindVertexArray(null);
    },
  };

  function build(o, shape, yards) {
    const origin = shape[0][0][0], mesh = new Mesh(origin);
    if (o.kind === 'park') park(mesh, o, shape, yards); else { block(mesh, o, shape); for (const t of o.tiers || []) block(mesh, {...o, roof: 'flat', walls: t.walls}, t.shape); }
    const ll = Geo.fromUtm(...origin), zero = maplibregl.MercatorCoordinate.fromLngLat(ll, 0), scale = zero.meterInMercatorCoordinateUnits();
    const data = new Float32Array(mesh.data), n = data.length;
    for (let i = 0; i < n; i += STRIDE) { // UTM metres to exact map positions
      const c = maplibregl.MercatorCoordinate.fromLngLat(Geo.fromUtm(mesh.data[i] + origin[0], mesh.data[i + 1] + origin[1]), 0);
      data[i] = (c.x - zero.x) / scale; data[i + 1] = (c.y - zero.y) / scale;
    }
    return {data, count: n / STRIDE, origin: [zero.x, zero.y], scale};
  }

  function update(list) {                 // list: [{o, shape}]
    Trees.hide(list.filter(x => x.o.kind !== 'park').map(x => x.shape));      // a park keeps the real trees
    const next = new Map(), stores = list.filter(x => x.o.kind === 'warehouse').map(x => yard(x.o));
    for (const {o, shape} of list) {
      const b = Site.box(shape.flat(2)), yards = o.kind !== 'park' ? [] : stores.filter(y => { const c = Site.box(y[0]); return c[0] < b[2] && c[2] > b[0] && c[1] < b[3] && c[3] > b[1]; });
      const key = JSON.stringify([shape, yards, o.colour, o.roof, o.trees, o.tiers, o.walls]), old = parts.get(o.id);
      if (old && old.key === key) { if (!o.garden) o.garden = old.garden; next.set(o.id, old); continue; }
      const p = build(o, shape, yards);
      p.key = key; p.garden = o.garden;
      if (gl) upload(p);
      next.set(o.id, p);
    }
    for (const [id, p] of parts) if (next.get(id) !== p) { gl.deleteBuffer(p.buffer); gl.deleteVertexArray(p.vao); }
    parts = next; version++;
    map.triggerRepaint();
  }

  return {version: () => version, draw: args => layer.render(gl, args), shade, roofPlan, dockWall, doorsOn, update, select: id => { selected = id; map.triggerRepaint(); },
    start(m, before) { map = m; map.addLayer(layer, before); }, count: () => [...parts.values()].reduce((s, p) => s + p.count, 0)};
})();
