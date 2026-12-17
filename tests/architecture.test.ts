import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const guard = join(root, 'scripts/check-architecture.ts')

function checkArchitecture(extraSource: string) {
  const cwd = mkdtempSync(join(root, '.architecture-test-'))
  try {
    mkdirSync(join(cwd, 'src'))
    writeFileSync(join(cwd, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { module: 'preserve', paths: { '@app': ['./src/App.tsx'] } },
    }))
    writeFileSync(join(cwd, 'src/App.tsx'), 'export default 1')
    writeFileSync(join(cwd, 'src/main.tsx'), 'import App from "./App"')
    writeFileSync(join(cwd, 'src/other.ts'), extraSource)
    const result = Bun.spawnSync([process.execPath, guard], { cwd })
    return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() }
  } finally {
    rmSync(cwd, { recursive: true })
  }
}

test('allows main and ignores require calls shadowed by a local binding', () => {
  const result = checkArchitecture('function read(require: (s: string) => unknown) { return require("./App") }')
  expect(result.code, result.stderr).toBe(0)
  expect(result.stdout).toContain('Architecture check passed')
})

test('rejects literal reverse imports, including aliases, type imports and createRequire', () => {
  const result = checkArchitecture(`
    import { createRequire as loader } from 'node:module'
    const require = loader(import.meta.url)
    require(\`/src/App.tsx?raw\`)
    const promise = import('../src/App.tsx')
    type AppType = typeof import('@app')
    export { default } from './App'
  `)
  expect(result.code).toBe(1)
  for (const spec of ['/src/App.tsx?raw', '../src/App.tsx', '@app', './App']) {
    expect(result.stderr).toContain(`Architecture violation: src/other.ts must not depend on ${spec} (src/App.tsx)`)
  }
})
