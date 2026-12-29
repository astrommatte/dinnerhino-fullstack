import api from './api.js'
import { readImage } from './imageService.js'
import { isId, isText, request, requireInput, requireResponse } from './serviceUtils.js'

function isNullableText(value) {
  return value === null || typeof value === 'string'
}

function isJavaInt(value) {
  return Number.isInteger(value) && value >= -2_147_483_648 && value <= 2_147_483_647
}

function recipePayload(input) {
  const { name, description, servings, ingredients } = input ?? {}
  requireInput(
    isText(name) &&
      isNullableText(description) &&
      isJavaInt(servings) &&
      servings >= 0 &&
      Array.isArray(ingredients),
  )

  const items = []
  for (const item of ingredients) {
    const { name, quantity } = item ?? {}
    requireInput(typeof name === 'string')
    if (!isText(name)) continue
    requireInput(isNullableText(quantity))
    items.push({ name, quantity: quantity ?? '' })
  }
  return { name, description: description ?? '', servings, ingredients: items }
}

function readIngredient(data) {
  const { id, name, quantity } = data ?? {}
  requireResponse(isId(id) && isText(name) && isNullableText(quantity))
  return { id, name, quantity: quantity ?? '' }
}

// Äldre recept kan ha tomma namn eller negativa portionsantal även efter en uppdatering.
function readRecipe(data) {
  const {
    id,
    name,
    description,
    servings,
    createdById,
    createdByUsername,
    createdByFullname,
    ingredients,
    image,
  } = data ?? {}
  requireResponse(
    isId(id) &&
      isId(createdById) &&
      typeof name === 'string' &&
      [createdByUsername, createdByFullname].every(isText) &&
      isNullableText(description) &&
      isJavaInt(servings) &&
      Array.isArray(ingredients),
  )
  const validImage = readImage(image)
  return {
    id,
    name,
    description: description ?? '',
    servings,
    createdById,
    createdByUsername,
    createdByFullname,
    ingredients: ingredients.map(readIngredient),
    // Ägaren ska kunna ta bort en äldre bild även om adressen inte går att visa.
    image: validImage,
    ...(image != null && !validImage ? { invalidImage: true } : {}),
  }
}

export function createRecipeService(client = api) {
  async function getRecipes(path, options) {
    const recipes = await request(() => client.get(path, options))
    requireResponse(Array.isArray(recipes))
    return recipes.map(readRecipe)
  }

  return {
    async getAllRecipes(options) {
      return getRecipes('/recipes', options)
    },

    async getMyRecipes(options) {
      return getRecipes('/recipes/my', options)
    },

    async createRecipe(recipe) {
      const payload = recipePayload(recipe)
      return readRecipe(await request(() => client.post('/recipes', payload)))
    },

    async updateRecipe(id, recipe) {
      requireInput(isId(id))
      const payload = recipePayload(recipe)
      const updated = readRecipe(await request(() => client.put(`/recipes/${id}`, payload)))
      requireResponse(updated.id === id)
      return updated
    },

    async deleteRecipe(id) {
      requireInput(isId(id))
      await request(() => client.delete(`/recipes/${id}`), 204)
    },
  }
}

export default createRecipeService()
