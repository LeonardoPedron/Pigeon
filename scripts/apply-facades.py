#!/usr/bin/env python3
"""Copia in data/world.json il colore reale delle facciate ricavato da fetch-mapillary.py
(data/facades.json). Non tocca gli edifici che hanno già building:colour in OSM.
Uso: python3 scripts/apply-facades.py   (dopo build-data.mjs / build-roofs.py)"""
import json, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
F = os.path.join(ROOT, 'data/facades.json')
W = os.path.join(ROOT, 'data/world.json')
if not os.path.exists(F):
    print('nessun data/facades.json: salto')
    raise SystemExit(0)
fac = json.load(open(F))['buildings']
d = json.load(open(W))
n = 0
for b in d['buildings']:
    key = '%.1f,%.1f,%d' % (b['p'][0], b['p'][1], len(b['p']))
    f = fac.get(key)
    if f and not (b.get('c') and not b.get('cM')):
        b['c'] = f['c']; b['cM'] = 1; n += 1
d['stats']['facadeColorsFromMapillary'] = n
with open(W, 'w') as fh:
    json.dump(d, fh, separators=(',', ':'))
print('colori reali delle facciate applicati:', n)
