import { resolve } from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const projectRoot = import.meta.dirname;

/**
 * API tests never serve the PWA, so point the ASSETS binding at a tiny fixture
 * instead of `../pwa/dist`. This keeps `npm test` working before the PWA has
 * been built (and in CI, where only the backend package is checked out).
 */
const testAssetsDirectory = resolve(projectRoot, 'test/fixtures/assets');

export default defineConfig(async () => {
  const migrations = await readD1Migrations(resolve(projectRoot, 'migrations'));

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          assets: {
            directory: testAssetsDirectory,
            binding: 'ASSETS',
          },
          bindings: {
            TEST_MIGRATIONS: migrations,
            INGEST_TOKEN: 'test-ingest-token',
            CF_ACCESS_TEAM_DOMAIN: 'mileage-test.cloudflareaccess.com',
            CF_ACCESS_AUD: 'test-access-audience',
            OWNER_EMAIL: 'driver@example.com',
            TENANT_HASH_KEY: 'test-tenant-hash-key',
            ALLOW_DEV_AUTH_BYPASS: 'false',
            // Fake Google credentials; tests stub every outbound fetch.
            GDRIVE_CLIENT_ID: 'test-client-id',
            GDRIVE_CLIENT_SECRET: 'test-client-secret',
            GDRIVE_REFRESH_TOKEN: 'test-refresh-token',
          },
        },
      }),
    ],
    test: {
      include: ['test/**/*.test.ts'],
      setupFiles: ['./test/setup.ts'],
    },
  };
});
