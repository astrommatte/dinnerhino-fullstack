<template>
  <div v-if="currentRecipe" class="swipe-hint">
    <span class="arrow left">⬅</span>
    <Button icon="pi pi-question-circle" label="Hur gör man?" @click="openInfoModal()" />
    <span class="arrow right">➡</span>
  </div>
  <h4 v-if="currentRecipe" class="title-text">
    Totalt antal recept i databasen: {{ totalAmountOfrecipes }}
  </h4>
  <div
    class="swipe-card"
    v-if="currentRecipe"
    :style="{ transform: `translateX(${translateX}px)` }"
    @touchstart="startSwipe"
    @touchmove="moveSwipe"
    @touchend="endSwipe"
  >
    <div class="card">
      <h3 class="title-text">{{ currentRecipe.name }}</h3>
      <!-- SwipeCard.vue -->
      <div class="image-card" v-if="currentRecipe.image?.url">
        <img
          :src="currentRecipe.image.url"
          alt="Receptbild"
          class="recipe-thumbnail"
          @click="openImageDialog(currentRecipe.image.url)"
        />
      </div>

      <Dialog
        v-model:visible="imageDialogVisible"
        modal
        :style="{ width: '80vw' }"
        :closable="true"
        header="Receptbild"
      >
        <img
          :src="dialogImageUrl"
          alt="Stor receptbild"
          style="width: 100%; height: auto; object-fit: contain"
        />
      </Dialog>

      <p><strong>Portioner:</strong> {{ currentRecipe.servings }}</p>

      <p v-if="currentSelection?.submitted">Redan skickat. Markeringarna är låsta.</p>
      <h4>Ingredienser:</h4>
      <ul>
        <li
          v-for="(ingredient, index) in currentRecipe.ingredients"
          :key="index"
          :style="{ textDecoration: ingredient.isAlreadyAtHome ? 'line-through' : 'none' }"
          @click="toggleAtHome(ingredient)"
        >
          {{ ingredient.name }} - {{ ingredient.quantity }}
        </li>
      </ul>
      <div class="swipe-buttons">
        <Button icon="pi pi-thumbs-down" :disabled="shoppingListStore.updating" @click="skip" />
        <Button
          icon="pi pi-thumbs-up"
          :disabled="shoppingListStore.updating || currentSelection?.submitted"
          @click="like"
        />
      </div>
    </div>
    <Popover v-if="infoModal" />
  </div>

  <section v-if="pendingRecipes.length" class="pending-recipes">
    <h3>Oskickade val</h3>
    <ul>
      <li v-for="recipe in pendingRecipes" :key="recipe.id">
        <span>{{ recipe.name }}</span>
        <Button
          size="small"
          severity="secondary"
          label="Ta bort valet"
          :aria-label="`Ta bort valet ${recipe.name}`"
          :disabled="shoppingListStore.updating"
          @click="removePending(recipe.id)"
        />
        <p v-if="failedRecipe?.id === recipe.id" role="alert">
          Kontrollera om {{ recipe.name }} finns i handlingslistan innan du försöker igen.
        </p>
      </li>
    </ul>
  </section>

  <div class="reset-and-submit-buttons">
    <Button
      icon="pi pi-refresh"
      label="Avbryt"
      severity="warning"
      :disabled="shoppingListStore.updating"
      @click="reset"
    />
    <Button
      icon="pi pi-check"
      label="Klar"
      severity="success"
      :disabled="shoppingListStore.updating"
      @click="submit"
    />

    <Dialog header="Instruktioner och info" v-model:visible="infoModal" modal closeOnEscape>
      <ul>
        <li>Swipea höger för att lägga till.</li>
        <li>Swipea vänster för att skippa.</li>
        <li>Det funkar även att trycka på tumme upp/ner</li>
        <li>Tryck på Klar för att skicka valda recept och öppna handlingslistan.</li>
        <li>Tryck på Avbryt för att rensa val som inte har skickats till handlingslistan.</li>
      </ul>
    </Dialog>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Dialog } from 'primevue'
import shoppingListService from '@/services/shoppingListService.js'
import { useSessionScope } from '@/stores/useSessionScope.js'
import { useRecipeStore } from '@/stores/useRecipeStore'
import { useShoppingListStore } from '@/stores/useShoppingListStore'
import { useToaster } from '@/stores/useToastStore'
import { hideLoading, showLoading } from '@/stores/useLoadingStore'

const { showSuccessToast, showInfoToast, showErrorToast } = useToaster()
const router = useRouter()
const { signal, isCurrent, sameSession } = useSessionScope()
const recipeStore = useRecipeStore()
const shoppingListStore = useShoppingListStore()
const currentRecipe = computed(() => recipeStore.recipes[recipeStore.currentIndex])
const currentSelection = computed(() =>
  recipeStore.likedRecipes.find((recipe) => recipe.id === currentRecipe.value?.id),
)
const pendingRecipes = computed(() => recipeStore.pendingRecipes)
const failedId = ref(null)
const failedRecipe = computed(() =>
  pendingRecipes.value.find((recipe) => recipe.id === failedId.value),
)
const totalAmountOfrecipes = computed(() => recipeStore.recipes.length)
const infoModal = ref(false)
const imageDialogVisible = ref(false)
const dialogImageUrl = ref(null)
const translateX = ref(0)
const isAnimating = ref(false)

function openImageDialog(url) {
  dialogImageUrl.value = url
  imageDialogVisible.value = true
}

watch(
  () => recipeStore.loopEvent,
  (count) => {
    if (count && isCurrent()) showInfoToast('Listan börjar om. Tryck på Klar när du är färdig.')
  },
)

function toggleAtHome(ingredient) {
  if (isCurrent() && !shoppingListStore.updating) recipeStore.toggleAtHome(ingredient)
}

function like() {
  if (!isCurrent() || shoppingListStore.updating) return
  if (recipeStore.likeCurrentRecipe()) showSuccessToast('Recept valt!')
  else showInfoToast('Du har redan valt det här receptet.')
}

function skip() {
  if (!isCurrent() || shoppingListStore.updating) return
  recipeStore.skipCurrentRecipe()
  showSuccessToast('Hoppar över recept!')
}

let startX = null

function startSwipe(e) {
  if (isAnimating.value || shoppingListStore.updating) return
  startX = e.touches[0].clientX
}

function moveSwipe(e) {
  if (startX === null) return
  translateX.value = (e.touches[0].clientX - startX) * 0.6
}

function endSwipe(e) {
  if (startX === null) return
  const diff = e.changedTouches[0].clientX - startX
  startX = null
  if (diff > 100) like()
  else if (diff < -100) skip()
  isAnimating.value = true
  translateX.value = 0
  setTimeout(() => (isAnimating.value = false), 200)
}

function reset() {
  if (!isCurrent() || shoppingListStore.updating) return
  failedId.value = null
  recipeStore.reset()
  showInfoToast('Oskickade val har rensats.')
}

function removePending(id) {
  if (!isCurrent() || shoppingListStore.updating) return
  recipeStore.removePending(id)
  if (failedId.value === id) failedId.value = null
}

async function submit() {
  if (!isCurrent() || shoppingListStore.updating) return
  recipeStore.refreshSelections()
  const pending = pendingRecipes.value.map((recipe) => recipe.id)
  if (!pending.length && !recipeStore.submittedRecipes.length) {
    showInfoToast('Du har inga valda recept att skicka till handlingslistan.')
    return
  }

  shoppingListStore.updating = true
  showLoading()
  failedId.value = null
  let sent = 0
  let sendingId = null
  try {
    await shoppingListStore.withShoppingListLock(signal, async () => {
      // Skicka bara de val som fanns vid klicket och som fortfarande väntar på bekräftelse.
      for (const id of pending) {
        if (!isCurrent()) return
        const selection = recipeStore.snapshotPending(id)
        if (!selection) continue
        sendingId = id
        await shoppingListService.addRecipe(id)
        if (!sameSession()) return
        recipeStore.markSubmitted(id, selection)
        sendingId = null
        sent++
      }
    })
  } catch (error) {
    if (!isCurrent() || error.code === 'ERR_CANCELED' || error.code === 'UNAUTHORIZED') return
    failedId.value = sendingId
    showErrorToast(
      `${sent} av ${pending.length} recept bekräftade. Kontrollera handlingslistan innan du försöker igen.`,
    )
    return
  } finally {
    if (sameSession()) shoppingListStore.updating = false
    hideLoading()
  }
  if (isCurrent()) await router.push('/shoppinglist')
}

function openInfoModal() {
  infoModal.value = true
}
</script>

<style scoped>

.swipe-card {
  width: 90%;
  max-width: 400px;
  margin: 2rem auto;
  padding: 1.5rem;
  background: var(--surface-card);
  border-radius: 16px;
  box-shadow: 0 4px 10px rgba(0,0,0,0.15);
  transition: transform 0.25s ease;
  touch-action: pan-y;
}

.recipe-thumbnail {
  width: 100%;
  max-height: 200px;
  object-fit: cover;
  cursor: pointer;
  border-radius: 8px;
  transition: transform 0.2s ease;
}

.recipe-thumbnail:hover {
  transform: scale(1.03);
}

.image-card{
  display: flex;
  justify-content: center;
}

.card h3 {
  margin-top: 0;
}

.card ul {
  padding-left: 1.2rem;
}

.pending-recipes {
  max-width: 500px;
  margin: 0 auto 1rem;
}

.pending-recipes ul {
  padding: 0;
}

.pending-recipes li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.5rem;
  overflow-wrap: anywhere;
}

.pending-recipes p {
  grid-column: 1 / -1;
}

.reset-and-submit-buttons{
  display: flex;
  max-width: 500px;
  justify-content: space-between;
  margin: auto;
}

.swipe-buttons{
  display: flex;
  margin: auto;
  justify-content: space-between;
}
.swipe-hint {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0.5rem;
  padding: 0 1rem;
}

.arrow {
  font-size: 2rem;
  color: #999;
  animation: bounce 1.2s infinite;
}

.arrow.left {
  animation-direction: alternate-reverse;
}

@keyframes bounce {
  0% { transform: translateX(0); }
  50% { transform: translateX(8px); }
  100% { transform: translateX(0); }
}
</style>
