/* GeoAI Milano: the Duomo, modelled by hand for the realistic view. MIT licence.
   From the city survey: the position, the outline, the buttresses and the height
   of the roofs, dome and piers. The Madonnina stands at the published 108.5 m.
   Judged by eye from photos: windows, doors, spires, arches and all ornament.
   Local metres: x runs from the crossing side to the facade (west), y across, z up. */
'use strict';
const Duomo = (() => {
  const ORIGIN = [514978.712, 5034534.659], TURN = 179.828 * Math.PI / 180;
  const IDS = [58491, 58551, 58553, 58554, 67151, 67152, 67153, 67256, 67257, 67258, 67259, 67260, 67377, 67438, 67499, 67601, 67668, 67669, 67670, 67699, 67744, 67788, 67790, 67848, 67942, 67985, 67986, 67987, 67988, 68100, 68157, 68158, 68159, 68233, 68258, 68259, 68318, 68319, 68320, 68347, 68348, 68349, 68351, 68385, 68414, 68479, 68480, 68481, 68482, 68500, 68523, 68539, 68540, 93473, 98087, 98108, 98143, 98178, 98182, 98189, 98226, 98231, 98247, 98252];
  const WALL = 0, PLAIN = 1, ROOF = 2, GLASS = 3, DOOR = 4, GOLD = 5, DARK = 6, FRONT = 7;
  let map, gl, program, dark, vao = null, count = 0, spires = 0, frame = null;

  // ---- Building blocks ----
  let P = [];
  const tri = (a, b, c, m) => { P.push(a, b, c, m); };
  const quad = (a, b, c, d, m) => { tri(a, b, c, m); tri(a, c, d, m); };
  function solid(ring, z0, z1, m, top = m) {      // a convex outline with walls and a lid
    for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; quad([...a, z0], [...b, z0], [...b, z1], [...a, z1], m); }
    for (let i = 2; i < ring.length; i++) tri([...ring[0], z1], [...ring[i - 1], z1], [...ring[i], z1], top);
  }
  const box = (x0, x1, y0, y1, z0, z1, m, top) => solid([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1, m, top);
  const ring = (x, y, r, n, turn = Math.PI / n) => Array.from({length: n}, (_, i) => [x + r * Math.cos(turn + i * 2 * Math.PI / n), y + r * Math.sin(turn + i * 2 * Math.PI / n)]);
  function cone(x, y, r0, r1, z0, z1, n, m) {     // a column or point that gets thinner
    const a = ring(x, y, r0, n), b = ring(x, y, r1, n);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; if (r1 < 0.01) tri([...a[i], z0], [...a[j], z0], [x, y, z1], m); else quad([...a[i], z0], [...a[j], z0], [...b[j], z1], [...b[i], z1], m); }
  }
  function bead(x, y, z, r, m) {                  // a leaf or knob
    const q = [[r, 0], [0, r], [-r, 0], [0, -r]];
    for (let i = 0; i < 4; i++) { const a = [x + q[i][0], y + q[i][1], z], b = [x + q[(i + 1) % 4][0], y + q[(i + 1) % 4][1], z]; tri(a, b, [x, y, z + r * 1.3], m); tri(a, b, [x, y, z - r], m); }
  }
  function statue(x, y, z, h, m = PLAIN) { cone(x, y, h * 0.17, h * 0.12, z, z + h * 0.45, 6, m); cone(x, y, h * 0.16, h * 0.07, z + h * 0.45, z + h * 0.8, 6, m); bead(x, y, z + h * 0.89, h * 0.085, m); }

  // A spire: shaft with niches, a crown of gables and small points, a tall point with leaves, a saint on top.
  function spire(x, y, z, h, w, wide = 1) {
    spires++;
    const s = w / 2, a = z + h * 0.36, b = a + h * 0.17, tip = z + h - 1.5 * wide;
    box(x - s, x + s, y - s, y + s, z, a, WALL);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const at = (u, k, v) => [x + dx * (s + k) - dy * u, y + dy * (s + k) + dx * u, v], q = s * 0.5;
      quad(at(-q, 0.04, z + h * 0.06), at(q, 0.04, z + h * 0.06), at(q, 0.04, a - h * 0.09), at(-q, 0.04, a - h * 0.09), DARK); tri(at(-q, 0.04, a - h * 0.09), at(q, 0.04, a - h * 0.09), at(0, 0.04, a - h * 0.03), DARK);
      tri(at(-s, 0.12, a - h * 0.03), at(s, 0.12, a - h * 0.03), at(0, 0.12, a + h * 0.11), PLAIN);
    }
    for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { box(x + dx * s - w * 0.11, x + dx * s + w * 0.11, y + dy * s - w * 0.11, y + dy * s + w * 0.11, z + h * 0.1, a + h * 0.02, PLAIN); cone(x + dx * s, y + dy * s, w * 0.15, 0, a + h * 0.02, a + h * 0.17, 4, PLAIN); }
    cone(x, y, s * 0.86, s * 0.7, a, b, 8, WALL); cone(x, y, s * 0.95, s * 0.6, b, b + h * 0.025, 8, PLAIN); cone(x, y, s * 0.6, 0.1 * wide, b + h * 0.02, tip, 8, PLAIN);
    for (let i = 0; i < 4; i++) { const t = (i + 0.4) / 4.4, r = s * 0.6 * (1 - t) + 0.14, v = b + (tip - b) * t; for (let k = 0; k < 4; k++) bead(x + r * Math.cos(k * Math.PI / 2), y + r * Math.sin(k * Math.PI / 2), v, 0.12 * wide + s * 0.08, PLAIN); }
    statue(x, y, tip, 1.5 * wide);
  }

  // The marble lace on every roof edge: little pointed gables with a spike between them.
  function lace(a, b, h, step = 1.35) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], n = Math.max(1, Math.round(Math.hypot(d[0], d[1]) / step)), at = (i, v) => [a[0] + d[0] * i / n, a[1] + d[1] * i / n, a[2] + d[2] * i / n + v];
    quad(at(0, 0), at(n, 0), at(n, h * 0.2), at(0, h * 0.2), PLAIN);
    for (let i = 0; i < n; i++) {
      quad(at(i - 0.07, 0), at(i + 0.07, 0), at(i + 0.05, h * 0.75), at(i - 0.05, h * 0.75), PLAIN); tri(at(i - 0.12, h * 0.75), at(i + 0.12, h * 0.75), at(i, h * 1.2), PLAIN);
      quad(at(i, h * 0.42), at(i, h * 0.60), at(i + 0.5, h), at(i + 0.5, h * 0.76), PLAIN); quad(at(i + 1, h * 0.42), at(i + 1, h * 0.60), at(i + 0.5, h), at(i + 0.5, h * 0.76), PLAIN);
      quad(at(i + 0.47, h * 0.15), at(i + 0.53, h * 0.15), at(i + 0.53, h * 0.8), at(i + 0.47, h * 0.8), PLAIN);
    }
    tri(at(n - 0.1, 0), at(n + 0.1, 0), at(n, h * 1.2), PLAIN);
  }
  const laceRing = (r, z, h, from = 0, to = r.length) => { for (let i = from; i < to; i++) lace([...r[i], z], [...r[(i + 1) % r.length], z], h); };

  // A window on a wall. o: middle of its foot, t: along the wall, n: outwards.
  function pointed(half, z0, z1) {
    const rise = Math.min(half * 1.73, z1 - z0), s = z1 - rise, k = rise / (half * 1.732), out = [[half, z0], [half, s]];
    for (let i = 1; i <= 6; i++) { const a = i * Math.PI / 18; out.push([-half + 2 * half * Math.cos(a), s + 2 * half * Math.sin(a) * k]); }
    out[7][0] = 0;
    return [...out, ...out.slice(0, -1).reverse().map(p => [-p[0], p[1]])];
  }
  function round(half, z0, z1) { const s = z1 - half, out = [[half, z0]]; for (let i = 0; i <= 8; i++) out.push([half * Math.cos(i * Math.PI / 8), s + half * Math.sin(i * Math.PI / 8)]); return [...out, [-half, z0]]; }
  function opening(o, t, n, line, rim, deep, m, bars = 0, frame = PLAIN) {
    const at = (u, z, k) => [o[0] + t[0] * u + n[0] * k, o[1] + t[1] * u + n[1] * k, z], z0 = line[0][1], z1 = Math.max(...line.map(p => p[1])), half = line[0][0];
    const big = line.map(([u, z]) => [u * (1 + rim / half), z === z0 ? z0 : z0 + (z - z0) * (1 + rim / (z1 - z0))]), mid = [0, z0];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], c = big[i - 1], d = big[i];
      tri(at(...mid, 0.05), at(...a, 0.05), at(...b, 0.05), m);
      quad(at(...a, deep), at(...b, deep), at(...d, deep), at(...c, deep), frame); quad(at(...a, 0), at(...b, 0), at(...b, deep), at(...a, deep), frame); quad(at(...c, 0), at(...d, 0), at(...d, deep), at(...c, deep), frame);
    }
    if (rim > 0) quad(at(-half - rim, z0 - 0.35, deep + 0.1), at(half + rim, z0 - 0.35, deep + 0.1), at(half + rim, z0, deep + 0.1), at(-half - rim, z0, deep + 0.1), frame);
    const top = u => { let z = z0; for (let i = 1; i < line.length; i++) { const [a, b] = [line[i - 1], line[i]]; if ((a[0] - u) * (b[0] - u) <= 0 && a[0] !== b[0]) z = Math.max(z, a[1] + (b[1] - a[1]) * (u - a[0]) / (b[0] - a[0])); } return z; };
    for (let i = 1; i <= bars; i++) { const u = -half + 2 * half * i / (bars + 1), w = 0.09; quad(at(u - w, z0, 0.16), at(u + w, z0, 0.16), at(u + w, top(u), 0.16), at(u - w, top(u), 0.16), PLAIN); }
    if (bars) {                                   // tracery: a rose above small arches
      const zr = z1 - half * 1.15, r = half * 0.52, zs = zr - r - half * 0.1, one = 2 * half / (bars + 1);
      for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6, b = (i + 1) * Math.PI / 6; quad(at(r * Math.cos(a), zr + r * Math.sin(a), 0.18), at(r * Math.cos(b), zr + r * Math.sin(b), 0.18), at(r * 0.76 * Math.cos(b), zr + r * 0.76 * Math.sin(b), 0.18), at(r * 0.76 * Math.cos(a), zr + r * 0.76 * Math.sin(a), 0.18), PLAIN); if (i % 2) quad(at(0, zr - 0.05, 0.17), at(0, zr + 0.05, 0.17), at(r * Math.cos(a), zr + r * Math.sin(a) + 0.05, 0.17), at(r * Math.cos(a), zr + r * Math.sin(a) - 0.05, 0.17), PLAIN); }
      for (let i = 0; i <= bars; i++) { const u = -half + one * i; for (const s of [0, 1]) quad(at(u + s * one, zs - one * 0.75, 0.17), at(u + s * one, zs - one * 0.5, 0.17), at(u + one / 2, zs + one * 0.1, 0.17), at(u + one / 2, zs - one * 0.12, 0.17), PLAIN); }
    }
  }
  const gothic = (o, t, n, w, z0, z1, bars = 2, rim = 0.45) => opening(o, t, n, pointed(w / 2, z0, z1), rim, 0.4, GLASS, bars);

  // A flying arch from a to b, with its own lace on the slope.
  function flyer(a, b, wide = 0.7) {
    const d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(...d), n = [-d[1] / l * wide / 2, d[0] / l * wide / 2], N = 8;
    const up = i => a[2] + (b[2] - a[2]) * i / N, low = i => { const t = i / N; return up(i) - 0.9 - 3.6 * (1 - Math.sqrt(Math.max(0, 1 - (1 - t) ** 2 * 0.98))) * (1 - t * 0.3); };
    const at = (i, z, s) => [a[0] + d[0] * i / N + n[0] * s, a[1] + d[1] * i / N + n[1] * s, z];
    for (let i = 0; i < N; i++) { for (const s of [1, -1]) quad(at(i, low(i), s), at(i + 1, low(i + 1), s), at(i + 1, up(i + 1), s), at(i, up(i), s), WALL); quad(at(i, up(i), 1), at(i + 1, up(i + 1), 1), at(i + 1, up(i + 1), -1), at(i, up(i), -1), ROOF); quad(at(i, low(i), 1), at(i + 1, low(i + 1), 1), at(i + 1, low(i + 1), -1), at(i, low(i), -1), PLAIN); }
    lace(a, b, 1.1, 0.95);
  }
  // A buttress: three steps with a little roof on each.
  function pier(x, y, w, deep, sx, sy, top) {     // (sx, sy) points away from the wall
    let z = 0;
    [[0.42, 1], [0.75, 0.86], [1, 0.72]].forEach(([to, k], i) => {
      const hw = w / 2 * (1.12 - 0.08 * i), dd = deep * k, z1 = top * to, x0 = sx ? x : x - hw, x1 = sx ? x + sx * dd : x + hw, y0 = sy ? y : y - hw, y1 = sy ? y + sy * dd : y + hw;
      box(Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1), z, z1, WALL, PLAIN);
      const f = sy ? (u, v) => [x + u, y1 + sy * 0.12, v] : (u, v) => [x1 + sx * 0.12, y + u, v];
      tri(f(-hw, z1 - 0.2), f(hw, z1 - 0.2), f(0, z1 + hw * 2), PLAIN);
      if (z1 - z > 4) { quad(f(-hw * 0.45, z1 - 4.2), f(hw * 0.45, z1 - 4.2), f(hw * 0.45, z1 - 1.4), f(-hw * 0.45, z1 - 1.4), DARK); const q = f(0, 0); statue(q[0], q[1], z1 - 4.1, 2.3); }
      z = z1;
    });
  }

  // ---- The cathedral ----
  function build() {
    P = []; spires = 0;
    const BAYS = [6.1, 15.7, 25.3, 34.9, 44.5, 54.2, 63.9], X = [1, 0], Y = [0, 1];

    // Nave: a high middle, and two steps of aisles on each side. Roofs are marble terraces.
    const ridge = (x0, x1, half, eaves, top) => { for (const s of [1, -1]) quad([x0, s * half, eaves], [x1, s * half, eaves], [x1, 0, top], [x0, 0, top], ROOF); };
    box(-11, 75, -10.2, 10.2, 0, 46.2, WALL, ROOF); ridge(-11, 75, 10.2, 46.2, 47.1);
    for (const s of [1, -1]) {
      const out = [0, s], y = (a, b) => s > 0 ? [a, b] : [-b, -a];
      box(-2.8, 75, ...y(9, 30.8), 0, 25.4, WALL, ROOF); box(-12.3, 75, ...y(9, 19.4), 0, 32.4, WALL, ROOF);
      lace([-1, s * 30.8, 25.4], [73, s * 30.8, 25.4], 3); lace([-1, s * 19.4, 32.4], [75, s * 19.4, 32.4], 2.4); lace([-10, s * 10.2, 46.2], [75, s * 10.2, 46.2], 2.8);
      const walls = [1.6, ...BAYS, 72];
      BAYS.forEach(x => {
        pier(x, s * 30.8, 2.8, 2.1, 0, s, 29.8); spire(x, s * 31.6, 29.6, 13, 1.8);
        flyer([x, s * 30.8, 28.2], [x, s * 19.4, 33]); spire(x, s * 19.4, 32, 12, 1.5);
        flyer([x, s * 19.4, 35], [x, s * 10.2, 44.6]); spire(x, s * 10.2, 44.8, 12.5, 1.5);
      });
      for (let i = 1; i < walls.length; i++) {
        const m = (walls[i - 1] + walls[i]) / 2, w = walls[i] - walls[i - 1];
        if (w > 5) { gothic([m, s * 30.8], X, out, Math.min(4.6, w - 3.6), 4.5, 21.5, 3, 0.55); gothic([m, s * 19.4], X, out, 2.2, 27, 31.4, 1, 0.3); gothic([m, s * 10.2], X, out, 2.6, 35, 42.6, 1, 0.35); }
      }

      // Transept arm, its small aisles, and the chapel at its end.
      box(-33.3, -12, ...y(8, 41), 0, 46.2, WALL, ROOF);
      for (const k of [1, -1]) quad([-22.6 + k * 10.65, s * 10, 46.2], [-22.6 + k * 10.65, s * 41, 46.2], [-22.6, s * 41, 47], [-22.6, s * 10, 47], ROOF);
      box(-12.3, -1.2, ...y(9, 40.6), 0, 32.4, WALL, ROOF); box(-44, -33, ...y(9, 40.6), 0, 34.6, WALL, ROOF);
      const end = [[-29.5, s * 40.9], [-26.6, s * 45], [-18.2, s * 45], [-15.6, s * 40.9]];
      solid(end, 0, 28.2, WALL, ROOF); for (let i = 1; i < 4; i++) lace([...end[i - 1], 28.2], [...end[i], 28.2], 2.4);
      end.slice(1, 3).forEach(p => { pier(p[0], p[1] - s * 0.8, 1.6, 1.3, 0, s, 28); spire(p[0], p[1] - s * 0.3, 27.8, 9, 1.2); });
      gothic([-22.4, s * 45], X, out, 4.6, 5, 24, 3); gothic([-22.6, s * 41], X, out, 5.2, 31, 42, 3);
      lace([-33.3, s * 41, 46.2], [-22.6, s * 41, 48.6], 3); lace([-22.6, s * 41, 48.6], [-12, s * 41, 46.2], 3); quad([-33.3, s * 41, 46.2], [-12, s * 41, 46.2], [-22.6, s * 41, 48.6], [-22.6, s * 41, 48.6], WALL);
      for (const [x0, x1] of [[-12, -3], [-42.2, -33.3]]) { const m = (x0 + x1) / 2; box(x0, x1, ...y(39.4, 41), 0, 36.5, WALL); gothic([m, s * 41], X, out, 4.2, 5, 25, 3); lace([x0, s * 41, 36.5], [m, s * 41, 38.9], 2); lace([m, s * 41, 38.9], [x1, s * 41, 36.5], 2); quad([x0, s * 41, 36.5], [x1, s * 41, 36.5], [m, s * 41, 38.9], [m, s * 41, 38.9], WALL); }
      for (const x of [-1.1, -44.2]) { box(x - 2, x + 2, ...y(38.8, 42.6), 0, 41, WALL); for (const dx of [-1.2, 1.2]) for (const dy of [39.7, 41.8]) spire(x + dx, s * dy, 40.6, 9.5, 1.3); pier(x, s * 42.4, 2.6, 0.9, 0, s, 38); }
      for (const x of [-12.7, -32.3]) { pier(x, s * 41, 3, 2, 0, s, 49.5); spire(x, s * 41.8, 49, 13, 1.8); }
      for (const [x, edge, z, e] of [[-12, -1.2, 32.4, 1], [-33.3, -44, 34.6, -1]]) {
        lace([x, s * 12, 46.2], [x, s * 40.6, 46.2], 2.8); lace([edge, s * (e > 0 ? 31 : 31), z], [edge, s * 38.8, z], 2.4);
        for (const yy of [17, 25, 33]) { spire(x, s * yy, 44.8, 12, 1.5); if (yy > 20) { flyer([edge, s * yy, z + 1.5], [x, s * yy, 44.4]); spire(edge, s * yy, z - 0.4, 11, 1.4); } gothic([x, s * (yy + 4)], Y, [e, 0], 2.6, 36, 43, 1, 0.35); }
        gothic([edge, s * 35.2], Y, [e, 0], 3.6, 5, 26, 3);
      }

      // Sacristies beside the choir.
      box(-52.5, -41.8, ...y(19, 30.7), 0, 32.9, WALL, ROOF); box(-61.2, -52, ...y(20, 30.6), 0, 25.4, WALL, ROOF); box(-64.5, -61, ...y(28.5, 32.5), 0, 27.7, WALL); solid(ring(-47.1, s * 24.9, 4, 8), 32.9, 33.6, PLAIN, ROOF); solid(ring(-57, s * 25.3, 3.9, 8), 25.4, 26, PLAIN, ROOF);
      lace([-52.5, s * 30.7, 32.9], [-41.8, s * 30.7, 32.9], 2.4); lace([-52.5, s * 20, 32.9], [-52.5, s * 30.7, 32.9], 2.4); lace([-61.2, s * 30.6, 25.4], [-52.5, s * 30.6, 25.4], 2.4); lace([-61.2, s * 22, 25.4], [-61.2, s * 30.6, 25.4], 2.4);
      gothic([-47, s * 30.7], X, out, 4, 5, 24, 3); gothic([-57, s * 30.6], X, out, 3.4, 5, 19, 2); gothic([-61.2, s * 25.3], Y, [-1, 0], 3.2, 5, 19, 2);
      spire(-62.8, s * 30.5, 27.4, 12, 2); pier(-51.4, s * 30.7, 2.7, 2, 0, s, 36); spire(-51.4, s * 31.5, 35.6, 11, 1.6); spire(-42.6, s * 30.4, 32.6, 11, 1.4); spire(-52.2, s * 20.4, 32.6, 10, 1.3);
    }

    // Choir and apse: eight-sided end, with the three giant windows.
    for (const s of [1, -1]) box(-41.4, -33, ...(s > 0 ? [10, 18.8] : [-18.8, -10]), 30, 37, WALL, ROOF);
    const low = [[-33, 21.8], [-65, 21.8], [-76.5, 9], [-76.5, -9], [-65, -21.8], [-33, -21.8]], high = [[-33, 10.2], [-59.3, 10.2], [-65.8, 4.3], [-65.8, -4.3], [-59.3, -10.2], [-33, -10.2]];
    solid(low, 0, 34.6, WALL, ROOF); solid(high, 0, 46.9, WALL, ROOF);
    for (let i = 1; i < 6; i++) { lace([...low[i - 1], 34.6], [...low[i], 34.6], 2.6); lace([...high[i - 1], 46.9], [...high[i], 46.9], 2.8); }
    for (let i = 1; i < 5; i++) {
      const p = low[i], q = high[i], l = Math.hypot(p[0] + 50, p[1]), o = [(p[0] + 50) / l, p[1] / l], c = ring(p[0] + o[0] * 0.4, p[1] + o[1] * 0.4, 2.3, 4, Math.atan2(o[1], o[0]) + Math.PI / 4);
      solid(c, 0, 36, WALL); const d = [-o[1], o[0]]; for (const k of [-1, 1]) spire(p[0] + o[0] * 0.5 + d[0] * k * 1.15, p[1] + o[1] * 0.5 + d[1] * k * 1.15, 35.6, 12, 1.4);
      flyer([...p, 36.6], [...q, 44.6]); spire(...q, 45, 12.5, 1.5);
      if (i < 4) { const e = low[i + 1], m = [(p[0] + e[0]) / 2, (p[1] + e[1]) / 2], w = Math.hypot(e[0] - p[0], e[1] - p[1]), t = [(e[0] - p[0]) / w, (e[1] - p[1]) / w], f = high[i + 1], g = [(q[0] + f[0]) / 2, (q[1] + f[1]) / 2]; gothic(m, t, [-Math.abs(t[1]), t[1] ? t[0] * Math.sign(-t[1]) * -1 : 0].map((v, k) => k ? (Math.abs(m[1]) < 1 ? 0 : Math.sign(m[1]) * Math.abs(t[0])) : v), 9, 6, 29, 7, 0.8); gothic(g, t, [-Math.abs(t[1]), Math.abs(m[1]) < 1 ? 0 : Math.sign(m[1]) * Math.abs(t[0])], 3, 36.5, 43.5, 1, 0.35); }
    }
    for (const s of [1, -1]) for (const x of [-41.5, -50.3]) { spire(x, s * 10.2, 45, 12.5, 1.5); flyer([x, s * 21, 36], [x, s * 10.2, 44.6]); gothic([x - 4.4, s * 10.2], X, [0, s], 2.8, 36.5, 43.5, 1, 0.35); }

    // Crossing, dome and great spire.
    const C = [-22.6, 0], oct = r => ring(C[0], C[1], r, 8);
    box(-34.8, -10.1, -12.3, 12.3, 40, 51.4, WALL, ROOF); laceRing([[-34.8, -12.3], [-10.1, -12.3], [-10.1, 12.3], [-34.8, 12.3]], 51.4, 2);
    solid(oct(11.9), 51, 65.8, WALL, ROOF); laceRing(oct(11.9), 65.8, 2.8);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, n = [Math.cos(a), Math.sin(a)], t = [-n[1], n[0]], o = [C[0] + n[0] * 11, C[1] + n[1] * 11], at = (u, z) => [o[0] + n[0] * 0.3 + t[0] * u, o[1] + n[1] * 0.3 + t[1] * u, z];
      for (const u of [-1.9, 1.9]) gothic([o[0] + t[0] * u, o[1] + t[1] * u], t, n, 2.2, 53.5, 62.5, 1, 0.35);
      quad(at(-4.4, 64.6), at(4.4, 64.6), at(0, 70), at(0, 70), PLAIN); lace(at(-4.4, 64.9), at(0, 70), 1.2, 0.9); lace(at(0, 70), at(4.4, 64.9), 1.2, 0.9);
      const p = ring(C[0], C[1], 11.9, 8)[i]; solid(ring(p[0], p[1], 1, 4, a + Math.PI / 8 + Math.PI / 4), 51, 66, WALL); spire(p[0], p[1], 65.6, 11, 1.4);
      const N = 7, foot = k => { const f = k / N, r = 11.2 - (11.2 - 3) * f; return [C[0] + (p[0] - C[0]) / 11.9 * r, C[1] + (p[1] - C[1]) / 11.9 * r, 67 + 9 * f ** 2.2]; };      // arches that rise to the great spire
      for (let k = 0; k < N; k++) { const u = foot(k), v = foot(k + 1); quad([u[0], u[1], u[2] - 1.1], [v[0], v[1], v[2] - 1.1], v, u, PLAIN); lace(u, v, 0.8, 0.8); }
    }
    for (const [i, j] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const x = C[0] + i * 10.6, y = j * 10.6; solid(ring(x, y, 2.1, 8), 47, 66, WALL); for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; opening([x + 1.94 * Math.cos(a), y + 1.94 * Math.sin(a)], [-Math.sin(a), Math.cos(a)], [Math.cos(a), Math.sin(a)], pointed(0.42, 53, 63.5), 0.12, 0.12, DARK); } laceRing(ring(x, y, 2.3, 8), 66, 1.6); spire(x, y, 65.5, 17, 2.3); }
    solid(oct(4.6), 65.8, 69, WALL, ROOF); laceRing(oct(4.6), 69, 1.8);
    let z = 69;
    for (const [r, to] of [[3.1, 78], [2.6, 86], [2.15, 93.4]]) {      // open floors of thin columns round a stair
      cone(C[0], C[1], r * 0.5, r * 0.45, z, to, 8, DARK);
      ring(C[0], C[1], r, 8).forEach((p, i, all) => { const q = all[(i + 1) % 8], l = Math.hypot(q[0] - p[0], q[1] - p[1]), t = [(q[0] - p[0]) / l, (q[1] - p[1]) / l], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; cone(p[0], p[1], 0.3, 0.24, z, to, 4, PLAIN); quad([...p, to - 1.6], [...q, to - 1.6], [...q, to], [...p, to], WALL); quad([...p, (z + to) / 2 - 0.3], [...q, (z + to) / 2 - 0.3], [...q, (z + to) / 2 + 0.3], [...p, (z + to) / 2 + 0.3], PLAIN); tri([m[0] - t[0] * l / 2, m[1] - t[1] * l / 2, to], [m[0] + t[0] * l / 2, m[1] + t[1] * l / 2, to], [...m, to + 2.2], PLAIN); cone(p[0], p[1], 0.36, 0, to, to + 3.4, 4, PLAIN); });
      solid(ring(C[0], C[1], r * 1.12, 8), to - 0.2, to + 0.3, PLAIN); z = to + 0.2;
    }
    laceRing(ring(C[0], C[1], 2.4, 8), 93.6, 1.4); cone(C[0], C[1], 1.45, 0.32, 93.6, 103.6, 8, PLAIN);
    for (let i = 0; i < 7; i++) for (let k = 0; k < 8; k++) { const f = i / 7, r = 1.45 - 1.1 * f + 0.1; bead(C[0] + r * Math.cos(k * Math.PI / 4), C[1] + r * Math.sin(k * Math.PI / 4), 94.4 + 9 * f, 0.22, PLAIN); }
    cone(C[0], C[1], 0.3, 0.7, 103.4, 104.3, 8, GOLD); spires++;      // the Madonnina, 4.2 m of gilded copper
    cone(C[0], C[1], 0.72, 0.42, 104.3, 106.3, 8, GOLD); cone(C[0], C[1], 0.55, 0.22, 106.3, 107.6, 8, GOLD); bead(C[0], C[1], 107.95, 0.32, GOLD); for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; bead(C[0], C[1] + 0.5 * Math.cos(a), 108 + 0.4 * Math.sin(a), 0.08, GOLD); } quad([C[0] + 0.55, -0.9, 106.6], [C[0] + 0.55, 0.9, 106.6], [C[0] + 0.4, 0.75, 107.1], [C[0] + 0.4, -0.75, 107.1], GOLD);

    // The facade: five fields between six piers, stepped up to the middle.
    const F = 75.3, W = [1, 0], wall = (y0, z0, y1, z1) => { quad([F, y0, 0], [F, y1, 0], [F, y1, z1], [F, y0, z0], FRONT); quad([F - 0.9, y0, 20], [F - 0.9, y1, 20], [F - 0.9, y1, z1], [F - 0.9, y0, z0], WALL); quad([F - 0.9, y0, z0], [F - 0.9, y1, z1], [F, y1, z1], [F, y0, z0], PLAIN); lace([F - 0.2, y0, z0], [F - 0.2, y1, z1], 2.6, 1.1); };
    const arch = (y, half, z0, z1, m, hood, bow) => {      // an opening with columns and a gable or a bow above
      opening([F, y], Y, W, round(half, z0, z1), 0.45, 0.45, m, 0);
      const v = z1 + 0.9, h = half + 1.1;
      for (const k of [-1, 1]) box(F, F + 0.7, y + k * (half + 0.75) - 0.3, y + k * (half + 0.75) + 0.3, z0 - 0.6, v, PLAIN);
      box(F, F + 1, y - h, y + h, v, v + 0.6, PLAIN); box(F, F + 0.9, y - h, y + h, z0 - 1, z0 - 0.6, PLAIN);
      const N = 8, c = i => bow ? [y - h + 2 * h * i / N, v + 0.6 + hood * Math.sin(Math.PI * i / N)] : [y - h + 2 * h * i / N, v + 0.6 + hood * (1 - Math.abs(2 * i / N - 1))];
      for (let i = 0; i < N; i++) { const [a, b] = c(i), [d, e] = c(i + 1); quad([F + 0.5, a, v + 0.6], [F + 0.5, d, v + 0.6], [F + 0.5, d, e], [F + 0.5, a, b], FRONT); quad([F + 1, a, b - 0.4], [F + 1, d, e - 0.4], [F + 1, d, e], [F + 1, a, b], PLAIN); quad([F, a, b], [F, d, e], [F + 1, d, e], [F + 1, a, b], PLAIN); }
    };
    wall(-10.8, 47.2, 0, 52.6); wall(0, 52.6, 10.8, 47.2); statue(F - 0.4, 0, 52.4, 3.2);
    arch(0, 2.35, 0.6, 9, DOOR, 2.6, false); arch(0, 1.65, 18, 24.6, GLASS, 2, false); gothic([F, 0], Y, W, 3.9, 30, 40.6, 3, 0.7);
    for (const y of [-3, 3]) gothic([F, y], Y, W, 1.3, 42.6, 47, 0, 0.25);
    gothic([F, 0], Y, W, 1.7, 43.4, 49.6, 1, 0.3);
    for (const s of [1, -1]) {
      wall(s * 10.6, 43.6, s * 18, 35.4); wall(s * 20.4, 33.2, s * 27.2, 28.6);
      for (const y of [14.2, 23.8]) { arch(s * y, 1.5, 0.6, 5.8, DOOR, 1.7, y > 20); arch(s * y, 1.2, 11, 16.4, GLASS, 1.4, y < 20); }
      gothic([F, s * 14.2], Y, W, 3, 20.4, 27, 2, 0.6);
      for (const [y, w, top, tips, h] of [[7.8, 5.9, 48.6, [-1.85, 1.85], 12.5], [19.1, 2.7, 39, [0], 12.5], [30.1, 5.9, 29.7, [-1.9, 1.9], 13]]) {      // the piers, with statues in tiers
        const y0 = s * y - w / 2, y1 = s * y + w / 2, n = Math.max(1, Math.round(w / 2.9));
        box(74.5, 77.5, y0, y1, 0, top, FRONT, PLAIN); box(74.5, 78, y0 - 0.15, y1 + 0.15, 0, 4.2, FRONT, PLAIN);
        for (let i = 0; i <= n; i++) box(77.4, 77.95, y0 + (w - 0.5) * i / n, y0 + (w - 0.5) * i / n + 0.5, 4, top + 0.6, PLAIN);
        for (let v = 5.5; v < top - 4; v += 7.4) for (let i = 0; i < n; i++) {
          const m = y0 + w * (i + 0.5) / n, q = w / n * 0.28;
          quad([77.55, m - q, v], [77.55, m + q, v], [77.55, m + q, v + 3.2], [77.55, m - q, v + 3.2], DARK); tri([77.55, m - q, v + 3.2], [77.55, m + q, v + 3.2], [77.55, m, v + 4.1], DARK); statue(77.75, m, v, 2.5); box(77.4, 78.1, m - q * 1.4, m + q * 1.4, v - 0.5, v, PLAIN); tri([77.9, m - q * 1.5, v + 3.4], [77.9, m + q * 1.5, v + 3.4], [77.9, m, v + 5], PLAIN);
        }
        lace([77.4, y0, top], [77.4, y1, top], 1.8, 1); tips.forEach(d => spire(76.2, s * y + d, top - 0.2, h, 2)); if (y > 30) spire(73.6, s * (y + 1.6), top - 0.2, 13, 1.8);
      }
      box(71.8, 75, ...(s > 0 ? [27, 33] : [-33, -27]), 0, 29.7, WALL, PLAIN);
    }
    for (let i = 0; i < 4; i++) box(75, 80.5 - i * 0.7, -34 + i * 0.4, 34 - i * 0.4, 0, 0.18 * (i + 1), PLAIN);      // the steps
    return P;
  }

  // ---- Drawing ----
  const VERTEX = `#version 300 es
    layout(location=0) in vec3 a_pos; layout(location=1) in vec4 a_side; uniform mat4 u_matrix; ${Shade.VERTEX} out vec3 v_pos; flat out vec3 v_side; flat out float v_kind;
    void main() { v_pos = a_pos; v_sunpos = (u_light * vec4(a_pos, 1.0)).xyz; v_side = a_side.xyz / 127.0; v_kind = a_side.w; gl_Position = u_matrix * vec4(a_pos, 1.0); }`;
  const FRAGMENT = `#version 300 es
    precision highp float; ${Light.GLSL} ${Shade.GLSL}
    uniform float u_hot; uniform float u_town; in vec3 v_pos; flat in vec3 v_side; flat in float v_kind; out vec4 colour;
    float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
    float band(float x, float a, float b, float px) { float w = max(px, 1e-4) * 0.75, f = fract(x); return mix(smoothstep(a - w, a + w, f) * (1.0 - smoothstep(b - w, b + w, f)), b - a, smoothstep(0.35, 1.0, px)); }
    void main() {
      vec3 n = normalize(v_side); if (!gl_FrontFacing) n = -n;      // every visible side faces the viewer
      float z = v_pos.z, up = abs(n.z), lamp = u_awake.w;
      vec2 along = up > 0.9 ? vec2(1.0, 0.0) : normalize(vec2(-n.y, n.x) + 1e-5);
      float u = dot(v_pos.xy, along), v = up > 0.7 ? v_pos.y : z, pu = fwidth(u), pv = fwidth(v);
      vec3 sun = u_sun; vec3 c, glow = vec3(0.0);
      if (v_kind > 2.5 && v_kind < 3.5) {                    // coloured glass, dark by day
        float h = hash(floor(vec2(u / 0.35, z / 0.45)));
        c = vec3(.15, .17, .20) * (0.8 + 0.5 * h * (1.0 - smoothstep(0.4, 1.2, pv / 0.45)));
        glow = mix(vec3(1.0, .70, .36), vec3(.80, .45, .60), 0.5 * h) * (0.35 + 0.45 * h);
      } else if (v_kind > 3.5 && v_kind < 4.5) c = vec3(.22, .27, .23) * (1.0 - 0.3 * band(u / 0.8, 0.0, 0.08, pu / 0.8) - 0.3 * band(v / 1.1, 0.0, 0.07, pv / 1.1));
      else if (v_kind > 4.5 && v_kind < 5.5) { c = vec3(.95, .72, .25); glow = c * 0.9; }
      else if (v_kind > 5.5 && v_kind < 6.5) c = vec3(.62, .55, .50);
      else {                                                 // Candoglia marble: white, pink and grey
        float a = noise(vec2(u * 0.22, v * 0.16) + v_kind), b = noise(vec2(u * 1.7, v * 0.22)), fine = noise(vec2(u, v) * 3.1);
        c = mix(vec3(1.0, .955, .90), vec3(.96, .86, .80), a * 0.75); c = mix(c, vec3(.82, .78, .74), smoothstep(0.45, 0.95, b) * 0.40); c *= 0.95 + 0.08 * fine;
        if (v_kind > 1.5 && v_kind < 2.5) { c = mix(c, vec3(.74, .72, .70), 0.6); c *= 1.0 - 0.13 * band(v_pos.x / 1.6, 0.0, 0.05, fwidth(v_pos.x) / 1.6) - 0.13 * band(v_pos.y / 0.9, 0.0, 0.06, fwidth(v_pos.y) / 0.9); }
        else if (up < 0.5 && (v_kind < 0.5 || v_kind > 6.5)) {      // thin ribs, blind arches and mouldings
          float w = v_kind > 6.5 ? 1.05 : 1.3, h = v_kind > 6.5 ? 5.6 : 6.4, x = u / w, y = z / h, px = pu / w, py = pv / h, f = abs(fract(x) - 0.5), top = 0.92 - 0.32 * f - 0.25 * f * f, q = fract(y);
          float hollow = band(x, 0.16, 0.84, px) * mix(smoothstep(0.05, 0.05 + py, q) * (1.0 - smoothstep(top - py, top + py, q)), 0.75, smoothstep(0.3, 0.9, py));
          c *= 1.04 - 0.11 * hollow;
          c *= 1.0 - 0.09 * band(x, 0.10, 0.17, px) + 0.05 * band(x, 0.84, 0.95, px);
          c *= 1.0 - 0.15 * band(y, 0.0, 0.03, py);
        }
      }
      float light = 0.62 + 0.44 * max(0.0, dot(n, sun)) * (dot(n, sun) > 0.0 ? sunlit() : 1.0) + 0.06 * n.z;
      light *= mix(0.86, 1.0, smoothstep(0.0, 9.0, z));
      // At night the marble is lit from below and from its terraces.
      if (v_kind < 2.5 || v_kind > 5.5) glow = c * vec3(1.0, .88, .70) * (up > 0.7 ? 0.30 : 0.42 + 0.38 * exp(-z / 22.0)) ;
      c = c * light * u_tint + glow * lamp * (0.75 + 0.25 * u_town);
      c = mix(c, vec3(.70, .17, .17) * max(light * u_tint, vec3(0.55)), 0.5 * u_hot);
      colour = vec4(c, 1.0);
    }`;
  const SHADE = [`#version 300 es
    layout(location=0) in vec3 a_pos; uniform mat4 u_matrix; uniform vec2 u_shift; uniform float u_keep; void main() { gl_Position = u_matrix * vec4(a_pos.xy + u_shift * a_pos.z, a_pos.z * u_keep, 1.0); }`,
    '#version 300 es\nprecision mediump float; out vec4 colour; void main() { colour = vec4(1.0); }'];

  function upload() {
    const p = build(), n = p.length / 4, data = new ArrayBuffer(n * 48), f = new Float32Array(data), b = new Int8Array(data);
    for (let i = 0, o = 0; i < n; i++) {
      const a = p[4 * i], c = p[4 * i + 1], d = p[4 * i + 2], m = p[4 * i + 3], e = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], g = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      const s = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]], l = Math.hypot(...s) || 1;
      for (const v of [a, c, d]) { f[o * 4] = v[0]; f[o * 4 + 1] = v[1]; f[o * 4 + 2] = v[2]; for (let k = 0; k < 3; k++) b[o * 16 + 12 + k] = Math.round(s[k] / l * 127); b[o * 16 + 15] = m; o++; }
    }
    P = []; count = n * 3;
    vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, false, 16, 12);
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    // Where local metres lie on the map. Over 160 m a straight grid is exact to a few millimetres.
    const go = (x, y) => { const c = Math.cos(TURN), s = Math.sin(TURN), q = maplibregl.MercatorCoordinate.fromLngLat(Geo.fromUtm(ORIGIN[0] + x * c - y * s, ORIGIN[1] + x * s + y * c), 0); return [q.x, q.y]; };
    const o = go(0, 0), x = go(100, 0), y = go(0, 100), z = maplibregl.MercatorCoordinate.fromLngLat(Geo.fromUtm(...ORIGIN), 0).meterInMercatorCoordinateUnits();
    frame = {o, x: [(x[0] - o[0]) / 100, (x[1] - o[1]) / 100], y: [(y[0] - o[0]) / 100, (y[1] - o[1]) / 100], z};
  }
  function place(m) {                     // in double precision
    const t = new Float32Array(16), {o, x, y, z} = frame;
    for (let i = 0; i < 4; i++) { t[i] = m[i] * x[0] + m[4 + i] * x[1]; t[4 + i] = m[i] * y[0] + m[4 + i] * y[1]; t[8 + i] = m[8 + i] * z; t[12 + i] = m[i] * o[0] + m[4 + i] * o[1] + m[12 + i]; }
    return t;
  }
  // A direction on the map (x east, y south) in local axes.
  const turned = d => { const a = [frame.x[0] / frame.z, frame.x[1] / frame.z], b = [frame.y[0] / frame.z, frame.y[1] / frame.z]; return [d[0] * a[0] + d[1] * a[1], d[0] * b[0] + d[1] * b[1]]; };

  // Shown close by, unless a site hides or cuts part of the cathedral. Then the survey blocks stay.
  let whole = true;
  function shown() {
    if (!whole || !map || map.getZoom() < 14.3) return false;
    const c = map.getCenter();
    if (Math.abs(c.lng - 9.1916) > 0.03 || Math.abs(c.lat - 45.4641) > 0.02) return false;
    if (!vao) upload();
    return true;
  }
  function draw(m, selected) {
    const s = Light.state(), d = turned(s.dir);
    gl.useProgram(program.p); Light.uniforms(gl, program.at); Shade.bind(program.at); gl.uniformMatrix4fv(program.at.u_light, false, Shade.place(place));
    gl.uniformMatrix4fv(program.at.u_matrix, false, place(m)); gl.uniform3f(program.at.u_sun, d[0], d[1], s.dir[2]); gl.uniform1f(program.at.u_hot, IDS.includes(selected) ? 1 : 0); gl.uniform1f(program.at.u_town, 1);
    gl.disable(gl.CULL_FACE); gl.frontFace(gl.CCW); gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, count); gl.bindVertexArray(null);
  }
  function shade(m, shift, keep = 0) {
    gl.useProgram(dark.p); gl.uniformMatrix4fv(dark.at.u_matrix, false, place(m)); gl.uniform2fv(dark.at.u_shift, turned(shift)); gl.uniform1f(dark.at.u_keep, keep);
    gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, count); gl.bindVertexArray(null);
  }
  return {IDS, shown, draw, shade, hide: ids => { whole = !IDS.some(i => ids.has(i)); }, build, test: () => ({triangles: count / 3, spires, whole}),
    start(m, context, compile) { map = m; gl = context; program = compile(VERTEX, FRAGMENT); dark = compile(...SHADE); return [program, dark]; }};
})();
