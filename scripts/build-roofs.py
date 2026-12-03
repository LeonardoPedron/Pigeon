#!/usr/bin/env python3
"""Tetti reali dall'ortofoto AGEA 2024 della Regione del Veneto (IODL 2.0).

Per ogni edificio di data/world.json:
  1. allinea l'impronta OSM/DBT alla foto (spostamento medio stimato + ricerca locale per edificio,
     massimizzando il contrasto tra tetto e intorno);
  2. riconosce la forma del tetto (a padiglione, a capanna con colmo lungo il lato lungo o corto,
     piano) dalla luce diversa sulle falde, con la direzione del sole stimata su tutto il comune;
  3. toglie dalla foto l'ombreggiatura delle falde (la luce la mette il gioco) e ritaglia il tetto
     in un atlante di texture (data/roofs/roofs-N.jpg, 2048x2048);
  4. scrive in world.json: b.or = [strato, px, py, x0, z0, m/pixel], b.rc = colore medio reale,
     b.r = forma ('h', 'g', 'G' = colmo sul lato corto, 'f') se non era dettata da un tag OSM.

Uso: python3 scripts/build-roofs.py   (dopo build-data.mjs e fetch-ortho.mjs)
"""
import json, os, sys, math, glob
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ortho_common import Ortho, ROOT

WORLD = os.path.join(ROOT, 'data/world.json')
OUTD = os.path.join(ROOT, 'data/roofs')
ATLAS = 2048
PAD = 2
PRIOR = (1.0, 0.5)   # spostamento medio impronte -> foto (m), stimato su 300 case
SEARCH = 1.75        # ricerca locale attorno allo spostamento medio (m)
SKIP = {'greenhouse', 'ruins'}

d = json.load(open(WORLD))
O = Ortho(d['origin'])
B = d['buildings']


def obb(p):
    """rettangolo minimo come in prepareBuilding (buildings.js): assi u (lungo) e v, centro, semilati"""
    best = None
    n = len(p)
    for i in range(n):
        a, b = p[i], p[(i + 1) % n]
        dx, dz = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dz)
        if L < 0.5:
            continue
        ux, uz = dx / L, dz / L
        vx, vz = -uz, ux
        u = p[:, 0] * ux + p[:, 1] * uz
        v = p[:, 0] * vx + p[:, 1] * vz
        area = (u.max() - u.min()) * (v.max() - v.min())
        if best is None or area < best[0]:
            best = (area, ux, uz, vx, vz, u.min(), u.max(), v.min(), v.max())
    if best is None:
        return None
    _, ux, uz, vx, vz, u0, u1, v0, v1 = best
    hl, hw = (u1 - u0) / 2, (v1 - v0) / 2
    um, vm = (u0 + u1) / 2, (v0 + v1) / 2
    cx, cz = um * ux + vm * vx, um * uz + vm * vz
    if hw > hl:
        ux, uz, vx, vz = vx, vz, -ux, -uz
        hl, hw = hw, hl
    return dict(ux=ux, uz=uz, vx=vx, vz=vz, hl=hl, hw=hw, cx=cx, cz=cz)


def facets(model, U, V, o):
    """indice di falda e normale orizzontale (nx, nz) per ogni pixel, secondo il modello di tetto"""
    hl, hw = o['hl'], o['hw']
    ux, uz, vx, vz = o['ux'], o['uz'], o['vx'], o['vz']
    if model == 'g':
        f = (V > 0).astype(np.int8)
        nx = np.where(V > 0, vx, -vx); nz = np.where(V > 0, vz, -vz)
    elif model == 'G':
        f = (U > 0).astype(np.int8)
        nx = np.where(U > 0, ux, -ux); nz = np.where(U > 0, uz, -uz)
    else:  # 'h'
        side = (hw - np.abs(V)) <= (hl - np.abs(U))
        f = np.where(side, (V > 0).astype(np.int8), 2 + (U > 0).astype(np.int8))
        nx = np.where(side, np.where(V > 0, vx, -vx), np.where(U > 0, ux, -ux))
        nz = np.where(side, np.where(V > 0, vz, -vz), np.where(U > 0, uz, -uz))
    return f, nx, nz


def lum(img):
    return img[..., 0] * 0.299 + img[..., 1] * 0.587 + img[..., 2] * 0.114


def crop(b, res, margin, shift):
    p = np.array(b['p'], dtype=np.float64).reshape(-1, 2)
    mn = p.min(0) - margin
    mx = p.max(0) + margin
    w = int(math.ceil((mx[0] - mn[0]) / res)); h = int(math.ceil((mx[1] - mn[1]) / res))
    xs = mn[0] + (np.arange(w) + 0.5) * res
    zs = mn[1] + (np.arange(h) + 0.5) * res
    XX, ZZ = np.meshgrid(xs, zs)
    img = O.sample(XX + shift[0], ZZ + shift[1])
    return p, mn, w, h, XX, ZZ, img


def mask_of(p, mn, w, h, res, grow=0):
    m = Image.new('L', (w, h), 0)
    ImageDraw.Draw(m).polygon([((x - mn[0]) / res, (z - mn[1]) / res) for x, z in p], fill=255)
    if grow > 0:
        m = m.filter(ImageFilter.MaxFilter(2 * grow + 1))
    elif grow < 0:
        m = m.filter(ImageFilter.MinFilter(-2 * grow + 1))
    return np.asarray(m) > 0


# ---------------------------------------------------------------- 1. allineamento per edificio
SHIFTS_F = os.path.join(ROOT, 'data/raw/ortho/shifts.json')
SHIFTS = json.load(open(SHIFTS_F)) if os.path.exists(SHIFTS_F) else {}


def align(b):
    key = '%.1f,%.1f,%d' % (b['p'][0], b['p'][1], len(b['p']))
    if key not in SHIFTS:
        SHIFTS[key] = align_raw(b)
    return tuple(SHIFTS[key])


def align_raw(b):
    res = 0.25
    p = np.array(b['p'], dtype=np.float64).reshape(-1, 2)
    mn = p.min(0) - 5; mx = p.max(0) + 5
    xs = np.arange(mn[0], mx[0], res); zs = np.arange(mn[1], mx[1], res)
    XX, ZZ = np.meshgrid(xs, zs)
    img = O.sample(XX + PRIOR[0], ZZ + PRIOR[1])
    m = Image.new('L', (len(xs), len(zs)), 0)
    ImageDraw.Draw(m).polygon([((x - mn[0]) / res, (z - mn[1]) / res) for x, z in p], fill=255)
    inner = np.asarray(m.filter(ImageFilter.MinFilter(5))) > 0
    outer = (np.asarray(m.filter(ImageFilter.MaxFilter(9))) > 0) & ~(np.asarray(m.filter(ImageFilter.MaxFilter(3))) > 0)
    if inner.sum() < 20 or outer.sum() < 20:
        return PRIOR
    k = int(SEARCH / res)
    best, bs = (0, 0), -1
    for dz in range(-k, k + 1):
        for dx in range(-k, k + 1):
            sl = np.roll(np.roll(img, -dz, 0), -dx, 1)
            I = sl[inner]; Ou = sl[outer]
            s = np.linalg.norm(I.mean(0) - Ou.mean(0)) / (I.std(0).mean() + 8)
            s -= 0.04 * math.hypot(dx, dz) * res  # preferisce lo spostamento medio a parità di contrasto
            if s > bs:
                bs, best = s, (dx, dz)
    return (PRIOR[0] + best[0] * res, PRIOR[1] + best[1] * res)


# ---------------------------------------------------------------- elenco lavori
jobs = []
for i, b in enumerate(B):
    b.pop('or', None)
    if b['k'] in SKIP or len(b['p']) < 6:
        continue
    p = np.array(b['p']).reshape(-1, 2)
    area = abs(np.dot(p[:, 0], np.roll(p[:, 1], -1)) - np.dot(p[:, 1], np.roll(p[:, 0], -1))) / 2
    if area < 6:
        continue
    res = 0.3 if area < 350 else 0.4 if area < 1500 else 0.6
    jobs.append((i, area, res))
# ordine spaziale per sfruttare la cache delle tessere
jobs.sort(key=lambda j: (int(B[j[0]]['p'][1] // 400), int(B[j[0]]['p'][0] // 400)))
print('edifici da elaborare', len(jobs))

# ---------------------------------------------------------------- 2a. direzione del sole (globale)
acc = np.zeros(2); nsun = 0
for n, (i, area, res) in enumerate(jobs):
    b = B[i]
    if n % 7 or b['k'] not in ('house', 'villa', 'apartments', 'farm') or area < 60:
        continue
    o = obb(np.array(b['p']).reshape(-1, 2))
    if o is None or o['hw'] < 2.5:
        continue
    sh = align(b)
    p, mn, w, h, XX, ZZ, img = crop(b, 0.25, 1.0, sh)
    m = mask_of(p, mn, w, h, 0.25, -2)
    if m.sum() < 60:
        continue
    U = (XX - o['cx']) * o['ux'] + (ZZ - o['cz']) * o['uz']
    V = (XX - o['cx']) * o['vx'] + (ZZ - o['cz']) * o['vz']
    f, nx, nz = facets('h', U, V, o)
    L = lum(img)[m]
    A = np.stack([np.ones(L.size), nx[m], nz[m]], 1)
    coef, *_ = np.linalg.lstsq(A, L, rcond=None)
    acc += coef[1:]; nsun += 1
sun = acc / (np.linalg.norm(acc) + 1e-9)
print('direzione orizzontale del sole (x, z):', sun.round(3), 'da', nsun, 'tetti')


# ---------------------------------------------------------------- 2b-3. forma, normalizzazione, ritaglio
def roof_shape(img, m, XX, ZZ, o):
    U = (XX - o['cx']) * o['ux'] + (ZZ - o['cz']) * o['uz']
    V = (XX - o['cx']) * o['vx'] + (ZZ - o['cz']) * o['vz']
    L = lum(img)[m]
    tot = L.var() + 1e-6
    scores = {}
    for model in ('g', 'G', 'h'):
        f, nx, nz = facets(model, U, V, o)
        x = (nx * sun[0] + nz * sun[1])[m]
        if x.std() < 0.05:
            scores[model] = 0.0
            continue
        c = np.cov(x, L)[0, 1] / x.var()
        pred = L.mean() + c * (x - x.mean())
        r2 = 1 - ((L - pred) ** 2).mean() / tot
        scores[model] = r2 if c > 0 else 0.0
    return scores, U, V


stats = {'g': 0, 'G': 0, 'h': 0, 'f': 0, 'keep': 0}
items = []
for n, (i, area, res) in enumerate(jobs):
    b = B[i]
    sh = align(b)
    margin = 1.0
    p, mn, w, h, XX, ZZ, img = crop(b, res, margin, sh)
    o = obb(p)
    inner = mask_of(p, mn, w, h, res, -max(1, int(0.5 / res)))
    roofm = mask_of(p, mn, w, h, res, int(1.0 / res))
    shape = None
    if o is not None and inner.sum() > 40 and o['hw'] > 1.5:
        scores, U, V = roof_shape(img, inner, XX, ZZ, o)
        order = sorted(scores.items(), key=lambda kv: -kv[1])
        (m1, s1), (m2, s2) = order[0], order[1]
        # hip vs capanna: il padiglione ha più falde, deve vincere con margine
        if m1 == 'h' and scores['h'] - max(scores['g'], scores['G']) < 0.06:
            m1, s1 = ('g', scores['g']) if scores['g'] >= scores['G'] else ('G', scores['G'])
        rgb = img[inner]
        sat = (rgb.max(1) - rgb.min(1)).mean()
        if s1 >= 0.18:
            shape = m1
        elif max(scores.values()) < 0.04 and sat < 22 and (area > 250 or b['k'] in ('industrial', 'commercial', 'apartments', 'garage', 'school', 'public', 'sport')):
            shape = 'f'
        # togli l'ombreggiatura delle falde: ogni falda alla luminosità media del tetto
        if shape in ('g', 'G', 'h') or (shape is None and b.get('r') in ('g', 'h')):
            mdl = shape or b['r']
            f, _, _ = facets(mdl, U, V, o)
            Lall = lum(img)
            ref = Lall[inner].mean()
            for k in np.unique(f[inner]):
                sel = inner & (f == k)
                if sel.sum() < 10:
                    continue
                g = np.clip(ref / (Lall[sel].mean() + 1e-3), 0.65, 1.6)
                fm = roofm & (f == k)
                img[fm] = np.clip(img[fm] * g, 0, 255)
    if shape and not b.get('rT') and b['k'] not in ('tower', 'canopy', 'church', 'chapel'):
        if b.get('r') != shape:
            b['r'] = shape
        stats[shape] += 1
    else:
        stats['keep'] += 1
    med = np.median(img[inner] if inner.sum() > 10 else img.reshape(-1, 3), 0)
    b['rc'] = '#%02x%02x%02x' % tuple(int(v) for v in med)
    # leggera correzione della foschia aerea: contrasto e saturazione
    m = img.mean(axis=2, keepdims=True)
    img = (img - 14.0) * 1.1
    img = m * 1.1 - 15.4 + (img - (m * 1.1 - 15.4)) * 1.18
    items.append((i, w, h, mn, res, np.clip(img, 0, 255).astype(np.uint8)))
    if n % 500 == 0:
        print('tetti', n, '/', len(jobs), stats, flush=True)
print('forme dalla foto', stats)
json.dump(SHIFTS, open(SHIFTS_F, 'w'))

# ---------------------------------------------------------------- 4. atlante (scaffali)
os.makedirs(OUTD, exist_ok=True)
for f in glob.glob(os.path.join(OUTD, 'roofs-*.jpg')):
    os.remove(f)
items.sort(key=lambda t: -t[2])
layers = []
cur = None
x = y = rowh = 0
for (i, w, h, mn, res, img) in items:
    W, H = w + 2 * PAD, h + 2 * PAD
    if W > ATLAS or H > ATLAS:
        # troppo grande: riduci (capannoni enormi)
        f = min((ATLAS - 2 * PAD) / w, (ATLAS - 2 * PAD) / h)
        img = np.asarray(Image.fromarray(img).resize((int(w * f), int(h * f)), Image.LANCZOS))
        res = res / f; h, w = img.shape[:2]; W, H = w + 2 * PAD, h + 2 * PAD
    if cur is None or x + W > ATLAS:
        x = 0; y += rowh; rowh = 0
    if cur is None or y + H > ATLAS:
        cur = np.zeros((ATLAS, ATLAS, 3), np.uint8); layers.append(cur); x = y = rowh = 0
    tile = np.pad(img, ((PAD, PAD), (PAD, PAD), (0, 0)), mode='edge')
    cur[y:y + H, x:x + W] = tile
    B[i]['or'] = [len(layers) - 1, x + PAD, y + PAD, round(float(mn[0]), 2), round(float(mn[1]), 2), round(res, 4)]
    x += W; rowh = max(rowh, H)
for k, L in enumerate(layers):
    Image.fromarray(L).save(os.path.join(OUTD, f'roofs-{k}.jpg'), quality=84, optimize=True, progressive=False)
d['roofAtlas'] = {'n': len(layers), 'size': ATLAS, 'src': 'Ortofoto AGEA 2024 – Regione del Veneto (IODL 2.0)'}
d['stats']['roofsFromOrtho'] = len(items)
d['stats']['roofShapeFromOrtho'] = {k: v for k, v in stats.items() if k != 'keep'}
d['stats']['sunDir'] = [round(float(sun[0]), 3), round(float(sun[1]), 3)]
with open(WORLD, 'w') as fh:
    json.dump(d, fh, separators=(',', ':'))
print('atlante', len(layers), 'strati;', sum(os.path.getsize(f) for f in glob.glob(os.path.join(OUTD, '*.jpg'))) // 1024, 'KB')
