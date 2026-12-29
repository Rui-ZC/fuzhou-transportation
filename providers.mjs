const base = 'https://che.fzsmk.cn/gjy/a/cj/interFace/';
const center = [119.296494, 26.074507];
const source = '福州市民卡';
const goodId = id => typeof id === 'string' && /^[a-zA-Z0-9-]{1,48}$/.test(id);
const array = value => Array.isArray(value) ? value : [];
const number = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);

function location(lng, lat) {
  const point = [number(lng), number(lat)];
  return point[0] > 118 && point[0] < 121 && point[1] > 24 && point[1] < 28 ? point : null;
}

async function ask(path, params, body) {
  const url = new URL(path.startsWith('v2/') ? path : 'v3/' + path, base);
  url.search = new URLSearchParams(params);
  const headers = body ? { 'Content-Type': 'application/json' } : undefined;
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error('Bus HTTP ' + response.status);
  const payload = await response.json();
  if (payload.result !== 0 || !('items' in payload)) throw new Error('Bus result');
  return payload.items;
}

export async function busCatalog() {
  const records = await ask('selectRouteByNameDim', { routeName: '' });
  const routes = new Map();
  for (const row of array(records)) {
    const { lineId, lineName, terminal } = row;
    const direction = Number(row.direction);
    if (!goodId(lineId) || !lineName || !terminal || ![0, 1].includes(direction)) continue;
    if (!routes.has(lineId)) routes.set(lineId, { id: lineId, name: lineName, directions: [] });
    const route = routes.get(lineId);
    if (!route.directions.some(d => d.direction === direction)) route.directions.push({ direction, terminal });
  }
  if (!routes.size) throw new Error('Empty bus directory');
  return {
    source, receivedAt: Date.now(),
    routes: [...routes.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true })),
  };
}

function stop(item) {
  return { id: item.stopId, name: item.stopName, point: location(item.lng, item.lat), distance: number(item.distance) };
}

async function search(q) {
  const jobs = await Promise.allSettled([
    ask('selectRouteByNameDim', { routeName: q }), ask('selectStationByNameDim', { stationName: q })
  ]);
  if (jobs.every(job => job.status === 'rejected')) throw new Error('Bus search');
  return {
    routes: array(jobs[0].value).slice(0, 24).map(r => ({
      id: r.lineId, name: r.lineName, terminal: r.terminal, direction: Number(r.direction),
    })).filter(r => goodId(r.id) && [0, 1].includes(r.direction)),
    stops: array(jobs[1].value).slice(0, 20)
      .filter(s => typeof s.stationName === 'string')
      .map(s => ({ name: s.stationName, lines: s.lineNames })),
    partial: jobs.some(job => job.status === 'rejected'),
  };
}

export async function route(id) {
  const result = array(await ask('routeBaseDetail', { routeId: id, lng: center[0], lat: center[1] }));
  const r = result.find(row => row.routeId === id);
  if (!r) throw new Error('Bus route missing');
  return {
    id, name: r.routeName, price: r.price,
    directions: array(r.segmentStations).map(d => ({
      direction: Number(d.direction), from: d.origin, to: d.terminal,
      first: d.startTime?.slice(0, 5), last: d.endTime?.slice(0, 5), inRunTime: d.inRunTime,
      stops: array(d.stationInfos).map(s => ({
        id: s.stationId, name: s.stopName, seq: Number(s.seqNo), point: location(s.lng, s.lat)
      })),
      path: array(d.stationInfos).flatMap(s => {
        if (typeof s.linePass !== 'string') return [];
        try {
          return array(JSON.parse(s.linePass).coordinates)
            .filter(pair => Array.isArray(pair)).map(([lng, lat]) => location(lng, lat)).filter(Boolean);
        } catch { return []; }
      }),
    })).filter(d => [0, 1].includes(d.direction) && d.stops.length),
  };
}

async function vehicles(id) {
  const rows = array(await ask('routeBusesDynV2', { routeId: id }));
  const buses = array(rows.find(r => r.routeId === id)?.buses);
  const now = Date.now();
  return {
    source, receivedAt: now, vehicles: buses.map(b => ({
      point: location(b.chinaLng, b.chinaLat), direction: Number(b.direction),
      nextSeq: number(b.nextSingleNo), nextEta: number(b.nextStaEta), observedAt: number(b.gpsTime),
    })).filter(b => [0, 1].includes(b.direction) && b.observedAt > now - 120000 &&
      b.observedAt < now + 15000 && (b.point || b.nextSeq != null))
  };
}

async function departures(id) {
  const result = await ask('getNextPlan', { routeId: id });
  const departures = Object.entries(result || {}).flatMap(([direction, row]) => {
    const time = typeof row?.stime === 'string' ? Date.parse(row.stime.replace(' ', 'T') + '+08:00') : NaN;
    return ['0', '1'].includes(direction) && Number.isFinite(time) && time >= Date.now() - 60000
      ? [{ direction: Number(direction), time }] : [];
  });
  return { source, departures };
}

async function notices() {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format();
  const rows = array(await ask('v2/getNotice', {}));
  return { source, receivedAt: Date.now(), notices: rows.filter(n => n.title && n.content &&
    n.useBeginDate <= today && n.useEndDate >= today).slice(0, 15).map(n => ({
    title: n.title, content: n.content, publisher: n.dept, from: n.useBeginDate, to: n.useEndDate,
  })) };
}

async function stopLines(name, stopId) {
  const rows = array(await ask('searchStationName', { stationName: name, lineLimit: 80 }));
  const platforms = stopId ? rows.filter(item => item.stopId === stopId) : rows;
  return { lines: platforms.flatMap(row => array(row.segmentInfos).map(l => ({
    id: l.routeId, name: l.routeName, to: l.terminal, direction: Number(l.direction),
    station: l.stationId || row.stopId,
  }))).filter(l => goodId(l.id) && goodId(l.station) && [0, 1].includes(l.direction)).slice(0, 80) };
}

async function eta(routeId, stationId, direction, singleNo) {
  const items = await ask('getNextBusV2', {}, [{ routeId, stationId, direction, singleNo }]);
  const row = items?.[routeId]?.[direction]?.[stationId];
  return {
    source, receivedAt: Date.now(), stationsAway: number(row?.stationCount), distance: number(row?.distance),
    originDepartureAt: number(row?.nextPlanTime),
  };
}

export function busRequest(url) {
  const endpoint = url.pathname.split('/').at(-1);
  const p = url.searchParams;
  const id = p.get('id');
  const name = p.get('q')?.trim();
  const station = p.get('station');
  const direction = p.get('direction');
  const seq = p.get('seq');
  const query = (keys, ttl, load) => ({ key: JSON.stringify([endpoint, ...keys]), ttl, load });
  if (endpoint === 'catalog') return query([], 900000, busCatalog);
  if (endpoint === 'notices') return query([], 300000, notices);
  if (endpoint === 'nearby') {
    const point = p.has('lng') || p.has('lat') ? location(p.get('lng'), p.get('lat')) : center;
    if (!point) return null;
    const [lng, lat] = point.map(coord => coord.toFixed(5));
    return query([lng, lat], 90000, async () => ({
      stops: array(await ask('nearStop', { lng, lat, distance: 1000 })).slice(0, 30)
        .map(stop).filter(s => goodId(s.id) && s.name), point,
    }));
  }
  if (endpoint === 'search' && name && name.length <= 40) return query([name], 90000, () => search(name));
  if (endpoint === 'stop' && (!station || goodId(station)) && name && name.length <= 80) {
    return query([station, name], 120000, () => stopLines(name, station));
  }
  if (!goodId(id)) return null;
  if (endpoint === 'route') return query([id], 180000, () => route(id));
  if (endpoint === 'vehicles') return query([id], 14000, () => vehicles(id));
  if (endpoint === 'departures') return query([id], 18000, () => departures(id));
  if (endpoint === 'eta' && goodId(station) && ['0', '1'].includes(direction) && /^\d{1,3}$/.test(seq)) {
    return query([id, station, direction, seq], 14000, () => eta(id, station, Number(direction), Number(seq)));
  }
  return null;
}

const railStations = {
  FZS: '福州', FYS: '福州南', FQS: '福清', LKS: '连江', LVS: '罗源', MBS: '闽清北',
  YTS: '永泰', CAS: '长乐', CIS: '长乐东', CVS: '长乐南', PIS: '平潭',
};

async function railway(path, params) {
  const url = new URL(path, 'https://www.12306.cn/zgzfw/trainTime/');
  url.search = new URLSearchParams(params);
  const response = await fetch(url, { signal: AbortSignal.timeout(7000), redirect: 'error' });
  if (!response.ok) throw new Error('Rail HTTP ' + response.status);
  return response.json();
}

export function railRequest(url) {
  if (url.pathname === '/api/rail/assignment') {
    const train = url.searchParams.get('train')?.toUpperCase();
    if (!/^[A-Z]?\d{1,6}$/.test(train)) return null;
    return { key: 'rail:assignment:' + train, ttl: 300000, load: async () => {
      const response = await fetch('https://api.rail.re/train/' + train, {
        redirect: 'error', signal: AbortSignal.timeout(6000),
      });
      if (response.status === 404) return { source: 'rail.re', records: [] };
      if (!response.ok) throw new Error('rail.re unavailable');
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error('Invalid rail.re response');
      const records = rows.filter(r => r?.train_no === train &&
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(r.date) && /^[A-Z0-9+ -]{2,40}$/.test(r.emu_no))
        .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5)
        .map(row => ({ observed: row.date, unit: row.emu_no }));
      return { source: 'rail.re', records };
    } };
  }
  const station = url.searchParams.get('station');
  if (!Object.hasOwn(railStations, station)) return null;
  if (url.pathname === '/api/rail/trains') {
    return { key: 'rail:trains:' + station, ttl: 300000, load: async () => {
      const body = await railway('getTrains', { station_telecode: station });
      if (body.status !== true || !Array.isArray(body.data)) throw new Error('Rail candidates unavailable');
      return { trains: [...new Set(body.data.filter(t => typeof t === 'string' && /^[A-Z0-9]{2,8}$/.test(t)))] };
    } };
  }
  const train = url.searchParams.get('train')?.toUpperCase();
  const direction = url.searchParams.get('direction');
  if (url.pathname !== '/api/rail/status' || !/^[A-Z]?\d{1,6}$/.test(train) || !['0', '1'].includes(direction)) return null;
  return { key: ['rail:status', station, train, direction].join(':'), ttl: 25000, load: async () => {
    const body = await railway('query', { train_code: train, station_name: railStations[station], from_to: direction });
    const ok = body.status === true && typeof body.data === 'string' && body.data.trim();
    const message = ok ? body.data : typeof body.errorMsg === 'string' ? body.errorMsg : '当前暂无正晚点结果';
    return { status: ok ? 'reported' : 'unavailable', message: message.slice(0, 280), receivedAt: Date.now() };
  } };
}
