/* GeoAI Milano: a one-page report about the current site. MIT licence.
   It repeats the numbers of the app: nothing is measured in another way here.
   The browser prints it or saves it as a PDF. */
'use strict';
const Report = (() => {
  const el = id => document.getElementById(id), KINDS = {building: 'Building', park: 'Park', warehouse: 'Warehouse'};
  let map, busy = false;
  const say = (t, bad) => { el('reporthint').textContent = t; el('reporthint').classList.toggle('problem', !!bad); };
  const add = (tag, text, to, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; to.append(e); return e; };
  const pause = ms => new Promise(r => setTimeout(r, ms));
  async function still() {                // wait until everything in view is drawn
    await pause(250);
    for (let i = 0; i < 100 && !(City.test().ready && Trees.test().ready && map.areTilesLoaded()); i++) { map.triggerRepaint(); await pause(150); }
    await pause(150);
  }
  function shot(c) {                      // the middle of the view, 8 : 5
    const w = Math.min(c.width, c.height * 1.6), h = w / 1.6, out = document.createElement('canvas');
    out.width = Math.min(1100, Math.round(w)); out.height = Math.round(out.width / 1.6);
    const g = out.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(c, (c.width - w) / 2, (c.height - h) / 2, w, h, 0, 0, out.width, out.height);
    return out.toDataURL('image/jpeg', 0.88);
  }

  function frame(s) {                     // the site in the middle of an 8 : 5 picture, whatever the screen
    const c = map.getCanvas(), W = c.clientWidth, H = c.clientHeight, w = Math.min(W, H * 1.6), h = w / 1.6, b = Site.box(s.ring), x = (W - w) / 2 + w * 0.14, y = (H - h) / 2 + h * 0.2;
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], {pitch: 55, maxZoom: 17.5, duration: 0, padding: {top: y, bottom: y, left: x, right: x}});
  }
  async function pictures(s, sun) {       // the same view before, after, and with the neighbours that lose sun
    const old = {center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing()}, clock = Light.clock(), playing = Light.playing(), real = City.on(), on = SunHours.on(), out = {};
    try {
      Light.play(false);
      if (!real) await realistic(true);
      Light.go(12 * 3600, true); SunHours.show(false); frame(s);
      Scene.update([]); City.hide(new Set(), []); await still(); out.before = shot(await Picture.take(true, true));
      Create.redraw(); Site.refresh(); SunHours.show(false); await still(); out.after = shot(await Picture.take(true, true));
      if (sun && sun.units.length) { SunHours.show(true, 0); await still(); out.sun = shot(await Picture.take(true, true)); }
    } finally {
      Create.redraw(); Site.refresh(); SunHours.show(on);
      if (!real) await realistic(false);
      Light.go(clock, true); if (playing) Light.play(true);
      map.jumpTo(old);
    }
    return out;
  }

  const metres = v => Site.number(v, v < 10 ? 1 : 0) + ' m';
  function table(rows, to, head) {
    const t = add('table', '', to);
    if (head) { const r = add('tr', '', add('thead', '', t)); head.forEach(h => add('th', h, r).scope = 'col'); }
    const b = add('tbody', '', t);
    rows.forEach(row => { const r = add('tr', '', b); row.forEach((c, i) => { const x = add(i ? 'td' : 'th', c, r); if (!i) x.scope = 'row'; }); });
    return t;
  }

  function write(s, d) {
    const page = el('sheet'), a = d.around, objects = Create.on(s), solid = objects.filter(o => o.kind !== 'park');
    page.replaceChildren();
    const h1 = add('h1', el('reporttitle').value.trim() || 'Design study in Milan', page), mid = Site.box(s.ring), at = [(mid[0] + mid[2]) / 2, (mid[1] + mid[3]) / 2];
    h1.id = 'sheettitle';
    const streets = a && a.base && a.base.streets.length ? a.base.streets.slice(0, 3).join(', ') : '';
    add('p', [streets, at[1].toFixed(5) + ' N, ' + at[0].toFixed(5) + ' E', new Date().toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'})].filter(Boolean).join(' | '), page, 'where');
    const pics = add('div', '', page, 'pics');
    [['before', 'Today, from the city survey of 2020'], ['after', 'With the design']].forEach(([k, t]) => { const f = add('figure', '', pics); if (d.pics[k]) { const i = add('img', '', f); i.src = d.pics[k]; i.alt = t; } add('figcaption', t, f); });

    const cols = add('div', '', page, 'cols'), left = add('div', '', cols), right = add('div', '', cols);
    add('h2', 'The design', left);
    const rows = [['Site', Site.size(s.area)]];
    if (s.hidden && s.found && s.found.ids.length) rows.push(['Removed', Site.number(s.found.ids.length) + ' surveyed building part' + (s.found.ids.length > 1 ? 's' : '')]);
    objects.slice(0, 5).forEach(o => { const f = Object.fromEntries(Create.facts(o)); rows.push([KINDS[o.kind], [f.Size, f.Height, !f.Size && f.Footprint, f.Area, f['Floor area'] && f['Floor area'] + ' of floors', f.Trees && f.Trees + ' trees'].filter(Boolean).join(', ')]); });
    if (objects.length > 5) rows.push(['More', objects.length - 5 + ' other objects']);
    if (solid.length) { const built = Site.area(Libs.clip.union(...solid.map(o => o.shape.map(p => p.map(r => r.map(q => [q[0] - s.utm[0][0], q[1] - s.utm[0][1]])))))); rows.push(['Built on', Math.round(100 * built / s.area) + '% of the site']); }
    table(rows, left);
    add('h2', 'The surroundings', left);
    if (a) {
      const b = a.built, t = a.transport, e = a.base;
      table([['Next door', b.beside ? 'typically ' + metres(b.beside.height) + ' high' : 'no buildings within 30 m'], ['Built-up', Math.round(b.cover) + '% of the land within 250 m'],
        a.trees && ['Public trees', Site.number(a.trees[0] - a.trees[1]) + ' within 250 m, ' + Site.number(a.trees[1]) + ' on the site today'],
        e && ['Nearest park', e.park ? (e.park.name || 'unnamed') + ', ' + (e.park.far < 1 ? 'touches the site' : Math.round(e.park.far) + ' m') : 'none within 1 km'],
        t && ['Metro', t.metro ? t.metro.name + ' (' + t.metro.lines.join(', ') + '), ' + Math.round(t.metro.far) + ' m' : 'none within 1.5 km'],
        t && ['Transport', Site.number(t.trips) + ' trips within 500 m, 8:00 to 9:00']].filter(Boolean), left);
    } else add('p', 'Not measured: the data did not load.', left);

    add('h2', 'Sun for the neighbours', right);
    if (d.sun) {
      const best = i => { const l = SunHours.ranked(d.sun, i); return [String(l.length), l.length ? SunHours.hours(l[0].before[i]) + ' → ' + SunHours.hours(l[0].after[i]) : 'none']; };
      if (d.pics.sun) { const f = add('figure', '', right), i = add('img', '', f); i.src = d.pics.sun; i.alt = 'Neighbours coloured by the sun they lose on 21 December'; const c = add('figcaption', 'Lost on 21 December: ', f); SunHours.key(c, d.sun.units.some(u => u.after[0] - u.before[0] >= 1 / 6)); }
      table(SunHours.DAYS.map((q, i) => [q.name, ...best(i)]), right, ['Clear day', 'Parts losing 10 min or more', 'Most affected, before → after']);
      add('p', 'Hours of direct sun, average over the outside walls of a building part.', right, 'note');
    } else add('p', d.why || 'Not measured.', right);
    add('h2', 'The area for a café', right);
    if (d.cafe && d.cafe.length) { const c = d.cafe[0].cell; add('p', ['Low', 'Medium', 'High'][c.tier] + ', combined score ' + c.combined.toFixed(2) + ' of 1. ' + (Math.abs(c.ahpRank - c.rfRank) > 100 ? 'The two methods disagree here.' : 'The two methods roughly agree here.') + ' It describes the area and does not predict success.', right); }
    else add('p', d.cafe ? 'No score for this place.' : 'The scores did not load.', right);

    const foot = add('div', '', page, 'foot');
    add('p', 'Limits: an early idea, not a planning document or an official sunlight study. The ground is taken as flat. Trees, clouds and reflected light are not in the sun hours. Colours and windows in the pictures are drawn by the app.', foot);
    add('p', 'Sources: Comune di Milano (DBT 2020, public trees 2026), © OpenStreetMap contributors, public transport timetable for 9 December 2026, DAQIQ thesis (H. Sarwary, M. A. Avila Santos, Politecnico di Milano). Made with GeoAI Milano, hafizsarwary.github.io/GeoAi-Milan', foot);
  }

  async function make() {
    const s = Site.get();
    if (busy || !s || !Create.on(s).length) { if (!busy) say('Create something on the site first.', true); return; }
    busy = true; el('reportmake').disabled = true;
    const d = {pics: {}}, safe = p => p.catch(e => { console.warn(e); return null; });
    try {
      say('Measuring the surroundings…');
      [d.around, d.cafe] = await Promise.all([safe(Around.ensure(s)), safe(Cafe.score(s))]);
      say('Counting the hours of sun…');
      try { d.sun = await SunHours.measure(s, p => say('Counting the hours of sun… ' + Math.round(100 * p) + '%')); } catch (e) { d.why = /^Create a building/.test(e.message) ? 'Not measured: there is no building in this design.' : 'Not measured: the calculation failed.'; }
      if (Site.get() !== s) throw new Error('changed');
      say('Taking the pictures…');
      d.pics = await pictures(s, d.sun);
      write(s, d); say('');
      document.body.classList.add('reporting'); el('report').hidden = false; el('reportprint').focus();
    } catch (e) { console.warn(e); say(e.message === 'changed' ? 'The site changed. Make the report again.' : 'The report could not be made. Try again.', true); }
    busy = false; el('reportmake').disabled = false; SunHours.refresh(Site.get());
  }
  const close = () => { el('report').hidden = true; document.body.classList.remove('reporting'); el('reportmake').focus(); };
  function refresh(s) { el('reportbox').hidden = !s; if (!busy) say(''); }
  function start(m) {
    map = m;
    el('reportmake').onclick = make; el('reportclose').onclick = close;
    el('reportprint').onclick = () => { const t = document.title; document.title = (el('sheettitle').textContent || 'GeoAI Milano').replace(/[\\/:*?"<>|#&']/g, ''); print(); document.title = t; };
    addEventListener('keydown', e => { if (e.key === 'Escape' && !el('report').hidden) close(); });
  }
  return {start, refresh};
})();
