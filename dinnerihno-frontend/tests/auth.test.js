import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError, CanceledError } from 'axios'
import { createPinia } from 'pinia'
import { createApi } from '../src/services/api.js'
import { createAuthService } from '../src/services/authService.js'
import { createAuthStore } from '../src/stores/useAuthStore.js'

const member = {
  id: 42,
  firstName: 'Test',
  lastName: 'Member',
  username: 'test+member',
  role: 'USER',
  active: true,
}
const credentials = { username: ' test+member ', password: ' private-test-value A&+= ' }
const profile = { status: 200, data: member }

function deferred() {
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function failure(url, status, headers = {}) {
  const config = { url, data: credentials.password }
  const response = status && { status, headers, config, data: credentials.password }
  const code = status ? AxiosError.ERR_BAD_REQUEST : AxiosError.ERR_NETWORK
  return new AxiosError(credentials.password, code, config, {}, response)
}

function safeError(code) {
  return (error) => {
    assert.equal(error.code, code)
    assert.equal(error.isAxiosError, undefined)
    assert.equal(error.config, undefined)
    assert.equal(error.response, undefined)
    assert.equal(error.cause, undefined)
    assert.doesNotMatch(error.message, /private-test-value/)
    return true
  }
}

function observePinia(store) {
  const events = []
  const capture = (value) => events.push(JSON.stringify(value), value?.message)
  store.$subscribe((_, state) => capture(state), { flush: 'sync' })
  store.$onAction(({ args, after, onError }) => {
    capture(args)
    after(capture)
    onError(capture)
  })
  return events
}

function setup(...replies) {
  const calls = []
  async function send(method, url, data) {
    calls.push({ method, url, data })
    const reply = await replies.shift()
    if (reply instanceof Error) throw reply
    return reply
  }
  const service = createAuthService({
    get: (url) => send('GET', url),
    post: (url, data) => send('POST', url, data),
  })
  const store = createAuthStore(service, { removeItem() {} })(createPinia())
  return { service, store, calls }
}

test('new passwords are measured by code points and UTF-8 bytes, without changing login', async () => {
  const { service, calls } = setup({ status: 200, headers: { 'x-account-id': '42' } })
  for (const password of [
    '',
    ' '.repeat(15),
    'Abcdefgh!',
    'Abcdefgh🍎',
    'abcdefghi!',
    'Abcdefghi1',
    'Abcdefghi ',
    'Abcdefghi\u0301',
    'A!' + 'a'.repeat(71),
    'A!a' + 'å'.repeat(35),
    'Abcdefghi!\ud800',
  ]) {
    await assert.rejects(
      service.register({ ...member, email: 'member@example.org', password }),
      safeError('INVALID_INPUT'),
    )
  }
  assert.deepEqual(calls, [])
  assert.equal(await service.login({ ...credentials, password: 'legacy' }), member.id)
  assert.equal(calls[0].data.get('password'), 'legacy')
  for (const password of [
    'Åbcdefghi!',
    'Abcdefghi🍎',
    'ABCDEFGHI!',
    'A!' + 'a'.repeat(70),
    'A!' + 'å'.repeat(35),
    'Abcd' + '🍎'.repeat(17),
  ]) {
    const attempt = setup({ status: 200, data: { ...member, active: false } })
    await attempt.service.register({ ...member, email: 'member@example.org', password })
    assert.equal(attempt.calls[0].data.password, password)
  }
})

test('login sends form credentials and registration only allowed JSON fields', async () => {
  const created = { status: 200, data: { ...member, active: false } }
  const { service, calls } = setup({ status: 200, headers: { 'x-account-id': '42' } }, created)
  const input = {
    ...credentials,
    firstName: ' Test ',
    lastName: ' Member ',
    email: ' member@example.org ',
    role: 'ADMIN',
    active: true,
  }
  assert.equal(await service.login(input), member.id)
  await service.register(input)

  assert.equal(calls.length, 2)
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].url, '/auth/login')
  assert.ok(calls[0].data instanceof URLSearchParams)
  assert.deepEqual(Object.fromEntries(calls[0].data), {
    username: member.username,
    password: credentials.password,
  })
  assert.deepEqual(calls[1], {
    method: 'POST',
    url: '/users/create',
    data: {
      firstName: 'Test',
      lastName: 'Member',
      email: 'member@example.org',
      username: member.username,
      password: credentials.password,
    },
  })
})

test('login rejects a missing or invalid account ID even on HTTP 200', async () => {
  for (const id of [undefined, '', 'invalid', '0', '-1', '1.5', '9007199254740992']) {
    const headers = id === undefined ? {} : { 'X-Account-Id': id }
    const { service, store, calls } = setup({ status: 200, headers, data: member })
    await assert.rejects(service.login(credentials), safeError('UNEXPECTED'))
    assert.deepEqual(calls.map((call) => call.url), ['/auth/login'])
    assert.equal(store.pendingLoginId, null)
    assert.equal(store.isLoggedIn, false)
  }
})

test('registration needs a matching inactive user, even on HTTP 200', async () => {
  const created = { ...member, active: false }
  for (const data of [
    '<html>Not an API response</html>',
    null,
    member,
    { ...created, username: 'other' },
    { ...created, role: 'ADMIN' },
    { ...created, id: null },
  ]) {
    const { service, store } = setup({ status: 200, data })
    await assert.rejects(service.register({ ...member, email: 'member@example.org', ...credentials }), safeError('UNEXPECTED'))
    assert.equal(store.isLoggedIn, false)
  }
})

test('login needs a verified profile and concurrent restores share one GET', async () => {
  const pending = deferred()
  const calls = []
  const api = createApi({
    async adapter(config) {
      calls.push(config.url)
      const response = { status: 200, headers: {}, config }
      if (config.url === '/auth/csrf') {
        return { ...response, data: { token: 'guest', headerName: 'X-CSRF-TOKEN' } }
      }
      if (config.url === '/auth/me') return { ...response, data: await pending.promise }
      return { ...response, headers: { 'X-Account-Id': String(member.id) } }
    },
  })
  const service = createAuthService(api)
  const store = createAuthStore(service, { removeItem() {} })(createPinia())
  const events = observePinia(store)
  await service.login(credentials)
  assert.equal(store.isLoggedIn, false)
  const first = store.restoreSession()
  const second = store.restoreSession()
  await setImmediate()
  assert.deepEqual(calls, ['/auth/csrf', '/auth/login', '/auth/me'])
  assert.equal(store.isLoading, true)
  assert.equal(store.isLoggedIn, false)

  pending.resolve({ ...member, password: credentials.password, roles: ['ROLE_ADMIN'] })
  assert.deepEqual(await first, member)
  assert.deepEqual(await second, member)
  assert.deepEqual(store.user, member)
  assert.doesNotMatch(events.join(''), /private-test-value|AxiosError/)
  assert.equal(store.isAdmin, false)
  assert.equal(store.isLoggedIn, true)
  assert.equal(store.isInitialized, true)
  assert.equal(store.isLoading, false)
})

test('reload drops only legacy keys and trusts only a matching verified profile', async () => {
  const admin = { ...member, role: 'ADMIN' }
  const { service } = setup({ status: 200, data: admin })
  const values = { auth: 'obsolete', currentUser: 'broken JSON', theme: 'dark' }
  const storage = {
    getItem: (key) => values[key],
    removeItem: (key) => delete values[key],
    setItem: (key, value) => (values[key] = value),
  }
  const store = createAuthStore(service, storage)(createPinia())
  assert.equal(store.isInitialized, false)
  store.setUser(admin)
  assert.equal(store.user, null)
  await store.restoreSession()
  assert.equal(store.isAdmin, true)
  store.setUser({ ...member, id: 84 })
  assert.deepEqual(store.user, admin)
  store.setUser({ ...admin, firstName: 'Updated' })
  assert.equal(store.user.firstName, 'Updated')
  assert.deepEqual(values, { theme: 'dark' })
})

test('anonymous restore completes and a network failure can be retried', async () => {
  const { store } = setup(failure('/auth/me', 401), failure('/auth/me'), profile)
  assert.equal(await store.restoreSession(), null)
  assert.equal(store.isInitialized, true)
  assert.equal(store.isLoggedIn, false)
  await assert.rejects(store.restoreSession(), safeError('NETWORK'))
  assert.equal(store.isLoading, false)
  assert.deepEqual(await store.restoreSession(), member)
})

test('an invalidated session cannot be restored by a late profile', async () => {
  const old = deferred()
  const { store } = setup(old.promise)
  const pending = store.restoreSession()
  await setImmediate()
  store.invalidateSession()
  old.resolve(profile)
  await pending.catch((error) => assert.equal(error.code, 'ERR_CANCELED'))
  assert.equal(store.user, null)
  assert.equal(store.isLoggedIn, false)
  assert.equal(store.isLoading, false)
})

test('invalid or inactive profiles never authenticate', async () => {
  for (const change of [{ id: 0 }, { active: false }, { role: 'UNKNOWN' }, { username: ' ' }]) {
    const { store } = setup({ status: 200, data: { ...member, ...change } })
    await assert.rejects(store.restoreSession(), safeError('UNEXPECTED'))
    assert.equal(store.isLoggedIn, false)
  }
})

test('logout clears the local user on 204 and 401 but only 204 confirms logout', async () => {
  for (const reply of [{ status: 204 }, failure('/auth/logout', 401)]) {
    const { store, calls } = setup(profile, reply)
    await store.restoreSession()
    assert.equal(await store.logout(), reply.status === 204)
    assert.equal(store.user, null)
    assert.equal(store.isLoading, false)
    assert.deepEqual(calls[1], { method: 'POST', url: '/auth/logout', data: undefined })
  }
})

test('403 keeps the profile and allows an explicit logout retry', async () => {
  for (const [headers, code] of [
    [{}, 'UNEXPECTED'],
    [{ 'X-Error-Code': 'CSRF_INVALID' }, 'CSRF_INVALID'],
  ]) {
    const denied = failure('/auth/logout', 403, headers)
    const { store, calls } = setup(profile, denied, { status: 204 })
    await store.restoreSession()
    await assert.rejects(store.logout(), safeError(code))
    assert.equal(store.isLoading, false)
    assert.deepEqual(store.user, member)
    assert.equal(calls.length, 2)

    assert.equal(await store.logout(), true)
    assert.equal(store.isLoading, false)
    assert.equal(store.user, null)
    assert.equal(calls.length, 3)
  }
})

test('unconfirmed logout keeps the account and hides raw failures from Pinia', async () => {
  const { store } = setup(profile, failure('/auth/logout'), { status: 200 })
  const events = observePinia(store)

  await store.restoreSession()
  await assert.rejects(store.logout(), safeError('NETWORK'))
  await assert.rejects(store.logout(), safeError('UNEXPECTED'))
  assert.deepEqual(store.user, member)
  assert.equal(store.isLoading, false)
  assert.doesNotMatch(events.join(''), /private-test-value|AxiosError/)
})

test('service maps authentication and registration errors without Axios data', async () => {
  const invalidCsrf = failure('/users/create', 403, { 'x-error-code': 'CSRF_INVALID' })
  for (const [action, reply, code] of [
    ['login', failure('/auth/login', 401), 'INVALID_CREDENTIALS'],
    ['login', failure('/auth/csrf', 401), 'UNAUTHORIZED'],
    ['login', new CanceledError(), 'ERR_CANCELED'],
    ['login', { status: 204 }, 'UNEXPECTED'],
    ['register', failure('/users/create', 403), 'REGISTRATION_DISABLED'],
    ['register', invalidCsrf, 'CSRF_INVALID'],
    ['register', failure('/users/create', 409), 'USERNAME_TAKEN'],
    ['register', failure('/users/create', 429), 'EMAIL_LIMITED'],
    ['register', failure('/users/create', 400), 'INVALID_INPUT'],
    ['register', { status: 204 }, 'UNEXPECTED'],
    ['me', { status: 201, data: member }, 'UNEXPECTED'],
  ]) {
    const { service } = setup(reply)
    await assert.rejects(service[action]({ ...member, email: 'member@example.org', ...credentials }), safeError(code))
  }
})
