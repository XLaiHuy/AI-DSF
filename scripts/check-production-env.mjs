const required = ['DATABASE_URL', 'REDIS_URL', 'JWT_SECRET', 'APP_BASE_URL', 'AI_PROVIDER_CHAIN']
const missing = required.filter((name) => !process.env[name]?.trim())
const problems = []

if (missing.length) problems.push(`Missing environment variables: ${missing.join(', ')}`)
if (process.env.NODE_ENV === 'production') {
  const appUrl = process.env.APP_BASE_URL ?? ''
  if (!appUrl.startsWith('https://')) problems.push('APP_BASE_URL must use https:// in production')
  if ((process.env.JWT_SECRET ?? '').length < 32 || process.env.JWT_SECRET === 'replace-with-a-random-local-secret') {
    problems.push('JWT_SECRET must be a random value of at least 32 characters')
  }
  if (/localhost|127\.0\.0\.1/u.test(process.env.DATABASE_URL ?? '')) problems.push('DATABASE_URL still points to localhost')
  if (/localhost|127\.0\.0\.1/u.test(process.env.REDIS_URL ?? '')) problems.push('REDIS_URL still points to localhost')
  if (process.env.ADMIN_SEED_PASSWORD === 'Admin@FinCopilot2026!') problems.push('Replace the default ADMIN_SEED_PASSWORD before production')
  if (process.env.SEED_DEMO_JUDGE === 'true' &&
    (!process.env.DEMO_JUDGE_PASSWORD?.trim() || process.env.DEMO_JUDGE_PASSWORD === 'Demo@FinCopilot2026!')) {
    problems.push('Set a custom DEMO_JUDGE_PASSWORD before enabling SEED_DEMO_JUDGE in production')
  }
}

if (problems.length) {
  for (const problem of problems) console.error(`✖ ${problem}`)
  process.exitCode = 1
} else {
  console.log('Production environment preflight passed')
}
