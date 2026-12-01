import { resolve } from 'node:path';
import { defineWorkersConfig, readD1Migrations } from '@cloudflare/vitest-pool-workers/config';

const projectRoot = import.meta.dirname;

/**
 * API tests never serve the PWA, so point the ASSETS binding at a tiny fixture
 * instead of `../pwa/dist`. This keeps `npm test` working before the PWA has
 * been built (and in CI, where only the backend package is checked out).
 */
const testAssetsDirectory = resolve(projectRoot, 'test/fixtures/assets');

export default defineWorkersConfig(async () => {
  const migrations = await readD1Migrations(resolve(projectRoot, 'migrations'));

  return {
    test: {
      include: ['test/**/*.test.ts'],
      setupFiles: ['./test/setup.ts'],
      poolOptions: {
        workers: {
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
              ALLOW_DEV_AUTH_BYPASS: 'false',
            },
          },
        },
      },
    },
  };
});
