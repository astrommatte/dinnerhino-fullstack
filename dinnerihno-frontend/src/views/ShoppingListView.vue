<template>
  <div>
    <h2 class="title-text">Handlingslista</h2>
    <!-- En köad rensning måste kunna kontrollera den ändrade listan när låset blir ledigt. -->
    <ShoppingListTable v-show="hasShoppingList" />
    <div v-if="loadFailed" role="alert">
      <p>Handlingslistan kunde inte hämtas.</p>
      <Button label="Försök igen" @click="fetchShoppingList" />
    </div>
    <p v-else-if="loaded && !hasShoppingList">Ingen handlingslista att visa.</p>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import ShoppingListTable from '@/components/ShoppingListTable.vue'
import shoppingListService from '@/services/shoppingListService.js'
import { useShoppingListStore } from '@/stores/useShoppingListStore'
import { useRecipeStore } from '@/stores/useRecipeStore'
import { useSessionScope } from '@/stores/useSessionScope.js'
import { useToaster } from '@/stores/useToastStore'
import { hideLoading, showLoading } from '@/stores/useLoadingStore'

const shoppingListStore = useShoppingListStore()
const recipeStore = useRecipeStore()
const { showErrorToast } = useToaster()
const { signal, isCurrent } = useSessionScope()
const loaded = ref(false)
const loadFailed = ref(false)
const hasShoppingList = computed(
  () =>
    loaded.value &&
    (shoppingListStore.ingredients.length > 0 || recipeStore.submittedRecipes.length > 0),
)

let latestRequest = 0
let waitingForWrite = false
let loading = false

function finishLoading() {
  if (loading) hideLoading()
  loading = false
}

async function fetchShoppingList() {
  if (!isCurrent()) return
  const request = ++latestRequest
  loaded.value = false
  loadFailed.value = false
  waitingForWrite = shoppingListStore.updating
  if (waitingForWrite) {
    finishLoading()
    return
  }

  // Bara den nyaste hämtningen får uppdatera listan eller släcka laddningsindikatorn.
  if (!loading) showLoading()
  loading = true
  try {
    const items = await shoppingListService.getShoppingList({ signal })
    if (!isCurrent() || request !== latestRequest) return
    shoppingListStore.setShoppingList(items)
    loaded.value = true
  } catch (error) {
    if (!isCurrent() || request !== latestRequest) return
    if (error.code === 'ERR_CANCELED' || error.code === 'UNAUTHORIZED') return
    loadFailed.value = true
    showErrorToast('Kunde inte hämta handlingslistan.')
  } finally {
    if (request === latestRequest) finishLoading()
  }
}

recipeStore.refreshSelections()
watch(
  () => shoppingListStore.updating,
  (updating) => {
    if (!updating && waitingForWrite) fetchShoppingList()
  },
)

// Dölj gamla ingredienser direkt när en annan flik ändrar de bekräftade recepten.
watch(
  () => JSON.stringify(recipeStore.submittedRecipes),
  () => {
    if (!isCurrent()) return
    // En egen bekräftad rensning har redan tömt både ingredienser och recept.
    const clearedHere =
      loaded.value &&
      shoppingListStore.updating &&
      !shoppingListStore.ingredients.length &&
      !recipeStore.submittedRecipes.length
    if (!clearedHere) fetchShoppingList()
  },
  { flush: 'sync' },
)

fetchShoppingList()
</script>
