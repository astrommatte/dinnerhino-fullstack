import api from './api.js'
import { isValidNewPassword } from './passwordPolicy.js'

let pendingLink

export function captureAccountLink(host) {
  pendingLink = undefined
  if (host.location.pathname !== '/account-link' || !host.location.hash) return
  const match = /^#(reset|verify)=([A-Za-z0-9_-]{43})$/.exec(host.location.hash)
  host.history.replaceState(null, '', '/account-link')
  if (match) pendingLink = { purpose: match[1], token: match[2] }
}

export function takeAccountLink() {
  const link = pendingLink
  pendingLink = undefined
  return link
}

export function emailError(error) {
  switch (error?.code) {
    case 'INVALID':
      return 'Kontrollera uppgifterna. Om länken har gått ut eller redan använts behöver du en ny.'
    case 'LIMITED':
      return 'För många försök. Vänta 15 minuter och försök igen.'
    case 'UNAVAILABLE':
      return 'Mejltjänsten är inte tillgänglig. Kontakta administratören.'
    default:
      return 'Det gick inte att slutföra begäran. Försök igen.'
  }
}

function failure(status) {
  const code = { 400: 'INVALID', 429: 'LIMITED', 503: 'UNAVAILABLE' }[status] ?? 'FAILED'
  return Object.assign(new Error(code), { code })
}

export function createAccountEmail(client = api) {
  async function request(path, data, status, signal) {
    let result
    try {
      result = data ? await client.post(path, data) : await client.get(path, { signal })
    } catch (error) {
      // Axios-felet kan innehålla lösenord och engångskod.
      throw failure(error.response?.status)
    }
    if (result?.status !== status) throw failure(result?.status)
    return result.data
  }

  return {
    async addresses(signal) {
      const data = await request('/users/my-page/email', null, 200, signal)
      if (
        !data ||
        ![data.email, data.pendingEmail].every(
          (value) => value === null || typeof value === 'string',
        )
      )
        throw failure()
      return { email: data.email, pendingEmail: data.pendingEmail }
    },
    change(email, password) {
      return request('/users/my-page/email', { email: email.trim(), password }, 202)
    },
    forgot(email) {
      return request('/auth/forgot-password', { email: email.trim() }, 202)
    },
    async complete(link, password) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(link?.token) || !password) throw failure(400)
      if (link.purpose === 'verify') {
        return request('/auth/verify-email', { token: link.token, password }, 204)
      }
      if (link.purpose !== 'reset' || !isValidNewPassword(password)) throw failure(400)
      await request('/auth/reset-password', { token: link.token, password }, 204)
      client.clearSession()
    },
  }
}

export default createAccountEmail()
