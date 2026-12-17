import { describe, it, expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Lockless installs (csf-research plans/estate--retire-pins-v1.md, D1): no tracked lockfile,
// no version-selecting package.json fields, and the runbook names the D1 install command.
const ROOT = join(import.meta.dir, '..')
// Lockfile names, used only to assert they are untracked and ignored.
const LOCKFILES = ['bun.lock', 'bun.lockb']
const INSTALL_LOCKFILES = [...LOCKFILES, 'package-lock.json']
const SPEC_SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']
const FORCING_KEYS = ['packageManager', 'overrides', 'resolutions']

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function manifest(path: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(read(path))
  if (!isRecord(parsed)) {
    throw new Error(`${path} is not an object`)
  }
  return parsed
}

function trackedFiles(...pathspecs: string[]): string[] {
  const proc = Bun.spawnSync(['git', 'ls-files', '-z', '--', ...pathspecs], { cwd: ROOT })
  expect(proc.exitCode, proc.stderr.toString()).toBe(0)
  return proc.stdout.toString().split('\0').filter(Boolean)
}

describe('lockless install', () => {
  it('tracks no lockfile', () => {
    const tracked = trackedFiles()
    for (const name of INSTALL_LOCKFILES) {
      expect(tracked).not.toContain(name)
    }
  })

  it('gitignores every supported lockfile name', () => {
    const ignored = read('.gitignore').split('\n').map((line) => line.trim())
    for (const name of INSTALL_LOCKFILES) {
      expect(ignored).toContain(name)
    }
  })

  it('uses latest for every dependency and never forces a version in any tracked manifest', () => {
    const manifests = trackedFiles('package.json', '**/package.json')
    expect(manifests).toContain('package.json')

    const pins = manifests.flatMap((path) => {
      const pkg = manifest(path)
      const forcingFields = FORCING_KEYS.filter((key) => Object.hasOwn(pkg, key))
      const pinnedSpecs = SPEC_SECTIONS.flatMap((section) => {
        const specs = pkg[section]
        return isRecord(specs)
          ? Object.entries(specs)
              .filter(([, spec]) => spec !== 'latest')
              .map(([name, spec]) => `${section}.${name}=${String(spec)}`)
          : []
      })
      return [...forcingFields, ...pinnedSpecs].map((pin) => `${path}: ${pin}`)
    })
    expect(pins).toEqual([])
  })

  it('runbook installs without reading or writing a lockfile', () => {
    const readme = read('README.md')
    expect(readme).toContain('BUN_CONFIG_SKIP_LOAD_LOCKFILE=1 bun install --no-save')
    expect(readme).not.toMatch(/^bun install$/m)
  })
})
