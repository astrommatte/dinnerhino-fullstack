import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError, CanceledError } from 'axios'
import { createPinia } from 'pinia'
import { nextTick, watchEffect } from 'vue'
import { createMemoryHistory, createRouter, isNavigationFailure } from 'vue-router'
import { installAuthGuard } from '../src/router/authGuard.js'
import { createApi } from '../src/services/api.js'
import { createSessionChannel } from '../src/services/sessionChannel.js'
import { createAuthService } from '../src/services/authService.js'
import { createAuthStore } from '../src/stores/useAuthStore.js'

const member = {
  id: 42,
  firstName: 'Test',
  lastName: 'Member',
  username: 'member',
  role: 'USER',
  active: true,
}
const admin = { ...member, role: 'ADMIN' }

function setup(...replies) {
  return setupWithChannel(undefined, ...replies)
}

function setupWithChannel(channel, ...replies) {
  const calls = []
  const api = createApi({
    async adapter(config) {
      calls.push(config.url)
      const reply = await replies.shift()
      if (reply instanceof Error) throw reply
      if (typeof reply === 'number') {
        const response = { config, headers: {}, status: reply }
        throw new AxiosError('HTTP error', AxiosError.ERR_BAD_REQUEST, config, null, response)
      }
      return { config, status: 200, headers: {}, data: reply }
    },
  })
  const store = createAuthStore(createAuthService(api, channel), { removeItem() {} })(createPinia())
  const route = (name, meta) => ({ name, path: `/${name}`, component: {}, meta })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', redirect: '/login' },
      route('login', { guestOnly: true }),
      route('admin', { requiresAuth: true, requiresAdmin: true }),
      route('account-link', { publicLink: true }),
      route('unmarked'),
      ...['recipes', 'mypage', 'myrecipes', 'shoppinglist'].map((name) =>
        route(name, { requiresAuth: true }),
      ),
    ],
  })
  installAuthGuard(router, store, api, channel)
  const visits = []
  router.afterEach((to, from, failure) => visits.push(failure || to.name))
  return { router, store, api, calls, visits }
}

test('an email link requires no profile lookup and grants no access to other routes', async () => {
  const { router, calls } = setup(401)
  await router.push('/account-link')
  assert.equal(router.currentRoute.value.name, 'account-link')
  assert.deepEqual(calls, [])
  await router.push('/admin')
  assert.equal(router.currentRoute.value.name, 'login')
  assert.deepEqual(calls, ['/auth/me'])
})

test('first navigation checks once and requires authentication by default', async () => {
  for (const path of ['/', '/login', '/login/', '/LOGIN', '/admin', '/mypage', '/unmarked']) {
    const { router, store, calls, visits } = setup(401)
    await router.push(path)
    assert.deepEqual(visits, ['login'], path)
    assert.deepEqual(calls, ['/auth/me'], path)
    assert.equal(store.isLoggedIn, false)
    assert.equal(store.retryPath, null)
  }
})

test('login redirects members and ordinary navigation reuses the verified profile', async () => {
  const { router, calls, visits } = setup(member)
  await router.push('/LOGIN')
  await router.push('/mypage')
  await router.push('/myrecipes')
  await router.push('/shoppinglist')
  assert.deepEqual(visits, ['recipes', 'mypage', 'myrecipes', 'shoppinglist'])
  assert.deepEqual(calls, ['/auth/me'])
})

test('admin access checks once on entry and rechecks the role on a later visit', async () => {
  for (const [reply, target] of [
    [member, 'recipes'],
    [401, 'login'],
  ]) {
    const { router, store, calls, visits } = setup(admin, reply)
    await router.push('/admin')
    assert.equal(store.isAdmin, true)
    await router.push('/mypage')
    await router.push('/admin')
    assert.deepEqual(visits, ['admin', 'mypage', target])
    assert.deepEqual(calls, ['/auth/me', '/auth/me'])
    assert.equal(store.isAdmin, false)
  }
})

test('a failed first check blocks the view and retry preserves the full destination', async () => {
  const path = '/mypage?view=profile#account'
  const offline = new AxiosError('offline', AxiosError.ERR_NETWORK)
  for (const failure of [403, offline, new CanceledError()]) {
    const { router, store, calls } = setup(failure, member)
    assert.ok(isNavigationFailure(await router.push(path)))
    assert.equal(store.retryPath, path)
    assert.equal(store.isLoading, false)
    assert.equal(router.currentRoute.value.matched.length, 0)

    await router.replace(store.retryPath)
    assert.equal(router.currentRoute.value.fullPath, path)
    assert.equal(store.retryPath, null)
    assert.deepEqual(calls, ['/auth/me', '/auth/me'])
  }
})

test('canceling an admin check leaves an existing session on the previous view', async () => {
  const { router, store } = setup(admin, new CanceledError())
  await router.push('/recipes')
  assert.ok(isNavigationFailure(await router.push('/admin')))
  assert.equal(router.currentRoute.value.name, 'recipes')
  assert.equal(store.isLoggedIn, true)
  assert.equal(store.retryPath, null)
})

function pendingProfile() {
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  return { promise, resolve }
}

async function pendingAdminCheck(origin) {
  const { promise, resolve } = pendingProfile()
  const state = setup(admin, promise)
  await state.router.push(origin)
  const first = state.router.push('/admin')
  await setImmediate()
  assert.equal(state.store.isLoading, true)
  return { ...state, first, resolve }
}

test('a new navigation during admin revalidation waits for the same check and wins', async () => {
  const { router, store, calls, first, resolve } = await pendingAdminCheck('/recipes')
  const second = router.push('/mypage')
  await setImmediate()
  assert.equal(router.currentRoute.value.name, 'recipes')
  assert.deepEqual(calls, ['/auth/me', '/auth/me'])

  resolve(member)
  await Promise.all([first, second])
  assert.equal(router.currentRoute.value.name, 'mypage')
  assert.equal(store.isAdmin, false)
  assert.equal(store.retryPath, null)
})

for (const [label, reply] of [
  ['role change', member],
  ['network error', new AxiosError('offline', AxiosError.ERR_NETWORK)],
  ['expired session', 401],
]) {
  test(`reselecting the current page supersedes a pending admin check on ${label}`, async () => {
    const { router, store, calls, first, resolve } = await pendingAdminCheck('/mypage')
    const again = router.push('/mypage')
    await setImmediate()
    resolve(reply)
    await Promise.all([first, again])
    await setImmediate()

    assert.deepEqual(calls, ['/auth/me', '/auth/me'])
    assert.equal(store.retryPath, null)
    assert.equal(router.currentRoute.value.name, reply === 401 ? 'login' : 'mypage')
    if (reply === 401) assert.equal(store.user, null)
    else assert.equal(store.isLoggedIn, true)
  })
}

const historyPaths = ['/mypage', '/admin', '/shoppinglist']

const networkError = () => new AxiosError('offline', AxiosError.ERR_NETWORK)

function assertLocation(router, path) {
  assert.equal(router.currentRoute.value.fullPath, path)
  assert.equal(router.options.history.location, path)
}

async function pendingBack() {
  const { promise, resolve } = pendingProfile()
  const { router, store, calls } = setup(admin, admin, promise)
  for (const path of historyPaths) await router.push(path)
  router.back()
  await setImmediate()
  assert.equal(store.isLoading, true)
  return { router, store, calls, resolve }
}

test('two back navigations during one profile check keep route and history aligned', async () => {
  const { router, calls, resolve } = await pendingBack()
  router.back()
  await setImmediate()
  resolve(admin)
  await setImmediate()

  assertLocation(router, '/mypage')
  assert.deepEqual(calls, ['/auth/me', '/auth/me', '/auth/me'])
})

async function pushDuringBack(path, reply) {
  const { router, store, resolve } = await pendingBack()
  const next = router.push(path)
  await setImmediate()
  resolve(reply)
  await next
  await setImmediate()
  return { router, store }
}

test('reselecting the current page during Back respects session expiry', async () => {
  for (const reply of [admin, member, networkError(), 401]) {
    const { router, store } = await pushDuringBack('/shoppinglist', reply)
    assertLocation(router, reply === 401 ? '/login' : '/shoppinglist')
    assert.equal(store.retryPath, null)
    if (reply === 401) assert.equal(store.user, null)
  }
})

test('a failed push during Back keeps the URL aligned and retries the latest target', async () => {
  const { router, store } = await pushDuringBack('/mypage', networkError())
  assert.equal(router.options.history.location, router.currentRoute.value.fullPath)
  assert.equal(store.retryPath, '/mypage')
})

test('two back navigations after a failed reload keep the latest URL for retry', async () => {
  const { promise, resolve } = pendingProfile()
  const { router, store, calls } = setup(networkError(), promise, admin)
  for (const path of historyPaths) router.options.history.push(path)
  assert.ok(isNavigationFailure(await router.push('/shoppinglist')))
  assert.equal(router.currentRoute.value.matched.length, 0)
  assert.equal(store.retryPath, '/shoppinglist')

  router.back()
  await setImmediate()
  router.back()
  await setImmediate()
  resolve(networkError())
  await setImmediate()
  assert.equal(router.options.history.location, '/mypage')
  assert.equal(store.retryPath, '/mypage')

  const { path, query, hash } = router.resolve(store.retryPath)
  await router.replace({ path, query, hash, force: true })
  assertLocation(router, '/mypage')
  assert.equal(store.retryPath, null)
  assert.equal(store.isLoggedIn, true)
  assert.deepEqual(calls, ['/auth/me', '/auth/me', '/auth/me'])
})

test('retrying an admin check never reveals the previous shopping list', async () => {
  for (const [reply, target] of [
    [admin, 'admin'],
    [member, 'recipes'],
  ]) {
    const offline = new AxiosError('offline', AxiosError.ERR_NETWORK)
    const { router, store, calls } = setup(admin, offline, reply)
    await router.push('/shoppinglist')
    const visible = []
    const stop = watchEffect(() => {
      if (store.retryPath) visible.push('error')
      else if (store.isLoggedIn) visible.push(router.currentRoute.value.name)
    })
    try {
      assert.ok(isNavigationFailure(await router.push('/admin')))
      assert.equal(store.retryPath, '/admin')
      await router.replace(store.retryPath)
      await nextTick()

      assert.equal(store.retryPath, null)
      assert.deepEqual(visible, ['shoppinglist', 'error', target])
      assert.deepEqual(calls, ['/auth/me', '/auth/me', '/auth/me'])
    } finally {
      stop()
    }
  }
})

test('protected 403 retains the session and concurrent 401s lead to one login visit', async () => {
  const { api, router, store, visits, calls } = setup(member, 403, 401, 401)
  await router.push('/recipes')
  await assert.rejects(api.get('/recipes/1'), { status: 403 })
  assert.equal(store.isLoggedIn, true)
  assert.deepEqual(visits, ['recipes'])

  await Promise.all([assert.rejects(api.get('/recipes/2')), assert.rejects(api.get('/recipes/3'))])
  await setImmediate()
  assert.equal(store.user, null)
  assert.deepEqual(visits, ['recipes', 'login'])
  assert.deepEqual(calls, ['/auth/me', '/recipes/1', '/recipes/2', '/recipes/3'])
})

// Each test owns a simulated window. Nothing is sent to a browser or another process.
function tab({ storage = new Map(), broadcast = false, blocked = false } = {}) {
  const events = {}
  const host = {
    addEventListener(name, fn) {
      events[name] = fn
    },
    localStorage: {
      getItem(key) {
        if (blocked) throw new Error('storage denied')
        return storage.get(key) ?? null
      },
      setItem(key, value) {
        if (blocked) throw new Error('storage denied')
        storage.set(key, value)
      },
    },
  }
  if (broadcast) {
    host.BroadcastChannel = class {
      addEventListener(name, fn) {
        events[name] = fn
      }
      postMessage() {}
    }
  }
  return { events, channel: createSessionChannel(host) }
}

test('another tab changing session finishes first navigation even after a failed initial check', async () => {
  for (const failed of [false, true]) {
    const { events, channel } = tab({ broadcast: true })
    const { promise, resolve } = pendingProfile()
    const { store, router, calls } = setupWithChannel(channel, failed ? networkError() : promise)
    const navigation = router.push('/recipes')
    await setImmediate()
    if (failed) assert.equal(store.retryPath, '/recipes')
    events.message({ data: 'changed' })
    resolve(admin)
    await navigation
    await setImmediate()
    assertLocation(router, '/login')
    assert.equal(store.retryPath, null)
    assert.equal(store.isLoading, false)
    assert.equal(store.isLoggedIn, false)
    assert.deepEqual(calls, ['/auth/me'])
  }
})

test('storage event and missed events both block requests after an account switch', async () => {
  for (const event of ['storage', 'read', 'write', 'route']) {
    const storage = new Map()
    const { events, channel } = tab({ broadcast: true, storage })
    const other = tab({ storage })
    const { store, router, api, calls } = setupWithChannel(channel, member)
    await router.push('/recipes')
    other.channel.postMessage('session-changed')
    if (event === 'storage') events.storage({ key: [...storage.keys()][0] })
    if (event === 'read') await assert.rejects(api.get('/shopping-list'), { code: 'ERR_CANCELED' })
    if (event === 'write')
      await assert.rejects(api.delete('/shopping-list/clear'), { code: 'ERR_CANCELED' })
    if (event === 'route') await router.push('/mypage')
    await setImmediate()
    assert.equal(store.isLoggedIn, false)
    assertLocation(router, '/login')
    assert.deepEqual(calls, ['/auth/me'])
  }
})

test('a change while waiting for CSRF or a response cancels the old operation', async () => {
  for (const write of [true, false]) {
    const storage = new Map()
    const { channel } = tab({ broadcast: true, storage })
    const { promise, resolve } = pendingProfile()
    const { api, router, calls, store } = setupWithChannel(channel, member, promise)
    await router.push('/recipes')
    const operation = write ? api.delete('/shopping-list/clear') : api.get('/shopping-list')
    await setImmediate()
    tab({ storage }).channel.postMessage('session-changed')
    resolve(write ? { token: 'mock', headerName: 'X-CSRF-TOKEN' } : [])
    await assert.rejects(operation, { code: 'ERR_CANCELED' })
    assert.equal(store.isLoggedIn, false)
    assert.deepEqual(calls, ['/auth/me', write ? '/auth/csrf' : '/shopping-list'])
  }
})

test('without usable cross-tab messaging, compare account before a read, write or logout', async () => {
  for (const settings of [{}, { broadcast: true, blocked: true }]) {
    for (const action of [
      (api) => api.get('/shopping-list'),
      (api) => api.delete('/shopping-list/clear'),
      (api) => api.post('/auth/logout'),
    ]) {
      const { channel } = tab(settings)
      const { router, api, store, calls } = setupWithChannel(channel, member, { ...member, id: 43 })
      await router.push('/recipes')
      await assert.rejects(action(api), { code: 'ERR_CANCELED' })
      await setImmediate()
      assertLocation(router, '/login')
      assert.equal(store.isLoggedIn, false)
      assert.deepEqual(calls, ['/auth/me', '/auth/me'])
    }
  }
})

test('a resumed tab holds protected operations until the account is verified', async () => {
  for (const profile of [member, { ...member, id: 43 }, 401, networkError()]) {
    const { events, channel } = tab({ broadcast: true })
    const { promise, resolve } = pendingProfile()
    const { router, api, store, calls } = setupWithChannel(channel, member, promise, [])
    await router.push('/recipes')
    const check = events.focus()
    events.pageshow({ persisted: true })
    const read = api.get('/shopping-list')
    await setImmediate()
    assert.equal(store.checkingTab, true)
    assert.deepEqual(calls, ['/auth/me', '/auth/me'])
    resolve(profile)
    if (profile === member) {
      assert.deepEqual((await read).data, [])
      assert.equal(store.user.id, member.id)
    } else {
      await assert.rejects(read, { code: 'ERR_CANCELED' })
      await setImmediate()
      assert.deepEqual(calls, ['/auth/me', '/auth/me'])
      if (profile instanceof Error) assert.equal(store.retryPath, '/recipes')
      else assertLocation(router, '/login')
    }
    await check
    assert.equal(store.checkingTab, false)
  }
})

test('logout cannot affect an account that changed in a different tab', async () => {
  const { channel } = tab()
  const { router, store, calls } = setupWithChannel(channel, member, { ...member, id: 43 })
  await router.push('/recipes')
  await assert.rejects(store.logout(), { code: 'ERR_CANCELED' })
  await setImmediate()
  assertLocation(router, '/login')
  assert.deepEqual(calls, ['/auth/me', '/auth/me'])
  assert.equal(store.isLoggedIn, false)
})

test('an unconfirmed login permits only recovery, never access to private routes or writes', async () => {
  const { router, store, api, calls } = setup(401)
  await router.push('/login')
  store.pendingLoginId = member.id
  await router.push('/admin')
  await router.push('/recipes')
  assertLocation(router, '/login')
  assert.equal(store.pendingLoginId, member.id)
  assert.equal(store.isLoggedIn, false)
  await assert.rejects(api.delete('/shopping-list/clear'), { code: 'ERR_CANCELED' })
  assert.deepEqual(calls, ['/auth/me'])
})

test('a change between a successful profile check and CSRF cancels writes and logout', async () => {
  for (const accountId of [43, null, undefined]) {
    for (const logout of [false, true]) {
      const { channel } = tab({ blocked: true })
      const first = pendingProfile()
      const { store, router, api, calls } = setupWithChannel(channel, member, first.promise, {
        token: 'different-session',
        headerName: 'X-CSRF-TOKEN',
        accountId,
      })
      await router.push('/recipes')
      const operation = logout ? store.logout() : api.delete('/shopping-list/clear')
      const canceled = assert.rejects(operation, { code: 'ERR_CANCELED' })
      await setImmediate()
      assert.deepEqual(calls, ['/auth/me', '/auth/me'])
      first.resolve(member)
      await canceled
      await setImmediate()
      assert.deepEqual(calls, ['/auth/me', '/auth/me', '/auth/csrf'])
      assertLocation(router, '/login')
      assert.equal(store.user, null)
    }
  }
})

test('CSRF ownership also applies to a cached token and tabs with working messaging', async () => {
  for (const cached of [false, true]) {
    const { channel } = tab({ broadcast: true })
    const csrf = { token: 'other', headerName: 'X-CSRF-TOKEN', accountId: 43 }
    const replies = cached ? [csrf, {}, member] : [member, csrf]
    const { store, router, api, calls } = setupWithChannel(channel, ...replies)
    if (cached) await api.post('/users/create', {})
    await router.push('/recipes')
    await assert.rejects(api.post('/shopping-list/add/7'), { code: 'ERR_CANCELED' })
    assert.equal(store.user, null)
    assert.equal(calls.filter((url) => url === '/auth/csrf').length, 1)
    assert.ok(!calls.includes('/shopping-list/add/7'))
  }
})

test('same account can write and reuse its token for logout without tab messaging', async () => {
  const { channel } = tab({ blocked: true })
  const csrf = { token: 'current', headerName: 'X-CSRF-TOKEN', accountId: member.id }
  const { router, api, calls } = setupWithChannel(channel, member, member, csrf, {}, member, {})
  await router.push('/recipes')
  await api.delete('/shopping-list/clear')
  await api.post('/auth/logout')
  assert.deepEqual(calls, [
    '/auth/me', '/auth/me', '/auth/csrf', '/shopping-list/clear', '/auth/me', '/auth/logout',
  ])
})

test('a silent account change cannot put an earlier profile on the first private page', async () => {
  for (const situation of ['waiting', 'resume', 'before retry', 'during retry']) {
    const storage = new Map()
    const { events, channel } = tab({ broadcast: true, storage })
    const { promise, resolve } = pendingProfile()
    const replies = situation.includes('retry') ? [networkError(), promise] : [promise]
    const { store, router, calls } = setupWithChannel(channel, ...replies)
    const original = router.push('/mypage')
    await setImmediate()
    let retry
    if (situation.includes('retry')) {
      assert.equal(store.retryPath, '/mypage')
      if (situation === 'during retry') {
        retry = router.push('/mypage')
        await setImmediate()
      }
    }
    tab({ storage }).channel.postMessage('session-changed')
    if (situation === 'resume') await events.focus()
    if (situation === 'before retry') retry = router.push('/mypage')
    resolve(member)
    await Promise.all([original, retry])
    await setImmediate()
    assertLocation(router, '/login')
    assert.equal(store.user, null)
    assert.equal(store.isLoading, false)
    assert.equal(store.retryPath, null)
    assert.equal(calls.length, situation === 'during retry' ? 2 : 1)
  }
})

test('fallback rejects data from an account switched after the preflight', async () => {
  for (const last of [member, { ...member, id: 43 }, 401, networkError()]) {
    const { channel } = tab({ blocked: true })
    const first = pendingProfile()
    const data = [{ id: 7, ingredientName: 'Test' }]
    const { store, router, api, calls } = setupWithChannel(
      channel,
      member,
      first.promise,
      data,
      last,
    )
    await router.push('/recipes')
    const request = api.get('/shopping-list')
    await setImmediate()
    first.resolve(member)
    if (last === member) {
      assert.deepEqual((await request).data, data)
    } else {
      await assert.rejects(request, { code: 'ERR_CANCELED' })
      await setImmediate()
      if (last instanceof Error) assert.equal(store.retryPath, '/recipes')
      else {
        assertLocation(router, '/login')
        assert.equal(store.user, null)
      }
    }
    assert.deepEqual(calls, ['/auth/me', '/auth/me', '/shopping-list', '/auth/me'])
  }
})

test('confirmed writes survive a separate failed profile check without starting another write', async () => {
  for (const first of ['write', 'profile']) {
    const { events, channel } = tab({ broadcast: true })
    const post = pendingProfile()
    const me = pendingProfile()
    const { store, router, api, calls } = setupWithChannel(
      channel,
      member,
      { token: 'dummy', headerName: 'X-CSRF-TOKEN', accountId: member.id },
      post.promise,
      me.promise,
      member,
    )
    await router.push('/recipes')
    const write = api.post('/shopping-list/add/8', null)
    await setImmediate()
    const check = events.focus()
    await setImmediate()
    if (first === 'write') {
      post.resolve('')
      await setImmediate()
    }
    me.resolve(networkError())
    await check
    if (first === 'profile') post.resolve('')
    assert.equal((await write).status, 200)
    assert.equal(store.retryPath, '/recipes')
    await assert.rejects(api.post('/shopping-list/add/9', null), { code: 'ERR_CANCELED' })
    await router.replace({ path: store.retryPath, force: true })
    assert.equal(store.retryPath, null)
    assert.equal(store.user.id, member.id)
    assert.deepEqual(calls, [
      '/auth/me',
      '/auth/csrf',
      '/shopping-list/add/8',
      '/auth/me',
      '/auth/me',
    ])
  }
})

test('confirmed writes cannot be credited to a different account during a tab check', async () => {
  const { events, channel } = tab({ broadcast: true })
  const post = pendingProfile(),
    me = pendingProfile()
  const { store, router, api } = setupWithChannel(
    channel,
    member,
    { token: 'dummy', headerName: 'X-CSRF-TOKEN', accountId: member.id },
    post.promise,
    me.promise,
  )
  await router.push('/recipes')
  const write = api.post('/shopping-list/add/8', null)
  await setImmediate()
  const check = events.focus()
  post.resolve('')
  await setImmediate()
  me.resolve({ ...member, id: 43 })
  await assert.rejects(write, { code: 'ERR_CANCELED' })
  await check
  await setImmediate()
  assertLocation(router, '/login')
  assert.equal(store.user, null)
})
