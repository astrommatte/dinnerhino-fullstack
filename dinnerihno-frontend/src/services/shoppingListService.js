import api from './api.js'
import {
  isId,
  isText,
  request,
  requireEmpty,
  requireInput,
  requireResponse,
} from './serviceUtils.js'

function readItem(item) {
  requireResponse(isId(item?.id))
  const { id, ingredientName, quantity, recipeName, recipeServings } = item
  requireResponse(ingredientName === null || typeof ingredientName === 'string')
  requireResponse(quantity == null || typeof quantity === 'string')
  requireResponse(recipeName == null || typeof recipeName === 'string')
  requireResponse(Number.isInteger(recipeServings))

  // Äldre recept kan ha lämnat en tom rad. Behåll alltid en angiven mängd.
  const name = isText(ingredientName) ? ingredientName : ''
  if (!name) {
    requireResponse(quantity !== undefined)
    if (!isText(quantity)) return null
  }
  return {
    id,
    ingredientName: name,
    quantity: quantity ?? '',
    recipeName: recipeName ?? null,
    recipeServings,
  }
}

export function createShoppingListService(client = api) {
  return {
    async getShoppingList(options) {
      const items = await request(() => client.get('/shopping-list', options))
      requireResponse(Array.isArray(items))
      return items.map(readItem).filter((item) => item !== null)
    },

    async addRecipe(recipeId) {
      requireInput(isId(recipeId))
      const data = await request(() => client.post(`/shopping-list/add/${recipeId}`, null))
      requireEmpty(data)
    },

    async clearShoppingList() {
      const data = await request(() => client.delete('/shopping-list/clear'))
      requireEmpty(data)
    },
  }
}

export default createShoppingListService()
