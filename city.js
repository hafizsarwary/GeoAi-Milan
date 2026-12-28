/* GeoAI Milano, step 10: the surveyed buildings with walls, windows and roofs.
   MIT licence. Shapes and heights are the city survey, unchanged. Everything
   painted on them (colours, windows, shops, roof tiles) is invented here, from
   the likely type of each building in data/looks.js. No photos are used. */
'use strict';
const City = (() => {
  const STRIDE = 20, KEEP = 60;
  let planted = [];
  let map, readTile, gl, walls, shade, ground, picker, on = false, looks = null, selected = -1;
  let hidden = new Set(), rest = [], tiles = new Map(), wanted = [], version = 0, frame = null, plane = null;
  const saved = [];

  // ---- One tile becomes one mesh ----
  const crew = [];                         // helpers that build walls and roofs in the background
  let jobs = 0;
  const waiting = new Map();
  function hire() {
    const url = URL.createObjectURL(new Blob([window.CITY_WORKER], {type: 'text/javascript'}));
    for (let i = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)); i > 0; i--) {
      const w = new Worker(url);
      w.busy = 0;
      w.onmessage = ({data: d}) => { const [yes, no] = waiting.get(d.job); waiting.delete(d.job); w.busy--; if (d.error) no(new Error(d.error)); else yes(d); };
      w.onerror = e => { console.error('City worker:', e.message); };
      w.postMessage({looks});
      crew.push(w);
    }
  }
  function build(q, send = []) {
    const w = crew.reduce((a, b) => b.busy < a.busy ? b : a), job = ++jobs;
    w.busy++;
    return new Promise((yes, no) => { waiting.set(job, [yes, no]); w.postMessage({...q, job}, send); });
  }

  const metres = (z, y, E) => { const s = Math.PI * (1 - 2 * (y + 0.5) / 2 ** z); return 40075016.686 / Math.cosh(s) / 2 ** z / E; };

  async function make(t) {
    const {data} = await readTile({url: 'dbt://' + t.z + '/' + t.x + '/' + t.y});
    const m = await build({tile: data, z: t.z, hidden: [...hidden], metres: metres(t.z, t.y, 1)}, [data]);
    if (tiles.get(name(t.z, t.x, t.y)) !== t) return;         // no longer needed
    t.extent = m.extent; t.all = new Set(m.all);
    upload(t, m);
  }

  function free(t) { if (t.vao) { gl.deleteVertexArray(t.vao); gl.deleteBuffer(t.buffer); gl.deleteBuffer(t.elements); t.vao = null; } }
  function upload(t, m) {
    free(t); Shade.forget();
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
    uniform mat4 u_matrix; uniform float u_unit; uniform vec2 u_shift; uniform float u_selected; uniform float u_model;
    uniform sampler2D u_tone; uniform float u_toned; flat out vec4 v_tone;
    out vec2 v_pos; out vec3 v_wall; flat out float v_top; flat out vec2 v_look; flat out vec2 v_dir; flat out float v_id; flat out float v_hot; uniform vec3 u_tile; out vec2 v_place; ${Shade.VERTEX}
    void main() {
      v_sunpos = (u_light * vec4(a_pos, a_cm.x * 0.01, 1.0)).xyz;
      v_place = u_tile.xy + a_pos * u_tile.z; int id = int(a_id + 0.5); v_tone = u_toned > 0.5 ? texelFetch(u_tone, ivec2(id % 512, id / 512), 0) : vec4(0.0);
      vec4 c = a_cm * 0.01;
      v_pos = a_pos; v_wall = vec3(c.y, c.x, c.z); v_top = c.w; v_look = a_look.x > 254.5 ? vec2(192.0, a_look.y) : a_look; v_dir = a_dir / 127.0; v_id = a_id; v_hot = abs(a_id - u_selected) < 0.5 ? 1.0 : 0.0;
      // u_shift is zero for the building itself, and flattens it along the sunlight for its shadow.
      float flatten = step(1e-6, abs(u_shift.x));
      gl_Position = u_matrix * vec4(a_pos + u_shift * c.x / u_unit, c.x * (1.0 - flatten), 1.0);
      gl_Position.z -= mod(a_id, 16.0) * 1.2e-7 * gl_Position.w;     // where two walls coincide, one always wins
      if (u_model > 0.5 && a_look.x > 254.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);      // the Duomo has its own model
    }`;
  const CLIP = 'uniform vec4 u_clip; in vec2 v_pos; void inTile() { if (v_pos.x < u_clip.x || v_pos.y < u_clip.y || v_pos.x >= u_clip.z || v_pos.y >= u_clip.w) discard; }';
  const FRAGMENT = `#version 300 es
    precision highp float; ${CLIP}
    ${Light.GLSL} ${Light.FIELD} ${Shade.GLSL} in vec2 v_place;
    uniform float u_unit; in vec3 v_wall; flat in float v_top; flat in vec2 v_look; flat in vec2 v_dir; flat in float v_id; flat in float v_hot; flat in vec4 v_tone; uniform float u_toned; out vec4 colour;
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
      vec3 c, glow = vec3(0.0); float light, town = seen(v_place), lamp = u_awake.w;
      if (kind > 1.5) {                                      // ---- roofs
        vec2 w = v_pos * u_unit; float along = dot(w, v_dir), across = v_wall.x, wide = max(v_wall.z, 0.1);
        float pa = fwidth(along), pc = fwidth(across), near = 1.0 - smoothstep(0.15, 0.6, max(pa, pc));
        bool tiled = type < 0.5 || (type == 1.0 && r1 < 0.55) || (type == 4.0 && r1 < 0.35) || (type == 5.0 && r1 < 0.12);
        light = 0.80 + 0.22 * min(1.0, u_sun.z / 0.6);
        if (tiled) {
          c = TILE[int(mod(pick, 4.0))] * (0.90 + 0.2 * noise(w * 0.35 + s));
          c *= 1.0 - 0.16 * near * band(along / 0.28, 0.0, 0.35, pa / 0.28) - 0.10 * near * band(across / 0.42, 0.0, 0.25, pc / 0.42);
          if (kind < 2.5) {                                  // two slopes, one in the light
            vec2 down = vec2(-v_dir.y, v_dir.x) * (across < wide * 0.5 ? -1.0 : 1.0);
            light = 0.90 + 0.20 * dot(down, normalize(u_sun.xy + 1e-4)) + 0.06 * u_sun.z;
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
        light *= mix(0.68, 1.0, sunlit());
      } else {                                               // ---- walls
        float u = v_wall.x, v = v_wall.y, len = v_wall.z, pu = fwidth(u), pv = fwidth(v);
        vec3 n = vec3(v_dir, 0.0);
        light = 0.70 + 0.36 * max(0.0, dot(n, u_sun)) * (dot(n, u_sun) > 0.0 ? sunlit() : 1.0);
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
              glow += fits * band(x, 0.32, 0.68, px) * band(y, 0.16, 0.80, py) * mix(u_awake.x, step(hash(vec2(cell + s + 13.0, floor(y) + 5.0)), u_awake.x), sharp) * mix(vec3(1.0, .74, .40), vec3(1.0, .88, .66), h);
            } else {
              bool ribbon = r1 > 0.72;
              float wide = ribbon ? 0.06 : 0.27;
              if (hash(vec2(cell + s, floor(y) + 40.0)) > 0.7) pane = mix(pane, vec3(.80, .77, .71), sharp * step(0.45, fract(y)));   // roller blinds
              c = mix(c, pane, fits * band(x, wide, 1.0 - wide, px) * band(y, 0.33, 0.80, py));
              glow += fits * band(x, wide, 1.0 - wide, px) * band(y, 0.33, 0.80, py) * mix(u_awake.x, step(hash(vec2(cell + s + 13.0, floor(y) + 5.0)), u_awake.x), sharp) * mix(vec3(1.0, .76, .44), vec3(.98, .92, .78), h);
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
              glow += edge * band(q, 0.11, 0.89, pq) * span(v, 0.42, high, pv) * mix(u_awake.z, step(h, u_awake.z), 1.0 - smoothstep(0.25, 0.7, pq)) * vec3(1.0, .86, .62) * 0.95;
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
          float fine = 1.0 - smoothstep(0.3, 0.8, max(px, py)), room = hash(vec2(floor(x / 4.0) + s, floor(y)));
          glow += band(x, 0.05, 0.95, px) * band(y, 0.24, 0.90, py) * mix(u_awake.y, step(room, u_awake.y), fine) * vec3(.92, .95, .86) * (0.65 + 0.3 * h);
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
          glow += c * vec3(1.0, .86, .62) * 0.75 * exp(-v / max(v_top * 0.8, 4.0));      // landmarks are lit from below
        }
        glow += c * vec3(1.0, .82, .56) * 0.50 * exp(-v / 5.0) * town;      // light from the street
        c *= mix(0.74, 1.0, smoothstep(0.0, 4.0, v));        // less light between the houses
      }
      if (u_toned > 0.5) { float g = dot(c, vec3(0.3, 0.59, 0.11)); c = v_tone.a > 0.5 ? v_tone.rgb * (0.62 + 0.5 * g) : mix(vec3(g), vec3(0.86, 0.85, 0.82), 0.45); glow *= 0.3; }      // coloured by a result, the rest pale
      c = c * light * u_tint * mix(1.0, 0.75 + 0.5 * town, lamp) + glow * lamp * (0.6 + 0.4 * town);
      c = mix(c, vec3(.70, .17, .17) * max(light * u_tint, vec3(0.55)), 0.6 * v_hot);
      colour = vec4(c, 1.0);
    }`;
  const SHADE = `#version 300 es
    precision highp float; ${CLIP} out vec4 colour; void main() { inTile(); colour = vec4(1.0); }`;
  const PICK = `#version 300 es
    precision highp float; ${CLIP} flat in float v_id; out vec4 colour;
    void main() { inTile(); colour = vec4(mod(v_id, 256.0), mod(floor(v_id / 256.0), 256.0), floor(v_id / 65536.0), 0.0) / 255.0; }`;
  const GROUND = [`#version 300 es
    layout(location=0) in vec2 a_pos; uniform mat4 u_matrix; uniform vec3 u_tile; out vec2 v_place; void main() { v_place = u_tile.xy + a_pos * u_tile.z; gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0); }`,
    `#version 300 es
    precision highp float; ${Light.GLSL} ${Light.FIELD} in vec2 v_place; uniform sampler2D u_shade; uniform vec2 u_size; uniform float u_dark; uniform float u_add; out vec4 colour;
    void main() {
      if (u_add > 0.5) { float q = seen(v_place); colour = vec4(vec3(1.0, 0.80, 0.55) * mix(0.085 * q, 0.19 * q * q, smoothstep(1.2e-5, 7.0e-5, fwidth(v_place.x) + fwidth(v_place.y))) * u_awake.w, 0.0); return; }      // the glow of the city
      float dark = u_dark * texture(u_shade, gl_FragCoord.xy / u_size).r;
      colour = vec4(u_tint * (1.0 - dark * vec3(0.95, 0.93, 0.87)), 1.0);
    }`];

  function compile(vertex, fragment) {
    const add = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s; };
    const p = gl.createProgram(); p.shaders = [add(gl.VERTEX_SHADER, vertex), add(gl.FRAGMENT_SHADER, fragment)]; p.shaders.forEach(s => gl.attachShader(p, s)); gl.linkProgram(p);
    return {p};
  }
  // Browsers can prepare the drawing program in the background: ask only when it is done.
  function finish(q) {
    if (q.at) return true;
    const p = q.p, later = gl.getExtension('KHR_parallel_shader_compile');
    if (later && !gl.getProgramParameter(p, later.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || p.shaders.map(s => gl.getShaderInfoLog(s)).join());
    const at = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; at[n] = gl.getUniformLocation(p, n); }
    q.at = at;
    return true;
  }

  // ---- Which tiles to draw ----
  const name = (z, x, y) => z + '/' + x + '/' + y;
  let extra = null;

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
    sunward = [];                         // close up: buildings outside the view whose shadow reaches in
    const near = map.coveringTiles ? list.filter(([t]) => t.z === 15) : [], d = Light.state().shadow;
    if (Light.state().day > 0 && near.length === list.length && near.length < 7) {
      const have = new Set(near.map(([t]) => name(t.z, t.x, t.y)));
      for (const [t] of near) for (const [a, b] of [[-Math.sign(d[0]), 0], [0, -Math.sign(d[1])], [-Math.sign(d[0]), -Math.sign(d[1])]]) {
        const k = name(15, t.x + a, t.y + b);
        if (have.has(k)) continue;
        have.add(k);
        let q = tiles.get(k);
        if (!q) { q = {z: 15, x: t.x + a, y: t.y + b}; tiles.set(k, q); }
        q.used = used;
        if (!q.ready || q.version !== q.want) wanted.push(q); else sunward.push([q, [0, 0, q.extent, q.extent]]);
      }
    }
    if (extra && extra.ready) list.push([extra, [-32768, -32768, 32768, 32768]]);
    const heavy = [...tiles.values()].reduce((s, t) => s + (t.vao ? t.bytes : 0), 0) > 160e6;
    if (tiles.size > KEEP || heavy) for (const [k, t] of [...tiles].sort((a, b) => a[1].used - b[1].used).slice(0, Math.max(tiles.size - KEEP, heavy ? 4 : 0))) if (t.used !== used) { free(t); tiles.delete(k); }
    if (wanted.length) work();
    return list;
  }

  let active = 0;
  function work() {                       // the nearest tiles first, a few at a time
    while (on && wanted.length && active < crew.length * 2) {
      const t = wanted.shift();
      if (t.making || (t.failed && Date.now() - t.failed < 5000)) continue;
      const want = t.want;
      t.making = true; active++;
      make(t).then(() => { t.version = want; t.failed = 0; }, e => { console.warn('City tile:', e.message); t.failed = Date.now(); setTimeout(() => map.triggerRepaint(), 5100); })
        .finally(() => { t.making = false; active--; map.triggerRepaint(); });
    }
  }

  // ---- Drawing ----
  function place(m, t) {                  // tile units and metres to the screen, in double precision
    const n = 2 ** t.z, s = 1 / n / t.extent, h = s / metres(t.z, t.y, t.extent), x = t.x / n, y = t.y / n, o = new Float32Array(16);
    for (let i = 0; i < 4; i++) { o[i] = m[i] * s; o[4 + i] = m[4 + i] * s; o[8 + i] = m[8 + i] * h; o[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i]; }
    return o;
  }
  function paint(program, m, list, shift) {
    gl.useProgram(program.p);
    gl.uniform2fv(program.at.u_shift, shift); Light.uniforms(gl, program.at); gl.uniform1f(program.at.u_model, program !== picker && Duomo.shown() ? 1 : 0);
    if (program.at.u_selected) gl.uniform1f(program.at.u_selected, selected);
    Shade.bind(program.at); toneBind(program.at);
    for (const [t, clip] of list) {
      if (!t.count) continue;
      gl.uniformMatrix4fv(program.at.u_matrix, false, place(m, t));
      gl.uniform1f(program.at.u_unit, metres(t.z, t.y, t.extent)); gl.uniform4fv(program.at.u_clip, clip);
      if (program.at.u_light) gl.uniformMatrix4fv(program.at.u_light, false, Shade.place(l => place(l, t)));
      if (program.at.u_tile) { const n = 2 ** t.z, o = Light.place([t.x / n, t.y / n]); gl.uniform3f(program.at.u_tile, o[0], o[1], Light.N / n / t.extent); }
      gl.bindVertexArray(t.vao); gl.drawElements(gl.TRIANGLES, t.count, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
  }

  // Colours for single buildings, by number: a picture with one pixel for each.
  let tones = null, toneTexture = null;
  function tone(list) {
    if (!list && !tones) return;
    tones = list; Shade.forget();
    if (gl && list) {
      const d = new Uint8Array(512 * 512 * 4);
      for (const [id, c] of list) d.set([1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).concat(255), id * 4);
      if (!toneTexture) toneTexture = gl.createTexture();
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, toneTexture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 512, 512, 0, gl.RGBA, gl.UNSIGNED_BYTE, d);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.activeTexture(gl.TEXTURE0);
    }
    map.triggerRepaint();
  }
  function toneBind(at) {
    if (at.u_toned === undefined) return;
    if (tones) { gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, toneTexture); gl.activeTexture(gl.TEXTURE0); }
    if (at.u_tone) gl.uniform1i(at.u_tone, 3);
    gl.uniform1f(at.u_toned, tones ? 1 : 0);
  }

  let now = [], sunward = [], ready = false, last = null, spot = null;
  const strength = () => Light.state().dark * Math.min(1, (map.getZoom() - 14.3) * 2);
  const shadows = () => map.getZoom() >= 14.3 && Light.state().day > 0;
  const layer = {
    id: 'city', type: 'custom', renderingMode: '3d',
    onAdd(_, context) {
      gl = context; Shade.start(map, gl);
      walls = compile(VERTEX, FRAGMENT); shade = compile(VERTEX, SHADE); ground = compile(...GROUND); picker = compile(VERTEX, PICK); planted = [...Trees.start(map, gl, compile), ...Duomo.start(map, gl, compile), ...Light.programs(compile)];
      plane = {vao: gl.createVertexArray(), buffer: gl.createBuffer()};
      gl.bindVertexArray(plane.vao); gl.bindBuffer(gl.ARRAY_BUFFER, plane.buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    },
    prerender(_, args) {                  // shadows on the ground, drawn small and aside
      if (!on) return;
      now = choose();
      Trees.choose(args.defaultProjectionData.mainMatrix);
      ready = [walls, shade, ground, picker, ...planted].map(finish).every(Boolean); Trees.ready = ready;
      if (!ready) { map.triggerRepaint(); return; }
      const close = shadows() && map.getZoom() >= 15;
      Shade.update(close, close && [[...now, ...sunward].map(([t]) => name(t.z, t.x, t.y)), Duomo.shown(), Scene.version(), Trees.on() && Trees.sign()].join(), l => {
        paint(shade, l, [...now, ...sunward], [0, 0]);
        if (Duomo.shown()) Duomo.shade(l, [0, 0], 1);
        Trees.shade([0, 0], l); Scene.shade(l, [0, 0], 1);
      });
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
      paint(shade, args.defaultProjectionData.mainMatrix, [...now, ...sunward], Light.state().shadow);
      if (Duomo.shown()) Duomo.shade(args.defaultProjectionData.mainMatrix, Light.state().shadow);
      Trees.shade(Light.state().shadow); Scene.shade(args.defaultProjectionData.mainMatrix, Light.state().shadow);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    },
    render(_, args) {
      last = args;
      if (!on || !ready) return;
      const m = args.defaultProjectionData.mainMatrix;
      gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(FRONT());
      paint(walls, m, now, [0, 0]);
      if (Duomo.shown()) Duomo.draw(m, selected);
      gl.disable(gl.CULL_FACE); gl.frontFace(gl.CCW);
      Trees.draw();
      const cast = shadows() && frame;
      const c = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter()), r = 90 / 2 ** map.getZoom(), o = new Float32Array(16);
      for (let i = 0; i < 4; i++) { o[i] = m[i] * r; o[4 + i] = m[4 + i] * r; o[8 + i] = m[8 + i]; o[12 + i] = m[i] * c.x + m[4 + i] * c.y + m[12 + i]; }
      gl.useProgram(ground.p); gl.uniformMatrix4fv(ground.at.u_matrix, false, o); Light.uniforms(gl, ground.at);
      const here = Light.place([c.x, c.y]); gl.uniform3f(ground.at.u_tile, here[0], here[1], Light.N * r);
      gl.activeTexture(gl.TEXTURE0); if (cast) gl.bindTexture(gl.TEXTURE_2D, frame.t); gl.uniform1i(ground.at.u_shade, 0);
      gl.uniform2f(ground.at.u_size, gl.drawingBufferWidth, gl.drawingBufferHeight); gl.uniform1f(ground.at.u_dark, cast ? strength() : 0); gl.uniform1f(ground.at.u_add, 0);
      // First darken the ground by the time of day and the shadows, then add the city's own light.
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ZERO, gl.ONE); gl.depthMask(false);
      gl.bindVertexArray(plane.vao); gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (Light.state().lamps > 0) { gl.blendFunc(gl.ONE, gl.ONE); gl.uniform1f(ground.at.u_add, 1); gl.drawArrays(gl.TRIANGLES, 0, 6); }
      gl.bindVertexArray(null); gl.depthMask(true);
      Light.lamps(gl, m);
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
    Light.apply(true);
  }

  // ---- Used by the rest of the app ----
  let loading = null;
  const load = () => loading || (loading = fetchLooks().catch(e => { loading = null; throw e; }));
  async function fetchLooks() {
    await new Promise((yes, no) => { const t = document.createElement('script'); t.src = 'data/looks.js'; t.onload = yes; t.onerror = () => no(new Error('data/looks.js is missing')); document.head.append(t); });
    const bytes = Uint8Array.from(atob(window.CITY_LOOKS), c => c.charCodeAt(0));
    looks = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    window.CITY_LOOKS = null;
    Duomo.IDS.forEach(i => { looks[i] = 255; });
    hire();
  }

  async function cuts() {                 // what a site leaves of the buildings on its border
    const mine = ++version;
    if (!rest.length || !looks) { if (extra) free(extra); extra = null; map.triggerRepaint(); return; }
    const n = 2 ** 15, E = 8192, go = p => [((p[0] + 180) / 360 * n), (1 - Math.asinh(Math.tan(p[1] * Math.PI / 180)) / Math.PI) / 2 * n], o = go(rest[0].geometry.coordinates[0][0][0]).map(Math.floor);
    const units = rest.map(f => ({id: f.id, top: f.properties.top, b: f.properties.b, polys: f.geometry.coordinates.map(p => p.map((r, i) => { const q = r.map(c => { const v = go(c); return [Math.round((v[0] - o[0]) * E), Math.round((v[1] - o[1]) * E)]; }); return Site.ringArea(q) > 0 === !i ? q : q.reverse(); }))}));
    const t = {z: 15, x: o[0], y: o[1], extent: E}, m = await build({units, extent: E, metres: metres(15, o[1], 1)});
    if (mine !== version) return;
    upload(t, m); if (extra) free(extra); extra = t;
  }

  function hide(ids, features) {
    const changed = [...ids].filter(i => !hidden.has(i)).concat([...hidden].filter(i => !ids.has(i)));
    hidden = new Set(ids); rest = features; Duomo.hide(hidden);
    if (changed.length) for (const t of tiles.values()) if (!t.ready || changed.some(i => t.all.has(i))) t.want = (t.want || 0) + 1;
    cuts();
  }

  async function show(yes) {
    if (yes) await load();
    if (yes === on) return;
    on = yes;
    map.setLayoutProperty('dbt', 'visibility', on ? 'none' : 'visible'); map.setPaintProperty('cut', 'fill-extrusion-opacity', on ? 0 : 1);
    base(on); if (on) cuts();
    Light.bar();
    map.triggerRepaint();
  }

  // Which building is under a point: draw the ids into a single pixel and read it.
  async function pick(point) {
    if (!on || !ready || !last) return null;
    const k = gl.drawingBufferWidth / map.getCanvas().clientWidth, x = Math.floor(point.x * k), y = gl.drawingBufferHeight - 1 - Math.floor(point.y * k), out = new Uint8Array(4);
    if (!spot) {
      spot = {f: gl.createFramebuffer(), c: gl.createRenderbuffer(), d: gl.createRenderbuffer()};
      gl.bindFramebuffer(gl.FRAMEBUFFER, spot.f);
      gl.bindRenderbuffer(gl.RENDERBUFFER, spot.c); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 1, 1); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, spot.c);
      gl.bindRenderbuffer(gl.RENDERBUFFER, spot.d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, 1, 1); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, spot.d);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, spot.f); gl.viewport(-x, -y, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.disable(gl.BLEND); gl.disable(gl.STENCIL_TEST); gl.disable(gl.SCISSOR_TEST); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.depthRange(0, 1); gl.colorMask(true, true, true, true);
    gl.clearColor(1, 1, 1, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(FRONT()); paint(picker, last.defaultProjectionData.mainMatrix, now, [0, 0]); gl.disable(gl.CULL_FACE); gl.frontFace(gl.CCW);
    Trees.pick();                         // alpha 0.5
    Scene.draw(last);                     // what the visitor created may stand in front (alpha 1)
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    map.painter.context.setDirty(); map.painter.setBaseState(); map.triggerRepaint();
    const id = out[0] + 256 * out[1] + 65536 * out[2];
    if (out[3] > 200) return 'mine';
    if (out[3]) return Trees.find(id);
    if (id === 0xffffff) return null;
    const cut = rest.find(f => f.id === id);
    if (cut) return {source: 'city', id, properties: cut.properties};
    for (const [t] of now) if (t.all && t.all.has(id)) {
      const {data} = await readTile({url: 'dbt://' + t.z + '/' + t.x + '/' + t.y}), layer = new Libs.VectorTile(new Libs.Pbf(new Uint8Array(data))).layers.dbt;
      for (let i = 0; i < layer.length; i++) { const f = layer.feature(i); if (f.id === id) return {source: 'city', id, properties: {...f.properties}}; }
    }
    return null;
  }

  return {load, pick, tone, cast: () => on && ready && frame && shadows() ? {t: frame.t, dark: strength()} : null, metres, place, start(m, tile, before) { map = m; readTile = tile; map.addLayer(layer, before); }, show, hide, on: () => on,
    select: id => { selected = id ?? -1; map.triggerRepaint(); },
    test: () => ({ready: ready && !active && !wanted.length && now.every(([t]) => t.ready), tiles: now.length, triangles: now.reduce((s, [t]) => s + (t.count || 0) / 3, 0), mb: Math.round([...tiles.values()].reduce((s, t) => s + (t.bytes || 0), 0) / 1e6)})};
})();
