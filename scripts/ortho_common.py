# Accesso all'ortofoto AGEA 2024 scaricata da fetch-ortho.mjs, in coordinate del mondo di gioco (m).
import json, os
from collections import OrderedDict
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ODIR = os.path.join(ROOT, 'data/raw/ortho')


class Ortho:
    def __init__(self, origin, cache=28):
        self.g = json.load(open(os.path.join(ODIR, 'grid.json')))
        self.lat0, self.lon0, self.klat, self.klon = origin['lat'], origin['lon'], origin['klat'], origin['klon']
        self.cache = OrderedDict()
        self.max = cache

    def tile(self, c, r):
        k = (c, r)
        if k in self.cache:
            self.cache.move_to_end(k)
            return self.cache[k]
        f = os.path.join(ODIR, f'{c}_{r}.jpg')
        a = np.asarray(Image.open(f).convert('RGB')) if os.path.exists(f) else None
        self.cache[k] = a
        if len(self.cache) > self.max:
            self.cache.popitem(last=False)
        return a

    def to_pix(self, X, Z):
        """coordinate mondo -> (colonna, riga) in pixel globali della griglia (riga 0 = nord della riga di tessere 0)"""
        g = self.g
        lon = self.lon0 + X / self.klon
        lat = self.lat0 - Z / self.klat
        fx = (lon - g['w']) / g['dlon'] * g['px'] - 0.5
        fy = (lat - g['s']) / g['dlat'] * g['px']  # cresce verso nord
        return fx, fy

    def sample(self, X, Z):
        """campiona RGB (float32 0..255) con interpolazione bilineare nei punti X, Z (array della stessa forma)"""
        g = self.g
        P = g['px']
        fx, fyn = self.to_pix(np.asarray(X, np.float64), np.asarray(Z, np.float64))
        # riga immagine: dentro la tessera r la riga 0 è a nord
        c0, c1 = int(np.floor(fx.min() / P)), int(np.floor((fx.max() + 1) / P))
        r0, r1 = int(np.floor((fyn.min() - 1) / P)), int(np.floor(fyn.max() / P))
        W, H = (c1 - c0 + 1) * P, (r1 - r0 + 1) * P
        mos = np.zeros((H, W, 3), np.uint8)
        for c in range(c0, c1 + 1):
            for r in range(r0, r1 + 1):
                t = self.tile(c, r)
                if t is None:
                    continue
                y = (r1 - r) * P
                x = (c - c0) * P
                mos[y:y + P, x:x + P] = t
        mx = fx - c0 * P
        my = (r1 + 1) * P - fyn - 0.5
        mx = np.clip(mx, 0, W - 1.001)
        my = np.clip(my, 0, H - 1.001)
        x0 = np.floor(mx).astype(np.int64); y0 = np.floor(my).astype(np.int64)
        ax = (mx - x0)[..., None]; ay = (my - y0)[..., None]
        m = mos.astype(np.float32)
        v = (m[y0, x0] * (1 - ax) * (1 - ay) + m[y0, x0 + 1] * ax * (1 - ay)
             + m[y0 + 1, x0] * (1 - ax) * ay + m[y0 + 1, x0 + 1] * ax * ay)
        return v
