import { describe, it, expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Lockless installs (csf-research plans/estate--retire-pins-v1.md, D1): no tracked lockfile,
// no version-selecting package.json fields, and the runbook names the D1 install command.
const ROOT = join(import.meta.dir, '..')
const EXACT_VERSION = /^v?\d+\.\d+\.\d+(?:[-+][\w.]+)?$/
const GIT_SPEC = /^(?:git\+|git:|github:|https?:\/\/)|#/
// Lockfile names, used only to assert they are untracked and ignored.
const LOCKFILES = ['bun.lock', 'bun.lockb']
const SPEC_SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'overrides']

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function manifest(): Record<string, unknown> {
  const parsed: unknown = JSON.parse(read('package.json'))
  if (!isRecord(parsed)) {
    throw new Error('package.json is not an object')
  }
  return parsed
}

function trackedFiles(): string[] {
  const proc = Bun.spawnSync(['git', 'ls-files'], { cwd: ROOT })
  expect(proc.exitCode).toBe(0)
  return proc.stdout.toString().split('\n').filter(Boolean)
}

function pinShaped(spec: unknown): boolean {
  return typeof spec !== 'string' || EXACT_VERSION.test(spec) || GIT_SPEC.test(spec)
}

describe('lockless install', () => {
  it('tracks no lockfile', () => {
    const tracked = trackedFiles()
    for (const name of LOCKFILES) {
      expect(tracked).not.toContain(name)
    }
  })

  it('gitignores both lockfile names', () => {
    const ignored = read('.gitignore').split('\n').map((line) => line.trim())
    for (const name of LOCKFILES) {
      expect(ignored).toContain(name)
    }
  })

  it('declares no packageManager and no pin-shaped spec', () => {
    const pkg = manifest()
    expect(pkg.packageManager).toBeUndefined()
    const pinned = SPEC_SECTIONS.flatMap((section) => {
      const specs = pkg[section]
      if (!isRecord(specs)) {
        return []
      }
      return Object.entries(specs)
        .filter(([, spec]) => pinShaped(spec))
        .map(([name, spec]) => `${section}.${name}=${String(spec)}`)
    })
    expect(pinned).toEqual([])
  })

  it('has no frozen or locked install flags in scripts', () => {
    const scripts = JSON.stringify(manifest().scripts ?? {})
    expect(scripts).not.toContain('--frozen-lockfile')
    expect(scripts).not.toContain('--locked')
  })

  it('runbook installs with bun install --no-save', () => {
    const readme = read('README.md')
    expect(readme).toContain('bun install --no-save')
    expect(readme).not.toMatch(/^bun install$/m)
  })
})
