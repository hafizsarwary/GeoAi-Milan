/* GeoAI Milano, step 7: an open AI model that runs in the visitor's browser.
   MIT licence. WebLLM (Apache-2.0) runs Qwen2.5 1.5B Instruct (Apache-2.0) on
   the graphics card. Nothing loads until the visitor asks for it. The model
   comes from Hugging Face and its program from GitHub; the text stays here.
   The AI only fills in the form: it never draws, and Reader.fromAI drops every
   number that is not in the text. */
'use strict';
const AI = (() => {
  const MODEL = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', PLAIN = 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC';
  let engine = null, starting = null;

  const maybe = type => ({anyOf: [{type}, {type: 'null'}]});
  const SCHEMA = JSON.stringify({type: 'object', required: ['objects'], additionalProperties: false, properties: {objects: {type: 'array', maxItems: 12, items: {
    type: 'object', additionalProperties: false,
    required: ['type', 'count', 'width_m', 'depth_m', 'height_m', 'floors', 'roof', 'trees', 'colour', 'fill_site', 'turn_degrees'],
    properties: {type: {type: 'string', enum: ['building', 'park', 'warehouse']}, count: {type: 'integer'}, width_m: maybe('number'), depth_m: maybe('number'), height_m: maybe('number'),
      floors: maybe('integer'), roof: {anyOf: [{type: 'string', enum: ['flat', 'pitched']}, {type: 'null'}]}, trees: maybe('integer'),
      colour: {anyOf: [{type: 'string', enum: Reader.colours}, {type: 'null'}]}, fill_site: {type: 'boolean'}, turn_degrees: maybe('number')}}}}});

  const blank = {count: 1, width_m: null, depth_m: null, height_m: null, floors: null, roof: null, trees: null, colour: null, fill_site: false, turn_degrees: null};
  const show = (...o) => JSON.stringify({objects: o.map(x => ({type: x.type, ...blank, ...x}))});
  const RULES = 'You read a wish for a site in Milan, in any language, and answer in JSON with the objects to create. '
    + 'Types: building (house, tower, office, school, hotel), park (garden, green area), warehouse (factory, depot, logistics). '
    + 'Use only numbers from the text. Use null for everything that is not said. Never invent a size. '
    + 'fill_site is true only when the object should cover the whole site or the space around the others.';
  const EXAMPLES = [
    ['I would like a red tower, twenty floors, on a 20 by 20 metre base, and green space everywhere else', show({type: 'building', width_m: 20, depth_m: 20, floors: 20, colour: 'red'}, {type: 'park', fill_site: true})],
    ['due capannoni lunghi 50 metri e larghi 25, alti 9 metri', show({type: 'warehouse', count: 2, width_m: 50, depth_m: 25, height_m: 9})],
    ['somewhere for people to sit under trees', show({type: 'park'})],
  ];

  const possible = () => !!navigator.gpu && location.protocol !== 'file:';

  async function load(tell) {
    let card = null;
    try { card = await navigator.gpu.requestAdapter(); } catch (e) { console.warn(e); }
    if (!card) throw new Error('This computer has no graphics support for the AI. Simple sentences still work.');
    tell('Loading the program…');
    let lib;
    try { lib = await import('./vendor/web-llm.js'); } catch (e) { console.warn(e); throw new Error('The AI program did not load. Check the connection and try again.'); }
    try {
      engine = await lib.CreateMLCEngine(card.features.has('shader-f16') ? MODEL : PLAIN, {
        initProgressCallback: p => tell(/fetch|download/i.test(p.text) ? 'Downloading: ' + Math.round(p.progress * 100) + '%. You can keep using the map.' : 'Starting: ' + Math.round(p.progress * 100) + '%'),
      });
    } catch (e) { console.warn(e); engine = null; throw new Error('The AI could not start: the download failed, or this computer has too little graphics memory. Simple sentences still work.'); }
  }

  function start(tell) {
    if (engine) return Promise.resolve();
    if (!starting) starting = load(tell).finally(() => { starting = null; });
    return starting;
  }

  async function read(text) {
    const messages = [{role: 'system', content: RULES}];
    for (const [q, a] of EXAMPLES) messages.push({role: 'user', content: q}, {role: 'assistant', content: a});
    messages.push({role: 'user', content: text});
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(() => { engine.interruptGenerate(); no(new Error('The AI took too long.')); }, 60000); });
    try {
      const r = await Promise.race([engine.chat.completions.create({messages, temperature: 0, max_tokens: 1200, response_format: {type: 'json_object', schema: SCHEMA}}), late]);
      return JSON.parse(r.choices[0].message.content);
    } finally { clearTimeout(timer); }
  }

  return {possible, start, read, ready: () => !!engine};
})();
