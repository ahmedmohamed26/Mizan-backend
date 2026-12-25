import { defineConfig } from 'prisma/config';

// Client generation needs no live database or build-time secret. The migration
// CLI requires DATABASE_URL through its process environment at execution time.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: process.env.DATABASE_URL ? { url: process.env.DATABASE_URL } : undefined,
});
