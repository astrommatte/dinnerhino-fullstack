<template>
  <h2 class="title-text">Mina Recept</h2>
  <div class="card">
    
    <!-- Knapp som visar / döljer formuläret -->
    <Button
      class="cancel-create-buttons"
      :label="showCreateForm ? 'Avbryt' : 'Skapa nytt recept'" 
      @click="toggleForm" 
    />

    <!-- Formuläret visas när showCreateForm är true -->
    <p v-if="showCreateForm && partialNameCheck" role="status">
      Namnet kan bara kontrolleras mot de recept som gick att läsa.
    </p>
    <RecipeForm
      v-if="showCreateForm"
      :key="recipeToEdit?.id"
      :existingRecipe="recipeToEdit"
      :allRecipes="allRecipes"
      @saved="onRecipeSaved"
      @imageDeleted="onImageDeleted"
    />

    <p v-if="skippedMine" role="status">
      Visar {{ recipes.length }} av {{ recipes.length + skippedMine }} recept.
      Övriga recept kunde inte läsas.
    </p>
    <ul class="recipe-list">
      <li v-for="recipe in recipes" :key="recipe.id">
        <span class="recipe-name" @click="showIngredients($event, recipe)">
          🍽️ {{ recipe.name }}
        </span>
      </li>
    </ul>


    <Popover ref="op" dismissable>
      <div v-if="selectedRecipe" class="popover-content">
        <h3>{{ selectedRecipe.name }}</h3>
        <p class="recipe-description">{{ selectedRecipe.description }}</p>

        <!-- Visa bilden -->
        <div v-if="selectedRecipe.image" class="recipe-image-container" style="position: relative; display: inline-block;">
          <img
            :src="selectedRecipe.image.url"
            alt="Receptbild"
            class="popover-image"
            @click="showLargeImage = true"
          />
        </div>
        <!-- Ingredienser -->
        <ul>
          <li v-for="(ing, i) in selectedRecipe.ingredients" :key="i">
            {{ ing.name }} - {{ ing.quantity }}
          </li>
        </ul>

        <!-- Åtgärder -->
        <div class="actions">
          <Button label="Redigera" @click="editRecipe(selectedRecipe)" />
          <Button label="Ta bort" severity="danger" @click="deleteRecipe(selectedRecipe.id)" />
        </div>
      </div>
    </Popover>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import Button from 'primevue/button'
import RecipeForm from '@/components/RecipeForm.vue'
import recipeService from '@/services/recipeService.js'
import { useRecipeStore } from '@/stores/useRecipeStore'
import { useSessionScope } from '@/stores/useSessionScope.js'
import { useConfirmationStore } from '@/stores/useConfirmationStore'
import { useToaster } from '@/stores/useToastStore'
import { showLoading, hideLoading } from '@/stores/useLoadingStore'

const { showSuccessToast, showErrorToast } = useToaster()
const { signal, isCurrent, sameSession } = useSessionScope()
const recipeStore = useRecipeStore()
const confirmationStore = useConfirmationStore()
const recipes = ref([])
const allRecipes = ref([])
const skippedMine = ref(0)
const partialNameCheck = ref(false)
const selectedRecipe = ref(null)
const showCreateForm = ref(false)
const recipeToEdit = ref(null)
const op = ref(null)
let revision = 0

const toggleForm = () => {
  if (showCreateForm.value) {
    recipeToEdit.value = null
  }
  showCreateForm.value = !showCreateForm.value
}

function reportError(error, message) {
  if (isCurrent() && error.code !== 'ERR_CANCELED' && error.code !== 'UNAUTHORIZED') {
    showErrorToast(message)
  }
}

async function fetchMyRecipes() {
  if (!isCurrent()) return
  const requested = revision
  showLoading()
  try {
    let skipped = 0
    const mine = await recipeService.getMyRecipes({
      signal,
      onSkipped(count) {
        skipped = count
      },
    })
    if (!isCurrent() || requested !== revision) return
    recipes.value = mine
    skippedMine.value = skipped
  } catch (error) {
    if (requested === revision) reportError(error, 'Gick inte att hämta recept')
  } finally {
    hideLoading()
  }
}

async function fetchAllRecipes() {
  if (!isCurrent()) return
  const requested = revision
  showLoading()
  try {
    let partial = false
    const all = await recipeService.getAllRecipes({
      signal,
      onSkipped() {
        partial = true
      },
    })
    if (!isCurrent() || requested !== revision) return
    allRecipes.value = all
    partialNameCheck.value = partial
  } catch (error) {
    if (requested === revision) reportError(error, 'Kunde inte hämta recept för namnkontrollen.')
  } finally {
    hideLoading()
  }
}

function refreshRecipes() {
  revision++
  return Promise.all([fetchMyRecipes(), fetchAllRecipes()])
}

onMounted(refreshRecipes)

function showIngredients(event, recipe) {
  selectedRecipe.value = recipe
  op.value.toggle(event)
}

function deleteRecipe(id) {
  if (!isCurrent()) return
  confirmationStore.confirm2(async () => {
    if (!isCurrent()) return
    op.value?.hide()
    showLoading()
    try {
      await recipeService.deleteRecipe(id)
      if (!sameSession()) return
      recipeStore.removePending(id)
      if (!isCurrent()) return
      revision++
      recipes.value = recipes.value.filter((recipe) => recipe.id !== id)
      allRecipes.value = allRecipes.value.filter((recipe) => recipe.id !== id)
      if (recipeToEdit.value?.id === id) toggleForm()
      if (selectedRecipe.value?.id === id) selectedRecipe.value = null
      showSuccessToast('Recept borttaget!')
    } catch (error) {
      reportError(error, 'Gick inte att ta bort recept')
    } finally {
      hideLoading()
    }
  })
}

function editRecipe(recipe) {
  op.value?.hide()
  selectedRecipe.value = { ...recipe }
  showCreateForm.value = true
  recipeToEdit.value = recipe
}

function onRecipeSaved() {
  if (!isCurrent()) return
  showCreateForm.value = false
  recipeToEdit.value = null
  selectedRecipe.value = null
  return refreshRecipes()
}

function onImageDeleted(recipeId) {
  if (!isCurrent()) return
  for (const recipe of [
    recipes.value.find((item) => item.id === recipeId),
    allRecipes.value.find((item) => item.id === recipeId),
    recipeToEdit.value,
    selectedRecipe.value,
  ]) {
    if (recipe?.id !== recipeId) continue
    recipe.image = null
    delete recipe.invalidImage
  }
}
</script>

<style scoped>
  .card{
    width: 500px;
    display: flex;
    justify-content: center;
    align-items: center;
    flex-direction: column;
  }

  .popover-content {
    max-width: 300px; /* Justera efter behov */
    max-height: 400px;
    overflow-y: auto;
    padding: 1rem;
  }

  .recipe-description {
    white-space: pre-wrap; /* 👈 gör så att radbrytningar och flera mellanslag bevaras */
    word-break: break-word; /* 👈 förhindrar overflow om ord är långa */
  }
  .cancel-create-buttons{
    width: 40%;

  }

  .popover-image {
    max-width: 150px;
    max-height: 100px;
    border-radius: 4px;
    object-fit: cover;
  }

  .recipe-list {
    list-style: none;
    padding: 0;
    margin: 1rem 0;
  }

  .recipe-list li {
    margin: 0.5rem 0;
  }

  .recipe-name {
    cursor: pointer;
    transition: color 0.3s;
  }

  .recipe-name:hover {
    color: #1d5bbf;
  }
</style>

