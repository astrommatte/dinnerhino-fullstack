import { isNavigationFailure, NavigationFailureType } from 'vue-router'

function createAuthGuard(router, authStore, channel) {
  const history = router.options.history
  let movement = null
  let latest
  const followsCheck = (to) => to.redirectedFrom && to.redirectedFrom === latest?.checkedFrom

  // Adressen ändras redan vid Bakåt/Framåt. Summera stegen fram till ett slutligt beslut.
  history.listen((to, from, { delta }) => {
    movement = {
      to,
      start: movement?.start ?? from,
      delta: (movement?.delta ?? 0) + delta,
      multiple: movement !== null,
    }
  })

  function finishHistory(undo) {
    const pending = movement
    movement = null
    if (undo && pending?.delta && history.location !== pending.start) {
      history.go(-pending.delta, false)
    }
  }

  router.afterEach((to, from, failure) => {
    const duplicate = isNavigationFailure(failure, NavigationFailureType.duplicated)
    // Ett klick på den öppna sidan kör inte beforeEach. Invänta eventuell kontroll av rollen.
    if (duplicate && !followsCheck(to)) {
      if (latest) latest.target = from
      else finishHistory(true)
      return
    }
    if (!latest || latest.movement !== movement || (!duplicate && latest.to !== to)) return
    const cancelled = isNavigationFailure(failure, NavigationFailureType.cancelled)
    if (cancelled && latest.target === latest.to) return

    // Behåll felvyn tills det kontrollerade målet (eller dess omdirigering) har bekräftats.
    if (latest.checkedFrom && (!failure || duplicate)) authStore.retryPath = null
    // Vue Router återställer själv ett avvisat historiksteg, men inte ett som ersatts av en länk.
    const autoUndo = latest.pop && isNavigationFailure(failure, NavigationFailureType.aborted)
    latest = null
    finishHistory(failure && !autoUndo)
  })

  return async (to) => {
    const redirected = followsCheck(to)
    const pop = movement?.to === to.fullPath && latest?.movement !== movement
    const overlappingPops = pop && movement.multiple
    const visit = { to, target: to, pop, movement }
    latest = visit

    function failedCheck(interrupted) {
      // Låt Vue Router själv markera ersatta besök som avbrutna utan att flytta historiken.
      if (visit !== latest || visit.target !== to) return true
      if (!interrupted || overlappingPops) authStore.retryPath = to.fullPath
      // Vid flera historiksteg skulle false bara återställa det sista. Visa felvyn på måladressen.
      return overlappingPops
    }

    // En mejllänk får öppnas både med och utan en aktiv session.
    if (to.meta.publicLink && !to.meta.requiresAuth && !to.meta.requiresAdmin) return true

    if (channel?.hasChanged?.()) {
      authStore.invalidateSession()
      if (!to.meta.guestOnly) return { name: 'login', replace: true }
    }

    // Låt inloggningsvyn slutföra eller avsluta en ännu obekräftad inloggning.
    if (authStore.pendingLoginId) {
      return to.name === 'login' || { name: 'login', replace: true }
    }

    // Dela en pågående kontroll även om nästa vy inte kräver admin.
    if (
      !authStore.isInitialized ||
      to.meta.requiresAdmin ||
      (authStore.isLoading && (authStore.isLoggedIn || !to.meta.guestOnly)) ||
      (authStore.retryPath && !redirected)
    ) {
      try {
        const profile = await authStore.restoreSession()
        if (visit !== latest) return true
        // Ett avbrutet profilsvar får inte ge åtkomst med en tidigare adminroll.
        if (!profile && authStore.isLoggedIn) return failedCheck(true)
      } catch (error) {
        return failedCheck(error?.code === 'ERR_CANCELED' && authStore.isInitialized)
      }
    }

    visit.checkedFrom = to.redirectedFrom ?? to
    const { guestOnly, requiresAdmin, requiresAuth } = visit.target.meta
    // Endast uttryckliga gästsidor är öppna utan en verifierad session.
    if (guestOnly && !requiresAuth && !requiresAdmin) {
      return authStore.isLoggedIn ? { name: 'recipes', replace: true } : true
    }
    if (!authStore.isLoggedIn) return { name: 'login', replace: true }
    if (requiresAdmin && !authStore.isAdmin) return { name: 'recipes', replace: true }
    return true
  }
}

export function installAuthGuard(router, authStore, api, channel) {
  router.beforeEach(createAuthGuard(router, authStore, channel))

  async function expireSession() {
    if (!authStore.isLoggedIn) api.clearSession()
    authStore.invalidateSession()
    const previous = router.currentRoute.value
    if (previous.meta.guestOnly || previous.meta.publicLink) return
    try {
      const failure = await router.replace({ name: 'login' })
      if (!failure) return
    } catch {
      // Visa samma möjlighet till nytt försök om navigeringen misslyckades.
    }
    if (!authStore.isLoggedIn && router.currentRoute.value === previous) {
      authStore.retryPath = '/login'
    }
  }

  api.setSessionExpiredHandler(() => {
    if (authStore.isLoggedIn) return expireSession()
  })
  channel?.addEventListener('message', ({ data }) => {
    // Även den första navigeringen kan avbrytas innan något konto har lästs in.
    if (data === 'session-changed') return expireSession()
  })

  let pending
  function verifyTab() {
    const version = authStore.sessionVersion
    if (pending?.version === version) return pending.result
    authStore.checkingTab = true
    const result = api
      .get('/auth/me')
      .then(({ data }) => {
        if (version !== authStore.sessionVersion) return false
        const local = authStore.user
        if (
          data?.active === true &&
          data.id === local.id &&
          data.role === local.role &&
          data.username === local.username &&
          !channel.hasChanged?.()
        )
          return true
        expireSession()
        return false
      })
      .catch((error) => {
        if (version !== authStore.sessionVersion) return false
        if (error.response?.status === 401) expireSession()
        else if (error.code !== 'ERR_CANCELED') {
          authStore.retryPath = router.currentRoute.value.fullPath
        }
        return false
      })
      .finally(() => {
        if (pending?.result === result) {
          authStore.checkingTab = false
          pending = null
        }
      })
    pending = { version, result }
    return result
  }

  async function checkSession(phase, { logout, accountId }) {
    // Ett bekräftat inloggningssvar räcker bara för att avsluta just det kontots session.
    const expectedId = authStore.user?.id ?? (logout ? authStore.pendingLoginId : null)
    if (!expectedId) return false
    if (channel?.hasChanged?.() || (phase === 'csrf' && accountId !== expectedId)) {
      expireSession()
      return false
    }
    if (!authStore.isLoggedIn) return logout

    const version = authStore.sessionVersion
    if (pending?.version === version) {
      const verified = await pending.result
      if (version !== authStore.sessionVersion) return false
      // Vid nätfel i flikkontrollen har servern ändå bekräftat den pågående skrivningen.
      if (!verified) return phase === 'written' && !!authStore.retryPath
      if (phase === 'start') return true
    }
    if (phase === 'written') return true
    if (authStore.retryPath) return false

    // Utan tillförlitliga fliksignaler kan cookien bytas även efter förkontrollen.
    if ((phase === 'start' || phase === 'read') && channel?.needsVerification?.()) {
      return verifyTab()
    }
    return true
  }

  api.setSessionCheck(checkSession)
  channel?.onResume?.(() => {
    if (channel.hasChanged?.()) return expireSession()
    if (!authStore.isLoggedIn || authStore.isLoading || authStore.retryPath) return
    return verifyTab()
  })
}
