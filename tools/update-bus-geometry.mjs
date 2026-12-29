import { writeFile, readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { busCatalog, route } from '../providers.mjs';

const file = new URL('../web/data/bus-geometry.json', import.meta.url);
const stopFile = new URL('../web/data/bus-stops.json', import.meta.url);
const catalog = await busCatalog();
const previous = await readFile(file, 'utf8').then(JSON.parse).catch(() => ({ routes: {} }));
const previousStops = await readFile(stopFile, 'utf8').then(JSON.parse).catch(() => ({ stops: [] }));
const shapes = {};
const stops = new Map();
const failed = [];
const missingStops = new Set();
const round = point => point.map(value => +value.toFixed(5));
function simplify(points) {
  return points.map(round).filter((point, index, list) => !index || index === list.length - 1 ||
    Math.hypot(point[0] - list[index - 1][0], point[1] - list[index - 1][1]) > 0.00022);
}
for (let offset = 0; offset < catalog.routes.length; offset += 4) {
  const batch = catalog.routes.slice(offset, offset + 4);
  await Promise.all(batch.map(async ({ id }) => {
    try {
      const row = await route(id);
      for (const direction of row.directions) for (const stop of direction.stops) {
        if (stop.id && stop.name && stop.point) stops.set(stop.id, { id: stop.id, name: stop.name, point: round(stop.point) });
      }
      const paths = row.directions.map(d => simplify(
        d.path.length > 1 ? d.path : d.stops.map(s => s.point).filter(Boolean)
      )).filter(path => path.length >= 2);
      if (!paths.length) throw new Error('Empty path');
      shapes[id] = paths;
    } catch {
      missingStops.add(id);
      if (previous.routes[id]) shapes[id] = previous.routes[id];
      else failed.push(id);
    }
  }));
  if (offset % 40 === 0) console.log(Math.min(offset + 4, catalog.routes.length) + ' / ' + catalog.routes.length);
  await delay(550);
}
if (missingStops.size) for (const stop of previousStops.stops) if (!stops.has(stop.id)) stops.set(stop.id, stop);
await writeFile(stopFile, JSON.stringify({
  source: catalog.source, receivedAt: catalog.receivedAt, missing: [...missingStops],
  stops: [...stops.values()].sort((a, b) => a.id.localeCompare(b.id)),
}) + '\n');
await writeFile(file, JSON.stringify({
  source: catalog.source, receivedAt: catalog.receivedAt, catalogSize: catalog.routes.length, missing: failed, routes: shapes,
}) + '\n');
console.log(Object.keys(shapes).length + ' with geometry, ' + failed.length + ' missing');
console.log(stops.size + ' stop IDs, ' + missingStops.size + ' route queries failed');
