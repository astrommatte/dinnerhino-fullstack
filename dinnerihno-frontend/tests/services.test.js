import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { createApi } from '../src/services/api.js'
import { createUserService } from '../src/services/userService.js'
import { createRecipeService } from '../src/services/recipeService.js'
import { createImageService } from '../src/services/imageService.js'
import { createShoppingListService } from '../src/services/shoppingListService.js'

const password = ' private-test-value A! '
const profile = { firstName: 'Test', lastName: 'Member', username: 'test-member' }
const user = { id: 7, ...profile, role: 'USER', active: true }
const inactive = { ...user, active: false }
const image = { id: 8, url: 'https://images.example.test/dish.png' }
const invalidImages = [
  { ...image, id: 0 },
  { id: 8 },
  { ...image, url: 'invalid URL' },
  { ...image, url: 'javascript:void(0)' },
  { ...image, url: 'https://user:pass@example.test/dish.png' },
]
const file = new File(['image'], 'dish.png', { type: 'image/png' })
const ingredient = { name: 'Carrot', quantity: '2' }
const draft = { name: 'Soup', description: 'Boil', servings: 4, ingredients: [ingredient] }
const recipe = {
  ...draft,
  id: 9,
  createdById: user.id,
  createdByUsername: user.username,
  createdByFullname: 'Test Member',
  ingredients: [{ id: 10, ...ingredient }],
  image,
}
const item = {
  id: 11,
  ingredientName: 'Carrot',
  quantity: '2',
  recipeName: 'Soup',
  recipeServings: 4,
}
const csrf = { data: { headerName: 'X-CSRF-TOKEN', token: 'test-token', accountId: user.id } }
const noContent = { status: 204, data: '' }
const html = { data: '<html>private-test-value</html>' }
const route = ({ method, url }) => method + ' ' + url

function setup(...replies) {
  const calls = []
  const expired = []
  const client = createApi({
    async adapter(config) {
      calls.push(config)
      const reply = replies.shift()
      if (reply instanceof Error) throw reply
      const response = { config, status: 200, headers: {}, ...reply }
      if (response.status >= 400) {
        throw new AxiosError(password, AxiosError.ERR_BAD_REQUEST, config, {}, response)
      }
      return response
    },
  })
  client.setSessionExpiredHandler((...args) => expired.push(args))
  return {
    users: createUserService(client),
    recipes: createRecipeService(client),
    images: createImageService(client),
    shopping: createShoppingListService(client),
    calls,
    expired,
  }
}

function safeError(code) {
  return (error) => {
    assert.equal(error.code, code)
    for (const key of ['isAxiosError', 'config', 'request', 'response', 'cause']) {
      assert.equal(error[key], undefined)
    }
    assert.doesNotMatch(error.message + JSON.stringify(error), /private-test-value|test-token/)
    return true
  }
}

test('profile and admin edits reject weak or oversized passwords before CSRF', async () => {
  const { calls, users } = setup()
  for (const password of [
    'Abcdefgh!',
    'Abcdefgh🍎',
    'abcdefghi!',
    'Abcdefghi1',
    'A!a' + 'å'.repeat(35),
    'A!' + 'a'.repeat(71),
  ]) {
    const input = { ...profile, password }
    await assert.rejects(users.updateProfile(user.id, input), safeError('INVALID_INPUT'))
    await assert.rejects(users.updateUser(user.id, input), safeError('INVALID_INPUT'))
  }
  assert.deepEqual(calls, [])
})

test('admin and personal updates send different fields and never return passwords', async () => {
  const { users, calls } = setup(
    { data: [{ ...inactive, password }] },
    csrf,
    { data: inactive },
    { data: user },
    { data: { ...user, password } },
    noContent,
  )
  assert.deepEqual(await users.getAllUsers(), [inactive])
  assert.deepEqual(await users.updateUser(7, { ...inactive, password: '' }), inactive)
  assert.deepEqual(await users.updateActiveStatus(7, true), user)
  assert.deepEqual(await users.updateProfile(7, { ...inactive, password }), user)
  assert.equal(await users.deleteUser(7), undefined)

  assert.deepEqual(calls.map(route), [
    'get /users',
    'get /auth/csrf',
    'put /users/7',
    'put /users/7/active',
    'put /users/my-page/7',
    'delete /users/7',
  ])
  assert.deepEqual(JSON.parse(calls[2].data), { ...profile, active: false })
  assert.deepEqual(JSON.parse(calls[3].data), { active: true })
  assert.deepEqual(JSON.parse(calls[4].data), { ...profile, password })
})

test('both recipe lists preserve legacy data and report skipped recipes', async () => {
  const valid = { ...recipe, servings: 2_147_483_647 }
  const empty = { ...recipe, id: 12, name: '', servings: -1 }
  const blank = {
    ...recipe,
    id: 13,
    name: '  ',
    servings: -2_147_483_648,
    description: null,
    createdByUsername: null,
    createdByFullname: '  ',
    ingredients: [
      { id: 14, name: 'Salt', quantity: null },
      { id: 15, name: '  ', quantity: null },
      { id: 16, name: null, quantity: ' ' },
    ],
  }
  const incomplete = {
    ...recipe,
    id: 17,
    ingredients: [...recipe.ingredients, { id: 18, name: '  ', quantity: '2' }],
  }
  const data = [valid, null, empty, incomplete, blank]
  const expected = [
    valid,
    empty,
    {
      ...blank,
      description: '',
      createdByUsername: '',
      createdByFullname: '',
      ingredients: [{ id: 14, name: 'Salt', quantity: '' }],
    },
  ]
  const { recipes } = setup({ data: structuredClone(data) }, { data: structuredClone(data) })
  const skipped = []
  const options = { onSkipped: (count) => skipped.push(count) }
  assert.deepEqual(await recipes.getAllRecipes(options), expected)
  assert.deepEqual(await recipes.getMyRecipes(options), expected)
  assert.deepEqual(skipped, [2, 2])
})

test('invalid images leave both recipe lists and updated recipe details intact', async () => {
  const legacy = invalidImages.map((image, index) => ({ ...recipe, id: 20 + index, image }))
  const data = [...legacy, recipe]
  const expected = [...legacy.map((entry) => ({ ...entry, image: null, invalidImage: true })), recipe]
  const { recipes } = setup(
    { data: structuredClone(data) },
    { data: structuredClone(data) },
    csrf,
    { data: structuredClone(legacy[0]) },
  )
  assert.deepEqual(await recipes.getAllRecipes(), expected)
  assert.deepEqual(await recipes.getMyRecipes(), expected)
  assert.deepEqual(await recipes.updateRecipe(legacy[0].id, draft), expected[0])
})

test('invalid images in upload responses still fail validation', async () => {
  for (const data of invalidImages) {
    const { images, calls } = setup(csrf, { data })
    await assert.rejects(images.uploadImage(file, recipe.id), safeError('UNEXPECTED'))
    assert.deepEqual(calls.map(route), ['get /auth/csrf', 'post /images/upload'])
  }
})

test('recipe writes omit owner, image, ingredient IDs and blank ingredients', async () => {
  const input = { ...recipe, ingredients: [...recipe.ingredients, { name: '  ', quantity: '' }] }
  const created = { ...recipe, image: null }
  const { recipes, calls } = setup(
    { data: [{ ...recipe, createdBy: user }] },
    { data: [] },
    csrf,
    { data: created },
    { data: recipe },
    noContent,
  )
  const { signal } = new AbortController()
  assert.deepEqual(await recipes.getAllRecipes({ signal }), [recipe])
  assert.deepEqual(await recipes.getMyRecipes(), [])
  assert.deepEqual(await recipes.createRecipe(input), created)
  assert.deepEqual(await recipes.updateRecipe(9, input), recipe)
  assert.equal(await recipes.deleteRecipe(9), undefined)

  assert.equal(calls[0].signal, signal)
  assert.deepEqual(calls.map(route), [
    'get /recipes',
    'get /recipes/my',
    'get /auth/csrf',
    'post /recipes',
    'put /recipes/9',
    'delete /recipes/9',
  ])
  assert.deepEqual(JSON.parse(calls[3].data), draft)
  assert.deepEqual(JSON.parse(calls[4].data), draft)
})

test('image uploads and shopping list writes share one CSRF token', async () => {
  const { images, shopping, calls } = setup(
    {
      data: [
        { ...item, id: 12, ingredientName: '  ', quantity: null },
        { ...item, user },
        { ...item, id: 13, ingredientName: null, quantity: ' ' },
        { ...item, id: 14, ingredientName: ' ', quantity: '1 dl' },
        { ...item, id: 15, ingredientName: null, quantity: '2 g' },
      ],
    },
    csrf,
    { data: { ...image, publicId: 'private' } },
    { data: 'Bilden har tagits bort från receptet.' },
    { data: '' },
    { data: '' },
  )
  assert.deepEqual(await shopping.getShoppingList(), [
    item,
    { ...item, id: 14, ingredientName: '', quantity: '1 dl' },
    { ...item, id: 15, ingredientName: '', quantity: '2 g' },
  ])
  assert.deepEqual(await images.uploadImage(file, 9), image)
  assert.equal(await images.deleteRecipeImage(9), undefined)
  assert.equal(await shopping.addRecipe(9), undefined)
  assert.equal(await shopping.clearShoppingList(), undefined)

  assert.deepEqual(calls.map(route), [
    'get /shopping-list',
    'get /auth/csrf',
    'post /images/upload',
    'delete /images/recipe/9',
    'post /shopping-list/add/9',
    'delete /shopping-list/clear',
  ])
  for (const call of calls.slice(2)) {
    assert.equal(call.headers.get('X-CSRF-TOKEN'), 'test-token')
    assert.equal(call.headers.has('Authorization'), false)
  }
  const form = calls[2].data
  assert.ok(form instanceof FormData)
  assert.deepEqual([...form.keys()].sort(), ['file', 'recipeId'])
  assert.equal(form.get('recipeId'), '9')
  assert.equal(form.get('file').name, file.name)
  assert.equal(await form.get('file').text(), await file.text())
  assert.ok(calls[4].data == null)
})

test('invalid IDs, fields and files fail before fetching CSRF', async () => {
  const { users, recipes, images, shopping, calls } = setup()
  const invalid = safeError('INVALID_INPUT')
  for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '9', '1/active', null]) {
    await assert.rejects(users.updateUser(id, user), invalid)
    await assert.rejects(users.updateProfile(id, profile), invalid)
    await assert.rejects(users.updateActiveStatus(id, true), invalid)
    await assert.rejects(users.deleteUser(id), invalid)
    await assert.rejects(recipes.updateRecipe(id, draft), invalid)
    await assert.rejects(recipes.deleteRecipe(id), invalid)
    await assert.rejects(images.uploadImage(file, id), invalid)
    await assert.rejects(images.deleteRecipeImage(id), invalid)
    await assert.rejects(shopping.addRecipe(id), invalid)
  }
  await assert.rejects(users.updateActiveStatus(7, 'false'), invalid)
  for (const fields of [
    { ingredients: {} },
    { name: '' },
    { name: '  ' },
    { name: 7 },
    { servings: -1 },
    { servings: 1.5 },
  ]) {
    const input = { ...draft, ...fields }
    await assert.rejects(recipes.createRecipe(input), invalid)
    await assert.rejects(recipes.updateRecipe(9, input), invalid)
  }
  await assert.rejects(images.uploadImage(new Blob(['text'], { type: 'text/plain' }), 9), invalid)
  const oversized = new Blob([new Uint8Array(2 * 1024 * 1024 + 1)], { type: 'image/png' })
  await assert.rejects(images.uploadImage(oversized, 9), invalid)
  assert.equal(calls.length, 0)
})

test('unexpected success statuses, HTML and invalid DTOs are rejected', async () => {
  const recipeList = (fields) => ({ data: [{ ...recipe, ...fields }] })
  for (const [run, ...replies] of [
    [(s) => s.users.getAllUsers(), html],
    [(s) => s.users.updateProfile(7, profile), csrf, { data: { ...user, id: 8 } }],
    [(s) => s.users.updateActiveStatus(7, false), csrf, { data: user }],
    [(s) => s.users.deleteUser(7), csrf, { status: 200 }],
    [(s) => s.users.deleteUser(7), csrf, { status: 204, data: 'unexpected' }],
    [(s) => s.recipes.getMyRecipes(), { data: [null] }],
    [(s) => s.recipes.getAllRecipes(), recipeList({ id: 0 })],
    [(s) => s.recipes.getAllRecipes(), recipeList({ name: null })],
    [(s) => s.recipes.getMyRecipes(), recipeList({ name: 7 })],
    [(s) => s.recipes.getMyRecipes(), recipeList({ description: false })],
    [(s) => s.recipes.getAllRecipes(), recipeList({ ingredients: [null], image: { id: 8 } })],
    [(s) => s.recipes.getAllRecipes(), recipeList({ servings: '4' })],
    [(s) => s.recipes.getAllRecipes(), recipeList({ servings: 1.5 })],
    [(s) => s.recipes.getMyRecipes(), recipeList({ servings: -2_147_483_649 })],
    [(s) => s.recipes.getMyRecipes(), recipeList({ servings: 2_147_483_648 })],
    [(s) => s.recipes.createRecipe(draft), csrf, { status: 201, data: recipe }],
    [(s) => s.recipes.createRecipe(draft), csrf, { data: { ...recipe, createdByUsername: null } }],
    [
      (s) => s.recipes.updateRecipe(9, draft),
      csrf,
      { data: { ...recipe, ingredients: [{ id: 10, name: ' ', quantity: '' }] } },
    ],
    [(s) => s.recipes.updateRecipe(9, draft), csrf, { data: { ...recipe, id: 10 } }],
    [(s) => s.recipes.deleteRecipe(9), csrf, { status: 200 }],
    [(s) => s.recipes.deleteRecipe(9), csrf, { status: 204, data: 'unexpected' }],
    [(s) => s.images.deleteRecipeImage(9), csrf, html],
    [(s) => s.shopping.getShoppingList(), { data: [{ ...item, id: 0 }] }],
    [(s) => s.shopping.addRecipe(9), csrf, html],
    [(s) => s.shopping.clearShoppingList(), csrf, noContent],
  ]) {
    const services = setup(...replies)
    await assert.rejects(run(services), safeError('UNEXPECTED'))
    assert.equal(services.calls.length, replies.length)
  }
})

test('failures hide credentials and only 401 expires the session', async () => {
  for (const [code, ...replies] of [
    ['INVALID_INPUT', csrf, { status: 400 }],
    ['UNAUTHORIZED', { status: 401 }],
    ['UNAUTHORIZED', csrf, { status: 401 }],
    ['FORBIDDEN', csrf, { status: 403 }],
    ['CSRF_INVALID', csrf, { status: 403, headers: { 'x-error-code': 'CSRF_INVALID' } }],
    ['NOT_FOUND', csrf, { status: 404 }],
    ['CONFLICT', csrf, { status: 409, data: password }],
    ['UNEXPECTED', csrf, { status: 500, data: password }],
    ['NETWORK', csrf, new AxiosError(password, AxiosError.ERR_NETWORK)],
  ]) {
    const { users, calls, expired } = setup(...replies)
    await assert.rejects(users.updateProfile(7, { ...profile, password }), safeError(code))
    assert.deepEqual(expired, code === 'UNAUTHORIZED' ? [[]] : [])
    assert.equal(calls.length, replies.length)
  }
})

test('canceled reads never reach the adapter', async () => {
  const { users, recipes, shopping, calls } = setup()
  const options = { signal: AbortSignal.abort() }
  const canceled = safeError('ERR_CANCELED')
  await assert.rejects(users.getAllUsers(options), canceled)
  await assert.rejects(recipes.getAllRecipes(options), canceled)
  await assert.rejects(recipes.getMyRecipes(options), canceled)
  await assert.rejects(shopping.getShoppingList(options), canceled)
  assert.equal(calls.length, 0)
})
