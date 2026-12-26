/* GeoAI Milano, step 11: design suggestions for a site. MIT licence.
   Two sources give the same kind of plan: simple rules (free), or Claude, with
   the visitor's own API key. The key stays in this browser and goes only to
   api.anthropic.com. Whatever the source, this file builds the shapes, checks
   them against the border, the other objects and the neighbours, and measures
   them. Nothing from the AI is drawn without these checks. */
'use strict';
const Design = (() => {
  // To change a model or a price, change it here. Dollars per million tokens, December 2026.
  const MODELS = {'claude-sonnet-5-6': {name: 'Sonnet 5.6', input: 2, output: 10, effort: 'medium'}, 'claude-haiku-5-5': {name: 'Haiku 5.5', input: 0.1, output: 0.5}, 'claude-opus-5-6': {name: 'Opus 5.6', input: 4, output: 20, effort: 'medium'}};
  const COLOURS = {cream: '#e6d5b0', terracotta: '#c07a55', grey: '#a9adb0', white: '#eceae4', brown: '#8d6b52', blue: '#5b87a8', green: '#7f9a78'};
  const SHAPES = ['bar', 'l_shape', 'u_shape', 'courtyard', 'tower_on_podium', 'round', 'hall'];
  const WALL = 10;                        // metres usually asked between facing walls with windows (DM 1444/1968)
  const el = id => document.getElementById(id);
  let site = null, job = 0, answer = null, shown = -1;

  const num = (v, a, b, d) => Number.isFinite(+v) && +v !== 0 ? Math.max(a, Math.min(b, +v)) : d;
  const spin = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const n0 = n => Site.number(n);

  // ---- Shapes, around zero, in metres: a list of rings, the first one outside ----
  const box = (w, d, x = 0, y = 0) => [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2], [x - w / 2, y - d / 2]];
  function outline(b, k) {                // k makes it smaller when it does not fit
    const w = b.width * k, d = b.depth * k, t = Math.min(b.wing, w / 2 - 2, d / 2 - 2), x = w / 2, y = d / 2;
    if (b.shape === 'round') { const r = Math.min(w, d) / 2, n = 28; return [Array.from({length: n + 1}, (_, i) => [r * Math.cos(i % n * 2 * Math.PI / n), r * Math.sin(i % n * 2 * Math.PI / n)])]; }
    if (t < 5 || !['l_shape', 'u_shape', 'courtyard'].includes(b.shape)) return [box(w, d)];
    if (b.shape === 'l_shape') return [[[-x, -y], [x, -y], [x, -y + t], [-x + t, -y + t], [-x + t, y], [-x, y], [-x, -y]]];
    if (b.shape === 'u_shape') return [[[-x, -y], [x, -y], [x, y], [x - t, y], [x - t, -y + t], [-x + t, -y + t], [-x + t, y], [-x, y], [-x, -y]]];
    return [box(w, d), box(w - 2 * t, d - 2 * t).reverse()];
  }

  const turnOf = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const cross = (r, s) => { for (let i = 1; i < r.length; i++) for (let j = 1; j < s.length; j++) if (turnOf(r[i - 1], r[i], s[j - 1]) * turnOf(r[i - 1], r[i], s[j]) < 0 && turnOf(s[j - 1], s[j], r[i - 1]) * turnOf(s[j - 1], s[j], r[i]) < 0) return true; return false; };
  // Inside the border, and clear of what already stands there?
  function fits(ring, border, blocks) {
    if (!ring.every(p => Site.inside(p, border)) || cross(ring, border)) return false;
    return !blocks.some(b => cross(ring, b) || Site.inside(ring[0], b) || Site.inside(b[0], ring) || ring.some(p => Site.inside(p, b)));
  }

  // The place asked for if it is free, or the nearest one, or a smaller building.
  function settle(b, border, blocks, trees, next = []) {
    const bounds = Site.box(border), wide = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]), angles = [b.angle, ...border.slice(1).map((p, i) => Math.atan2(p[1] - border[i][1], p[0] - border[i][0]))].filter((a, i, all) => all.findIndex(x => Math.abs(Math.sin(x - a)) < 0.02) === i).slice(0, 5);
    const at = (k, a, x, y) => outline(b, k).map(r => r.map(p => { const q = spin(p, a); return [q[0] + x, q[1] + y]; }));
    const lost = ring => trees.filter(t => Site.inside([t.x, t.y], ring)).length;
    const boxes = next.map(r => ({r, b: Site.box(r)}));
    const closest = (ring, worst) => {    // distance to the buildings next door, up to 10 m
      const m = Site.box(ring); let near = WALL;
      for (const {r, b: q} of boxes) {
        if (Math.hypot(Math.max(0, m[0] - q[2], q[0] - m[2]), Math.max(0, m[1] - q[3], q[1] - m[3])) >= near) continue;
        near = Math.min(near, Around.gap(ring, r));
        if (WALL - near > worst) break;
      }
      return near;
    };
    if (!b.free) { const s = at(1, b.angle, b.x, b.y); if (fits(s[0], border, blocks)) return {shape: s, k: 1, moved: 0, x: b.x, y: b.y, angle: b.angle}; }
    for (const k of [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.62, 0.54, 0.46, 0.38, 0.3]) {
      if (Math.min(b.width, b.depth) * k < 5) break;
      let best = null;
      for (const [i, a] of angles.entries()) for (let gx = 0; gx <= 26; gx++) for (let gy = 0; gy <= 26; gy++) {
        const x = bounds[0] + (bounds[2] - bounds[0]) * gx / 26, y = bounds[1] + (bounds[3] - bounds[1]) * gy / 26, far = Math.hypot(x - b.x, y - b.y);
        if (best && far + i * 0.05 * wide > best.cost) continue;
        const s = at(k, a, x, y);
        if (!fits(s[0], border, blocks)) continue;
        const cost = far + i * 0.05 * wide + (b.free ? 3 * lost(s[0]) + 3 * Math.max(0, WALL - closest(s[0], best ? (best.cost - far - i * 0.05 * wide) / 3 : Infinity)) : 0);
        if (!best || cost < best.cost) best = {shape: s, k, moved: far, x, y, angle: a, cost};
      }
      if (best) return best;
    }
    return null;
  }

  // ---- From a proposal to checked, measured objects ----
  function plan(o, s, manual) {
    const z = s.utm[0], border = s.utm.map(p => [p[0] - z[0], p[1] - z[1]]), centre = middle(border), trees = (s.trees || []).map(t => ({...t, x: t.x - z[0], y: t.y - z[1]}));
    const blocks = manual.filter(x => x.kind !== 'park').flatMap(x => x.shape.map(p => p[0].map(q => [q[0] - z[0], q[1] - z[1]]))), objects = [], notes = [];
    const utm = shape => [shape.map(r => r.map(p => [p[0] + z[0], p[1] + z[1]]))];
    const next = ((s.around && s.around.built.beside) || {units: []}).units.flatMap(u => u.parts.map(r => r.map(p => [p[0] + s.around.zero[0] - z[0], p[1] + s.around.zero[1] - z[1]])));
    let footprint = 0, floors = 0, high = 0, north = false;
    (o.buildings || []).slice(0, 6).forEach((raw, i) => {
      const hall = raw.shape === 'hall', b = {shape: SHAPES.includes(raw.shape) ? raw.shape : 'bar', width: num(raw.width, 5, 300, 20), depth: num(raw.depth, 5, 300, 14), wing: num(raw.wing, 6, 40, 12), angle: (+raw.angle || 0) * Math.PI / 180,
        x: centre[0] + (+raw.x || 0), y: centre[1] + (+raw.y || 0), free: raw.free};
      const name = raw.use || 'Building ' + (i + 1), spot = settle(b, border, blocks, trees, next);
      if (!spot) { notes.push(name + ': left out, there is no room for it.'); return; }
      if (spot.k < 1 && !b.free) notes.push(name + ': made ' + Math.round(100 - 100 * spot.k) + '% smaller to fit the site.');
      north = spot.y - centre[1] > 3;
      if (!b.free && spot.moved > 0.5) notes.push(name + ': moved ' + n0(spot.moved) + ' m to fit.');
      blocks.push(spot.shape[0]);
      const storey = hall ? num(raw.storey, 4, 30, 9) : num(raw.storey, 2.6, 6, 3.2), levels = hall ? 1 : Math.round(num(raw.floors, 1, 60, 4)), area = Site.area([spot.shape]);
      const made = {kind: hall ? 'warehouse' : 'building', use: name, shape: utm(spot.shape), floors: levels, storey, walls: +(levels * storey).toFixed(2), height: +(levels * storey).toFixed(2), roof: hall || raw.roof === 'pitched' ? 'pitched' : 'flat', colour: COLOURS[raw.colour] || COLOURS.cream, turn: +(spot.angle * 180 / Math.PI).toFixed(1)};
      if (['bar', 'hall', 'tower_on_podium'].includes(b.shape)) { made.width = +(b.width * spot.k).toFixed(2); made.depth = +(b.depth * spot.k).toFixed(2); }
      if (b.shape === 'courtyard' && spot.shape.length === 1) notes.push(name + ': too narrow for a courtyard.');
      footprint += area; floors += area * levels;
      if (b.shape === 'tower_on_podium') {
        const w = Math.min(num(raw.tower_width, 8, 60, 18), made.width - 2), d = Math.min(num(raw.tower_depth, 8, 60, 18), made.depth - 2), up = Math.round(num(raw.tower_floors, levels + 1, 60, levels + 6));
        if (w >= 8 && d >= 8) {
          const ring = box(w, d).map(p => { const q = spin(p, spot.angle); return [q[0] + spot.x, q[1] + spot.y]; });
          made.roof = 'flat'; made.tiers = [{shape: utm([ring]), floors: up, walls: +(up * storey).toFixed(2)}]; made.height = made.tiers[0].walls;
          floors += w * d * (up - levels);
        } else notes.push(name + ': too narrow for a tower, so it stays low.');
      }
      high = Math.max(high, made.height);
      objects.push(made);
    });
    const kept = trees.filter(t => !blocks.some(r => Site.inside([t.x, t.y], r))).length;
    if (o.green) objects.push({kind: 'park', fill: true, use: 'Green area', height: 0, colour: '#6da24f', trees: Math.max(0, Math.min(400, Math.round(+o.new_trees || 0)))});
    // How far are the buildings next door?
    let near = Infinity;
    for (const g of next) for (const m of objects) if (m.kind !== 'park') near = Math.min(near, Around.gap(m.shape[0][0].map(p => [p[0] - z[0], p[1] - z[1]]), g));
    return {name: String(o.name || 'Design').slice(0, 80), idea: String(o.idea || '').slice(0, 600), reasons: [...(o.sunny && north ? ['The building stands on the north side, so the garden on its south side gets the sun.'] : []), ...(o.reasons || [])].map(String).slice(0, 6), notes, objects,
      stats: {footprint, share: 100 * footprint / s.area, floors, high, trees: trees.length, kept, near, green: o.green ? s.area - footprint : 0}};
  }

  function middle(ring) { let A = 0, x = 0, y = 0; for (let i = 1; i < ring.length; i++) { const c = ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1]; A += c; x += (ring[i - 1][0] + ring[i][0]) * c; y += (ring[i - 1][1] + ring[i][1]) * c; } return [x / 3 / A, y / 3 / A]; }

  // ---- Free: three designs from simple rules ----
  function rules(s) {
    const z = s.utm[0], ring = s.utm.map(p => [p[0] - z[0], p[1] - z[1]]), c = middle(ring), b = s.around.built;
    let long = 0, a = 0;
    for (let i = 1; i < ring.length; i++) { const l = Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]); if (l > long) { long = l; a = Math.atan2(ring[i][1] - ring[i - 1][1], ring[i][0] - ring[i - 1][0]); } }
    const q = Site.box(ring.map(p => spin(p, -a))), L = q[2] - q[0], W = q[3] - q[1], thin = Math.min(L, W), deg = a * 180 / Math.PI;
    const height = b.beside ? b.beside.height : b.height || 13, n = Math.max(2, Math.min(9, Math.round(height / 3.2))), tall = Math.min(20, Math.max(n + 3, Math.round(n * 1.8))), base = {x: 0, y: 0, angle: deg, storey: 3.2, free: true, roof: 'flat', colour: 'cream'};
    const like = b.beside ? 'The buildings next door are typically ' + n0(b.beside.height) + ' m high, so ' + n + ' floors match them.' : 'There is nothing next door, so the height follows the area: ' + n + ' floors.';
    const trees = s.trees || [], where = trees.length ? 'The position was chosen to lose few of the ' + trees.length + ' public trees on the site and to keep away from the walls next door.' : 'There are no public trees on the site. The position was chosen to keep away from the walls next door.';
    const bus = s.around.transport && s.around.transport.metro, reach = bus ? bus.name + ' metro is ' + n0(Math.round(bus.far / 10) * 10) + ' m away, so more homes or offices make sense here.' : 'There is no metro within 1.5 km, so keep the number of people moderate.';
    const block = thin > 40 ? ['courtyard', 'A block around a courtyard, as in much of Milan.'] : thin > 26 ? ['l_shape', 'An L-shaped building that forms two street fronts and a quiet garden.'] : ['bar', 'A simple building along the longest side of the site.'];
    return [
      {name: 'Fits in', idea: block[1], reasons: [like, where], green: true, new_trees: Math.round(s.area / 250), buildings: [{...base, use: 'Homes', shape: block[0], width: Math.min(90, 0.82 * L), depth: block[0] === 'bar' ? Math.min(14, 0.7 * W) : Math.min(70, 0.82 * W), wing: 12, floors: n, roof: block[0] === 'courtyard' ? 'flat' : 'pitched'}]},
      {name: 'Green first', idea: 'One slim building and a large garden.', sunny: true, reasons: [like, where], green: true, new_trees: Math.round(s.area / 110), buildings: [{...base, y: 0.3 * Math.min(L, W), use: 'Homes', shape: 'bar', width: Math.min(48, 0.62 * L), depth: Math.min(13, 0.55 * W), floors: n, colour: 'white'}]},
      thin > 26 ? {name: 'Tall and compact', idea: 'A low base with a tower, so most of the land stays open.', reasons: [reach, 'The tower has ' + tall + ' floors, higher than its neighbours, so it changes the skyline and casts a longer shadow.', where], green: true, new_trees: Math.round(s.area / 160), buildings: [{...base, use: 'Offices and shops', shape: 'tower_on_podium', width: Math.min(44, 0.6 * L), depth: Math.min(32, 0.6 * W), floors: 2, storey: 3.6, tower_width: 18, tower_depth: 18, tower_floors: tall, colour: 'grey'}]}
        : {name: 'Small and round', idea: 'A small round pavilion in a garden, for the neighbourhood.', reasons: ['The site is narrow, so a small building keeps most of it open.', where], green: true, new_trees: Math.round(s.area / 120), buildings: [{...base, use: 'Pavilion', shape: 'round', width: Math.min(18, 0.6 * thin), depth: Math.min(18, 0.6 * thin), floors: 1, storey: 4.5, colour: 'terracotta'}]},
    ];
  }

  // ---- Claude ----
  const FIELD = {use: 'string', x: 'number', y: 'number', angle: 'number', width: 'number', depth: 'number', wing: 'number', floors: 'integer', storey: 'number', tower_width: 'number', tower_depth: 'number', tower_floors: 'integer'};
  const object = properties => ({type: 'object', properties, required: Object.keys(properties), additionalProperties: false});
  const list = items => ({type: 'array', items});
  const SCHEMA = object({options: list(object({name: {type: 'string'}, idea: {type: 'string'}, reasons: list({type: 'string'}), green: {type: 'boolean'}, new_trees: {type: 'integer'},
    buildings: list(object({...Object.fromEntries(Object.entries(FIELD).map(([k, type]) => [k, {type}])), shape: {type: 'string', enum: SHAPES}, roof: {type: 'string', enum: ['flat', 'pitched']}, colour: {type: 'string', enum: Object.keys(COLOURS)}}))}))});
  const RULES = `You are an urban designer in Milan. You get measured facts about one site and a wish. Propose exactly 3 clearly different designs that answer the wish and suit the surroundings.

Coordinates are metres from the centre of the site: x to the east, y to the north. "angle" turns a building anticlockwise, in degrees; at angle 0 the width runs east-west.

Shapes:
- bar: a rectangle of width x depth. Homes and offices are usually 11 to 16 m deep.
- l_shape: outer size width x depth, wings "wing" m thick, along the south and west sides before turning.
- u_shape: the same, with wings on the west, south and east, open to the north before turning.
- courtyard: a ring of width x depth with wings "wing" m thick. The courtyard should be at least 12 m wide.
- tower_on_podium: a base of width x depth with "floors", and a tower of tower_width x tower_depth in its middle with "tower_floors" counted from the ground.
- round: a circle, its diameter is width (depth the same).
- hall: a warehouse, market or sports hall; "storey" is its total height and floors is 1.
Give 0 for fields that a shape does not use. "storey" is the height of one floor, usually 3 to 4 m.

Check before you answer:
- Every corner of every building lies inside the site border, and buildings do not overlap.
- Walls stay at least 10 m from the neighbouring buildings where the site allows it.
- Large real trees are kept where possible. Say so when a design must remove some.
- Heights relate to the buildings next door, or the reason explains why not.
"green" turns all remaining land into a garden, with "new_trees" extra trees.

"idea" is one sentence. Give 3 or 4 "reasons", each one short sentence that uses a fact you were given. Write in simple words, in the language of the wish (English when there is none). Use only the given facts. Do not claim that a design follows planning rules: they were not checked. "use" is a short name such as Homes, School or Library.`;

  const r1 = v => Math.round(v * 10) / 10;
  function brief(s, wish) {
    const z = s.utm[0], ring = s.utm.map(p => [p[0] - z[0], p[1] - z[1]]), c = middle(ring), a = s.around, b = a.built, go = p => [r1(p[0] - c[0]), r1(p[1] - c[1])], shift = [a.zero[0] - z[0] - c[0], a.zero[1] - z[1] - c[1]];
    const slim = r => { const step = Math.max(1, Math.ceil((r.length - 1) / 8)); return r.slice(0, -1).filter((_, i) => i % step === 0).map(p => [r1(p[0] + shift[0]), r1(p[1] + shift[1])]); };
    const units = b.beside ? [...b.beside.units].sort((x, y) => y.area - x.area).slice(0, 30).map(u => ({height: r1(u.top), outline: slim([...u.parts].sort((x, y) => y.length - x.length)[0])})) : [];
    const mine = Create.on(s).filter(o => !o.ai && o.kind !== 'park').map(o => ({height: o.height, outline: o.shape[0][0].slice(0, -1).map(p => go([p[0] - z[0], p[1] - z[1]]))}));
    const t = a.transport, base = a.base;
    return JSON.stringify({wish: wish || 'none: propose what the area seems to need', site: {area_m2: Math.round(s.area), border: ring.slice(0, -1).map(go)}, already_on_site_keep_clear: mine,
      neighbours_within_30_m: units, heights_within_250_m: {typical_m: r1(b.height), highest_m: r1(b.highest)}, built_up_share_percent: Math.round(b.cover),
      green: base ? {share_percent: base.green === null ? null : Math.round(base.green), nearest_park: base.park ? {name: base.park.name || null, distance_m: Math.round(base.park.far)} : null} : 'unknown',
      water_distance_m: base && base.water !== null ? Math.round(base.water) : null, railway_distance_m: base && base.rail !== null ? Math.round(base.rail) : null, streets_at_the_border: base ? base.streets : 'unknown',
      transport: t ? {metro: t.metro && {name: t.metro.name, lines: t.metro.lines, distance_m: Math.round(t.metro.far)}, trams: t.tram, buses: t.bus.slice(0, 10), trips_8_to_9: t.trips} : 'unknown',
      public_trees_on_site: {count: (s.trees || []).length, largest: [...(s.trees || [])].sort((x, y) => y.d - x.d).slice(0, 40).map(q => ({at: go([q.x - z[0], q.y - z[1]]), height: r1(q.h), crown: r1(q.d), kind: q.name}))}});
  }

  async function ask(s, wish, key, model) {
    const m = MODELS[model], output_config = {format: {type: 'json_schema', schema: SCHEMA}};
    if (m.effort) output_config.effort = m.effort;
    let r, d;
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', {method: 'POST', signal: AbortSignal.timeout(240000), headers: {'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true'},
        body: JSON.stringify({model, max_tokens: 16000, system: RULES, output_config, messages: [{role: 'user', content: brief(s, wish)}]})});
      d = await r.json();
    } catch (e) { throw new Error(e.name === 'TimeoutError' ? 'Claude took too long. Try again.' : 'Claude could not be reached. Check the connection, or a blocker in the browser.'); }
    if (!r.ok) {
      const text = (d.error && d.error.message) || '';
      throw new Error(r.status === 401 ? 'The API key is not accepted. Copy it again from platform.claude.com.' : /credit|billing/i.test(text) ? 'The API account has no credit left.' : r.status === 429 ? 'Too many requests, or the spending limit is reached. Wait a minute and try again.' : r.status >= 500 ? 'Claude is busy. Try again in a minute.' : 'Claude refused the request (' + r.status + '): ' + text.slice(0, 200));
    }
    const u = d.usage || {}, cost = ((u.input_tokens || 0) * m.input + (u.output_tokens || 0) * m.output) / 1e6;
    if (d.stop_reason === 'refusal') throw new Error('Claude did not want to answer this wish. Change the text and try again.');
    let out = null;
    if (d.stop_reason !== 'max_tokens') try { out = JSON.parse(d.content.filter(c => c.type === 'text').map(c => c.text).join('')); } catch (e) { console.warn(e); }
    if (!out || !Array.isArray(out.options) || !out.options.length) throw new Error('The answer was not complete (cost about ' + dollars(cost) + '). Try again.');
    return {options: out.options.slice(0, 3), by: 'Designed by Claude ' + m.name + '. This request cost about ' + dollars(cost) + '.'};
  }
  const dollars = v => v < 0.01 ? 'less than 1 cent' : '$' + v.toFixed(2);

  // ---- Panel ----
  const say = (text, problem) => { el('designhint').textContent = text; el('designhint').classList.toggle('problem', !!problem); };
  const store = {
    get: () => { try { return sessionStorage.getItem('geoai-key') || localStorage.getItem('geoai-key') || ''; } catch (e) { return ''; } },
    set: (key, keep) => { try { sessionStorage.setItem('geoai-key', key); if (keep) localStorage.setItem('geoai-key', key); else localStorage.removeItem('geoai-key'); } catch (e) { console.warn('The key is not kept:', e.message); } },
    clear: () => { try { sessionStorage.removeItem('geoai-key'); localStorage.removeItem('geoai-key'); } catch (e) { /* nothing was kept */ } },
  };

  async function run(source) {
    const s = site, mine = ++job;
    if (!s || Site.busy()) return;
    const buttons = [el('suggest'), el('askclaude')];
    buttons.forEach(b => { b.disabled = true; });
    try {
      say('Measuring the surroundings…');
      await Around.ensure(s);
      if (mine !== job) return;
      const got = await source(s);
      if (mine !== job) return;
      const manual = Create.on(s).filter(o => !o.ai);
      answer = {by: got.by, plans: got.options.map(o => plan(o, s, manual))};
      s.designs = answer; say(''); show(0);
    } catch (e) { if (mine === job) { console.warn(e); say(e.message || 'The designs could not be made. Try again.', true); } }
    finally { if (mine === job) buttons.forEach(b => { b.disabled = false; }); }
  }

  function show(i) {
    const p = answer.plans[i];
    shown = i;
    try { Create.apply(site, p.objects, p.name); } catch (e) { console.error(e); say('This design could not be drawn: ' + e.message, true); }
    draw();
  }

  function draw() {
    const box = el('designs');
    box.replaceChildren();
    if (!answer) return;
    const add = (tag, text, to = box) => { const e = document.createElement(tag); e.textContent = text; to.append(e); return e; };
    answer.plans.forEach((p, i) => {
      const card = add('article', ''), on = i === shown && Create.on(site).some(o => o.ai), head = add('div', '', card), t = p.stats;
      head.className = 'row'; add('h4', p.name, head);
      const b = add('button', on ? 'On the map' : 'Show', head);
      b.type = 'button'; b.setAttribute('aria-pressed', on); b.onclick = () => show(i);
      add('p', p.idea, card);
      const facts = [t.footprint ? n0(t.high) + ' m high' : 'No building', t.footprint && Site.size(t.floors) + ' of floors', t.footprint && 'covers ' + n0(t.share) + '% of the site', t.green && n0(t.green) + ' m² green', t.trees && 'keeps ' + t.kept + ' of ' + t.trees + ' public trees'].filter(Boolean);
      add('p', facts.join(' · '), card).className = 'numbers';
      const ul = add('ul', '', card);
      p.reasons.forEach(r => add('li', r, ul));
      p.notes.forEach(n => { add('p', n, card).className = 'warn'; });
      if (t.footprint && t.near < WALL) add('p', (t.near < 0.5 ? 'It touches a building next door.' : 'Only ' + Site.number(t.near, 1) + ' m from a building next door.') + ' Facing walls with windows usually need 10 m (DM 1444/1968).', card).className = 'warn';
    });
    add('p', answer.by + ' Sizes, trees and distances are measured by the app. Planning rules are not checked.');
    const r = add('button', 'Remove the design'); r.type = 'button'; r.onclick = () => { Create.apply(site, [], ''); shown = -1; draw(); };
  }

  function refresh(s) {                   // called when the site changes
    if (s === site) { if (answer) draw(); return; }
    job++; site = s; answer = s && s.designs ? s.designs : null; shown = -1; say('');
    el('suggest').disabled = el('askclaude').disabled = false;
    draw();
  }

  function start() {
    for (const [id, m] of Object.entries(MODELS)) { const o = document.createElement('option'); o.value = id; o.textContent = m.name + {'claude-sonnet-5-6': ', recommended (about $0.05)', 'claude-haiku-5-5': ', cheapest (under 1 cent)', 'claude-opus-5-6': ', strongest (about $0.10)'}[id]; el('model').append(o); }
    const saved = store.get();
    if (saved) { el('apikey').value = saved; try { el('keepkey').checked = !!localStorage.getItem('geoai-key'); } catch (e) { /* leave it off */ } }
    el('suggest').onclick = () => run(async s => ({options: rules(s), by: 'Made by simple rules, free and without AI.'}));
    el('claude').onsubmit = e => {
      e.preventDefault();
      const key = el('apikey').value.trim();
      if (!/^sk-ant-/.test(key)) { say('Enter your Claude API key first. It starts with sk-ant-.', true); el('apikey').focus(); return; }
      store.set(key, el('keepkey').checked);
      run(s => { say('Claude is designing. This can take a minute or two…'); return ask(s, el('wish').value.trim(), key, el('model').value); });
    };
    el('forget').onclick = () => { store.clear(); el('apikey').value = ''; el('keepkey').checked = false; say('The key was removed from this browser.'); };
  }

  return {start, refresh, test: {plan, rules, brief, settle, SCHEMA}};
})();
