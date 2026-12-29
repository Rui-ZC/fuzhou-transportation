import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { busRequest, railRequest } from './providers.mjs';

const root = fileURLToPath(new URL('./web/', import.meta.url)).replace(/[\\/]$/, '');
const network = JSON.parse(await readFile(resolve(root, 'data/network.json'), 'utf8'));
const railNetwork = JSON.parse(await readFile(resolve(root, 'data/rail-network.json'), 'utf8'));
const env = process.env;
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' };
const stations = new Set(Object.keys(network.stations));
function amapConfigured() {
  return Boolean(env.AMAP_JS_KEY && env.AMAP_SECURITY_CODE);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function saveAmapConfig(body) {
  const key = typeof body?.key === 'string' ? body.key.trim() : '';
  const securityCode = typeof body?.securityCode === 'string' ? body.securityCode.trim() : '';
  if (!/^[A-Za-z0-9_-]{20,}$/.test(key) || !/^[A-Za-z0-9_-]{10,}$/.test(securityCode)) {
    throw new Error('高德 Key 或安全密钥格式不正确');
  }
  env.AMAP_JS_KEY = key;
  env.AMAP_SECURITY_CODE = securityCode;
  await writeFile(new URL('./.env', import.meta.url),
    `PORT=${env.PORT ?? 5186}\nHOST=${env.HOST ?? '127.0.0.1'}\nAMAP_JS_KEY=${key}\nAMAP_SECURITY_CODE=${securityCode}\nFZ_METRO_LIVE_URL=${env.FZ_METRO_LIVE_URL ?? ''}\nFZ_METRO_LIVE_TOKEN=${env.FZ_METRO_LIVE_TOKEN ?? ''}\nFZ_RAIL_LIVE_URL=${env.FZ_RAIL_LIVE_URL ?? ''}\nFZ_RAIL_LIVE_TOKEN=${env.FZ_RAIL_LIVE_TOKEN ?? ''}\n`, 'utf8');
  return { saved: true, amapKey: key };
}

function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

const results = new Map();
const pending = new Map();
async function cached(key, ttl, request) {
  const match = results.get(key);
  if (match && Date.now() - match.at < ttl) return match.value;
  if (pending.has(key)) return pending.get(key);
  if (pending.size >= 24) throw new Error('查询过多');
  const promise = Promise.resolve().then(request).then(value => {
    if (results.size >= 350) results.delete(results.keys().next().value);
    results.set(key, { value, at: Date.now() });
    return value;
  }).finally(() => pending.delete(key));
  pending.set(key, promise);
  return promise;
}

async function metro(stationId) {
  if (!env.FZ_METRO_LIVE_URL) return { status: 'unconfigured', rows: [] };
  const url = new URL(env.FZ_METRO_LIVE_URL);
  url.searchParams.set('station', stationId);
  const headers = env.FZ_METRO_LIVE_TOKEN ? { Authorization: 'Bearer ' + env.FZ_METRO_LIVE_TOKEN } : {};
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error('Metro upstream');
  const raw = await response.json();
  if (!Array.isArray(raw.rows) || raw.station !== stationId) throw new Error('Metro station mismatch');
  const now = Date.now();
  const validLines = network.stations[stationId].lines.map(id => network.lines.find(line => line.id === id).name);
  const rows = raw.rows.slice(0, 40).filter(row => {
    return row && validLines.includes(row.line) && typeof row.terminal === 'string' && row.terminal.trim() &&
      Number.isFinite(row.observedAt) && row.observedAt > now - 90000 && row.observedAt < now + 15000 &&
      Number.isFinite(row.arrivalAt) && row.arrivalAt > now - 60000 && row.arrivalAt < now + 3600000;
  }).map(({ line, terminal, arrivalAt, observedAt }) => ({ line, terminal: terminal.slice(0, 60), arrivalAt, observedAt }));
  return { status: raw.is_fixture === true ? 'fixture' : rows.length ? 'live' : 'empty', rows };
}

async function railVehicles() {
  if (!env.FZ_RAIL_LIVE_URL) return { status: 'unconfigured', vehicles: [] };
  const headers = env.FZ_RAIL_LIVE_TOKEN ? { Authorization: 'Bearer ' + env.FZ_RAIL_LIVE_TOKEN } : {};
  const response = await fetch(env.FZ_RAIL_LIVE_URL, { headers, redirect: 'error', signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error('Rail position upstream');
  const raw = await response.json();
  if (!Array.isArray(raw.vehicles) || raw.coordinateSystem !== 'GCJ-02') throw new Error('Invalid rail position feed');
  const now = Date.now();
  const [south, west, north, east] = railNetwork.bounds;
  const vehicles = raw.vehicles.slice(0, 1000).filter(v => v && typeof v.train === 'string' &&
    /^[A-Z]?\d{1,6}$/.test(v.train) && Number.isFinite(v.observedAt) && v.observedAt > now - 90000 &&
    v.observedAt < now + 15000 && Array.isArray(v.point) && v.point.length === 2 &&
    v.point.every(Number.isFinite) && v.point[0] >= west && v.point[0] <= east && v.point[1] >= south && v.point[1] <= north);
  return { status: raw.is_fixture === true ? 'fixture' : vehicles.length ? 'live' : 'empty',
    vehicles: vehicles.map(({ train, point, observedAt }) => ({ train, point, observedAt })) };
}

export const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { error: '仅支持 GET 或 POST' });
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/config') {
      if (req.method === 'POST') {
        try {
          const body = JSON.parse(await readBody(req) || '{}');
          return send(res, 200, await saveAmapConfig(body));
        } catch (error) {
          return send(res, 400, { error: error.message || '高德配置保存失败' });
        }
      }
      return send(res, 200, { amapKey: amapConfigured() ? env.AMAP_JS_KEY : null, metroLive: !!env.FZ_METRO_LIVE_URL, railLive: !!env.FZ_RAIL_LIVE_URL });
    }
    if (url.pathname.startsWith('/_AMapService/')) {
      if (!amapConfigured()) return send(res, 404, {});
      const upstream = new URL('https://restapi.amap.com');
      if (!/^\/(v[345]|vmap|ws)\/[a-zA-Z0-9_/.%-]+$/.test(url.pathname.slice('/_AMapService'.length))) {
        return send(res, 404, {});
      }
      upstream.pathname = url.pathname.slice('/_AMapService'.length);
      upstream.search = url.search;
      upstream.searchParams.set('jscode', env.AMAP_SECURITY_CODE);
      const response = await fetch(upstream, { redirect: 'error', signal: AbortSignal.timeout(6000) });
      const type = response.headers.get('content-type') || 'application/octet-stream';
      res.writeHead(response.status, { 'Content-Type': type });
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    if (url.pathname === '/api/metro/live') {
      const station = url.searchParams.get('station');
      if (!stations.has(station)) return send(res, 400, { error: '请选择地铁站' });
      return send(res, 200, await cached('metro:' + station, 18000, () => metro(station)));
    }
    if (url.pathname.startsWith('/api/bus/')) {
      const query = busRequest(url);
      if (!query) return send(res, 400, { error: '公交查询参数无效' });
      return send(res, 200, await cached(query.key, query.ttl, query.load));
    }
    if (url.pathname.startsWith('/api/rail/')) {
      if (url.pathname === '/api/rail/vehicles') return send(res, 200, await cached('rail:vehicles', 18000, railVehicles));
      const query = railRequest(url);
      if (!query) return send(res, 400, { error: '请选择铁路车站、车次和到发方向' });
      return send(res, 200, await cached(query.key, query.ttl, query.load));
    }
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: '接口不存在' });
    const file = resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + sep) || !(extname(file) in mime)) return send(res, 404, {});
    try {
      const bytes = await readFile(file);
      res.writeHead(200, { 'Content-Type': mime[extname(file)] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(bytes);
    } catch {
      send(res, 404, { error: '文件不存在' });
    }
  } catch {
    send(res, 502, { error: '数据源暂时不可用，可稍后重试' });
  }
});
server.listen(Number(env.PORT ?? 5186), env.HOST ?? '127.0.0.1', () => {
  console.log('Fuzhou Transportation · http://' + (env.HOST ?? '127.0.0.1') + ':' + server.address().port);
});
