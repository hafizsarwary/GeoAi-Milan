// Turns city tiles into walls and roofs, away from the page, so the map keeps
// moving. Bundled as text into vendor/city-worker.js (see the end of
// pipeline/libs.js), because a page opened by double-click cannot load a worker file.
import {VectorTile} from '@mapbox/vector-tile';
import {PbfReader as Pbf} from 'pbf';
import earcut from 'earcut';

const STRIDE = 20;
let looks = null;
const ringArea = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[0][0]) * (r[i][1] - r[0][1]) - (r[i][0] - r[0][0]) * (r[j][1] - r[0][1]); return s / 2; };
const key = p => (p[0] + 40000) * 100000 + p[1] + 40000;

function split(rings) {                 // outer rings turn one way, holes the other
  const out = [];
  for (const r of rings) if (ringArea(r) > 0) out.push([r]); else if (out.length) out[out.length - 1].push(r);
  return out;
}

// A long, narrow block gets one ridge along its middle.
function ridge(ring, m) {
  let long = 0, a = 0;
  for (let i = 1; i < ring.length; i++) { const l = Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]); if (l > long) { long = l; a = Math.atan2(ring[i][1] - ring[i - 1][1], ring[i][0] - ring[i - 1][0]); } }
  const c = Math.cos(a), s = Math.sin(a);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of ring) { const u = p[0] * c + p[1] * s, v = p[1] * c - p[0] * s; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const wide = (v1 - v0) * m, full = ringArea(ring) / ((u1 - u0) * (v1 - v0) || 1);
  return {c, s, v0, wide, one: full > 0.72 && wide > 5 && wide < 24};
}

// units: [{id, top, b, look, polys}], polys in tile units, m: metres in one tile unit.
function mesh(units, m) {
  let room = 4096, n = 0, data = new ArrayBuffer(room * STRIDE), view = new DataView(data);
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
  for (const u of units) {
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
      for (const t of earcut(all.flat(), holes)) index.push(first + t);
    }
  }
  return {data: new Uint8Array(data, 0, n * STRIDE).slice(), index: new Uint32Array(index)};
}


function units(tile, z, hidden) {
  const layer = tile.byteLength ? new VectorTile(new Pbf(new Uint8Array(tile))).layers.dbt : null, list = [], all = [];
  for (let i = 0; layer && i < layer.length; i++) {
    const f = layer.feature(i), p = f.properties;
    all.push(f.id);
    if (hidden.has(f.id) || (z < 14 && p.a < 60 && p.top < 30)) continue;      // the second kind is too small to see from far away
    list.push({id: f.id, top: p.top, b: p.b, polys: split(f.loadGeometry().map(r => r.map(q => [q.x, q.y])))});
  }
  return {list, all: Uint32Array.from(all), extent: layer ? layer.extent : 4096};
}

self.onmessage = ({data: q}) => {
  try {
    if (q.looks) { looks = q.looks; return; }
    const t = q.units ? {list: q.units, all: new Uint32Array(0), extent: q.extent} : units(q.tile, q.z, new Set(q.hidden));
    t.list.forEach(u => { u.look = looks[u.id]; });
    const m = mesh(t.list, q.metres / t.extent);
    self.postMessage({job: q.job, data: m.data, index: m.index, all: t.all, extent: t.extent}, [m.data.buffer, m.index.buffer, t.all.buffer]);
  } catch (e) { self.postMessage({job: q.job, error: String(e && e.message || e)}); }
};
