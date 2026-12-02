import { spawn } from 'node:child_process'

function run(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(`pnpm -C ../.. --filter web ${script}`, {
      stdio: 'inherit',
      shell: true,
    })
    child.once('error', reject)
    child.once('exit', code => resolve(code ?? 1))
  })
}

const build = await run('build')
process.exitCode = build === 0 ? await run('start') : build
