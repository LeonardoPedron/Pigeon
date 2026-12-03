// Screenshot di controllo della resa grafica (edifici, negozi, alberi, piazze, strade).
// Uso: node tests/shots.mjs [prefisso] [solo-vista]  -> tests/shots/<prefisso>-<vista>.png
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(path.join(process.env.NODE_PATH || '/usr/lib/node_modules', 'playwright')); }
const { chromium } = playwright;

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SHOTS = path.join(ROOT, 'tests/shots');
fs.mkdirSync(SHOTS, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.bin': 'application/octet-stream', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  const data = fs.readFileSync(f);
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Content-Length': data.length });
  res.end(data);
}).listen(0);
const PORT = server.address().port;
const prefix = process.argv[2] || 'view';
const only = process.argv[3];

// viste: [nome, punto osservato (selettore), distanza, altezza camera, angolo]
const VIEWS = [
  ['piazza', { plaza: true }, 45, 14, 0.6],
  ['negozi', { sign: true, shop: 'tobacco' }, 13, 3, 0],
  ['bar', { signT: 'bar' }, 13, 3, 0],
  ['supermercato', { sign: true, shop: 'supermarket' }, 16, 4, 0],
  ['chiesa', { k: 'church' }, 60, 18, 2.2],
  ['campanile', { k: 'tower' }, 55, 20, 1.2],
  ['villa', { k: 'villa', vv: true }, 70, 25, 0.4],
  ['villa-vicino', { k: 'villa', vv: true }, 28, 6, 0.6],
  ['barchessa', { k: 'barchessa' }, 30, 6, 0.6],
  ['casa-vicino', { k: 'house' }, 14, 4, 0.6],
  ['case', { k: 'house' }, 30, 9, 1.6],
  ['condominio', { k: 'apartments' }, 40, 14, 0.9],
  ['fienile', { k: 'barn' }, 35, 10, 2.6],
  ['capannone', { k: 'industrial' }, 70, 25, 0.8],
  ['strada', { road: 'tertiary' }, 1, 2.2, 0],
  ['alberi', { tree: true }, 40, 12, 0.3],
  ['dall-alto', { poi: /Carbonara/ }, 260, 160, 1.0],
  ['tetti', { xz: [-1250, 1930] }, 1, 70, 0],
];

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
await page.goto(`http://localhost:${PORT}/index.html?q=high&autostart=new`);
await page.waitForFunction(() => window.__game && window.__game.running, null, { timeout: 600000 });
await page.evaluate(() => {
  const g = window.__game;
  while (g.hud.briefingOpen) g.hud.closeBriefing();
  g.world.fastBuild = true;
  g.dayNight.time = 10.5;
  g.dayNight.speed = 0;
  g.cam.update = () => {};
  document.querySelectorAll('#hud, .hud, #minimap, #mpPanel').forEach((e) => (e.style.display = 'none'));
});
for (const [name, sel, dist, hgt, ang] of VIEWS) {
  if (only && only !== name) continue;
  const ok = await page.evaluate(([sel, dist, hgt, ang, name]) => {
    const g = window.__game, W = g.world, d = g.data;
    let target = null;
    const center = d.pois.find((p) => p.t === 'place:village' && /Carbonara/.test(p.n || ''));
    const near = (rec) => (center ? Math.hypot(rec.c[0] - center.x, rec.c[1] - center.z) : 0);
    if (sel.xz) target = [sel.xz[0], sel.xz[1], 0, 1, 'top'];
    else if (sel.plaza) { const p = d.plazas.filter((p) => p.a.length).sort((a, b) => b.a.length - a.a.length)[0]; if (p) target = [p.x, p.z]; }
    else if (sel.poi) { const p = d.pois.find((p) => sel.poi.test(p.n || '') && p.t.startsWith('place:')); if (p) target = [p.x, p.z]; }
    else if (sel.sign || sel.signT) {
      const list = W.buildings.filter((r) => r.d.sign && (!sel.signT || r.d.signT === sel.signT) && (!sel.shop || r.d.shop === sel.shop)).sort((a, b) => near(a) - near(b));
      if (list[0]) { const r = list[0]; target = [r.door.x, r.door.z, r.door.nx, r.door.nz, 'door']; }
    } else if (sel.k) {
      let list = W.buildings.filter((r) => r.k === sel.k && (!sel.vv || r.d.vv));
      if (!list.length) list = W.buildings.filter((r) => r.k === sel.k);
      list.sort((a, b) => near(a) - near(b));
      const r = list[0];
      if (r) target = [r.c[0], r.c[1], r.door?.nx, r.door?.nz];
    } else if (sel.road) {
      const N = d.roadNodes;
      const r = d.roads.filter((r) => r.t === sel.road && r.i.length > 3).sort((a, b) => Math.hypot(N[a.i[1] * 2] - center.x, N[a.i[1] * 2 + 1] - center.z) - Math.hypot(N[b.i[1] * 2] - center.x, N[b.i[1] * 2 + 1] - center.z))[0];
      if (r) { const a = r.i[1], b = r.i[2]; const dx = N[b * 2] - N[a * 2], dz = N[b * 2 + 1] - N[a * 2 + 1], L = Math.hypot(dx, dz); target = [N[a * 2], N[a * 2 + 1], dx / L, dz / L, 'road']; }
    } else if (sel.tree) {
      const t = d.treesInfo || null;
      const tr = d.trees;
      let best = null, bd = 1e9;
      for (let i = 0; i < tr.length; i += (d.treeStride || 2)) { const dd = Math.hypot(tr[i] - center.x, tr[i + 1] - center.z); if (dd < bd) { bd = dd; best = [tr[i], tr[i + 1]]; } }
      target = best;
      void t;
    }
    if (!target) return false;
    const [tx, tz] = target;
    const ty = W.terrain.heightAt(tx, tz);
    let cx, cz;
    if (target[4] === 'road' || target[4] === 'top') { cx = tx; cz = tz + (target[4] === 'top' ? 0.5 : 0); }
    else if (target[4] === 'door') { cx = tx + target[2] * dist + target[3] * 3; cz = tz + target[3] * dist - target[2] * 3; }
    else if (target[2] !== undefined && name !== 'dall-alto') { const a = Math.atan2(target[2], target[3]) + (ang - 0.6) * 0.5; cx = tx + Math.sin(a) * dist; cz = tz + Math.cos(a) * dist; }
    else { cx = tx + Math.sin(ang) * dist; cz = tz + Math.cos(ang) * dist; }
    g.pigeon.place(cx, cz, W.terrain.heightAt(cx, cz) + hgt);
    g.camera.position.set(cx, W.terrain.heightAt(cx, cz) + hgt, cz);
    if (target[4] === 'top') g.camera.lookAt(tx, ty, tz - 0.01);
    else if (target[4] === 'road') g.camera.lookAt(cx + target[2] * 40, ty + 1, cz + target[3] * 40);
    else if (target[4] === 'door') g.camera.lookAt(tx, ty + 2.6, tz);
    else g.camera.lookAt(tx, ty + Math.min(6, hgt * 0.3), tz);
    g.pigeon.model.visible = false;
    return true;
  }, [sel, dist, hgt, ang, name]);
  if (!ok) { console.log('vista non trovata', name); continue; }
  await page.waitForTimeout(2500);
  if (process.env.PICK) console.log(JSON.stringify(await page.evaluate(async (pts) => {
    const THREE = await import('/js/vendor/three.module.min.js');
    const g = window.__game; const rc = new THREE.Raycaster(); const out = [];
    for (const [px, py] of pts) {
      rc.setFromCamera(new THREE.Vector2(px / 640 - 1, 1 - py / 360), g.camera);
      const h = rc.intersectObjects(g.scene.children, true)[0];
      if (!h) { out.push(null); continue; }
      const chain = []; let o = h.object; while (o) { chain.push((o.name || o.type) + (o.userData && Object.keys(o.userData).length ? JSON.stringify(Object.keys(o.userData)) : '')); o = o.parent; }
      const b = g.world.buildingAt(h.point.x, h.point.z);
      out.push({ p: [h.point.x | 0, h.point.y | 0, h.point.z | 0], d: h.distance | 0, chain, mat: h.object.material?.type, b: b && { k: b.k, roof: b.roof, base: b.base | 0, eave: b.eave | 0, d: b.d } });
    }
    return out;
  }, JSON.parse(process.env.PICK))));
  await page.screenshot({ path: path.join(SHOTS, `${prefix}-${name}.png`) });
  console.log('ok', name);
}
await browser.close();
server.close();
