import { cityTime, clockFormat, hhmm, buildTrips, arrivals, position } from './timetable.js';
import { attachMap, mapView, setupAmap } from './map.js';
import { renderChart } from './chart.js';

const $ = selector => document.querySelector(selector);
const network = await fetch('./data/network.json').then(r => r.json());
const localData = name => fetch('./data/' + name + '.json').then(r => r.ok ? r.json() : null).catch(() => null);
const [initialCatalog, railNetwork] = await Promise.all([localData('bus-catalog'), localData('rail-network')]);
const demoConfig = await fetch('./demo-config.json').then(r => r.ok ? r.json() : null).catch(() => null);
const staticDemo = demoConfig?.mode === 'static-demo';
const busApi = typeof demoConfig?.busApi === 'string' ? demoConfig.busApi.replace(/\/$/, '') : '';
function readStaticAmapConfig() {
  if (!staticDemo) return null;
  try {
    const saved = JSON.parse(localStorage.getItem('fz-transit-amap-config') || 'null');
    return saved && typeof saved.key === 'string' && typeof saved.securityCode === 'string' ? saved : null;
  } catch { return null; }
}
function saveStaticAmapConfig(value) {
  try { localStorage.setItem('fz-transit-amap-config', JSON.stringify(value)); } catch {}
}
const lines = new Map(network.lines.map(line => [line.id, line]));
const stations = Object.values(network.stations);
const railHubs = stations.filter(s => ['福州火车站', '福州火车南站'].includes(s.name)).map(station => ({
  ...station, name: station.name === '福州火车南站' ? '福州南站' : '福州站',
  code: station.name === '福州火车南站' ? 'FYS' : 'FZS',
  metroId: station.id,
}));
const railStations = [...railHubs, ...(railNetwork?.stations || []).filter(s => s.code && !railHubs.some(h => h.code === s.code))
  .map(s => ({ ...s, name: s.name + '站', lines: [] }))];
const sources = {
  schedule: 'https://www.fzmtr.com/services/schedule',
  map: 'https://maps.amap.com/ssr/subway/fuzhou-3501',
  bus: 'https://che.fzsmk.cn/#/Home',
  metro: 'https://zh-dtcx.efzhou.com:8090/metro-time-front/#/homePage?showFlag=1',
  rail: 'https://www.12306.cn/zgzfw/resources/web/zwdcx.html',
  railPlan: 'https://kyfw.12306.cn/otn/queryTrainInfo/init',
  railStatus: 'https://www.12306.cn/index/view/infos/train-query-status.html',
  railAssignment: 'https://rail.re/',
};
const label = { metro: '地铁', bus: '公交', rail: '国铁' };
const initial = stations.find(station => station.name === '东街口');
const state = {
  mode: 'metro', station: initial.id, filter: '', chartLine: initial.lines[0], chartDirection: 0,
  follow: false, table: false, metro: null, route: null, busDir: 1, busStop: null,
  nearby: [], stopLines: [], veh: null, eta: null, rail: railStations[0].id,
  railTrain: '', railDirection: '1', railTrains: null, railResult: null, railAssignment: null,
  catalog: initialCatalog, catalogPage: 0, catalogQuery: '', notices: null, departure: null,
  overview: { metro: true, bus: true, rail: true }, busGeometry: null, busGeometryError: false,
  busStops: null, busStopIndex: null, busMapMetro: true, amapConfigured: false,
  busStopPage: 0, busStopQuery: '', chartScale: 1,
  railVehicles: null, railConfigured: false,
  busMessage: '', metroConfigured: false, demoMode: false, amap: false, staticDemo,
};
const preferenceCookie = 'fz-transit-preferences';
let preferenceSaveTimer;
function readCookie(name) {
  const entry = document.cookie.split('; ').find(item => item.startsWith(name + '='));
  if (!entry) return null;
  try { return JSON.parse(decodeURIComponent(entry.slice(name.length + 1))); } catch { return null; }
}
function preferenceSnapshot() {
  return {
    mode: state.mode, station: state.station, filter: state.filter, chartLine: state.chartLine,
    chartDirection: state.chartDirection, follow: state.follow, table: state.table, busDir: state.busDir,
    busStop: state.busStop?.id || null, rail: state.rail, railTrain: state.railTrain,
    railDirection: state.railDirection, overview: state.overview, busMapMetro: state.busMapMetro,
    chartScale: state.chartScale,
  };
}
function applyPreferences(saved) {
  if (!saved || typeof saved !== 'object') return;
  if (['overview', 'metro', 'bus', 'rail'].includes(saved.mode)) state.mode = saved.mode;
  if (network.stations[saved.station]) state.station = saved.station;
  if (lines.has(saved.filter)) state.filter = saved.filter;
  if (lines.has(saved.chartLine)) state.chartLine = saved.chartLine;
  if ([0, 1].includes(saved.chartDirection)) state.chartDirection = saved.chartDirection;
  if (typeof saved.follow === 'boolean') state.follow = saved.follow;
  if (typeof saved.table === 'boolean') state.table = saved.table;
  if ([0, 1].includes(saved.busDir)) state.busDir = saved.busDir;
  if (railStations.some(station => station.id === saved.rail)) state.rail = saved.rail;
  if (typeof saved.railTrain === 'string') state.railTrain = saved.railTrain.slice(0, 12);
  if (['0', '1'].includes(saved.railDirection)) state.railDirection = saved.railDirection;
  if (saved.overview && typeof saved.overview === 'object') {
    for (const key of ['metro', 'bus', 'rail']) if (typeof saved.overview[key] === 'boolean') state.overview[key] = saved.overview[key];
  }
  if (typeof saved.busMapMetro === 'boolean') state.busMapMetro = saved.busMapMetro;
  if (Number.isFinite(saved.chartScale)) state.chartScale = Math.max(.7, Math.min(2.5, saved.chartScale));
}
function savePreferences() {
  const value = encodeURIComponent(JSON.stringify(preferenceSnapshot()));
  document.cookie = `${preferenceCookie}=${value}; Max-Age=15552000; Path=/; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
  clearTimeout(preferenceSaveTimer);
  preferenceSaveTimer = setTimeout(() => {
    fetch('./api/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(preferenceSnapshot()) }).catch(() => {});
  }, 350);
}
const savedPreferences = readCookie(preferenceCookie);
applyPreferences(savedPreferences);
let time = cityTime();
let trips = buildTrips(network, time.weekday);
let revision = 0;
let searchRevision = 0;
let selectedRequest;
let searchRequest;
let pollRequest;
let pollBusy = false;

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text, fn, active) {
  const node = el('button', text);
  node.type = 'button';
  if (active !== undefined) node.setAttribute('aria-pressed', active);
  node.onclick = fn;
  return node;
}
function link(text, href) {
  const node = el('a', text);
  node.href = href; node.target = '_blank'; node.rel = 'noopener noreferrer';
  return node;
}
function dot(name, color) {
  const text = el('span', name);
  const mark = el('i', '', 'dot');
  mark.style.setProperty('--line', color);
  text.prepend(mark);
  return text;
}
function tag(text, kind = '') { return el('span', text, 'tag ' + kind); }
function pair(parent, first, second, cls = 'arrival-row') {
  const row = el('div', undefined, cls);
  row.append(typeof first === 'string' ? el('span', first) : first, typeof second === 'string' ? el('time', second) : second);
  parent.append(row);
  return row;
}
function listButton(container, primary, secondary, action, active) {
  const b = button(primary, action, active);
  if (secondary) b.append(el('small', secondary));
  container.append(b);
}
function formatHM(ms) { return clockFormat.format(new Date(ms)).slice(0, 5); }
function say(text) { return el('p', text, 'notice'); }

async function api(path, args = {}, signal) {
  const url = new URL((busApi && path.startsWith('bus/')) ? busApi + '/api/' + path : './api/' + path, location.href);
  url.search = new URLSearchParams(args);
  const r = await fetch(url, { signal });
  const raw = await r.text();
  let result;
  try {
    result = raw ? JSON.parse(raw) : {};
  } catch {
    if (/^\s*<(?:!doctype|html)\b/i.test(raw)) {
      throw new Error('当前页面未连接到项目服务，请使用 npm start 启动后再查询');
    }
    throw new Error('服务返回了无效数据');
  }
  if (!r.ok) throw new Error(result.error || '暂时无法获取数据');
  return result;
}
function invalidate() {
  revision++;
  selectedRequest?.abort();
  pollRequest?.abort();
  pollBusy = false;
  return revision;
}
function closeSearch() {
  searchRevision++;
  searchRequest?.abort();
  $('#results').hidden = true;
}
function visibleLines() {
  return state.filter ? [lines.get(state.filter)] : network.lines;
}
function busDirection() {
  return state.route?.directions.find(d => d.direction === state.busDir);
}
function addBusStops(scene) {
  const stops = state.busStops || state.nearby;
  for (const stop of stops) if (stop.point) scene.points.push({ ...stop, mode: 'bus', color: '#117d67',
    dense: true, selected: stop.id === state.busStop?.id });
}
function addMetroStops(scene, lineStations) {
  for (const station of lineStations) scene.points.push({ ...station, mode: 'metro', color: '#17628e',
    important: station.lines.length > 1, selected: false });
}
function estimatedRailVehicles() {
  if (!railNetwork) return { status: 'unconfigured', vehicles: [] };
  const vehicles = [];
  for (const [index, line] of railNetwork.lines.entries()) {
    for (const [offset, train] of [[0, '推算'], [0.5, '推算']]) {
      const progress = ((time.minute / 90 + index * .37 + offset) % 1 + 1) % 1;
      const path = line.paths[index % line.paths.length];
      const point = path[Math.min(path.length - 1, Math.floor(progress * path.length))];
      if (point) vehicles.push({ train, point, observedAt: Date.now(), estimated: true });
    }
  }
  return { status: 'estimated', vehicles };
}
function demoMetroLive() {
  const now = Date.now();
  const validLines = network.stations[state.station].lines.map(id => lines.get(id));
  return { status: 'fixture', rows: validLines.slice(0, 2).map((line, index) => ({
    line: line.name, terminal: line.directions[index % 2], observedAt: now, arrivalAt: now + (index + 1) * 60000,
  })) };
}
function metroPath(points) {
  if (points.length < 3) return points;
  const result = [];
  const sample = (p0, p1, p2, p3, t) => {
    const t2 = t * t, t3 = t2 * t;
    return [
      0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
    ];
  };
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    for (let step = i ? 1 : 0; step < 8; step++) result.push(sample(p0, p1, p2, p3, step / 8));
  }
  result.push(points.at(-1));
  return result;
}
function renderMap(options = {}) {
  const scene = { paths: [], points: [], vehicles: [] };
  const railVehicles = state.railVehicles || (!state.railConfigured ? estimatedRailVehicles() : null);
  if (state.mode === 'overview' || state.mode === 'rail') {
    const overview = state.mode === 'overview';
    if (overview && state.overview.bus && state.busGeometry) {
      for (const paths of Object.values(state.busGeometry.routes)) for (const points of paths) {
        scene.paths.push({ points, color: '#208375', background: true });
      }
    }
    if (overview && state.overview.bus) addBusStops(scene);
    if ((!overview || state.overview.rail) && railNetwork) {
      const palette = ['#7a4c80', '#455084', '#5a569a', '#8e547a', '#675884'];
      for (const [i, line] of railNetwork.lines.entries()) {
        for (const points of line.paths) scene.paths.push({ points, color: palette[i % palette.length], rail: true });
      }
      scene.points.push(...railNetwork.stations.map(s => {
        const hub = railStations.find(rail => rail.code && rail.code === s.code);
        return { ...s, id: hub?.id || s.id, mode: 'rail', color: '#624c80', important: !!s.code, selected: hub?.id === state.rail };
      }));
    }
    if (!overview || state.overview.rail) scene.vehicles.push(...(railVehicles?.vehicles || []).map(v => ({
      ...v, color: railVehicles.status === 'estimated' ? '#8b6a2a' : railVehicles.status === 'fixture' ? '#9a6523' : '#5e396d', rail: true,
    })));
    if (overview && state.overview.metro) {
      scene.paths.push(...network.lines.map(line => ({ color: line.color,
        points: metroPath(line.stops.map(s => network.stations[s.station].point)) })));
      addMetroStops(scene, stations);
      scene.vehicles.push(...trips.flatMap(trip => {
        const point = position(trip, time.minute, network.stations);
        return point ? [{ point, color: lines.get(trip.line).color }] : [];
      }));
    }
    if (overview && state.overview.bus && busDirection()) {
      scene.vehicles.push(...(state.veh?.vehicles || []).filter(v => v.point && v.direction === state.busDir)
        .map(v => ({ ...v, color: '#087157', bus: true })));
    }
    if (!railNetwork && (!overview || state.overview.rail)) scene.points.push(...railStations.map(s => ({
      ...s, mode: 'rail', color: '#624c80', important: true, selected: s.id === state.rail,
    })));
    mapView(scene, options);
    return;
  }
  if (state.mode === 'metro') {
    const shown = visibleLines();
    const ids = new Set(shown.map(l => l.id));
    scene.detail = !!state.filter;
    scene.paths = shown.map(line => ({ color: line.color,
      points: metroPath(line.stops.map(s => network.stations[s.station].point)) }));
    scene.points = stations.filter(station => station.lines.some(id => ids.has(id))).map(station => ({
      ...station, mode: 'metro', color: lines.get(station.lines.find(id => ids.has(id))).color,
      selected: station.id === state.station, important: station.lines.length > 1 || shown.some(l =>
        l.stops[0].station === station.id || l.stops.at(-1).station === station.id),
    }));
    scene.vehicles = trips.filter(t => ids.has(t.line)).flatMap(t => {
      const point = position(t, time.minute, network.stations);
      return point ? [{ point, color: lines.get(t.line).color }] : [];
    });
  } else if (state.mode === 'bus') {
    const direction = busDirection();
    const directions = state.route?.directions || [];
    const stops = direction?.stops || [];
    if (directions.length) {
      for (const routeDirection of directions) scene.paths.push({
        color: routeDirection.direction === state.busDir ? '#117d67' : '#72b6a7',
        points: routeDirection.path.length > 1 ? routeDirection.path : routeDirection.stops.map(s => s.point).filter(Boolean),
      });
    } else {
      for (const paths of Object.values(state.busGeometry?.routes || {})) for (const points of paths) {
        scene.paths.push({ points, color: '#208375', background: true });
      }
      addBusStops(scene);
    }
    scene.points.push(...stops.filter(s => s.point).map((s, i) => ({
      ...s, mode: 'bus', color: '#117d67', important: i === 0 || i === stops.length - 1,
      selected: s.id === state.busStop?.id,
    })));
    if (state.busMapMetro) {
      addMetroStops(scene, stations);
      if (direction) for (const station of scene.points) if (station.mode === 'metro') station.ignoreFit = true;
    }
    scene.vehicles = (state.veh?.vehicles || []).filter(v => v.point)
      .map(v => ({ ...v, color: v.direction === state.busDir ? '#087157' : '#51a995', bus: true }));
  }
  mapView(scene, options);
}
function renderHeader() {
  savePreferences();
  const mode = state.mode;
  const direction = busDirection();
  $('#map-title').textContent = { overview: '交通线网总览', metro: '地铁线网', bus: state.route?.name || '公交线路', rail: '国铁路网' }[mode];
  $('#map-summary').textContent = {
    metro: network.lines.length + ' 条线路 · ' + stations.length + ' 座运营站 · ' +
      stations.filter(s => s.lines.length > 1).length + ' 座换乘站',
    bus: direction ? direction.from + ' → ' + direction.to : state.busStops ?
      '福州市民卡 · ' + state.busStops.length + ' 个站点 · 点击地图查线路' : '福州市民卡 · 线路、站点与车辆查询',
    overview: '公交、地铁与国铁 · 点击下方图例切换图层',
    rail: railNetwork ? railNetwork.lines.length + ' 条铁路及联络线 · 福州及周边区段' : '福州站 · 福州南站',
  }[mode];
  $('#map-source').textContent = state.amap ? '高德底图已启用' : '配置高德底图';
  $('#map-credit').textContent = (state.amap ? '© 高德地图 · ' : '') +
    { overview: '公交 市民卡 · 地铁 高德 · 铁路 © OpenStreetMap', metro: '站间连线 · 高德站点坐标', bus: '公交线路与站点 · 福州市民卡', rail: '铁路几何 © OpenStreetMap contributors' }[mode];
  $('#side-title').textContent = { overview: '线网与数据状态', metro: '车站到发', bus: '公交查询', rail: '铁路查询' }[mode];
  $('#search-form').hidden = mode === 'rail' || mode === 'overview';
  $('#search-submit').hidden = mode === 'metro';
  $('#search').placeholder = mode === 'metro' ? '搜索地铁站' : '搜索线路或公交站，例如 1路';
  const legend = $('#legend');
  legend.replaceChildren();
  if (mode === 'overview') {
    for (const [key, name, color] of [['metro', '地铁', '#147494'], ['bus', '公交', '#208375'], ['rail', '国铁', '#715386']]) {
      const b = button('', () => { state.overview[key] = !state.overview[key]; renderHeader(); renderMap(); }, state.overview[key]);
      b.append(dot(name, color)); legend.append(b);
    }
    legend.append(button('仅看公交', () => {
      state.overview = { metro: false, bus: true, rail: false };
      renderHeader(); renderMap({ fit: true });
    }));
  } else if (mode === 'metro') {
    legend.append(button('全线', () => filter(''), !state.filter));
    for (const l of network.lines) {
      const b = button('', () => filter(l.id), state.filter === l.id);
      b.append(dot(l.name, l.color)); legend.append(b);
    }
    const selection = el('select'); selection.setAttribute('aria-label', '地图地铁站点');
    for (const station of stations.filter(s => !state.filter || s.lines.includes(state.filter))) {
      const option = el('option', station.name); option.value = station.id; selection.append(option);
    }
    selection.value = state.station;
    selection.onchange = () => pick(selection.value, 'metro');
    legend.append(selection);
  } else if (mode === 'bus') {
    legend.append(button('公交线网', () => showNearby(true), !state.route));
    legend.append(button('地铁站', () => { state.busMapMetro = !state.busMapMetro; renderHeader(); renderMap(); }, state.busMapMetro));
    if (state.route) {
      for (const direction of state.route.directions) {
        legend.append(button('往 ' + direction.to, () => switchDirection(direction.direction), state.busDir === direction.direction));
      }
    }
  } else {
    for (const s of railHubs) legend.append(button(s.name, () => pick(s.id), s.id === state.rail));
    const select = el('select'); select.setAttribute('aria-label', '铁路查询站点');
    for (const s of railStations) { const opt = el('option', s.name); opt.value = s.id; select.append(opt); }
    select.value = state.rail;
    select.onchange = () => pick(select.value);
    legend.append(select);
  }
}
function filter(id) {
  state.filter = id;
  if (id) {
    state.chartLine = id;
    if (!network.stations[state.station].lines.includes(id)) {
      state.station = lines.get(id).stops[0].station;
      resetMetroLive();
    }
  }
  renderAll({ fit: true });
}
function resetMetroLive() {
  state.metro = null;
  invalidate();
  void poll();
}
function pick(id, mode) {
  if (mode && state.mode !== mode) {
    if (mode === 'bus') {
      const stop = state.busStopIndex?.get(id) || state.nearby.find(s => s.id === id);
      if (!stop) return;
      void switchMode('bus', { fit: false, nearby: false });
      void selectBusStop(stop);
    } else if (mode === 'metro' || railStations.some(s => s.id === id)) {
      void switchMode(mode, { fit: false }); pick(id);
    }
  } else if (state.mode === 'metro') {
    const station = network.stations[id];
    if (!station) return;
    state.station = id;
    if (state.filter && !station.lines.includes(state.filter)) state.filter = '';
    if (!station.lines.includes(state.chartLine)) state.chartLine = station.lines[0];
    resetMetroLive();
    closeSearch();
    $('#search').value = '';
    renderAll({ focus: station.point });
  } else if (state.mode === 'bus') {
    const stop = busDirection()?.stops.find(s => s.id === id) || state.busStopIndex?.get(id) || state.nearby.find(s => s.id === id);
    if (!stop) return;
    if (busDirection()?.stops.some(s => s.id === id)) {
      invalidate();
      state.busStop = stop;
      state.eta = null;
      renderAll({ focus: stop.point });
      void poll();
    } else void selectBusStop(stop);
  } else {
    const point = railStations.find(s => s.id === id) || railNetwork?.stations.find(s => s.id === id);
    if (!railStations.some(s => s.id === id)) { if (point) renderMap({ focus: point.point }); return; }
    state.rail = id;
    void loadRail();
    renderMap({ focus: point.point });
  }
}

function renderMetro(panel) {
  const station = network.stations[state.station];
  const meta = el('div', undefined, 'station-meta');
  for (const id of station.lines) {
    const l = lines.get(id);
    const b = button('', () => filter(id));
    b.append(dot(l.name, l.color)); meta.append(b);
  }
  panel.append(el('h3', station.name), meta);
  const live = state.metro;
  panel.append(tag(state.metroConfigured ? '实时预测' : '推算模式', state.metroConfigured ? 'live' : 'warn'));
  if (live?.status === 'live' || live?.status === 'fixture') {
    panel.append(tag(live.status === 'fixture' ? '演示到站' : '实时预测', live.status === 'fixture' ? 'warn' : 'live'));
    for (const row of live.rows) pair(panel, row.line + ' · 往 ' + row.terminal, formatHM(row.arrivalAt));
    if (live.rows.length) panel.append(el('p', '来源时间 ' + clockFormat.format(new Date(Math.max(...live.rows.map(row => row.observedAt)))), 'notes'));
  } else {
    const message = {
      unconfigured: '地铁实时源未接通 · 当前展示首末班与排班推算',
      empty: '当前站暂无有效实时到站',
      error: '地铁实时源暂不可用',
    }[live?.status || (state.metroConfigured ? '' : 'unconfigured')];
    if (message) panel.append(say(message));
  }
  for (const id of station.lines) {
    const line = lines.get(id);
    const stop = line.stops.find(s => s.station === station.id);
    for (const [direction, timings] of stop.calls.entries()) {
      if (!timings.notes?.length) continue;
      const card = el('div', undefined, 'arrival-card');
      pair(card, dot(line.name, line.color), el('strong', line.directions[direction]), 'arrival-top');
      for (const note of timings.notes) card.append(el('div', note, 'notes'));
      const upcoming = arrivals(trips, station.id, time.minute, id)
        .filter(a => a.direction === direction && a.calls.at(-1).station !== station.id).slice(0, 3);
      if (upcoming.length) pair(card, '预计到站 · 含推算', upcoming.map(a => {
        const minutes = Math.max(0, Math.round(a.minute - time.minute));
        return minutes <= 1 ? '即将到站' : minutes + ' 分钟 (' + hhmm(a.minute) + ')';
      }).join('  ·  '));
      panel.append(card);
    }
  }
  panel.append(el('p', '官网公告可能临时调整运营安排。地图位置按图表车次沿站间连线推算。', 'notes'));
}
function renderBus(panel) {
  const d = busDirection();
  if (state.busMessage) panel.append(say(state.busMessage));
  if (d) {
    const back = button('← 返回公交站点', () => {
      invalidate(); state.route = null; state.busStop = null; state.stopLines = [];
      state.veh = null; state.eta = null; state.departure = null; state.busMessage = '';
      renderAll({ fit: false });
    });
    back.className = 'back-button';
    panel.append(back);
    panel.append(el('h3', state.route.name), el('p', d.from + ' → ' + d.to, 'notes'));
    const meta = el('div', undefined, 'station-meta');
    if (d.first || d.last) meta.append(tag('首末班 ' + (d.first || '—') + '–' + (d.last || '—')));
    if (state.route.price) meta.append(tag('票价 ¥' + state.route.price));
    panel.append(meta);
    const count = state.veh?.vehicles?.filter(v => v.direction === state.busDir).length;
    const vehicleText = state.veh?.error ? '车辆源暂不可用' : count === undefined ? '正在查询车辆' :
      count ? 'GPS 实时 · 本方向 ' + count + ' 辆车' : '当前无车辆回报';
    panel.append(tag(vehicleText, count ? 'live' : ''));
    const latest = Math.max(0, ...(state.veh?.vehicles || []).filter(v => v.direction === state.busDir).map(v => v.observedAt));
    if (latest) panel.append(el('p', '最新 GPS 上报 ' + clockFormat.format(new Date(latest)), 'notes'));
    if (state.departure) pair(panel, '起点预计发车', formatHM(state.departure));
    const vehicles = (state.veh?.vehicles || []).slice().sort((a, b) => a.direction - b.direction || a.nextSeq - b.nextSeq);
    if (vehicles.length) {
      const vehicleCard = el('div', undefined, 'arrival-card');
      vehicleCard.append(el('strong', '实时车辆（双向）'));
      for (const vehicle of vehicles) {
        const direction = state.route.directions.find(item => item.direction === vehicle.direction);
        const nextStop = direction?.stops.find(stop => stop.seq === vehicle.nextSeq);
        const label = (direction ? '往 ' + direction.to : '方向 ' + vehicle.direction) +
          (nextStop ? ' · 下一站 ' + nextStop.name : '');
        pair(vehicleCard, label, vehicle.nextEta == null ? 'GPS' : vehicle.nextEta < 60 ? '即将到站' :
          '约 ' + Math.ceil(vehicle.nextEta / 60) + ' 分钟');
      }
      panel.append(vehicleCard);
    } else if (!state.veh?.error) panel.append(say('当前线路暂无车辆 GPS 回报'));
    if (state.busStop) {
      const card = el('div', undefined, 'arrival-card');
      card.append(el('strong', state.busStop.name));
      const eta = state.eta;
      if (eta?.error) card.append(say('到站查询暂不可用'));
      else if (!eta) card.append(el('p', '正在查询到站', 'notes'));
      else if (eta.stationsAway !== null || eta.distance !== null) {
        const parts = [];
        if (eta.stationsAway !== null) parts.push('剩余 ' + eta.stationsAway + ' 站');
        if (eta.distance !== null) parts.push(eta.distance >= 1000 ? (eta.distance / 1000).toFixed(1) + ' 公里' : Math.round(eta.distance) + ' 米');
        pair(card, '车辆距离回报', parts.join(' · '));
        const next = state.veh?.vehicles?.filter(v => v.direction === state.busDir && v.nextSeq === state.busStop.seq && v.nextEta != null && v.nextEta >= 0)
          .sort((a, b) => a.nextEta - b.nextEta)[0];
        if (next) pair(card, '上游预计到站', next.nextEta === 0 ? '到站' : '约 ' + Math.ceil(next.nextEta / 60) + ' 分钟');
      } else if (eta.originDepartureAt && eta.originDepartureAt > Date.now() - 60000) {
        pair(card, '起点预计发车', formatHM(eta.originDepartureAt));
      } else card.append(el('p', d.inRunTime ? '暂无本站到站预测' : '当前暂无车辆回报', 'notes'));
      panel.append(card);
    }
    const list = el('div', undefined, 'stop-list');
    for (const stop of d.stops) listButton(list, stop.seq + '  ' + stop.name, '', () => pick(stop.id), stop.id === state.busStop?.id);
    panel.append(list);
    const alternatives = state.stopLines.filter(line => line.id !== state.route.id || line.direction !== state.busDir);
    if (state.busStop && alternatives.length) {
      const card = el('div', undefined, 'arrival-card');
      card.append(el('strong', '本站其他线路 · ' + state.busStop.name));
      for (const line of alternatives.slice(0, 20)) listButton(card, line.name, '往 ' + line.to,
        () => selectRoute(line.id, line.direction, line.station));
      panel.append(card);
    }
    return;
  }
  if (state.busStop) {
    const back = button('← 返回公交站点', () => {
      state.busStop = null; state.stopLines = []; state.busMessage = ''; renderSide(); renderMap();
    });
    back.className = 'back-button';
    panel.append(back, el('h3', state.busStop.name), el('p', '选择线路和方向查看本车站的到站信息。', 'notes'));
    const list = el('div', undefined, 'stop-list');
    for (const l of state.stopLines) listButton(list, l.name, '往 ' + l.to, () => selectRoute(l.id, l.direction, l.station));
    if (!state.stopLines.length && !state.busMessage) list.append(say('该站暂无匹配线路'));
    panel.append(list);
    return;
  }
  panel.append(el('h3', '公交站点'), el('p', '点击地图站点查看经过线路，或从市政府附近站点开始。', 'notes'));
  const quick = el('div', undefined, 'quick');
  for (const value of ['1路', 'K1路', '福州火车站']) quick.append(button(value, () => { $('#search').value = value; void search(); }));
  panel.append(quick);
  const allStops = state.busStops || state.nearby;
  const pageSize = 80;
  const pages = Math.max(1, Math.ceil(allStops.length / pageSize));
  state.busStopPage = Math.min(state.busStopPage, pages - 1);
  panel.append(el('p', (state.busStops ? '全部 ' + state.busStops.length : '当前') + ' 个站点',
    'notes'));
  const list = el('div', undefined, 'stop-list');
  const start = state.busStopPage * pageSize;
  for (const s of allStops.slice(start, start + pageSize)) {
    listButton(list, s.name, s.distance == null ? '' : Math.round(s.distance) + ' 米', () => selectBusStop(s));
  }
  panel.append(list);
  const paging = el('div', undefined, 'directory-paging');
  const previous = button('上一页', () => { state.busStopPage--; renderSide(); });
  const next = button('下一页', () => { state.busStopPage++; renderSide(); });
  previous.disabled = !state.busStopPage;
  next.disabled = state.busStopPage + 1 >= pages;
  paging.append(previous, el('span', (state.busStopPage + 1) + ' / ' + pages), next);
  panel.append(paging);
}
function renderRail(panel) {
  const rail = railStations.find(s => s.id === state.rail);
  panel.append(el('h3', rail.name));
  const meta = el('div', undefined, 'station-meta');
  for (const id of rail.lines) meta.append(tag(lines.get(id).name));
  const railVehicles = state.railVehicles || (!state.railConfigured ? estimatedRailVehicles() : null);
  panel.append(meta, say(railVehicles?.vehicles.length ?
    (railVehicles.status === 'estimated' ? '推算位置 · ' : railVehicles.status === 'fixture' ? '演示位置 · ' : '实时位置 · ') + railVehicles.vehicles.length + ' 条' :
    state.railConfigured ? '当前暂无有效列车位置回报' : '12306 正晚点查询可用，地图位置按授权接口或排班推算。'));
  const form = el('form', undefined, 'rail-form');
  const inputLabel = el('label', '车次');
  const input = el('input');
  input.value = state.railTrain;
  input.placeholder = '例如 G28';
  input.maxLength = 8;
  input.required = true;
  input.setAttribute('list', 'rail-trains');
  input.oninput = () => { state.railTrain = input.value; };
  const list = el('datalist'); list.id = 'rail-trains';
  for (const train of state.railTrains || []) {
    const option = el('option'); option.value = train; list.append(option);
  }
  inputLabel.append(input, list);
  const directionLabel = el('label', '方向');
  const direction = el('select');
  for (const [value, text] of [['1', '发车'], ['0', '到达']]) {
    const option = el('option', text); option.value = value; direction.append(option);
  }
  direction.value = state.railDirection;
  direction.onchange = () => { state.railDirection = direction.value; };
  directionLabel.append(direction);
  const submit = el('button', '查正晚点'); submit.type = 'submit';
  form.append(inputLabel, directionLabel, submit);
  form.onsubmit = e => { e.preventDefault(); void railStatus(input.value); };
  panel.append(form);
  if (state.railTrains?.length) panel.append(el('p', '12306 候选车次 ' + state.railTrains.length + ' 个，输入车次可筛选。', 'notes'));
  if (state.railResult) {
    panel.append(say(state.railResult.message));
    if (state.railResult.receivedAt) panel.append(el('p', '12306 查询时间 ' + clockFormat.format(new Date(state.railResult.receivedAt)), 'notes'));
  }
  if (state.railAssignment) {
    const card = el('div', undefined, 'arrival-card');
    card.append(link(state.railAssignment.train + ' 动车组交路记录 · rail.re', sources.railAssignment));
    if (state.railAssignment.error) card.append(el('p', '动车组记录暂不可用', 'notes'));
    else if (!state.railAssignment.records.length) card.append(el('p', '暂无该车次的动车组记录', 'notes'));
    else for (const row of state.railAssignment.records) pair(card, row.unit, row.observed);
    panel.append(card);
  }
  for (const [text, url] of [['12306 正晚点', sources.rail], ['12306 时刻表', sources.railPlan], ['12306 列车状态', sources.railStatus]]) {
    const row = el('div', undefined, 'arrival-card'); row.append(link(text + ' ↗', url)); panel.append(row);
  }
  if (rail.metroId) panel.append(button('查看地铁接驳', () => { switchMode('metro'); pick(rail.metroId); }));
}

function renderOverview(panel) {
  panel.append(el('h3', '交通线网'), el('p', '使用图例切换交通图层，打开各交通页查看线路详情。', 'notes'));
  for (const [mode, title, detail] of [
    ['metro', '地铁', network.lines.length + ' 条运营线 · 地图列车位置按排班推算'],
    ['bus', '公交', (state.catalog?.routes.length ?? '—') + ' 条目录线路 · ' +
      (state.busGeometry ? Object.keys(state.busGeometry.routes).length + ' 条已绘制' :
        state.busGeometryError ? '线路几何暂不可用' : '正在读取线路几何')],
    ['rail', '国铁', (railNetwork?.lines.length ?? '—') + ' 条铁路及联络线 · ' +
      (state.railVehicles?.status === 'fixture' ? '演示列车位置' : state.railConfigured ? '已配置列车位置源' : '12306 车次与正晚点查询')],
  ]) {
    const row = el('div', undefined, 'arrival-card');
    pair(row, title, button('查看' + title, () => void switchMode(mode)));
    row.append(el('p', detail, 'notes')); panel.append(row);
  }
  if (state.route && state.overview.bus) panel.append(say('公交车辆图层跟踪 ' + state.route.name + ' 当前选中方向。'));
}

function busDirectory(content, subtitle, actions) {
  const catalog = state.catalog;
  const input = el('input');
  input.type = 'search'; input.placeholder = '筛选线路或终点';
  input.setAttribute('aria-label', input.placeholder);
  input.value = state.catalogQuery;
  actions.append(input);
  const items = el('div'); content.append(items);
  function draw() {
    const q = state.catalogQuery.trim().normalize('NFKC').toLowerCase();
    const routes = (catalog?.routes || []).filter(r => (r.name + ' ' + r.directions.map(d => d.terminal).join(' '))
      .normalize('NFKC').toLowerCase().includes(q));
    const pageSize = 25;
    const pages = Math.max(1, Math.ceil(routes.length / pageSize));
    state.catalogPage = Math.min(state.catalogPage, pages - 1);
    const offset = state.catalogPage * pageSize;
    subtitle.textContent = catalog ? '福州市民卡 · 收录 ' + catalog.routes.length + ' 条 · 匹配 ' + routes.length + ' 条' : '正在载入福州市民卡线路目录';
    items.replaceChildren(makeTable(['线路', '选择运行方向'], routes.slice(offset, offset + pageSize).map(route => {
      const buttons = el('div', undefined, 'directory-directions');
      for (const d of route.directions) buttons.append(button('往 ' + d.terminal, () => selectRoute(route.id, d.direction)));
      return [route.name, buttons];
    })));
    const paging = el('div', undefined, 'directory-paging');
    const previous = button('上一页', () => { state.catalogPage--; draw(); });
    const next = button('下一页', () => { state.catalogPage++; draw(); });
    previous.disabled = !state.catalogPage; next.disabled = state.catalogPage + 1 >= pages;
    paging.append(previous, el('span', (state.catalogPage + 1) + ' / ' + pages), next); items.append(paging);
  }
  input.oninput = () => { state.catalogQuery = input.value; state.catalogPage = 0; draw(); };
  draw();
  if (state.notices?.length) {
    const notice = el('details', undefined, 'bus-notices');
    notice.append(el('summary', '公交运营公告（' + state.notices.length + '）'));
    for (const n of state.notices) notice.append(el('h3', n.title), el('p', n.content, 'notes'));
    content.append(notice);
  }
}

async function loadRail() {
  const version = invalidate();
  const controller = selectedRequest = new AbortController();
  const station = railStations.find(s => s.id === state.rail).code;
  state.railTrains = null; state.railResult = null; state.railAssignment = null;
  renderAll();
  try {
    const result = await api('rail/trains', { station }, controller.signal);
    if (version === revision) { state.railTrains = result.trains; renderSide(); }
  } catch {
    // The form still accepts a known train number when the suggestions are unavailable.
  }
}

async function railStatus(value) {
  const train = value.trim().toUpperCase();
  if (!/^[A-Z]?\d{1,6}$/.test(train)) {
    state.railResult = { message: '请输入车次，例如 G28。' }; renderSide(); return;
  }
  const version = invalidate();
  const controller = selectedRequest = new AbortController();
  const station = railStations.find(s => s.id === state.rail).code;
  const direction = state.railDirection;
  state.railResult = { message: '正在查询 ' + train + '…' }; state.railAssignment = null; renderSide();
  const status = api('rail/status', { station, train, direction }, controller.signal).then(result => {
    if (version !== revision) return;
    state.railResult = { ...result, message: train + ' · ' + result.message };
    renderSide();
  }).catch(error => {
    if (version !== revision) return;
    state.railResult = { message: train + ' · ' + error.message };
    renderSide();
  });
  const assignment = api('rail/assignment', { train }, controller.signal).then(result => {
    if (version !== revision) return;
    state.railAssignment = { ...result, train }; renderSide();
  }).catch(() => {
    if (version !== revision) return;
    state.railAssignment = { train, error: true }; renderSide();
  });
  await Promise.all([status, assignment]);
}
function renderSide() {
  savePreferences();
  const panel = $('#side-content');
  const top = panel.scrollTop;
  const focus = panel.contains(document.activeElement) ? document.activeElement.textContent : null;
  panel.replaceChildren();
  ({ overview: renderOverview, metro: renderMetro, bus: renderBus, rail: renderRail })[state.mode](panel);
  panel.scrollTop = top;
  if (focus) Array.from(panel.querySelectorAll('button,a')).find(node => node.textContent === focus)?.focus({ preventScroll: true });
}

function makeTable(headers, rows) {
  const wrap = el('div', undefined, 'table-scroll');
  const table = el('table'); const thead = el('thead'); const heading = el('tr');
  for (const value of headers) { const th = el('th', value); th.scope = 'col'; heading.append(th); }
  thead.append(heading); table.append(thead);
  const tbody = el('tbody');
  for (const row of rows) {
    const tr = el('tr');
    for (const value of row) {
      const td = el('td');
      td.append(value instanceof Node ? value : document.createTextNode(value ?? '—'));
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(tbody); wrap.append(table);
  return wrap;
}

function renderLower() {
  savePreferences();
  const title = $('#lower-title'), subtitle = $('#lower-subtitle');
  const actions = $('#lower-actions'), content = $('#lower-content');
  actions.replaceChildren(); content.replaceChildren();
  if (state.mode === 'overview') {
    title.textContent = '线网来源'; subtitle.textContent = '福州及周边区段';
    content.append(makeTable(['图层', '数据来源'], [
      ['地铁', '福州地铁服务时间与高德站点坐标'], ['公交', '福州市民卡线路目录与线路几何'],
      ['国铁', link('OpenStreetMap 轨道几何与署名', 'https://www.openstreetmap.org/copyright')],
    ]));
  } else if (state.mode === 'metro') {
    const line = lines.get(state.chartLine);
    title.textContent = state.table ? '站点首末班' : '列车运行图';
    subtitle.textContent = state.table ? line.name + ' · 福州地铁官网' :
      line.name + ' · 实线为公布时刻，虚线为排班推算' + (line.name === '滨海快线' ? ' · 展示已公布的边界车次' : '');
    const select = el('select');
    select.setAttribute('aria-label', '运行图线路');
    for (const entry of network.lines) {
      const option = el('option', entry.name); option.value = entry.id; select.append(option);
    }
    select.value = state.chartLine;
    select.onchange = () => { state.chartLine = select.value; renderLower(); };
    actions.append(select, button('−', () => { state.chartScale = Math.max(.7, +(state.chartScale - .15).toFixed(2)); renderLower(); }),
      el('span', Math.round(state.chartScale * 100) + '%', 'chart-scale'),
      button('+', () => { state.chartScale = Math.min(2.5, +(state.chartScale + .15).toFixed(2)); renderLower(); }),
      button(line.directions[state.chartDirection], () => { state.chartDirection ^= 1; renderLower(); }),
      button('跟随当前', () => { state.follow = !state.follow; state.table = false; renderLower(); }, state.follow && !state.table),
      button('首末班表', () => { state.table = !state.table; renderLower(); }, state.table));
    if (state.table) {
      content.append(makeTable(['站点', ...line.directions], line.stops.map(stop => [
        button(network.stations[stop.station].name, () => pick(stop.station)),
        ...stop.calls.map(call => call.notes.join('；') || '—'),
      ])));
    } else {
      const scroller = el('div', undefined, 'chart-scroll');
      const chart = el('canvas', undefined, 'chart');
      chart.setAttribute('aria-label', line.name + '列车运行图，可切换至首末班表');
      scroller.append(chart); content.append(scroller);
      paintChart();
      chart.addEventListener('wheel', event => {
        event.preventDefault();
        state.chartScale = Math.max(.7, Math.min(2.5, +(state.chartScale + (event.deltaY < 0 ? .1 : -.1)).toFixed(2)));
        renderLower();
      }, { passive: false });
    }
  } else if (state.mode === 'bus') {
    const d = busDirection();
    title.textContent = d ? '公交停靠站' : '公交线路目录';
    subtitle.textContent = d ? d.from + ' → ' + d.to : '支持按站名和线路名称查询福州市民卡覆盖的公交服务';
    if (d) content.append(makeTable(['站序', '站名'], d.stops.map(s => [s.seq, button(s.name, () => pick(s.id))])));
    else busDirectory(content, subtitle, actions);
  } else {
    title.textContent = '国铁与地铁接驳'; subtitle.textContent = '福州主要客运枢纽';
    content.append(makeTable(['铁路枢纽', '地铁站点', '接驳线路'], railHubs.map(s => [
      button(s.name, () => pick(s.id)), network.stations[s.id].name, s.lines.map(id => lines.get(id).name).join('、'),
    ])));
    if (railNetwork) content.append(makeTable(['铁路及联络线', '图中几何区段'], railNetwork.lines.map(line => [line.name, String(line.paths.length)])));
  }
}
function paintChart() {
  const chart = $('.chart');
  if (chart) renderChart(chart, lines.get(state.chartLine), network.stations, trips, state.chartDirection, time.minute, state.follow, state.station, state.chartScale);
}
function renderAll(options = {}) {
  savePreferences();
  renderHeader(); renderMap(options); renderSide(); renderLower();
}

async function switchMode(mode, options = {}) {
  state.mode = mode;
  savePreferences();
  history.replaceState(null, '', '#' + mode);
  invalidate(); closeSearch();
  $('#search').value = '';
  for (const tab of document.querySelectorAll('[data-mode]')) tab.setAttribute('aria-pressed', tab.dataset.mode === mode);
  $('#side-content').scrollTop = 0;
  renderAll({ fit: options.fit ?? true });
  if (['overview', 'bus'].includes(mode) && !state.busGeometry) {
    const [geometry, stopData] = await Promise.all([localData('bus-geometry'), localData('bus-stops')]);
    if (geometry) state.busGeometry = geometry;
    if (stopData) {
      state.busStops = stopData.stops;
      state.busStopIndex = new Map(state.busStops.map(s => [s.id, s]));
    }
    state.busGeometryError = !geometry;
    if (state.mode === mode) renderAll({ fit: (options.fit ?? true) && !state.route && !state.busStop });
  }
  if (state.mode === mode && mode === 'bus' && options.nearby !== false && !state.nearby.length && !state.route && !state.busStop) await showNearby(false);
  if (mode === 'rail') await loadRail();
  void poll();
}

async function showNearby(reset) {
  const version = invalidate();
  const controller = selectedRequest = new AbortController();
  if (reset) {
    state.route = null; state.busStop = null; state.stopLines = []; state.veh = null; state.eta = null; state.departure = null;
    closeSearch();
  }
  state.busMessage = '正在查询周边站点';
  renderAll({ fit: reset });
  try {
    const result = await api('bus/nearby', {}, controller.signal);
    if (revision !== version) return;
    state.nearby = result.stops;
    state.busMessage = result.stops.length ? '' : '市中心查询暂无结果';
  } catch (error) {
    if (revision !== version) return;
    state.busMessage = error.message;
  }
  renderAll({ fit: !state.busStops });
}
async function selectBusStop(stop) {
  closeSearch();
  const version = invalidate();
  const controller = selectedRequest = new AbortController();
  state.route = null; state.busStop = stop; state.stopLines = []; state.veh = null; state.eta = null;
  state.busMessage = '正在查询本站线路';
  renderAll({ focus: stop.point });
  try {
    const result = await api('bus/stop', { station: stop.id || '', q: stop.name }, controller.signal);
    if (revision !== version) return;
    state.stopLines = result.lines; state.busMessage = '';
  } catch (error) {
    if (revision !== version) return;
    state.busMessage = error.message;
  }
  renderSide();
}
async function selectRoute(id, direction, stopId) {
  closeSearch();
  const version = invalidate();
  const controller = selectedRequest = new AbortController();
  state.route = null; state.veh = null; state.eta = null; state.departure = null; state.busStop = null; state.busMessage = '正在查询线路';
  renderSide();
  try {
    const r = await api('bus/route', { id }, controller.signal);
    if (revision !== version) return;
    if (!r.directions.length) throw new Error('该线路暂无可用站序');
    state.route = r; state.busMessage = '';
    state.busDir = r.directions.some(d => d.direction === direction) ? direction : r.directions[0].direction;
    const d = busDirection();
    state.busStop = d.stops.find(s => s.id === stopId) || d.stops[0];
    state.stopLines = [];
    if (state.busStop) {
      const stopResult = await api('bus/stop', { station: state.busStop.id, q: state.busStop.name }, controller.signal)
        .catch(() => null);
      if (revision === version && stopResult) state.stopLines = stopResult.lines;
    }
  } catch (error) {
    if (revision !== version) return;
    state.busMessage = error.message;
  }
  $('#side-content').scrollTop = 0;
  renderAll({ fit: true });
  void poll();
}
function switchDirection(direction) {
  if (!state.route || state.busDir === direction) return;
  invalidate(); state.busDir = direction;
  const opposite = busDirection();
  state.busStop = opposite.stops.find(s => s.id === state.busStop?.id) || opposite.stops[0];
  state.eta = null; state.departure = null;
  renderAll({ fit: true });
  void poll();
}

async function poll() {
  if (pollBusy || document.hidden) return;
  const version = revision;
  const controller = pollRequest = new AbortController();
  pollBusy = true;
  try {
    if (state.mode === 'metro' && state.metroConfigured) {
      const result = await api('metro/live', { station: state.station }, controller.signal)
        .catch(() => state.demoMode ? demoMetroLive() : ({ status: 'error' }));
      if (version === revision) { state.metro = result; renderSide(); }
    } else if ((state.mode === 'bus' || state.mode === 'overview') && state.route) {
      const id = state.route.id;
      const direction = state.busDir;
      const [veh, eta, departures] = await Promise.all([
        api('bus/vehicles', { id }, controller.signal).catch(() => ({ error: true })),
        state.busStop ? api('bus/eta', { id, direction: state.busDir, station: state.busStop.id, seq: state.busStop.seq }, controller.signal)
          .catch(() => ({ error: true })) : null,
        state.mode === 'bus' ? api('bus/departures', { id }, controller.signal).catch(() => null) : null,
      ]);
      if (version === revision) {
        state.veh = veh; state.eta = eta;
        state.departure = departures?.departures.find(d => d.direction === direction)?.time;
        renderMap(); renderSide();
      }
    }
    if (state.railConfigured && (state.mode === 'rail' || state.mode === 'overview')) {
      const vehicles = await api('rail/vehicles', {}, controller.signal)
        .catch(() => state.demoMode ? { ...estimatedRailVehicles(), status: 'fixture' } : null);
      if (version === revision) { state.railVehicles = vehicles; renderMap(); renderSide(); }
    }
  } finally {
    if (version === revision) pollBusy = false;
  }
}

async function search() {
  const q = $('#search').value.trim();
  if (!q) { closeSearch(); return; }
  const result = $('#results');
  result.hidden = false;
  if (state.mode === 'metro') {
    const term = q.normalize('NFKC').toLowerCase();
    const found = stations.filter(s => s.name.normalize('NFKC').toLowerCase().includes(term)).slice(0, 20);
    result.replaceChildren();
    for (const s of found) listButton(result, s.name, s.lines.map(id => lines.get(id).name).join(' / '), () => pick(s.id));
    if (!found.length) result.append(say('未找到地铁站'));
    return;
  }
  if (state.mode === 'bus' && state.busStops) {
    const term = q.normalize('NFKC').toLowerCase();
    const localStops = state.busStops.filter(stop => stop.name.normalize('NFKC').toLowerCase().includes(term)).slice(0, 60);
    result.replaceChildren();
    for (const stop of localStops) listButton(result, stop.name, '公交站', () => selectBusStop(stop));
    if (!localStops.length) result.append(say('未找到本地公交站点，正在查询线路'));
  }
  const current = ++searchRevision;
  searchRequest?.abort();
  const controller = searchRequest = new AbortController();
  result.replaceChildren(say('正在查询公交'));
  try {
    const rows = demoConfig?.mode === 'static-demo' && !busApi ? {
      routes: (state.catalog?.routes || []).filter(route => {
        const term = q.normalize('NFKC').toLowerCase();
        return route.name.normalize('NFKC').toLowerCase().includes(term) ||
          route.directions.some(direction => direction.terminal.normalize('NFKC').toLowerCase().includes(term));
      }).slice(0, 24).flatMap(route => route.directions.map(direction => ({
        id: route.id, name: route.name, terminal: direction.terminal, direction: direction.direction,
      }))),
      stops: [], partial: false,
    } : await api('bus/search', { q }, controller.signal);
    if (current !== searchRevision) return;
    result.replaceChildren();
    if (state.mode === 'bus' && state.busStops) {
      const term = q.normalize('NFKC').toLowerCase();
      for (const stop of state.busStops.filter(stop => stop.name.normalize('NFKC').toLowerCase().includes(term)).slice(0, 60)) {
        listButton(result, stop.name, '公交站', () => selectBusStop(stop));
      }
    }
    for (const r of rows.routes) listButton(result, r.name, '往 ' + r.terminal, () => selectRoute(r.id, r.direction));
    for (const s of rows.stops) listButton(result, s.name, s.lines?.split(',').slice(0, 3).join(' · ') || '公交站', () => selectBusStop(s));
    if (rows.partial) result.append(say('部分查询源暂不可用'));
    else if (!result.childElementCount) result.append(say('未找到公交线路或站点'));
  } catch (error) {
    if (current === searchRevision) result.replaceChildren(say(error.message));
  }
}

function sourceDialog() {
  const target = $('#source-content');
  target.replaceChildren();
  const entries = [
    ['地铁首末班和分时段间隔由福州地铁公布。数据核查于 ' + network.checked + '。', '福州地铁服务时间', sources.schedule],
    ['地图站点由高德提供。配置高德 Web JS Key 与安全密钥可启用街道底图。', '高德福州地铁图', sources.map],
    ['公交线路、站点和车辆距离按需查询福州市民卡。车辆坐标暂缺时地图不显示该车。', '福州市民卡实时公交', sources.bus],
    ['e福州独立网页请求目前返回 401。看板支持接入获授权的地铁站级到站预测。', 'e福州地铁查询', sources.metro],
    ['国铁候选车次和按车次查询正晚点来自铁路 12306。查询结果取决于 12306 回报。', '铁路 12306', sources.rail],
    ['动车组交路记录按车次查询，显示车组编号和记录时刻。', 'rail.re', sources.railAssignment],
  ];
  for (const [text, name, url] of entries) {
    const paragraph = el('p', text + ' ');
    paragraph.append(link(name, url)); target.append(paragraph);
  }
  $('#sources').showModal();
}
function aboutDialog() { $('#about').showModal(); }
for (const tab of document.querySelectorAll('[data-mode]')) tab.onclick = () => {
  if (tab.dataset.mode !== state.mode) void switchMode(tab.dataset.mode);
};
$('#search-form').onsubmit = e => { e.preventDefault(); void search(); };
$('#search').oninput = () => { if (state.mode === 'metro' || !$('#search').value) void search(); };
$('#search').onkeydown = e => { if (e.key === 'Escape') closeSearch(); };
document.addEventListener('click', e => { if (!e.target.closest('.side-head')) closeSearch(); });
$('#open-sources').onclick = $('#footer-sources').onclick = sourceDialog;
$('#open-about').onclick = $('#footer-about').onclick = aboutDialog;
$('#map-source').onclick = () => {
  const staticConfig = readStaticAmapConfig();
  if (staticConfig) {
    $('#amap-key').value = staticConfig.key;
    $('#amap-security-code').value = staticConfig.securityCode;
  }
  $('#amap-status').textContent = state.amap ? '高德街道底图已启用' : state.amapConfigured ?
    '已读取 Key 与安全密钥，底图尚未成功加载' : state.staticDemo ?
      '静态 Demo 尚未配置高德 Web Key 和安全密钥' : '未检测到高德 Web Key 和安全密钥';
  $('#map-settings').showModal();
};
$('#amap-form').onsubmit = async event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const status = $('#amap-status');
  status.textContent = '正在保存…';
  try {
    const key = String(form.get('key') || '').trim();
    const securityCode = String(form.get('securityCode') || '').trim();
    if (!/^[A-Za-z0-9_-]{20,}$/.test(key) || !/^[A-Za-z0-9_-]{10,}$/.test(securityCode)) {
      throw new Error('高德 Key 或安全密钥格式不正确');
    }
    if (demoConfig?.mode === 'static-demo') {
      saveStaticAmapConfig({ key, securityCode });
      state.amapConfigured = true;
      status.textContent = '已保存。正在加载高德街道底图';
      state.amap = await setupAmap(key, { securityCode });
      renderHeader(); renderMap();
      if (!state.amap) status.textContent = '配置已保存，但底图加载失败，请检查高德控制台的域名白名单';
      return;
    }
    const response = await fetch('./api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, securityCode }) });
    const raw = await response.text();
    let result;
    try { result = raw ? JSON.parse(raw) : {}; }
    catch { throw new Error(/^\s*<(?:!doctype|html)\b/i.test(raw) ?
      '当前页面未连接到项目服务，请使用 npm start 启动后再配置' : '服务返回了无效数据'); }
    if (!response.ok) throw new Error(result.error || '保存失败');
    state.amapConfigured = true;
    status.textContent = '已保存。正在加载高德街道底图';
    state.amap = await setupAmap(result.amapKey);
    renderHeader(); renderMap();
    if (!state.amap) status.textContent = '配置已保存，但底图加载失败，请检查域名白名单和安全密钥';
  } catch (error) {
    status.textContent = error.message;
  }
};
$('#footer-source').textContent = '地铁基础资料核查 ' + network.checked + ' · UTC+8';
attachMap(pick);
renderAll({ fit: true });
new ResizeObserver(paintChart).observe($('#lower'));
function tick() {
  const date = new Date();
  $('#clock').textContent = clockFormat.format(date);
  const next = cityTime(date);
  if (next.weekday !== time.weekday) trips = buildTrips(network, next.weekday);
  const minuteChanged = Math.floor(next.minute) !== Math.floor(time.minute);
  time = next;
  if (state.mode === 'metro') {
    renderMap();
    if (minuteChanged) { paintChart(); renderSide(); }
  } else if (state.mode === 'overview' && minuteChanged) renderMap();
}
tick();
setInterval(tick, 1000);
setInterval(() => void poll(), 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void poll(); });
api('config').catch(() => demoConfig?.config || { amapKey: null, metroLive: false, railLive: false, demoMode: true })
  .then(async config => {
  const staticConfig = readStaticAmapConfig();
  const amapKey = staticConfig?.key || config.amapKey;
  state.amapConfigured = !!amapKey;
  state.metroConfigured = !!config.metroLive;
  state.demoMode = config.demoMode === true;
  state.railConfigured = !!config.railLive;
  void poll();
  state.amap = await setupAmap(amapKey, staticConfig?.securityCode ? { securityCode: staticConfig.securityCode } : undefined);
  renderHeader();
}).catch(() => {});
api('preferences').then(saved => {
  if (!savedPreferences && saved && Object.keys(saved).length) {
    applyPreferences(saved);
    renderAll();
  }
}).catch(() => {});
api('bus/catalog').then(catalog => {
  state.catalog = catalog;
  if (state.mode === 'bus' && !state.route) renderLower();
  if (state.mode === 'overview') renderSide();
}).catch(() => {});
api('bus/notices').then(result => {
  state.notices = result.notices;
  if (state.mode === 'bus' && !state.route) renderLower();
}).catch(() => {});
const requestedMode = location.hash.slice(1);
if (['overview', 'bus', 'rail'].includes(requestedMode)) void switchMode(requestedMode);
