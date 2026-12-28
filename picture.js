/* GeoAI Milano: save the 3D view, or let an open image AI turn it into a
   realistic picture. MIT licence.
   The picture is made by FLUX.2 klein 4B (open model, Apache 2.0) at Pollinations,
   an open-source service. Every visitor signs in there and uses their own balance.
   There is no key in this code, and the sign-in ends when the tab is closed. */
'use strict';
const Picture = (() => {
  const HOME = 'https://enter.pollinations.ai', API = 'https://gen.pollinations.ai/v1/images/edits', MODEL = 'black-forest-labs/flux.2-klein-4b', SLOT = 'geoai-picture';
  const el = id => document.getElementById(id);
  let map, wait = null, before = null, after = null, busy = false;

  const say = (text, problem) => { el('picturehint').textContent = text; el('picturehint').classList.toggle('problem', !!problem); };
  const token = {
    get: () => { try { return sessionStorage.getItem(SLOT) || token.now || ''; } catch (e) { return token.now || ''; } },
    set: t => { token.now = t; try { if (t) sessionStorage.setItem(SLOT, t); else sessionStorage.removeItem(SLOT); } catch (e) { /* kept in memory only */ } state(); },
  };
  function state() {
    const yes = !!token.get();
    el('picturesign').hidden = yes; el('picturemake').hidden = el('pictureout').hidden = !yes;
  }

  // ---- Sign in: the visitor approves this site at Pollinations (OAuth with PKCE) ----
  const text64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  // A secret for one sign-in, and its fingerprint for the address.
  async function pair() {
    const verifier = text64(crypto.getRandomValues(new Uint8Array(32)));
    return {verifier, challenge: text64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))};
  }
  const back = () => new URL('signin.html', location.href.split('#')[0]).href;
  async function sign() {
    if (!location.protocol.startsWith('http')) { say('Signing in works only on the website, not in the file on your computer.', true); return; }
    const w = window.open('', '_blank');               // opened at once, or the browser would block it
    if (!w) { say('The browser blocked the sign-in tab. Allow pop-ups for this site and try again.', true); return; }
    const {verifier, challenge} = await pair();
    wait = {state: (await pair()).verifier, verifier};
    w.location = HOME + '/authorize?' + new URLSearchParams({response_type: 'code', redirect_uri: back(), state: wait.state, code_challenge: challenge, code_challenge_method: 'S256', models: MODEL, budget: '1', expiry: '7'});
    say('Sign in and approve in the new tab. Then come back here.');
  }
  async function signed({data}) {
    if (!wait || !data || data.state !== wait.state) return;      // not the answer to our own question
    const {verifier} = wait;
    wait = null;
    if (!data.code) { say('You did not sign in.', true); return; }
    try {
      const r = await fetch(HOME + '/api/oauth/token', {method: 'POST', signal: AbortSignal.timeout(30000), body: new URLSearchParams({grant_type: 'authorization_code', code: data.code, redirect_uri: back(), code_verifier: verifier})}), d = await r.json();
      if (!r.ok || !d.access_token) throw new Error(d.error_description || d.error || r.status);
      token.set(d.access_token); say('Signed in. Choose a view and make the picture.');
    } catch (e) { console.warn('Sign-in:', e); say('The sign-in did not work. Try again.', true); }
  }

  // ---- Take the 3D view, without labels, lines and vehicles ----
  const HIDE = /^(site-|cafe-|around$)/, EXTRA = ['lines', 'stops'], frames = n => new Promise(done => { const step = () => { if (n-- > 0) { map.once('render', step); map.triggerRepaint(); } else done(); }; step(); });
  async function take(clean, whole) {
    if (!clean) return new Promise(done => { map.once('render', () => done(crop(whole))); map.triggerRepaint(); });
    const off = map.getStyle().layers.filter(l => (l.type === 'symbol' || HIDE.test(l.id) || EXTRA.includes(l.source)) && map.getLayoutProperty(l.id, 'visibility') !== 'none').map(l => l.id);
    if (map.getLayer('vehicles') && map.getLayoutProperty('vehicles', 'visibility') !== 'none') off.push('vehicles');
    off.forEach(id => map.setLayoutProperty(id, 'visibility', 'none'));
    try {
      await frames(2);
      return await new Promise(done => { map.once('render', () => done(crop(whole))); map.triggerRepaint(); });      // read in the same moment it is drawn
    } finally { off.forEach(id => map.setLayoutProperty(id, 'visibility', 'visible')); }
  }
  function crop(whole) {                       // the part of the map that the panel does not cover
    const c = map.getCanvas(), k = c.width / c.clientWidth, p = el('panel').getBoundingClientRect(), phone = p.width > c.clientWidth * 0.8;
    const x = whole || phone ? 0 : Math.round(p.right * k), y = whole ? 0 : phone ? Math.round(p.bottom * k) : 0, out = document.createElement('canvas');
    out.width = c.width - x; out.height = c.height - y;
    out.getContext('2d').drawImage(c, x, y, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }
  function fit(c) {                       // about one megapixel, sides in steps of 16
    const s = Math.sqrt(1048576 / (c.width * c.height)), out = document.createElement('canvas');
    out.width = Math.floor(c.width * s / 16) * 16; out.height = Math.floor(c.height * s / 16) * 16;
    const g = out.getContext('2d'), k = Math.max(out.width / c.width, out.height / c.height), w = c.width * k, h = c.height * k;
    g.imageSmoothingQuality = 'high'; g.drawImage(c, (out.width - w) / 2, (out.height - h) / 2, w, h);
    return out;
  }
  function small(c) {                     // under 1 MB the service does not store the upload
    for (const q of [0.92, 0.85, 0.75, 0.6, 0.4]) { const u = c.toDataURL('image/jpeg', q); if (u.length < 1000000) return u; }
    return c.toDataURL('image/jpeg', 0.25);
  }

  // ---- What the AI is asked to do ----
  function light() {
    const s = Light.state(), h = s.s.high;
    if (h > 12) return 'Clear winter daylight, with the same shadow directions as in the model.';
    if (h > 1) return 'Low golden sunlight with long shadows, in the same directions as in the model.';
    if (h > -7) return 'Blue hour just after the sun is down: deep blue sky, the lit windows and street lamps of the model glow warmly.';
    return 'Night: dark sky, the lit windows, shops and street lamps of the model glow warmly.';
  }
  function prompt(wish) {
    const high = map.getPitch() < 25 ? 'an aerial photograph taken from straight above' : 'a photograph taken from a drone';
    return 'Turn this 3D city model into ' + high + ' of Milan, Italy. Photorealistic, sharp, natural colours. Keep exactly the same camera, framing and perspective. Keep every building in its place with the same outline, height, number of floors and roof shape. Do not add, remove or move buildings, streets or trees. '
      + 'Replace the drawn surfaces with real materials: plaster, stone, brick, clay roof tiles, glass, asphalt, paving stones, grass and real trees. ' + light() + (wish ? ' ' + wish.replace(/[.\s]*$/, '.') : '') + ' No text, no labels, no borders.';
  }

  async function make() {
    if (busy) return;
    if (!City.on()) { say('Turn on Realistic first. The AI needs its walls and windows.', true); return; }
    const key = token.get();
    if (!key) { state(); return; }
    busy = true; el('picturemake').disabled = el('pictureagain').disabled = true;
    try {
      say('Taking the view…');
      if (!el('picturebox').open || !before) before = fit(await take(true));
      say('Making the picture. This can take up to a minute…'); el('picturenote').textContent = 'Making the picture…';
      let r, d;
      try {
        r = await fetch(API, {method: 'POST', signal: AbortSignal.timeout(180000), headers: {authorization: 'Bearer ' + key, 'content-type': 'application/json'},
          body: JSON.stringify({model: MODEL, prompt: prompt(el('picturewish').value.trim().slice(0, 600)), image: small(before), size: before.width + 'x' + before.height, seed: Math.floor(Math.random() * 2147483647), response_format: 'b64_json'})});
      } catch (e) { throw new Error(e.name === 'TimeoutError' ? 'The picture took too long. Try again.' : 'Pollinations could not be reached. Check the connection, or a blocker in the browser.'); }
      try { d = await r.json(); } catch (e) { d = {}; }
      if (!r.ok) {
        console.warn('Picture:', r.status, d);
        if (r.status === 401) token.set('');
        throw new Error({401: 'The sign-in has ended. Sign in again.', 402: 'Your Pollinations balance or the limit you set is used up. You can earn free balance with quests at enter.pollinations.ai.', 403: 'Your sign-in does not allow this image model. Sign out, then sign in again.', 429: 'Too many requests. Wait a minute and try again.'}[r.status] || 'Pollinations could not make the picture (error ' + r.status + '). Try again later.');
      }
      const raw = d.data && d.data[0] && d.data[0].b64_json;
      if (!raw) throw new Error('The answer held no picture. Try again.');
      const kind = raw.startsWith('/9j/') ? 'jpeg' : raw.startsWith('UklGR') ? 'webp' : 'png', img = new Image();
      img.src = 'data:image/' + kind + ';base64,' + raw;
      try { await img.decode(); } catch (e) { throw new Error('The picture could not be read. Try again.'); }
      after = img; open(); say('');
    } catch (e) { console.warn(e); say(e.message, true); el('picturenote').textContent = e.message; }
    finally { busy = false; el('picturemake').disabled = el('pictureagain').disabled = false; }
  }

  // ---- Show and save ----
  const NOTE = 'Made by AI from the 3D model. Details can be wrong. Not a photo.';
  function open() {
    el('pictureold').src = before.toDataURL('image/jpeg', 0.92); el('picturenew').src = after.src;
    el('pictureframe').style.aspectRatio = before.width + '/' + before.height; el('pictureframe').style.setProperty('--shape', before.width / before.height);
    el('pictureslide').value = 50; split(); el('picturenote').textContent = NOTE;
    if (!el('picturebox').open) el('picturebox').showModal();
  }
  const split = () => el('pictureframe').style.setProperty('--at', el('pictureslide').value + '%');
  function save(source, w, h, note, name) {      // the note stays with the picture
    const c = document.createElement('canvas'), g = c.getContext('2d'), size = Math.max(12, Math.round(w / 85)), bar = Math.round(size * 2);
    c.width = w; c.height = h + bar;
    g.drawImage(source, 0, 0, w, h); g.fillStyle = '#fff'; g.fillRect(0, h, w, bar);
    g.fillStyle = '#2a2622'; g.font = size + 'px Titillium, sans-serif'; g.textBaseline = 'middle'; g.fillText(note, size, h + bar / 2, w - 2 * size);
    c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }, 'image/png');
  }
  const CREDIT = 'GeoAI Milano. Data © OpenStreetMap contributors, Comune di Milano.';

  function start(m) {
    map = m;
    if ('BroadcastChannel' in window) new BroadcastChannel('geoai-signin').onmessage = signed;
    el('picturesign').onclick = sign; el('picturemake').onclick = el('pictureagain').onclick = make;
    el('pictureout').onclick = () => { token.set(''); say('Signed out on this site.'); };
    el('pictureview').onclick = async () => { const c = await take(); save(c, c.width, c.height, CREDIT, 'milano-3d-view.png'); };
    el('picturesave').onclick = () => save(after, after.naturalWidth, after.naturalHeight, 'AI picture made from a 3D model, not a photo. ' + CREDIT, 'milano-ai-picture.png');
    el('pictureclose').onclick = () => el('picturebox').close();
    el('pictureslide').oninput = split;
    state();
  }
  return {start, pair, back, take, test: {prompt, take, wait: () => wait}};
})();
