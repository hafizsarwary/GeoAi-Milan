/* GeoAI Milano: how suitable an area is for a cafe, from the thesis DAQIQ by
   Hafizullah Sarwary and Miguel Angel Avila Santos. MIT licence.
   The scores are copied from DAQIQ, never recalculated here. */
'use strict';
const Cafe = (() => {
  const el = id => document.getElementById(id), TIERS = ['Low', 'Medium', 'High'], COLOURS = ['#d73027', '#fdae61', '#1a9850'], FAR = 100;      // DAQIQ marks a rank difference over 100
  const FACTORS = ['Metro access', 'Bus and tram stops', 'Street connections', 'People living there', 'Night light, a sign of activity', 'Shops', 'Tourist places', 'Variety of places', 'Pedestrian streets', 'Cafés compared with shops and transport', 'Cafés within 300 m', 'Offices', 'Closeness to a university'];
  let map, cells = null, loading = null, site = null, open = false, on = false, job = 0;

  function load() {
    return loading = loading || new Promise((done, fail) => {
      const s = document.createElement('script');
      s.src = 'data/cafe.js';
      s.onload = () => {
        cells = window.CAFE_CELLS.map(([id, tier, combined, ahp, ahpRank, rf, rfRank, cafes, top, c]) => {
          const ring = [];
          for (let i = 0; i < c.length; i += 2) ring.push([c[i], c[i + 1]]);
          return {id, tier, combined, ahp, ahpRank, rf, rfRank, cafes, top, ring, box: Site.box(ring)};
        });
        window.CAFE_CELLS = null; done();
      };
      s.onerror = () => { loading = null; s.remove(); fail(new Error('cafe.js did not load')); };
      document.head.append(s);
    });
  }

  // The hexagons a site lies in, with the share of the site in each.
  function parts(s) {
    const o = s.utm[0], ring = [s.utm.map(p => [p[0] - o[0], p[1] - o[1]])], b = Site.box(s.ring), out = [];
    for (const c of cells) {
      if (c.box[0] > b[2] || c.box[2] < b[0] || c.box[1] > b[3] || c.box[3] < b[1]) continue;
      const a = Site.area(Libs.clip.intersection([c.ring.map(p => { const u = Geo.toUtm(p[0], p[1]); return [u[0] - o[0], u[1] - o[1]]; })], ring)) / s.area;
      if (a > 0.01) out.push({cell: c, share: a});
    }
    return out.sort((x, y) => y.share - x.share);
  }
  const at = p => cells && cells.find(c => p[0] >= c.box[0] && p[0] <= c.box[2] && p[1] >= c.box[1] && p[1] <= c.box[3] && Site.inside(p, c.ring));

  // ---- Panel ----
  const add = (tag, text, to) => { const e = document.createElement(tag); if (text) e.textContent = text; to.append(e); return e; };
  const chip = (tier, to) => { const i = add('i', '', to); i.className = 'tier'; i.style.background = COLOURS[tier]; return i; };
  function facts(c, box) {
    const h = add('strong', '', box); chip(c.tier, h); h.append(TIERS[c.tier] + ' for a café');
    const dl = add('dl', '', box), row = (a, b) => { add('dt', a, dl); add('dd', b, dl); }, n = cells.length, far = Math.abs(c.ahpRank - c.rfRank);
    row('Combined', c.combined.toFixed(2) + ' of 1');
    row('Experts', c.ahp.toFixed(2) + ' of 1, place ' + c.ahpRank + ' of ' + n);
    row('Model', c.rf.toFixed(2) + ' of 1, place ' + c.rfRank + ' of ' + n);
    row('Cafés there', c.cafes + ' in this hexagon, from OpenStreetMap when the thesis was made');
    add('p', far > FAR ? 'The two methods disagree here: ' + far + ' places apart. Check this area with extra care.' : 'The two methods roughly agree here: ' + far + ' place' + (far === 1 ? '' : 's') + ' apart.', box).className = far > FAR ? 'warn' : '';
    add('p', 'What moved the model most:', box);
    const ul = add('ul', '', box);
    c.top.forEach(k => add('li', FACTORS[Math.abs(k) - 1] + (k > 0 ? ': raises the score' : ': lowers the score'), ul));
  }
  function limits(box) {
    add('p', 'Cafés only. This describes the area, not the building. The model learned where cafés already are, so a high score does not predict success.', box).className = 'warn';
    const p = add('p', 'From the thesis ', box), link = (t, u) => { const a = add('a', t, p); a.href = u; a.target = '_blank'; a.rel = 'noopener'; };
    p.className = 'small'; link('DAQIQ', 'https://hdl.handle.net/10589/258137'); p.append(' by Hafizullah Sarwary and Miguel Angel Avila Santos, Politecnico di Milano. '); link('Open its map', 'https://hafizsarwary.github.io/DAQIQ/');
    const d = add('details', '', box); add('summary', 'How this is measured', d);
    add('p', 'Milan is divided into hexagons of about ' + Math.round(size() / 1000) / 10 + ' ha. Experts means weights set with the AHP method. Model means a Random Forest trained on where cafés are on OpenStreetMap. Combined is the average of the two rankings, from 0 to 1; roughly its lowest, middle and top third are low, medium and high. Areas with little suitable city land have no score.', d);
  }
  let mean = 0;
  const size = () => mean = mean || cells.reduce((s, c) => s + Math.abs(Site.ringArea(c.ring.map(p => Geo.toUtm(p[0], p[1])))), 0) / cells.length;

  function draw() {
    el('cafe').hidden = !site;
    el('cafelook').setAttribute('aria-pressed', !!(open && site && cells));
    const box = el('cafeinfo');
    box.replaceChildren();
    if (!open || !site || !cells) return;
    const list = parts(site), known = list.reduce((s, p) => s + p.share, 0), pc = v => Math.min(100, Math.round(100 * v)) + '%';
    if (!list.length) { add('strong', 'No score here', box); add('p', 'DAQIQ covers only the parts of Milan with enough suitable city land for a café.', box); limits(box); return; }
    if (list.length > 1 || known < 0.98) {
      add('p', 'Your site lies in ' + (list.length > 1 ? list.length + ' hexagons. The largest part is shown first in full.' : 'one hexagon, and partly outside the scored area.'), box);
      const ul = add('ul', '', box); ul.className = 'shares';
      list.forEach(p => { const li = add('li', '', ul); chip(p.cell.tier, li); li.append(pc(p.share) + ' ' + TIERS[p.cell.tier].toLowerCase() + ', combined ' + p.cell.combined.toFixed(2)); });
      if (known < 0.98) add('li', pc(1 - known) + ' has no score', ul);
    }
    facts(list[0].cell, box); limits(box);
  }
  async function look() {
    if (open) { open = false; draw(); return; }
    const mine = ++job;
    el('cafehint').textContent = '';
    try { await load(); } catch (e) { console.warn(e); if (mine === job) { el('cafehint').textContent = 'The café scores did not load. Check the connection and try again.'; el('cafehint').className = 'problem'; } return; }
    if (mine === job) { open = true; draw(); }
  }
  function refresh(s) { if (s === site) return; job++; site = s; if (!s) open = false; el('cafehint').textContent = ''; draw(); }

  // ---- The coloured hexagons on the map ----
  const collection = () => ({type: 'FeatureCollection', features: cells.map((c, id) => ({type: 'Feature', id, properties: {t: c.tier}, geometry: {type: 'Polygon', coordinates: [c.ring]}}))});
  async function show(yes, say) {
    if (yes) try { await load(); } catch (e) { console.warn(e); say('The café scores did not load. Check the connection and try again.', true); yes = false; }
    on = yes;
    if (on && !map.getSource('cafe').loadedOnce) { map.getSource('cafe').setData(collection()); map.getSource('cafe').loadedOnce = true; }
    ['cafe-fill', 'cafe-line', 'cafe-hot'].forEach(l => map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none'));
    if (!on) pick(null);
    el('cafes').setAttribute('aria-pressed', on); el('cafekey').hidden = !on;
  }
  function pick(c) { map.setFilter('cafe-hot', ['==', ['id'], c ? cells.indexOf(c) : -1]); }
  // Called for every click on the map while the hexagons are shown.
  function describe(p, box, more) {
    const c = on && at(p);
    pick(c || null);
    if (!on) return;
    if (!more) box.replaceChildren();
    const s = add('div', '', box); s.className = 'cafebox';
    if (c) facts(c, s); else { add('strong', 'No café score here', s); add('p', 'DAQIQ covers only the parts of Milan with enough suitable city land for a café.', s); }
    limits(s);
  }

  function start(m, before, say) {
    map = m;
    const colour = ['match', ['get', 't'], 0, COLOURS[0], 1, COLOURS[1], COLOURS[2]], hide = {visibility: 'none'};
    map.addSource('cafe', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
    map.addLayer({id: 'cafe-fill', type: 'fill', source: 'cafe', layout: hide, paint: {'fill-color': colour, 'fill-opacity': 0.55}}, 'dbt');
    map.addLayer({id: 'cafe-line', type: 'line', source: 'cafe', layout: hide, paint: {'line-color': '#2a2622', 'line-width': 1, 'line-opacity': 0.5}}, 'dbt');
    map.addLayer({id: 'cafe-hot', type: 'line', source: 'cafe', layout: hide, filter: ['==', ['id'], -1], paint: {'line-color': '#2a2622', 'line-width': 4}}, before);
    el('cafelook').onclick = look;
    el('cafes').disabled = false; el('cafes').onclick = () => show(!on, say);
  }
  return {start, refresh, describe, score: async s => { await load(); return parts(s); }, clear: () => { if (cells && on) pick(null); }, on: () => on, test: {parts, at, cells: () => cells, load}};
})();
