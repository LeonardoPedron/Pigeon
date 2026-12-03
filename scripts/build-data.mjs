// Converte i dati grezzi OSM + DEM nel formato del gioco:
//   data/world.json  – edifici, strade, aree, corsi d'acqua, POI, civici, confine (metri locali, 1 unità = 1 m)
//   data/height.bin  – heightmap del terreno (Int16, decimetri) con intestazione in world.json
// Proiezione: piano tangente locale centrato sul comune (errore < 0,1 % sull'area di gioco).
import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { PNG } from 'pngjs';

const RAW = path.resolve('data/raw');
const OUT = path.resolve('data');
const BOUNDARY_REL = '44798'; // relation OSM "Rovolon" admin_level=8

// ---------------------------------------------------------------- parsing
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  isArray: (n) => ['node', 'way', 'relation', 'tag', 'nd', 'member'].includes(n),
});
const nodes = new Map(), ways = new Map(), rels = new Map();
for (const f of fs.readdirSync(path.join(RAW, 'osm'))) {
  const o = parser.parse(fs.readFileSync(path.join(RAW, 'osm', f), 'utf8')).osm;
  for (const n of o.node || []) nodes.set(n.id, n);
  for (const w of o.way || []) ways.set(w.id, w);
  for (const r of o.relation || []) rels.set(r.id, r);
}
const tagsOf = (e) => {
  if (e._t) return e._t;
  const t = {};
  for (const x of e.tag || []) t[x.k] = x.v;
  return (e._t = t);
};
console.log('raw', nodes.size, 'nodes', ways.size, 'ways', rels.size, 'relations');

// ---------------------------------------------------------------- projection
const boundaryRel = rels.get(BOUNDARY_REL);
if (!boundaryRel) throw new Error('boundary relation missing');

function wayLatLon(w) {
  const out = [];
  for (const nd of w.nd) {
    const n = nodes.get(nd.ref);
    if (n) out.push([+n.lat, +n.lon, nd.ref]);
  }
  return out;
}
// Unisce le way di una multipolygon in anelli chiusi
function assembleRings(memberWays) {
  const segs = memberWays.map((w) => wayLatLon(w)).filter((s) => s.length >= 2);
  const rings = [];
  while (segs.length) {
    let ring = segs.shift();
    let guard = 0;
    while (ring[0][2] !== ring[ring.length - 1][2] && guard++ < 10000) {
      const end = ring[ring.length - 1][2];
      let idx = segs.findIndex((s) => s[0][2] === end || s[s.length - 1][2] === end);
      if (idx < 0) break;
      let s = segs.splice(idx, 1)[0];
      if (s[0][2] !== end) s = s.slice().reverse();
      ring = ring.concat(s.slice(1));
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

const bRings = assembleRings(boundaryRel.member.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => ways.get(m.ref)).filter(Boolean));
let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
for (const r of bRings) for (const [la, lo] of r) {
  minLat = Math.min(minLat, la); maxLat = Math.max(maxLat, la);
  minLon = Math.min(minLon, lo); maxLon = Math.max(maxLon, lo);
}
const lat0 = (minLat + maxLat) / 2, lon0 = (minLon + maxLon) / 2;
const phi = (lat0 * Math.PI) / 180;
const KLAT = 111132.954 - 559.822 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi);
const KLON = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi);
const px = (lon) => (lon - lon0) * KLON;
const pz = (lat) => -(lat - lat0) * KLAT; // nord = -z
const r1 = (v) => Math.round(v * 10) / 10;

const bx0 = px(minLon), bx1 = px(maxLon), bz0 = pz(maxLat), bz1 = pz(minLat);
const MARGIN = 400;
const inMargin = (x, z) => x > bx0 - MARGIN && x < bx1 + MARGIN && z > bz0 - MARGIN && z < bz1 + MARGIN;
console.log('boundary extent m', (bx1 - bx0).toFixed(0), 'x', (bz1 - bz0).toFixed(0));

const ringXZ = (ring) => {
  const out = [];
  for (const [la, lo] of ring) out.push(r1(px(lo)), r1(pz(la)));
  // rimuovi ultimo punto duplicato
  if (out.length >= 4 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2;
  return out;
};
const anyIn = (flat) => {
  for (let i = 0; i < flat.length; i += 2) if (inMargin(flat[i], flat[i + 1])) return true;
  return false;
};
function area(flat) {
  let a = 0;
  for (let i = 0, n = flat.length; i < n; i += 2) {
    const j = (i + 2) % n;
    a += flat[i] * flat[j + 1] - flat[j] * flat[i + 1];
  }
  return a / 2;
}
function centroid(flat) {
  let x = 0, z = 0;
  const n = flat.length / 2;
  for (let i = 0; i < flat.length; i += 2) { x += flat[i]; z += flat[i + 1]; }
  return [r1(x / n), r1(z / n)];
}
function pointInPoly(x, z, flat) {
  let inside = false;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const xi = flat[i], zi = flat[i + 1], xj = flat[j], zj = flat[j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
const boundary = bRings.map(ringXZ);
const inBoundary = (x, z) => boundary.some((r) => pointInPoly(x, z, r));

// ---------------------------------------------------------------- buildings
const KIND_MAP = {
  house: 'house', detached: 'house', semidetached_house: 'house', terrace: 'house', residential: 'house', bungalow: 'house', villa: 'villa',
  apartments: 'apartments', farm: 'farm', barn: 'barn', farm_auxiliary: 'barn', stable: 'barn', cowshed: 'barn', greenhouse: 'greenhouse',
  church: 'church', chapel: 'chapel', cathedral: 'church', bell_tower: 'tower', tower: 'tower', campanile: 'tower',
  industrial: 'industrial', warehouse: 'industrial', manufacture: 'industrial', commercial: 'commercial', retail: 'commercial', supermarket: 'commercial',
  school: 'school', kindergarten: 'school', public: 'public', civic: 'public', government: 'public', townhall: 'public',
  garage: 'garage', garages: 'garage', shed: 'shed', carport: 'shed', hut: 'shed', roof: 'roof', service: 'shed', ruins: 'ruins', castle: 'castle',
};
const buildings = [];
function addBuilding(t, outer, holes, id) {
  const pts = ringXZ(outer);
  if (pts.length < 6 || !anyIn(pts)) return;
  let a = area(pts);
  if (a < 0) { // vogliamo CCW nel piano x,z con z verso sud => area positiva
    const rev = [];
    for (let i = pts.length - 2; i >= 0; i -= 2) rev.push(pts[i], pts[i + 1]);
    pts.splice(0, pts.length, ...rev);
    a = -a;
  }
  if (a < 4) return;
  let kind = KIND_MAP[t.building] || (t['building'] === 'yes' ? 'yes' : 'yes');
  if (t.man_made === 'tower' || t.tower) kind = 'tower';
  if (t.amenity === 'place_of_worship' && kind === 'yes') kind = a > 150 ? 'church' : 'chapel';
  if (kind === 'yes') {
    if (t.shop || t.amenity) kind = 'commercial';
    else if (a < 25) kind = 'shed';
    else if (a > 1500) kind = 'industrial';
    else kind = 'house';
  }
  let levels = parseFloat(t['building:levels']);
  let h = parseFloat(t.height);
  const defaults = { house: 2, villa: 2, apartments: 3, farm: 2, barn: 1.6, greenhouse: 1, church: 4, chapel: 2, tower: 8, industrial: 2.4, commercial: 2, school: 2, public: 2, garage: 1, shed: 1, roof: 1, ruins: 1, castle: 3 };
  if (!levels) levels = defaults[kind] || 2;
  if (kind === 'house' && a > 300 && !t['building:levels']) levels = 3;
  if (!h) h = levels * 3 + (kind === 'tower' ? 4 : 0.4);
  if (kind === 'shed' || kind === 'garage') h = Math.min(h, 3);
  if (kind === 'tower' && h < 18) h = Math.max(h, 22);
  let roof = t['roof:shape'];
  if (!roof || !['flat', 'gabled', 'hipped', 'pyramidal'].includes(roof)) {
    if (['industrial', 'commercial', 'greenhouse', 'roof', 'ruins'].includes(kind) && a > 300) roof = 'flat';
    else if (kind === 'tower') roof = 'pyramidal';
    else if (kind === 'church' || kind === 'chapel' || kind === 'barn' || kind === 'garage' || kind === 'shed') roof = 'gabled';
    else roof = a > 900 ? 'flat' : (id % 3 === 0 ? 'gabled' : 'hipped');
  }
  const b = { p: pts, h: r1(h), k: kind, r: roof[0], _t: t, _a: a, _id: id };
  if (holes && holes.length) b.hl = holes.map(ringXZ).filter((x) => x.length >= 6);
  if (t.name) b.n = t.name;
  if (t['addr:housenumber']) b.a = [t['addr:street'] || '', t['addr:housenumber']];
  const col = t['building:colour'] || t['building:color'];
  if (col) b.c = col;
  // materiali e tetto reali, quando mappati
  const MAT = { brick: 'b', stone: 's', wood: 'w', metal: 'm', concrete: 'c', glass: 'g', plaster: 'p', timber_framing: 'w', plastic: 'm' };
  if (MAT[t['building:material']]) b.mt = MAT[t['building:material']];
  const rc = t['roof:colour'] || t['roof:color'];
  if (rc) b.rc = rc;
  const RM = { roof_tiles: 't', tiles: 't', metal: 'm', concrete: 'c', glass: 'g', tar_paper: 'c', slate: 's', eternit: 'e', asbestos: 'e', solar_panels: 'v', grass: 'v' };
  if (RM[t['roof:material']]) b.rm = RM[t['roof:material']];
  if (t['roof:levels']) b.rl = parseFloat(t['roof:levels']) || undefined;
  const yr = parseInt(t.start_date || t.year_of_construction || '', 10);
  if (t.historic || t.heritage || (yr && yr < 1920)) b.hi = 1;
  if (t.shop) b.shop = t.shop;
  if (t.cuisine) b.cu = t.cuisine.split(';')[0];
  if (t.shop || t.amenity || t.office || t.craft || t.tourism) b.poi = t.shop || t.amenity || t.office || t.craft || t.tourism;
  if (t.amenity === 'place_of_worship' || kind === 'church') b.poi = b.poi || 'place_of_worship';
  buildings.push(b);
}
for (const w of ways.values()) {
  const t = tagsOf(w);
  if (!t.building || t.building === 'no') continue;
  if (w.nd[0].ref !== w.nd[w.nd.length - 1].ref) continue;
  addBuilding(t, wayLatLon(w), null, +w.id);
}
for (const r of rels.values()) {
  const t = tagsOf(r);
  if (t.type !== 'multipolygon' || !t.building) continue;
  const outers = assembleRings(r.member.filter((m) => m.type === 'way' && m.role === 'outer').map((m) => ways.get(m.ref)).filter(Boolean));
  const inners = assembleRings(r.member.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => ways.get(m.ref)).filter(Boolean));
  for (const o of outers) addBuilding(t, o, inners, +r.id);
}
console.log('buildings', buildings.length);

// ---------------------------------------------------------------- DBT/CTRN Regione del Veneto: tipologia e uso ufficiali
// edi_ty: 01 edificio, 03 rudere, 13/05 baracca o tettoia. edi_uso: 01 residenziale, 0102 autorimessa, 08 industriale,
// 09 agricolo, 05 culto, 0303 istruzione, 02/03 pubblico, 10 sport, 07 commerciale (codici verificati incrociandoli con OSM).
const ctrnFile = path.join(RAW, 'ctrn/edifici.json');
const ctrn = fs.existsSync(ctrnFile) ? JSON.parse(fs.readFileSync(ctrnFile, 'utf8')) : [];
const bGrid = new Map();
const gkey = (x, z) => Math.floor(x / 40) + ',' + Math.floor(z / 40);
buildings.forEach((b, i) => { const [x, z] = centroid(b.p); b._c = [x, z]; const k = gkey(x, z); if (!bGrid.has(k)) bGrid.set(k, []); bGrid.get(k).push(i); });
const nearB = (x, z) => { const out = []; const gx = Math.floor(x / 40), gz = Math.floor(z / 40); for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const i of bGrid.get(gx + dx + ',' + (gz + dz)) || []) out.push(i); return out; };
let ctMatched = 0, ctAdded = 0;
const extra = [];
// scostamento sistematico DBT -> OSM (riproiezione Gauss-Boaga): media sulle coppie di edifici con baricentri vicini
let sdx = 0, sdz = 0, sk = 0;
for (const f of ctrn) {
  const flat = ringXZ(f.g[0].map((c) => [c[1], c[0], null]));
  if (flat.length < 6) continue;
  const [cx, cz] = centroid(flat);
  let bd = 4, best = null;
  for (const i of nearB(cx, cz)) {
    const [ox, oz] = buildings[i]._c;
    const d = Math.hypot(ox - cx, oz - cz);
    if (d < bd) { bd = d; best = [ox - cx, oz - cz]; }
  }
  if (best) { sdx += best[0]; sdz += best[1]; sk++; }
}
const offX = sk > 50 ? sdx / sk : 0, offZ = sk > 50 ? sdz / sk : 0;
const STATS = { osmBuildings: buildings.length, dbtOffset: [r1(offX), r1(offZ)] };
console.log('CTRN: scostamento medio rispetto a OSM', offX.toFixed(2), offZ.toFixed(2), 'm su', sk, 'coppie');
for (const f of ctrn) {
  for (const poly of f.g) {
    const ring = poly.map((c) => [c[1] - offZ / KLAT, c[0] + offX / KLON, null]);
    const flat = ringXZ(ring);
    if (flat.length < 6) continue;
    const [cx, cz] = centroid(flat);
    let hit = -1;
    for (const i of nearB(cx, cz)) {
      const b = buildings[i];
      if (pointInPoly(cx, cz, b.p) || pointInPoly(b._c[0], b._c[1], flat)) { hit = i; break; }
    }
    if (hit >= 0) { if (!buildings[hit].ct) { buildings[hit].ct = { t: f.t, u: f.u }; ctMatched++; } }
    else if (inMargin(cx, cz) && Math.abs(area(flat)) > 6) extra.push({ ring, ct: { t: f.t, u: f.u } });
  }
}
for (const e of extra) {
  const n0 = buildings.length;
  addBuilding({ building: 'yes' }, e.ring, null, 900000000 + n0);
  if (buildings.length > n0) { buildings[n0].ct = e.ct; buildings[n0].src = 'ctrn'; ctAdded++; }
}
console.log('CTRN: abbinati', ctMatched, 'aggiunti (mancanti in OSM)', ctAdded);
STATS.dbtMatched = ctMatched;
STATS.dbtAdded = ctAdded;

// densità edilizia (per distinguere centro paese e campagna)
const dGrid = new Map();
for (const b of buildings) { const [x, z] = b._c || centroid(b.p); b._c = [x, z]; const k = Math.floor(x / 60) + ',' + Math.floor(z / 60); dGrid.set(k, (dGrid.get(k) || 0) + 1); }
const density = (x, z) => { let n = 0; const gx = Math.floor(x / 60), gz = Math.floor(z / 60); for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) n += dGrid.get(gx + dx + ',' + (gz + dz)) || 0; return n; };
const hrand = (id, k) => { let h = Math.imul((id | 0) ^ (k * 0x9e3779b1), 2654435761); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return ((h >>> 0) % 10000) / 10000; };
const KIND_KEEP = new Set(['church', 'chapel', 'tower', 'greenhouse', 'school', 'public', 'castle', 'apartments', 'villa', 'industrial', 'commercial', 'garage', 'barn', 'farm', 'ruins', 'roof']);
const LEV = {};
for (const b of buildings) {
  const t = b._t || {}, a = b._a || Math.abs(area(b.p)), c = b.ct, id = b._id || 0;
  const r = (k) => hrand(id, k);
  const osm = KIND_MAP[t.building];
  let k = KIND_KEEP.has(osm) ? osm : null;
  if (t.man_made === 'tower' || t.tower || t.building === 'bell_tower') k = 'tower';
  if (t.man_made === 'silo' || t.building === 'silo') k = 'silo';
  if (t.building === 'roof' || /tettoia|pensilina/.test(t.note || '')) k = k === 'roof' || !k ? 'canopy' : k;
  if (k === 'roof') k = 'canopy';
  if (k === 'industrial' && c?.u === '09') k = 'barn';
  if (!k) {
    const note = t.note || '';
    if (c?.t === '03' || /rudere/.test(note)) k = 'ruins';
    else if (c && (c.t === '13' || c.t === '05')) k = /baracca/.test(note) ? 'shed' : a > 45 && r(1) < 0.65 ? 'canopy' : 'shed';
    else if (/baracca/.test(note) || osm === 'shed') k = a > 60 && /baracca/.test(note) === false ? 'canopy' : 'shed';
    else if (c?.u === '0102' || osm === 'garage') k = 'garage';
    else if (c?.u === '08') k = 'industrial';
    else if (c?.u === '09') k = a > 220 ? 'barn' : 'farm';
    else if (c?.u === '05' || t.amenity === 'place_of_worship') k = a > 150 ? 'church' : 'chapel';
    else if (c?.u === '0303' || c?.u === '0301') k = 'school';
    else if (c?.u === '02' || c?.u === '03') k = 'public';
    else if (c?.u === '10' || c?.u === '1002') k = 'sport';
    else if (c?.u === '07') k = 'commercial';
    else if (a < 22) k = 'shed';
    else if (a > 1500 && !c) k = 'industrial';
    else {
      const dens = density(b._c[0], b._c[1]);
      if (a > 420 || (a > 260 && dens > 30)) k = 'apartments';
      else if (a > 230) k = r(2) < 0.5 ? 'villa' : 'house';
      else k = 'house';
    }
  }
  if ((t.shop || t.amenity) && k === 'house') b.shopfront = 1;
  // piani e altezze stimate in base al tipo (OSM non ha altezze per questo comune)
  let lv = parseFloat(t['building:levels']) || 0, h = parseFloat(t.height) || 0;
  const dens = density(b._c[0], b._c[1]);
  switch (k) {
    case 'house': lv = lv || (a < 70 && r(3) < 0.35 ? 1 : dens > 35 && r(3) < 0.25 ? 3 : 2); h = h || lv * 2.95 + 0.5; break;
    case 'villa': lv = lv || (r(3) < 0.3 ? 3 : 2); h = h || lv * 3.3 + 0.8; break;
    case 'apartments': lv = lv || (dens > 40 ? 4 + Math.floor(r(3) * 2) : 3 + Math.floor(r(3) * 2)); h = h || lv * 3 + 0.6; break;
    case 'farm': lv = lv || 2; h = h || 6.8 + r(3); break;
    case 'barn': lv = 1; h = h || 6 + r(3) * 2.5; break;
    case 'industrial': lv = 1; h = h || 6.5 + r(3) * 4; break;
    case 'commercial': lv = lv || 1 + Math.floor(r(3) * 2); h = h || lv * 3.8 + 0.5; break;
    case 'garage': lv = 1; h = h || 2.6; break;
    case 'shed': lv = 1; h = h || 2.2 + r(3) * 0.8; break;
    case 'canopy': lv = 1; h = h || 3.2 + r(3) * 1.6; break;
    case 'ruins': lv = 1; h = h || 2.5 + r(3) * 3; break;
    case 'church': lv = 1; h = h || Math.max(9, Math.min(16, Math.sqrt(a) * 0.75)); break;
    case 'chapel': lv = 1; h = h || 5.5; break;
    case 'tower': lv = 1; h = h || Math.max(22, b.h || 0, 24 + r(3) * 8); break;
    case 'school': lv = lv || 2; h = h || lv * 3.6 + 0.6; break;
    case 'public': lv = lv || 2; h = h || lv * 3.5 + 0.8; break;
    case 'sport': lv = 1; h = h || 7.5; break;
    case 'silo': lv = 1; h = h || 12 + r(3) * 8; break;
    case 'greenhouse': lv = 1; h = h || 3.2; break;
    case 'castle': lv = lv || 3; h = h || 12; break;
    default: lv = lv || 2; h = h || lv * 3;
  }
  let roof = t['roof:shape'] && ['flat', 'gabled', 'hipped', 'pyramidal'].includes(t['roof:shape']) ? t['roof:shape'][0] : null;
  if (!roof) {
    roof = {
      house: r(4) < 0.62 ? 'h' : 'g', villa: 'h', apartments: r(4) < 0.2 ? 'f' : 'h', farm: r(4) < 0.5 ? 'g' : 'h', barn: 'g',
      industrial: r(4) < 0.6 ? 'f' : 'g', commercial: r(4) < 0.5 ? 'f' : 'h', garage: r(4) < 0.5 ? 'f' : 'g', shed: r(4) < 0.4 ? 'f' : 'g',
      canopy: r(4) < 0.4 ? 'f' : 'g', ruins: 'n', church: 'g', chapel: 'g', tower: 'p', school: r(4) < 0.5 ? 'f' : 'h', public: 'h',
      sport: 'g', silo: 'd', greenhouse: 'g', castle: 'f',
    }[k] || 'h';
  }
  b.k = k; b.h = r1(h); b.lv = lv; b.r = roof;
  if (t['roof:shape']) b.rT = 1; // forma del tetto dal tag OSM: build-roofs.py non la cambia
  LEV[k] = (LEV[k] || 0) + 1;
}
console.log('tipi edificio', JSON.stringify(LEV));
// insegne: POI (nodi) dentro un edificio
for (const n of nodes.values()) {
  if (!n.tag) continue;
  const t = tagsOf(n);
  const name = t.name;
  const type = t.shop ? 'shop' : ['bar', 'cafe', 'restaurant', 'pharmacy', 'post_office', 'bank', 'pub', 'ice_cream', 'fast_food'].includes(t.amenity) ? t.amenity : null;
  if (!name || !type) continue;
  const x = px(+n.lon), z = pz(+n.lat);
  for (const i of nearB(x, z)) {
    const b = buildings[i];
    if (b && pointInPoly(x, z, b.p)) { b.sign = name; b.signT = type; if (t.shop) b.shop = t.shop; if (t.cuisine) b.cu = t.cuisine.split(';')[0]; if (t.brand) b.br = t.brand; if (b.k === 'house' || b.k === 'apartments' || b.k === 'villa') b.shopfront = 1; break; }
  }
}
for (const b of buildings) if (b.n && b.poi && !b.sign && !['place_of_worship'].includes(b.poi)) { b.sign = b.n; b.signT = b.shop ? 'shop' : b.poi; }
// le insegne di un negozio con il tipo nella categoria generica
for (const b of buildings) if (b.sign && b.signT === 'shop' && !b.shop) b.shop = 'yes';

// ---------------------------------------------------------------- ingressi reali (entrance=*) sul perimetro degli edifici
let entrances = 0;
for (const n of nodes.values()) {
  if (!n.tag) continue;
  const t = tagsOf(n);
  if (!t.entrance && !t.door) continue;
  const x = px(+n.lon), z = pz(+n.lat);
  let best = null, bd = 1.5;
  for (const i of nearB(x, z)) {
    const b = buildings[i];
    for (let k = 0; k < b.p.length; k += 2) {
      const j = (k + 2) % b.p.length;
      const ax = b.p[k], az = b.p[k + 1], vx = b.p[j] - ax, vz = b.p[j + 1] - az;
      const tt = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
      const d = Math.hypot(x - ax - vx * tt, z - az - vz * tt);
      if (d < bd) { bd = d; best = b; }
    }
  }
  if (best && (!best.en || t.entrance === 'main')) { best.en = [r1(x), r1(z)]; entrances++; }
}
console.log('ingressi reali', entrances);

// ---------------------------------------------------------------- Ville Venete (catalogo IRVV della Regione del Veneto)
// Nel perimetro di ogni villa: l'edificio abitativo più grande è la villa padronale, gli annessi lunghi le barchesse.
const VV = path.join(RAW, 'veneto', 'c0802011_villevenete.json');
const villas = [];
if (fs.existsSync(VV)) {
  for (const f of JSON.parse(fs.readFileSync(VV, 'utf8')).features) {
    const pr = f.properties;
    if (!f.geometry) continue;
    const polys = f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates];
    for (const poly of polys) {
      const ring = ringXZ(poly[0].map((c) => [c[1], c[0], null]));
      if (ring.length < 6 || !anyIn(ring)) continue;
      const [cx, cz] = centroid(ring);
      const v = { n: pr.ogtd, sec: pr.rels || '', ad: pr.ubvdn || '', fr: pr.pvcf || '', p: ring, x: cx, z: cz };
      // edifici nel perimetro (allargato di 6 m: il perimetro catastale a volte taglia la facciata)
      const inside = [];
      for (const i of nearB(cx, cz).concat(...[[-60, 0], [60, 0], [0, -60], [0, 60]].map(([dx, dz]) => nearB(cx + dx, cz + dz)))) {
        const b = buildings[i];
        if (inside.includes(b)) continue;
        if (pointInPoly(b._c[0], b._c[1], ring)) inside.push(b);
      }
      const OK = (b) => !['shed', 'garage', 'canopy', 'greenhouse', 'church', 'chapel', 'tower', 'ruins'].includes(b.k) && b._a > 80;
      let main = inside.filter(OK).sort((a, b) => b._a - a._a)[0];
      // perimetro spostato rispetto alla pianta: l'edificio abitativo più vicino entro 25 m
      if (!main) {
        let bd = 25;
        for (const i of nearB(cx, cz)) { const b = buildings[i]; const d = Math.hypot(b._c[0] - cx, b._c[1] - cz); if (OK(b) && d < bd) { bd = d; main = b; } }
      }
      // annessi della villa (barchesse, rustici): nel perimetro o entro 45 m dal corpo padronale
      if (main) for (const i of nearB(main._c[0], main._c[1])) { const b = buildings[i]; if (!inside.includes(b) && Math.hypot(b._c[0] - main._c[0], b._c[1] - main._c[1]) < 45) inside.push(b); }
      if (main) {
        main.k = 'villa'; main.vv = { n: v.n, sec: v.sec }; main.hi = 1;
        main.lv = Math.max(main.lv || 0, 3); main.h = r1(Math.max(main.h, 11.5)); main.r = 'h';
        for (const b of inside) {
          if (b === main || b._a < 60) continue;
          const [x0, z0, x1, z1] = bboxOf(b.p);
          const elong = Math.max(x1 - x0, z1 - z0) / Math.max(1, Math.min(x1 - x0, z1 - z0));
          if ((['barn', 'farm'].includes(b.k) && elong > 1.5) || (['house', 'shed', 'canopy', 'industrial', 'garage'].includes(b.k) && elong > 2.2 && b._a > 80)) { b.k = 'barchessa'; b.lv = 2; b.h = r1(Math.max(b.h, 7.5)); b.r = 'g'; b.hi = 1; }
          else if (['house', 'farm', 'apartments'].includes(b.k)) b.hi = 1;
        }
        v.b = 1;
      }
      villas.push(v);
    }
  }
  console.log('Ville Venete', villas.length, 'di cui con edificio', villas.filter((v) => v.b).length, 'barchesse', buildings.filter((b) => b.k === 'barchessa').length);
}
for (const b of buildings) { delete b._t; delete b._a; delete b._id; delete b._c; }

// indice spaziale per bounding box degli edifici (civici ANNCSU)
const VEN = path.join(RAW, 'veneto');
function centerOf(flat) {
  // baricentro areale (più robusto della media dei vertici)
  let A = 0, cx = 0, cz = 0;
  for (let i = 0, n = flat.length; i < n; i += 2) {
    const j = (i + 2) % n;
    const f = flat[i] * flat[j + 1] - flat[j] * flat[i + 1];
    A += f; cx += (flat[i] + flat[j]) * f; cz += (flat[i + 1] + flat[j + 1]) * f;
  }
  if (Math.abs(A) < 1e-6) return centroid(flat);
  return [cx / (3 * A), cz / (3 * A)];
}
const BCELL = 40;
const bIdx = new Map();
function gridAdd(grid, cell, x0, z0, x1, z1, v) {
  for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++)
    for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) {
      const k = gx + ',' + gz;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(v);
    }
}
function bboxOf(flat) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < flat.length; i += 2) {
    x0 = Math.min(x0, flat[i]); x1 = Math.max(x1, flat[i]);
    z0 = Math.min(z0, flat[i + 1]); z1 = Math.max(z1, flat[i + 1]);
  }
  return [x0, z0, x1, z1];
}
function indexBuilding(b) {
  b._bb = bboxOf(b.p);
  gridAdd(bIdx, BCELL, ...b._bb, b);
}
function buildingsNear(x0, z0, x1, z1) {
  const out = new Set();
  for (let gx = Math.floor(x0 / BCELL); gx <= Math.floor(x1 / BCELL); gx++)
    for (let gz = Math.floor(z0 / BCELL); gz <= Math.floor(z1 / BCELL); gz++)
      for (const b of bIdx.get(gx + ',' + gz) || []) out.add(b);
  return out;
}
for (const b of buildings) indexBuilding(b);

// ---------------------------------------------------------------- roads (nodi condivisi -> grafo)
const ROAD_W = { motorway: 10, trunk: 8, primary: 7, secondary: 6.5, tertiary: 6, residential: 5, unclassified: 4.5, living_street: 4.5, service: 3.5, track: 3, pedestrian: 4, footway: 1.6, path: 1.4, cycleway: 2, steps: 1.6, bridleway: 1.6 };
const roadNodes = [];
const roadNodeIdx = new Map();
const roads = [];
for (const w of ways.values()) {
  const t = tagsOf(w);
  if (!t.highway || !(t.highway in ROAD_W) || t.area === 'yes') continue;
  const ll = wayLatLon(w);
  if (ll.length < 2) continue;
  const flat = [];
  for (const [la, lo] of ll) flat.push(px(lo), pz(la));
  if (!anyIn(flat)) continue;
  const idx = [];
  for (const [la, lo, id] of ll) {
    let i = roadNodeIdx.get(id);
    if (i === undefined) {
      i = roadNodes.length / 2;
      roadNodes.push(r1(px(lo)), r1(pz(la)));
      roadNodeIdx.set(id, i);
    }
    idx.push(i);
  }
  const rd = { t: t.highway, i: idx };
  if (t.name) rd.n = t.name;
  if (t.bridge && t.bridge !== 'no') rd.b = 1;
  if (t.tunnel && t.tunnel !== 'no') rd.tu = 1;
  if (t.oneway === 'yes') rd.o = 1;
  if (t.width && parseFloat(t.width)) rd.w = parseFloat(t.width);
  else if (t.lanes && parseInt(t.lanes) >= 2 && ['primary', 'secondary', 'tertiary', 'unclassified', 'residential'].includes(t.highway)) rd.w = Math.max(ROAD_W[t.highway], parseInt(t.lanes) * 3);
  if (t.lanes) rd.l = parseInt(t.lanes) || undefined;
  if (t.surface) rd.s = t.surface;
  if (t.footway === 'sidewalk') rd.sw = 1;
  const swt = t.sidewalk || t['sidewalk:both'];
  if (swt) rd.sd = { both: 'b', left: 'l', right: 'r', no: 'n', none: 'n', separate: 'n' }[swt];
  if (t['sidewalk:left'] === 'yes') rd.sd = rd.sd === 'r' ? 'b' : 'l';
  if (t['sidewalk:right'] === 'yes') rd.sd = rd.sd === 'l' ? 'b' : 'r';
  if (t.lit === 'yes') rd.lt = 1;
  if (t.layer) rd.y = parseInt(t.layer) || undefined;
  roads.push(rd);
}
console.log('roads', roads.length, 'road nodes', roadNodes.length / 2);

// ---------------------------------------------------------------- nomi delle vie
// Normalizzazione per confrontare nomi scritti in modo diverso (OSM "Via Ca' Bologna", ANNCSU "VIA CA' BOLOGNA")
const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12, XIII: 13, XX: 20, XXIII: 23, XXIV: 24, XXV: 25 };
const ORD = { PRIMO: 1, SECONDO: 2, TERZO: 3, QUARTO: 4, QUINTO: 5, SESTO: 6, SETTIMO: 7, OTTAVO: 8, NONO: 9, DECIMO: 10, VENTESIMO: 20, VENTITREESIMO: 23, VENTIQUATTRESIMO: 24, VENTICINQUESIMO: 25 };
const normStreet = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
  .replace(/[.'’`\-,]/g, ' ').split(/\s+/).filter(Boolean)
  .map((w) => ROMAN[w] ?? ORD[w] ?? w).filter((w) => !['DI', 'DEL', 'DELLA', 'DEI', 'DELLE', 'DEGLI', 'D', 'S', 'SAN', 'SANTA', 'SANTO'].includes(w)).join(' ');
const LOWER = new Set(['di', 'del', 'della', 'dei', 'delle', 'degli', 'dello', 'da', 'dal', 'dalla', 'a', 'al', 'alla', 'alle', 'ai', 'agli', 'e', 'in', 'sul', 'sulla', 'per', 'con', 'tra', 'fra']);
const ACC = { A: 'à', E: 'è', I: 'ì', O: 'ò', U: 'ù' };
const titleCase = (s) => s.toLowerCase()
  .replace(/([aeiou])'(?=\s|$)/g, (m, v, o, str) => (/(^|\s)ca'$/.test(str.slice(0, o + 2)) ? m : ACC[v.toUpperCase()])) // FUA' -> fuà, ma CA' resta
  .split(/(\s+|'|\()/).map((w, i) => (i > 0 && LOWER.has(w)) || !w.trim() || w === "'" || w === '(' ? w : w[0].toUpperCase() + w.slice(1)).join('')
  .replace(/\b(Xx|Xxiii|Iv|Ii|Iii|Xxiv|Xxv|Sp|Sr|Ss)\b/g, (m) => m.toUpperCase())
  .replace(/\((\w\w)\)/g, (m, p) => '(' + p.toUpperCase() + ')');
const osmNameByKey = new Map();
for (const r of roads) if (r.n) osmNameByKey.set(normStreet(r.n), r.n);

// grafo stradale regionale: nomi ufficiali per le strade OSM senza nome
const vSegs = [];
const vGrid = new Map();
const VCELL = 40;
if (fs.existsSync(path.join(VEN, 'strade.json'))) {
  for (const f of JSON.parse(fs.readFileSync(path.join(VEN, 'strade.json'), 'utf8')).features) {
    const nm = f.properties.nome || f.properties.percorsoam;
    if (!nm || !f.geometry || /^(SENZA|STRADA SENZA|N\.?D|-|ST\d)/i.test(nm)) continue;
    const name = osmNameByKey.get(normStreet(nm)) || titleCase(nm);
    const lines = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
    for (const ln of lines) for (let k = 0; k + 1 < ln.length; k++) {
      const ax = px(ln[k][0]), az = pz(ln[k][1]), bx = px(ln[k + 1][0]), bz = pz(ln[k + 1][1]);
      const si = vSegs.push({ ax, az, bx, bz, name }) - 1;
      gridAdd(vGrid, VCELL, Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), si);
    }
  }
}
function nearestVSeg(x, z, maxD) {
  let best = null, bd = maxD;
  const gx = Math.floor(x / VCELL), gz = Math.floor(z / VCELL);
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++)
    for (const si of vGrid.get(gx + dx + ',' + (gz + dz)) || []) {
      const s = vSegs[si];
      const vx = s.bx - s.ax, vz = s.bz - s.az, L2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * vx + (z - s.az) * vz) / L2));
      const d = Math.hypot(x - s.ax - vx * t, z - s.az - vz * t);
      if (d < bd) { bd = d; best = s; }
    }
  return best;
}
let named0 = 0;
if (vSegs.length) {
  for (const r of roads) {
    if (r.n || !['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'service', 'track'].includes(r.t)) continue;
    // la strada OSM prende il nome regionale se la maggior parte dei suoi punti è vicina alla stessa via
    const votes = new Map();
    let n = 0;
    for (let k = 0; k + 1 < r.i.length; k++) {
      const ax = roadNodes[r.i[k] * 2], az = roadNodes[r.i[k] * 2 + 1], bx = roadNodes[r.i[k + 1] * 2], bz = roadNodes[r.i[k + 1] * 2 + 1];
      const L = Math.hypot(bx - ax, bz - az);
      for (let s = 0; s < L; s += 10) {
        const x = ax + ((bx - ax) * s) / L, z = az + ((bz - az) * s) / L;
        const v = nearestVSeg(x, z, 12);
        n++;
        if (v) votes.set(v.name, (votes.get(v.name) || 0) + 1);
      }
    }
    let best = null, bv = 0;
    for (const [k, v] of votes) if (v > bv) { bv = v; best = k; }
    if (best && bv >= 2 && bv / n >= 0.6) { r.n = best; r.nv = 1; named0++; }
  }
  for (const r of roads) if (r.n && !osmNameByKey.has(normStreet(r.n))) osmNameByKey.set(normStreet(r.n), r.n);
}
STATS.roadsNamedFromRegion = named0;
console.log('strade OSM senza nome a cui è stato dato il nome regionale:', named0);

// ---------------------------------------------------------------- areas (landcover)
function areaClass(t) {
  const lu = t.landuse, na = t.natural, le = t.leisure, am = t.amenity;
  if (na === 'water' || lu === 'reservoir' || lu === 'basin' || t.water) return 'water';
  if (na === 'wood' || lu === 'forest') return 'forest';
  if (na === 'scrub' || na === 'heath') return 'scrub';
  if (lu === 'vineyard') return 'vineyard';
  if (lu === 'orchard') return 'orchard';
  if (lu === 'farmland' || lu === 'farmyard' || lu === 'greenhouse_horticulture' || lu === 'plant_nursery') return lu === 'farmyard' ? 'farmyard' : 'farmland';
  if (lu === 'meadow' || lu === 'grass' || na === 'grassland' || lu === 'village_green' || le === 'garden' || le === 'park' || lu === 'recreation_ground') return 'grass';
  if (le === 'pitch' || le === 'sports_centre' || le === 'stadium') return 'pitch';
  if (lu === 'residential') return 'residential';
  if (lu === 'industrial' || lu === 'commercial' || lu === 'retail' || lu === 'construction') return 'industrial';
  if (lu === 'cemetery' || am === 'grave_yard') return 'cemetery';
  if (am === 'parking' || t.highway === 'pedestrian' || (t.area === 'yes' && t.highway) || am === 'marketplace' || t.place === 'square') return 'paved';
  if (na === 'bare_rock' || lu === 'quarry') return 'rock';
  return null;
}
const areas = [];
// tipo di bosco e di frutteto, superficie delle aree pavimentate
function areaExtra(a, t) {
  const lt = t.leaf_type;
  if (lt) a.lt = lt === 'needleleaved' ? 'n' : lt === 'mixed' ? 'm' : 'b';
  const tr = (t.trees || t.produce || t.species || t.genus || '').toLowerCase();
  if (/olive|olea/.test(tr)) a.tr = 'olive';
  else if (/citrus|lemon/.test(tr)) a.tr = 'citrus';
  if (a.c === 'paved') {
    if (t.surface) a.s = t.surface;
    if (t.amenity === 'parking') a.pk = 1;
    if (t.name) a.n = t.name;
  }
  if (t.landuse === 'cemetery' || t.amenity === 'grave_yard') a.cem = 1;
  return a;
}
for (const w of ways.values()) {
  const t = tagsOf(w);
  if (t.building) continue;
  const c = areaClass(t);
  if (!c || w.nd[0].ref !== w.nd[w.nd.length - 1].ref) continue;
  const p = ringXZ(wayLatLon(w));
  if (p.length >= 6 && anyIn(p)) areas.push(areaExtra({ c, p }, t));
}
for (const r of rels.values()) {
  const t = tagsOf(r);
  if (t.type !== 'multipolygon' || t.building) continue;
  const c = areaClass(t);
  if (!c) continue;
  const outers = assembleRings(r.member.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => ways.get(m.ref)).filter(Boolean));
  const inners = assembleRings(r.member.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => ways.get(m.ref)).filter(Boolean));
  for (const o of outers) {
    const p = ringXZ(o);
    if (p.length >= 6 && anyIn(p)) areas.push(areaExtra({ c, p, h: inners.map(ringXZ) }, t));
  }
}
// disegna prima le aree grandi
areas.sort((a, b) => Math.abs(area(b.p)) - Math.abs(area(a.p)));
console.log('areas', areas.length);

// ---------------------------------------------------------------- waterways, trees
const WW = { river: 12, stream: 3, canal: 6, ditch: 1.5, drain: 1.5 };
const waterways = [];
for (const w of ways.values()) {
  const t = tagsOf(w);
  if (t.waterway in WW) {
    const flat = ringXZ(wayLatLon(w));
    if (flat.length >= 4 && anyIn(flat)) waterways.push({ t: t.waterway, p: flat, n: t.name });
  }
}

// ---------------------------------------------------------------- dettagli: recinzioni, muri, linee elettriche, arredo urbano
const barriers = [];
const power = { lines: [], supports: [] };
const furniture = [];
const pools = [];
const supportSeen = new Set();
for (const w of ways.values()) {
  const t = tagsOf(w);
  if (['fence', 'wall', 'retaining_wall', 'hedge', 'guard_rail', 'city_wall'].includes(t.barrier)) {
    const flat = ringXZ(wayLatLon(w));
    if (w.nd[0].ref === w.nd[w.nd.length - 1].ref && flat.length >= 4) flat.push(flat[0], flat[1]);
    if (flat.length >= 4 && anyIn(flat)) barriers.push({ t: t.barrier === 'city_wall' ? 'wall' : t.barrier, p: flat, h: parseFloat(t.height) || undefined });
  }
  if (t.power === 'line' || t.power === 'minor_line') {
    const ll = wayLatLon(w);
    const flat = [];
    for (const [la, lo] of ll) flat.push(r1(px(lo)), r1(pz(la)));
    if (flat.length < 4 || !anyIn(flat)) continue;
    const big = t.power === 'line';
    power.lines.push({ p: flat, big: big ? 1 : 0, c: Math.min(6, parseInt(t.cables) || (big ? 3 : 3)) });
    for (const [la, lo, id] of ll) {
      if (supportSeen.has(id)) continue;
      supportSeen.add(id);
      const nt = nodes.get(id) ? tagsOf(nodes.get(id)) : {};
      power.supports.push(r1(px(lo)), r1(pz(la)), nt.power === 'tower' || big ? 1 : 0);
    }
  }
  if (t.leisure === 'swimming_pool' && w.nd[0].ref === w.nd[w.nd.length - 1].ref) {
    const p = ringXZ(wayLatLon(w));
    if (p.length >= 6 && anyIn(p)) pools.push(p);
  }
}
const FURN = { street_lamp: 'lamp', crossing: 'crossing', stop: 'stop', give_way: 'giveway', bus_stop: 'bus', traffic_signals: 'signals' };
for (const n of nodes.values()) {
  if (!n.tag) continue;
  const t = tagsOf(n);
  const x = r1(px(+n.lon)), z = r1(pz(+n.lat));
  if (!inMargin(x, z)) continue;
  let f = FURN[t.highway] || null;
  if (!f && t.historic === 'wayside_shrine') f = 'shrine';
  if (!f && t.historic === 'wayside_cross') f = 'cross';
  if (!f && t.amenity === 'bench') f = 'bench';
  if (!f && (t.amenity === 'fountain' || t.amenity === 'drinking_water')) f = 'fountain';
  if (!f && t.amenity === 'waste_basket') f = 'bin';
  if (!f && t.leisure === 'picnic_table') f = 'picnic';
  if (!f && t.barrier === 'gate') f = 'gate';
  if (!f && t.leisure === 'playground') f = 'playground';
  if (!f && t.amenity === 'post_box') f = 'postbox';
  if (!f && t.amenity === 'recycling') f = 'recycling';
  if (!f && t.man_made === 'mast') f = 'mast';
  if (!f) continue;
  const it = { t: f, x, z };
  if (t.name && (f === 'bus' || f === 'shrine')) it.n = t.name;
  furniture.push(it);
}
console.log('dettagli: barriere', barriers.length, 'linee elettriche', power.lines.length, 'sostegni', power.supports.length / 3, 'arredo', furniture.length, 'piscine', pools.length);

// ---------------------------------------------------------------- POI & indirizzi
const pois = [];
const addresses = [];
for (const n of nodes.values()) {
  if (!n.tag) continue;
  const t = tagsOf(n);
  const x = r1(px(+n.lon)), z = r1(pz(+n.lat));
  if (!inMargin(x, z)) continue;
  if (t['addr:housenumber']) addresses.push({ x, z, s: t['addr:street'] || t['addr:place'] || '', n: t['addr:housenumber'] });
  const type = t.shop ? 'shop:' + t.shop : t.amenity ? t.amenity : t.tourism ? 'tourism:' + t.tourism : t.craft ? 'craft:' + t.craft : t.office ? 'office' : t.historic ? 'historic:' + t.historic : t.place ? 'place:' + t.place : t.natural === 'peak' ? 'peak' : t.man_made ? 'man_made:' + t.man_made : null;
  if (!type) continue;
  if (['bench', 'waste_basket', 'recycling', 'parking_entrance', 'vending_machine'].includes(type) && !t.name) {
    if (type === 'bench') pois.push({ x, z, t: 'bench' });
    continue;
  }
  if (type === 'information' && t.information !== 'board') continue;
  const p = { x, z, t: type };
  if (t.name) p.n = t.name;
  if (t.ele) p.e = parseFloat(t.ele);
  pois.push(p);
}
for (const b of buildings) {
  if (b.a) {
    const [x, z] = centroid(b.p);
    addresses.push({ x, z, s: b.a[0], n: b.a[1], b: 1 });
  }
  if (b.poi) {
    const [x, z] = centroid(b.p);
    const p = { x, z, t: b.poi, b: 1 };
    if (b.n || b.poi === 'place_of_worship') p.n = b.n || 'Chiesa';
    pois.push(p);
  }
}
console.log('pois', pois.length, 'real addresses', addresses.length);

// ---------------------------------------------------------------- civici stimati
// Per gli edifici abitativi senza civico in OSM assegna un numero stimato lungo la via
// più vicina (dispari a sinistra, pari a destra, crescente dall'inizio della via).
const named = roads.filter((r) => r.n && !['footway', 'path', 'track', 'cycleway', 'steps'].includes(r.t));
const streetReal = new Map();
for (const a of addresses) if (a.s) streetReal.set(a.s, (streetReal.get(a.s) || 0) + 1);
// griglia segmenti
const SEG_CELL = 50;
const segGrid = new Map();
const streetLen = new Map();
const streetSegs = [];
for (const r of named) {
  let s0 = streetLen.get(r.n) || 0;
  for (let k = 0; k + 1 < r.i.length; k++) {
    const ax = roadNodes[r.i[k] * 2], az = roadNodes[r.i[k] * 2 + 1], bx = roadNodes[r.i[k + 1] * 2], bz = roadNodes[r.i[k + 1] * 2 + 1];
    const L = Math.hypot(bx - ax, bz - az);
    const seg = { ax, az, bx, bz, L, s0, name: r.n };
    const si = streetSegs.push(seg) - 1;
    s0 += L;
    const minx = Math.floor(Math.min(ax, bx) / SEG_CELL), maxx = Math.floor(Math.max(ax, bx) / SEG_CELL);
    const minz = Math.floor(Math.min(az, bz) / SEG_CELL), maxz = Math.floor(Math.max(az, bz) / SEG_CELL);
    for (let gx = minx; gx <= maxx; gx++) for (let gz = minz; gz <= maxz; gz++) {
      const key = gx + ',' + gz;
      if (!segGrid.has(key)) segGrid.set(key, []);
      segGrid.get(key).push(si);
    }
  }
  streetLen.set(r.n, s0);
}
function nearestStreet(x, z, maxD) {
  const gx = Math.floor(x / SEG_CELL), gz = Math.floor(z / SEG_CELL);
  let best = null, bd = maxD;
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    for (const si of segGrid.get(gx + dx + ',' + (gz + dz)) || []) {
      const s = streetSegs[si];
      const vx = s.bx - s.ax, vz = s.bz - s.az;
      let t = ((x - s.ax) * vx + (z - s.az) * vz) / (s.L * s.L || 1);
      t = Math.max(0, Math.min(1, t));
      const qx = s.ax + vx * t, qz = s.az + vz * t;
      const d = Math.hypot(x - qx, z - qz);
      if (d < bd) {
        bd = d;
        const side = vx * (z - s.az) - vz * (x - s.ax) > 0 ? 1 : 0;
        best = { name: s.name, s: s.s0 + s.L * t, side, d };
      }
    }
  }
  return best;
}
// ---------------------------------------------------------------- civici reali ANNCSU (via Overture/OpenAddresses)
const OV = path.join(RAW, 'overture', 'addresses.json');
STATS.osmAddresses = addresses.length;
if (fs.existsSync(OV)) {
  const src = JSON.parse(fs.readFileSync(OV, 'utf8')).addresses;
  const have = new Set(addresses.map((a) => normStreet(a.s) + '|' + String(a.n).toUpperCase()));
  // nome della via: prima per nome normalizzato, poi per vicinanza alla via OSM più votata
  const votes = new Map();
  const pts = [];
  for (const r of src) {
    const x = r1(px(r.lon)), z = r1(pz(r.lat));
    if (!inMargin(x, z)) continue;
    const key = normStreet(r.s);
    pts.push({ x, z, key, raw: r.s, n: String(r.n).toUpperCase().replace(/\s+/g, '') });
    if (osmNameByKey.has(key)) continue;
    const ns = nearestStreet(x, z, 60);
    if (!ns) continue;
    if (!votes.has(key)) votes.set(key, new Map());
    const m = votes.get(key);
    m.set(ns.name, (m.get(ns.name) || 0) + 1);
  }
  const nameOf = new Map();
  for (const [key, m] of votes) {
    let best = null, bv = 0, tot = 0;
    for (const [k, v] of m) { tot += v; if (v > bv) { bv = v; best = k; } }
    // accetta l'abbinamento geometrico solo se le parole in comune sono almeno una (es. "Giovanni XXIII")
    const common = normStreet(best).split(' ').filter((w) => w.length > 2 && !['VIA', 'PIAZZA', 'VICOLO', 'STRADA', 'LARGO', 'CONTRA'].includes(w) && key.split(' ').includes(w));
    if (best && bv / tot > 0.6 && common.length) nameOf.set(key, best);
  }
  let added = 0, linked = 0;
  for (const p of pts) {
    const s = osmNameByKey.get(p.key) || nameOf.get(p.key) || titleCase(p.raw);
    if (!osmNameByKey.has(p.key)) osmNameByKey.set(p.key, s);
    const id = normStreet(s) + '|' + p.n;
    if (have.has(id)) continue;
    have.add(id);
    // edificio del civico: quello che lo contiene, altrimenti il più vicino entro 20 m
    let best = null, bd = 20;
    for (const b of buildingsNear(p.x - 20, p.z - 20, p.x + 20, p.z + 20)) {
      if (pointInPoly(p.x, p.z, b.p)) { best = b; bd = 0; break; }
      for (let i = 0, n = b.p.length; i < n; i += 2) {
        const j = (i + 2) % n;
        const ax = b.p[i], az = b.p[i + 1], vx = b.p[j] - ax, vz = b.p[j + 1] - az;
        const t = Math.max(0, Math.min(1, ((p.x - ax) * vx + (p.z - az) * vz) / (vx * vx + vz * vz || 1)));
        const d = Math.hypot(p.x - ax - vx * t, p.z - az - vz * t) + (['shed', 'garage', 'roof', 'canopy', 'barn', 'ruins'].includes(b.k) ? 6 : 0);
        if (d < bd) { bd = d; best = b; }
      }
    }
    const a = { x: p.x, z: p.z, s, n: p.n, src: 'anncsu' };
    if (best) {
      a.b = 1;
      linked++;
      // punto d'accesso ANNCSU (cancello o portone del civico): orienta la porta d'ingresso
      if (!best.ap) {
        let de = bd;
        if (bd === 0) {
          de = 1e9;
          for (let i = 0, n = best.p.length; i < n; i += 2) {
            const j = (i + 2) % n;
            const ax = best.p[i], az = best.p[i + 1], vx = best.p[j] - ax, vz = best.p[j + 1] - az;
            const t = Math.max(0, Math.min(1, ((p.x - ax) * vx + (p.z - az) * vz) / (vx * vx + vz * vz || 1)));
            de = Math.min(de, Math.hypot(p.x - ax - vx * t, p.z - az - vz * t));
          }
        }
        // i punti nel mezzo dell'edificio non dicono da che lato è l'ingresso
        if (bd > 0 || de < 3) { best.ap = [r1(p.x), r1(p.z)]; STATS.accessPoints = (STATS.accessPoints || 0) + 1; }
      }
      if (!best.a) best.a = [s, p.n];
      best.st = best.st || s;
      if (bd > 0) { const [cx, cz] = centerOf(best.p); a.x = r1(cx); a.z = r1(cz); }
    }
    addresses.push(a);
    added++;
  }
  STATS.anncsuAddresses = added;
  STATS.anncsuLinkedToBuilding = linked;
  console.log('civici ANNCSU:', added, 'aggiunti,', linked, 'associati a un edificio');
}
streetReal.clear();
for (const a of addresses) if (a.s) streetReal.set(a.s, (streetReal.get(a.s) || 0) + 1);

const perStreet = new Map();
for (const b of buildings) {
  const [x, z] = centroid(b.p);
  const ns = nearestStreet(x, z, 80);
  if (ns && !b.st) b.st = ns.name; // via di riferimento (per la mappa e gli NPC)
  if (b.a || !['house', 'villa', 'apartments', 'farm', 'commercial', 'public', 'school'].includes(b.k)) continue;
  if (!ns || (streetReal.get(ns.name) || 0) >= 3) continue;
  if (!perStreet.has(ns.name)) perStreet.set(ns.name, []);
  perStreet.get(ns.name).push({ b, x, z, ...ns });
}
let est = 0;
for (const [name, list] of perStreet) {
  list.sort((a, b) => a.s - b.s);
  let odd = 1, even = 2;
  for (const it of list) {
    const num = it.side ? odd : even;
    if (it.side) odd += 2; else even += 2;
    it.b.a = [name, String(num), 1];
    addresses.push({ x: it.x, z: it.z, s: name, n: String(num), e: 1, b: 1 });
    est++;
  }
}
console.log('estimated house numbers', est);

// ---------------------------------------------------------------- heightmap
const demIdx = JSON.parse(fs.readFileSync(path.join(RAW, 'dem/index.json'), 'utf8'));
const tiles = new Map();
function demTile(x, y) {
  const k = x + '_' + y;
  if (!tiles.has(k)) {
    const f = path.join(RAW, 'dem', `${demIdx.z}_${x}_${y}.png`);
    tiles.set(k, fs.existsSync(f) ? PNG.sync.read(fs.readFileSync(f)) : null);
  }
  return tiles.get(k);
}
function demPixel(gx, gy) {
  const tx = Math.floor(gx / 256), ty = Math.floor(gy / 256);
  const t = demTile(tx, ty);
  if (!t) return 0;
  const ix = gx - tx * 256, iy = gy - ty * 256;
  const o = (iy * 256 + ix) * 4;
  return t.data[o] * 256 + t.data[o + 1] + t.data[o + 2] / 256 - 32768;
}
function elevation(lat, lon) {
  const n = 2 ** demIdx.z * 256;
  const fx = ((lon + 180) / 360) * n - 0.5;
  const r = (lat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n - 0.5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const a = demPixel(x0, y0), b = demPixel(x0 + 1, y0), c = demPixel(x0, y0 + 1), d = demPixel(x0 + 1, y0 + 1);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}
// DTM regionale 5 m (Regione del Veneto, LiDAR dove disponibile): ricostruito dalle finestre di grigio
let dtmV = null;
const DTMDIR = path.join(RAW, 'veneto', 'dtm');
if (fs.existsSync(path.join(DTMDIR, 'index.json'))) {
  const I = JSON.parse(fs.readFileSync(path.join(DTMDIR, 'index.json'), 'utf8'));
  const W = I.cols * I.px, H = I.rows * I.px;
  const grid = new Float32Array(W * H).fill(NaN);
  let ok = true;
  for (let r = 0; r < I.rows && ok; r++) for (let c = 0; c < I.cols && ok; c++) {
    const wins = [];
    for (let k = 0; k < I.windows; k++) {
      const f = path.join(DTMDIR, `${r}_${c}_${k}.png`);
      if (!fs.existsSync(f)) { ok = false; break; }
      wins.push(PNG.sync.read(fs.readFileSync(f)).data);
    }
    if (!ok) break;
    const bpp = wins[0].length / (I.px * I.px);
    for (let j = 0; j < I.px; j++) for (let i = 0; i < I.px; i++) {
      const o = (j * I.px + i) * bpp;
      let k = 0;
      while (k < I.windows - 1 && wins[k][o] === 255) k++;
      const v = wins[k][o];
      if (k === 0 && v === 0) continue; // fuori dal Veneto / nessun dato
      grid[(r * I.px + j) * W + c * I.px + i] = k * I.win + (v / 255) * I.win;
    }
  }
  if (ok) {
    dtmV = { I, W, H, grid };
    console.log('DTM Veneto 5 m', W, 'x', H);
  } else console.warn('DTM Veneto incompleto: uso solo Terrarium');
}
function elevationV(lat, lon) {
  if (!dtmV) return NaN;
  const { I, W, H, grid } = dtmV;
  const fx = (lon - I.w) / I.dlon - 0.5, fy = (I.n - lat) / I.dlat - 0.5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= H) return NaN;
  const a = grid[y0 * W + x0], b = grid[y0 * W + x0 + 1], c = grid[(y0 + 1) * W + x0], d = grid[(y0 + 1) * W + x0 + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty; // NaN se manca un vertice
}
// media 3x3 su passi di 5 m attorno al nodo: la heightmap ha passo 10 m
function elevationBest(lat, lon) {
  if (!dtmV) return NaN;
  let s = 0, n = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const e = elevationV(lat + dy * dtmV.I.dlat, lon + dx * dtmV.I.dlon);
    if (!Number.isNaN(e)) { const w = dx || dy ? 1 : 2; s += e * w; n += w; }
  }
  return n >= 6 ? s / n : NaN;
}
const HM_RES = 10;
const HM_PAD = 1600;
const hx0 = Math.floor((bx0 - HM_PAD) / HM_RES) * HM_RES, hz0 = Math.floor((bz0 - HM_PAD) / HM_RES) * HM_RES;
const hw = Math.ceil((bx1 - bx0 + 2 * HM_PAD) / HM_RES) + 1, hh = Math.ceil((bz1 - bz0 + 2 * HM_PAD) / HM_RES) + 1;
const hm = new Int16Array(hw * hh);
let hmin = 1e9, hmax = -1e9, hmV = 0, hmDiff = 0;
for (let j = 0; j < hh; j++) for (let i = 0; i < hw; i++) {
  const x = hx0 + i * HM_RES, z = hz0 + j * HM_RES;
  const lon = lon0 + x / KLON, lat = lat0 - z / KLAT;
  const ev = elevationBest(lat, lon);
  const et = elevation(lat, lon);
  const e = Number.isNaN(ev) ? et : ev;
  if (!Number.isNaN(ev)) { hmV++; hmDiff += Math.abs(ev - et); }
  hm[j * hw + i] = Math.round(e * 10);
  hmin = Math.min(hmin, e); hmax = Math.max(hmax, e);
}
fs.writeFileSync(path.join(OUT, 'height.bin'), Buffer.from(hm.buffer));
console.log('heightmap', hw, 'x', hh, 'min', hmin.toFixed(1), 'max', hmax.toFixed(1), '| da DTM Veneto', ((100 * hmV) / (hw * hh)).toFixed(1) + '%', 'scarto medio vs Terrarium', (hmDiff / Math.max(hmV, 1)).toFixed(2), 'm');
STATS.heightFromVenetoDTM = +((hmV) / (hw * hh)).toFixed(3);


// ---------------------------------------------------------------- piazze
// Le piazze reali del comune (vie OSM e civici ANNCSU che si chiamano Piazza/Largo): le aree pavimentate e i
// parcheggi a meno di 25 m dalla loro strada o dai loro civici diventano la piazza, con il suo nome.
const PIAZZA = /^(Piazza|Piazzale|Largo|Sagrato|Piazzetta)\b/i;
const plazaPts = new Map();
for (const r of roads) if (r.n && PIAZZA.test(r.n)) {
  if (!plazaPts.has(r.n)) plazaPts.set(r.n, []);
  for (const i of r.i) plazaPts.get(r.n).push(roadNodes[i * 2], roadNodes[i * 2 + 1]);
}
for (const a of addresses) if (a.s && PIAZZA.test(a.s) && !a.e) {
  if (!plazaPts.has(a.s)) plazaPts.set(a.s, []);
  plazaPts.get(a.s).push(a.x, a.z);
}
const plazas = [];
// stessa piazza con due grafie (OSM "Piazza Marconi", ANNCSU "Piazza Guglielmo Marconi"): unisci alla grafia OSM
const lastWord = (n) => normStreet(n).split(' ').pop();
for (const [name, pts] of [...plazaPts]) {
  for (const [other, op] of plazaPts) {
    if (other === name || !plazaPts.has(name) || lastWord(other) !== lastWord(name)) continue;
    const osmName = roads.some((r) => r.n === other) ? other : roads.some((r) => r.n === name) ? name : other.length < name.length ? other : name;
    const drop = osmName === name ? other : name;
    plazaPts.get(osmName).push(...plazaPts.get(drop));
    plazaPts.delete(drop);
  }
}
for (const [name, pts] of plazaPts) {
  let cx = 0, cz = 0;
  for (let i = 0; i < pts.length; i += 2) { cx += pts[i]; cz += pts[i + 1]; }
  cx /= pts.length / 2; cz /= pts.length / 2;
  const pl = { n: name, x: r1(cx), z: r1(cz), a: [] };
  for (let k = 0; k < areas.length; k++) {
    const ar = areas[k];
    if (ar.c !== 'paved') continue;
    let near = false;
    for (let i = 0; i < ar.p.length && !near; i += 2) for (let j = 0; j < pts.length; j += 2) if (Math.hypot(ar.p[i] - pts[j], ar.p[i + 1] - pts[j + 1]) < 25) { near = true; break; }
    if (!near && pointInPoly(cx, cz, ar.p)) near = true;
    if (near && Math.abs(area(ar.p)) < 12000) { ar.pz = name; pl.a.push(k); }
  }
  plazas.push(pl);
}
console.log('piazze', plazas.map((p) => p.n + ' (' + p.a.length + ' aree)').join(', '));
STATS.plazas = plazas.length;

// ---------------------------------------------------------------- alberi: specie reale (OSM) o stimata dal contesto
// 0 latifoglia (roverella, castagno, robinia), 1 cipresso, 2 pioppo cipressino, 3 pino domestico, 4 conifera (abete, cedro),
// 5 olivo, 6 platano/tiglio da viale, 7 agrume/da frutto, 8 palma, 9 salice
const SPECIES = [
  [/cupress/i, 1], [/populus|pioppo/i, 2], [/pinus pinea|pino domestico|pinus/i, 3], [/abies|picea|cedrus|cedro|abete|larix|taxus/i, 4],
  [/olea|olivo|ulivo/i, 5], [/platan|tilia|tiglio|aesculus|ippocastano|celtis|bagolaro|acer/i, 6], [/citrus|limon|malus|prunus|pyrus|ficus|fico|cachi|diospyros/i, 7],
  [/palm|phoenix|trachycarpus|washingtonia|chamaerops/i, 8], [/salix|salice/i, 9], [/quercus|castanea|robinia|fraxinus|carpinus|ulmus|juglans|morus|betula/i, 0],
];
const treeNodes = [];
for (const n of nodes.values()) {
  if (!n.tag) continue;
  const t = tagsOf(n);
  if (t.natural !== 'tree') continue;
  const x = r1(px(+n.lon)), z = r1(pz(+n.lat));
  if (!inMargin(x, z)) continue;
  treeNodes.push({ x, z, t });
}
for (const w of ways.values()) {
  const t = tagsOf(w);
  if (t.natural !== 'tree_row') continue;
  const flat = ringXZ(wayLatLon(w));
  for (let i = 0; i + 3 < flat.length; i += 2) {
    const dx = flat[i + 2] - flat[i], dz = flat[i + 3] - flat[i + 1];
    const L = Math.hypot(dx, dz), n = Math.floor(L / 8);
    for (let k = 0; k <= n; k++) treeNodes.push({ x: r1(flat[i] + (dx * k) / Math.max(n, 1)), z: r1(flat[i + 1] + (dz * k) / Math.max(n, 1)), t, row: 1 });
  }
}
const wwGrid = new Map();
for (const w of waterways) for (let i = 0; i < w.p.length; i += 2) gridAdd(wwGrid, 40, w.p[i], w.p[i + 1], w.p[i], w.p[i + 1], [w.p[i], w.p[i + 1]]);
const nearWater = (x, z, d) => { for (let gx = Math.floor((x - d) / 40); gx <= Math.floor((x + d) / 40); gx++) for (let gz = Math.floor((z - d) / 40); gz <= Math.floor((z + d) / 40); gz++) for (const [wx, wz] of wwGrid.get(gx + ',' + gz) || []) if (Math.hypot(wx - x, wz - z) < d) return true; return false; };
const cemAreas = areas.filter((a) => a.cem);
const trees = [];
const treeStat = {};
let treeKnown = 0;
for (const { x, z, t, row } of treeNodes) {
  const sp = [t.species, t['species:it'], t.genus, t.taxon, t['genus:it'], t.name].filter(Boolean).join(' ');
  let type = -1;
  for (const [re, k] of SPECIES) if (re.test(sp)) { type = k; break; }
  if (type < 0 && t.leaf_type === 'needleleaved') type = 4;
  if (type >= 0) treeKnown++;
  if (type < 0) {
    const r = hrand(Math.round(x * 10) ^ Math.round(z * 7), 5);
    const villa = villas.find((v) => Math.abs(v.x - x) < 300 && Math.abs(v.z - z) < 300 && pointInPoly(x, z, v.p));
    const lon = lon0 + x / KLON, lat = lat0 - z / KLAT;
    const e = Number.isNaN(elevationBest(lat, lon)) ? elevation(lat, lon) : elevationBest(lat, lon);
    const ns = nearestStreet(x, z, 9);
    if (cemAreas.some((a) => pointInPoly(x, z, a.p))) type = 1;
    else if (villa) type = r < 0.3 ? 1 : r < 0.5 ? 3 : r < 0.62 ? 4 : r < 0.7 ? 8 : 0;
    else if (nearWater(x, z, 7)) type = r < 0.45 ? 9 : r < 0.75 ? 2 : 0;
    else if (row || ns) type = row && r < 0.35 ? 2 : r < 0.7 ? 6 : r < 0.85 ? 1 : 0;
    else if (e > 70) type = r < 0.85 ? 0 : 4;
    else if (density(x, z) > 12) type = r < 0.3 ? 0 : r < 0.45 ? 7 : r < 0.58 ? 4 : r < 0.7 ? 1 : r < 0.8 ? 5 : r < 0.86 ? 8 : 6;
    else type = r < 0.7 ? 0 : r < 0.85 ? 2 : 7;
  }
  treeStat[type] = (treeStat[type] || 0) + 1;
  trees.push(x, z, type);
}
console.log('alberi', trees.length / 3, 'di cui con specie OSM', treeKnown, JSON.stringify(treeStat));
STATS.trees = trees.length / 3;
STATS.treesWithSpecies = treeKnown;

// ---------------------------------------------------------------- output
for (const b of buildings) delete b._bb;
STATS.buildings = buildings.length;
STATS.addresses = addresses.length;
STATS.estimatedAddresses = est;
const villages = pois.filter((p) => p.t === 'place:village' || p.t === 'place:hamlet');
const carb = pois.find((p) => p.t === 'place:village' && p.n === 'Carbonara');
const world = {
  version: 1,
  source: [
    'OpenStreetMap contributors (ODbL)',
    dtmV || ctrn.length ? 'Regione del Veneto – IDT: Edifici DBT, grafo stradale, DTM 5 m (IODL 2.0)' : null,
    fs.existsSync(OV) ? 'Civici: ANNCSU via OpenAddresses/Overture Maps (CC-BY 4.0)' : null,
    'elevazione di riserva: Terrarium/AWS Open Data (SRTM, EU-DEM)',
  ].filter(Boolean).join(' – '),
  stats: STATS,
  generated: new Date().toISOString().slice(0, 10),
  origin: { lat: lat0, lon: lon0, klat: KLAT, klon: KLON },
  bounds: { x0: r1(bx0), x1: r1(bx1), z0: r1(bz0), z1: r1(bz1), margin: MARGIN },
  spawn: carb ? { x: carb.x, z: carb.z } : { x: 0, z: 0 },
  height: { x0: hx0, z0: hz0, w: hw, h: hh, res: HM_RES, scale: 0.1 },
  boundary,
  buildings,
  roadNodes,
  roads,
  areas,
  waterways,
  trees,
  treeStride: 3,
  plazas,
  villas: villas.map(({ n, sec, ad, fr, x, z, p }) => ({ n, sec, ad, fr, x: r1(x), z: r1(z), p })),
  barriers,
  power,
  furniture,
  pools,
  pois,
  addresses,
  villages: villages.map((v) => ({ x: v.x, z: v.z, n: v.n, inside: inBoundary(v.x, v.z) })),
};
fs.writeFileSync(path.join(OUT, 'world.json'), JSON.stringify(world));
console.log('world.json', (fs.statSync(path.join(OUT, 'world.json')).size / 1e6).toFixed(2), 'MB');
