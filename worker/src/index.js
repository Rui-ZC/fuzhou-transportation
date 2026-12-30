import { busRequest } from '../../providers.mjs';

function response(value, status = 200, extra = {}) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*', ...extra };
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
    if (request.method === 'OPTIONS') return response({}, 204, {
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    });
    if (request.method !== 'GET' || !url.pathname.startsWith('/api/bus/')) {
      return response({ error: '接口不存在' }, 404);
    }
    const query = busRequest(url);
    if (!query) return response({ error: '公交查询参数无效' }, 400);
    try {
      return response(await cached(query));
    } catch (error) {
      return response({ error: error?.message || '公交数据源暂时不可用' }, 502);
    }
  },
};
