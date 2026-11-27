// 构建「第二级行政区划」数据集：从阿里云 DataV.GeoAtlas 拉取省级 -> 地级，
// 做 Douglas-Peucker 抽稀与坐标取整，输出前端直接加载的 GeoJSON。
// 用法：node tools/build-regions.mjs
import { mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const CACHE = path.join(ROOT, '.tmp', 'cache');
const OUT_DIR = path.join(ROOT, 'data');
const BASE = 'https://geo.datav.aliyun.com/areas_v3/bound';

// 直辖市按「市级」整体点亮，不再展开到区县；其余省级单位取地级市、自治州、盟、地区
const MUNICIPALITIES = new Set(['110000', '120000', '310000', '500000']);

async function fetchJson(adcode) {
  const file = path.join(CACHE, `${adcode}.json`);
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8'));
  const url = `${BASE}/${adcode}_full.json`;
  const res = await fetch(url, { headers: { 'User-Agent': 'footprint-map-build' } });
  if (!res.ok) throw new Error(`fetch ${url} -> ${res.status}`);
  const text = await res.text();
  await writeFile(file, text);
  return JSON.parse(text);
}

// ---- 几何工具 ----
function distPointSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  const tc = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + tc * dx), p[1] - (a[1] + tc * dy));
}

// 迭代版 Douglas-Peucker，避免深递归爆栈
function simplifyRing(ring, tol) {
  const n = ring.length;
  if (n <= 5) return ring;
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxD = 0, idx = -1;
    for (let i = first + 1; i < last; i++) {
      const d = distPointSeg(ring[i], ring[first], ring[last]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol && idx > 0) {
      keep[idx] = 1;
      stack.push([first, idx], [idx, last]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(ring[i]);
  return out.length >= 4 ? out : ring;
}

function ringArea(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += (ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]);
  }
  return Math.abs(s / 2);
}

function roundRing(ring, digits = 4) {
  const k = 10 ** digits;
  const out = [];
  let prev = null;
  for (const [x, y] of ring) {
    const p = [Math.round(x * k) / k, Math.round(y * k) / k];
    if (!prev || p[0] !== prev[0] || p[1] !== prev[1]) out.push(p);
    prev = p;
  }
  if (out.length && (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1])) {
    out.push([out[0][0], out[0][1]]);
  }
  return out;
}

function bboxOf(coords) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const walk = (c) => {
    if (typeof c[0] === 'number') {
      if (c[0] < minX) minX = c[0];
      if (c[0] > maxX) maxX = c[0];
      if (c[1] < minY) minY = c[1];
      if (c[1] > maxY) maxY = c[1];
    } else for (const k of c) walk(k);
  };
  walk(coords);
  return [minX, minY, maxX, maxY];
}

// 主环（面积最大）的外接矩形中心，作为面板点击后的定位点
function centerOf(multi) {
  let best = null, bestArea = -1;
  for (const poly of multi) {
    const a = ringArea(poly[0]);
    if (a > bestArea) { bestArea = a; best = poly[0]; }
  }
  const [minX, minY, maxX, maxY] = bboxOf(best);
  return [Math.round(((minX + maxX) / 2) * 1e4) / 1e4, Math.round(((minY + maxY) / 2) * 1e4) / 1e4];
}

function processFeature(feat, provName, provAdcode, tolerance) {
  const g = feat.geometry;
  if (!g) return null;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
  if (!polys) return null;
  const multi = [];
  for (const poly of polys) {
    const rings = [];
    for (const ring of poly) {
      const simplified = simplifyRing(ring, tolerance);
      const rounded = roundRing(simplified);
      if (rounded.length >= 4 && ringArea(rounded) > 1e-7) rings.push(rounded);
    }
    if (rings.length) multi.push(rings);
  }
  if (!multi.length) return null;
  const p = feat.properties || {};
  const adcode = String(p.adcode ?? feat.id ?? '');
  const name = p.name || '';
  if (!adcode || !name) return null;
  return {
    type: 'Feature',
    id: Number(adcode),
    properties: {
      adcode,
      name,
      province: provName,
      provinceAdcode: provAdcode,
      center: centerOf(multi)
    },
    geometry: { type: 'MultiPolygon', coordinates: multi }
  };
}

const TOL = Number(process.env.TOL || 0.006);

await mkdir(CACHE, { recursive: true });
await mkdir(OUT_DIR, { recursive: true });
const provinces = await fetchJson('100000');

const provinceFeatures = provinces.features.filter(
  (f) => f.properties && f.properties.adcode && !String(f.properties.adcode).includes('_')
);

// 九段线（DataV 中 adcode 为 100000_JD 的要素），单独作为界线图层
const nineDash = provinces.features.filter((f) => String(f.properties?.adcode || '').includes('_JD'))[0];

const regions = [];
const provinceIndex = [];

for (const pf of provinceFeatures) {
  const adcode = String(pf.properties.adcode);
  const name = pf.properties.name;
  const childCount = pf.properties.childrenNum ?? 0;
  const entry = { adcode, name, total: 0, kind: 'city' };

  // 直辖市：直接把省级面当作一个「市级」要素
  if (MUNICIPALITIES.has(adcode)) {
    const processed = processFeature(pf, '直辖市', '000000', TOL);
    if (processed) {
      processed.properties.level = 'municipality';
      processed.properties.name = name;
      regions.push(processed);
      entry.total = 1;
      entry.kind = 'municipality';
      console.log(`${adcode} ${name}: 直辖市整体点亮`);
    }
    if (entry.total > 0) {
      provinceIndex.push({
        ...entry,
        cities: regions
          .filter((r) => r.properties.provinceAdcode === '000000')
          .map((r) => ({ adcode: r.properties.adcode, name: r.properties.name, center: r.properties.center }))
      });
    }
    continue;
  }

  if (childCount > 0) {
    try {
      const sub = await fetchJson(adcode);
      for (const f of sub.features || []) {
        if (!f.geometry) continue; // 个别要素无边界（如省直辖县级行政区划合并项）
        const processed = processFeature(f, name, adcode, TOL);
        if (processed) { regions.push(processed); entry.total++; }
      }
      console.log(`${adcode} ${name}: ${entry.total} 个二级区划`);
    } catch (err) {
      console.warn(`跳过 ${adcode} ${name}: ${err.message}`);
    }
  } else {
    // 无下级数据（如个别省直辖单位），用省级面本身兜底
    const processed = processFeature(pf, name, adcode, TOL);
    if (processed) { regions.push(processed); entry.total = 1; entry.kind = 'self'; }
    console.log(`${adcode} ${name}: 无下级，使用省级面`);
  }
  if (entry.total > 0) provinceIndex.push({ ...entry, cities: regions.filter((r) => r.properties.provinceAdcode === adcode).map((r) => ({ adcode: r.properties.adcode, name: r.properties.name, center: r.properties.center })) });
}

regions.sort((a, b) => a.properties.adcode.localeCompare(b.properties.adcode));

const fc = { type: 'FeatureCollection', features: regions };
const outFile = path.join(OUT_DIR, 'regions.geojson');
await writeFile(outFile, JSON.stringify(fc));

if (nineDash && nineDash.geometry) {
  const g = nineDash.geometry;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const lines = polys
    .map((poly) => roundRing(simplifyRing(poly[0], 0.002)))
    .filter((ring) => ring.length >= 3);
  if (lines.length) {
    await writeFile(
      path.join(OUT_DIR, 'nine-dash.geojson'),
      JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: '南海诸岛' }, geometry: { type: 'MultiLineString', coordinates: lines } }] })
    );
    console.log(`nine-dash.geojson: ${lines.length} 段`);
  }
}

// 前端内嵌数据（避免 file:// 与 CORS 限制，省去一次 JSON 请求）
const nineDashLines = nineDash && nineDash.geometry ? nineDash.geometry.coordinates.map((poly) => roundRing(simplifyRing(poly[0], 0.002))) : [];
const payload = {
  generatedAt: new Date().toISOString(),
  source: '阿里云 DataV.GeoAtlas（高德底图，GCJ-02）',
  regions: fc,
  nineDash: { type: 'MultiLineString', coordinates: nineDashLines }
};
const jsFile = path.join(OUT_DIR, 'regions.js');
await writeFile(jsFile, 'window.FOOTPRINT_DATA = ' + JSON.stringify(payload) + ';\n');

const size = (await stat(outFile)).size;
const jsSize = (await stat(jsFile)).size;
console.log(`\n合计 ${regions.length} 个二级区划，${provinceIndex.length} 个省级单位`);
console.log(`regions.geojson = ${(size / 1024 / 1024).toFixed(2)} MB`);
console.log(`regions.js      = ${(jsSize / 1024 / 1024).toFixed(2)} MB (前端实际加载)`);
