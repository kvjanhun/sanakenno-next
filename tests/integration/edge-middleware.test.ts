import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../../packages/server/src/db/connection.js';
import {
  createMaintenanceApp,
  createServerApp,
  EDGE_SECURITY_HEADERS,
} from '../../packages/server/src/edge-middleware.js';

describe('Cloud Run Edge Middleware & Static Serving', () => {
  let tempStaticDir: string;
  let db: Awaited<ReturnType<typeof createDb>>;
  let app: ReturnType<typeof createServerApp>;

  beforeAll(async () => {
    tempStaticDir = path.join(
      os.tmpdir(),
      `sanakenno-static-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    fs.mkdirSync(tempStaticDir, { recursive: true });
    fs.mkdirSync(path.join(tempStaticDir, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(tempStaticDir, 'assets', 'app-abc123.js'),
      'console.log("sanakenno");',
    );
    fs.writeFileSync(
      path.join(tempStaticDir, 'index.html'),
      '<!doctype html><title>Sanakenno</title>',
    );
    fs.writeFileSync(
      path.join(tempStaticDir, 'sw.js'),
      'self.addEventListener("install", () => {});',
    );
    fs.writeFileSync(
      path.join(tempStaticDir, 'manifest.webmanifest'),
      JSON.stringify({ name: 'Sanakenno' }),
    );

    db = await createDb(':memory:');
    await db
      .insertInto('puzzles')
      .values({ slot: 1, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1 })
      .execute();

    app = createServerApp(db, tempStaticDir);
  });

  afterAll(async () => {
    await db.destroy();
    if (tempStaticDir && fs.existsSync(tempStaticDir)) {
      fs.rmSync(tempStaticDir, { recursive: true, force: true });
    }
  });

  it('302-redirects www.sanakenno.fi to https://sanakenno.fi and does not redirect the retired legacy host', async () => {
    const legacyHost = ['next', 'sanakenno.fi'].join('.');
    const nextRes = await app.request(`https://${legacyHost}/?transfer=abc123`, {
      headers: { Host: legacyHost },
    });
    expect(nextRes.status).toBe(200);
    expect(nextRes.headers.get('location')).toBeNull();

    const wwwRes = await app.request('https://www.sanakenno.fi/api/puzzle', {
      headers: { 'X-Forwarded-Host': 'www.sanakenno.fi:443' },
    });
    expect(wwwRes.status).toBe(302);
    expect(wwwRes.headers.get('location')).toBe('https://sanakenno.fi/api/puzzle');
    expect(wwwRes.headers.get('cache-control')).toBe('no-store');
  });

  it('allows /api/health without redirect on *.run.app and omits X-Robots-Tag and /robots.txt in production', async () => {
    const prodApp = createServerApp(db, tempStaticDir, 'kysely-sqlite', 'production');

    const runAppHealth = await prodApp.request(
      'https://sanakenno-712588936092.europe-north1.run.app/api/health',
      {
        headers: { Host: 'sanakenno-712588936092.europe-north1.run.app' },
      },
    );
    expect(runAppHealth.status).toBe(200);
    const body = (await runAppHealth.json()) as { status: string };
    expect(body.status).toBe('ok');
    expect(runAppHealth.headers.get('x-robots-tag')).toBeNull();

    const rootRes = await prodApp.request('https://sanakenno.fi/', {
      headers: { Host: 'sanakenno.fi' },
    });
    expect(rootRes.headers.get('x-robots-tag')).toBeNull();

    const robotsRes = await prodApp.request('https://sanakenno.fi/robots.txt', {
      headers: { Host: 'sanakenno.fi' },
    });
    expect(robotsRes.status).toBe(404);
  });

  it('emits Google-recommended browser security headers on API, HTML, and 404 responses', async () => {
    const res = await app.request('https://sanakenno.fi/', {
      headers: { Host: 'sanakenno.fi' },
    });
    expect(res.status).toBe(200);

    for (const [header, expectedValue] of Object.entries(EDGE_SECURITY_HEADERS)) {
      expect(res.headers.get(header)).toBe(expectedValue);
    }

    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
  });

  it('serves /, /index.html, and /sw.js with Cache-Control: no-cache and /manifest.webmanifest with manifest MIME type', async () => {
    const rootRes = await app.request('https://sanakenno.fi/', {
      headers: { Host: 'sanakenno.fi' },
    });
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('cache-control')).toBe('no-cache');
    expect(await rootRes.text()).toContain('<title>Sanakenno</title>');

    const assetRes = await app.request('https://sanakenno.fi/assets/app-abc123.js', {
      headers: { Host: 'sanakenno.fi' },
    });
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(assetRes.headers.get('x-content-type-options')).toBe('nosniff');

    const missingAssetRes = await app.request('https://sanakenno.fi/assets/missing.js', {
      headers: { Host: 'sanakenno.fi' },
    });
    expect(missingAssetRes.status).toBe(404);
    expect(missingAssetRes.headers.get('cache-control') ?? '').not.toContain('immutable');

    const swRes = await app.request('https://sanakenno.fi/sw.js', {
      headers: { Host: 'sanakenno.fi' },
    });
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get('cache-control')).toBe('no-cache');

    const manifestRes = await app.request('https://sanakenno.fi/manifest.webmanifest', {
      headers: { Host: 'sanakenno.fi' },
    });
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get('content-type')).toContain('application/manifest+json');

    // When manifest.webmanifest is absent (404), do not overwrite Content-Type with application/manifest+json
    const manifestPath = path.join(tempStaticDir, 'manifest.webmanifest');
    fs.unlinkSync(manifestPath);
    try {
      const missingManifestRes = await app.request('https://sanakenno.fi/manifest.webmanifest', {
        headers: { Host: 'sanakenno.fi' },
      });
      expect(missingManifestRes.status).toBe(404);
      expect(missingManifestRes.headers.get('content-type') ?? '').not.toContain(
        'application/manifest+json',
      );
    } finally {
      fs.writeFileSync(manifestPath, JSON.stringify({ name: 'Sanakenno' }));
    }
  });

  it('302-redirects /connect preserving query parameters to / for legacy device transfer links', async () => {
    const connectRes = await app.request('https://sanakenno.fi/connect?connect=legacy123', {
      headers: { Host: 'sanakenno.fi' },
    });
    expect(connectRes.status).toBe(302);
    expect(connectRes.headers.get('location')).toBe('/?connect=legacy123');
    expect(connectRes.headers.get('cache-control')).toBe('no-store');
  });

  it('returns 404 (with security headers) for unknown non-asset paths instead of SPA 200 fallback', async () => {
    for (const probePath of ['/.env', '/wp-admin', '/login.php', '/unknown-route']) {
      const res = await app.request(`https://sanakenno.fi${probePath}`, {
        headers: { Host: 'sanakenno.fi' },
      });
      expect(res.status, `Expected 404 for ${probePath}`).toBe(404);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    }

    const api404 = await app.request('https://sanakenno.fi/api/does-not-exist', {
      headers: { Host: 'sanakenno.fi' },
    });
    expect(api404.status).toBe(404);
    expect(await api404.json()).toEqual({ error: 'Not found' });
  });

  it('serves /commit.txt from GIT_COMMIT when commit.txt is absent or unknown, and prefers stamped SHA', async () => {
    const commitPath = path.join(tempStaticDir, 'commit.txt');
    const prevCommit = process.env.GIT_COMMIT;
    try {
      if (fs.existsSync(commitPath)) fs.unlinkSync(commitPath);
      process.env.GIT_COMMIT = 'env-sha-1234';
      const absentRes = await app.request('https://sanakenno.fi/commit.txt', {
        headers: { Host: 'sanakenno.fi' },
      });
      expect(absentRes.status).toBe(200);
      expect(absentRes.headers.get('cache-control')).toBe('no-store');
      expect(absentRes.headers.get('content-type')).toContain('text/plain');
      expect(await absentRes.text()).toBe('env-sha-1234');

      fs.writeFileSync(commitPath, 'unknown\n');
      const fallbackRes = await app.request('https://sanakenno.fi/commit.txt', {
        headers: { Host: 'sanakenno.fi' },
      });
      expect(fallbackRes.status).toBe(200);
      expect(fallbackRes.headers.get('cache-control')).toBe('no-store');
      expect(fallbackRes.headers.get('content-type')).toContain('text/plain');
      expect(await fallbackRes.text()).toBe('env-sha-1234');

      fs.writeFileSync(commitPath, 'stamped-sha-5678\n');
      const stampedRes = await app.request('https://sanakenno.fi/commit.txt', {
        headers: { Host: 'sanakenno.fi' },
      });
      expect(stampedRes.status).toBe(200);
      expect(await stampedRes.text()).toBe('stamped-sha-5678');
    } finally {
      if (fs.existsSync(commitPath)) fs.unlinkSync(commitPath);
      if (prevCommit === undefined) delete process.env.GIT_COMMIT;
      else process.env.GIT_COMMIT = prevCommit;
    }
  });

  it('serves staging without redirects, emits X-Robots-Tag: noindex, nofollow on all responses, and blocks crawlers on /robots.txt', async () => {
    const stagingApp = createServerApp(db, tempStaticDir, 'kysely-sqlite', 'staging');
    const maintenanceStagingApp = createMaintenanceApp(tempStaticDir, 'staging');

    for (const host of ['staging.sanakenno.fi', 'pr-74---sanakenno-staging.run.app']) {
      const rootRes = await stagingApp.request(`https://${host}/`, { headers: { Host: host } });
      expect(rootRes.status).toBe(200);
      expect(rootRes.headers.get('location')).toBeNull();
      expect(rootRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    }

    const healthRes = await stagingApp.request('https://staging.sanakenno.fi/api/health', {
      headers: { Host: 'staging.sanakenno.fi' },
    });
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const assetRes = await stagingApp.request('https://staging.sanakenno.fi/assets/app-abc123.js', {
      headers: { Host: 'staging.sanakenno.fi' },
    });
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const notFoundRes = await stagingApp.request('https://staging.sanakenno.fi/unknown-route', {
      headers: { Host: 'staging.sanakenno.fi' },
    });
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const robotsRes = await stagingApp.request('https://staging.sanakenno.fi/robots.txt', {
      headers: { Host: 'staging.sanakenno.fi' },
    });
    expect(robotsRes.status).toBe(200);
    expect(robotsRes.headers.get('content-type')).toContain('text/plain');
    expect(robotsRes.headers.get('cache-control')).toBe('no-store');
    expect(robotsRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(await robotsRes.text()).toBe('User-agent: *\nDisallow: /\n');

    const maintRes = await maintenanceStagingApp.request('https://staging.sanakenno.fi/', {
      headers: { Host: 'staging.sanakenno.fi' },
    });
    expect(maintRes.status).toBe(503);
    expect(maintRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const maintRobots = await maintenanceStagingApp.request(
      'https://staging.sanakenno.fi/robots.txt',
      { headers: { Host: 'staging.sanakenno.fi' } },
    );
    expect(maintRobots.status).toBe(200);
    expect(await maintRobots.text()).toBe('User-agent: *\nDisallow: /\n');
  });
});
