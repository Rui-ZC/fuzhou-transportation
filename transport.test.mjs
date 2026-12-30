import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { arrivals, buildTrips, cityTime, hhmm, position } from './web/timetable.js';

const network = JSON.parse(await readFile(new URL('./web/data/network.json', import.meta.url), 'utf8'));
const weekday = buildTrips(network, true);
const saturday = buildTrips(network, false);
const line = name => network.lines.find(l => l.name === name);
const station = name => Object.values(network.stations).find(s => s.name === name).id;

test('operating network and stable station groups', () => {
  assert.deepEqual(network.lines.map(l => l.stops.length), [25, 22, 23, 20, 19, 12]);
  assert.equal(Object.keys(network.stations).length, 106);
  assert.equal(Object.values(network.stations).filter(s => s.lines.length > 1).length, 14);
  assert.equal(network.stations[station('帝封江')].lines.length, 3);
  assert.notEqual(station('三叉街'), station('三叉街(滨海快线)'));
  for (const name of ['壶井', '莲花', '滨海西']) assert.ok(!stationExists(name));
  function stationExists(name) { return Object.values(network.stations).some(s => s.name === name); }
});

test('overview datasets cover the bus directory and keep Binhai Express in metro', async () => {
  const load = name => readFile(new URL('./web/data/' + name + '.json', import.meta.url), 'utf8').then(JSON.parse);
  const [catalog, shapes, rail, busStops] = await Promise.all(['bus-catalog', 'bus-geometry', 'rail-network', 'bus-stops'].map(load));
  assert.ok(catalog.routes.length >= 400);
  assert.deepEqual(Object.keys(shapes.routes).sort(), catalog.routes.map(r => r.id).sort());
  assert.ok(busStops.stops.length > 5000);
  assert.equal(new Set(busStops.stops.map(stop => stop.id)).size, busStops.stops.length);
  assert.ok(busStops.stops.every(stop => stop.point.length === 2 && stop.point.every(Number.isFinite)));
  assert.equal(rail.coordinateSystem, network.coordinateSystem);
  assert.ok(rail.lines.some(l => l.name === '合福高速线'));
  assert.ok(rail.lines.some(l => l.name === '福平线'));
  assert.ok(!rail.lines.some(l => l.name === '滨海快线'));
});

test('operator first and last time, service day, and map interpolation agree', () => {
  const first = weekday.find(t => t.line === line('1号线').id && t.kind === '首班' && t.direction === 0);
  assert.deepEqual(first.calls.slice(0, 3).map(c => [network.stations[c.station].name, hhmm(c.minute)]),
    [['象峰', '06:00'], ['秀山', '06:02'], ['罗汉山', '06:04']]);
  assert.equal(arrivals([first], station('秀山'), 361)[0].minute, 362);
  const a = network.stations[station('象峰')].point;
  const b = network.stations[station('秀山')].point;
  const point = position(first, 361, network.stations);
  assert.ok(point.every((v, i) => Math.abs(v - (a[i] + b[i]) / 2) < 1e-10));
  assert.equal(position(first, 359, network.stations), null);
  const last = weekday.find(t => t.line === line('1号线').id && t.kind === '末班' && t.direction === 0);
  assert.equal(hhmm(last.calls.at(-1).minute), '次日 00:23');
  assert.deepEqual(cityTime(new Date('2026-12-25T16:07:00Z')), { minute: 1447, weekday: true });
  assert.equal(cityTime(new Date('2026-12-25T22:00:00Z')).weekday, false);
  assert.ok(weekday.length > saturday.length);
  for (const trip of weekday) {
    assert.ok(trip.calls.every((call, i) => !i || call.minute > trip.calls[i - 1].minute));
    assert.ok(trip.calls.every(call => network.stations[call.station]?.lines.includes(trip.line)));
  }
});

test('short turn, express, and omitted calls use different stop sequences', () => {
  const short = weekday.find(t => t.line === line('6号线').id && t.kind === '区间末班');
  assert.equal(short.terminal, station('万寿'));
  assert.equal(short.calls[0].minute, 22 * 60 + 30);
  const direct = weekday.find(t => t.kind === '首班直达');
  assert.deepEqual(direct.calls.map(c => network.stations[c.station].name),
    ['福州火车站', '闽都', '三叉街(滨海快线)', '机场', '文岭']);
  assert.ok(!weekday.some(t => t.line === line('滨海快线').id && t.estimated));
});

test('metro feed contract rejects stale observations and preserves fixture label', async () => {
  const target = station('东街口');
  const upstream = createServer((req, res) => {
    const now = Date.now();
    const id = new URL(req.url, 'http://localhost').searchParams.get('station');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ station: id, is_fixture: true, rows: [
      { line: '1号线', terminal: '三江口', observedAt: now, arrivalAt: now + 60000 },
      { line: '4号线', terminal: '半洲', observedAt: now - 120000, arrivalAt: now + 90000 },
      { line: '6号线', terminal: '潘墩', observedAt: now, arrivalAt: now + 70000 },
    ] }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  process.env.PORT = '0';
  delete process.env.FZ_METRO_LIVE_URL;
  const { server } = await import('./server.mjs');
  if (!server.listening) await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const missing = await fetch(base + '/api/metro/live?station=' + station('象峰')).then(r => r.json());
    assert.equal(missing.status, 'unconfigured');
    process.env.FZ_METRO_LIVE_URL = 'http://127.0.0.1:' + upstream.address().port;
    const fixture = await fetch(base + '/api/metro/live?station=' + target).then(r => r.json());
    assert.equal(fixture.status, 'fixture');
    assert.equal(fixture.rows.length, 1);
    assert.equal(fixture.rows[0].terminal, '三江口');
    assert.equal((await fetch(base + '/api/metro/live?station=unknown')).status, 400);
    assert.equal((await fetch(base + '/api/bus/eta?id=bad')).status, 400);
    delete process.env.FZ_RAIL_LIVE_URL;
    const rail = await fetch(base + '/api/rail/vehicles').then(r => r.json());
    assert.deepEqual(rail, { status: 'unconfigured', vehicles: [] });
    const preferenceResponse = await fetch(base + '/api/preferences', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'bus', chartScale: 1.2 }),
    });
    assert.equal(preferenceResponse.status, 200);
    const cookie = preferenceResponse.headers.get('set-cookie');
    assert.match(cookie, /fz-transit-preferences=/);
    const savedPreferences = await fetch(base + '/api/preferences', { headers: { Cookie: cookie.split(';', 1)[0] } }).then(r => r.json());
    assert.deepEqual(savedPreferences, { mode: 'bus', chartScale: 1.2 });
    assert.equal((await fetch(base + '/server.mjs')).status, 404);
    assert.equal((await fetch(base)).status, 200);
  } finally {
    server.close();
    upstream.close();
  }
});

test('rail position feed accepts fresh GCJ-02 fixture vehicles', async () => {
  const upstream = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ coordinateSystem: 'GCJ-02', is_fixture: true, vehicles: [
      { train: 'G28', point: [119.31, 26.08], observedAt: Date.now() },
      { train: 'G29', point: [119.31, 26.08], observedAt: Date.now() - 120000 },
    ] }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  process.env.FZ_RAIL_LIVE_URL = 'http://127.0.0.1:' + upstream.address().port;
  process.env.PORT = '0';
  const { server } = await import('./server.mjs?railfixture=' + Date.now());
  if (!server.listening) await once(server, 'listening');
  try {
    const body = await fetch('http://127.0.0.1:' + server.address().port + '/api/rail/vehicles').then(r => r.json());
    assert.equal(body.status, 'fixture');
    assert.deepEqual(body.vehicles.map(v => v.train), ['G28']);
  } finally {
    server.close();
    upstream.close();
    delete process.env.FZ_RAIL_LIVE_URL;
  }
});
