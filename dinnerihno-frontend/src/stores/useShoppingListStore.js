import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { isId } from '../services/serviceUtils.js'
import { useAccountList } from './useAccountList.js'
import { useAuthStore } from './useAuthStore.js'

export const useShoppingListStore = defineStore('shoppingList', () => {
  const auth = useAuthStore()
  const ingredients = ref([])
  const { items: completedItems, refresh } = useAccountList('completedItems', isId)
  const updating = ref(false)

  watch(
    () => auth.sessionVersion,
    () => {
      ingredients.value = []
      updating.value = false
    },
    { flush: 'sync' },
  )

  async function withShoppingListLock(signal, task) {
    const id = auth.user?.id
    const version = auth.sessionVersion
    if (!id) return
    let started = false
    function run() {
      started = true
      if (!signal.aborted && version === auth.sessionVersion) return task()
    }

    // Samma lås för att skicka och rensa. En annan flik kan redan ha bekräftat valen.
    try {
      const locks = globalThis.navigator?.locks
      if (locks) return await locks.request(`dinnerihno:shopping-list:${id}`, { signal }, run)
    } catch (error) {
      // Blockerade webbläsar-API:er får inte hindra användning. Kör aldrig om ett påbörjat anrop.
      if (started || !['SecurityError', 'NotAllowedError'].includes(error.name)) throw error
    }
    return run()
  }

  function setShoppingList(items) {
    refresh()
    ingredients.value = items
    const ids = new Set(items.map((item) => item.id))
    completedItems.value = completedItems.value.filter((id) => ids.has(id))
  }

  function toggleItem(id) {
    if (updating.value || !ingredients.value.some((item) => item.id === id)) return
    refresh()
    if (completedItems.value.includes(id)) {
      completedItems.value = completedItems.value.filter((itemId) => itemId !== id)
    } else {
      completedItems.value.push(id)
    }
  }

  return { ingredients, setShoppingList, completedItems, toggleItem, updating, withShoppingListLock }
})
