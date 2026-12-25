import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

// Run only against an authorized development database via DATABASE_URL.
// Creates no persistent domain table and uses no personal information.
describe('PostgreSQL foundation', () => {
  const database = new PrismaClient({ adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, query_timeout: 5000,
  }), log: [] });
  afterAll(async () => { await database.$disconnect(); });

  it('executes real SQL and confirms the foundation migration was applied', async () => {
    const rows = await database.$queryRaw<Array<{ value: number }>>`SELECT 1::int AS value`;
    expect(rows).toEqual([{ value: 1 }]);
    const migrations = await database.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    expect(migrations.some((migration) => migration.migration_name === '20261224000000_foundation')).toBe(true);
  });
});
