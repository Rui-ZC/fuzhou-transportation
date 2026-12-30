import { cp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const site = new URL('../site/', import.meta.url);
await mkdir(site, { recursive: true });
await cp(new URL('../web/', import.meta.url), site, { recursive: true, force: true });
await cp(new URL('../LICENSE', import.meta.url), new URL('../site/LICENSE', import.meta.url), { force: true });
await writeFile(new URL('../site/demo-config.json', import.meta.url), JSON.stringify({
  generatedAt: new Date().toISOString(), mode: 'static-demo',
  busApi: process.env.BUS_API_URL || '',
  config: { amapKey: null, metroLive: true, railLive: true, demoMode: true },
}, null, 2) + '\n');
console.log('static demo built at ' + resolve(fileURLToPath(site)));
