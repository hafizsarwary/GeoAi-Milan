/* GeoAI Milano: undo, redo, automatic save, and designs in a file. MIT licence.
   Everything stays in this browser or in the visitor's own file. API keys and
   sign-ins are never part of it. */
'use strict';
const Work = (() => {
  const APP = 'GeoAI Milano design', VERSION = 1, SLOT = 'geoai-work', STEPS = 100, EMPTY = JSON.stringify({sites: [], objects: []});
  const el = id => document.getElementById(id), fresh = !location.hash;      // no place in the address: go to the saved work
  let past = [], future = [], now = EMPTY, timer = 0, busy = false, ready = false, warned = false;
  const known = new Map();                // sites that were already measured, by their border

  const say = (text, problem) => { el('workhint').textContent = text; el('workhint').classList.toggle('problem', !!problem); };
  function take() {
    const {sites, now: at} = Site.all();
    sites.forEach(s => known.set(JSON.stringify(s.ring), s));
    return {text: JSON.stringify({sites: sites.map(s => ({ring: s.ring, hidden: !!s.hidden})), objects: Create.save(sites)}), at};
  }
  const pack = (text, at) => '{"app":"' + APP + '","version":' + VERSION + ',"open":' + at + ',' + text.slice(1);

  // ---- After every change ----
  const touch = () => { if (ready) { clearTimeout(timer); timer = setTimeout(commit, 50); } };
  function commit() {
    clearTimeout(timer);
    if (!ready || busy || Site.busy()) return;      // a half-drawn border is not a step
    const {text, at} = take();
    if (text !== now) { past.push(now); if (past.length > STEPS) past.shift(); future = []; now = text; say(''); }
    keep(at); buttons();
  }
  function keep(at) {
    try { if (now === EMPTY) localStorage.removeItem(SLOT); else localStorage.setItem(SLOT, pack(now, at)); }
    catch (e) { if (!warned) { warned = true; console.warn('Not saved:', e.message); say('This browser cannot keep your work. Save it to a file.', true); } }
  }
  function buttons() {
    const some = now !== EMPTY;
    el('undo').disabled = !past.length; el('redo').disabled = !future.length;
    el('undo').hidden = el('redo').hidden = !past.length && !future.length;
    el('savefile').hidden = el('clearall').hidden = !some;
  }

  // ---- Bring a state back ----
  async function put(text, at) {
    const d = JSON.parse(text), chosen = selected && selected.source === 'mine' ? selected.id : null, used = new Set(d.objects.map(o => o.site)), bare = d.sites.findIndex((_, i) => !used.has(i));
    busy = true;
    try {
      const made = await Site.restore(d.sites.map(s => ({ring: s.ring, hidden: s.hidden, old: known.get(JSON.stringify(s.ring))})), bare >= 0 ? bare : Math.min(at ?? d.sites.length - 1, d.sites.length - 1));
      if (!made) return false;            // something newer happened
      Create.restore(d.objects, made); Site.refresh();
      now = text;
    } finally { busy = false; }
    keep(Site.all().now); buttons();
    if (chosen !== null && Create.all().some(o => o.id === chosen)) show({source: 'mine', id: chosen});
    return true;
  }
  async function step(from, to) {
    if (busy || Site.busy()) return;
    commit();
    if (!from.length) return;
    const text = from.pop(), old = now;
    if (await put(text)) { to.push(old); buttons(); say(''); } else from.push(text);
  }
  async function change(text, at) { commit(); const old = now; if (old === text) return true; if (!await put(text, at)) return false; past.push(old); future = []; buttons(); return true; }

  // ---- A file can come from anyone, so everything in it is checked ----
  function clean(d) {
    const no = m => { throw new Error(m); };
    if (!d || d.app !== APP) no('This is not a GeoAI Milano design file.');
    if (d.version !== VERSION) no('This file was made with a newer version of the app. Reload the page and try again.');
    const broken = 'This file is damaged. Nothing was changed.', num = (v, a, b) => typeof v === 'number' && v >= a && v <= b ? v : no(broken), maybe = (v, a, b) => v === undefined || v === null ? v : num(v, a, b), word = v => v === undefined ? v : typeof v === 'string' ? v.slice(0, 80) : no(broken);
    const whole = (v, a, b) => Number.isInteger(num(v, a, b)) ? v : no(broken), list = (v, a, b) => Array.isArray(v) && v.length >= a && v.length <= b ? v : no(broken);
    const same = r => r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r : no(broken);
    const sites = list(d.sites, 0, 200).map(s => {
      const ring = same(list(s && s.ring, 4, 1000).map(p => { list(p, 2, 2); return [num(p[0], 8, 11), num(p[1], 44, 47)]; })), bad = Site.problem(ring);
      if (bad) no(bad);
      return {ring, hidden: s.hidden === true};
    });
    const boxes = sites.map(s => Site.box(s.ring.map(p => Geo.toUtm(p[0], p[1])))), ids = new Set();
    const objects = list(d.objects, 0, 3000).map(o => {
      if (!o || !['building', 'park', 'warehouse'].includes(o.kind)) no(broken);
      const site = whole(o.site, 0, sites.length - 1), b = boxes[site], id = whole(o.id, 1, 1e9);
      if (ids.has(id)) no(broken);
      ids.add(id);
      const shape = v => list(v, 1, 200).map(p => list(p, 1, 200).map(r => same(list(r, 4, 3000).map(q => { list(q, 2, 2); return [num(q[0], b[0] - 5, b[2] + 5), num(q[1], b[1] - 5, b[3] + 5)]; }))));
      if (typeof o.colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(o.colour)) no(broken);
      const n = {id, kind: o.kind, colour: o.colour, floors: undefined, storey: undefined, walls: undefined, height: num(o.height, 0, 400), roof: undefined, trees: undefined, width: maybe(o.width, 0.5, 1000) ?? undefined, depth: maybe(o.depth, 0.5, 1000) ?? undefined, turn: maybe(o.turn, -360, 360) ?? undefined, shape: shape(o.shape), tiers: undefined, plan: undefined, use: word(o.use), design: word(o.design), ai: o.ai === true || undefined, edited: o.edited === true || undefined};
      if (n.kind === 'park') { n.trees = maybe(o.trees, 0, 2000); if (n.trees === undefined) n.trees = null; if (o.height !== 0) no(broken); }
      else {
        n.floors = whole(o.floors, 1, 100); n.storey = maybe(o.storey, 1.5, 60); n.walls = num(o.walls, 0.5, 400); num(o.height, 1, 400);
        n.roof = o.roof === 'pitched' ? 'pitched' : 'flat';
        if (o.tiers) n.tiers = list(o.tiers, 1, 4).map(t => ({shape: shape(t.shape), floors: whole(t.floors, 1, 100), walls: num(t.walls, 1, 400)}));
        if (n.roof === 'pitched') { const p = o.plan || no(broken); n.plan = {axis: num(p.axis, -7, 7), v0: num(p.v0, -1e8, 1e8), half: num(p.half, 0.1, 1000), spans: whole(p.spans, 1, 1000), rise: num(p.rise, 0, 100), eaves: num(p.eaves, 0, 400)}; }
      }
      return {...n, site};
    });
    return {text: JSON.stringify({sites, objects}), at: Number.isInteger(d.open) ? Math.max(0, d.open) : 0, count: objects.length};
  }

  function save() {
    commit();
    const a = document.createElement('a'), d = new Date(), two = n => String(n).padStart(2, '0');
    a.href = URL.createObjectURL(new Blob([pack(now, Math.max(0, Site.all().now))], {type: 'application/json'}));
    a.download = 'milano-design-' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '.json';
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function open(file) {
    if (!file || Site.busy()) return;
    try {
      if (file.size > 2e7) throw new Error('This file is too large.');
      let d;
      try { d = JSON.parse(await file.text()); } catch (e) { throw new Error('This is not a GeoAI Milano design file.'); }
      const c = clean(d);
      say('Opening…');
      if (!await change(c.text, c.at)) { say(''); return; }
      go(); say('Opened ' + c.count + ' object' + (c.count === 1 ? '' : 's') + '. Undo brings back what you had.');
    } catch (e) { console.warn(e); say(e.message, true); }
  }
  function go() {                         // show the current site
    const s = Site.get();
    if (!s) return;
    const b = Site.box(s.ring), phone = innerWidth <= 600;
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], {pitch: 55, maxZoom: 17.5, duration: 0, padding: phone ? {top: innerHeight * 0.46 + 80, bottom: 170, left: 30, right: 60} : {top: 90, bottom: 190, left: 370, right: 80}});
  }

  async function start() {
    el('undo').onclick = () => step(past, future); el('redo').onclick = () => step(future, past);
    el('savefile').onclick = save; el('openfile').onclick = () => el('filepick').click();
    el('filepick').onchange = e => { open(e.target.files[0]); e.target.value = ''; };
    el('clearall').onclick = async () => { if (!Site.busy() && await change(EMPTY)) say('Cleared. Undo brings it back.'); };
    addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || /^(textarea|select)$/i.test(e.target.tagName) || (e.target.tagName === 'INPUT' && !/^(range|checkbox|radio|color)$/.test(e.target.type))) return;
      const k = e.key.toLowerCase();
      if (k === 'z' || k === 'y') { e.preventDefault(); if (k === 'y' || e.shiftKey) step(future, past); else step(past, future); }
    });
    addEventListener('pagehide', commit);
    let saved = null;
    try { saved = localStorage.getItem(SLOT); } catch (e) { /* storage is off in this browser */ }
    if (saved) try { const c = clean(JSON.parse(saved)); if (await put(c.text, c.at)) { if (fresh) go(); say('Your last work is back.'); } }
    catch (e) { console.warn('Saved work:', e); try { localStorage.setItem(SLOT + '-old', saved); } catch (x) { /* no room */ } say('Your last work could not be opened.', true); }
    ready = true; buttons(); touch();
  }
  return {start, touch, go, test: {clean, state: () => now, steps: () => [past.length, future.length]}};
})();
