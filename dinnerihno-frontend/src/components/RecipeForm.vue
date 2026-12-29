<template>
  <div class="form-wrapper">
    <div class="card">
      <h2 class="title-text">Skapa nytt recept</h2>

      <div class="p-fluid">
        <!-- Receptinfo -->
        <div class="field">
          <label for="name"></label>
          <InputText v-model="recipe.name" id="name" placeholder="Namn" />
        </div>

        <div class="field textarea-wrapper">
          <FloatLabel variant="on">
            <label for="description"></label>
            <Textarea
              id="description"
              v-model="recipe.description"
              rows="8"
              maxlength="1000"
              autoResize
              placeholder="Beskrivning.."
            />
          </FloatLabel>

          <span class="char-counter-inside">
            {{ recipe.description.length }}/1000
          </span>
        </div>


        <div class="field">
          <label for="servings"></label>
          <InputNumber v-model="recipe.servings" id="servings" placeholder="Antal portioner" />
        </div>

        <!-- Ingredienser -->
        <h3 class="title-text">Ingredienser</h3>
        <div
          v-for="(ingredient, index) in recipe.ingredients"
          :key="index"
          class="p-inputgroup mb-2"
        >
          <InputText v-model="ingredient.name" placeholder="Namn" />
          <InputText v-model="ingredient.quantity" placeholder="Mängd" />
          <Button icon="pi pi-times-circle" severity="danger" @click="removeIngredient(index)" />
        </div>
        <Button label="Lägg till ingrediens" class="mt-2" @click="addIngredient" />

        <template v-if="recipe.image || recipe.invalidImage">
          <p v-if="recipe.invalidImage">Den sparade bilden kan inte visas.</p>
          <p>Ta bort den nuvarande bilden innan du väljer en ny.</p>
          <div class="recipe-image-container">
            <img v-if="recipe.image" :src="recipe.image.url" alt="Receptbild" class="image-preview" />
            <Button
              label="Ta bort bild"
              severity="danger"
              :disabled="submitting"
              @click="removeImage"
            />
          </div>
        </template>
        <template v-else>
          <FileUpload
            mode="basic"
            name="image"
            accept="image/jpeg,image/png,image/webp"
            customUpload
            chooseLabel="Välj bild"
            @select="onImageSelect"
          />
          <small>JPG, PNG eller WebP utan animation. Högst 2 MB, 16 megapixlar och 8 192 pixlar per sida.</small>
        </template>

        <!-- Skapa-knapp -->
        <Button label="Spara recept" class="mt-4" :disabled="submitting" @click="submitRecipe" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import InputNumber from 'primevue/inputnumber'
import Button from 'primevue/button'
import FloatLabel from 'primevue/floatlabel'
import FileUpload from 'primevue/fileupload'
import recipeService from '@/services/recipeService.js'
import imageService from '@/services/imageService.js'
import { useSessionScope } from '@/stores/useSessionScope.js'
import { useToaster } from '@/stores/useToastStore'
import { hideLoading, showLoading } from '@/stores/useLoadingStore'
import { useConfirmationStore } from '@/stores/useConfirmationStore'

const { isCurrent } = useSessionScope()
const confirmationStore = useConfirmationStore()
const { showSuccessToast, showErrorToast, showInfoToast } = useToaster()
const selectedFile = ref(null)
const submitting = ref(false)

const props = defineProps({
  existingRecipe: {
    type: Object,
    default: null,
  },
  allRecipes: Array,
})

const emit = defineEmits(['saved', 'imageDeleted'])
const recipe = ref(null)

function resetForm() {
  selectedFile.value = null
  recipe.value = { name: '', description: '', servings: 1, ingredients: [], image: null }
}

watch(
  () => props.existingRecipe,
  (existing) => {
    resetForm()
    if (existing) recipe.value = JSON.parse(JSON.stringify(existing))
  },
  { immediate: true },
)

function addIngredient() {
  recipe.value.ingredients.push({ name: '', quantity: '' })
}

function removeIngredient(index) {
  recipe.value.ingredients.splice(index, 1)
}

function onImageSelect(event) {
  selectedFile.value = null
  const file = event.files?.[0]
  if (!file) return
  if (file.size === 0 || file.size > 2 * 1024 * 1024) {
    showErrorToast('Välj en bild som inte är tom och är högst 2 MB.')
    return
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    showErrorToast('Endast JPG, PNG eller WEBP tillåts.')
    return
  }
  selectedFile.value = file
}

function removeImage() {
  const id = props.existingRecipe?.id
  if (!isCurrent() || submitting.value || !id) return
  confirmationStore.confirm2(async () => {
    if (!isCurrent() || submitting.value || props.existingRecipe?.id !== id) return
    submitting.value = true
    showLoading()
    try {
      showInfoToast('Tar bort bild...')
      await imageService.deleteRecipeImage(id)
      if (!isCurrent() || props.existingRecipe?.id !== id) return
      recipe.value.image = null
      delete recipe.value.invalidImage
      showSuccessToast('Bild borttagen!')
      emit('imageDeleted', id)
    } catch (error) {
      if (!isCurrent() || error.code === 'ERR_CANCELED' || error.code === 'UNAUTHORIZED') return
      showErrorToast('Misslyckades att ta bort bild')
    } finally {
      submitting.value = false
      hideLoading()
    }
  })
}

async function submitRecipe() {
  if (!isCurrent() || submitting.value) return
  const existing = props.existingRecipe
  const name = recipe.value.name.trim().toLowerCase()
  const exists = props.allRecipes.some(
    (other) => other.id !== existing?.id && other.name.trim().toLowerCase() === name,
  )
  if (exists) {
    showErrorToast('Det finns redan ett recept med det namnet!')
    return
  }

  const file = selectedFile.value
  let saved
  submitting.value = true
  showLoading()
  try {
    saved = existing
      ? await recipeService.updateRecipe(existing.id, recipe.value)
      : await recipeService.createRecipe(recipe.value)
    if (!isCurrent()) return
    if (file) await imageService.uploadImage(file, saved.id)
    if (!isCurrent()) return
    showSuccessToast(existing ? 'Recept uppdaterat!' : 'Recept skapat!')
  } catch (error) {
    if (!isCurrent() || error.code === 'ERR_CANCELED' || error.code === 'UNAUTHORIZED') return
    if (!saved) {
      showErrorToast('Det gick inte att spara receptet.')
      return
    }
    showErrorToast('Receptet sparades, men bilden kunde inte laddas upp. Försök igen via Redigera.')
  } finally {
    submitting.value = false
    hideLoading()
  }

  // Ett sparat recept ska bara skapas en gång, även om bilden inte gick att ladda upp.
  resetForm()
  emit('saved')
}
</script>

<style scoped>

    .image-preview {
    max-width: 150px;
    max-height: 100px;
    border-radius: 4px;
    object-fit: cover;
  }

  .recipe-image-container {
    display: flex;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
  }

  .textarea-wrapper {
    position: relative;
  }

  .char-counter-inside {
    position: absolute;
    bottom: 8px;
    left: 175px;
    font-size: 12px;
    color: var(--text-secondary, #888);
    background: var(--surface-card);
    padding: 0 4px;
    border-radius: 4px;
    pointer-events: none; /* så att den inte stör skrivandet */
  }

  .form-wrapper {
    padding: 1rem;
    box-sizing: border-box;
  }

  .card {
    width: 100%;
  }

  .field label {
    font-weight: 600;
    margin-bottom: 0.5rem;
  }

  h2, h3 {
    margin-bottom: 1rem;
  }

.p-inputgroup{
  margin-bottom: 1rem;
  width: 250px;
  height: 100px;
}

.p-fluid{
  width: 250px;
}

.p-inputgroup button{
  width: 15px;
  height: 10px;
  margin: 5px;
}
</style>
