/* GeoAI Milano: shadows on walls and roofs. MIT licence.
   The buildings close by are drawn once more, seen from the sun. What the sun
   cannot see there lies in shadow. Shadows on the ground come from city.js. */
'use strict';
const Shade = (() => {
  const SIZE = matchMedia('(max-width: 600px)').matches ? 1536 : 2048;
  let map, gl, frame = null, texture = null, light = null, key = '', bias = 0;

  // For the shaders: v_sunpos is the place in the picture seen from the sun.
  const VERTEX = 'uniform mat4 u_light; out vec3 v_sunpos;';
  const GLSL = `uniform highp sampler2DShadow u_sunmap; uniform vec2 u_sunon; in vec3 v_sunpos;
    float sunlit() {
      float far = max(abs(v_sunpos.x), abs(v_sunpos.y));
      if (u_sunon.x < 0.5 || far > 0.99 || abs(v_sunpos.z) > 0.99) return 1.0;
      vec3 p = v_sunpos * 0.5 + 0.5; p.z -= u_sunon.y; float t = 0.75 / ${SIZE}.0;
      float s = texture(u_sunmap, p + vec3(-t, -t, 0)) + texture(u_sunmap, p + vec3(t, -t, 0)) + texture(u_sunmap, p + vec3(-t, t, 0)) + texture(u_sunmap, p + vec3(t, t, 0));
      return mix(s * 0.25, 1.0, smoothstep(0.88, 0.99, far));
    }`;

  function start(m, context) {
    map = m; gl = context;
    texture = gl.createTexture(); frame = gl.createFramebuffer();
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SIZE, SIZE);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.activeTexture(gl.TEXTURE0);
  }

  // From the map (mercator) to the picture seen from the sun, in double precision.
  function view(d) {
    const c = map.getCenter(), wide = Math.max(map.getCanvas().clientWidth, map.getCanvas().clientHeight), metre = 40075016.686 * Math.cos(c.lat * Math.PI / 180) / 512 / 2 ** map.getZoom();
    const R = 2 ** (Math.ceil(2 * Math.log2(Math.min(1400, Math.max(150, wide * metre * 1.05)))) / 2), q = maplibregl.MercatorCoordinate.fromLngLat(c, 0), u = q.meterInMercatorCoordinateUnits(), g = R * u / 6;
    const o = [Math.round(q.x / g) * g, Math.round(q.y / g) * g], flat = Math.hypot(d[0], d[1]);
    const r = [-d[1] / flat, d[0] / flat, 0], up = [d[1] * r[2] - d[2] * r[1], d[2] * r[0] - d[0] * r[2], d[0] * r[1] - d[1] * r[0]], high = R * d[2] + 160 * flat, deep = R * flat + 300;
    const m = new Float64Array(16);
    [[r, R], [up, high], [d, -deep]].forEach(([v, s], i) => { m[i] = v[0] / s / u; m[4 + i] = v[1] / s / u; m[8 + i] = v[2] / s / u; m[12 + i] = -(v[0] * o[0] + v[1] * o[1]) / s / u; });
    m[15] = 1;
    bias = (0.25 + 1.2 * R / SIZE) / deep / 2;
    return {m, name: [R, o[0].toFixed(9), o[1].toFixed(9)].join()};
  }

  // draw(matrix) must draw everything that casts a shadow; what names the current shapes.
  function update(yes, what, draw) {
    if (!yes) { light = null; key = ''; return; }
    const d = Light.state().dir, v = view(d), k = v.name + '|' + d.map(x => x.toFixed(5)) + '|' + what;
    light = v.m;
    if (k === key) return;
    key = k;
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    gl.viewport(0, 0, SIZE, SIZE); gl.disable(gl.BLEND); gl.disable(gl.STENCIL_TEST); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.depthRange(0, 1); gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2);
    draw(light);
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(0, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  }

  // The sampler always needs its picture, also when there are no shadows.
  function bind(at, on = true) {
    if (!at.u_sunmap) return;
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, texture); gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(at.u_sunmap, 2); gl.uniform2f(at.u_sunon, on && light ? 1 : 0, bias);
  }
  const NONE = new Float32Array(16);
  const place = f => light ? f(light) : NONE;      // f puts a shape's own matrix behind the sun's
  return {VERTEX, GLSL, start, update, bind, place, on: () => !!light, forget: () => { key = ''; }};
})();
