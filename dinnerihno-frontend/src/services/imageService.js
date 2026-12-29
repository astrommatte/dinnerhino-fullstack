import api from './api.js'
import { isId, isText, request, requireInput, requireResponse } from './serviceUtils.js'

const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const maxSize = 2 * 1024 * 1024

function isImageUrl(value) {
  if (!isText(value)) return false
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}

export function readImage(data) {
  if (!isId(data?.id) || !isImageUrl(data.url)) return null
  return { id: data.id, url: data.url }
}

export function createImageService(client = api) {
  return {
    async uploadImage(file, recipeId) {
      requireInput(isId(recipeId) && file instanceof Blob)
      requireInput(imageTypes.has(file.type) && file.size > 0 && file.size <= maxSize)

      const form = new FormData()
      form.append('file', file)
      form.append('recipeId', String(recipeId))
      const image = readImage(await request(() => client.post('/images/upload', form)))
      requireResponse(image !== null)
      return image
    },

    async deleteRecipeImage(recipeId) {
      requireInput(isId(recipeId))
      const message = await request(() => client.delete(`/images/recipe/${recipeId}`))
      // Bildkontrollern bekräftar med text. En HTML-sida från proxyn är inget kvitto.
      requireResponse(isText(message) && !message.trimStart().startsWith('<'))
    },
  }
}

export default createImageService()
