import { onScopeDispose, watch } from 'vue'
import { useAuthStore } from './useAuthStore.js'

// Läsningar hör till vyn. En bekräftad skrivning kan även beröra andra vyer i samma session.
export function useSessionScope() {
  const auth = useAuthStore()
  const version = auth.sessionVersion
  const controller = new AbortController()
  const { signal } = controller
  const abort = () => controller.abort()
  watch(() => auth.sessionVersion, abort, { flush: 'sync' })
  onScopeDispose(abort)

  const sameSession = () => auth.isLoggedIn && version === auth.sessionVersion
  return { signal, sameSession, isCurrent: () => !signal.aborted && sameSession() }
}
