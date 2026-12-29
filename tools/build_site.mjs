import { cp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = new URL('../', import.meta.url);
const site = new URL('../site/', import.meta.url);
await mkdir(site, { recursive: true });
await cp(new URL('../web/', import.meta.url), site, { recursive: true, force: true });
await writeFile(new URL('../site/demo-config.json', import.meta.url), JSON.stringify({
  generatedAt: new Date().toISOString(), mode: 'static-demo',
}, null, 2) + '\n');
console.log('static demo built at ' + resolve(site.pathname));
