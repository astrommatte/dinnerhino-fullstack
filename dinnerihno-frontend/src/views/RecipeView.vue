<template>
  <div>
    <h2 class="title-text">Swipea Recept</h2>

    <SwipeCard v-if="showSwipeCard" />
    <div v-else>
      <p>Inga recept att visa.</p>
    </div>
  </div>
</template>

<script setup>
import { onMounted, computed } from 'vue'
import recipeService from '@/services/recipeService.js'
import { useSessionScope } from '@/stores/useSessionScope.js'
import SwipeCard from '../components/SwipeCard.vue'
import { useRecipeStore } from '../stores/useRecipeStore'
import { useToaster } from '@/stores/useToastStore'
import { showLoading, hideLoading } from '@/stores/useLoadingStore'

const { showErrorToast, showInfoToast } = useToaster()
const { signal, isCurrent } = useSessionScope()
const recipeStore = useRecipeStore()

const hasRecipes = computed(() => recipeStore.recipes.length > 0)
const showSwipeCard = computed(() => hasRecipes.value || recipeStore.likedRecipes.length > 0)

async function fetchRecipes() {
  showLoading()
  recipeStore.setRecipes([])
  try {
    const recipes = await recipeService.getAllRecipes({ signal })
    if (!isCurrent()) return
    recipeStore.setRecipes(recipes)
    showInfoToast('Här ser du alla recept som finns, swipea på!')
  } catch (error) {
    if (!isCurrent() || error.code === 'ERR_CANCELED' || error.code === 'UNAUTHORIZED') return
    showErrorToast('Kunde inte hämta recept')
  } finally {
    hideLoading()
  }
}

onMounted(fetchRecipes)
</script>
