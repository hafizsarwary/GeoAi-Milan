/* GeoAI Milano: the public trees of Milan, in their real places. MIT licence.
   Position, species, height and crown width come from the city's tree list.
   Leaves, trunk and the exact shape are drawn by the shader. */
'use strict';
const Trees = (() => {
  const Z = 15, N = 2 ** Z, STRIDE = 16, TALL = 9;      // y points south
  let map, gl, program, shade, picker, meshes, on = false, meta = null, ready = false, selected = -1, shapes = [];
  const tiles = new Map(), waiting = {};
  window.treePack = (name, text) => waiting[name] && waiting[name](text);

  // ---- Data ----
  const script = src => new Promise((yes, no) => { const t = document.createElement('script'); t.src = src; t.onload = () => { t.remove(); yes(); }; t.onerror = () => { t.remove(); no(new Error(src + ' did not load')); }; document.head.append(t); });
  let loading = null;
  const load = () => loading || (loading = script('data/trees.js').then(() => {
    meta = window.TREES;
    for (const name of meta.tiles) { const [, x, y] = name.split('_').map(Number); tiles.set(name, {name, x, y, unit: City.metres(Z, y, 1)}); }
  }).catch(e => { loading = null; throw e; }));

  function fetchTile(t) {
    if (!t.data) t.data = new Promise((yes, no) => { waiting[t.name] = yes; script('data/trees/' + t.name + '.js').catch(no); }).then(async text => {
      delete waiting[t.name];
      const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0)), raw = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      const n = new Uint32Array(raw, 0, 1)[0], col = i => new Uint16Array(raw, 4 + 4 * n + 2 * n * i, n);
      return {n, id: new Uint32Array(raw, 4, n), x: col(0), y: col(1), h: col(2), d: col(3), kind: col(4)};
    }).catch(e => { t.data = null; throw e; });
    return t.data;
  }

  // Trees give way to what the visitor creates.
  const go = (t, p) => { const ll = Geo.fromUtm(p[0], p[1]); return [((ll[0] + 180) / 360 * N - t.x) * 65536, ((1 - Math.asinh(Math.tan(ll[1] * Math.PI / 180)) / Math.PI) / 2 * N - t.y) * 65536]; };
  const inShape = (p, polys) => polys.some(q => Site.inside(p, q[0]) && !q.slice(1).some(h => Site.inside(p, h)));
  function blocked(t) {
    return shapes.map(s => s.map(p => p.map(r => r.map(q => go(t, q))))).map(polys => ({polys, box: Site.box(polys.flat(2))})).filter(s => s.box[0] < 65536 && s.box[1] < 65536 && s.box[2] > 0 && s.box[3] > 0);
  }

  function upload(t, d) {
    const data = new ArrayBuffer(d.n * STRIDE), v = new DataView(data), no = blocked(t), cells = Array.from({length: 16}, () => [0, 0]);
    let n = 0;
    for (let i = 0; i < d.n; i++) {
      const p = [d.x[i], d.y[i]], c = (d.y[i] >> 14) * 4 + (d.x[i] >> 14);
      if (no.some(s => p[0] >= s.box[0] && p[0] <= s.box[2] && p[1] >= s.box[1] && p[1] <= s.box[3] && inShape(p, s.polys))) continue;
      const k = meta.kinds[d.kind[i] & 32767], o = n * STRIDE;
      v.setUint16(o, d.x[i], true); v.setUint16(o + 2, d.y[i], true); v.setUint16(o + 4, d.h[i], true); v.setUint16(o + 6, d.d[i], true);
      v.setUint8(o + 8, k[2]); v.setUint8(o + 9, k[3]); v.setUint8(o + 10, d.id[i] * 37 % 251); v.setFloat32(o + 12, d.id[i], true);
      if (!cells[c][1]) cells[c][0] = n;
      cells[c][1]++; n++;
    }
    if (!t.buffer) t.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, t.buffer); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(data, 0, n * STRIDE), gl.STATIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    t.cells = cells; t.mark = no.length; t.ready = true;
  }

  // ---- One round ball, and a trunk, in three levels of detail ----
  function ball(times) {
    const g = (1 + Math.sqrt(5)) / 2, norm = p => { const l = Math.hypot(...p); return p.map(x => x / l); };
    let v = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map(norm);
    let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (let i = 0; i < times; i++) {
      const seen = new Map(), mid = (a, b) => { const k = Math.min(a, b) * 10000 + Math.max(a, b); if (!seen.has(k)) { seen.set(k, v.length); v.push(norm(v[a].map((x, j) => (x + v[b][j]) / 2))); } return seen.get(k); };
      f = f.flatMap(([a, b, c]) => { const x = mid(a, b), y = mid(b, c), z = mid(c, a); return [[a, x, z], [b, y, x], [c, z, y], [x, y, z]]; });
    }
    const points = v.flatMap(p => [...p, 1]), index = f.flat(), sides = times ? 5 : 3, first = v.length;
    for (let i = 0; i < sides; i++) { const a = i / sides * 2 * Math.PI; points.push(Math.cos(a), Math.sin(a), 0, 0, Math.cos(a), Math.sin(a), 1, 0); }
    for (let i = 0; i < sides; i++) { const a = first + 2 * i, b = first + 2 * ((i + 1) % sides); index.push(a, b, b + 1, a, b + 1, a + 1); }
    const m = {vao: gl.createVertexArray(), count: index.length};
    gl.bindVertexArray(m.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
    for (const i of [1, 2, 3]) { gl.enableVertexAttribArray(i); gl.vertexAttribDivisor(i, 1); }
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    return m;
  }

  // ---- Shaders ----
  const VERTEX = `#version 300 es
    layout(location=0) in vec4 a_ball; layout(location=1) in vec4 a_tree; layout(location=2) in vec4 a_kind; layout(location=3) in float a_id;
    uniform mat4 u_matrix; uniform float u_unit; uniform vec2 u_shift; uniform float u_selected;
    ${Shade.VERTEX} out vec3 v_normal; out vec3 v_leaf; out float v_up; flat out vec4 v_kind; flat out float v_id; flat out float v_hot;
    void main() {
      float h = a_tree.z * 0.01, r = a_tree.w * 0.005, shape = a_kind.x, seed = a_kind.z;
      vec3 p, n = a_ball.xyz;
      float low = shape == 1.0 ? 0.30 : shape == 2.0 ? 0.07 : shape == 3.0 ? 0.09 : shape == 4.0 ? 0.74 : shape == 5.0 ? 0.55 : 0.25;
      if (a_ball.w > 0.5) {                                   // the crown
        float t = a_ball.z * 0.5 + 0.5, a = atan(a_ball.y, a_ball.x), ring = length(a_ball.xy);
        vec2 dir = ring > 1e-4 ? a_ball.xy / ring : vec2(0.0);
        if (shape == 2.0) ring = pow(ring, 0.6);
        else if (shape == 3.0) { ring = t < 0.03 ? 0.0 : pow(1.0 - t, 0.85) * 1.05; n = normalize(vec3(dir, 0.45)); }
        else if (shape == 1.0) { ring = pow(ring, 0.8); t = pow(t, 0.9); }
        else if (shape == 4.0) ring *= 0.65 + 0.35 * abs(cos(a * 4.0 + seed));
        else if (shape == 5.0) ring = pow(ring, 0.7);
        float puff = shape == 2.0 || shape == 3.0 ? 0.35 : 1.0;     // leaf masses, different for every tree
        float lump = 0.13 * sin(a * 3.0 + seed + t * 6.0) + 0.10 * sin(a * 5.0 - seed * 1.7 - t * 11.0) + 0.06 * sin(a * 8.0 + seed * 2.3 + t * 17.0);
        ring *= 1.0 + puff * lump; n = normalize(n + puff * 1.4 * lump * vec3(dir, 0.6));
        t = clamp(t + puff * 0.05 * sin(a * 4.0 + seed * 3.1) * a_ball.z, 0.0, 1.0);
        p = vec3(dir * ring * r, h * mix(low, 1.0, t)); v_up = t;
      } else {                                                // the trunk
        p = vec3(a_ball.xy * (0.05 + h * 0.012) * (1.2 - 0.5 * a_ball.z), a_ball.z * h * (low + 0.18)); n = vec3(a_ball.xy, 0.0); v_up = -1.0;
      }
      float flatten = step(1e-6, abs(u_shift.x));
      v_normal = n; v_leaf = p + vec3(seed * 1.3, seed * 0.7, 0.0); v_kind = a_kind; v_id = a_id; v_hot = abs(a_id - u_selected) < 0.5 ? 1.0 : 0.0;
      v_sunpos = (u_light * vec4(a_tree.xy + p.xy / u_unit, p.z, 1.0)).xyz;
      gl_Position = u_matrix * vec4(a_tree.xy + (p.xy + u_shift * p.z) / u_unit, p.z * (1.0 - flatten), 1.0);
    }`;
  const FRAGMENT = `#version 300 es
    precision highp float;
    ${Light.GLSL} ${Shade.GLSL} uniform vec3 u_eye; in vec3 v_normal; in vec3 v_leaf; in float v_up; flat in vec4 v_kind; flat in float v_id; flat in float v_hot; out vec4 colour;
    float hash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
    float noise(vec3 p) {
      vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
    }
    void main() {
      vec3 n = normalize(v_normal), c; float light = 0.62 + 0.42 * max(0.0, dot(n, u_sun)) * mix(0.25, 1.0, sunlit()) + 0.10 * n.z;
      if (v_up < 0.0) c = vec3(.38, .32, .26);
      else {
        float fine = 1.0 - smoothstep(0.12, 0.5, fwidth(v_leaf.x) + fwidth(v_leaf.y)), leaves = mix(0.5, noise(v_leaf * 3.1), fine), clumps = noise(v_leaf * 1.1);
        if (dot(n, u_eye) < 0.60 * fine * leaves * leaves + 0.18 * fine * clumps) discard;    // a ragged edge, not a smooth ball
        float r = v_kind.z / 251.0, t = v_kind.y;
        c = t == 1.0 ? mix(vec3(.17, .29, .19), vec3(.23, .34, .22), r) : t == 2.0 ? vec3(.36, .20, .23) : t == 3.0 ? vec3(.36, .46, .45) : t == 4.0 ? vec3(.58, .61, .26) : t == 5.0 ? vec3(.46, .54, .42)
          : mix(vec3(.25, .39, .17), vec3(.38, .48, .22), r);
        c *= 0.50 + 0.55 * clumps + 0.45 * leaves;
        light *= mix(0.62, 1.05, smoothstep(0.0, 0.8, v_up));
      }
      c = c * light * u_tint + c * vec3(1.0, .84, .58) * 0.30 * u_awake.w * (1.0 - smoothstep(-0.2, 0.7, v_up));      // lamps light it from below
      colour = vec4(mix(c, vec3(.78, .20, .20), 0.6 * v_hot), 1.0);
    }`;
  const SHADE = '#version 300 es\nprecision highp float; out vec4 colour; void main() { colour = vec4(1.0); }';
  // Alpha 0.5 tells a tree from a building when the visitor clicks.
  const PICK = `#version 300 es
    precision highp float; flat in float v_id; out vec4 colour;
    void main() { colour = vec4(mod(v_id, 256.0), mod(floor(v_id / 256.0), 256.0), floor(v_id / 65536.0), 128.0) / 255.0; }`;

  // ---- What to draw ----
  let list = [];
  function camera() {                     // eye position, in metres around the centre of the map
    const c = map.getCenter(), high = map.getCanvas().clientHeight, size = 40075016.686 * Math.cos(c.lat * Math.PI / 180) / 512 / 2 ** map.getZoom();
    const focal = high / 2 / Math.tan(map.getVerticalFieldOfView() * Math.PI / 360), far = focal * size, pitch = map.getPitch() * Math.PI / 180, turn = map.getBearing() * Math.PI / 180, back = far * Math.sin(pitch);
    return {c, focal, x: -Math.sin(turn) * back, y: Math.cos(turn) * back, z: far * Math.cos(pitch), dir: [-Math.sin(turn) * Math.sin(pitch), Math.cos(turn) * Math.sin(pitch), Math.cos(pitch)]};
  }

  function choose(m) {
    list = [];
    if (!on || !meta) return;
    const e = camera(), cx = (e.c.lng + 180) / 360 * N, cy = (1 - Math.asinh(Math.tan(e.c.lat * Math.PI / 180)) / Math.PI) / 2 * N, want = [];
    // Rough test: is a square of ground, or a tree on it, inside the picture?
    const seen = (q, x0, y0, s) => { let a = 0, b = 0, c = 0, d = 0, n = 0; for (const X of [x0, x0 + s]) for (const Y of [y0, y0 + s]) for (const H of [0, 30]) { const w = q[3] * X + q[7] * Y + q[11] * H + q[15], x = q[0] * X + q[4] * Y + q[8] * H + q[12], y = q[1] * X + q[5] * Y + q[9] * H + q[13]; a += x < -w; b += x > w; c += y < -w; d += y > w; n++; } return a < n && b < n && c < n && d < n; };
    for (const t of tiles.values()) {
      const near = (x, y, s) => { const dx = Math.max(x - e.x, 0, e.x - x - s), dy = Math.max(y - e.y, 0, e.y - y - s); return TALL * e.focal / Math.max(1, Math.hypot(dx, dy, e.z)); };
      const X = (t.x - cx) * t.unit, Y = (t.y - cy) * t.unit, big = near(X, Y, t.unit);
      if (big < 3) continue;
      const q = City.place(m, {z: Z, x: t.x, y: t.y, extent: 65536});
      if (!seen(q, 0, 0, 65536)) continue;
      if (!t.ready) { want.push([big, t]); continue; }
      const cells = [];
      t.cells.forEach(([start, n], i) => {
        if (!n) return;
        const x = (i % 4) * 16384, y = (i >> 2) * 16384, px = near(X + x / 65536 * t.unit, Y + y / 65536 * t.unit, t.unit / 4);
        if (px >= 3 && seen(q, x, y, 16384)) cells.push([start, n, px > 38 ? 2 : px > 12 ? 1 : 0]);
      });
      if (cells.length) list.push({t, q, cells, eye: e.dir});
    }
    want.sort((a, b) => b[0] - a[0]);
    for (const [, t] of want) {
      if (active >= 6) break;
      if (t.busy || (t.failed && Date.now() - t.failed < 5000)) continue;
      t.busy = true; active++;
      fetchTile(t).then(d => { upload(t, d); t.failed = 0; }, e => { console.warn('Trees:', e.message); t.failed = Date.now(); setTimeout(() => map.triggerRepaint(), 5100); }).finally(() => { t.busy = false; active--; map.triggerRepaint(); });
    }
    pending = want.length;
  }
  let active = 0, pending = 0;

  function paint(p, shift, level, light) {
    if (!ready || !list.length) return;
    gl.useProgram(p.p); gl.uniform2fv(p.at.u_shift, shift); Light.uniforms(gl, p.at);
    if (p.at.u_selected) gl.uniform1f(p.at.u_selected, selected);
    Shade.bind(p.at);
    for (const {t, q, cells, eye} of list) {
      const to = l => City.place(l, {z: Z, x: t.x, y: t.y, extent: 65536});
      if (p.at.u_light) gl.uniformMatrix4fv(p.at.u_light, false, Shade.place(to));
      gl.uniformMatrix4fv(p.at.u_matrix, false, light ? to(light) : q); gl.uniform1f(p.at.u_unit, t.unit / 65536);
      if (p.at.u_eye) gl.uniform3fv(p.at.u_eye, eye);
      gl.bindBuffer(gl.ARRAY_BUFFER, t.buffer);
      for (const [start, n, detail] of cells) {
        const m = meshes[Math.min(level, detail)], o = start * STRIDE;
        gl.bindVertexArray(m.vao);
        gl.vertexAttribPointer(1, 4, gl.UNSIGNED_SHORT, false, STRIDE, o); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, false, STRIDE, o + 8); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, STRIDE, o + 12);
        gl.drawElementsInstanced(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0, n);
      }
    }
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  // ---- Used by the rest of the app ----
  function hide(next) {                   // shapes the visitor created, in UTM metres
    shapes = next;
    for (const t of tiles.values()) if (t.ready && (t.mark || blocked(t).length)) t.data.then(d => { upload(t, d); map.triggerRepaint(); });
  }

  async function find(id) {
    for (const {t} of list) {
      const d = await t.data, i = d.id.indexOf(id);
      if (i >= 0) { const k = meta.kinds[d.kind[i] & 32767]; return {source: 'tree', id, properties: {name: k[1], latin: k[0], h: d.h[i] / 100, d: d.d[i] / 100, guess: d.kind[i] > 32767}}; }
    }
    return null;
  }

  // The trees inside a border given in UTM metres.
  async function inside(ring) {
    await load();
    const b = Site.box(ring), a = Geo.fromUtm(b[0], b[1]), c = Geo.fromUtm(b[2], b[3]), out = [];
    const X = lon => Math.floor((lon + 180) / 360 * N), Y = lat => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * N);
    for (let x = X(a[0]); x <= X(c[0]); x++) for (let y = Y(c[1]); y <= Y(a[1]); y++) {
      const t = tiles.get(Z + '_' + x + '_' + y);
      if (!t) continue;
      const d = await fetchTile(t);
      for (let i = 0; i < d.n; i++) {
        const u = Geo.toUtm((x + d.x[i] / 65536) / N * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + d.y[i] / 65536) / N))) * 180 / Math.PI);
        if (Site.inside(u, ring)) out.push({x: u[0], y: u[1], h: d.h[i] / 100, d: d.d[i] / 100, name: meta.kinds[d.kind[i] & 32767][1]});
      }
    }
    return out;
  }

  // Count the trees inside each of some rings, given in metres around o.
  async function count(rings, o) {
    await load();
    const b = Site.box(rings.flat()), a = Geo.fromUtm(b[0] + o[0], b[1] + o[1]), c = Geo.fromUtm(b[2] + o[0], b[3] + o[1]), out = rings.map(() => 0);
    const X = lon => Math.floor((lon + 180) / 360 * N), Y = lat => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * N);
    for (let x = X(a[0]); x <= X(c[0]); x++) for (let y = Y(c[1]); y <= Y(a[1]); y++) {
      const t = tiles.get(Z + '_' + x + '_' + y);
      if (!t) continue;
      const d = await fetchTile(t);
      for (let i = 0; i < d.n; i++) {
        const u = Geo.toUtm((x + d.x[i] / 65536) / N * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + d.y[i] / 65536) / N))) * 180 / Math.PI), p = [u[0] - o[0], u[1] - o[1]];
        if (p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]) rings.forEach((r, k) => { if (Site.inside(p, r)) out[k]++; });
      }
    }
    return out;
  }

  return {load, inside, hide, find, count, choose,
    start(m, context, compile) { map = m; gl = context; program = compile(VERTEX, FRAGMENT); shade = compile(VERTEX, SHADE); picker = compile(VERTEX, PICK); meshes = [0, 1, 2].map(ball); return [program, shade, picker]; },
    set ready(v) { ready = v; },
    draw: () => paint(program, [0, 0], 2), shade: (shift, light) => paint(shade, shift, 1, light), sign: () => list.map(l => l.t.x + '/' + l.t.y + '/' + l.cells.length).join(), pick: () => paint(picker, [0, 0], 1),
    show: async yes => { if (yes) await load(); on = yes; map.triggerRepaint(); }, on: () => on,
    select: id => { selected = id ?? -1; map.triggerRepaint(); },
    test: () => ({ready: !on || (!!meta && !pending && !active), tiles: list.length, trees: list.reduce((s, l) => s + l.cells.reduce((a, c) => a + c[1], 0), 0), triangles: list.reduce((s, l) => s + l.cells.reduce((a, c) => a + c[1] * meshes[c[2]].count / 3, 0), 0)})};
})();
