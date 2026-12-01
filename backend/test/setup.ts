import { applyD1Migrations, env } from 'cloudflare:test';

// Apply `migrations/*.sql` once per test-file isolate. `TEST_MIGRATIONS` is read
// from the migrations directory in vitest.config.ts and injected as a binding.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
