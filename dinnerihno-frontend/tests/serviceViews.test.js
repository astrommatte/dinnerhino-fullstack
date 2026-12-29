import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { view } from './helpers/view.js'

const member = {
  id: 7,
  username: 'test',
  firstName: 'Test',
  lastName: 'Member',
  role: 'USER',
  active: true,
}
const admin = { ...member, id: 8, username: 'admin', role: 'ADMIN' }
const soup = { id: 9, name: 'Soup', description: 'Boil', servings: 2, ingredients: [] }
const file = new File(['image'], 'dish.png', { type: 'image/png' })

function setup(file, bindings, globals) {
  const controller = new AbortController()
  let sameSession = true
  const scope = {
    signal: controller.signal,
    sameSession: () => sameSession,
    isCurrent: () => sameSession && !controller.signal.aborted,
  }
  let mount
  let accept
  const confirm = (callback) => {
    accept = callback
  }
  const messages = []
  const loading = []
  const redirects = []
  const { state } = view(file, bindings, {
    onMounted(callback) {
      mount = callback
    },
    useSessionScope: () => scope,
    useRecipeStore: () => ({ removePending() {} }),
    useConfirmationStore: () => ({
      confirm2: confirm,
      confirmDeleteUser: (_, callback) => confirm(callback),
      confirmActivateToggleUser: (_, callback) => confirm(callback),
    }),
    useToaster: () => ({
      showSuccessToast: () => messages.push('success'),
      showErrorToast: () => messages.push('error'),
      showInfoToast: () => messages.push('info'),
    }),
    showLoading: () => loading.push('start'),
    hideLoading: () => loading.push('end'),
    router: { replace: async (target) => redirects.push(target) },
    ...globals,
  })
  return {
    state,
    messages,
    loading,
    redirects,
    signal: scope.signal,
    mount: () => mount(),
    accept: () => accept(),
    unmount: () => controller.abort(),
    changeSession() {
      sameSession = false
      controller.abort()
    },
  }
}

function adminView({ applyUserUpdate = () => false, ...actions } = {}) {
  const users = []
  const recipes = []
  const signals = []
  const ui = setup('views/AdminView.vue', 'saveEdit, toggleActive, deleteUser', {
    authStore: { user: admin, applyUserUpdate },
    useUserListStore: () => ({ setUserList: (list) => users.push(list) }),
    useRecipeStore: () => ({ setRecipes: (list) => recipes.push(list) }),
    userService: {
      async getAllUsers({ signal }) {
        signals.push(signal)
        return [member]
      },
      ...actions,
    },
    recipeService: {
      async getAllRecipes({ signal }) {
        signals.push(signal)
        return [soup]
      },
    },
  })
  return { ...ui, users, recipes, signals }
}

test('admin loads both lists and refreshes users after confirmed changes', async () => {
  const writes = []
  const ui = adminView({
    async updateUser(id, input) {
      writes.push(['edit', id, input.firstName])
      return { ...member, firstName: input.firstName }
    },
    async updateActiveStatus(id, active) {
      writes.push(['active', id, active])
      return { ...member, active }
    },
    async deleteUser(id) {
      writes.push(['delete', id])
    },
  })
  await ui.mount()
  await setImmediate()
  assert.equal(ui.signals.length, 2)
  assert.ok(ui.signals.every((signal) => signal === ui.signal))
  assert.deepEqual(ui.users, [[member]])
  assert.deepEqual(ui.recipes, [[soup]])

  await ui.state.saveEdit({ ...member, firstName: 'Edited' })
  await ui.state.toggleActive(member)
  assert.deepEqual(writes, [['edit', member.id, 'Edited']])
  await ui.accept()
  await ui.state.deleteUser(member)
  assert.deepEqual(writes[1], ['active', member.id, false])
  assert.equal(writes.length, 2)
  await ui.accept()
  assert.deepEqual(writes[2], ['delete', member.id])
  assert.equal(ui.users.length, 4)
  assert.ok(!ui.messages.includes('error'))
})

test('old admin responses and confirmations cannot affect a new session', async () => {
  const deleted = []
  const ui = adminView({ deleteUser: async (id) => deleted.push(id) })
  await ui.state.deleteUser(member)
  ui.mount()
  ui.changeSession()
  await ui.accept()
  await setImmediate()
  assert.equal(ui.signals.length, 2)
  assert.deepEqual(ui.users, [])
  assert.deepEqual(ui.recipes, [])
  assert.deepEqual(deleted, [])
  assert.deepEqual(ui.messages, [])
})

test('changing the admin password requires login even after unmount', async () => {
  const updates = []
  const ui = adminView({
    updateUser: async () => admin,
    applyUserUpdate: (...args) => {
      updates.push(args)
      return true
    },
  })
  const pending = ui.state.saveEdit({ ...admin, password: 'test-input' })
  ui.unmount()
  await pending
  assert.deepEqual(updates, [[admin, true]])
  assert.deepEqual(ui.redirects, ['/login'])
  assert.deepEqual(ui.signals, [])
})

function profile() {
  const writes = []
  const updates = []
  const ui = setup('components/MyPageCard.vue', 'user, updateUser', {
    authStore: {
      user: member,
      applyUserUpdate(updated, passwordChanged) {
        updates.push([updated, passwordChanged])
        return passwordChanged
      },
    },
    userService: {
      async updateProfile(id, input) {
        writes.push([id, input.firstName, input.password])
        return { ...member, firstName: input.firstName.trim() }
      },
    },
  })
  ui.mount()
  return { ...ui, writes, updates }
}

test('profile uses the returned user and clears the password after submission', async () => {
  const ui = profile()
  ui.state.user.firstName = ' Updated '
  await ui.state.updateUser()
  assert.deepEqual(ui.updates, [[{ ...member, firstName: 'Updated' }, false]])
  assert.deepEqual(ui.redirects, [])
  ui.state.user.password = 'test-input'
  await ui.state.updateUser()
  assert.equal(ui.writes[1][0], member.id)
  assert.equal(ui.writes[1][2], 'test-input')
  assert.equal(ui.updates[1][1], true)
  assert.equal(ui.state.user.password, '')
  assert.deepEqual(ui.redirects, ['/login'])
})

test('late profile writes only affect the session that submitted them', async () => {
  for (const changeAccount of [false, true]) {
    const ui = profile()
    ui.state.user.password = 'test-input'
    const pending = ui.state.updateUser()
    if (changeAccount) ui.changeSession()
    else ui.unmount()
    await pending
    assert.equal(ui.writes.length, 1)
    assert.equal(ui.updates.length, changeAccount ? 0 : 1)
    assert.deepEqual(ui.redirects, changeAccount ? [] : ['/login'])
    assert.deepEqual(ui.loading, ['start', 'end'])
  }
})

test('late recipe lists stay out of the next session', async () => {
  const signals = []
  async function getRecipes({ signal }) {
    signals.push(signal)
    return [soup]
  }
  const ui = setup('views/MyRecipesView.vue', 'recipes, allRecipes', {
    recipeService: { getMyRecipes: getRecipes, getAllRecipes: getRecipes },
  })
  const pending = ui.mount()
  ui.changeSession()
  await pending
  assert.equal(signals.length, 2)
  assert.ok(signals.every((signal) => signal === ui.signal && signal.aborted))
  assert.equal(ui.state.recipes.length, 0)
  assert.equal(ui.state.allRecipes.length, 0)
  assert.deepEqual(ui.messages, [])
  assert.deepEqual(ui.loading, ['start', 'start', 'end', 'end'])
})

test('a late initial response cannot overwrite lists refreshed after saving', async () => {
  let finish
  const initial = new Promise((resolve) => {
    finish = resolve
  })
  const mine = [initial, [soup]]
  const all = [initial, [soup]]
  const ui = setup('views/MyRecipesView.vue', 'recipes, allRecipes, onRecipeSaved', {
    recipeService: {
      getMyRecipes: async () => mine.shift(),
      getAllRecipes: async () => all.shift(),
    },
  })
  const pending = ui.mount()
  await ui.state.onRecipeSaved()
  finish([])
  await pending
  assert.deepEqual(ui.state.recipes, [soup])
  assert.deepEqual(ui.state.allRecipes, [soup])
})

test('my recipes remain listed until deletion succeeds', async () => {
  const other = { ...soup, id: 11, name: 'Salad' }
  const deleted = []
  const removed = []
  const ui = setup('views/MyRecipesView.vue', 'recipes, allRecipes, deleteRecipe', {
    useRecipeStore: () => ({ removePending: (id) => removed.push(id) }),
    recipeService: {
      getMyRecipes: async () => [soup],
      getAllRecipes: async () => [soup, other],
      async deleteRecipe(id) {
        deleted.push(id)
        if (deleted.length === 1) throw new Error('test failure')
      },
    },
  })
  await ui.mount()
  await setImmediate()
  assert.deepEqual(ui.state.recipes, [soup])
  assert.deepEqual(ui.state.allRecipes, [soup, other])
  await ui.state.deleteRecipe(soup.id)
  assert.deepEqual(deleted, [])
  assert.deepEqual(removed, [])
  await ui.accept()
  assert.deepEqual(removed, [])
  assert.deepEqual(ui.state.recipes, [soup])
  assert.deepEqual(ui.state.allRecipes, [soup, other])
  assert.ok(ui.messages.includes('error'))

  await ui.state.deleteRecipe(soup.id)
  await ui.accept()
  assert.deepEqual(deleted, [soup.id, soup.id])
  assert.deepEqual(removed, [soup.id])
  assert.equal(ui.state.recipes.length, 0)
  assert.deepEqual(ui.state.allRecipes, [other])
})

function recipeForm({ existingRecipe = null, allRecipes = [], fail = null } = {}) {
  const calls = []
  const events = []
  const action = (name, result) => async (...args) => {
    calls.push([name, ...args])
    if (name === fail) throw new Error('test failure')
    return result
  }
  const bindings = 'recipe, onImageSelect, removeImage, submitRecipe'
  const ui = setup('components/RecipeForm.vue', bindings, {
    defineProps: () => ({ existingRecipe, allRecipes }),
    defineEmits: () => (...args) => events.push(args),
    recipeService: {
      createRecipe: action('create', soup),
      updateRecipe: action('update', existingRecipe),
    },
    imageService: {
      uploadImage: action('upload', { id: 10, url: 'https://example.test/dish.png' }),
      deleteRecipeImage: action('remove'),
    },
  })
  if (!existingRecipe) ui.state.recipe.name = soup.name
  return { ...ui, calls, events }
}

test('saving a new recipe uploads the chosen file against the returned recipe ID', async () => {
  const ui = recipeForm()
  ui.state.onImageSelect({ files: [file] })
  await ui.state.submitRecipe()
  assert.equal(ui.calls[0][0], 'create')
  assert.equal(ui.calls[0][1].name, soup.name)
  assert.deepEqual(ui.calls.slice(1), [['upload', file, soup.id]])
  assert.equal(ui.calls[1][1], file)
  assert.deepEqual(ui.events, [['saved']])
  assert.equal(ui.state.recipe.name, '')
})

test('an edit can keep its own name, but a new recipe cannot reuse it', async () => {
  const create = recipeForm({ allRecipes: [soup] })
  create.state.recipe.name = ' SOUP '
  await create.state.submitRecipe()
  assert.deepEqual(create.calls, [])
  assert.deepEqual(create.events, [])
  assert.ok(create.messages.includes('error'))

  const edit = recipeForm({ existingRecipe: soup, allRecipes: [soup] })
  edit.state.recipe.servings = 4
  await edit.state.submitRecipe()
  assert.equal(edit.calls.length, 1)
  assert.deepEqual(edit.calls[0].slice(0, 2), ['update', soup.id])
  assert.equal(edit.calls[0][2].servings, 4)
  assert.deepEqual(edit.events, [['saved']])
})

test('the form emits saved only after a recipe write, even if the image fails', async () => {
  for (const fail of ['create', 'upload']) {
    const ui = recipeForm({ fail })
    ui.state.onImageSelect({ files: [file] })
    await ui.state.submitRecipe()
    const actions = ui.calls.map(([action]) => action)
    assert.deepEqual(actions, fail === 'create' ? ['create'] : ['create', 'upload'])
    assert.deepEqual(ui.events, fail === 'create' ? [] : [['saved']])
    assert.ok(ui.messages.includes('error'))
    assert.ok(!ui.messages.includes('success'))
    assert.deepEqual(ui.loading, ['start', 'end'])
  }
})

test('leaving the form during a save prevents a follow-up upload and stale events', async () => {
  const ui = recipeForm()
  ui.state.onImageSelect({ files: [file] })
  const pending = ui.state.submitRecipe()
  ui.unmount()
  await pending
  assert.deepEqual(
    ui.calls.map(([action]) => action),
    ['create'],
  )
  assert.deepEqual(ui.events, [])
  assert.deepEqual(ui.loading, ['start', 'end'])
})

test('the owner can remove an unreadable image before selecting its replacement', async () => {
  const ui = recipeForm({ existingRecipe: { ...soup, image: null, invalidImage: true } })
  await ui.state.removeImage()
  assert.deepEqual(ui.calls, [])
  await ui.accept()
  assert.equal(ui.state.recipe.invalidImage, undefined)
  assert.deepEqual(ui.calls, [['remove', soup.id]])
  assert.deepEqual(ui.events, [['imageDeleted', soup.id]])
  ui.state.onImageSelect({ files: [file] })
  await ui.state.submitRecipe()
  assert.deepEqual(ui.calls.at(-1), ['upload', file, soup.id])
})

test('only a successful confirmed image removal notifies the parent', async () => {
  const existingRecipe = { ...soup, image: { id: 10, url: 'https://example.test/dish.png' } }
  for (const fail of ['remove', null]) {
    const ui = recipeForm({ existingRecipe, fail })
    await ui.state.removeImage()
    assert.deepEqual(ui.calls, [])
    await ui.accept()
    assert.deepEqual(ui.calls, [['remove', soup.id]])
    assert.equal(ui.state.recipe.image?.id ?? null, fail ? 10 : null)
    assert.deepEqual(ui.events, fail ? [] : [['imageDeleted', soup.id]])
  }
})
