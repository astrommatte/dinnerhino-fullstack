import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import authService, { authError, userProfile } from '../services/authService.js'

function removeLegacyAuth(storage) {
  for (const key of ['auth', 'currentUser']) {
    try {
      const target = storage ?? globalThis.localStorage
      target?.removeItem(key)
    } catch {
      // Webbläsaren kan blockera åtkomst till localStorage.
    }
  }
}

export function createAuthStore(service = authService, storage) {
  return defineStore('auth', () => {
    removeLegacyAuth(storage)

    const user = ref(null)
    const pendingLoginId = ref(null)
    const retryPath = ref(null)
    const isInitialized = ref(false)
    const isLoading = ref(false)
    const isLoggedIn = computed(() => user.value !== null)
    const isAdmin = computed(() => user.value?.role === 'ADMIN')
    const sessionVersion = ref(0)
    const checkingTab = ref(false)
    // Även /auth/me kan byta konto eller roll utan ett lokalt inloggningsanrop.
    watch(
      [() => user.value?.id, () => user.value?.role],
      (_, [previousId]) => {
        checkingTab.value = false
        sessionVersion.value++
        if (previousId) service.clearSession()
      },
      { flush: 'sync' },
    )

    let restoring = null
    let loggingOut = false

    function stopRestore() {
      restoring = null
      isLoading.value = loggingOut
    }

    function invalidateSession() {
      stopRestore()
      user.value = null
      pendingLoginId.value = null
      retryPath.value = null
      isInitialized.value = true
    }

    function setUser(profile) {
      if (loggingOut || !user.value || profile?.id !== user.value.id) return
      const { username, firstName, lastName } = profile
      const updated = userProfile({ ...user.value, username, firstName, lastName })
      stopRestore()
      user.value = updated
    }

    function applyUserUpdate(profile, passwordChanged) {
      if (!user.value || user.value.id !== profile.id) return false
      if (profile.username !== user.value.username || passwordChanged || !profile.active) {
        invalidateSession()
        service.notifySessionChange()
        return true
      }
      setUser(profile)
      return false
    }

    async function readSession() {
      try {
        return userProfile(await service.me())
      } catch (error) {
        if (error?.code === 'UNAUTHORIZED') return null
        throw authError(error?.code)
      }
    }

    function restoreSession() {
      if (loggingOut) return Promise.reject(authError('ERR_CANCELED'))
      if (restoring) return restoring

      isLoading.value = true
      const pending = readSession()
        .then((profile) => {
          // En senare utloggning eller profiländring har företräde framför ett äldre svar.
          if (restoring !== pending) return null
          // Cookien kan ha bytts i en annan flik efter att inloggningen godkändes.
          if (profile && pendingLoginId.value !== null && profile.id !== pendingLoginId.value) {
            service.clearSession()
            invalidateSession()
            return null
          }
          pendingLoginId.value = null
          user.value = profile
          isInitialized.value = true
          return user.value
        })
        .finally(() => {
          if (restoring === pending) stopRestore()
        })
      restoring = pending
      return pending
    }

    async function logout() {
      if (loggingOut) throw authError('ERR_CANCELED')
      loggingOut = true
      stopRestore()
      try {
        await service.logout()
        invalidateSession()
        return true
      } catch (error) {
        if (error?.code !== 'UNAUTHORIZED') throw authError(error?.code)
        invalidateSession()
        return false
      } finally {
        loggingOut = false
        isLoading.value = false
      }
    }

    return {
      user,
      pendingLoginId,
      retryPath,
      sessionVersion,
      checkingTab,
      applyUserUpdate,
      isLoggedIn,
      isAdmin,
      isLoading,
      isInitialized,
      restoreSession,
      setUser,
      invalidateSession,
      logout,
    }
  })
}

export const useAuthStore = createAuthStore()
