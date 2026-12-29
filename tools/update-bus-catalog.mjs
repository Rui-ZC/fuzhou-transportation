import { writeFile } from 'node:fs/promises';
import { busCatalog } from '../providers.mjs';

const catalog = await busCatalog();
await writeFile(new URL('../web/data/bus-catalog.json', import.meta.url), JSON.stringify(catalog) + '\n');
console.log(catalog.routes.length + ' routes, ' +
  catalog.routes.reduce((sum, route) => sum + route.directions.length, 0) + ' directions');
