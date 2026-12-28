"""GeoAI Milano: copy the results of DAQIQ into one small file for the map.

    python3 pipeline/build_cafe.py path/to/DAQIQ

DAQIQ is the master's thesis of Miguel Angel Avila Santos and Hafizullah Sarwary
(Politecnico di Milano, MIT licence, https://github.com/hafizsarwary/DAQIQ).
Scores are copied unchanged. Corners are rounded to 7 decimals, about 1 cm.
"""
import json, sys
from pathlib import Path

src, out = Path(sys.argv[1]), Path(__file__).parent.parent / 'data'
cells = json.loads((src / 'data/phase2/gold_webgis_layer.geojson').read_text(encoding='utf8'))['features']
FACTORS = ['Metro_Access', 'Bus_Tram_Density', 'Network_Centrality', 'Population_Density', 'Night_Light', 'Retail_Density', 'Tourist_POIs',
           'POI_Diversity', 'Pedestrian_Street', 'Market_Opportunity', 'Café_Density', 'Office_Density', 'University_Proximity']
rows = []
for f in cells:
    p, g = f['properties'], f['geometry']
    assert g['type'] == 'Polygon' and len(g['coordinates']) == 1
    top = []
    for part in p['top3_factors'].split(' | '):
        k = FACTORS.index(part[2:].replace('/', '_').replace(' ', '_'))
        assert (p['shap_' + FACTORS[k]] >= 0) == (part[0] == '↑'), p['h3_id']
        top.append(k + 1 if part[0] == '↑' else -k - 1)
    rows.append([p['h3_id'], 'LMH'.index(p['suitability_tier'][0]), p['combined_score'], p['ahp_score'], p['ahp_rank'], p['rf_probability'], p['rf_rank'],
                 p['cafe_count'], top, [round(v, 7) for q in g['coordinates'][0] for v in q]])
head = '/* Café suitability from DAQIQ, https://github.com/hafizsarwary/DAQIQ. MIT licence, see DAQIQ-LICENSE.txt.\n   Per hexagon: id, tier, combined, AHP score and rank, model score and rank, cafés, top factors, corners. */\n'
(out / 'cafe.js').write_text(head + 'window.CAFE_CELLS=' + json.dumps(rows, separators=(',', ':')) + ';\n', encoding='utf8')
(out / 'DAQIQ-LICENSE.txt').write_text((src / 'LICENSE').read_text(encoding='utf8'), encoding='utf8')
print(len(rows), 'hexagons,', (out / 'cafe.js').stat().st_size // 1000, 'kB')
