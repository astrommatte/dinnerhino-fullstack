import axios, { AxiosHeaders, CanceledError } from 'axios'
import { createCsrf } from './csrf.js'

const internalPath = /^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/

const authPaths = new Set([
  '/auth/me',
  '/auth/login',
  '/auth/logout',
  '/auth/csrf',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/verify-email',
  '/users/create',
])

function validateRequest(path, options) {
  if (typeof path !== 'string' || !internalPath.test(path)) {
    throw new TypeError('Ogiltig API-sökväg')
  }
  if (
    !options ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    Reflect.ownKeys(options).some((key) => key !== 'params' && key !== 'signal')
  ) {
    throw new TypeError('Endast params och signal är tillåtna')
  }
}

function waitForToken(tokenPromise, signal) {
  if (!signal) return tokenPromise

  // Avbryt bara det här anropets väntan. Den delade hämtningen kan fortfarande lyckas eller ge fel.
  let onAbort
  return new Promise((resolve, reject) => {
    onAbort = () => reject(new CanceledError())
    tokenPromise.then(resolve, reject)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }).finally(() => signal.removeEventListener('abort', onAbort))
}

export function createApi({ adapter, onUnauthorized } = {}) {
  const client = axios.create({
    baseURL: '/api',
    allowAbsoluteUrls: false,
    withCredentials: true,
    withXSRFToken: false,
    timeout: 60_000,
    adapter,
  })
  const csrf = createCsrf(client)
  let sessionVersion = 0
  let changingSession = false
  let sessionExpiredHandler
  let sessionCheck

  function setSessionExpiredHandler(handler) {
    sessionExpiredHandler = handler
  }

  function setSessionCheck(check) {
    sessionCheck = check
  }

  function clearSession() {
    sessionVersion++
    csrf.clear()
  }

  async function request(method, path, data, options = {}) {
    if (changingSession) throw new CanceledError()
    validateRequest(path, options)
    const { params, signal } = options
    if (signal?.aborted) throw new CanceledError()
    const config = { method, url: path, data, params, signal }
    const login = method === 'post' && path === '/auth/login'
    const logout = method === 'post' && path === '/auth/logout'
    const changesSession = login || logout
    const check = (!authPaths.has(path) || logout) && sessionCheck
    if (check) {
      const before = sessionVersion
      const valid = await check('start', { logout })
      if (!valid || changingSession || before !== sessionVersion || signal?.aborted) {
        throw new CanceledError()
      }
    }
    if (changesSession) {
      // Avvisa äldre anrop direkt, men låt sessionsbytet använda pågående CSRF-hämtning.
      changingSession = true
      sessionVersion++
    }

    const session = sessionVersion
    const tokenVersion = csrf.version
    let waitingForCsrf = method !== 'get'
    try {
      if (waitingForCsrf) {
        const stale = () =>
          signal?.aborted || session !== sessionVersion || tokenVersion !== csrf.version
        const { token, accountId } = await waitForToken(csrf.getToken(), signal).catch((error) => {
          // Efter ett lösenordsbyte kan Spring avsluta den gamla sessionen vid första GET.
          // Förnya bara hämtningen inför inloggning. Skicka aldrig om en skrivning.
          if (!login || error.response?.status !== 401 || stale()) throw error
          return waitForToken(csrf.getToken(), signal)
        })
        if (stale()) throw new CanceledError()
        if (check && !(await check('csrf', { logout, accountId }))) throw new CanceledError()
        if (stale()) throw new CanceledError()
        config.headers = { 'X-CSRF-TOKEN': token }
        waitingForCsrf = false
      }

      const response = await client.request(config)
      if (check && !(await check(method === 'get' ? 'read' : 'written', { logout }))) {
        throw new CanceledError()
      }
      if (session !== sessionVersion) throw new CanceledError()
      if (changesSession) clearSession()
      return response
    } catch (error) {
      // Ett sent fel får inte logga ut en ny session eller rensa en nyare token.
      if (session !== sessionVersion || (waitingForCsrf && signal?.aborted)) {
        throw new CanceledError()
      }
      const { status, headers } = error.response ?? {}
      if (status === 401) {
        clearSession()
        // Utgå från det ursprungliga anropet även om felet kom vid CSRF-hämtningen.
        if (!authPaths.has(path)) sessionExpiredHandler?.()
        if (!login || waitingForCsrf) onUnauthorized?.(error)
      } else if (
        status === 403 &&
        tokenVersion === csrf.version &&
        AxiosHeaders.from(headers).get('X-Error-Code') === 'CSRF_INVALID'
      ) {
        csrf.clear()
      }
      throw error
    } finally {
      if (changesSession) changingSession = false
    }
  }

  return {
    get: (path, options) => request('get', path, undefined, options),
    delete: (path, options) => request('delete', path, undefined, options),
    post: (path, data, options) => request('post', path, data, options),
    put: (path, data, options) => request('put', path, data, options),
    patch: (path, data, options) => request('patch', path, data, options),
    clearSession,
    setSessionExpiredHandler,
    setSessionCheck,
  }
}

export default createApi()
