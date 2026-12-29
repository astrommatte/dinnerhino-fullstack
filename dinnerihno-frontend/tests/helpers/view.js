import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, proxyRefs, reactive, ref, watch } from 'vue'
import { babelParse, parse } from 'vue/compiler-sfc'

// Run the actual setup code with isolated dependencies, without mounting the app.
export function view(file, bindings, { route, router, authStore, ...globals } = {}) {
  const source = readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8')
  const { descriptor, errors } = parse(source, { filename: file })
  assert.deepEqual(errors, [])
  const script = descriptor.scriptSetup.content
  const { program } = babelParse(script, { sourceType: 'module' })
  const body = program.body
    .filter((node) => node.type !== 'ImportDeclaration')
    .map((node) => script.slice(node.start, node.end))
    .join('\n')
  const state = runInNewContext(`${body}\n;({ ${bindings} })`, {
    computed,
    reactive,
    ref,
    watch,
    router,
    useRoute: () => route,
    useRouter: () => router,
    useAuthStore: () => authStore,
    useToaster: () => ({}),
    ...globals,
  })
  const flatten = (node) => [node, ...(node.children ?? []).flatMap(flatten)]
  const nodes = flatten(descriptor.template.ast)
  return { state: proxyRefs(state), props: (tag) => nodes.find((node) => node.tag === tag).props }
}
