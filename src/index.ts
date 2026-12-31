import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseAdminPublicKeys } from '@/lib/admin/keys';
import { parsePublicBaseUrl } from '@/lib/map/photo';
import { SqliteMapPlaceStore } from '@/lib/map/sqlite';
import { createApp } from '@/server';

const publicBaseUrl = parsePublicBaseUrl(process.env['OCP_PUBLIC_BASE_URL']);
if (publicBaseUrl === null) {
  process.stderr.write(
    'OCP_PUBLIC_BASE_URL must be an https:// origin without a trailing slash, such as https://api.opencryptopay.io\n',
  );
  process.exit(1);
}

const filename = process.env['PLACE_DB']?.trim() || 'data/places.sqlite';
if (filename !== ':memory:') {
  mkdirSync(dirname(filename), { recursive: true });
}

const store = new SqliteMapPlaceStore(filename);
store.refreshActivity(Date.now());
setInterval(() => {
  // A failed refresh, such as a database still locked after the busy timeout, must not end
  // the process: the next tick tries again.
  try {
    store.refreshActivity(Date.now());
  } catch (error) {
    process.stderr.write(
      `${JSON.stringify({
        event: 'activity_refresh_failed',
        error: error instanceof Error ? error.message : String(error),
      })}\n`,
    );
  }
}, 1000);
const parsedPort = Number(process.env['PORT'] ?? '3000');
const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
const token = process.env['OCP_PLACE_INGEST_TOKEN'];
const adminKeysRaw = process.env['OCP_ADMIN_PUBLIC_KEYS'];
const adminHost = (process.env['OCP_ADMIN_HOST'] ?? '').trim().toLowerCase();
const adminKeys =
  adminKeysRaw === undefined || adminKeysRaw.trim() === ''
    ? []
    : parseAdminPublicKeys(adminKeysRaw);

const app = createApp({
  store,
  env: process.env,
  fetchImpl: (input, init) => globalThis.fetch(input, init),
  adminKeys,
  adminHost,
  publicBaseUrl,
  ...(token === undefined ? {} : { ingestToken: token }),
});

Bun.serve({
  hostname: '0.0.0.0',
  port,
  fetch: app.fetch,
});
