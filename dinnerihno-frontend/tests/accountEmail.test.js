import assert from 'node:assert/strict'
import test from 'node:test'
import { createApi } from '../src/services/api.js'
import { createAuthService } from '../src/services/authService.js'
import { isValidNewPassword, passwordHint } from '../src/services/passwordPolicy.js'
import {
  createAccountEmail,
  captureAccountLink,
  takeAccountLink,
  emailError,
} from '../src/services/accountEmail.js'
import { view } from './helpers/view.js'

const token = 'a'.repeat(43)
const password = 'Åbcdefghi!'

test('email link fragments are removed before routing and consumed only once', () => {
  for (const purpose of ['reset', 'verify', 'other']) {
    const replacements = []
    captureAccountLink({
      location: { pathname: '/account-link', hash: '#' + purpose + '=' + token },
      history: { replaceState: (...args) => replacements.push(args) },
    })
    assert.deepEqual(replacements, [[null, '', '/account-link']])
    assert.deepEqual(takeAccountLink(), purpose === 'other' ? undefined : { purpose, token })
    assert.equal(takeAccountLink(), undefined)
  }
})

test('anonymous writes include CSRF and only profile calls require a checked session', async () => {
  const calls = []
  const checks = []
  const api = createApi({
    async adapter(config) {
      if (config.url === '/auth/csrf') {
        return { status: 200, data: { token: 'csrf', headerName: 'X-CSRF-TOKEN' } }
      }
      assert.equal(config.headers.get('X-CSRF-TOKEN'), 'csrf')
      calls.push([config.url, JSON.parse(config.data)])
      return {
        status: ['/auth/forgot-password', '/users/my-page/email'].includes(config.url) ? 202 : 204,
      }
    },
  })
  api.setSessionCheck((phase) => {
    checks.push(phase)
    return true
  })
  const service = createAccountEmail(api)
  await service.forgot('  member@example.org ')
  await service.complete({ purpose: 'verify', token }, 'legacy')
  await service.complete({ purpose: 'reset', token }, password)
  assert.deepEqual(checks, [])
  await service.change(' next@example.org ', 'legacy')
  assert.deepEqual(checks, ['start', 'csrf', 'written'])
  assert.deepEqual(calls, [
    ['/auth/forgot-password', { email: 'member@example.org' }],
    ['/auth/verify-email', { token, password: 'legacy' }],
    ['/auth/reset-password', { token, password }],
    ['/users/my-page/email', { email: 'next@example.org', password: 'legacy' }],
  ])
})

test('missing email, weak passwords and malformed links never reach the API', async () => {
  let calls = 0
  const client = {
    post: () => {
      calls++
    },
  }
  const service = createAccountEmail(client)
  await assert.rejects(
    createAuthService(client).register({
      username: 'test',
      firstName: 'Test',
      lastName: 'User',
      password,
    }),
    { code: 'INVALID_INPUT' },
  )
  for (const invalid of ['short', 'abcdefghi!', 'Abcdefghij']) {
    await assert.rejects(service.complete({ purpose: 'reset', token }, invalid), { code: 'INVALID' })
  }
  await assert.rejects(service.complete({ purpose: 'verify', token: 'bad' }, password), {
    code: 'INVALID',
  })
  assert.equal(calls, 0)
})

test('errors exclude credentials, token and transport details', async () => {
  const service = createAccountEmail({
    async post() {
      throw { config: { password, token }, response: { status: 429 } }
    },
  })
  await assert.rejects(service.complete({ token, purpose: 'reset' }, password), (error) => {
    assert.equal(error.code, 'LIMITED')
    assert.deepEqual(Object.keys(error), ['code'])
    assert.match(emailError(error), /15 minuter/)
    return true
  })
})

test('reset requires matching passwords and clears both fields after one submission', async () => {
  let calls = 0
  const { state } = view(
    'views/AccountLinkView.vue',
    'password, passwordInvalid, confirmation, submit, error, message',
    {
      route: { name: 'account-link' },
      takeAccountLink: () => ({ token, purpose: 'reset' }),
      accountEmail: {
        async complete() {
          calls++
        },
      },
      isValidNewPassword,
    },
  )
  for (const [invalid, hint] of [
    ['abcdefghi!', 'Minst 10 tecken, en stor bokstav och ett specialtecken.'],
    ['A!a' + 'å'.repeat(35), 'Lösenordet är för långt. Välj ett kortare lösenord.'],
  ]) {
    state.password = invalid
    state.confirmation = invalid
    assert.equal(state.passwordInvalid, true)
    assert.equal(passwordHint(state.password), hint)
    await state.submit()
    assert.equal(state.error, '')
    assert.equal(calls, 0)
  }
  state.password = password
  assert.equal(state.passwordInvalid, false)
  await state.submit()
  assert.match(state.error, /stämmer inte/)
  assert.equal(calls, 0)
  state.confirmation = password
  await Promise.all([state.submit(), state.submit()])
  assert.equal(calls, 1)
  assert.equal(state.password, '')
  assert.equal(state.confirmation, '')
  assert.match(state.message, /ändrat/)
})

test('the profile discards an address loaded after an account switch', async () => {
  let current = true
  const { state } = view('components/AccountEmailForm.vue', 'addresses, load', {
    onMounted() {},
    useSessionScope: () => ({ isCurrent: () => current }),
    accountEmail: {
      async addresses() {
        current = false
        return { email: 'other@example.org' }
      },
    },
  })
  await state.load()
  assert.equal(state.addresses, null)
})
