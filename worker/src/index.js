import { busRequest } from '../../providers.mjs';

const allowedOrigin = origin => origin && (
  origin === 'https://rui-zc.github.io' || origin.endsWith('.workers.dev') || origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')
) ? origin : null;

function response(value, status = 200, origin = null, extra = {}) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(value), { status, headers });
}

const cache = new Map();
async function cached(query) {
  const hit = cache.get(query.key);
  if (hit && Date.now() - hit.at < query.ttl) return hit.value;
  const value = await query.load();
  cache.set(query.key, { at: Date.now(), value });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return value;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = allowedOrigin(request.headers.get('Origin'));
    if (request.method === 'OPTIONS') return response({}, 204, origin, {
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    });
    if (request.method !== 'GET' || !url.pathname.startsWith('/api/bus/')) {
      return response({ error: '接口不存在' }, 404, origin);
    }
    const query = busRequest(url);
    if (!query) return response({ error: '公交查询参数无效' }, 400, origin);
    try {
      return response(await cached(query), 200, origin);
    } catch (error) {
      return response({ error: error?.message || '公交数据源暂时不可用' }, 502, origin);
    }
  },
};
