// Scarica l'ortofoto AGEA 2024 della Regione del Veneto (WMS rv:ortofoto_agea_2024, IODL 2.0)
// a 25 cm/pixel, solo nelle tessere da 512 m che contengono edifici.
// Serve a build-roofs.py per vestire ogni tetto con la sua foto reale (coppi, lucernari, pannelli
// solari, comignoli) e per ricavarne colore, forma e altezza stimata dalle ombre.
//   -> data/raw/ortho/<col>_<row>.jpg   (griglia in gradi, vedi GRID)
// Richiede data/world.json (per sapere dove sono gli edifici): va lanciato dopo build-data.
import fs from 'node:fs';
import path from 'node:path';

const GS = 'https://idt2-geoserver.regione.veneto.it/geoserver/wms';
const OUT = path.resolve('data/raw/ortho');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const GRID = { w: 11.57, s: 45.315, dlon: 512 / 78324.155, dlat: 512 / 111139.2, px: 2048 };
fs.writeFileSync(path.join(OUT, 'grid.json'), JSON.stringify(GRID));

const d = JSON.parse(fs.readFileSync('data/world.json', 'utf8'));
const { lat, lon, klat, klon } = d.origin;
const need = new Set();
for (const b of d.buildings) {
  let mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9;
  for (let i = 0; i < b.p.length; i += 2) { mnx = Math.min(mnx, b.p[i]); mxx = Math.max(mxx, b.p[i]); mnz = Math.min(mnz, b.p[i + 1]); mxz = Math.max(mxz, b.p[i + 1]); }
  // margine di 12 m per allineamento e ombre
  const lo0 = lon + (mnx - 12) / klon, lo1 = lon + (mxx + 12) / klon;
  const la0 = lat - (mxz + 12) / klat, la1 = lat - (mnz - 12) / klat;
  for (let c = Math.floor((lo0 - GRID.w) / GRID.dlon); c <= Math.floor((lo1 - GRID.w) / GRID.dlon); c++)
    for (let r = Math.floor((la0 - GRID.s) / GRID.dlat); r <= Math.floor((la1 - GRID.s) / GRID.dlat); r++) need.add(c + '_' + r);
}
console.log('tessere necessarie', need.size);

async function get(url) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(180000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('non JPEG: ' + buf.subarray(0, 200).toString());
      return buf;
    } catch (err) {
      console.warn('retry', err.message.slice(0, 200));
      await sleep(3000 * (attempt + 1));
    }
  }
  throw new Error('failed ' + url);
}

const todo = [...need].filter((k) => !fs.existsSync(path.join(OUT, k + '.jpg')));
let done = 0;
async function worker() {
  while (todo.length) {
    const k = todo.pop();
    const [c, r] = k.split('_').map(Number);
    const w = GRID.w + c * GRID.dlon, s = GRID.s + r * GRID.dlat;
    const url = `${GS}?service=WMS&version=1.1.1&request=GetMap&layers=rv:ortofoto_agea_2024&styles=&srs=EPSG:4326` +
      `&bbox=${w},${s},${w + GRID.dlon},${s + GRID.dlat}&width=${GRID.px}&height=${GRID.px}&format=image/jpeg`;
    fs.writeFileSync(path.join(OUT, k + '.jpg'), await get(url));
    if (++done % 20 === 0) console.log('ortofoto', done, '/', need.size);
  }
}
await Promise.all([worker(), worker(), worker()]);
console.log('ortofoto completa', need.size, 'tessere');
