/* GeoAI Milano, step 7: reads a sentence and returns what to create.
   MIT licence. English and Italian, no AI, no network. Every number must be
   understood or reported: nothing is guessed silently. */
'use strict';
const Reader = (() => {
  const WORDS = {one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
    due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, undici: 11, dodici: 12, tredici: 13, quattordici: 14, quindici: 15, sedici: 16, diciassette: 17, diciotto: 18, diciannove: 19, venti: 20, trenta: 30, quaranta: 40, cinquanta: 50, sessanta: 60, settanta: 70, ottanta: 80, novanta: 90, cento: 100};
  const COLOURS = {red: '#b5473a', rosso: '#b5473a', rossa: '#b5473a', blue: '#3f7cac', blu: '#3f7cac', azzurro: '#6fa8d0', azzurra: '#6fa8d0', yellow: '#e0b23c', giallo: '#e0b23c', gialla: '#e0b23c', green: '#4d9a55', verde: '#4d9a55', white: '#efeee9', bianco: '#efeee9', bianca: '#efeee9', black: '#33383d', nero: '#33383d', nera: '#33383d', grey: '#8d969c', gray: '#8d969c', grigio: '#8d969c', grigia: '#8d969c', orange: '#d98a4b', arancione: '#d98a4b', brown: '#8a5f41', marrone: '#8a5f41', beige: '#d8c9a8', purple: '#7a5a96', viola: '#7a5a96', pink: '#d9909f', rosa: '#d9909f',
    rossi: '#b5473a', rosse: '#b5473a', gialli: '#e0b23c', gialle: '#e0b23c', verdi: '#4d9a55', bianchi: '#efeee9', bianche: '#efeee9', neri: '#33383d', nere: '#33383d', grigi: '#8d969c', grigie: '#8d969c', azzurri: '#6fa8d0', azzurre: '#6fa8d0', arancioni: '#d98a4b', marroni: '#8a5f41'};
  const N = '(\\d+(?:\\.\\d+)?)', M = '\\s*(?:m\\b|mt\\b|met(?:er|re)s?\\b|metr[oi]\\b)';
  const re = (s, f = 'i') => new RegExp(s, f);

  const KIND = [
    ['warehouse', '(?:warehouses?(?:\\s+buildings?)?|logistics?\\s+(?:cent(?:er|re)s?|hubs?|buildings?)|depots?|storage\\s+(?:buildings?|halls?)|factor(?:y|ies)|magazzin[oi]|capannon[ei]|deposit[oi]|fabbric(?:a|he)|cent(?:ro|ri)\\s+logistic[oi])'],
    ['park', '(?:(?:public\\s+)?parks?|gardens?|green\\s+(?:areas?|spaces?)|parc(?:o|hi)(?:\\s+pubblic[oi])?|giardin[oi]|are[ae]\\s+verd[ei]|spazi?o?\\s+verd[ei])'],
    ['building', '(?:(?:office|apartment|residential|school|hotel|hospital|tower|commercial)\\s+(?:buildings?|blocks?|towers?)|block\\s+of\\s+flats|buildings?|towers?|skyscrapers?|houses?|apartments?|offices?|schools?|hotels?|hospitals?|edifici[o]?|palazz[oi]|palazzin[ae]|torr[ei]|grattaciel[oi]|cas[ae]|scuol[ae]|uffic(?:io|i)|condomini[o]?|albergh?[oi]|ospedal[ei])'],
  ];
  const OTHER = '(?:car\\s*parks?|parking(?:\\s+(?:lots?|areas?|garages?|spaces?))?|parchegg(?:io|i)|roads?|streets?|strad[ae]|bridges?|pont[ei]|pools?|piscin[ae]|lakes?|lagh?[oi]|ponds?|playgrounds?|parco\\s+giochi|stadiums?|stadi[o]?|benches|panchin[ae]|fountains?|fontan[ae]|solar\\s+panels?|pannelli\\s+solari|balcon(?:y|ies)|balcon[ei]|garages?|basements?|cantin[ae])';
  const FILL = '(?:fill(?:s|ing)?\\b|(?:whole|entire|full)\\s+(?:site|area|plot|space|border|lot)|all\\s+(?:of\\s+)?the\\s+(?:site|area|plot|space)|rest\\s+of|remaining|around|surround(?:ed|ing|s)?|everywhere|(?:tutt[oa]|inter[oa])\\s+(?:il\\s+|lo\\s+|la\\s+|l\')?(?:sito|area|lotto|spazio)|(?:sito|area|lotto|spazio)\\s+inter[oa]|resto\\s+del|intorno|attorno|circondat[oa]|riemp\\w+)';
  const PLACE = '(?:\\b(?:north|south|east|west|corner|middle|cent(?:er|re)\\s+of|left|right|next\\s+to|beside|near|in\\s+front|behind|nord|sud|ovest|angolo|accanto|vicino|davanti|dietro)\\b)';

  function tidy(text) {
    let t = ' ' + text.toLowerCase().replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x6F0).replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660) + ' ';
    t = t.replace(/[’‘]/g, "'").replace(/[×✕]/g, ' x ').replace(/²/g, '2').replace(/(\d)[ ,.'](\d{3})(?=\s*(?:m2|sqm|mq|square|metri\s+quadr))/g, '$1$2').replace(/(\d),(\d)/g, '$1.$2');
    t = t.replace(/[a-z]+/g, w => Object.hasOwn(WORDS, w) ? WORDS[w] : w);
    t = t.replace(/\b([2-9]0)[ -]([1-9])\b(?!\s*(?:x|by|per)\b)(?!\.)/g, (all, a, b, i, s) => /\d/.test(text) && new RegExp('\\b' + a + '[ -]' + b + '\\b').test(text) ? all : String(+a + +b));
    t = t.replace(/\b1 100\b/g, '100');
    t = t.replace(re(N + '\\s*(?:ft|feet|foot|piedi)\\b', 'gi'), (_, n) => (n * 0.3048).toFixed(2) + ' m');
    return t;
  }

  function split(t) {
    const found = [];
    const hidden = t.replace(re('\\b' + OTHER + '\\b', 'gi'), s => '#'.repeat(s.length));
    let left = hidden;
    for (const [kind, p] of KIND) left = left.replace(re("(?<![a-z])" + p + "(?![a-z])", 'gi'), (s, ...a) => { const at = a.find(x => typeof x === 'number'); found.push({kind, at, end: at + s.length, many: /(?:s|ies|ini|oni|ci|zi|tri|rri)$/.test(s) && !/offices? /.test(s)}); return '@'.repeat(s.length); });
    found.sort((a, b) => a.at - b.at);
    const kept = [];
    for (const f of found) {               // "a building for a school" is one thing
      const p = kept[kept.length - 1], gap = p ? t.slice(p.end, f.at) : '';
      if (p && /^[\s-]*(?:for|as|used as|per|come|adibito a|ad uso|a uso|di|with|con)?[\s-]*(?:an?|the|un[oa]?|il|la)?[\s-]*$/.test(gap) && !(/with|con/.test(gap) && p.kind !== f.kind)) { p.end = f.end; if (f.kind !== 'building') p.kind = p.kind === 'building' ? f.kind : p.kind; continue; }
      kept.push(f);
    }
    // Words between two things belong to the second one after the last connector.
    const joint = /\s(?:and|e|ed|then|plus|poi|pi[uù]|with|con|next to|beside|near|accanto a|vicino a|surrounded by|circondat[oa] da|around|in|inside|dentro|nel)\s|[,;.](?=\s)/g;
    kept.forEach((f, i) => {
      if (!i) { f.from = 0; return; }
      const p = kept[i - 1], gap = t.slice(p.end, f.at);
      let cut = 0;
      for (const m of gap.matchAll(joint)) cut = m.index;
      f.from = p.end + cut; p.to = f.from;
    });
    if (kept.length) kept[kept.length - 1].to = t.length;
    return kept.map(f => ({...f, text: t.slice(f.from, f.to), noun: f.at - f.from}));
  }

  function one(part) {
    let s = part.text;
    const o = {kind: part.kind, count: 1}, notes = [];
    const take = (p, use) => { const m = s.match(re(p)); if (!m) return false; if (use(m) === false) return false; s = s.slice(0, m.index) + ' '.repeat(m[0].length) + s.slice(m.index + m[0].length); return true; };
    const height = /(?:high|tall|in\s+height|alt[oaie]|di\s+altezza)/.source;

    take('(?:floor|storey|story|ceiling)\\s+heights?\\s*(?:of|:|=)?\\s*' + N + '(?:' + M + ')?', m => { o.storey = +m[1]; })
      || take(N + M + '\\s*(?:per|each|a)\\s+(?:floor|storey|story|piano)', m => { o.storey = +m[1]; })
      || take('altezza\\s+(?:di\\s+)?(?:piano|interpiano)\\s*(?:di\\s+)?' + N + '(?:' + M + ')?', m => { o.storey = +m[1]; });
    take(N + '(?:' + M + ')?\\s*(?:x|by|per|times)\\s*' + N + '(?:' + M + ')?\\s*(?:x|by|per|times)\\s*' + N + '(?:' + M + ')?', m => { o.width = +m[1]; o.depth = +m[2]; o.height = +m[3]; })
      || take(N + '(?:' + M + ')?\\s*(?:x|by|per|times)\\s*' + N + '(?:' + M + ')?', m => { o.width = +m[1]; o.depth = +m[2]; });
    take(N + '\\s*(?:m2|sqm|sq\\.?\\s*m\\b|mq|square\\s+met(?:er|re)s?|metri\\s+quadr(?:i|ati))', m => { o.area = +m[1]; });
    take(N + '\\s*-?\\s*(?:floors?|storeys?|stor(?:y|ies)|levels?|pian[oi])\\b', m => { o.floors = +m[1]; });
    take(N + '(?:' + M + ')?\\s*' + height + '\\b', m => { o.height = +m[1]; })
      || take('(?:height|altezza|high|tall|alt[oaie])\\s*(?:of|:|=|di)?\\s*' + N + '(?:' + M + ')?(?!\\s*(?:x|by|per)\\b)', m => { o.height = +m[1]; });
    const span = (a, b) => { let v; take(N + '(?:' + M + ')?\\s*(?:' + a + ')\\b', m => { v = +m[1]; }) || take('(?:' + b + ')\\s*(?:of|:|=|di)?\\s*' + N + '(?:' + M + ')?', m => { v = +m[1]; }); return v; };
    const long = span('long|in\\s+length|lung[oaih]+|di\\s+lunghezza', 'length|long|lunghezza|lung[oa]');
    const wide = span('wide|in\\s+width|largh?[oaei]|di\\s+larghezza', 'width|wide|larghezza|larg[oa]');
    const deep = span('deep|in\\s+depth|profond[oaie]|di\\s+profondit[aà]', 'depth|deep|profondit[aà]|profond[oa]');
    if (long !== undefined) { o.width = long; if (wide ?? deep) o.depth = wide ?? deep; } else { if (wide !== undefined) o.width = wide; if (deep !== undefined) o.depth = deep; }
    if (/\b(?:no|without|senza)\s+(?:trees|alberi)\b/.test(s)) o.trees = 0;
    take(N + '\\s*(?:\\w+\\s+)?(?:trees?|alber[oi])\\b', m => { o.trees = +m[1]; });
    take('(?:turn(?:ed)?|rotat(?:ed?|ion)|angle|ruotat[oa]|angolo)\\s*(?:of|by|di|:)?\\s*(-?\\d+(?:\\.\\d+)?)\\s*(?:°|degrees?|deg|gradi)?', m => { o.turn = +m[1]; })
      || take('(-?\\d+(?:\\.\\d+)?)\\s*(?:°|degrees?|deg\\b|gradi)', m => { o.turn = +m[1]; });
    // "3 towers", "two red buildings": a whole number shortly before the noun.
    const before = s.slice(0, part.noun).match(/(?:^|\s)(\d+)\s+(?:[a-z-]+\s+){0,2}$/);
    if (before && +before[1] >= 1) { o.count = +before[1]; s = s.slice(0, before.index) + ' '.repeat(before[0].length) + s.slice(before.index + before[0].length); }

    if (/\b(?:pitched|gabled?|sloping|sloped|tiled|falde|inclinat[oi]|spiovent[ei])\b/.test(s)) o.roof = 'pitched';
    if (/\bflat\s+roof|\btetto\s+pian/.test(s)) o.roof = 'flat';
    if (re(FILL).test(s)) o.fill = true;
    const words = s.replace(re('green\\s+(?:areas?|spaces?)|are[ae]\\s+verd[ei]|spazi?o?\\s+verd[ei]', 'gi'), ' ').replace(/#+|\b(?:roof|tetto)\b[^,;.]*/g, ' ');
    for (const w of words.match(/[a-zàèéìòù]+/g) || []) if (Object.hasOwn(COLOURS, w)) { o.colour = COLOURS[w]; break; }
    const spare = (s.match(/\d+(?:\.\d+)?/g) || []);
    return {o, spare, notes};
  }

  // Turn what was understood into exact values for the form.
  function complete(o) {
    const chosen = [], r = {...o}, base = {building: [25, 15], park: [40, 30], warehouse: [60, 30]}[o.kind], m = n => +n.toFixed(2);
    if (r.area && !r.width && !r.fill) { r.depth = m(Math.sqrt(r.area * base[1] / base[0])); r.width = m(r.area / r.depth); chosen.push(r.width + ' × ' + r.depth + ' m for ' + r.area + ' m²'); }
    if (r.fill && r.width) r.fill = false;
    if (!r.fill && !r.width && !r.depth) {
      if (o.kind === 'park') { r.fill = true; chosen.push('the free space on the site'); }
      else { [r.width, r.depth] = base; chosen.push('size ' + base[0] + ' × ' + base[1] + ' m'); }
    } else if (!r.fill && (!r.width || !r.depth)) {
      const k = r.width ? 'depth' : 'width';
      r[k] = r.width ? m(r.width * base[1] / base[0]) : m(r.depth * base[0] / base[1]);
      chosen.push(k + ' ' + r[k] + ' m');
    }
    if (o.kind === 'building') {
      if (r.floors && r.height && !r.storey) r.storey = +(r.height / r.floors).toFixed(4);
      if (!r.floors && r.height) { r.floors = Math.max(1, Math.round(r.height / (r.storey || 3.2))); r.storey = +(r.height / r.floors).toFixed(4); chosen.push(r.floors + ' floor' + (r.floors > 1 ? 's' : '')); }
      if (!r.floors) { r.floors = 6; chosen.push('6 floors'); }
      if (!r.storey) { r.storey = 3.2; }
      if (!r.roof) r.roof = 'flat';
    }
    if (o.kind === 'warehouse' && !r.height) { r.height = 10; chosen.push('height 10 m'); }
    r.chosen = chosen;
    return r;
  }

  // Shared by the rules and the AI: sort, repeat, and report what was left out.
  function finish(list, notes, t) {
    const missing = (t.match(re('\\b' + OTHER + '\\b', 'gi')) || []).map(x => x.trim());
    if (missing.length) notes.push('Not possible yet: ' + [...new Set(missing)].join(', ') + '.');
    if (re(PLACE).test(t)) notes.push('The app chooses the position itself.');
    const out = [];
    for (const o of list) {
      if (o.count > 20) { notes.push('At most 20 of one kind at a time.'); o.count = 20; }
      if (o.kind !== 'park' && o.trees !== undefined) { notes.push('Trees need a park.'); delete o.trees; }
      if (o.kind === 'park' && (o.floors || o.height)) notes.push('A park has no height or floors.');
      if (o.kind === 'warehouse' && (o.floors > 1)) notes.push('A warehouse has one floor.');
      const r = complete(o);
      for (let i = 0; i < (r.fill ? 1 : o.count); i++) out.push(r);
    }
    // Parks last, so that they fill the space around the rest.
    return {list: [...out.filter(o => o.kind !== 'park'), ...out.filter(o => o.kind === 'park')], notes: [...new Set(notes)]};
  }

  function read(text) {
    const t = tidy(text), parts = split(t).map(one), notes = [];
    const spare = parts.flatMap(p => p.spare);
    if (spare.length) notes.push('Not understood: ' + spare.join(', ') + '.');
    return {...finish(parts.map(p => p.o), notes, t), sure: parts.length > 0 && !spare.length};
  }

  // Numbers an AI answer may use: only those that stand in the text.
  function fromAI(answer, text) {
    const t = tidy(text), given = new Set((t.match(/\d+(?:\.\d+)?/g) || []).map(Number)), notes = [], dropped = [];
    const list = (Array.isArray(answer.objects) ? answer.objects : []).filter(a => ['building', 'park', 'warehouse'].includes(a.type)).slice(0, 12).map(a => {
      const o = {kind: a.type, count: Number.isInteger(a.count) && a.count > 0 ? a.count : 1};
      if (o.count > 1 && !given.has(o.count)) { dropped.push(o.count); o.count = 1; }
      for (const [from, to] of [['width_m', 'width'], ['depth_m', 'depth'], ['height_m', 'height'], ['floors', 'floors'], ['trees', 'trees'], ['turn_degrees', 'turn']]) {
        const v = a[from];
        if (typeof v !== 'number' || (v <= 0 && to !== 'turn' && !(to === 'trees' && /\b(?:no|without|senza)\s+\w*\s*(?:trees|alberi)/.test(t)))) continue;
        if (v === 0 && to === 'turn') continue;
        if (v === 0 || given.has(Math.abs(v))) o[to] = v; else dropped.push(v);
      }
      if (a.roof === 'flat' || a.roof === 'pitched') o.roof = a.roof;
      if (a.fill_site === true) o.fill = true;
      if (Object.hasOwn(COLOURS, a.colour)) o.colour = COLOURS[a.colour];
      return o;
    });
    if (dropped.length) notes.push('The AI added numbers that are not in your text (' + [...new Set(dropped)].join(', ') + '). They were ignored.');
    return {...finish(list, notes, t), sure: list.length > 0};
  }

  return {read, fromAI, colours: ['red', 'blue', 'yellow', 'green', 'white', 'black', 'grey', 'orange', 'brown', 'beige', 'purple', 'pink']};
})();
if (typeof module !== 'undefined') module.exports = Reader;
