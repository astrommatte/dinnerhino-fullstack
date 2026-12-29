export function createCsrf(client) {
  let version = 0
  let tokenPromise

  async function fetchToken() {
    // Alla väntar på samma hämtning, oberoende av enskilda anrops AbortSignal.
    const { data } = await client.get('/auth/csrf')
    if (
      data?.headerName !== 'X-CSRF-TOKEN' ||
      typeof data.token !== 'string' ||
      !data.token.trim()
    ) {
      throw new Error('Ogiltigt CSRF-svar')
    }
    // Även en cachad token ska jämföras med kontot som hämtade den.
    return { token: data.token, accountId: data.accountId }
  }

  return {
    get version() {
      return version
    },
    getToken() {
      if (!tokenPromise) {
        const current = version
        tokenPromise = fetchToken().catch((error) => {
          if (current === version) tokenPromise = undefined
          throw error
        })
      }
      return tokenPromise
    },
    clear() {
      version++
      tokenPromise = undefined
    },
  }
}
