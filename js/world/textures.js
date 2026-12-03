// Texture procedurali (canvas): facciate con finestre e scuri veneti, coppi, terreno/mappa.
import * as THREE from 'three';
import { mulberry32 } from './data.js';

export const LAND_COLORS = {
  base: '#9daa60', farmland: '#a9b46a', grass: '#8db35b', forest: '#4b7536', scrub: '#6c8b44', vineyard: '#93a253',
  orchard: '#87a553', residential: '#aaa78a', industrial: '#a6a39a', cemetery: '#98a888', paved: '#b9b3a6',
  pitch: '#6aa548', water: '#5b8db3', rock: '#a29a8a', farmyard: '#b0a77e',
  forestN: '#3b6233', forestM: '#436b34', olive: '#9aa369', plaza: '#b7aa98', parking: '#8d8c88',
};
export const CLASS_ID = { base: 0, farmland: 1, grass: 2, forest: 3, scrub: 4, vineyard: 5, orchard: 6, residential: 7, industrial: 8, cemetery: 9, paved: 10, pitch: 11, water: 12, rock: 13, farmyard: 14, forestN: 15, forestM: 16, olive: 17, road: 20, building: 21 };
// classe dell'area: boschi di conifere/misti, oliveti, piazze
export function areaKey(a) {
  if (a.c === 'forest' && a.lt === 'n') return 'forestN';
  if (a.c === 'forest' && a.lt === 'm') return 'forestM';
  if (a.c === 'orchard' && a.tr === 'olive') return 'olive';
  return a.c;
}
const ROAD_COLORS = { primary: '#595a5e', secondary: '#5d5e62', tertiary: '#626366', residential: '#68696b', unclassified: '#6c6b69', living_street: '#707070', service: '#76746f', pedestrian: '#a49f94', track: '#a88f6c', path: '#b9a682', footway: '#b5aa94', cycleway: '#8f7f70', steps: '#a0a0a0', bridleway: '#a88f6c', trunk: '#555', motorway: '#555' };
export const ROAD_WIDTH = { motorway: 10, trunk: 8, primary: 7, secondary: 6.5, tertiary: 6, residential: 5, unclassified: 4.5, living_street: 4.5, service: 3.5, track: 3, pedestrian: 4, footway: 1.6, path: 1.4, cycleway: 2, steps: 1.6, bridleway: 1.6 };
export const ROAD_COLOR = ROAD_COLORS;

export function longestEdgeAngle(p) {
  let best = 0, ang = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    const dx = p[j] - p[i], dz = p[j + 1] - p[i + 1], L = Math.hypot(dx, dz);
    if (L > best) { best = L; ang = Math.atan2(dz, dx); }
  }
  return ang;
}
const SURFACE_COLORS = { asphalt: null, paved: null, concrete: '#8a8a86', unpaved: '#a08a68', ground: '#9c8460', dirt: '#957a55', gravel: '#b7ab92', fine_gravel: '#bdb197', compacted: '#ad9f82', paving_stones: '#8f8578', sett: '#7f766b', cobblestone: '#7f766b', grass: '#7f9c55', sand: '#cdbb8e' };
export function roadColor(r) { return (r.s && SURFACE_COLORS[r.s]) || ROAD_COLORS[r.t] || '#666'; }

function shade(hex, f) {
  const c = new THREE.Color(hex);
  c.multiplyScalar(f);
  return '#' + c.getHexString();
}

// Rasterizza aree, acqua, strade ed edifici su un canvas che fa da texture al terreno e da base per le mappe.
export function buildLandCanvas(world, size) {
  const t = world.terrain;
  const W = t.x1 - t.x0, H = t.z1 - t.z0;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  const sx = size / W, sz = size / H;
  const tx = (x) => (x - t.x0) * sx, tz = (z) => (z - t.z0) * sz;
  const poly = (ctx, p) => {
    ctx.moveTo(tx(p[0]), tz(p[1]));
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(tx(p[i]), tz(p[i + 1]));
    ctx.closePath();
  };
  // classi a bassa risoluzione per la vegetazione
  const CS = 2048;
  const cc = document.createElement('canvas');
  cc.width = cc.height = CS;
  const cg = cc.getContext('2d', { willReadFrequently: true });
  cg.imageSmoothingEnabled = false;
  const csx = CS / W, csz = CS / H;
  const ctx2 = (x) => (x - t.x0) * csx, ctz2 = (z) => (z - t.z0) * csz;
  const cpoly = (p) => {
    cg.moveTo(ctx2(p[0]), ctz2(p[1]));
    for (let i = 2; i < p.length; i += 2) cg.lineTo(ctx2(p[i]), ctz2(p[i + 1]));
    cg.closePath();
  };
  const classColor = (id) => `rgb(${id},0,0)`;

  const rnd = mulberry32(12345);
  g.fillStyle = LAND_COLORS.base;
  g.fillRect(0, 0, size, size);
  // patchwork di campi fuori dai dati (colline e pianura generica)
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * size, y = rnd() * size, w = (20 + rnd() * 60) * sx * 2, h = (20 + rnd() * 80) * sz * 2;
    g.fillStyle = shade(LAND_COLORS.base, 0.92 + rnd() * 0.16);
    g.fillRect(x, y, w, h);
  }
  cg.fillStyle = classColor(0);
  cg.fillRect(0, 0, CS, CS);

  for (let k = 0; k < world.areas.length; k++) {
    const a = world.areas[k];
    const ak = areaKey(a);
    let col = LAND_COLORS[a.pz ? 'plaza' : a.pk ? 'parking' : ak] || LAND_COLORS.base;
    const r = mulberry32(k * 7919 + 3)();
    if (a.c === 'farmland') col = ['#b9b56c', '#a7b763', '#c2b47a', '#9db35e', '#b0a85e', '#c9c08a'][Math.floor(r * 6)];
    else col = shade(col, 0.93 + r * 0.12);
    g.beginPath();
    poly(g, a.p);
    if (a.h) for (const h of a.h) poly(g, h);
    g.fillStyle = col;
    g.fill('evenodd');
    if (a.pz || a.c === 'paved') {
      // piazze: lastre in pietra (masegni/porfido) a filari; parcheggi: stalli
      g.save();
      g.clip('evenodd');
      const ang = longestEdgeAngle(a.p);
      let mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9;
      for (let i = 0; i < a.p.length; i += 2) {
        mnx = Math.min(mnx, tx(a.p[i])); mxx = Math.max(mxx, tx(a.p[i]));
        mnz = Math.min(mnz, tz(a.p[i + 1])); mxz = Math.max(mxz, tz(a.p[i + 1]));
      }
      const cx = (mnx + mxx) / 2, cz = (mnz + mxz) / 2, R = Math.hypot(mxx - mnx, mxz - mnz) / 2 + 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const step = (a.pz ? 1.2 : 2.5) * sx;
      if (step > 1.5) {
        g.strokeStyle = a.pz ? 'rgba(90,80,70,.35)' : 'rgba(255,255,255,.55)';
        g.lineWidth = Math.max(0.6, (a.pz ? 0.08 : 0.12) * sx);
        g.beginPath();
        for (let d = -R; d <= R; d += step) {
          g.moveTo(cx + ca * -R - sa * d, cz + sa * -R + ca * d);
          g.lineTo(cx + ca * R - sa * d, cz + sa * R + ca * d);
          if (a.pz) { g.moveTo(cx - sa * -R + ca * d, cz + ca * -R + sa * d); g.lineTo(cx - sa * R + ca * d, cz + ca * R + sa * d); }
        }
        g.stroke();
      }
      g.restore();
    }
    if (a.c === 'vineyard' || a.c === 'orchard') {
      g.save();
      g.clip('evenodd');
      g.strokeStyle = shade(col, 0.75);
      g.lineWidth = Math.max(1, 0.9 * sx);
      g.beginPath();
      const ang = longestEdgeAngle(a.p);
      const step = (a.c === 'vineyard' ? 2.6 : 5) * sx;
      let mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9;
      for (let i = 0; i < a.p.length; i += 2) {
        mnx = Math.min(mnx, tx(a.p[i])); mxx = Math.max(mxx, tx(a.p[i]));
        mnz = Math.min(mnz, tz(a.p[i + 1])); mxz = Math.max(mxz, tz(a.p[i + 1]));
      }
      const cx = (mnx + mxx) / 2, cz = (mnz + mxz) / 2, R = Math.hypot(mxx - mnx, mxz - mnz) / 2 + 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      for (let d = -R; d <= R; d += Math.max(step, 1.2)) {
        g.moveTo(cx + ca * -R - sa * d, cz + sa * -R + ca * d);
        g.lineTo(cx + ca * R - sa * d, cz + sa * R + ca * d);
      }
      g.stroke();
      g.restore();
    }
    cg.beginPath();
    cpoly(a.p);
    if (a.h) for (const h of a.h) cpoly(h);
    cg.fillStyle = classColor(CLASS_ID[ak] ?? 0);
    cg.fill('evenodd');
  }
  // corsi d'acqua
  g.lineCap = cg.lineCap = 'round';
  g.lineJoin = cg.lineJoin = 'round';
  for (const w of world.waterways) {
    const wd = { river: 12, canal: 6, stream: 3, ditch: 1.6, drain: 1.6 }[w.t] || 2;
    g.strokeStyle = LAND_COLORS.water;
    g.lineWidth = Math.max(1, wd * sx);
    g.beginPath();
    g.moveTo(tx(w.p[0]), tz(w.p[1]));
    for (let i = 2; i < w.p.length; i += 2) g.lineTo(tx(w.p[i]), tz(w.p[i + 1]));
    g.stroke();
  }
  // strade (dalla più piccola alla più grande)
  const order = ['path', 'footway', 'cycleway', 'steps', 'bridleway', 'track', 'service', 'living_street', 'unclassified', 'residential', 'pedestrian', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];
  const sorted = world.roads.filter((r) => !r.tu).sort((a, b) => order.indexOf(a.t) - order.indexOf(b.t));
  const N = world.roadNodes;
  for (const r of sorted) {
    const wd = r.w || ROAD_WIDTH[r.t] || 3;
    g.strokeStyle = roadColor(r);
    g.lineWidth = Math.max(1, wd * sx);
    g.beginPath();
    g.moveTo(tx(N[r.i[0] * 2]), tz(N[r.i[0] * 2 + 1]));
    for (let k = 1; k < r.i.length; k++) g.lineTo(tx(N[r.i[k] * 2]), tz(N[r.i[k] * 2 + 1]));
    g.stroke();
    cg.strokeStyle = classColor(CLASS_ID.road);
    cg.lineWidth = Math.max(1, (wd + 1.5) * csx);
    cg.beginPath();
    cg.moveTo(ctx2(N[r.i[0] * 2]), ctz2(N[r.i[0] * 2 + 1]));
    for (let k = 1; k < r.i.length; k++) cg.lineTo(ctx2(N[r.i[k] * 2]), ctz2(N[r.i[k] * 2 + 1]));
    cg.stroke();
  }
  // impronte degli edifici (visibili da lontano)
  g.fillStyle = '#9a6248';
  g.beginPath();
  for (const b of world.buildings) poly(g, b.p);
  g.fill();
  cg.fillStyle = classColor(CLASS_ID.building);
  cg.beginPath();
  for (const b of world.buildings) cpoly(b.p);
  cg.fill();
  // espandi un poco gli edifici nella mappa classi per tenere lontani gli alberi
  cg.strokeStyle = classColor(CLASS_ID.building);
  cg.lineWidth = 2;
  cg.stroke();

  const img = cg.getImageData(0, 0, CS, CS).data;
  const classes = new Uint8Array(CS * CS);
  for (let i = 0; i < classes.length; i++) classes[i] = img[i * 4];
  cc.width = cc.height = 1; // libera memoria
  return {
    canvas: cv,
    classAt(x, z) {
      const i = Math.floor((x - t.x0) * csx), j = Math.floor((z - t.z0) * csz);
      if (i < 0 || j < 0 || i >= CS || j >= CS) return 0;
      return classes[j * CS + i];
    },
    toPx: (x, z) => [tx(x), tz(z)],
    scale: sx,
  };
}

// Facciata: 4x4 celle da 3 m. Finestre con scuri verdi/marroni, alcune finestre accese di notte (emissive).
export function facadeTextures(anisotropy) {
  const S = 512, C = 4, cs = S / C;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const ev = document.createElement('canvas');
  ev.width = ev.height = S;
  const e = ev.getContext('2d');
  const rnd = mulberry32(99);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, S, S);
  // leggera irregolarità dell'intonaco
  for (let i = 0; i < 4000; i++) {
    g.fillStyle = `rgba(0,0,0,${rnd() * 0.04})`;
    g.fillRect(rnd() * S, rnd() * S, 2 + rnd() * 6, 2 + rnd() * 6);
  }
  e.fillStyle = '#000';
  e.fillRect(0, 0, S, S);
  for (let cy = 0; cy < C; cy++) {
    for (let cx = 0; cx < C; cx++) {
      const x0 = cx * cs, y0 = cy * cs;
      const ww = cs * 0.34, wh = cs * 0.5;
      const wx = x0 + (cs - ww) / 2, wy = y0 + cs * 0.22;
      const door = cy === C - 1 && cx === 1;
      const kind = rnd();
      // davanzale
      g.fillStyle = '#d8d2c6';
      g.fillRect(wx - 4, wy + wh, ww + 8, 5);
      if (door) {
        g.fillStyle = '#5b3a24';
        g.fillRect(wx - 2, y0 + cs * 0.18, ww + 4, cs * 0.82);
        continue;
      }
      g.fillStyle = '#2b3138';
      g.fillRect(wx, wy, ww, wh);
      g.fillStyle = '#56606b';
      g.fillRect(wx + ww / 2 - 1, wy, 2, wh);
      // scuri (balconi) veneti
      const shutter = kind < 0.45 ? '#3f6b47' : kind < 0.7 ? '#6b4a2e' : kind < 0.85 ? '#7d8a8c' : null;
      if (shutter) {
        g.fillStyle = shutter;
        const open = rnd() < 0.7;
        if (open) {
          g.fillRect(wx - ww * 0.5, wy, ww * 0.46, wh);
          g.fillRect(wx + ww * 1.04, wy, ww * 0.46, wh);
        } else {
          g.fillRect(wx, wy, ww, wh);
        }
        g.fillStyle = 'rgba(0,0,0,.25)';
        for (let k = 1; k < 7; k++) {
          if (open) {
            g.fillRect(wx - ww * 0.5, wy + (wh * k) / 7, ww * 0.46, 1);
            g.fillRect(wx + ww * 1.04, wy + (wh * k) / 7, ww * 0.46, 1);
          } else g.fillRect(wx, wy + (wh * k) / 7, ww, 1);
        }
        if (!open) continue;
      }
      if (rnd() < 0.38) {
        e.fillStyle = rnd() < 0.8 ? '#ffcf7a' : '#b9d7ff';
        e.fillRect(wx, wy, ww, wh);
      }
    }
  }
  const map = new THREE.CanvasTexture(cv);
  const emap = new THREE.CanvasTexture(ev);
  for (const t of [map, emap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = anisotropy;
  }
  return { map, emap };
}

export function industrialTexture(anisotropy) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, S, S);
  for (let x = 0; x < S; x += 8) {
    g.fillStyle = 'rgba(0,0,0,.08)';
    g.fillRect(x, 0, 3, S);
  }
  g.fillStyle = 'rgba(40,60,80,.55)';
  g.fillRect(0, 30, S, 26);
  g.fillStyle = 'rgba(0,0,0,.2)';
  g.fillRect(0, 196, S, 4);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

// coppi veneti: canali e coppi sovrapposti, alcuni più scuri o con muschio
export function roofTexture(anisotropy) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const rnd = mulberry32(7);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, S, S);
  const cols = 8, rows = 8, cw = S / cols, rh = S / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw, y = r * rh;
      const b = 0.72 + rnd() * 0.28;
      // canale (sotto) in ombra
      g.fillStyle = `rgba(40,20,10,${0.32 * b})`;
      g.fillRect(x, y, cw, rh);
      // coppo convesso: gradiente orizzontale
      const grd = g.createLinearGradient(x + 3, 0, x + cw - 3, 0);
      grd.addColorStop(0, `rgba(0,0,0,${0.3 * b})`);
      grd.addColorStop(0.45, `rgba(255,240,220,${0.22 * b})`);
      grd.addColorStop(1, `rgba(0,0,0,${0.38 * b})`);
      g.fillStyle = grd;
      g.beginPath(); g.moveTo(x + 4, y + rh); g.lineTo(x + 6, y + 1); g.lineTo(x + cw - 6, y + 1); g.lineTo(x + cw - 4, y + rh); g.fill();
      // tono del singolo coppo (alcuni vecchi più scuri o rossi)
      const v = rnd();
      g.fillStyle = v < 0.12 ? 'rgba(60,30,15,.22)' : v < 0.22 ? 'rgba(255,170,120,.15)' : v < 0.27 ? 'rgba(80,90,40,.25)' : 'rgba(0,0,0,0)';
      g.fillRect(x + 5, y + 1, cw - 10, rh - 1);
      // bordo inferiore (sovrapposizione)
      g.fillStyle = 'rgba(0,0,0,.4)';
      g.fillRect(x + 4, y + rh - 3, cw - 8, 3);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

export function textTexture(text, opts = {}) {
  const cv = document.createElement('canvas');
  const fs = opts.size || 48;
  const g = cv.getContext('2d');
  g.font = `bold ${fs}px Trebuchet MS, sans-serif`;
  const w = Math.ceil(g.measureText(text).width) + fs * 0.6;
  cv.width = w;
  cv.height = Math.ceil(fs * 1.4);
  g.font = `bold ${fs}px Trebuchet MS, sans-serif`;
  g.fillStyle = opts.bg || '#1f3f8a';
  g.strokeStyle = opts.border || '#fff';
  g.lineWidth = fs * 0.08;
  const r = fs * 0.2;
  g.beginPath();
  g.roundRect(2, 2, cv.width - 4, cv.height - 4, r);
  g.fill();
  g.stroke();
  g.fillStyle = opts.color || '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, cv.width / 2, cv.height / 2 + fs * 0.04);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return { tex: t, aspect: cv.width / cv.height };
}

// ---------------------------------------------------------------------------------------------
// Atlante delle facciate: 8x6 tessere da 256 px; ogni tessera = una campata (circa 3 m) di un piano.
export const TILE = {
  winGreen: 0, winBrown: 1, winGray: 2, winPlain: 3, door: 4, shop: 5, garage: 6, plaster: 7,
  villaArch: 8, balcony: 9, brick: 10, brickArch: 11, stone: 12, stoneWin: 13, rose: 14, churchDoor: 15,
  panel: 16, panelBand: 17, sectional: 18, metal: 19, wood: 20, glass: 21, schoolBand: 22, belfry: 23,
  winGreenD: 24, winBrownD: 25, winGrayD: 26, winPlainD: 27, villaArchD: 28, balconyD: 29, brickWin: 30, stoneRuin: 31,
  villaPortal: 32, villaWin: 33, villaWinD: 34, serliana: 35, shopGlass: 36, shopOld: 37, portico: 38, closed: 39,
  small: 40, garageWood: 41, pilaster: 42, attic: 43, rustic: 44, rusticWin: 45, granary: 46, doorGlass: 47,
};
export const ATLAS_COLS = 8, ATLAS_ROWS = 6;
export function tileUV(t) {
  const c = t % ATLAS_COLS, r = Math.floor(t / ATLAS_COLS);
  const pad = 3 / 256;
  return [(c + pad) / ATLAS_COLS, 1 - (r + 1 - pad) / ATLAS_ROWS, (c + 1 - pad) / ATLAS_COLS, 1 - (r + pad) / ATLAS_ROWS];
}

export function facadeAtlas(anisotropy) {
  const T = 256, W = T * ATLAS_COLS, H = T * ATLAS_ROWS;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ev = document.createElement('canvas'); ev.width = W; ev.height = H;
  const g = cv.getContext('2d'), e = ev.getContext('2d');
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  const rnd = mulberry32(31);
  const at = (t) => [(t % ATLAS_COLS) * T, Math.floor(t / ATLAS_COLS) * T];
  // intonaco con macchie, velature di umidità in basso e marcapiano leggero
  const plaster = (x, y, base = '#ffffff', grime = 1) => {
    g.fillStyle = base; g.fillRect(x, y, T, T);
    for (let i = 0; i < 420; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},${rnd() * 0.035})`; g.fillRect(x + rnd() * T, y + rnd() * T, 2 + rnd() * 12, 2 + rnd() * 12); }
    const gr = g.createLinearGradient(0, y + T * 0.75, 0, y + T);
    gr.addColorStop(0, 'rgba(60,50,40,0)'); gr.addColorStop(1, `rgba(60,50,40,${0.07 * grime})`);
    g.fillStyle = gr; g.fillRect(x, y + T * 0.75, T, T * 0.25);
  };
  const bricks = (x, y, col = '#b4643f', h = 10) => {
    g.fillStyle = '#c9b8a4'; g.fillRect(x, y, T, T);
    for (let r = 0; r * h < T; r++) for (let c = -1; c * 26 < T; c++) {
      const ox = (r % 2) * 13;
      const k = 0.82 + rnd() * 0.32;
      const cc = new THREE.Color(col).multiplyScalar(k);
      g.fillStyle = '#' + cc.getHexString();
      g.fillRect(x + c * 26 + ox + 1, y + r * h + 1, 24, h - 2);
    }
  };
  const stones = (x, y) => {
    g.fillStyle = '#cfc6b4'; g.fillRect(x, y, T, T);
    for (let r = 0; r * 22 < T; r++) for (let c = -1; c * 44 < T; c++) {
      const ox = (r % 2) * 22 + (rnd() - 0.5) * 8, k = 0.86 + rnd() * 0.22, w = 36 + rnd() * 10;
      g.fillStyle = `rgb(${Math.round(222 * k)},${Math.round(212 * k)},${Math.round(192 * k)})`;
      g.fillRect(x + c * 44 + ox + 1, y + r * 22 + 1, w, 20);
    }
  };
  // vetro: cielo riflesso in alto, interno scuro in basso, tende
  const glassPane = (wx, wy, ww, wh, curtain = true) => {
    const gr = g.createLinearGradient(0, wy, 0, wy + wh);
    gr.addColorStop(0, '#5d7286'); gr.addColorStop(0.45, '#2c3642'); gr.addColorStop(1, '#1d232b');
    g.fillStyle = gr; g.fillRect(wx, wy, ww, wh);
    if (curtain) { g.fillStyle = 'rgba(235,228,210,.35)'; g.fillRect(wx + 2, wy + 2, ww * 0.22, wh - 4); g.fillRect(wx + ww * 0.78 - 2, wy + 2, ww * 0.22, wh - 4); }
    g.fillStyle = 'rgba(255,255,255,.14)'; g.beginPath(); g.moveTo(wx, wy + wh * 0.7); g.lineTo(wx + ww * 0.5, wy); g.lineTo(wx + ww * 0.68, wy); g.lineTo(wx + ww * 0.1, wy + wh); g.lineTo(wx, wy + wh); g.fill();
  };
  // scuro veneto a lamelle (balcone)
  const shutterLeaf = (sx, sy, sw, sh, col) => {
    g.fillStyle = col; g.fillRect(sx, sy, sw, sh);
    g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(sx, sy, 3, sh); g.fillRect(sx + sw - 3, sy, 3, sh); g.fillRect(sx, sy, sw, 3); g.fillRect(sx, sy + sh - 3, sw, 3);
    for (let k = 1; k < 13; k++) { g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(sx + 4, sy + (sh * k) / 13, sw - 8, 2); g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(sx + 4, sy + (sh * k) / 13 + 2, sw - 8, 1); }
    g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(sx + 4, sy + sh * 0.48, sw - 8, 4); // traverso
  };
  const window = (x, y, shutter, lit, opts = {}) => {
    const ww = opts.w || 76, wh = opts.h || 120, wx = x + (T - ww) / 2, wy = y + (opts.y ?? 60);
    const frame = opts.frame || '#ece6d8';
    // cornice in pietra o intonaco
    g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(wx - 12, wy - 8, ww + 28, wh + 22); // ombra
    g.fillStyle = frame; g.fillRect(wx - 12, wy - 12, ww + 24, wh + 18);
    if (opts.arch) { g.beginPath(); g.arc(wx + ww / 2, wy, ww / 2 + 12, Math.PI, 0); g.fill(); }
    if (opts.pediment === 'tri') { g.beginPath(); g.moveTo(wx - 18, wy - 14); g.lineTo(wx + ww / 2, wy - 44); g.lineTo(wx + ww + 18, wy - 14); g.fill(); g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(wx - 18, wy - 14, ww + 36, 4); }
    if (opts.pediment === 'flat') { g.fillStyle = frame; g.fillRect(wx - 18, wy - 26, ww + 36, 12); g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(wx - 18, wy - 14, ww + 36, 3); }
    // davanzale (il 3D aggiunge lo spessore)
    g.fillStyle = '#d5ccba'; g.fillRect(wx - 16, wy + wh + 2, ww + 32, 9); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(wx - 16, wy + wh + 11, ww + 32, 3);
    // mazzetta (spessore del muro) in ombra
    g.fillStyle = '#3a3a38'; g.fillRect(wx, wy, ww, wh);
    if (opts.arch) { g.beginPath(); g.arc(wx + ww / 2, wy, ww / 2, Math.PI, 0); g.fill(); }
    const ix = wx + 5, iy = wy + 5, iw = ww - 10, ih = wh - 8;
    if (opts.closed) {
      shutterLeaf(ix, iy - (opts.arch ? 0 : 0), iw / 2, ih, shutter || '#3f6b47');
      shutterLeaf(ix + iw / 2, iy, iw / 2, ih, shutter || '#3f6b47');
      return;
    }
    glassPane(ix, iy, iw, ih, !opts.noCurtain);
    if (opts.arch) { g.fillStyle = '#2c3642'; g.beginPath(); g.arc(wx + ww / 2, wy + 5, ww / 2 - 5, Math.PI, 0); g.fill(); }
    // telaio a due ante con traversi
    g.fillStyle = opts.frameCol || '#efece4';
    g.fillRect(ix, iy, iw, 4); g.fillRect(ix, iy + ih - 4, iw, 4); g.fillRect(ix, iy, 4, ih); g.fillRect(ix + iw - 4, iy, 4, ih);
    g.fillRect(ix + iw / 2 - 2, iy, 4, ih);
    for (const f of opts.bars || [0.36, 0.68]) g.fillRect(ix, iy + ih * f, iw, 3);
    if (lit) {
      const col = rnd() < 0.8 ? '#ffcf7a' : '#bfd9ff';
      e.fillStyle = col; e.fillRect(ix + 3, iy + 3, iw - 6, ih - 6);
      if (opts.arch) { e.beginPath(); e.arc(wx + ww / 2, wy + 5, ww / 2 - 8, Math.PI, 0); e.fill(); }
      e.fillStyle = '#000'; e.fillRect(ix + iw / 2 - 2, iy, 4, ih);
    }
    if (shutter) {
      const sw = ww * 0.5;
      shutterLeaf(wx - sw - 6, wy - 2, sw, wh + 2, shutter);
      shutterLeaf(wx + ww + 6, wy - 2, sw, wh + 2, shutter);
      g.fillStyle = '#222'; g.fillRect(wx - sw - 12, wy + wh * 0.5, 5, 5); g.fillRect(wx + ww + sw + 8, wy + wh * 0.5, 5, 5); // fermascuri
    }
    if (opts.rail) {
      g.fillStyle = '#262626';
      g.fillRect(wx - 6, wy + wh * 0.6, ww + 12, 4);
      for (let k = 0; k <= 10; k++) g.fillRect(wx - 6 + (k * (ww + 12)) / 10, wy + wh * 0.6, 2, wh * 0.4);
    }
    if (opts.flowers) {
      g.fillStyle = '#8a4a2a'; g.fillRect(wx - 4, wy + wh - 16, ww + 8, 14);
      for (let k = 0; k < 14; k++) { g.fillStyle = ['#c8324a', '#e8d24a', '#e86aa0', '#3f7a2e', '#3f7a2e'][Math.floor(rnd() * 5)]; g.beginPath(); g.arc(wx + rnd() * ww, wy + wh - 18 - rnd() * 10, 4 + rnd() * 3, 0, Math.PI * 2); g.fill(); }
    }
  };
  const door = (x, y, opts = {}) => {
    const dw = opts.w || 92, dh = opts.h || 196, dx = x + (T - dw) / 2, dy = y + T - dh;
    g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(dx - 16, dy - 14, dw + 34, dh + 14);
    g.fillStyle = opts.frame || '#e1d9c8'; g.fillRect(dx - 14, dy - 16, dw + 28, dh + 16);
    if (opts.arch) { g.beginPath(); g.arc(dx + dw / 2, dy + 20, dw / 2 + 14, Math.PI, 0); g.fill(); }
    g.fillStyle = opts.col || '#5b3a24';
    g.fillRect(dx, dy, dw, dh);
    if (opts.arch) { g.beginPath(); g.arc(dx + dw / 2, dy + 20, dw / 2, Math.PI, 0); g.fill(); }
    if (opts.glass) { glassPane(dx + 10, dy + 14, dw - 20, dh * 0.6, false); g.fillStyle = '#d9d5cc'; g.fillRect(dx + dw / 2 - 2, dy + 14, 4, dh * 0.6); }
    else {
      g.fillStyle = 'rgba(0,0,0,.25)';
      for (let k = 0; k < 4; k++) g.fillRect(dx + 8 + (k % 2) * (dw / 2), dy + 12 + Math.floor(k / 2) * (dh / 2), dw / 2 - 16, dh / 2 - 22);
      g.fillStyle = 'rgba(255,255,255,.08)';
      for (let k = 0; k < 4; k++) g.fillRect(dx + 8 + (k % 2) * (dw / 2), dy + 12 + Math.floor(k / 2) * (dh / 2), dw / 2 - 16, 3);
      g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(dx + dw / 2 - 1, dy, 2, dh);
    }
    g.fillStyle = '#d4af37'; g.fillRect(dx + dw / 2 + 8, dy + dh * 0.52, 6, 12); g.fillRect(dx + dw / 2 - 14, dy + dh * 0.52, 6, 12);
    // lampada e citofono
    g.fillStyle = '#2b2b2b'; g.fillRect(dx + dw + 20, dy + dh * 0.45, 12, 18);
    e.fillStyle = '#ffd98a'; e.fillRect(dx + dw / 2 - 10, dy - 34, 20, 12);
    g.fillStyle = '#3a3a3a'; g.fillRect(dx + dw / 2 - 10, dy - 34, 20, 12);
  };
  const tiles = [];
  const def = (t, fn) => tiles.push([t, fn]);
  def(TILE.winGreen, (x, y) => { plaster(x, y); window(x, y, '#3f6b47', true); });
  def(TILE.winBrown, (x, y) => { plaster(x, y); window(x, y, '#6b4a2e', true, { flowers: rnd() < 0.5 }); });
  def(TILE.winGray, (x, y) => { plaster(x, y); window(x, y, '#7f8b8c', true); });
  def(TILE.winPlain, (x, y) => { plaster(x, y); window(x, y, null, true, { rail: true, frameCol: '#e6e3dc' }); });
  def(TILE.winGreenD, (x, y) => { plaster(x, y); window(x, y, '#3f6b47', false); });
  def(TILE.winBrownD, (x, y) => { plaster(x, y); window(x, y, '#6b4a2e', false); });
  def(TILE.winGrayD, (x, y) => { plaster(x, y); window(x, y, '#7f8b8c', false, { flowers: true }); });
  def(TILE.winPlainD, (x, y) => { plaster(x, y); window(x, y, null, false, { rail: true }); });
  def(TILE.door, (x, y) => { plaster(x, y); door(x, y); });
  def(TILE.doorGlass, (x, y) => { plaster(x, y); door(x, y, { glass: true, col: '#4a4f55', w: 100 }); });
  def(TILE.shop, (x, y) => {
    plaster(x, y);
    g.fillStyle = '#3a3f46'; g.fillRect(x + 10, y + 40, T - 20, T - 40);
    glassPane(x + 18, y + 48, T - 36, T - 60, false);
    // merce in vetrina
    for (let k = 0; k < 7; k++) { g.fillStyle = ['#c84a3a', '#e8c04a', '#4a7ac8', '#e8e0d0', '#5aa04a'][Math.floor(rnd() * 5)]; g.fillRect(x + 28 + k * 28, y + T - 60, 18, 26 + rnd() * 24); }
    g.fillStyle = '#3a3f46'; g.fillRect(x + T / 2 - 3, y + 48, 6, T - 60);
    e.fillStyle = '#fff1c4'; e.fillRect(x + 18, y + 48, T - 36, T - 60);
  });
  def(TILE.shopGlass, (x, y) => {
    plaster(x, y);
    g.fillStyle = '#8d9399'; g.fillRect(x + 6, y + 34, T - 12, T - 34);
    glassPane(x + 14, y + 42, T - 28, T - 50, false);
    g.fillStyle = '#8d9399'; g.fillRect(x + T * 0.5 - 3, y + 42, 6, T - 50); g.fillRect(x + 14, y + 92, T - 28, 5);
    // vetrofanie e scaffali illuminati
    g.fillStyle = 'rgba(255,255,255,.45)'; g.fillRect(x + 22, y + 104, 70, 14); g.fillRect(x + 140, y + 104, 50, 14);
    for (let k = 0; k < 3; k++) { g.fillStyle = 'rgba(230,220,200,.35)'; g.fillRect(x + 20, y + 140 + k * 34, T - 40, 4); }
    e.fillStyle = '#fff6dc'; e.fillRect(x + 14, y + 42, T - 28, T - 50);
  });
  def(TILE.shopOld, (x, y) => {
    plaster(x, y);
    g.fillStyle = '#4a2f1e'; g.fillRect(x + 12, y + 36, T - 24, T - 36);
    g.fillStyle = '#5e3c26'; g.fillRect(x + 12, y + 36, T - 24, 22);
    glassPane(x + 26, y + 68, 82, T - 120, false); glassPane(x + T - 108, y + 68, 82, T - 120, false);
    g.fillStyle = '#4a2f1e'; g.fillRect(x + 26, y + T - 52, 82, 52); g.fillRect(x + T - 108, y + T - 52, 82, 52);
    g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x + 34, y + T - 44, 66, 36); g.fillRect(x + T - 100, y + T - 44, 66, 36);
    for (let k = 0; k < 6; k++) { g.fillStyle = ['#c84a3a', '#e8c04a', '#e8e0d0', '#8a5a3a'][Math.floor(rnd() * 4)]; g.fillRect(x + 32 + (k % 3) * 24, y + T - 74 - (k > 2 ? 30 : 0), 16, 20); }
    e.fillStyle = '#ffe2a8'; e.fillRect(x + 26, y + 68, 82, T - 120); e.fillRect(x + T - 108, y + 68, 82, T - 120);
  });
  def(TILE.garage, (x, y) => {
    plaster(x, y);
    g.fillStyle = '#dcd6c8'; g.fillRect(x + 18, y + 60, T - 36, T - 60);
    g.fillStyle = '#9aa0a6'; g.fillRect(x + 28, y + 70, T - 56, T - 70);
    g.fillStyle = 'rgba(0,0,0,.22)'; for (let k = 0; k < 10; k++) g.fillRect(x + 28, y + 70 + k * 18.6, T - 56, 3);
    g.fillStyle = 'rgba(255,255,255,.18)'; for (let k = 0; k < 10; k++) g.fillRect(x + 28, y + 73 + k * 18.6, T - 56, 2);
  });
  def(TILE.garageWood, (x, y) => {
    plaster(x, y);
    g.fillStyle = '#dcd6c8'; g.fillRect(x + 18, y + 54, T - 36, T - 54);
    g.fillStyle = '#6b4a2e'; g.fillRect(x + 28, y + 64, T - 56, T - 64);
    for (let k = 0; k < T - 56; k += 14) { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x + 28 + k, y + 64, 3, T - 64); }
    g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(x + T / 2 - 2, y + 64, 4, T - 64);
  });
  def(TILE.plaster, (x, y) => plaster(x, y));
  def(TILE.villaArch, (x, y) => { plaster(x, y); window(x, y, '#3f6b47', true, { arch: true, y: 84, h: 112 }); });
  def(TILE.villaArchD, (x, y) => { plaster(x, y); window(x, y, '#3f6b47', false, { arch: true, y: 84, h: 112 }); });
  def(TILE.balcony, (x, y) => { plaster(x, y); window(x, y, '#6b4a2e', true, { y: 34, h: 214, w: 92, bars: [0.3, 0.62], noCurtain: true }); });
  def(TILE.balconyD, (x, y) => { plaster(x, y); window(x, y, '#6b4a2e', false, { y: 34, h: 214, w: 92, bars: [0.3, 0.62] }); });
  def(TILE.closed, (x, y) => { plaster(x, y); window(x, y, '#3f6b47', false, { closed: true }); });
  def(TILE.small, (x, y) => { plaster(x, y); window(x, y, null, false, { w: 46, h: 58, y: 90, bars: [0.5], noCurtain: true }); g.fillStyle = '#333'; for (let k = 0; k < 4; k++) g.fillRect(x + 108 + k * 12, y + 90, 2, 58); });
  def(TILE.attic, (x, y) => { plaster(x, y); window(x, y, null, false, { w: 58, h: 40, y: 110, bars: [0.5], noCurtain: true }); });
  // villa veneta: finestra con cornice in pietra d'Istria e timpano
  def(TILE.villaWin, (x, y) => { plaster(x, y); window(x, y, '#3d5f40', true, { pediment: 'tri', y: 74, h: 128, frame: '#f1ede2' }); });
  def(TILE.villaWinD, (x, y) => { plaster(x, y); window(x, y, '#3d5f40', false, { pediment: 'flat', y: 74, h: 128, frame: '#f1ede2' }); });
  def(TILE.villaPortal, (x, y) => {
    plaster(x, y);
    // portale ad arco con bugnato e chiave di volta
    g.fillStyle = '#f1ede2'; g.fillRect(x + 50, y + 40, 156, 216);
    for (let k = 0; k < 7; k++) { g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(x + 50, y + 70 + k * 27, 22, 2); g.fillRect(x + 184, y + 70 + k * 27, 22, 2); }
    g.fillStyle = '#4a2f1e'; g.fillRect(x + 76, y + 112, 104, 144); g.beginPath(); g.arc(x + 128, y + 112, 52, Math.PI, 0); g.fill();
    g.fillStyle = '#e4dccb'; g.beginPath(); g.moveTo(x + 118, y + 52); g.lineTo(x + 138, y + 52); g.lineTo(x + 134, y + 70); g.lineTo(x + 122, y + 70); g.fill();
    g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(x + 127, y + 100, 3, 156);
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 3; g.beginPath(); for (let k = 0; k < 6; k++) { g.moveTo(x + 80 + k * 17, y + 76); g.lineTo(x + 128, y + 112); } g.stroke();
    e.fillStyle = '#ffd98a'; e.fillRect(x + 82, y + 68, 92, 30);
  });
  // serliana: trifora con arco centrale e balaustra (piano nobile)
  def(TILE.serliana, (x, y) => {
    plaster(x, y);
    g.fillStyle = '#f1ede2'; g.fillRect(x + 14, y + 40, T - 28, 200);
    g.fillStyle = '#2c3642';
    g.fillRect(x + 26, y + 92, 48, 128); g.fillRect(x + T - 74, y + 92, 48, 128);
    g.fillRect(x + 92, y + 100, 72, 120); g.beginPath(); g.arc(x + 128, y + 100, 36, Math.PI, 0); g.fill();
    glassPane(x + 96, y + 70, 64, 150, true);
    g.fillStyle = '#f1ede2'; g.fillRect(x + 20, y + 84, 60, 8); g.fillRect(x + T - 80, y + 84, 60, 8);
    // balaustra
    g.fillStyle = '#ece6d8'; g.fillRect(x + 14, y + 196, T - 28, 8); g.fillRect(x + 14, y + 236, T - 28, 6);
    for (let k = 0; k < 13; k++) { g.fillStyle = '#e6dfcf'; g.beginPath(); g.ellipse(x + 26 + k * 17, y + 220, 5, 14, 0, 0, Math.PI * 2); g.fill(); }
    e.fillStyle = '#ffcf7a'; e.fillRect(x + 98, y + 76, 60, 120);
  });
  // barchessa: arco di portico in ombra
  def(TILE.portico, (x, y) => {
    plaster(x, y);
    g.fillStyle = '#1e1a17'; g.beginPath(); g.moveTo(x + 30, y + T); g.lineTo(x + 30, y + 112); g.arc(x + T / 2, y + 112, T / 2 - 30, Math.PI, 0); g.lineTo(x + T - 30, y + T); g.fill();
    g.fillStyle = 'rgba(80,70,60,.6)'; g.fillRect(x + 30, y + 210, T - 60, 46);
    g.strokeStyle = '#eee7d6'; g.lineWidth = 10; g.beginPath(); g.arc(x + T / 2, y + 112, T / 2 - 25, Math.PI, 0); g.stroke();
    g.fillStyle = '#eee7d6'; g.fillRect(x + 16, y + 106, 18, 10); g.fillRect(x + T - 34, y + 106, 18, 10);
  });
  def(TILE.granary, (x, y) => { plaster(x, y); g.fillStyle = '#eee7d6'; g.fillRect(x + 98, y + 92, 60, 52); g.fillStyle = '#2a2320'; g.fillRect(x + 106, y + 100, 44, 36); g.fillStyle = '#555'; for (let k = 0; k < 4; k++) g.fillRect(x + 110 + k * 11, y + 100, 3, 36); });
  def(TILE.rustic, (x, y) => {
    plaster(x, y, '#ffffff', 1.6);
    // intonaco scrostato: mattoni a vista
    for (let k = 0; k < 2; k++) {
      const cx = x + 30 + rnd() * 180, cy = y + 40 + rnd() * 170;
      for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) if (rnd() < 0.75) { g.fillStyle = `rgba(${150 + rnd() * 30},${80 + rnd() * 20},${55},.75)`; g.fillRect(cx + c * 18 + (r % 2) * 9, cy + r * 8, 16, 6); }
    }
  });
  def(TILE.rusticWin, (x, y) => { plaster(x, y, '#ffffff', 1.6); window(x, y, '#6b4a2e', false, { w: 64, h: 92, y: 80, frame: '#e2dccd' }); });
  def(TILE.pilaster, (x, y) => {
    stones(x, y);
    g.fillStyle = '#e6dfcf'; g.fillRect(x, y, 34, T); g.fillRect(x + T - 34, y, 34, T);
    g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(x + 34, y, 4, T); g.fillRect(x + T - 38, y, 4, T);
  });
  def(TILE.brick, (x, y) => bricks(x, y));
  def(TILE.brickArch, (x, y) => {
    bricks(x, y);
    g.fillStyle = '#1f1a16'; g.beginPath(); g.moveTo(x + 24, y + T); g.lineTo(x + 24, y + 110); g.arc(x + T / 2, y + 110, T / 2 - 24, Math.PI, 0); g.lineTo(x + T - 24, y + T); g.fill();
    g.strokeStyle = '#8e4a2c'; g.lineWidth = 12; g.beginPath(); g.arc(x + T / 2, y + 110, T / 2 - 18, Math.PI, 0); g.stroke();
  });
  def(TILE.brickWin, (x, y) => { bricks(x, y); window(x, y, '#6b4a2e', false, { w: 60, h: 90, y: 80, frame: '#c9a38a' }); });
  def(TILE.stone, (x, y) => stones(x, y));
  def(TILE.stoneWin, (x, y) => {
    stones(x, y);
    g.fillStyle = '#e6dfcf'; g.fillRect(x + 96, y + 62, 64, 166); g.beginPath(); g.arc(x + 128, y + 62, 32, Math.PI, 0); g.fill();
    g.fillStyle = '#2d3440'; g.fillRect(x + 104, y + 70, 48, 150); g.beginPath(); g.arc(x + 128, y + 70, 24, Math.PI, 0); g.fill();
    g.strokeStyle = 'rgba(200,170,90,.5)'; g.lineWidth = 2; for (let k = 1; k < 6; k++) { g.beginPath(); g.moveTo(x + 104, y + 70 + k * 25); g.lineTo(x + 152, y + 70 + k * 25); g.stroke(); }
    e.fillStyle = '#ffcf7a'; e.fillRect(x + 108, y + 74, 40, 142);
  });
  def(TILE.rose, (x, y) => {
    stones(x, y);
    g.fillStyle = '#c9bfa9'; g.beginPath(); g.arc(x + 128, y + 128, 92, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#2e3d5c'; g.beginPath(); g.arc(x + 128, y + 128, 78, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#c9bfa9'; g.lineWidth = 6;
    for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; g.beginPath(); g.moveTo(x + 128, y + 128); g.lineTo(x + 128 + Math.cos(a) * 78, y + 128 + Math.sin(a) * 78); g.stroke(); }
    g.beginPath(); g.arc(x + 128, y + 128, 30, 0, Math.PI * 2); g.stroke();
    e.fillStyle = '#ffb35c'; e.beginPath(); e.arc(x + 128, y + 128, 74, 0, Math.PI * 2); e.fill();
  });
  def(TILE.churchDoor, (x, y) => {
    stones(x, y);
    g.fillStyle = '#e6dfcf'; g.fillRect(x + 44, y + 40, 168, 216);
    g.beginPath(); g.moveTo(x + 36, y + 44); g.lineTo(x + 128, y + 4); g.lineTo(x + 220, y + 44); g.fill();
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x + 36, y + 44, 184, 5);
    g.fillStyle = '#4a2f1e'; g.fillRect(x + 64, y + 90, 128, 166); g.beginPath(); g.arc(x + 128, y + 90, 64, Math.PI, 0); g.fill();
    g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(x + 126, y + 60, 4, 196);
    for (let k = 0; k < 4; k++) { g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(x + 72 + (k % 2) * 64, y + 120 + Math.floor(k / 2) * 66, 48, 56); }
  });
  def(TILE.panel, (x, y) => {
    g.fillStyle = '#ffffff'; g.fillRect(x, y, T, T);
    g.fillStyle = 'rgba(0,0,0,.12)'; for (let k = 0; k < T; k += 64) g.fillRect(x + k, y, 3, T);
    g.fillStyle = 'rgba(0,0,0,.06)'; g.fillRect(x, y + T / 2, T, 2);
    g.fillStyle = 'rgba(90,70,50,.08)'; g.fillRect(x, y + T - 30, T, 30);
  });
  def(TILE.panelBand, (x, y) => {
    g.fillStyle = '#ffffff'; g.fillRect(x, y, T, T);
    g.fillStyle = 'rgba(0,0,0,.12)'; for (let k = 0; k < T; k += 64) g.fillRect(x + k, y, 3, T);
    g.fillStyle = '#4f6b80'; g.fillRect(x, y + 26, T, 46);
    g.fillStyle = 'rgba(255,255,255,.25)'; for (let k = 0; k < T; k += 64) g.fillRect(x + k + 6, y + 30, 14, 38);
    e.fillStyle = '#e8f2ff'; e.fillRect(x, y + 28, T, 42);
  });
  def(TILE.sectional, (x, y) => {
    g.fillStyle = '#ffffff'; g.fillRect(x, y, T, T);
    g.fillStyle = '#b8bec4'; g.fillRect(x + 16, y + 40, T - 32, T - 40);
    g.fillStyle = 'rgba(0,0,0,.2)'; for (let k = 0; k < 8; k++) g.fillRect(x + 16, y + 40 + k * 27, T - 32, 3);
    g.fillStyle = '#d6a600'; g.fillRect(x + 16, y + 34, T - 32, 6);
    g.fillStyle = 'rgba(0,0,0,.6)'; for (let k = 0; k < 8; k++) g.fillRect(x + 16 + k * 28, y + 34, 14, 6);
  });
  def(TILE.metal, (x, y) => {
    g.fillStyle = '#d0d4d8'; g.fillRect(x, y, T, T);
    for (let k = 0; k < T; k += 16) { g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(x + k, y, 6, T); }
    g.fillStyle = 'rgba(120,70,40,.18)'; for (let i = 0; i < 40; i++) g.fillRect(x + rnd() * T, y + rnd() * T, 3 + rnd() * 10, 10 + rnd() * 40);
  });
  def(TILE.wood, (x, y) => {
    g.fillStyle = '#8a6a4a'; g.fillRect(x, y, T, T);
    for (let k = 0; k < T; k += 22) { g.fillStyle = `rgba(0,0,0,${0.12 + rnd() * 0.1})`; g.fillRect(x + k, y, 3, T); }
    for (let i = 0; i < 60; i++) { g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(x + rnd() * T, y + rnd() * T, 1, 20 + rnd() * 40); }
  });
  def(TILE.glass, (x, y) => {
    g.fillStyle = '#e9f5f7'; g.fillRect(x, y, T, T);
    g.fillStyle = '#9fb3b8'; for (let k = 0; k <= T; k += 64) { g.fillRect(x + k - 2, y, 4, T); g.fillRect(x, y + k - 2, T, 4); }
  });
  def(TILE.schoolBand, (x, y) => {
    plaster(x, y);
    g.fillStyle = '#e9e3d6'; g.fillRect(x, y + 56, T, 136);
    g.fillStyle = '#2b3540'; g.fillRect(x + 8, y + 64, T - 16, 120);
    glassPane(x + 10, y + 66, T - 20, 116, false);
    g.fillStyle = '#e9e3d6'; for (let k = 1; k < 4; k++) g.fillRect(x + (k * T) / 4 - 3, y + 64, 6, 120);
    g.fillStyle = 'rgba(200,180,120,.6)'; g.fillRect(x + 8, y + 64, T - 16, 26); // tende a rullo
    e.fillStyle = '#e8f2ff'; e.fillRect(x + 10, y + 66, T - 20, 116);
  });
  def(TILE.belfry, (x, y) => {
    bricks(x, y, '#a85a38');
    g.fillStyle = '#e6dfcf'; g.beginPath(); g.moveTo(x + 40, y + T); g.lineTo(x + 40, y + 96); g.arc(x + 128, y + 96, 88, Math.PI, 0); g.lineTo(x + 216, y + T); g.fill();
    g.fillStyle = '#15110e'; g.beginPath(); g.moveTo(x + 50, y + T); g.lineTo(x + 50, y + 100); g.arc(x + 128, y + 100, 78, Math.PI, 0); g.lineTo(x + 206, y + T); g.fill();
    g.fillStyle = '#e6dfcf'; g.fillRect(x + 40, y + T - 40, 176, 10);
    for (let k = 0; k < 9; k++) g.fillRect(x + 52 + k * 19, y + T - 30, 6, 30);
  });
  def(TILE.stoneRuin, (x, y) => {
    stones(x, y);
    g.fillStyle = 'rgba(60,80,40,.35)'; for (let i = 0; i < 30; i++) g.fillRect(x + rnd() * T, y + T * 0.5 + rnd() * T * 0.5, 6 + rnd() * 20, 4 + rnd() * 10);
  });
  for (const [t, fn] of tiles) { const [x, y] = at(t); g.save(); g.beginPath(); g.rect(x, y, T, T); g.clip(); e.save(); e.beginPath(); e.rect(x, y, T, T); e.clip(); fn(x, y); g.restore(); e.restore(); }
  const map = new THREE.CanvasTexture(cv), emap = new THREE.CanvasTexture(ev);
  for (const t of [map, emap]) { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy; }
  return { map, emap };
}

// colori dell'insegna e della tenda da sole per categoria di negozio
export const SHOP_STYLE = {
  bar: ['#1f4a2e', '#1f5a34'], cafe: ['#5a2e1a', '#7a3b22'], pub: ['#3a2416', '#5a3420'], restaurant: ['#6b1f1f', '#8a2a2a'], ice_cream: ['#c86a9a', '#e88fb8'],
  fast_food: ['#b8401a', '#d8582a'], pharmacy: ['#1f7a3a', '#2a8a48'], post_office: ['#f4c430', '#f4c430'], bank: ['#1f3a6b', '#2a4a80'],
  tobacco: ['#1c2f6b', '#26407e'], supermarket: ['#c0392b', '#c0392b'], convenience: ['#2e6b3a', '#3a8a48'], bakery: ['#a8662a', '#c8843a'],
  butcher: ['#8a1f1f', '#b02a2a'], hairdresser: ['#2b2b33', '#6a2a5a'], clothes: ['#2b2b33', '#3a3a4a'], florist: ['#3f7a2e', '#5a9a3a'],
  confectionery: ['#a83a6a', '#d0608a'], deli: ['#6a4a1f', '#8a6a2a'], wine: ['#5a1f33', '#7a2a44'], hardware: ['#3a4a5a', '#c07a1a'],
  newsagent: ['#24324a', '#2a4a7a'], jewelry: ['#1f1f24', '#3a3a44'], bicycle: ['#2a5a8a', '#2a6aa0'], farm: ['#4a6a2a', '#5a8a3a'],
  garden_centre: ['#3f7a2e', '#4f8a3a'], car_repair: ['#3a3f46', '#5a6068'], gift: ['#7a2a5a', '#9a3a6a'], seafood: ['#1f4a6b', '#2a5a80'],
};
export function shopStyle(kind, shop) { return SHOP_STYLE[shop] || SHOP_STYLE[kind] || ['#24324a', '#8a3a2a']; }

function drawIcon(g, kind, shop, x, y, s) {
  const k = shop && shop !== 'yes' ? shop : kind;
  g.save();
  g.translate(x, y);
  g.lineCap = 'round'; g.lineJoin = 'round';
  if (k === 'pharmacy') {
    g.fillStyle = '#3fd66a'; const a = s * 0.18;
    g.fillRect(-a, -s * 0.45, a * 2, s * 0.9); g.fillRect(-s * 0.45, -a, s * 0.9, a * 2);
  } else if (k === 'tobacco') {
    g.fillStyle = '#f6f4ee'; g.font = `bold ${s}px Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('T', 0, s * 0.05);
  } else if (k === 'post_office') {
    g.strokeStyle = '#1f3a68'; g.lineWidth = s * 0.08; g.strokeRect(-s * 0.42, -s * 0.28, s * 0.84, s * 0.56); g.beginPath(); g.moveTo(-s * 0.42, -s * 0.28); g.lineTo(0, s * 0.06); g.lineTo(s * 0.42, -s * 0.28); g.stroke();
  } else if (k === 'bar' || k === 'cafe' || k === 'pub') {
    g.strokeStyle = '#f6ecd0'; g.lineWidth = s * 0.08; g.beginPath(); g.moveTo(-s * 0.3, -s * 0.2); g.lineTo(-s * 0.24, s * 0.3); g.lineTo(s * 0.18, s * 0.3); g.lineTo(s * 0.24, -s * 0.2); g.closePath(); g.stroke();
    g.beginPath(); g.arc(s * 0.3, s * 0.02, s * 0.12, -Math.PI / 2, Math.PI / 2); g.stroke();
    g.beginPath(); g.moveTo(-s * 0.1, -s * 0.32); g.quadraticCurveTo(-s * 0.02, -s * 0.42, -s * 0.08, -s * 0.5); g.stroke();
  } else if (k === 'restaurant' || k === 'fast_food') {
    g.strokeStyle = '#f6ecd0'; g.lineWidth = s * 0.07;
    g.beginPath(); g.moveTo(-s * 0.2, -s * 0.42); g.lineTo(-s * 0.2, s * 0.42); for (const o of [-0.3, -0.2, -0.1]) { g.moveTo(s * o, -s * 0.42); g.lineTo(s * o, -s * 0.12); } g.moveTo(-s * 0.3, -s * 0.12); g.lineTo(-s * 0.1, -s * 0.12); g.stroke();
    g.beginPath(); g.moveTo(s * 0.2, s * 0.42); g.lineTo(s * 0.2, -s * 0.42); g.quadraticCurveTo(s * 0.38, -s * 0.2, s * 0.2, 0); g.stroke();
  } else if (k === 'supermarket' || k === 'convenience') {
    g.strokeStyle = '#f6f4ee'; g.lineWidth = s * 0.07;
    g.beginPath(); g.moveTo(-s * 0.45, -s * 0.3); g.lineTo(-s * 0.3, -s * 0.3); g.lineTo(-s * 0.18, s * 0.15); g.lineTo(s * 0.35, s * 0.15); g.lineTo(s * 0.42, -s * 0.18); g.lineTo(-s * 0.26, -s * 0.18); g.stroke();
    g.fillStyle = '#f6f4ee'; g.beginPath(); g.arc(-s * 0.12, s * 0.32, s * 0.07, 0, 7); g.arc(s * 0.28, s * 0.32, s * 0.07, 0, 7); g.fill();
  } else if (k === 'hairdresser') {
    g.strokeStyle = '#f6ecd0'; g.lineWidth = s * 0.07;
    g.beginPath(); g.arc(-s * 0.2, s * 0.25, s * 0.12, 0, 7); g.moveTo(s * 0.32, s * 0.25); g.arc(s * 0.2, s * 0.25, s * 0.12, 0, 7); g.moveTo(-s * 0.12, s * 0.15); g.lineTo(s * 0.25, -s * 0.42); g.moveTo(s * 0.12, s * 0.15); g.lineTo(-s * 0.25, -s * 0.42); g.stroke();
  } else if (k === 'bank') {
    g.fillStyle = '#f6ecd0'; g.beginPath(); g.moveTo(-s * 0.42, -s * 0.18); g.lineTo(0, -s * 0.42); g.lineTo(s * 0.42, -s * 0.18); g.fill(); for (let i = 0; i < 4; i++) g.fillRect(-s * 0.34 + i * s * 0.21, -s * 0.12, s * 0.08, s * 0.42); g.fillRect(-s * 0.42, s * 0.32, s * 0.84, s * 0.08);
  } else if (k === 'bakery' || k === 'confectionery') {
    g.fillStyle = '#f6ecd0'; g.beginPath(); g.ellipse(0, 0, s * 0.42, s * 0.24, -0.3, 0, 7); g.fill(); g.strokeStyle = 'rgba(0,0,0,.4)'; g.lineWidth = s * 0.05; for (const o of [-0.2, 0, 0.2]) { g.beginPath(); g.moveTo(s * o - s * 0.06, -s * 0.12); g.lineTo(s * o + s * 0.06, s * 0.12); g.stroke(); }
  } else if (k === 'wine') {
    g.strokeStyle = '#f6ecd0'; g.lineWidth = s * 0.07; g.beginPath(); g.moveTo(-s * 0.2, -s * 0.42); g.quadraticCurveTo(-s * 0.2, s * 0.05, 0, s * 0.05); g.quadraticCurveTo(s * 0.2, s * 0.05, s * 0.2, -s * 0.42); g.moveTo(0, s * 0.05); g.lineTo(0, s * 0.38); g.moveTo(-s * 0.18, s * 0.4); g.lineTo(s * 0.18, s * 0.4); g.stroke();
  } else {
    g.fillStyle = '#f6ecd0'; g.beginPath(); g.moveTo(-s * 0.3, -s * 0.1); g.lineTo(s * 0.3, -s * 0.1); g.lineTo(s * 0.36, s * 0.4); g.lineTo(-s * 0.36, s * 0.4); g.fill();
    g.strokeStyle = '#f6ecd0'; g.lineWidth = s * 0.07; g.beginPath(); g.arc(0, -s * 0.1, s * 0.18, Math.PI, 0); g.stroke();
  }
  g.restore();
}

export function signTexture(text, kind, shop) {
  const cv = document.createElement('canvas');
  const fs = 64;
  const g = cv.getContext('2d');
  g.font = `bold ${fs}px Georgia, serif`;
  const iconW = fs * 1.3;
  const w = Math.min(1024, Math.ceil(g.measureText(text).width) + fs + iconW);
  cv.width = w; cv.height = Math.round(fs * 1.5);
  const [bg] = shopStyle(kind, shop);
  const grd = g.createLinearGradient(0, 0, 0, cv.height);
  grd.addColorStop(0, bg); grd.addColorStop(1, '#' + new THREE.Color(bg).multiplyScalar(0.7).getHexString());
  g.fillStyle = grd; g.fillRect(0, 0, cv.width, cv.height);
  const light = kind === 'post_office';
  g.strokeStyle = light ? '#1f3a68' : '#e9d9a6'; g.lineWidth = 5; g.strokeRect(5, 5, cv.width - 10, cv.height - 10);
  // riquadro dell'icona (tabacchi: la classica "T" bianca su blu)
  g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(10, 10, iconW - 10, cv.height - 20);
  drawIcon(g, kind, shop, iconW / 2 + 4, cv.height / 2, fs * 0.95);
  g.font = `bold ${fs}px Georgia, serif`;
  g.fillStyle = light ? '#1f3a68' : '#f6ecd0';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let label = text;
  const room = cv.width - iconW - fs * 0.5;
  while (g.measureText(label).width > room && label.length > 4) label = label.slice(0, -2);
  if (label !== text) label = label.trimEnd() + '…';
  g.fillText(label, iconW + room / 2 + 4, cv.height / 2 + 3);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return { tex: t, aspect: cv.width / cv.height };
}

// insegna a bandiera (perpendicolare alla facciata): croce della farmacia, T dei tabacchi, tazzina del bar
export function bladeTexture(kind, shop) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const [bg] = shopStyle(kind, shop);
  const k = shop && shop !== 'yes' ? shop : kind;
  g.fillStyle = k === 'pharmacy' ? '#0b1a10' : bg; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#e9e5da'; g.lineWidth = 6; g.strokeRect(3, 3, 122, 122);
  drawIcon(g, kind, shop, 64, 64, 96);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function roofAtlasTexture(anisotropy) { return roofTexture(anisotropy); }

// pavimentazione delle piazze: lastre di trachite euganea a corsi sfalsati, con una fascia di porfido
export function pavingTexture(anisotropy) {
  const S = 512;
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const rnd = mulberry32(77);
  g.fillStyle = '#6f6a63'; g.fillRect(0, 0, S, S);
  const rh = 64;
  for (let r = 0; r < S / rh; r++) {
    let x = -rnd() * 60;
    while (x < S) {
      const w = 70 + rnd() * 70, k = 0.82 + rnd() * 0.3;
      g.fillStyle = `rgb(${Math.round(168 * k)},${Math.round(160 * k)},${Math.round(148 * k)})`;
      g.fillRect(x + 2, r * rh + 2, w - 4, rh - 4);
      for (let i = 0; i < 18; i++) { g.fillStyle = `rgba(0,0,0,${rnd() * 0.08})`; g.fillRect(x + rnd() * w, r * rh + rnd() * rh, 2 + rnd() * 5, 2 + rnd() * 5); }
      x += w;
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy;
  return t;
}
// parcheggi: asfalto con stalli bianchi ogni 2,5 m (texture di 5 m)
export function parkingTexture(anisotropy) {
  const S = 256;
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const rnd = mulberry32(5);
  g.fillStyle = '#5d5d5f'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},${rnd() * 0.06})`; g.fillRect(rnd() * S, rnd() * S, 2, 2); }
  g.fillStyle = 'rgba(240,240,235,.85)';
  g.fillRect(0, 0, 5, S * 0.42); g.fillRect(S / 2, 0, 5, S * 0.42);
  g.fillRect(0, S * 0.58, 5, S * 0.42); g.fillRect(S / 2, S * 0.58, 5, S * 0.42);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy;
  return t;
}
