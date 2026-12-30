import { readdirSync, readFileSync } from 'node:fs'
import { posix, sep } from 'node:path'
import { parse } from 'vue/compiler-sfc'
import { parseAst } from 'vite'
import { expect, it } from 'vitest'

function collectImports(node, names) {
  if (!node || typeof node !== 'object') return
  if (node.source?.type === 'Literal' && ['ImportDeclaration', 'ImportExpression',
    'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type)) names.add(node.source.value)
  for (const child of Object.values(node)) collectImports(child, names)
}

function importsOf(file) {
  let source = readFileSync('src/' + file, 'utf8')
  if (file.endsWith('.vue')) {
    const { descriptor } = parse(source, { filename: file })
    source = [descriptor.script?.content, descriptor.scriptSetup?.content].join('\n')
  }
  const names = new Set()
  collectImports(parseAst(source), names)
  return [...names]
}

it('keeps policy modules independent and local imports acyclic, including lazy imports', () => {
  const files = new Set(readdirSync('src', { recursive: true })
    .filter(name => /\.(vue|js)$/.test(name)).map(name => name.split(sep).join('/')))
  const visited = new Set()
  function visit(file, stack) {
    if (stack.includes(file)) throw new Error('Import cycle: ' + [...stack, file].join(' → '))
    if (visited.has(file)) return
    visited.add(file)
    for (const name of importsOf(file)) {
      if (!name.startsWith('.')) {
        if (file.startsWith('lib/')) expect(name, file).not.toMatch(/^(vue|pinia|naive-ui|mqtt)(\/|$)/)
        continue
      }
      const path = posix.join(posix.dirname(file), name)
      const target = [path, path + '.js', path + '/index.js'].find(candidate => files.has(candidate))
      if (!target) continue
      if (file.startsWith('lib/')) expect(target, file).toMatch(/^(lib|schemas)\//)
      visit(target, [...stack, file])
    }
  }
  for (const file of files) visit(file, [])
})
