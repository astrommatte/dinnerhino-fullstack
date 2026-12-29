const changeKey = 'dinnerihno:session-change'

// Markören är bara en ändringssignal. Kontouppgifter kommer alltid från /auth/me.
export function createSessionChannel(host) {
  if (!host) return
  let channel
  try {
    if (host.BroadcastChannel) channel = new host.BroadcastChannel('dinnerihno-session')
  } catch {
    // Använd lagringssignalen även när webbläsaren blockerar BroadcastChannel.
  }

  function readMarker() {
    try {
      return host.localStorage.getItem(changeKey)
    } catch {
      return undefined
    }
  }

  let marker = readMarker()
  function hasChanged() {
    const current = readMarker()
    if (current === undefined || current === marker) return false
    marker = current
    return true
  }

  return {
    hasChanged,
    needsVerification: () => !channel || readMarker() === undefined,
    postMessage() {
      const change = `${Date.now()}-${Math.random()}`
      try {
        host.localStorage.setItem(changeKey, change)
        marker = change
      } catch {
        // En blockerad lagring får inte hindra meddelandet till andra öppna flikar.
      }
      channel?.postMessage(change)
    },
    addEventListener(event, listener) {
      const changed = () => listener({ data: 'session-changed' })
      host.addEventListener('storage', ({ key }) => {
        if ((key === changeKey || key === null) && hasChanged()) changed()
      })
      channel?.addEventListener(event, ({ data }) => {
        if (data === marker) return
        marker = readMarker()
        changed()
      })
    },
    onResume(check) {
      host.addEventListener('focus', check)
      host.addEventListener('pageshow', (event) => {
        if (event.persisted) check()
      })
      host.document?.addEventListener('visibilitychange', () => {
        if (host.document.visibilityState === 'visible') check()
      })
    },
  }
}

export const sessionChannel = createSessionChannel(globalThis.window)
