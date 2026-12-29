import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError } from 'axios'
import apiClient, { createApi } from '../src/services/api.js'
import existingClient from '../src/axios.js'

const csrf = (token) => ({ data: { headerName: 'X-CSRF-TOKEN', token } })
const tokenOf = (request) => request.headers.get('X-CSRF-TOKEN')
const invalidCsrf = { status: 403, headers: { 'x-error-code': 'CSRF_INVALID' } }

function deferred() {
  let resolve, reject
  const promise = new Promise((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

async function byNextTurn(promise) {
  const pending = Symbol('pending')
  const result = await Promise.race([promise, setImmediate(pending)])
  assert.notEqual(result, pending, 'Request is still waiting for the CSRF response')
  return result
}

function setup(...replies) {
  const calls = []
  const unauthorized = []
  const api = createApi({
    onUnauthorized: (error) => unauthorized.push(error),
    async adapter(config) {
      calls.push(config)
      const response = { config, status: 200, headers: {}, ...(await replies.shift()) }
      // A custom Axios adapter must reject HTTP errors itself.
      if (response.status >= 400) {
        throw new AxiosError('HTTP error', AxiosError.ERR_BAD_REQUEST, config, null, response)
      }
      return response
    },
  })
  return { api, calls, unauthorized }
}

test('reads use the same-origin API without CSRF or Basic credentials', async () => {
  assert.equal(existingClient, apiClient)
  const { api, calls } = setup({ data: { id: 42 } })
  const { signal } = new AbortController()
  const result = await api.get('/auth/me', { params: { page: 1 }, signal })

  assert.equal(result.data.id, 42)
  assert.equal(calls.length, 1)
  const [request] = calls
  assert.equal(request.baseURL, '/api')
  assert.equal(request.url, '/auth/me')
  assert.equal(request.withCredentials, true)
  assert.equal(request.withXSRFToken, false)
  assert.equal(request.allowAbsoluteUrls, false)
  assert.equal(request.headers.has('Authorization'), false)
  assert.equal(tokenOf(request), undefined)
  assert.deepEqual(request.params, { page: 1 })
  assert.equal(request.signal, signal)
})

test('registration, updates, deletion and image upload share an in-memory token', async () => {
  const { api, calls } = setup(csrf('one'))
  const image = new FormData()
  image.append('file', new Blob(['image']), 'dish.jpg')

  await api.post('/users/create', { username: 'member' })
  await api.put('/recipes/1', {})
  await api.patch('/recipes/1', {})
  await api.delete('/recipes/1')
  await api.post('/images/upload', image)

  assert.deepEqual(
    calls.map((r) => r.method),
    ['get', 'post', 'put', 'patch', 'delete', 'post'],
  )
  assert.equal(calls[0].url, '/auth/csrf')
  assert.deepEqual(calls.map(tokenOf), [undefined, 'one', 'one', 'one', 'one', 'one'])
  assert.ok(calls.every((r) => !r.headers.has('Authorization')))
  assert.equal(calls.at(-1).data, image)
})

test('login and logout each rotate CSRF on the next write only', async () => {
  const { api, calls } = setup(csrf('guest'), {}, csrf('member'), { status: 204 }, csrf('next'))
  const form = new URLSearchParams({ username: 'member', password: 'test-password' })

  await api.post('/auth/login', form)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].data, form.toString())
  assert.match(calls[1].headers.get('Content-Type'), /^application\/x-www-form-urlencoded/)
  await api.post('/auth/logout')
  assert.equal(calls.length, 4)
  assert.equal(calls[3].data, undefined)
  await api.post('/users/create', {})

  assert.deepEqual(calls.map(tokenOf), [undefined, 'guest', undefined, 'member', undefined, 'next'])
})

test('a late 401 from /me cannot interrupt a login waiting for its response', async () => {
  const me = deferred()
  const login = deferred()
  const { api, calls, unauthorized } = setup(me.promise, csrf('guest'), login.promise)
  const stale = assert.rejects(api.get('/auth/me'))
  await setImmediate()
  const signingIn = api.post('/auth/login', new URLSearchParams())
  await setImmediate()
  assert.deepEqual(
    calls.map((r) => r.url),
    ['/auth/me', '/auth/csrf', '/auth/login'],
  )

  me.resolve({ status: 401 })
  await stale
  login.resolve({ status: 200 })
  assert.equal((await signingIn).status, 200)
  assert.equal(unauthorized.length, 0)
})

for (const action of ['login', 'logout']) {
  test(`a pending ${action} rejects competing login and logout before dispatch`, async () => {
    const pending = deferred()
    const { api, calls } = setup(csrf('current'), pending.promise)
    const form = action === 'login' ? new URLSearchParams() : undefined
    const changing = api.post(`/auth/${action}`, form)
    await setImmediate()
    assert.equal(calls.length, 2)

    await assert.rejects(api.post('/auth/login', new URLSearchParams()))
    await assert.rejects(api.post('/auth/logout'))
    assert.equal(calls.length, 2)
    pending.resolve({ status: action === 'login' ? 200 : 204 })
    await changing
  })
}

test('concurrent writes share one failed fetch and a later write can retry', async () => {
  const pending = deferred()
  const { api, calls, unauthorized } = setup(pending.promise, csrf('retry'))
  const both = Promise.all([assert.rejects(api.delete('/a')), assert.rejects(api.put('/b', {}))])
  await setImmediate()
  assert.equal(calls.length, 1)
  pending.resolve({ status: 401 })
  await both
  assert.equal(unauthorized.length, 1)
  assert.equal(calls.length, 1)

  await api.delete('/c')
  assert.deepEqual(calls.map(tokenOf), [undefined, undefined, 'retry'])
})

test('a timed-out CSRF fetch releases login and the next attempt gets a new token', async () => {
  const pending = deferred()
  const { api, calls, unauthorized } = setup(pending.promise, csrf('retry'))
  const attempt = assert.rejects(api.post('/auth/login', new URLSearchParams()), {
    code: AxiosError.ECONNABORTED,
  })
  await setImmediate()
  assert.ok(calls[0].timeout > 0)
  pending.reject(new AxiosError('timeout', AxiosError.ECONNABORTED))
  await attempt
  assert.equal(unauthorized.length, 0)
  assert.equal(calls.length, 1)
  await api.post('/auth/login', new URLSearchParams())
  assert.equal(calls.length, 3)
  assert.equal(tokenOf(calls[2]), 'retry')
})

test('an already aborted login neither fetches CSRF nor supersedes an existing read', async () => {
  const me = deferred()
  const { api, calls } = setup(me.promise, csrf('unexpected'))
  const read = api.get('/auth/me')
  await setImmediate()

  const login = api.post('/auth/login', new URLSearchParams(), { signal: AbortSignal.abort() })
  await byNextTurn(assert.rejects(login, { code: AxiosError.ERR_CANCELED }))
  me.resolve({ data: { id: 42 } })

  assert.equal((await byNextTurn(read)).data.id, 42)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/auth/me')
})

for (const action of ['login', 'logout']) {
  test(`aborting ${action} releases reads before the CSRF response arrives`, async () => {
    const pending = deferred()
    const { api, calls } = setup(pending.promise)
    const controller = new AbortController()
    const form = action === 'login' ? new URLSearchParams() : undefined
    const request = api.post(`/auth/${action}`, form, { signal: controller.signal })
    const canceled = assert.rejects(request, { code: AxiosError.ERR_CANCELED })
    await setImmediate()
    assert.equal(calls[0].url, '/auth/csrf')

    controller.abort()
    await byNextTurn(canceled)
    assert.equal((await byNextTurn(api.get('/auth/me'))).status, 200)
    pending.resolve(csrf('late'))
    await setImmediate()

    assert.deepEqual(
      calls.map((r) => r.url),
      ['/auth/csrf', '/auth/me'],
    )
  })
}

test('a late token failure after cancellation allows another write', async () => {
  const pending = deferred()
  const { api, calls, unauthorized } = setup(pending.promise, csrf('retry'))
  const controller = new AbortController()
  const request = api.post('/a', {}, { signal: controller.signal })
  const canceled = assert.rejects(request, { code: AxiosError.ERR_CANCELED })
  await setImmediate()

  controller.abort()
  await byNextTurn(canceled)
  pending.resolve({ status: 401 })
  await setImmediate()
  await byNextTurn(api.post('/b', {}))

  assert.equal(unauthorized.length, 0)
  assert.deepEqual(
    calls.map((r) => r.url),
    ['/auth/csrf', '/auth/csrf', '/b'],
  )
  assert.equal(tokenOf(calls[2]), 'retry')
})

test('canceling one write leaves the shared token fetch available to the other', async () => {
  const pending = deferred()
  const { api, calls } = setup(pending.promise)
  const controller = new AbortController()
  const canceled = assert.rejects(api.delete('/a', { signal: controller.signal }), {
    code: AxiosError.ERR_CANCELED,
  })
  const other = api.put('/b', {})
  await setImmediate()
  controller.abort()
  await byNextTurn(canceled)
  assert.equal(calls.length, 1)
  pending.resolve(csrf('shared'))
  await byNextTurn(other)

  assert.deepEqual(
    calls.map((r) => r.url),
    ['/auth/csrf', '/b'],
  )
  assert.equal(tokenOf(calls[1]), 'shared')
})

test('clearing a session cancels pending writes and isolates the next shared fetch', async () => {
  const old = deferred()
  const fresh = deferred()
  const { api, calls } = setup(old.promise, fresh.promise)
  const canceled = assert.rejects(api.delete('/old'))
  await setImmediate()
  assert.equal(calls.length, 1)

  api.clearSession()
  const first = api.put('/a', {})
  await setImmediate()
  assert.equal(calls.length, 2)
  old.resolve(csrf('old'))
  await canceled
  const second = api.delete('/b')
  await setImmediate()
  assert.equal(calls.length, 2)
  fresh.resolve(csrf('fresh'))
  await Promise.all([first, second])
  assert.deepEqual(calls.map(tokenOf), [undefined, undefined, 'fresh', 'fresh'])
})

function trackExpiration(api) {
  const events = []
  api.setSessionExpiredHandler((...args) => events.push(args))
  return events
}

test('a protected 401 signals expiration without exposing the original error', async () => {
  const denied = { status: 401 }
  for (const [method, replies] of [
    ['get', [denied]],
    ['post', [csrf('current'), denied]],
    ['post', [denied]], // The protected write failed while fetching CSRF.
  ]) {
    const { api, unauthorized } = setup(...replies)
    const expired = trackExpiration(api)
    await assert.rejects(api[method]('/recipes'), (error) => error === unauthorized[0])
    assert.deepEqual(expired, [[]])
  }
})

test('aborting a protected request does not signal session expiration', async () => {
  const pending = deferred()
  const { api } = setup(pending.promise)
  const expired = trackExpiration(api)
  const controller = new AbortController()
  const request = api.get('/recipes', { signal: controller.signal })
  const rejected = assert.rejects(request, { code: AxiosError.ERR_CANCELED })
  await setImmediate()
  controller.abort()
  pending.resolve({ status: 401 })
  await rejected
  assert.deepEqual(expired, [])
})

test('auth and registration 401s never trigger protected session expiration', async () => {
  const denied = { status: 401 }
  for (const path of ['/auth/me', '/auth/csrf']) {
    const { api } = setup(denied)
    const expired = trackExpiration(api)
    await assert.rejects(api.get(path), { status: 401 })
    assert.deepEqual(expired, [])
  }
  for (const path of ['/auth/login', '/auth/logout', '/users/create']) {
    const deniedFetch = path === '/auth/login' ? [denied, denied] : [denied]
    for (const replies of [deniedFetch, [csrf('guest'), denied]]) {
      const { api } = setup(...replies)
      const expired = trackExpiration(api)
      await assert.rejects(api.post(path), { status: 401 })
      assert.deepEqual(expired, [])
    }
  }
})

test('only login can renew an expired session with one extra CSRF GET, never another POST', async () => {
  const denied = { status: 401 }
  const login = '/auth/login'
  const token = '/auth/csrf'
  const { api, calls } = setup(denied, csrf('new'), {})
  await api.post(login, new URLSearchParams())
  assert.deepEqual(calls.map((request) => request.url), [token, token, login])
  assert.equal(tokenOf(calls[2]), 'new')

  for (const [path, replies, expected] of [
    [login, [denied, denied], [token, token]],
    [login, [csrf('valid'), denied], [token, login]],
    ['/auth/logout', [denied], [token]],
    ['/recipes', [denied], [token]],
    ['/users/create', [denied], [token]],
  ]) {
    const attempt = setup(...replies)
    await assert.rejects(attempt.api.post(path), { status: 401 })
    assert.deepEqual(attempt.calls.map((request) => request.url), expected)
  }
})

test('expired CSRF GET from an obsolete login never starts a second fetch', async () => {
  const stale = deferred()
  const { api, calls } = setup(stale.promise)
  const login = api.post('/auth/login', new URLSearchParams())
  await setImmediate()
  api.clearSession()
  stale.resolve({ status: 401 })
  await assert.rejects(login, { code: 'ERR_CANCELED' })
  assert.equal(calls.length, 1)
})

test('401 reports the original error except on a failed login', async () => {
  const { api, unauthorized } = setup({ status: 401 }, csrf('guest'), { status: 401 })
  await assert.rejects(api.get('/auth/me'), (error) => error === unauthorized[0])
  await assert.rejects(api.post('/auth/login', new URLSearchParams()), { status: 401 })
  assert.equal((await api.get('/recipes')).status, 200)
  assert.equal(unauthorized.length, 1)
})

test('only CSRF-specific 403 clears the token and neither rejection replays a write', async () => {
  const { api, calls, unauthorized } = setup(csrf('one'), { status: 403 }, invalidCsrf, csrf('two'))
  await assert.rejects(api.delete('/a'), { status: 403 })
  await assert.rejects(api.delete('/b'), { status: 403 })
  assert.equal(calls.length, 3)
  await api.delete('/c')

  assert.equal(unauthorized.length, 0)
  assert.deepEqual(calls.map(tokenOf), [undefined, 'one', 'one', undefined, 'two'])
})

test('a late CSRF rejection cannot discard a refreshed token in the same session', async () => {
  const late = deferred()
  const { api, calls } = setup(csrf('old'), late.promise, invalidCsrf, csrf('new'))
  const stale = assert.rejects(api.delete('/a'))
  await setImmediate()
  await assert.rejects(api.delete('/b'), { status: 403 })
  await api.delete('/c')

  late.resolve(invalidCsrf)
  await stale
  await api.delete('/d')

  assert.deepEqual(calls.map(tokenOf), [undefined, 'old', 'old', undefined, 'new', 'new'])
})

for (const reply of [{ status: 200 }, { status: 401 }, invalidCsrf]) {
  test(`late ${reply.status} is rejected without disturbing the new session`, async () => {
    const late = deferred()
    const { api, calls, unauthorized } = setup(csrf('old'), late.promise, {}, csrf('new'))
    const expired = trackExpiration(api)
    const rejected = assert.rejects(api.delete('/old'))
    await setImmediate()
    assert.equal(calls.length, 2)
    await api.post('/auth/login', new URLSearchParams())
    await api.post('/a', {})
    late.resolve(reply)
    await rejected
    await api.delete('/b')

    assert.equal(unauthorized.length, 0)
    assert.deepEqual(expired, [])
    assert.deepEqual(calls.map(tokenOf), [undefined, 'old', 'old', undefined, 'new', 'new'])
  })
}

test('invalid token or header name blocks writes', async () => {
  const wrongHeader = { data: { headerName: 'Authorization', token: 'wrong' } }
  const { api, calls } = setup(csrf('  '), wrongHeader)
  await assert.rejects(api.delete('/a'))
  await assert.rejects(api.delete('/b'))
  assert.deepEqual(
    calls.map((r) => r.url),
    ['/auth/csrf', '/auth/csrf'],
  )
})

test('unsafe destinations and Axios overrides are rejected before fetching a token', async () => {
  const { api, calls } = setup(csrf('unused'))
  const external = 'https://other.invalid'
  for (const path of [external, '//other.invalid', '/\\other.invalid', '/../escape', 'relative']) {
    await assert.rejects(api.post(path, {}))
  }
  for (const options of [
    { baseURL: external },
    { url: external },
    { headers: { Authorization: 'unsafe' } },
    { withCredentials: false },
    { adapter: async () => ({ status: 200 }) },
    { validateStatus: () => true },
    { auth: { username: 'test', password: 'test' } },
  ]) {
    await assert.rejects(api.put('/recipes/1', {}, options))
  }
  assert.equal(calls.length, 0)
})
