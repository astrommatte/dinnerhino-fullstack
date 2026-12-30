<template>
  <div>
    <Panel v-if="recipeStore.submittedRecipes.length" header="Valda recept">
      <ul class="liked-recipes-list">
        <li v-for="recipe in recipeStore.submittedRecipes" :key="recipe.id">
          {{ recipe.name }}
          <Button
            icon="pi pi-download"
            @click="() => downloadRecipe(recipe)"
            class="download-btn"
          />
        </li>
      </ul>
      <div class="download-all-btn-container">
        <Button
          icon="pi pi-download"
          label="Ladda ner alla"
          @click="downloadAllRecipes"
          class="download-all-btn"
        />
      </div>
      <small>*Ladda ner alla recept, eller enstaka.</small>
    </Panel>

    <Panel header="Ingredienser">
      <ul class="shopping-list">
        <li
          v-for="item in sortedShoppingList"
          :key="item.id"
          :class="{
            completed:
              (item.ingredientName && recipeStore.isMarkedAsAtHome(item.ingredientName)) ||
              shoppingListStore.completedItems.includes(item.id),
          }"
          @click="shoppingListStore.toggleItem(item.id)"
        >
          {{ item.ingredientName || 'Ingrediens utan namn' }} – <em>{{ item.quantity }}</em>
        </li>
      </ul>
      <div class="delete-button">
        <Button
          v-tooltip="'Tar bort hela listan'"
          :disabled="shoppingListStore.updating"
          @click="deleteShoppingList"
          >Ta bort hela listan</Button
        >
      </div>
    </Panel>
  </div>
</template>

<script setup>
import { computed, watch } from 'vue'
import { Panel } from 'primevue'
import shoppingListService from '@/services/shoppingListService.js'
import { useShoppingListStore } from '@/stores/useShoppingListStore'
import { useRecipeStore } from '@/stores/useRecipeStore'
import { useSessionScope } from '@/stores/useSessionScope.js'
import { useToaster } from '@/stores/useToastStore'
import { hideLoading, showLoading } from '@/stores/useLoadingStore'
import { useConfirmationStore } from '@/stores/useConfirmationStore'

const confirmationStore = useConfirmationStore()
const { showSuccessToast, showErrorToast, showInfoToast } = useToaster()
const recipeStore = useRecipeStore()
const shoppingListStore = useShoppingListStore()
const { signal, isCurrent, sameSession } = useSessionScope()

function downloadAllRecipes() {
  recipeStore.downloadAllRecipesPDF(recipeStore.submittedRecipes)
}

function downloadRecipe(recipe) {
  recipeStore.downloadSinglePDF(recipe)
}

const sortedShoppingList = computed(() => {
  return [...shoppingListStore.ingredients].sort((a, b) =>
    a.ingredientName.localeCompare(b.ingredientName, 'sv'),
  )
})

// Bekräftelsen gäller den lista som visades när användaren öppnade dialogen.
let listVersion = 0
watch(
  [() => JSON.stringify(recipeStore.submittedRecipes), () => shoppingListStore.ingredients],
  () => {
    listVersion++
  },
  { flush: 'sync' },
)

function deleteShoppingList() {
  if (!isCurrent() || shoppingListStore.updating) return
  const confirmedVersion = listVersion
  confirmationStore.confirm2(async () => {
    if (!isCurrent() || shoppingListStore.updating) return
    shoppingListStore.updating = true
    showLoading()
    try {
      await shoppingListStore.withShoppingListLock(signal, async () => {
        if (!isCurrent()) return
        // En annan flik kan ha hunnit skriva medan vi väntade på låset.
        recipeStore.refreshSelections()
        if (listVersion !== confirmedVersion) {
          showInfoToast(
            'Handlingslistan ändrades. Rensningen avbröts. Kontrollera listan och bekräfta på nytt.',
          )
          return
        }
        await shoppingListService.clearShoppingList()
        if (!sameSession()) return
        shoppingListStore.setShoppingList([])
        recipeStore.clearSubmitted()
        if (isCurrent()) showSuccessToast('Handlingslistan är borttagen.')
      })
    } catch (error) {
      if (!isCurrent() || error.code === 'ERR_CANCELED' || error.code === 'UNAUTHORIZED') return
      showErrorToast('Det gick inte att bekräfta att handlingslistan tagits bort.')
    } finally {
      if (sameSession()) shoppingListStore.updating = false
      hideLoading()
    }
  })
}
</script>

<style scoped>
  .download-all-btn-container {
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .download-all-btn{
    width: 10rem;
    height: 2rem;
  }

  .download-btn {
    width: 1.75rem;
    height: 1.75rem;
    margin: 4px;
  }

  .liked-recipes-list,
  .shopping-list {
    list-style: none;
    padding: 0;
    margin: 0.5rem 0 1rem 0;
  }

  .delete-button {
    margin-top: 2rem;
    display: flex;
    justify-content: center;
  }

  .shopping-list li {
    padding: 0.5rem;
    border-bottom: 1px solid var(--surface-border);
    cursor: pointer;
    user-select: none;
  }

  .shopping-list li:hover {
    background-color: var(--surface-hover);
  }

  .completed {
    text-decoration: line-through;
    color: var(--text-secondary-color);
    opacity: 0.7;
  }
</style>
