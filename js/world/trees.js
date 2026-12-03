// Specie di alberi: geometrie low-poly in scala reale (metri) con colori propri e parametri per le collisioni.
// Indici condivisi con scripts/build-data.mjs:
// 0 latifoglia (roverella, castagno, robinia), 1 cipresso, 2 pioppo cipressino, 3 pino domestico, 4 conifera (abete, cedro),
// 5 olivo, 6 platano/tiglio da viale, 7 agrume/albero da frutto, 8 palma, 9 salice
import * as THREE from 'three';
import { mulberry32 } from './data.js';

export const SPECIES_NAMES = ['latifoglia', 'cipresso', 'pioppo cipressino', 'pino domestico', 'conifera', 'olivo', 'platano', 'albero da frutto', 'palma', 'salice'];

// collisioni (a scala 1): tronco [raggio, cima], chioma [centro y, raggio, cima], narrow = chioma stretta (ci si posa in punta)
export const TREE_COL = [
  { tr: 0.24, th: 3.4, cy: 5.6, R: 2.7, top: 8.2 },
  { tr: 0.55, th: 9.5, narrow: true, top: 11.2 },
  { tr: 0.8, th: 14, narrow: true, top: 16.5 },
  { tr: 0.3, th: 9.6, cy: 11.2, R: 4.6, top: 12.6, flat: true },
  { tr: 1.2, th: 11, narrow: true, top: 13.2 },
  { tr: 0.28, th: 2.0, cy: 3.4, R: 2.2, top: 4.8 },
  { tr: 0.35, th: 5.0, cy: 8.5, R: 3.8, top: 12.2 },
  { tr: 0.12, th: 1.3, cy: 2.5, R: 1.4, top: 3.7 },
  { tr: 0.25, th: 7.4, cy: 7.8, R: 2.4, top: 8.6, flat: true },
  { tr: 0.35, th: 2.8, cy: 5.6, R: 3.2, top: 8.4 },
];

function colored(geo, hex, jitter = 0, rnd = Math.random) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  const cols = new Float32Array(n * 3);
  const base = new THREE.Color(hex);
  for (let f = 0; f < n; f += 3) {
    const k = 1 + (rnd() - 0.5) * jitter;
    for (let v = 0; v < 3; v++) { cols[(f + v) * 3] = base.r * k; cols[(f + v) * 3 + 1] = base.g * k; cols[(f + v) * 3 + 2] = base.b * k; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}
// chioma irregolare: icosaedro con vertici spostati (stessa posizione = stesso spostamento, niente fessure)
function blob(r, detail, rnd, squash = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position;
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = p.getX(i).toFixed(3) + p.getY(i).toFixed(3) + p.getZ(i).toFixed(3);
    if (!seen.has(key)) seen.set(key, 0.82 + rnd() * 0.32);
    const k = seen.get(key);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * squash, p.getZ(i) * k);
  }
  return g;
}
function trunk(r0, r1, h, seg = 6) { return new THREE.CylinderGeometry(r1, r0, h, seg, 1, true).translate(0, h / 2, 0); }
function branch(len, r, ang, tilt, y) {
  const g = new THREE.CylinderGeometry(r * 0.6, r, len, 4, 1, true).translate(0, len / 2, 0);
  g.rotateZ(tilt); g.rotateY(ang); g.translate(0, y, 0);
  return g;
}

export function buildTreeGeometries(merge) {
  const rnd = mulberry32(2024);
  const BARK = '#5b4330', BARK_L = '#8b8070', BARK_O = '#6f6656';
  const out = [];
  // 0 latifoglia: tronco con rami e chioma a grappoli
  {
    const parts = [colored(trunk(0.27, 0.18, 3.6), BARK)];
    for (let k = 0; k < 3; k++) parts.push(colored(branch(1.8, 0.1, k * 2.1, 0.7, 2.8), BARK));
    const blobs = [[0, 5.6, 0, 2.3], [1.3, 5.0, 0.6, 1.6], [-1.2, 5.2, -0.5, 1.7], [0.3, 6.6, -1.0, 1.5], [-0.4, 6.4, 1.1, 1.5]];
    const greens = ['#46682c', '#517634', '#3f6029', '#4c6f30', '#557a37'];
    blobs.forEach(([x, y, z, r], i) => parts.push(colored(blob(r, 1, rnd, 0.9).translate(x, y, z), greens[i], 0.22, rnd)));
    out.push(merge(parts));
  }
  // 1 cipresso: fuso affusolato
  {
    const pts = [];
    const prof = [[0, 0], [0.55, 0.6], [0.95, 2.2], [1.0, 4.2], [0.85, 6.4], [0.55, 8.6], [0.25, 10.2], [0, 11.2]];
    for (const [r, y] of prof) pts.push(new THREE.Vector2(r, y));
    const g = new THREE.LatheGeometry(pts, 9);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 0.9 + 0.2 * Math.sin(p.getY(i) * 3.1 + Math.atan2(p.getZ(i), p.getX(i)) * 2); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
    out.push(merge([colored(trunk(0.16, 0.12, 0.8), BARK), colored(g.translate(0, 0.3, 0), '#2d4527', 0.2, rnd)]));
  }
  // 2 pioppo cipressino: colonna alta e stretta
  {
    const parts = [colored(trunk(0.3, 0.2, 2.4), BARK_L)];
    parts.push(colored(blob(1, 1, rnd).scale(1.7, 6.8, 1.7).translate(0, 9.2, 0), '#5f7d34', 0.25, rnd));
    parts.push(colored(blob(1, 1, rnd).scale(1.2, 2.5, 1.2).translate(0.3, 14.3, 0.2), '#678638', 0.25, rnd));
    out.push(merge(parts));
  }
  // 3 pino domestico: fusto alto e inclinato, chioma a ombrello
  {
    const t1 = trunk(0.34, 0.24, 6).rotateZ(0.08);
    const t2 = trunk(0.24, 0.16, 4).rotateZ(-0.05).translate(-0.45, 5.9, 0);
    const parts = [colored(t1, '#6a4a34'), colored(t2, '#6a4a34')];
    for (let k = 0; k < 4; k++) parts.push(colored(branch(3, 0.12, k * 1.6 + 0.3, 1.0, 9.3).translate(-0.5, 0, 0), '#6a4a34'));
    const um = [[-0.5, 11.3, 0, 3.6], [2.4, 10.9, 1.2, 2.4], [-3.2, 10.8, -0.8, 2.3], [0.6, 10.9, -2.8, 2.3], [-1.4, 11.0, 2.8, 2.2]];
    um.forEach(([x, y, z, r]) => parts.push(colored(blob(r, 1, rnd, 0.42).translate(x, y, z), '#3b5a2b', 0.2, rnd)));
    out.push(merge(parts));
  }
  // 4 conifera: palchi di coni
  {
    const parts = [colored(trunk(0.3, 0.12, 3), BARK)];
    const tiers = [[3.2, 3.6, 1.5], [2.6, 3.2, 4.2], [2.0, 3.0, 6.6], [1.4, 2.8, 8.8], [0.8, 2.6, 10.6]];
    for (const [r, h, y] of tiers) parts.push(colored(new THREE.ConeGeometry(r, h, 9, 1, true).translate(0, y + h / 2, 0), '#2c4a30', 0.2, rnd));
    out.push(merge(parts));
  }
  // 5 olivo: tronco basso e contorto, chioma grigio-verde
  {
    const parts = [colored(trunk(0.34, 0.22, 1.2).rotateZ(0.15), BARK_O)];
    parts.push(colored(branch(1.6, 0.18, 0.4, 0.5, 1.1), BARK_O), colored(branch(1.5, 0.16, 3.2, 0.6, 1.1), BARK_O));
    const bl = [[0.6, 3.3, 0.2, 1.5], [-0.7, 3.1, -0.3, 1.4], [0, 3.9, 0.6, 1.2], [0.1, 3.6, -0.9, 1.2]];
    bl.forEach(([x, y, z, r]) => parts.push(colored(blob(r, 1, rnd, 0.7).translate(x, y, z), '#7c8b5b', 0.22, rnd)));
    out.push(merge(parts));
  }
  // 6 platano / tiglio da viale: tronco chiaro e chioma ampia
  {
    const parts = [colored(trunk(0.38, 0.28, 5.2), BARK_L)];
    for (let k = 0; k < 4; k++) parts.push(colored(branch(2.6, 0.14, k * 1.57 + 0.4, 0.6, 4.6), BARK_L));
    const bl = [[0, 8.4, 0, 3.2], [2.2, 7.5, 0.8, 2.3], [-2.1, 7.7, -0.6, 2.4], [0.5, 9.8, -1.6, 2.1], [-0.8, 9.6, 1.8, 2.1], [1.2, 7.2, -2.0, 2.0]];
    const greens = ['#5c7c39', '#668640', '#557533', '#5f803b', '#6a8a44', '#587836'];
    bl.forEach(([x, y, z, r], i) => parts.push(colored(blob(r, 1, rnd, 0.9).translate(x, y, z), greens[i], 0.2, rnd)));
    out.push(merge(parts));
  }
  // 7 agrume / albero da frutto: piccolo, con frutti
  {
    const parts = [colored(trunk(0.13, 0.1, 1.5), BARK)];
    parts.push(colored(blob(1.4, 1, rnd, 0.95).translate(0, 2.5, 0), '#3c6a2b', 0.22, rnd));
    for (let k = 0; k < 9; k++) {
      const a = rnd() * Math.PI * 2, y = 1.8 + rnd() * 1.4, r = 1.25;
      parts.push(colored(new THREE.OctahedronGeometry(0.11, 0).translate(Math.cos(a) * r, y, Math.sin(a) * r), k % 3 ? '#e8c22c' : '#e98a22'));
    }
    out.push(merge(parts));
  }
  // 8 palma: stipite ad anelli e fronde ricadenti
  {
    const parts = [];
    for (let k = 0; k < 7; k++) parts.push(colored(trunk(0.27 - k * 0.012, 0.25 - k * 0.012, 1.08).translate(0, k * 1.06, 0), k % 2 ? '#7a6347' : '#6a5440'));
    for (let k = 0; k < 11; k++) {
      const a = (k / 11) * Math.PI * 2 + rnd() * 0.3, L = 2.6 + rnd() * 0.6;
      const g = new THREE.BufferGeometry();
      // fronda: due falde a V che si piegano verso il basso
      const pts = [];
      const seg = 4;
      for (let s = 0; s < seg; s++) {
        const t0 = s / seg, t1 = (s + 1) / seg;
        const y0 = 7.6 + Math.sin(t0 * 2.4) * 1.0 - t0 * t0 * 1.6, y1 = 7.6 + Math.sin(t1 * 2.4) * 1.0 - t1 * t1 * 1.6;
        const w0 = 0.55 * Math.sin(Math.PI * Math.min(1, t0 + 0.15)), w1 = 0.55 * Math.sin(Math.PI * Math.min(1, t1 + 0.15));
        const x0 = t0 * L, x1 = t1 * L;
        pts.push(x0, y0, 0, x1, y1, 0, x1, y1 - 0.18, w1, x0, y0, 0, x1, y1 - 0.18, w1, x0, y0 - 0.18, w0);
        pts.push(x0, y0, 0, x0, y0 - 0.18, -w0, x1, y1 - 0.18, -w1, x0, y0, 0, x1, y1 - 0.18, -w1, x1, y1, 0);
      }
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      g.rotateY(a);
      g.computeVertexNormals();
      parts.push(colored(g, '#4c7a34', 0.25, rnd));
    }
    out.push(merge(parts));
  }
  // 9 salice: cupola con chioma ricadente
  {
    const parts = [colored(trunk(0.4, 0.3, 3.0), BARK_O)];
    for (let k = 0; k < 4; k++) parts.push(colored(branch(2.4, 0.14, k * 1.57, 0.55, 2.7), BARK_O));
    parts.push(colored(blob(3.0, 1, rnd, 0.55).translate(0, 6.6, 0), '#7d9a4a', 0.2, rnd));
    // tende pendenti
    const skirt = new THREE.CylinderGeometry(3.1, 3.4, 4.2, 14, 3, true).translate(0, 4.4, 0);
    const p = skirt.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 3) p.setY(i, p.getY(i) + (Math.sin(i * 1.7) * 0.5 + 0.5) * 1.2);
    parts.push(colored(skirt, '#86a352', 0.25, rnd));
    out.push(merge(parts));
  }
  for (const g of out) g.computeVertexNormals();
  return out;
}

// sagome lontane (LOD): poche facce, stessi colori e proporzioni delle specie vicine
export function buildTreeLowGeometries(merge) {
  const rnd = mulberry32(7);
  const tr = (h, r, col) => colored(new THREE.CylinderGeometry(r * 0.7, r, h, 3, 1, true).translate(0, h / 2, 0), col);
  const ball = (r, y, col, sy = 1) => colored(new THREE.IcosahedronGeometry(r, 0).scale(1, sy, 1).translate(0, y, 0), col, 0.2, rnd);
  const cone = (r, h, y, col) => colored(new THREE.ConeGeometry(r, h, 6, 1, true).translate(0, y + h / 2, 0), col, 0.2, rnd);
  const out = [
    merge([tr(3.6, 0.26, '#5b4330'), ball(2.9, 5.7, '#4a6c2f', 0.95)]),
    merge([tr(0.8, 0.15, '#5b4330'), cone(1.0, 10.6, 0.4, '#2d4527')]),
    merge([tr(2.4, 0.28, '#8b8070'), ball(1.8, 9.8, '#5f7d34', 3.8)]),
    merge([tr(9.6, 0.3, '#6a4a34'), ball(4.6, 11.2, '#3b5a2b', 0.4)]),
    merge([tr(2, 0.3, '#5b4330'), cone(3.2, 10.5, 1.5, '#2c4a30')]),
    merge([tr(1.6, 0.3, '#6f6656'), ball(2.0, 3.5, '#7c8b5b', 0.75)]),
    merge([tr(5.2, 0.36, '#8b8070'), ball(3.7, 8.5, '#5f7f3a', 0.9)]),
    merge([tr(1.5, 0.12, '#5b4330'), ball(1.4, 2.5, '#3c6a2b')]),
    merge([tr(7.4, 0.25, '#6a5440'), ball(2.4, 7.8, '#4c7a34', 0.45)]),
    merge([tr(3, 0.38, '#6f6656'), ball(3.2, 5.8, '#7d9a4a', 0.95)]),
  ];
  for (const g of out) g.computeVertexNormals();
  return out;
}

// colore di variazione per istanza (moltiplica il colore della specie): stagione/salute
export function treeTint(type, sh, out) {
  const k = 0.82 + sh * 0.3;
  if (type === 5) return out.setRGB(k, k, k * 1.02);
  return out.setRGB(k * (0.95 + sh * 0.1), k, k * (0.92 + (1 - sh) * 0.1));
}
