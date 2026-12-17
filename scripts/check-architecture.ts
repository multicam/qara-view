/**
 * Architecture guardrail scope: detects literal static and dynamic imports,
 * require() calls, and createRequire loaders bound to an identifier spelled
 * `require`. It does not resolve loader factories through arbitrary aliases or
 * symbol identity. This guards against accidental reverse imports, not
 * deliberate dynamic evasion.
 */
import { readdirSync, realpathSync, statSync } from 'node:fs'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { API, type Checker, formatDiagnostics } from 'typescript/async'
import { type Expression, type Identifier, type Node, type SourceFile, type StringLiteralLikeNode, SyntaxKind } from 'typescript/ast'
import * as ast from 'typescript/ast/is'

const supportedExtensions = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mts',
  '.cts',
  '.mjs',
  '.cjs',
])

function isDeclarationFile(filePath: string): boolean {
  return /\.d\.(?:ts|mts|cts)$/.test(filePath)
}

interface SourceScan {
  modules: string[]
  errors: string[]
}

function isWithinRoot(filePath: string, root: string): boolean {
  const pathFromRoot = relative(root, filePath)
  return pathFromRoot === '' || (!pathFromRoot.startsWith(`..${sep}`) && pathFromRoot !== '..' && !isAbsolute(pathFromRoot))
}

function sourceModules(
  directory: string,
  sourceRoot: string,
  ancestors = new Set<string>(),
): SourceScan {
  const result: SourceScan = { modules: [], errors: [] }
  let realDirectory: string

  try {
    realDirectory = realpathSync.native(directory)
  } catch (error) {
    result.errors.push(`cannot resolve ${displayPath(directory)}: ${String(error)}`)
    return result
  }

  if (!isWithinRoot(realDirectory, sourceRoot)) {
    result.errors.push(`symlinked directory escapes src/: ${displayPath(directory)}`)
    return result
  }

  if (ancestors.has(realDirectory)) return result
  const nextAncestors = new Set(ancestors).add(realDirectory)

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = resolve(directory, entry.name)
    if (entry.isDirectory()) {
      const nested = sourceModules(entryPath, sourceRoot, nextAncestors)
      result.modules.push(...nested.modules)
      result.errors.push(...nested.errors)
    } else if (
      entry.isFile() &&
      supportedExtensions.has(extname(entry.name)) &&
      !isDeclarationFile(entry.name)
    ) {
      result.modules.push(entryPath)
    } else if (entry.isSymbolicLink()) {
      try {
        const target = realpathSync.native(entryPath)
        if (!isWithinRoot(target, sourceRoot)) {
          result.errors.push(`symlink escapes src/: ${displayPath(entryPath)}`)
          continue
        }

        const targetStats = statSync(entryPath)
        if (targetStats.isDirectory()) {
          const nested = sourceModules(entryPath, sourceRoot, nextAncestors)
          result.modules.push(...nested.modules)
          result.errors.push(...nested.errors)
        } else if (
          targetStats.isFile() &&
          supportedExtensions.has(extname(entry.name)) &&
          !isDeclarationFile(entry.name)
        ) {
          result.modules.push(entryPath)
        }
      } catch (error) {
        result.errors.push(`cannot inspect symlink ${displayPath(entryPath)}: ${String(error)}`)
      }
    }
  }

  return result
}

async function isLocallyBoundRequire(
  identifier: Identifier,
  sourceFile: SourceFile,
  checker: Checker,
): Promise<boolean> {
  const symbol = await checker.getSymbolAtLocation(identifier)
  let hasLocalDeclaration = false
  for (const handle of symbol?.declarations ?? []) {
    const declaration = await handle.resolve()
    if (declaration?.getSourceFile().fileName !== sourceFile.fileName) continue
    hasLocalDeclaration = true
    if (
      ast.isVariableDeclaration(declaration) &&
      declaration.initializer !== undefined &&
      ast.isCallExpression(declaration.initializer) &&
      isCreateRequireReference(declaration.initializer.expression, sourceFile)
    ) return false
  }
  return hasLocalDeclaration
}

function isCreateRequireModule(specifier: Expression): boolean {
  return ast.isStringLiteralLikeNode(specifier) &&
    (specifier.text === 'node:module' || specifier.text === 'module')
}

function isCreateRequireReference(expression: Expression, sourceFile: SourceFile): boolean {
  for (const statement of sourceFile.statements) {
    if (!ast.isImportDeclaration(statement) || !isCreateRequireModule(statement.moduleSpecifier)) {
      continue
    }

    const bindings = statement.importClause?.namedBindings
    if (bindings === undefined) continue

    if (
      ast.isNamedImports(bindings) &&
      ast.isIdentifier(expression) &&
      bindings.elements.some(
        (element) =>
          element.name.text === expression.text &&
          (element.propertyName?.text ?? element.name.text) === 'createRequire',
      )
    ) {
      return true
    }

    if (
      ast.isNamespaceImport(bindings) &&
      ast.isPropertyAccessExpression(expression) &&
      ast.isIdentifier(expression.expression) &&
      expression.expression.text === bindings.name.text &&
      expression.name.text === 'createRequire'
    ) {
      return true
    }
  }

  return false
}

interface Dependency {
  specifier: StringLiteralLikeNode
  requireBinding?: Identifier
}

function literalDependency(node: Node): Dependency | undefined {
  if (
    (ast.isImportDeclaration(node) || ast.isExportDeclaration(node)) &&
    node.moduleSpecifier !== undefined &&
    ast.isStringLiteralLikeNode(node.moduleSpecifier)
  ) {
    return { specifier: node.moduleSpecifier }
  }

  if (
    ast.isImportEqualsDeclaration(node) &&
    ast.isExternalModuleReference(node.moduleReference) &&
    node.moduleReference.expression !== undefined &&
    ast.isStringLiteralLikeNode(node.moduleReference.expression)
  ) {
    return { specifier: node.moduleReference.expression }
  }

  if (
    ast.isImportTypeNode(node) &&
    ast.isLiteralTypeNode(node.argument) &&
    ast.isStringLiteralLikeNode(node.argument.literal)
  ) {
    return { specifier: node.argument.literal }
  }

  if (ast.isCallExpression(node)) {
    const argument = node.arguments[0]
    if (argument === undefined || !ast.isStringLiteralLikeNode(argument)) return undefined
    if (node.expression.kind === SyntaxKind.ImportKeyword) return { specifier: argument }
    if (ast.isIdentifier(node.expression) && node.expression.text === 'require') {
      return { specifier: argument, requireBinding: node.expression }
    }
  }

  return undefined
}

function dependencies(sourceFile: SourceFile): Dependency[] {
  const found: Dependency[] = []

  function visit(node: Node): void {
    const dependency = literalDependency(node)
    if (dependency !== undefined) found.push(dependency)
    node.forEachChild(visit)
  }

  visit(sourceFile)
  return found
}

function specifierForTypeScript(specifier: string, importer: string): string {
  const pathOnly = specifier.replace(/[?#].*$/, '')
  if (!pathOnly.startsWith('/')) return pathOnly

  const projectAbsolute = resolve(process.cwd(), `.${pathOnly}`)
  const fromImporter = relative(dirname(importer), projectAbsolute).split(sep).join('/')
  return fromImporter.startsWith('.') ? fromImporter : `./${fromImporter}`
}

function displayPath(filePath: string): string {
  return relative(process.cwd(), filePath).split(sep).join('/')
}

async function checkArchitecture(): Promise<number> {
  // The native compiler's synchronous pipe transport requires Node internals.
  await using api = new API({ cwd: process.cwd() })
  const configPath = resolve(process.cwd(), 'tsconfig.json')
  const config = await api.parseConfigFile(configPath)
  if (config.errors.length > 0) {
    console.error(formatDiagnostics(config.errors, api))
    return 1
  }

  const srcRoot = resolve(process.cwd(), 'src')
  const sourceScan = sourceModules(srcRoot, realpathSync.native(srcRoot))
  if (sourceScan.errors.length > 0) {
    for (const error of sourceScan.errors) console.error(`Architecture check failed: ${error}`)
    return 1
  }

  const applicationRoot = api.getCanonicalFileName(realpathSync.native(resolve(srcRoot, 'App.tsx')))
  const allowedImporter = api.getCanonicalFileName(resolve(srcRoot, 'main.tsx'))
  const roots = [...new Set([...config.fileNames, ...sourceScan.modules])]
  await using program = await api.createProgram(roots, config.options)
  await using resolver = await api.createModuleResolver(config.options)
  const checker = program.getProject().checker
  let valid = true

  for (const importer of sourceScan.modules) {
    if (api.getCanonicalFileName(importer) === allowedImporter) continue

    const sourceFile = await program.getSourceFile(importer)
    if (sourceFile === undefined) {
      console.error(`Architecture check failed: TypeScript could not parse ${displayPath(importer)}`)
      return 1
    }

    for (const { specifier, requireBinding } of dependencies(sourceFile)) {
      if (requireBinding !== undefined && await isLocallyBoundRequire(requireBinding, sourceFile, checker)) continue
      const { resolvedModule } = await resolver.resolveModuleName(
        specifierForTypeScript(specifier.text, importer),
        dirname(importer),
      )
      if (
        resolvedModule &&
        api.getCanonicalFileName(realpathSync.native(resolvedModule.resolvedFileName)) === applicationRoot
      ) {
        console.error(`Architecture violation: ${displayPath(importer)} must not depend on ${specifier.text} (src/App.tsx)`)
        valid = false
      }
    }
  }

  if (valid) console.log('Architecture check passed: only src/main.tsx depends on src/App.tsx')
  return valid ? 0 : 1
}

process.exitCode = await checkArchitecture()
