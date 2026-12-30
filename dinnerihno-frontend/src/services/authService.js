import { AxiosHeaders } from 'axios'
import api from './api.js'
import { isValidNewPassword } from './passwordPolicy.js'
import { sessionChannel } from './sessionChannel.js'

const errorCodes = new Set([
  'INVALID_CREDENTIALS',
  'UNAUTHORIZED',
  'REGISTRATION_DISABLED',
  'EMAIL_LIMITED',
  'USERNAME_TAKEN',
  'INVALID_INPUT',
  'CSRF_INVALID',
  'NETWORK',
  'ERR_CANCELED',
  'UNEXPECTED',
])

// Axios-fel kan innehålla formulärdata. Skicka bara kända felkoder vidare.
export function authError(code) {
  const safeCode = errorCodes.has(code) ? code : 'UNEXPECTED'
  return Object.assign(new Error(safeCode), { code: safeCode })
}

function requestError(error, path) {
  const { status, headers, config } = error?.response ?? {}
  const url = error?.config?.url ?? config?.url ?? path
  if (error?.code === 'ERR_CANCELED') return authError('ERR_CANCELED')
  if (status === 401) {
    return authError(url === '/auth/login' ? 'INVALID_CREDENTIALS' : 'UNAUTHORIZED')
  }
  if (status === 403) {
    if (AxiosHeaders.from(headers).get('X-Error-Code') === 'CSRF_INVALID') {
      return authError('CSRF_INVALID')
    }
    if (url === '/users/create') return authError('REGISTRATION_DISABLED')
  }
  if (status === 429 && url === '/users/create') return authError('EMAIL_LIMITED')
  if (status === 400) return authError('INVALID_INPUT')
  if (status === 409) return authError('USERNAME_TAKEN')
  if (
    !error?.response &&
    (error?.request || ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(error?.code))
  ) {
    return authError('NETWORK')
  }
  return authError('UNEXPECTED')
}

function hasName(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function credentials(input) {
  if (!hasName(input?.username) || typeof input.password !== 'string' || !input.password) {
    throw authError('INVALID_INPUT')
  }
  return { username: input.username.trim(), password: input.password }
}

export function userProfile(data) {
  const { id, username, role, active, firstName, lastName } = data ?? {}
  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    ![username, firstName, lastName].every(hasName) ||
    !['ADMIN', 'USER'].includes(role) ||
    active !== true
  ) {
    throw authError('UNEXPECTED')
  }
  return { id, username, role, active, firstName, lastName }
}

export function createAuthService(client = api, channel) {
  function notifySessionChange() {
    // Andra flikar delar sessionscookien. Skicka inga användaruppgifter.
    try {
      channel?.postMessage('session-changed')
    } catch {
      // En stängd kanal ändrar inte resultatet från servern.
    }
  }

  function checkProfileOwner() {
    if (!channel?.hasChanged?.()) return
    client.clearSession?.()
    throw authError('UNAUTHORIZED')
  }

  async function request(path, data, expectedStatus = 200) {
    let response
    try {
      response = path === '/auth/me' ? await client.get(path) : await client.post(path, data)
    } catch (error) {
      throw requestError(error, path)
    }
    if (response?.status !== expectedStatus) throw requestError({ response }, path)
    return response
  }

  return {
    clearSession: () => client.clearSession?.(),
    notifySessionChange,
    async login(input) {
      const response = await request('/auth/login', new URLSearchParams(credentials(input)))
      notifySessionChange()
      const id = Number(AxiosHeaders.from(response.headers).get('X-Account-Id'))
      if (!Number.isSafeInteger(id) || id < 1) throw authError('UNEXPECTED')
      return id
    },
    async register(input) {
      if (!hasName(input?.firstName) || !hasName(input?.lastName) || !hasName(input?.email)) {
        throw authError('INVALID_INPUT')
      }
      const { username, password } = credentials(input)
      if (!isValidNewPassword(password)) throw authError('INVALID_INPUT')
      const { data: created } = await request('/users/create', {
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        email: input.email.trim(),
        username,
        password,
      })
      if (
        !Number.isSafeInteger(created?.id) ||
        created.id < 1 ||
        created.username !== username ||
        created.active !== false ||
        created.role !== 'USER'
      ) {
        throw authError('UNEXPECTED')
      }
    },
    async me() {
      // Kontot kan ha bytts i en annan flik innan det första profilsvaret når Pinia.
      checkProfileOwner()
      const { data } = await request('/auth/me')
      checkProfileOwner()
      return userProfile(data)
    },
    async logout() {
      await request('/auth/logout', undefined, 204)
      notifySessionChange()
    },
  }
}

export default createAuthService(api, sessionChannel)
