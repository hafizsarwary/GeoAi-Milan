/* GeoAI Milano, step 3: find a place. MIT licence.
   Addresses use the public OpenStreetMap Nominatim service. Its policy allows
   one request per second for the whole site and no search while typing, so a
   request is sent only on Enter or Find, and answers are kept for the visit. */
'use strict';
const Search = (() => {
  const API = 'https://nominatim.openstreetmap.org/search';
  const el = id => document.getElementById(id);
  const kept = new Map();
  let map, marker, last = 0, turn = 0;

  const note = (text, problem) => { el('found').textContent = text; el('found').classList.toggle('problem', !!problem); };

  function inMilan(lon, lat) {
    const [w, s, e, n] = window.DBT_META.bounds;
    return lon >= w && lon <= e && lat >= s && lat <= n;
  }

  function go(lon, lat, title, warning, address) {
    unpin();
    marker = new maplibregl.Marker({color: '#b3202c'}).setLngLat([lon, lat]).addTo(map);
    const [E, N] = Geo.toUtm(lon, lat);
    note(title);
    const small = document.createElement('small');
    small.textContent = lat.toFixed(6) + ', ' + lon.toFixed(6) + '\nUTM 32N: ' + E.toFixed(1) + ' E, ' + N.toFixed(1) + ' N' + (warning ? '\n' + warning : '');
    el('found').append(small);
    if (address) {
      const credit = document.createElement('small'), a = document.createElement('a');
      a.href = 'https://www.openstreetmap.org/copyright'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '© OpenStreetMap contributors';
      credit.append('Address: ', a);
      el('found').append(credit);
    }
    el('clear').hidden = false;
    // Centre the pin in the part of the map that the panel does not cover.
    const box = el('panel').getBoundingClientRect(), phone = box.width > innerWidth * 0.8;
    const to = {center: [lon, lat], zoom: 17.2, pitch: 55, offset: phone ? [0, box.bottom / 2] : [box.right / 2, 0]};
    matchMedia('(prefers-reduced-motion: reduce)').matches ? map.easeTo({...to, duration: 0, essential: true}) : map.flyTo({...to, duration: 1800});
  }

  function unpin() { if (marker) marker.remove(); marker = null; }

  function label(r, numbered) {
    const a = r.address || {};
    const street = a.road ? a.road + (a.house_number ? ' ' + a.house_number : '') : '';
    const area = a.neighbourhood || a.quarter || a.suburb || '';
    // For a full address, name the address and not a shop that stands there.
    const parts = [r.name && r.name !== a.road && !(numbered && a.house_number) ? r.name : '', street, area, a.postcode].filter(Boolean);
    return [...new Set(parts)].join(', ') || r.display_name;
  }

  async function lookUp(q) {
    const key = q.toLowerCase().replace(/\s+/g, ' ');
    if (kept.has(key)) return kept.get(key);
    const pause = last + 1100 - Date.now();
    if (pause > 0) await new Promise(r => setTimeout(r, pause));
    last = Date.now();
    const [w, s, e, n] = window.DBT_META.bounds;
    const ask = new URLSearchParams({q, format: 'jsonv2', addressdetails: 1, limit: 5, countrycodes: 'it', viewbox: [w, n, e, s].join(','), bounded: 1, 'accept-language': 'it'});
    const r = await fetch(API + '?' + ask, {signal: AbortSignal.timeout(12000)});
    if (!r.ok) throw new Error(r.status);
    const list = await r.json();
    kept.set(key, list);
    return list;
  }

  async function find(q) {
    const mine = ++turn;
    el('choices').replaceChildren();
    unpin();
    el('clear').hidden = !q;
    if (!q) { note('Type an address or coordinates first.', true); return; }
    const c = Geo.parse(q);
    if (c) {
      if (!(Math.abs(c.lat) <= 90) || !inMilan(c.lon, c.lat)) { note('These coordinates are outside Milan. Use latitude, longitude (45.4642, 9.19) or UTM 32N.', true); return; }
      go(c.lon, c.lat, 'Coordinates');
      return;
    }
    note('Searching…');
    let list;
    try { list = await lookUp(q); }
    catch (e) {
      console.warn('Address search:', e.message);
      if (mine === turn) note(location.protocol === 'file:' ? 'Address search works on the website, not in a file opened from your computer. Coordinates work here.' : 'The address service did not answer. Wait a moment and try again, or enter coordinates.', true);
      return;
    }
    if (mine !== turn) return;
    const number = /\b\d+[a-z]?\b/i.test(q.replace(/\b\d{5}\b/g, ''));
    const seen = new Set();
    list = list.filter(r => { const k = label(r, number); return !seen.has(k) && seen.add(k); });
    if (!list.length) { note('Not found in Milan. Check the spelling, or try the street without the number.', true); return; }
    const pick = r => {
      const street = r.category === 'highway' || (number && !(r.address || {}).house_number && r.address && r.address.road && !r.name);
      go(+r.lon, +r.lat, label(r, number), number && street ? 'The house number is not in OpenStreetMap, so this is the street only.' : '', true);
    };
    pick(list[0]);
    if (list.length > 1) list.forEach(r => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.textContent = label(r, number); b.onclick = () => pick(r);
      li.append(b); el('choices').append(li);
    });
  }

  function clear() {
    turn++;
    unpin();
    note(''); el('choices').replaceChildren(); el('q').value = ''; el('clear').hidden = true; el('q').focus();
  }

  function start(m) {
    map = m;
    el('search').onsubmit = e => { e.preventDefault(); find(el('q').value.trim()); };
    el('clear').onclick = clear;
    el('go').disabled = false;
  }
  return {start};
})();
