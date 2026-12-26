/* GeoAI Milano: coordinates. MIT licence.
   UTM zone 32N on GRS80 (EPSG:7791), Krueger series, better than 1 mm here. */
'use strict';
const Geo = (() => {
  const a = 6378137, f = 1 / 298.257222101, k0 = 0.9996, E0 = 500000, lon0 = 9 * Math.PI / 180;
  const n = f / (2 - f), n2 = n * n, n3 = n2 * n, n4 = n3 * n;
  const A = a / (1 + n) * (1 + n2 / 4 + n4 / 64), e = Math.sqrt(f * (2 - f));
  const al = [n / 2 - 2 * n2 / 3 + 5 * n3 / 16 + 41 * n4 / 180, 13 * n2 / 48 - 3 * n3 / 5 + 557 * n4 / 1440, 61 * n3 / 240 - 103 * n4 / 140, 49561 * n4 / 161280];
  const be = [n / 2 - 2 * n2 / 3 + 37 * n3 / 96 - n4 / 360, n2 / 48 + n3 / 15 - 437 * n4 / 1440, 17 * n3 / 480 - 37 * n4 / 840, 4397 * n4 / 161280];
  const rad = Math.PI / 180;

  function toUtm(lon, lat) {
    const s = Math.sin(lat * rad), dl = lon * rad - lon0;
    const t = Math.sinh(Math.atanh(s) - e * Math.atanh(e * s));
    const xi = Math.atan2(t, Math.cos(dl)), eta = Math.atanh(Math.sin(dl) / Math.hypot(1, t));
    let x = xi, y = eta;
    al.forEach((c, i) => { const j = 2 * (i + 1); x += c * Math.sin(j * xi) * Math.cosh(j * eta); y += c * Math.cos(j * xi) * Math.sinh(j * eta); });
    return [E0 + k0 * A * y, k0 * A * x];
  }

  function fromUtm(E, N) {
    const xi = N / (k0 * A), eta = (E - E0) / (k0 * A);
    let x = xi, y = eta;
    be.forEach((c, i) => { const j = 2 * (i + 1); x -= c * Math.sin(j * xi) * Math.cosh(j * eta); y -= c * Math.cos(j * xi) * Math.sinh(j * eta); });
    const target = Math.sin(x) / Math.hypot(Math.sinh(y), Math.cos(x));
    let t = target;
    for (let i = 0; i < 5; i++) {
      const s = Math.sinh(e * Math.atanh(e * t / Math.hypot(1, t)));
      const g = t * Math.hypot(1, s) - s * Math.hypot(1, t) - target;
      t -= g / ((Math.hypot(1, s) * Math.hypot(1, t) - s * t) * (1 - e * e) * Math.hypot(1, t) / (1 + (1 - e * e) * t * t));
    }
    return [(lon0 + Math.atan2(Math.sinh(y), Math.cos(x))) / rad, Math.atan(t) / rad];
  }

  /* Reads "45.4642, 9.19", "45,4642 9,19", 45°27'51"N 9°11'24"E, or UTM
     "514853 5034537". Returns {lon, lat}, or null when it is not coordinates. */
  function parse(text) {
    let t = text.trim().replace(/[−–]/g, '-').replace(/[′’´]/g, "'").replace(/''|[″”“]/g, '"');
    const dms = [...t.matchAll(/(\d+(?:[.,]\d+)?)\s*°\s*(?:(\d+(?:[.,]\d+)?)\s*'\s*)?(?:(\d+(?:[.,]\d+)?)\s*"\s*)?([NSEWO])?/gi)];
    let p;
    if (dms.length === 2 && !t.replace(dms[0][0], '').replace(dms[1][0], '').replace(/[\s,;]/g, '')) {
      const num = s => s ? parseFloat(s.replace(',', '.')) : 0;
      p = dms.map(m => num(m[1]) + num(m[2]) / 60 + num(m[3]) / 3600);
      if (/[EO]/i.test(dms[0][4] || '')) p.reverse();
    } else {
      t = t.replace(/\b(lat|lon|lng|long|latitude|longitude|east|north|[NE])\b\s*[:=]?/gi, ' ').trim();
      if (/^[+-]?\d+,\d+\s*[\s;,]\s*[+-]?\d+,\d+$/.test(t)) t = t.replace(/(\d),(\d)/g, '$1.$2');
      const m = t.match(/^([+-]?\d+(?:\.\d+)?)\s*[\s,;/]\s*([+-]?\d+(?:\.\d+)?)$/);
      if (!m) return null;
      p = [parseFloat(m[1]), parseFloat(m[2])];
    }
    const big = p.map(Math.abs);
    if (Math.max(...big) > 1e6 && Math.min(...big) > 1e5) {
      const [lon, lat] = fromUtm(Math.min(...p), Math.max(...p));
      return {lon, lat, utm: true};
    }
    if (Math.max(...big) > 180) return null;
    // Around Milan the latitude is about 45 and the longitude about 9.
    return p[0] < p[1] && p[1] > 40 && p[1] < 50 && p[0] < 20 ? {lat: p[1], lon: p[0]} : {lat: p[0], lon: p[1]};
  }
  return {toUtm, fromUtm, parse};
})();
if (typeof module !== 'undefined') module.exports = Geo;
