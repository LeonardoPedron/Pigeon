#!/usr/bin/env python3
"""Colore reale delle facciate dalle foto stradali di Mapillary (licenza CC-BY-SA 4.0).

Pensato per girare in una GitHub Action (.github/workflows/mapillary.yml), con la chiave
nell'ambiente MAPILLARY_TOKEN (token "client" da https://www.mapillary.com/dashboard/developers).

1. cerca tutte le foto Mapillary attorno agli edifici del comune (API Graph, a riquadri);
2. per ogni facciata sceglie le foto che la inquadrano meglio: tra 5 e 35 m, quasi frontali,
   dentro il campo visivo e senza altri edifici in mezzo;
3. proietta una griglia di punti della facciata nella foto (posizione e direzione della foto
   ricostruite da Mapillary, fotocamera a 1,8 m dal suolo) e prende il colore dominante
   dell'intonaco, scartando cielo, vegetazione, finestre e ombre profonde;
4. scrive data/facades.json: { chiave edificio: {c: '#rrggbb', n: campioni, img: [id foto]} }
   e alcune immagini di controllo in tests/mapillary-debug/.

Le chiavi degli edifici sono '%.1f,%.1f,%d' % (primo x, primo z, lunghezza di p), come in
build-roofs.py; apply-facades.py le copia in world.json (campo b.c, colore del muro).
"""
import json, math, os, sys, time, io, urllib.request, urllib.parse, concurrent.futures as cf
from collections import defaultdict
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOKEN = os.environ.get('MAPILLARY_TOKEN', '').strip()
RAW = os.path.join(ROOT, 'data/raw/mapillary')
DBG = os.path.join(ROOT, 'tests/mapillary-debug')
OUT = os.path.join(ROOT, 'data/facades.json')
os.makedirs(RAW, exist_ok=True)
os.makedirs(DBG, exist_ok=True)
LOG = open(os.path.join(DBG, 'log.txt'), 'w')


def log(*a):
    s = ' '.join(str(x) for x in a)
    print(s, flush=True)
    LOG.write(s + '\n'); LOG.flush()


if not TOKEN:
    log('ERRORE: manca MAPILLARY_TOKEN')
    sys.exit(1)

d = json.load(open(os.path.join(ROOT, 'data/world.json')))
O = d['origin']
lat0, lon0, KLAT, KLON = O['lat'], O['lon'], O['klat'], O['klon']
H = d['height']
hraw = np.fromfile(os.path.join(ROOT, 'data/height.bin'), dtype='<i2').astype(np.float32) * H['scale']
HM = hraw.reshape(H['h'], H['w'])


def height_at(x, z):
    fx = (x - H['x0']) / H['res']; fz = (z - H['z0']) / H['res']
    i = min(max(int(math.floor(fx)), 0), H['w'] - 2); j = min(max(int(math.floor(fz)), 0), H['h'] - 2)
    u = min(max(fx - i, 0), 1); v = min(max(fz - j, 0), 1)
    h00, h10, h01, h11 = HM[j, i], HM[j, i + 1], HM[j + 1, i], HM[j + 1, i + 1]
    if u + v <= 1:
        return float(h00 + (h10 - h00) * u + (h01 - h00) * v)
    return float(h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v))


def to_xz(lon, lat):
    return (lon - lon0) * KLON, -(lat - lat0) * KLAT


def to_ll(x, z):
    return lon0 + x / KLON, lat0 - z / KLAT


# ---------------------------------------------------------------- edifici e facciate
WALL_KINDS = {'house', 'villa', 'apartments', 'farm', 'commercial', 'public', 'school', 'church', 'chapel',
              'barchessa', 'castle', 'industrial', 'barn', 'tower'}
B = d['buildings']
bld = []
EG = defaultdict(list)  # griglia 20 m -> segmenti dei muri (per le occlusioni)
EC = 20.0
for bi, b in enumerate(B):
    p = np.array(b['p'], dtype=np.float64).reshape(-1, 2)
    if len(p) < 3:
        continue
    gs = [height_at(x, z) for x, z in p]
    ground = min(gs) if max(gs) - min(gs) < 3 else (min(gs) + max(gs)) / 2
    area2 = float(np.dot(p[:, 0], np.roll(p[:, 1], -1)) - np.dot(p[:, 1], np.roll(p[:, 0], -1)))
    rec = dict(i=bi, p=p, ground=ground, eave=ground + b['h'], ccw=area2 > 0, k=b['k'],
               key='%.1f,%.1f,%d' % (b['p'][0], b['p'][1], len(b['p'])))
    bld.append(rec)
    for a, c in zip(p, np.roll(p, -1, 0)):
        for gx in range(int(math.floor(min(a[0], c[0]) / EC)), int(math.floor(max(a[0], c[0]) / EC)) + 1):
            for gz in range(int(math.floor(min(a[1], c[1]) / EC)), int(math.floor(max(a[1], c[1]) / EC)) + 1):
                EG[(gx, gz)].append((a[0], a[1], c[0], c[1], bi))


def seg_hit(ax, az, bx, bz, cx, cz, dx, dz):
    r = (bx - ax, bz - az); s = (dx - cx, dz - cz)
    den = r[0] * s[1] - r[1] * s[0]
    if abs(den) < 1e-9:
        return False
    t = ((cx - ax) * s[1] - (cz - az) * s[0]) / den
    u = ((cx - ax) * r[1] - (cz - az) * r[0]) / den
    return 0.02 < t < 0.98 and 0 <= u <= 1


def occluded(cam, pt, self_i):
    """True se un altro edificio (o il retro dello stesso) taglia il raggio camera -> punto"""
    ax, az = cam; bx, bz = pt
    n = int(math.hypot(bx - ax, bz - az) / (EC / 2)) + 1
    seen = set()
    for k in range(n + 1):
        t = k / n
        cell = (int(math.floor((ax + (bx - ax) * t) / EC)), int(math.floor((az + (bz - az) * t) / EC)))
        for s in EG.get(cell, ()):
            if id(s) in seen:
                continue
            seen.add(id(s))
            if seg_hit(ax, az, bx, bz, s[0], s[1], s[2], s[3]):
                if s[4] != self_i:
                    return True
                # stesso edificio: il punto di arrivo è sul muro, l'intersezione vale solo se prima
                mx, mz = (s[0] + s[2]) / 2, (s[1] + s[3]) / 2
                if math.hypot(mx - bx, mz - bz) > 0.6 and math.hypot(s[0] - bx, s[1] - bz) > 0.3 and math.hypot(s[2] - bx, s[3] - bz) > 0.3:
                    return True
    return False


# ---------------------------------------------------------------- 1. ricerca delle foto
def api(url, params=None, tries=6):
    q = url + ('?' + urllib.parse.urlencode(params) if params else '')
    for k in range(tries):
        try:
            req = urllib.request.Request(q, headers={'Authorization': 'OAuth ' + TOKEN, 'User-Agent': 'rovolon-game-builder'})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            body = e.read()[:300]
            log('HTTP', e.code, body)
            if e.code in (400, 401, 403):
                raise
        except Exception as e:  # rete
            log('retry', type(e).__name__, str(e)[:200])
        time.sleep(2 * (k + 1))
    raise RuntimeError('API non raggiungibile: ' + url)


FIELDS = 'id,computed_geometry,geometry,computed_compass_angle,compass_angle,camera_type,camera_parameters,captured_at,width,height,thumb_1024_url'
IMG_F = os.path.join(RAW, 'images.json')
if os.path.exists(IMG_F):
    imgs = json.load(open(IMG_F))
else:
    xs = np.concatenate([r['p'][:, 0] for r in bld]); zs = np.concatenate([r['p'][:, 1] for r in bld])
    occ = set()
    STEP = 0.004  # gradi: riquadri di ~310 x 440 m
    for x, z in zip(xs, zs):
        lo, la = to_ll(x, z)
        occ.add((math.floor(lo / STEP), math.floor(la / STEP)))
    log('riquadri da interrogare', len(occ))
    imgs = {}

    def search(w, s, e, n, depth=0):
        res = api('https://graph.mapillary.com/images', {'fields': FIELDS, 'bbox': '%.6f,%.6f,%.6f,%.6f' % (w, s, e, n), 'limit': 2000})
        data = res.get('data', [])
        if len(data) >= 2000 and depth < 4:
            mx, my = (w + e) / 2, (s + n) / 2
            for a in ((w, s, mx, my), (mx, s, e, my), (w, my, mx, n), (mx, my, e, n)):
                search(*a, depth=depth + 1)
            return
        for im in data:
            imgs[im['id']] = im

    for k, (cx, cy) in enumerate(sorted(occ)):
        search(cx * STEP, cy * STEP, (cx + 1) * STEP, (cy + 1) * STEP)
        if k % 20 == 0:
            log('ricerca', k, '/', len(occ), 'foto', len(imgs))
    json.dump(imgs, open(IMG_F, 'w'))
log('foto Mapillary nel comune:', len(imgs))

# pose delle foto in coordinate di gioco
cams = []
for im in imgs.values():
    g = im.get('computed_geometry') or im.get('geometry')
    ang = im.get('computed_compass_angle', im.get('compass_angle'))
    if not g or ang is None:
        continue
    ct = im.get('camera_type') or 'perspective'
    if ct not in ('perspective', 'spherical', 'equirectangular'):
        continue
    x, z = to_xz(*g['coordinates'])
    cp = im.get('camera_parameters') or [0.8]
    cams.append(dict(id=im['id'], x=x, z=z, y=height_at(x, z) + 1.8, h=math.radians(ang), sph=ct != 'perspective',
                     f=float(cp[0]) if cp and cp[0] else 0.8, url=im.get('thumb_1024_url'),
                     year=time.gmtime(im['captured_at'] / 1000).tm_year if im.get('captured_at') else 2015))
log('foto con posizione e direzione utilizzabili:', len(cams))
CG = defaultdict(list)
for ci, c in enumerate(cams):
    CG[(int(c['x'] // 40), int(c['z'] // 40))].append(ci)


def project(c, X, Y, Z, W, Hh):
    """punto mondo -> pixel nella miniatura (W x Hh); None se dietro/fuori"""
    de, dn, du = X - c['x'], -(Z - c['z']), Y - c['y']
    sh, ch = math.sin(c['h']), math.cos(c['h'])
    right = de * ch - dn * sh
    fwd = de * sh + dn * ch
    if c['sph']:
        lon = math.atan2(right, fwd); lat = math.atan2(du, math.hypot(right, fwd))
        return W * (0.5 + lon / (2 * math.pi)), Hh * (0.5 - lat / math.pi)
    if fwd < 1:
        return None
    m = max(W, Hh)
    u = W / 2 + c['f'] * m * right / fwd
    v = Hh / 2 - c['f'] * m * du / fwd
    if not (0.02 * W < u < 0.98 * W and 0.02 * Hh < v < 0.98 * Hh):
        return None
    return u, v


# ---------------------------------------------------------------- 2. scelta delle foto per facciata
tasks = defaultdict(list)  # id foto -> [(rec, edge a, edge b, normale, score)]
per_b = defaultdict(list)
for r in bld:
    if r['k'] not in WALL_KINDS:
        continue
    p = r['p']
    for a, c in zip(p, np.roll(p, -1, 0)):
        ex, ez = c - a; L = math.hypot(ex, ez)
        if L < 3:
            continue
        nx, nz = (ez / L, -ex / L) if r['ccw'] else (-ez / L, ex / L)
        # normale esterna: in coordinate (x, z) con z verso sud l'anello antiorario ha l'esterno a destra
        mx, mz = (a[0] + c[0]) / 2, (a[1] + c[1]) / 2
        best = []
        for gx in range(int((mx - 35) // 40), int((mx + 35) // 40) + 1):
            for gz in range(int((mz - 35) // 40), int((mz + 35) // 40) + 1):
                for ci in CG.get((gx, gz), ()):
                    cm = cams[ci]
                    vx, vz = cm['x'] - mx, cm['z'] - mz
                    dist = math.hypot(vx, vz)
                    if not 5 < dist < 35:
                        continue
                    cosang = (vx * nx + vz * nz) / dist
                    if cosang < 0.45:
                        continue
                    if project(cm, mx, (r['ground'] + min(r['eave'], r['ground'] + 6)) / 2 + 0.5, mz, 1024, 768) is None:
                        continue
                    sc = cosang * min(1.0, L / dist) / (1 + abs(dist - 14) / 14) * (1 + 0.05 * max(0, cm['year'] - 2015))
                    best.append((sc, ci))
        best.sort(reverse=True)
        n = 0
        for sc, ci in best:
            cm = cams[ci]
            if occluded((cm['x'], cm['z']), (mx + nx * 0.05, mz + nz * 0.05), r['i']):
                continue
            per_b[r['i']].append((sc, ci, (a, c, (nx, nz))))
            n += 1
            if n >= 2:
                break
# al massimo 3 foto per edificio, le migliori
for bi, lst in per_b.items():
    lst.sort(key=lambda t: -t[0])
    used = set()
    for sc, ci, edge in lst:
        if ci in used or len(used) >= 3:
            continue
        used.add(ci)
        tasks[ci].append((bi, edge, sc))
log('edifici con almeno una foto:', len(per_b), 'foto da scaricare:', len(tasks))


# ---------------------------------------------------------------- 3. colore dell'intonaco
def kmeans(X, k=3, it=12):
    rng = np.random.default_rng(0)
    C = X[rng.choice(len(X), k, replace=False)]
    for _ in range(it):
        lab = np.argmin(((X[:, None] - C[None]) ** 2).sum(-1), 1)
        for j in range(k):
            if (lab == j).any():
                C[j] = X[lab == j].mean(0)
    return lab, C


recs = {r['i']: r for r in bld}
results = defaultdict(list)
debug_left = 40


def fetch_img(ci):
    cm = cams[ci]
    if not cm['url']:
        return ci, None
    f = os.path.join(RAW, cm['id'] + '.jpg')
    if os.path.exists(f):
        return ci, f
    for k in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(cm['url'], headers={'User-Agent': 'rovolon-game-builder'}), timeout=60) as r:
                open(f, 'wb').write(r.read())
            return ci, f
        except Exception as e:
            time.sleep(2 * (k + 1))
    return ci, None


def analyse(ci, f):
    global debug_left
    cm = cams[ci]
    im = Image.open(f).convert('RGB')
    W, Hh = im.size
    A = np.asarray(im).astype(np.float32)
    dbg = None
    for bi, (a, c, (nx, nz)), sc in tasks[ci]:
        r = recs[bi]
        top = min(r['eave'] - 0.4, r['ground'] + 7)
        if top < r['ground'] + 1.6:
            top = r['ground'] + 1.6
        pts = []
        for t in np.linspace(0.12, 0.88, 14):
            X = a[0] + (c[0] - a[0]) * t + nx * 0.05
            Z = a[1] + (c[1] - a[1]) * t + nz * 0.05
            if occluded((cm['x'], cm['z']), (X, Z), bi):
                continue
            for Y in np.linspace(r['ground'] + 0.9, top, 9):
                q = project(cm, X, Y, Z, W, Hh)
                if q:
                    pts.append(q)
        if len(pts) < 25:
            continue
        P = np.array(pts)
        px = np.clip(P[:, 0].astype(int), 0, W - 1); py = np.clip(P[:, 1].astype(int), 0, Hh - 1)
        # media 3x3 attorno a ogni punto
        rgb = np.zeros((len(P), 3), np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                rgb += A[np.clip(py + dy, 0, Hh - 1), np.clip(px + dx, 0, W - 1)]
        rgb /= 9
        R, G, Bc = rgb[:, 0], rgb[:, 1], rgb[:, 2]
        lum = 0.299 * R + 0.587 * G + 0.114 * Bc
        mx_, mn_ = rgb.max(1), rgb.min(1)
        sat = (mx_ - mn_) / (mx_ + 1)
        keep = (lum > 55) & ~((Bc > R + 18) & (Bc > G + 4) & (lum > 140))  # niente finestre scure né cielo
        keep &= ~((G > R + 6) & (G > Bc + 6))  # niente vegetazione
        keep &= sat < 0.6
        if keep.sum() < 0.3 * len(P) or keep.sum() < 15:
            continue
        X = rgb[keep]
        lab, C = kmeans(X, 3 if len(X) > 40 else 2)
        cnt = np.bincount(lab, minlength=len(C))
        j = int(np.argmax(cnt))
        if cnt[j] < 0.35 * len(X):
            continue
        col = np.median(X[lab == j], 0)
        results[bi].append((sc * cnt[j] / len(P), col.tolist(), cm['id'], int(cnt[j])))
        if debug_left > 0:
            if dbg is None:
                dbg = im.copy(); dr = ImageDraw.Draw(dbg)
            for (u, v), kk in zip(P, keep):
                dr.ellipse((u - 2, v - 2, u + 2, v + 2), outline=(0, 255, 0) if kk else (255, 0, 0))
            dr.rectangle((5, 5, 60, 40), fill=tuple(int(x) for x in col))
    if dbg is not None and debug_left > 0:
        debug_left -= 1
        dbg.thumbnail((640, 640))
        dbg.save(os.path.join(DBG, 'img-%s.jpg' % cm['id']), quality=70)


order = sorted(tasks, key=lambda ci: -len(tasks[ci]))
done = 0
with cf.ThreadPoolExecutor(8) as ex:
    for ci, f in ex.map(fetch_img, order):
        done += 1
        if f:
            try:
                analyse(ci, f)
            except Exception as e:
                log('errore analisi', cams[ci]['id'], type(e).__name__, e)
        if done % 200 == 0:
            log('foto analizzate', done, '/', len(order), 'edifici con colore', len(results))


# ---------------------------------------------------------------- 4. colore finale per edificio
def finish(col):
    """normalizza l'esposizione: tinta e saturazione dalla foto, luminosità da intonaco al sole"""
    r, g, b = [x / 255 for x in col]
    mx_, mn_ = max(r, g, b), min(r, g, b)
    v = mx_; s = 0 if mx_ == 0 else (mx_ - mn_) / mx_
    if mx_ == mn_:
        h = 0
    elif mx_ == r:
        h = ((g - b) / (mx_ - mn_)) % 6
    elif mx_ == g:
        h = (b - r) / (mx_ - mn_) + 2
    else:
        h = (r - g) / (mx_ - mn_) + 4
    v = min(0.93, max(0.62, v * 1.12))
    s = min(s, 0.5)
    c = v * s; x = c * (1 - abs(h % 2 - 1)); m = v - c
    rr, gg, bb = [(c, x, 0), (x, c, 0), (0, c, x), (0, x, c), (x, 0, c), (c, 0, x)][int(h) % 6]
    return '#%02x%02x%02x' % tuple(int(round((t + m) * 255)) for t in (rr, gg, bb))


out = {}
for bi, lst in results.items():
    w = np.array([t[0] for t in lst]); C = np.array([t[1] for t in lst])
    # mediana pesata per canale
    col = []
    for ch in range(3):
        o = np.argsort(C[:, ch]); cw = np.cumsum(w[o])
        col.append(float(C[o, ch][np.searchsorted(cw, cw[-1] / 2)]))
    out[recs[bi]['key']] = {'c': finish(col), 'raw': '#%02x%02x%02x' % tuple(int(x) for x in col),
                            'n': int(sum(t[3] for t in lst)), 'img': sorted({t[2] for t in lst})}
json.dump({'source': 'Mapillary (CC-BY-SA 4.0), elaborato da scripts/fetch-mapillary.py',
           'generated': time.strftime('%Y-%m-%d'), 'images': len(imgs), 'buildings': out},
          open(OUT, 'w'), separators=(',', ':'))
log('FATTO: edifici con colore reale della facciata', len(out), 'su', len(bld))
