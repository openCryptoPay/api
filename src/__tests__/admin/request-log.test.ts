import { generateKeyPairSync } from 'node:crypto';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminRequestLogLine } from '@/lib/admin/request-log';
import { signAdminRequest } from '@/lib/admin/signature';
import { MemoryMapPlaceStore } from '@/lib/map/store';
import { createApp } from '@/server';

const HOST = 'api.example.test';
const NOW_MS = 1_700_000_000_000;
const pair = generateKeyPairSync('ed25519');

const base = {
  accepted: false,
  status: 401,
  method: 'GET',
  url: `https://${HOST}/admin/places`,
  connectingIp: '203.0.113.7',
};

function clientIp(connectingIp: string | undefined): unknown {
  const line = JSON.parse(adminRequestLogLine({ ...base, connectingIp })) as { clientIp: unknown };
  return line.clientIp;
}

describe('adminRequestLogLine', () => {
  it('writes the fields in a fixed order', () => {
    expect(adminRequestLogLine(base)).toBe(
      '{"event":"admin_request","outcome":"refused","status":401,"method":"GET","path":"/admin/places","clientIp":"203.0.113.7"}',
    );
    expect(adminRequestLogLine({ ...base, accepted: true, status: 200 })).toContain(
      '"outcome":"accepted","status":200',
    );
  });

  it('drops the query string and keeps control characters encoded on one line', () => {
    const line = adminRequestLogLine({
      ...base,
      url: `https://${HOST}/admin/a%0A%22%7D?token=secret#part`,
    });
    expect(JSON.parse(line)).toMatchObject({ path: '/admin/a%0A%22%7D' });
    expect(line).not.toContain('secret');
    expect(line).not.toContain('\n');
  });

  it('bounds the method and the path', () => {
    const line = adminRequestLogLine({
      ...base,
      method: 'M'.repeat(500),
      url: `https://${HOST}/admin/${'a'.repeat(5000)}`,
    });
    const parsed = JSON.parse(line) as { method: string; path: string };
    expect(parsed.method).toHaveLength(16);
    expect(parsed.path).toHaveLength(256);
  });

  it('keeps an IP address and nulls everything else', () => {
    expect(clientIp('2001:db8::1')).toBe('2001:db8::1');
    expect(clientIp(undefined)).toBeNull();
    expect(clientIp('')).toBeNull();
    expect(clientIp('203.0.113.7, 198.51.100.1')).toBeNull();
    expect(clientIp('203.0.113.7","outcome":"accepted')).toBeNull();
    expect(clientIp(`fe80::1%${'a'.repeat(100)}`)).toBeNull();
  });
});

describe('admin request log', () => {
  let written: string[];

  beforeEach(() => {
    written = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function build(store = new MemoryMapPlaceStore(), configured = true): Hono {
    return createApp({
      publicBaseUrl: 'https://api.test',
      store,
      env: {},
      fetchImpl: async () => new Response('{}', { status: 201 }),
      now: () => NOW_MS,
      adminHost: HOST,
      adminKeys: configured ? [{ name: 'desk', publicKey: pair.publicKey }] : [],
    });
  }

  function signed(path: string): Record<string, string> {
    return {
      ...signAdminRequest({
        method: 'GET',
        host: HOST,
        pathWithQuery: path,
        timestamp: NOW_MS / 1000,
        body: new Uint8Array(),
        privateKey: pair.privateKey,
        keyName: 'desk',
      }),
    };
  }

  function logged(): unknown[] {
    expect(written.every((line) => line.indexOf('\n') === line.length - 1)).toBe(true);
    return written.map((line) => JSON.parse(line) as unknown);
  }

  it('logs an accepted request once and nothing it was sent besides the IP', async () => {
    const path = '/admin/places?note=query-secret';
    const headers = signed(path);
    const response = await build().request(path, {
      headers: { ...headers, 'CF-Connecting-IP': '203.0.113.7', 'cf-access-token': 'token-secret' },
    });
    expect(response.status).toBe(200);
    expect(logged()).toEqual([
      {
        event: 'admin_request',
        outcome: 'accepted',
        status: 200,
        method: 'GET',
        path: '/admin/places',
        clientIp: '203.0.113.7',
      },
    ]);
    const line = written.join('');
    for (const value of [...Object.values(headers), 'query-secret', 'token-secret']) {
      expect(line).not.toContain(value);
    }
  });

  it('logs a refused request and takes the IP from no other header', async () => {
    await build().request('/admin/places', {
      headers: { 'X-Forwarded-For': '198.51.100.1', 'X-Real-IP': '198.51.100.2' },
    });
    expect(logged()).toMatchObject([{ outcome: 'refused', status: 401, clientIp: null }]);
  });

  it('logs the answers before and after the signature check', async () => {
    await build(undefined, false).request('/admin');
    await build().request('/admin/places', {
      method: 'PUT',
      body: new Uint8Array(64 * 1024 + 1),
    });
    await build().request('/admin/places/photos', { method: 'PUT' });
    await build().request('/admin/none', { headers: signed('/admin/none') });
    expect(logged()).toMatchObject([
      { outcome: 'refused', status: 503, path: '/admin' },
      { outcome: 'refused', status: 413, method: 'PUT' },
      { outcome: 'refused', status: 411, path: '/admin/places/photos' },
      { outcome: 'accepted', status: 404, path: '/admin/none' },
    ]);
  });

  it('logs a handler that throws an Error as 500', async () => {
    const store = new MemoryMapPlaceStore();
    vi.spyOn(store, 'listAll').mockImplementation(() => {
      throw new Error('store failed');
    });
    const response = await build(store).request('/admin/places', {
      headers: signed('/admin/places'),
    });
    expect(response.status).toBe(500);
    expect(logged()).toMatchObject([{ outcome: 'accepted', status: 500 }]);
  });

  it('logs a thrown value that is no Error and passes it on', async () => {
    const store = new MemoryMapPlaceStore();
    const thrown: unknown = 'store failed';
    vi.spyOn(store, 'listAll').mockImplementation(() => {
      throw thrown;
    });
    await expect(
      Promise.resolve(build(store).request('/admin/places', { headers: signed('/admin/places') })),
    ).rejects.toBe(thrown);
    expect(logged()).toMatchObject([{ outcome: 'accepted', status: 500 }]);
  });

  it('logs nothing outside /admin', async () => {
    await build().request('/map/places');
    await build().request('/healthz');
    expect(written).toEqual([]);
  });
});
