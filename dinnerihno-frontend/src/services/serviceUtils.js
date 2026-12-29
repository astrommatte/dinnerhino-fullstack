import { AxiosHeaders } from 'axios'

export function isId(value) {
  return Number.isSafeInteger(value) && value > 0
}

export function isText(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function serviceError(code) {
  return Object.assign(new Error(code), { code })
}

export function requireInput(valid) {
  if (!valid) throw serviceError('INVALID_INPUT')
}

export function requireResponse(valid) {
  if (!valid) throw serviceError('UNEXPECTED')
}

export function requireEmpty(data) {
  requireResponse(data == null || data === '')
}

// Axios-fel kan innehålla lösenord, filer och CSRF-token. Lämna bara vidare kända felkoder.
function requestError(error) {
  if (error?.code === 'ERR_CANCELED') return serviceError('ERR_CANCELED')
  const response = error?.response
  if (!response) {
    const network =
      error?.request || ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(error?.code)
    return serviceError(network ? 'NETWORK' : 'UNEXPECTED')
  }

  switch (response.status) {
    case 400:
      return serviceError('INVALID_INPUT')
    case 401:
      return serviceError('UNAUTHORIZED')
    case 403: {
      const code = AxiosHeaders.from(response.headers).get('X-Error-Code')
      return serviceError(code === 'CSRF_INVALID' ? 'CSRF_INVALID' : 'FORBIDDEN')
    }
    case 404:
      return serviceError('NOT_FOUND')
    case 409:
      return serviceError('CONFLICT')
    default:
      return serviceError('UNEXPECTED')
  }
}

export async function request(send, expectedStatus = 200) {
  let response
  try {
    response = await send()
  } catch (error) {
    throw requestError(error)
  }
  if (response?.status !== expectedStatus) throw requestError({ response })
  if (expectedStatus === 204) return requireEmpty(response.data)
  return response.data
}
