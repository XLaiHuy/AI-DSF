// Run from apps/api with AUDIT_DATABASE_URL pointing to an empty disposable database.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { stableUuid } from '../src/common/stable-uuid'

async function verify() {
  const datasourceUrl = process.env.AUDIT_DATABASE_URL
  assert(datasourceUrl, 'Set AUDIT_DATABASE_URL to an empty disposable database.')
  assert.equal(new URL(datasourceUrl).searchParams.get('schema') ?? 'public', 'public', 'Use the public schema for the migration proof.')
  const prisma = new PrismaClient({ datasourceUrl })
  try {
    const [{ empty }] = await prisma.$queryRaw<Array<{ empty: boolean }>>`
      SELECT NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public') AS empty
    `
    assert(empty, 'Migration proof requires an empty public schema.')
    for (const args of [['migrate', 'deploy'], ['db', 'seed'], ['migrate', 'status']]) {
      const cli = join(dirname(require.resolve('prisma/package.json')), 'build/index.js')
      const result = spawnSync(process.execPath, [cli, ...args], {
        stdio: 'inherit',
        env: { ...process.env, DATABASE_URL: datasourceUrl, NODE_ENV: 'production', SEED_DEMO_JUDGE: 'true',
          DEMO_JUDGE_EMAIL: 'migration-audit@example.test', DEMO_JUDGE_PASSWORD: 'MigrationAuditOnly@2026' },
      })
      if (result.error) throw result.error
      assert.equal(result.status, 0, `Prisma ${args.join(' ')} failed`)
    }
    const [fees, products, judge] = await Promise.all([
      prisma.$queryRaw<Array<{ is_nullable: string }>>`
        SELECT is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'financial_products'
          AND column_name IN ('upfront_fee_vnd', 'insurance_fee_rate', 'appraisal_fee_vnd',
            'registration_fee_vnd', 'other_upfront_fee_vnd')
      `,
      prisma.financialProduct.count({ where: { isActive: true, catalogSyncFingerprint: { not: null } } }),
      prisma.user.findUnique({ where: { id: stableUuid('demo-judge:user') }, select: { role: true } }),
    ])
    assert.deepEqual(fees.map(fee => fee.is_nullable), ['YES', 'YES', 'YES', 'YES', 'YES'])
    assert.equal(products, 38, 'Expected all catalog offers in config/loan-rate-snapshot.json')
    assert.equal(judge?.role, 'USER')
    console.log(`Verified five nullable fee columns, ${products} catalog products, and the demo judge account.`)
  } finally {
    await prisma.$disconnect()
  }
}

void verify().catch(error => {
  console.error(error)
  process.exitCode = 1
})
