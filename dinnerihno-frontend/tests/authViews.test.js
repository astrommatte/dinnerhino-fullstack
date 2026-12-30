import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { AxiosError } from 'axios'
import { createPinia } from 'pinia'
import { reactive } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { installAuthGuard } from '../src/router/authGuard.js'
import { createApi } from '../src/services/api.js'
import { createAuthService } from '../src/services/authService.js'
import { createAuthStore } from '../src/stores/useAuthStore.js'
import { view } from './helpers/view.js'
import { isValidNewPassword } from '../src/services/passwordPolicy.js'

test('the app hides protected content immediately when the session or admin role expires', () => {
  const authStore = reactive({ isLoggedIn: true, isAdmin: true })
  const route = reactive({ matched: [{}], meta: { requiresAdmin: true } })
  const { state } = view('App.vue', 'canShowView', { route, authStore })
  assert.equal(state.canShowView, true)
  authStore.isAdmin = false
  assert.equal(state.canShowView, false)
  route.meta = { requiresAuth: true }
  assert.equal(state.canShowView, true)
  authStore.isLoggedIn = false
  assert.equal(state.canShowView, false)
})

test('the app retries the original destination after a failed first session check', async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/recipes', name: 'recipes', component: {} }],
  })
  const target = '/recipes?filter=all#top'
  const authStore = reactive({ retryPath: target, isLoading: false })
  const route = router.currentRoute.value
  const { state, props } = view('App.vue', 'starting, canShowView, retrySession', {
    route,
    router,
    authStore,
  })
  assert.equal(state.starting, false)
  assert.equal(state.canShowView, false)
  const click = props('Button').find((prop) => prop.name === 'on' && prop.arg.content === 'click')
  assert.equal(click.exp.content, 'retrySession')
  await state.retrySession()
  assert.equal(router.currentRoute.value.fullPath, target)
})

test('only registration applies the new password requirements on the login screen', () => {
  const { state } = view('views/LoginView.vue', 'password, passwordInvalid, toggleMode', {
    isValidNewPassword,
  })
  state.password = 'legacy'
  assert.equal(state.passwordInvalid, false)
  state.toggleMode()
  state.password = 'legacy'
  assert.equal(state.passwordInvalid, true)
  state.password = 'Åbcdefghi!'
  assert.equal(state.passwordInvalid, false)
})

test('an admin cannot submit a weak password and can still leave it unchanged', () => {
  const events = []
  const { state } = view('components/UserForm.vue', 'user, passwordInvalid, save', {
    isValidNewPassword,
    defineProps: () => ({ modelValue: true, userData: member }),
    defineEmits: () => (...args) => events.push(args),
  })
  for (const invalid of ['too short', 'Abcdefghij', 'abcdefghi!']) {
    state.user.password = invalid
    state.save()
    assert.equal(state.passwordInvalid, true)
    assert.deepEqual(events, [])
  }
  state.user.password = ''
  state.save()
  assert.equal(events[0][0], 'save')
  assert.equal(events[0][1].password, '')
})

test('switching either way clears the password and changes the Password key', () => {
  const { state, props } = view('views/LoginView.vue', 'password, isRegistering, toggleMode')
  const key = props('Password').find((prop) => prop.name === 'bind' && prop.arg?.content === 'key')
  assert.ok(key, 'Password must be keyed by form mode')
  const currentKey = () => runInNewContext(key.exp.content, { ...state })

  for (const registering of [true, false]) {
    const previousKey = currentKey()
    state.password = 'test-input'
    state.toggleMode()
    assert.equal(state.isRegistering, registering)
    assert.equal(state.password, '')
    assert.notEqual(currentKey(), previousKey)
  }
})

const member = {
  id: 42,
  username: 'member',
  firstName: 'Test',
  lastName: 'Member',
  active: true,
  role: 'USER',
}
const offline = () => new AxiosError('offline', AxiosError.ERR_NETWORK)
const csrf = (accountId) => ({
  data: { headerName: 'X-CSRF-TOKEN', token: 'test-token', accountId },
})

function setup(...replies) {
  const calls = []
  const api = createApi({
    async adapter(config) {
      calls.push(config.method + ' ' + config.url)
      const reply = replies.shift()
      if (reply instanceof Error) throw reply
      const response = { config, headers: {}, status: 200, ...reply }
      if (response.status >= 400) {
        throw new AxiosError('HTTP error', AxiosError.ERR_BAD_REQUEST, config, {}, response)
      }
      return response
    },
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/login', name: 'login', component: {}, meta: { guestOnly: true } },
      { path: '/recipes', name: 'recipes', component: {}, meta: { requiresAuth: true } },
    ],
  })
  let resume
  const channel = {
    addEventListener() {},
    postMessage() {},
    onResume(check) {
      resume = check
    },
  }
  const authService = createAuthService(api, channel)
  const authStore = createAuthStore(authService, { removeItem() {} })(createPinia())
  installAuthGuard(router, authStore, api, channel)
  const errors = []
  const successes = []
  const info = []
  const useToaster = () => ({
    showErrorToast: (message) => errors.push(message),
    showSuccessToast: (message) => successes.push(message),
    showInfoToast: (message) => info.push(message),
  })
  return { router, authService, authStore, useToaster, calls, errors, successes, info, resume }
}

async function pendingLogin(firstProfile, ...replies) {
  const context = setup(
    { status: 401 },
    csrf(null),
    { headers: { 'x-account-id': String(member.id) } },
    firstProfile,
    ...replies,
  )
  const { router, authStore, calls, successes } = context
  await router.push('/login')
  const { state, props } = view(
    'views/LoginView.vue',
    'handleSubmit, retryLogin, handleLogout, username, password, submitting',
    context,
  )
  state.username = member.username
  state.password = 'test-password'
  await state.handleSubmit()
  assert.deepEqual(calls, ['get /auth/me', 'get /auth/csrf', 'post /auth/login', 'get /auth/me'])
  assert.equal(router.currentRoute.value.path, '/login')
  assert.equal(authStore.pendingLoginId, member.id)
  assert.equal(authStore.isLoggedIn, false)
  assert.equal(authStore.isLoading, false)
  assert.equal(state.password, '')
  assert.equal(state.submitting, false)
  assert.deepEqual(successes, [])
  const condition = props('section').find((prop) => prop.name === 'if').exp.content
  const recovering = () => Boolean(runInNewContext(condition, { authStore }))
  assert.equal(recovering(), true)
  assert.ok(props('form').some((prop) => prop.name === 'else'))
  assert.equal(props('Button').find((prop) => prop.name === 'on').exp.content, 'retryLogin')
  const login = readFileSync(new URL('../src/views/LoginView.vue', import.meta.url), 'utf8')
  const recovery = login.split('</section>')[0]
  assert.match(recovery, /fortfarande vara inloggad/i)
  assert.match(recovery, /<Button\b[^>]*label="Försök igen"[^>]*@click="retryLogin"/)
  assert.match(recovery, /<Button\b[^>]*label="Logga ut"[^>]*@click="handleLogout"/)
  calls.length = 0
  return { ...context, state, recovering }
}

test('an invalid HTTP 200 profile after login keeps both recovery actions available', async () => {
  const invalid = { status: 200, data: { ...member, role: 'UNKNOWN' } }
  const { state, authStore, calls } = await pendingLogin(invalid, { data: member })
  await state.retryLogin()
  assert.deepEqual(calls, ['get /auth/me'])
  assert.equal(authStore.user.id, member.id)
})

test('a failed profile check can be retried without resubmitting credentials', async () => {
  const { authStore, router, state, recovering, calls, successes } = await pendingLogin(
    offline(),
    offline(),
    { data: member },
  )
  await state.retryLogin()
  assert.equal(recovering(), true)
  assert.equal(authStore.isLoggedIn, false)
  await state.retryLogin()
  assert.deepEqual(calls, ['get /auth/me', 'get /auth/me'])
  assert.equal(recovering(), false)
  assert.equal(authStore.user.id, member.id)
  assert.equal(router.currentRoute.value.path, '/recipes')
  assert.equal(successes.length, 1)
})

test('an expired or switched session returns to the login form', async () => {
  for (const reply of [{ status: 401 }, { data: { ...member, id: 43 } }]) {
    const { state, router, authStore, calls, successes } = await pendingLogin(offline(), reply)
    await state.retryLogin()
    assert.deepEqual(calls, ['get /auth/me'])
    assert.equal(authStore.pendingLoginId, null)
    assert.equal(authStore.user, null)
    assert.equal(router.currentRoute.value.path, '/login')
    assert.deepEqual(successes, [])
  }
})

test('a pending login can be ended without a profile, only for the same account', async () => {
  for (const accountId of [member.id, 43]) {
    const { state, authStore, calls, errors, info } = await pendingLogin(offline(), csrf(accountId), {
      status: 204,
    })
    errors.length = 0
    await state.handleLogout()
    if (accountId === member.id) {
      assert.deepEqual(calls, ['get /auth/csrf', 'post /auth/logout'])
      assert.match(info[0], /utloggad/i)
      assert.deepEqual(errors, [])
    } else {
      assert.deepEqual(calls, ['get /auth/csrf'])
      assert.match(errors[0], /utloggningen/i)
      assert.deepEqual(info, [])
    }
    assert.equal(authStore.pendingLoginId, null)
    assert.equal(authStore.user, null)
  }
})

test('an unconfirmed logout preserves recovery and a later profile retry', async () => {
  const { state, authStore, calls, info } = await pendingLogin(
    offline(),
    csrf(member.id),
    offline(),
    { data: member },
  )
  await state.handleLogout()
  assert.deepEqual(info, [])
  assert.equal(authStore.pendingLoginId, member.id)
  await state.retryLogin()
  assert.deepEqual(calls, ['get /auth/csrf', 'post /auth/logout', 'get /auth/me'])
  assert.equal(authStore.user.id, member.id)
})

test('a failed tab check explains recovery and prevents a silent logout failure', async () => {
  const context = setup({ data: member }, offline(), { data: member }, csrf(member.id), {
    status: 204,
  })
  const { router, authStore, resume, calls, errors } = context
  await router.push('/recipes')
  const route = router.currentRoute.value
  const { state, props } = view('App.vue', 'retrySession', { ...context, route })
  const navbar = view('components/Navbar.vue', 'handleLogout', context).state
  const condition = props('Navbar').find((prop) => prop.name === 'if').exp.content
  const visible = () => Boolean(runInNewContext(condition, { authStore, route }))
  assert.equal(visible(), true)
  await resume()
  assert.equal(authStore.retryPath, '/recipes')
  assert.equal(visible(), false)
  const app = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  assert.match(app, /kontrollera sessionen igen innan du loggar ut/i)
  // An already dispatched click may still reach the old handler while the menu is hidden.
  await navbar.handleLogout()
  assert.match(errors[0], /kontrollera sessionen/i)
  assert.deepEqual(calls, ['get /auth/me', 'get /auth/me'])
  await state.retrySession()
  assert.equal(authStore.retryPath, null)
  assert.equal(visible(), true)
  await navbar.handleLogout()
  assert.deepEqual(calls.slice(2), ['get /auth/me', 'get /auth/csrf', 'post /auth/logout'])
  assert.equal(router.currentRoute.value.path, '/login')
  assert.equal(authStore.user, null)
})
