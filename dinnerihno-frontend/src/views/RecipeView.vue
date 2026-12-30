<template>
  <div>
    <h2 class="title-text">Swipea Recept</h2>

    <div v-if="loadFailed" role="alert">
      <p>Recepten kunde inte hämtas.</p>
      <Button label="Försök igen" @click="fetchRecipes" />
    </div>
    <p v-else-if="skippedCount" role="alert">
      {{ skippedCount }} recept kunde inte läsas. Övriga recept visas som vanligt.
    </p>

    <SwipeCard v-if="showSwipeCard" />
    <p v-else-if="loaded">Inga recept att visa.</p>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import recipeService from '@/services/recipeService.js'
import { useSessionScope } from '@/stores/useSessionScope.js'
import SwipeCard from '../components/SwipeCard.vue'
import { useRecipeStore } from '../stores/useRecipeStore'
import { useToaster } from '@/stores/useToastStore'
import { showLoading, hideLoading } from '@/stores/useLoadingStore'

const { showErrorToast, showInfoToast } = useToaster()
const { signal, isCurrent } = useSessionScope()
const recipeStore = useRecipeStore()

const loaded = ref(false)
const loadFailed = ref(false)
const skippedCount = ref(0)
const hasRecipes = computed(() => recipeStore.recipes.length > 0)
const showSwipeCard = computed(
  () => (loaded.value && hasRecipes.value) || recipeStore.likedRecipes.length > 0,
)
let loading = false

async function fetchRecipes() {
  if (loading || !isCurrent()) return
  loading = true
  loaded.value = false
  loadFailed.value = false
  skippedCount.value = 0
  showLoading()
  try {
    recipeStore.setRecipes([])
    let skipped = 0
    const recipes = await recipeService.getAllRecipes({
      signal,
      onSkipped(count) {
        skipped = count
      },
    })
    if (!isCurrent()) return
    recipeStore.setRecipes(recipes)
    skippedCount.value = skipped
    loaded.value = true
    if (recipes.length && !skipped) showInfoToast('Här ser du alla recept som finns, swipea på!')
  } catch (error) {
    if (!isCurrent()) return
    loadFailed.value = true
    if (error.code !== 'ERR_CANCELED' && error.code !== 'UNAUTHORIZED') {
      showErrorToast('Kunde inte hämta recept')
    }
  } finally {
    loading = false
    hideLoading()
  }
}

onMounted(fetchRecipes)
</script>
