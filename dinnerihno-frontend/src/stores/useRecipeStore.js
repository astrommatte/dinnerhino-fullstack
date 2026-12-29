import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import jsPDF from 'jspdf'
import { isId, isText } from '../services/serviceUtils.js'
import { useAccountList } from './useAccountList.js'
import { useAuthStore } from './useAuthStore.js'

function validSelection(recipe) {
  return (
    isId(recipe?.id) &&
    typeof recipe.name === 'string' &&
    typeof recipe.description === 'string' &&
    typeof recipe.submitted === 'boolean' &&
    Array.isArray(recipe.ingredients) &&
    recipe.ingredients.every(
      (item) =>
        isText(item?.name) &&
        typeof item.quantity === 'string' &&
        typeof item.isAlreadyAtHome === 'boolean',
    )
  )
}

export const useRecipeStore = defineStore('recipe', () => {
  const auth = useAuthStore()
  const recipes = ref([])
  const currentIndex = ref(0)
  const loopEvent = ref(0)
  const { items: likedRecipes, refresh: refreshSelections } = useAccountList(
    'likedRecipes',
    validSelection,
  )
  const pendingRecipes = computed(() => likedRecipes.value.filter((recipe) => !recipe.submitted))
  const submittedRecipes = computed(() => likedRecipes.value.filter((recipe) => recipe.submitted))

  watch(
    () => auth.sessionVersion,
    () => {
      recipes.value = []
      currentIndex.value = 0
      loopEvent.value = 0
    },
    { flush: 'sync' },
  )

  const atHome = computed(() => {
    const names = new Set()
    for (const recipe of submittedRecipes.value) {
      for (const item of recipe.ingredients) {
        if (item.isAlreadyAtHome) names.add(item.name.toLowerCase())
      }
    }
    return names
  })

  function isMarkedAsAtHome(name) {
    return atHome.value.has(name.toLowerCase())
  }

  function restoreMarks(recipe, selection) {
    const marked = new Set(
      selection?.ingredients
        .filter((item) => item.isAlreadyAtHome)
        .map((item) => item.name.toLowerCase()),
    )
    for (const item of recipe.ingredients) item.isAlreadyAtHome = marked.has(item.name.toLowerCase())
  }

  // Synka korten när en annan flik ändrar valen eller när en lista rensas.
  watch(
    likedRecipes,
    (selections, previous) => {
      const current = new Map(selections.map((item) => [item.id, item]))
      const old = new Set(previous.map((item) => item.id))
      for (const recipe of recipes.value) {
        if (current.has(recipe.id) || old.has(recipe.id)) restoreMarks(recipe, current.get(recipe.id))
      }
    },
    { flush: 'sync' },
  )

  function setRecipes(newRecipes) {
    refreshSelections()
    const selections = new Map(likedRecipes.value.map((item) => [item.id, item]))
    for (const recipe of newRecipes) {
      if (selections.has(recipe.id)) restoreMarks(recipe, selections.get(recipe.id))
    }
    recipes.value = shuffle(newRecipes)
    currentIndex.value = 0
  }

  function selectedIngredients(recipe) {
    return recipe.ingredients.map(({ name, quantity, isAlreadyAtHome }) => ({
      name,
      quantity,
      isAlreadyAtHome: !!isAlreadyAtHome,
    }))
  }

  function toggleAtHome(ingredient) {
    if (!auth.isLoggedIn) return
    refreshSelections()
    const recipe = recipes.value[currentIndex.value]
    if (!recipe?.ingredients.includes(ingredient)) return
    const selection = likedRecipes.value.find((item) => item.id === recipe.id)
    if (selection?.submitted) return
    ingredient.isAlreadyAtHome = !ingredient.isAlreadyAtHome
    if (selection) selection.ingredients = selectedIngredients(recipe)
  }

  function copySelection(recipe) {
    const { id, name, description } = recipe
    return { id, name, description, submitted: false, ingredients: selectedIngredients(recipe) }
  }

  function likeCurrentRecipe() {
    const recipe = recipes.value[currentIndex.value]
    if (!recipe || !auth.isLoggedIn) return false
    refreshSelections()
    const alreadySelected = likedRecipes.value.some((item) => item.id === recipe.id)
    if (!alreadySelected) likedRecipes.value.push(copySelection(recipe))
    nextRecipe()
    return !alreadySelected
  }

  function removePending(id) {
    refreshSelections()
    const kept = likedRecipes.value.filter((recipe) => recipe.id !== id || recipe.submitted)
    if (kept.length !== likedRecipes.value.length) likedRecipes.value = kept
  }

  function snapshotPending(id) {
    refreshSelections()
    const selection = pendingRecipes.value.find((recipe) => recipe.id === id)
    if (selection) return copySelection(selection)
  }

  function markSubmitted(id, sent) {
    if (!auth.isLoggedIn) return
    refreshSelections()
    const current = [...likedRecipes.value]
    const index = current.findIndex((recipe) => recipe.id === id)
    const selection = sent ?? current[index]
    if (!selection || selection.id !== id) return
    // En annan flik kan ha tagit bort valet medan servern tog emot det.
    const confirmed = { ...selection, submitted: true }
    if (index < 0) current.push(confirmed)
    else current[index] = confirmed
    likedRecipes.value = current
  }

  function clearSubmitted() {
    refreshSelections()
    likedRecipes.value = likedRecipes.value.filter((recipe) => !recipe.submitted)
  }

  function skipCurrentRecipe() {
    nextRecipe()
  }

  function nextRecipe() {
    if (currentIndex.value < recipes.value.length - 1) currentIndex.value++
    else startOver()
  }

  function reset() {
    // Avbryt bara val som ännu inte har skickats till handlingslistan.
    refreshSelections()
    likedRecipes.value = submittedRecipes.value
    recipes.value = shuffle(recipes.value)
    const confirmed = new Set(submittedRecipes.value.map((recipe) => recipe.id))
    for (const recipe of recipes.value) {
      if (confirmed.has(recipe.id)) continue
      for (const item of recipe.ingredients) item.isAlreadyAtHome = false
    }
    currentIndex.value = 0
    loopEvent.value = 0
  }

  function startOver() {
    recipes.value = shuffle(recipes.value)
    currentIndex.value = 0
    loopEvent.value++
  }

  function shuffle(array) {
    return [...array].sort(() => Math.random() - 0.5)
  }

  function downloadAllRecipesPDF(recipes) {
    const doc = new jsPDF()

    let yOffset = 20
    const pageHeight = 280
    const marginX = 10
    const lineHeight = 7

    doc.setFontSize(18)
    doc.text('Mina recept', marginX, yOffset)
    yOffset += lineHeight + 5

    doc.setFontSize(14)

    recipes.forEach((recipe, recipeIndex) => {
      if (recipeIndex !== 0) {
        yOffset += 10 // mellanrum mellan recept
      }

      if (yOffset > pageHeight - 30) {
        doc.addPage()
        yOffset = 20
      }

      doc.text(recipe.name || 'Unnamed recipe', marginX, yOffset)
      yOffset += lineHeight + 2

      doc.setFontSize(12)
      doc.text('Ingredienser:', marginX, yOffset)
      yOffset += lineHeight

      const filteredIngredients = (recipe.ingredients || []).filter((ingredient) => {
        return !isMarkedAsAtHome(ingredient.name)
      })

      if (filteredIngredients.length === 0) {
        doc.text('Inga ingredienser att visa (alla markerade)', marginX + 5, yOffset)
        yOffset += lineHeight
      } else {
        filteredIngredients.forEach((ingredient) => {
          const text = `• ${ingredient.name} – ${ingredient.quantity}`
          const splitText = doc.splitTextToSize(text, 180)
          doc.text(splitText, marginX + 5, yOffset)
          yOffset += lineHeight * splitText.length

          if (yOffset > pageHeight - 20) {
            doc.addPage()
            yOffset = 20
          }
        })
      }

      yOffset += 5
      doc.text('Beskrivning:', marginX, yOffset)
      yOffset += lineHeight

      const splitDescription = doc.splitTextToSize(
        recipe.description || 'Ingen beskrivning angiven',
        180,
      )
      doc.text(splitDescription, marginX, yOffset)
      yOffset += lineHeight * splitDescription.length

      doc.setFontSize(14)
    })

    doc.save('Mina_recept.pdf')
  }

  function downloadSinglePDF(recipe) {
    const doc = new jsPDF()
    let yOffset = 20
    const pageHeight = 280
    const marginX = 10
    const lineHeight = 7

    doc.setFontSize(16)
    doc.text(recipe.name || 'Unnamed recipe', marginX, yOffset)
    yOffset += lineHeight + 3

    doc.setFontSize(12)
    doc.text('Ingredienser:', marginX, yOffset)
    yOffset += lineHeight

    if (recipe.ingredients && recipe.ingredients.length > 0) {
      const filteredIngredients = recipe.ingredients.filter((ingredient) => {
        return !isMarkedAsAtHome(ingredient.name)
      })

      if (filteredIngredients.length === 0) {
        doc.text('Inga ingredienser att visa (alla är markerade)', marginX + 5, yOffset)
        yOffset += lineHeight
      } else {
        filteredIngredients.forEach((ingredient) => {
          const text = `• ${ingredient.name} – ${ingredient.quantity}`
          const splitText = doc.splitTextToSize(text, 180)
          doc.text(splitText, marginX + 5, yOffset)
          yOffset += lineHeight * splitText.length

          if (yOffset > pageHeight) {
            doc.addPage()
            yOffset = 20
          }
        })
      }
    } else {
      doc.text('Inga ingredienser angivna', marginX + 5, yOffset)
      yOffset += lineHeight
    }

    yOffset += 5

    doc.text('Beskrivning:', marginX, yOffset)
    yOffset += lineHeight

    const splitDescription = doc.splitTextToSize(
      recipe.description || 'Ingen beskrivning angiven',
      180,
    )
    doc.text(splitDescription, marginX, yOffset)

    const safeName = (recipe.name || 'Recept').replace(/[^a-z0-9_\-åäö ]/gi, '_')
    doc.save(`${safeName}.pdf`)
  }

  return {
    recipes,
    currentIndex,
    likedRecipes,
    pendingRecipes,
    submittedRecipes,
    refreshSelections,
    toggleAtHome,
    removePending,
    snapshotPending,
    markSubmitted,
    isMarkedAsAtHome,
    clearSubmitted,
    loopEvent,
    setRecipes,
    likeCurrentRecipe,
    skipCurrentRecipe,
    reset,
    startOver,
    downloadAllRecipesPDF,
    downloadSinglePDF,
  }
})
