import { onScopeDispose, ref, watch } from 'vue'
import { useAuthStore } from './useAuthStore.js'

// Läs aldrig de gamla gemensamma nycklarna. De saknar uppgift om ägare.
export function useAccountList(name, valid) {
  const auth = useAuthStore()
  const items = ref([])
  let key = null
  let snapshot = null
  let reading = false
  let unsaved = false

  // Läs aktuellt värde även vid fördröjda händelser. Skriv aldrig tillbaka en inläsning.
  function refresh() {
    if (!key || unsaved) return
    try {
      const raw = globalThis.localStorage.getItem(key)
      if (raw === snapshot) return
      const saved = JSON.parse(raw ?? '[]')
      reading = true
      items.value = Array.isArray(saved) ? saved.filter(valid) : []
      snapshot = raw
    } catch {
      // Behåll valen i minnet om lagringen är blockerad eller trasig.
    } finally {
      reading = false
    }
  }

  watch(
    () => auth.user?.id,
    (id) => {
      key = null
      items.value = []
      snapshot = null
      unsaved = false
      key = id ? `${name}:${id}` : null
      refresh()
    },
    { immediate: true, flush: 'sync' },
  )

  watch(
    items,
    (list) => {
      if (!key || reading) return
      try {
        const raw = list.length ? JSON.stringify(list) : null
        if (raw) globalThis.localStorage.setItem(key, raw)
        else globalThis.localStorage.removeItem(key)
        snapshot = raw
        unsaved = false
      } catch {
        // En gammal kopia i lagringen får inte ersätta ett nyare val i minnet.
        unsaved = true
      }
    },
    { deep: true, flush: 'sync' },
  )

  function onStorage(event) {
    if (event.key === key || event.key === null) refresh()
  }

  globalThis.addEventListener?.('storage', onStorage)
  onScopeDispose(() => globalThis.removeEventListener?.('storage', onStorage))
  return { items, refresh }
}
