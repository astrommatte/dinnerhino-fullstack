import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import config from '../vite.config.js'

test('only the API namespace is forwarded to the local backend, with its path intact', () => {
  const rules = Object.entries(config.server.proxy)
  const match = (url) =>
    rules.find(([key]) =>
      key.startsWith('^') ? new RegExp(key).test(url) : url.startsWith(key),
    )?.[1]

  for (const url of ['/api', '/api?x=1', '/api/auth/csrf', '/api/recipes/42?detail=true']) {
    const rule = match(url)
    assert.equal(rule?.target, 'http://localhost:8080')
    assert.equal(rule.rewrite, undefined)
  }
  for (const url of ['/', '/login', '/recipes', '/apiary', '/api-admin', '/assets/main.js']) {
    assert.equal(match(url), undefined)
  }
})

test('the preview server does not inherit the development proxy', () => {
  assert.deepEqual(config.preview.proxy, {})
})

test('Netlify proxies API paths to Render before applying the SPA fallback', () => {
  const rules = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/))

  assert.deepEqual(rules, [
    ['/api/*', 'https://dinnerhino-fullstack.onrender.com/api/:splat', '200'],
    ['/*', '/index.html', '200'],
  ])
})
