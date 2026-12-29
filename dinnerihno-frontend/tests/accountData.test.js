import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createPinia, setActivePinia, disposePinia } from 'pinia'
import { effectScope, watch } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { installAuthGuard } from '../src/router/authGuard.js'
import { createApi } from '../src/services/api.js'
import { createAuthService } from '../src/services/authService.js'
import { createAuthStore } from '../src/stores/useAuthStore.js'
import { useRecipeStore } from '../src/stores/useRecipeStore.js'
import { useShoppingListStore } from '../src/stores/useShoppingListStore.js'
import { useUserListStore } from '../src/stores/useUserStore.js'
import { useSessionScope } from '../src/stores/useSessionScope.js'
import { showLoading, hideLoading, isLoading } from '../src/stores/useLoadingStore.js'
import { view } from './helpers/view.js'

const admin = {
  id: 8,
  username: 'admin',
  firstName: 'A',
  lastName: 'One',
  active: true,
  role: 'ADMIN',
}
const member = { ...admin, id: 19, username: 'member', role: 'USER' }
const soup = {
  id: 11,
  name: 'Soup',
  description: 'Boil',
  ingredients: [{ name: 'Salt', quantity: '1', isAlreadyAtHome: true }],
}
const salt = { id: 31, ingredientName: 'Salt' }

function replaceGlobal(t, name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete globalThis[name]
  })
}

function storageEvents(t) {
  const events = new EventTarget()
  for (const name of ['addEventListener', 'removeEventListener']) {
    replaceGlobal(t, name, events[name].bind(events))
  }
  return (key = 'likedRecipes:8') => {
    const event = new Event('storage')
    const storageArea = globalThis.localStorage
    const newValue = storageArea.getItem(key)
    events.dispatchEvent(Object.assign(event, { key, storageArea, newValue }))
  }
}

function pdfData(t, tab) {
  const pdf = []
  t.mock.method(tab.recipes, 'downloadAllRecipesPDF', (recipes) => pdf.push(...recipes))
  const table = tab.screen('components/ShoppingListTable.vue', 'downloadAllRecipes')
  table.state.downloadAllRecipes()
  return pdf
}

function deferred() {
  let resolve, reject
  const promise = new Promise((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

async function setup(t, saved = {}, { sharedStorage, locks } = {}) {
  const storage = sharedStorage ?? {
    getItem: (key) => saved[key] ?? null,
    setItem: (key, value) => (saved[key] = value),
    removeItem: (key) => delete saved[key],
  }
  if (!sharedStorage) {
    replaceGlobal(t, 'localStorage', storage)
    replaceGlobal(t, 'navigator', { locks })
  }
  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))
  let profile = admin
  const notifications = []
  const channel = { postMessage: (event) => notifications.push(event) }
  const api = createApi({
    async adapter(config) {
      if (config.url === '/auth/csrf') {
        return { status: 200, data: { token: 'test', headerName: 'X-CSRF-TOKEN' }, config }
      }
      if (config.url === '/auth/logout') return { status: 204, config }
      if (config.url === '/auth/me') return { status: 200, data: profile, config }
      throw new Error('Unplanned call')
    },
  })
  const auth = createAuthStore(createAuthService(api, channel), storage)(pinia)
  async function restore(next) {
    profile = next
    await auth.restoreSession()
  }
  const recipes = useRecipeStore()
  const list = useShoppingListStore()
  const users = useUserListStore()
  await restore(admin)
  const messages = []
  const visits = []
  let accept
  function screen(file, bindings, overrides) {
    // Each simulated tab owns its stores even if another tab was opened more recently.
    setActivePinia(pinia)
    const scope = effectScope()
    t.after(() => scope.stop())
    const { state, props } = scope.run(() =>
      view(file, bindings, {
        useSessionScope,
        useRecipeStore,
        useShoppingListStore,
        showLoading,
        hideLoading,
        useConfirmationStore: () => ({
          confirm2(callback) {
            accept = callback
          },
        }),
        useToaster: () => ({
          showErrorToast: (message) => messages.push(['error', message]),
          showSuccessToast: (message) => messages.push(['success', message]),
          showInfoToast: (message) => messages.push(['info', message]),
        }),
        router: { push: (path) => visits.push(path) },
        ...overrides,
      }),
    )
    return { state, props, unmount: () => scope.stop(), accept: () => accept() }
  }
  const swipe = (addRecipe) =>
    screen('components/SwipeCard.vue', 'submit, reset, like, toggleAtHome, currentRecipe', {
      shoppingListService: { addRecipe },
    })
  const table = (clearShoppingList) =>
    screen('components/ShoppingListTable.vue', 'deleteShoppingList', {
      shoppingListService: { clearShoppingList },
    })
  function choose(...ids) {
    for (const id of ids) {
      recipes.setRecipes([{ ...structuredClone(soup), id }])
      recipes.likeCurrentRecipe()
    }
  }
  return {
    auth,
    api,
    restore,
    recipes,
    users,
    list,
    saved,
    openTab: () => setup(t, saved, { sharedStorage: storage }),
    notifications,
    screen,
    swipe,
    table,
    choose,
    messages,
    visits,
  }
}

test('switches A to B to A without sharing or adopting unowned selections', async (t) => {
  const legacy = { likedRecipes: '[{}]', completedItems: '[0]', overriddenItems: '[{}]' }
  const { auth, restore, list, users, recipes, saved, choose } = await setup(t, { ...legacy })
  assert.deepEqual(recipes.likedRecipes, [])
  assert.deepEqual(list.completedItems, [])
  users.setUserList([member])
  choose(11)
  recipes.markSubmitted(11)
  list.setShoppingList([salt])
  list.toggleItem(salt.id)
  assert.ok(recipes.isMarkedAsAtHome('salt'))
  await restore(member)
  assert.deepEqual(users.users, [])
  assert.deepEqual(recipes.likedRecipes, [])
  assert.deepEqual(recipes.recipes, [])
  assert.equal(recipes.loopEvent, 0)
  assert.deepEqual(Array.from(list.ingredients), [])
  assert.deepEqual(list.completedItems, [])
  assert.equal(recipes.isMarkedAsAtHome('Salt'), false)
  choose(12)
  await auth.logout()
  assert.deepEqual(recipes.likedRecipes, [])
  await restore(admin)
  assert.deepEqual(
    recipes.submittedRecipes.map((r) => r.id),
    [11],
  )
  assert.equal(recipes.isMarkedAsAtHome('Salt'), true)
  assert.deepEqual(list.completedItems, [salt.id])
  assert.equal(JSON.parse(saved['likedRecipes:19'])[0].id, 12)
  for (const [key, value] of Object.entries(legacy)) assert.equal(saved[key], value)
})

test('role loss clears admin results, harmless edits retain choices, credential changes require login', async (t) => {
  const { auth, restore, list, users, recipes, choose, notifications } = await setup(t)
  choose(11)
  users.setUserList([member])
  const scope = effectScope()
  const current = scope.run(useSessionScope)
  assert.equal(auth.applyUserUpdate(member, true), false)
  assert.equal(auth.applyUserUpdate({ ...admin, firstName: 'New' }, false), false)
  assert.equal(auth.user.firstName, 'New')
  assert.equal(current.isCurrent(), true)
  await restore({ ...admin, role: 'USER' })
  assert.equal(current.signal.aborted, true)
  assert.deepEqual(users.users, [])
  assert.equal(recipes.likedRecipes.length, 1)
  list.setShoppingList([salt])
  assert.equal(auth.applyUserUpdate({ ...admin, username: 'renamed' }, false), true)
  assert.equal(auth.user, null)
  assert.deepEqual(Array.from(list.ingredients), [])
  await restore(admin)
  assert.equal(auth.applyUserUpdate(admin, true), true)
  assert.equal(auth.user, null)
  assert.deepEqual(notifications, ['session-changed', 'session-changed'])
  scope.stop()
})

test('another tab invalidates open views without logging the other tab out', async (t) => {
  const { auth, api, choose, recipes, notifications } = await setup(t)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/recipes', name: 'recipes', component: {}, meta: { requiresAuth: true } },
      { path: '/login', name: 'login', component: {}, meta: { guestOnly: true } },
    ],
  })
  let changed
  installAuthGuard(router, auth, api, {
    addEventListener(event, handler) {
      assert.equal(event, 'message')
      changed = handler
    },
  })
  await router.push('/recipes')
  choose(11)
  await changed({ data: 'session-changed' })
  assert.equal(router.currentRoute.value.name, 'login')
  assert.equal(auth.isLoggedIn, false)
  assert.deepEqual(recipes.likedRecipes, [])
  assert.deepEqual(notifications, [])
})

test('corrupt and blocked browser storage cannot expose another account or block sign out', async (t) => {
  const { auth, recipes, list, choose, restore } = await setup(t, {
    'likedRecipes:8': '[null,{"id":1}]',
    'completedItems:8': '{',
  })
  assert.deepEqual(recipes.likedRecipes, [])
  assert.deepEqual(list.completedItems, [])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('blocked')
    },
  })
  choose(11)
  assert.equal(recipes.likedRecipes.length, 1)
  await restore(member)
  assert.deepEqual(recipes.likedRecipes, [])
  await auth.logout()
  assert.equal(auth.user, null)
})

test('a tab that missed the storage event rechecks confirmations before submitting', async (t) => {
  const first = await setup(t)
  first.choose(11)
  const second = await first.openTab()
  const sent = []
  const add = async (id) => sent.push(id)
  const a = first.swipe(add).state
  const b = second.swipe(add).state
  assert.equal(second.recipes.likedRecipes[0].submitted, false)
  await a.submit()
  assert.equal(first.recipes.submittedRecipes[0].id, 11)
  assert.equal(second.recipes.submittedRecipes.length, 0)
  await b.submit()
  assert.deepEqual(sent, [11])
  assert.equal(second.recipes.submittedRecipes[0].id, 11)
})

test('simultaneous submits in two tabs share the lock and only send once', async (t) => {
  const queues = new Map()
  const locks = {
    request(name, { signal }, callback) {
      const queued = (queues.get(name) ?? Promise.resolve()).then(() => {
        signal.throwIfAborted()
        return callback()
      })
      queues.set(name, queued)
      return queued
    },
  }
  const first = await setup(t, {}, { locks })
  first.choose(11, 12)
  const second = await first.openTab()
  const sent = []
  const add = async (id) => sent.push(id)
  const a = first.swipe(add).state
  const b = second.swipe(add).state
  await Promise.all([a.submit(), b.submit()])
  assert.equal(queues.size, 1)
  assert.deepEqual(sent, [11, 12])
  assert.equal(first.recipes.submittedRecipes.length, 2)
  assert.equal(second.recipes.submittedRecipes.length, 2)
})

test('an account switch cancels a queued submission before any writes', async (t) => {
  let waiting
  const locks = {
    request(name, { signal }) {
      waiting = signal
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    },
  }
  const tab = await setup(t, {}, { locks })
  tab.choose(11)
  const sent = []
  const pending = tab.swipe(async (id) => sent.push(id)).state.submit()
  assert.equal(waiting.aborted, false)
  await tab.restore(member)
  await pending
  assert.equal(waiting.aborted, true)
  assert.deepEqual(sent, [])
  assert.deepEqual(tab.visits, [])
  assert.equal(isLoading.value, false)
})

test('storage events update confirmed selections and clear marks on an open card', async (t) => {
  const first = await setup(t)
  first.choose(11)
  const notify = storageEvents(t)
  const second = await first.openTab()
  const key = 'likedRecipes:8'
  second.recipes.setRecipes([structuredClone(soup)])
  first.recipes.markSubmitted(11)
  notify()
  await setImmediate()
  assert.equal(second.recipes.submittedRecipes[0].id, 11)
  assert.equal(second.recipes.recipes[0].ingredients[0].isAlreadyAtHome, true)

  first.recipes.clearSubmitted()
  notify()
  await setImmediate()
  assert.deepEqual(second.recipes.likedRecipes, [])
  assert.equal(second.recipes.recipes[0].ingredients[0].isAlreadyAtHome, false)
  assert.equal(first.saved[key], undefined)
})

test('deleting a pending recipe leaves later choices ready to submit', async (t) => {
  const tab = await setup(t)
  tab.choose(11, 12, 13)
  const deleted = []
  const mine = tab.screen('views/MyRecipesView.vue', 'deleteRecipe', {
    onMounted() {},
    recipeService: { deleteRecipe: async (id) => deleted.push(id) },
  })
  mine.state.deleteRecipe(11)
  const pending = mine.accept()
  mine.unmount()
  await pending
  assert.deepEqual(deleted, [11])
  const sent = []
  const next = await tab.openTab()
  await next.swipe(async (id) => sent.push(id)).state.submit()
  assert.deepEqual(sent, [12, 13])
  assert.deepEqual(next.visits, ['/shoppinglist'])
})

test('removing a failed choice keeps earlier confirmations and later choices', async (t) => {
  const tab = await setup(t)
  tab.choose(11, 12, 13)
  const sent = []
  const ui = tab.screen('components/SwipeCard.vue', 'submit, failedRecipe, removePending', {
    shoppingListService: {
      async addRecipe(id) {
        sent.push(id)
        if (id === 12) throw new Error('unavailable recipe')
      },
    },
  })
  await ui.state.submit()
  assert.equal(ui.state.failedRecipe.id, 12)
  ui.state.removePending(12)
  await ui.state.submit()
  assert.deepEqual(sent, [11, 12, 13])
  assert.deepEqual(
    tab.recipes.submittedRecipes.map((recipe) => recipe.id),
    [11, 13],
  )
})

test('marks edited on a returning card reach the list and PDF data after reload', async (t) => {
  const first = await setup(t)
  const dish = {
    ...soup,
    ingredients: [
      { name: 'Salt', quantity: '1' },
      { name: 'Pepper', quantity: '2' },
    ],
  }
  first.recipes.setRecipes([structuredClone(dish)])
  const sent = []
  const card = first.swipe(async (id) => sent.push(id)).state
  card.toggleAtHome(card.currentRecipe.ingredients[0])
  card.like()
  assert.equal(first.recipes.likedRecipes[0].ingredients[0].isAlreadyAtHome, true)
  card.toggleAtHome(card.currentRecipe.ingredients[0])
  card.toggleAtHome(card.currentRecipe.ingredients[1])
  await card.submit()
  assert.deepEqual(sent, [dish.id])

  const next = await first.openTab()
  next.recipes.setRecipes([structuredClone(dish)])
  assert.equal(next.recipes.isMarkedAsAtHome('Salt'), false)
  assert.equal(next.recipes.isMarkedAsAtHome('Pepper'), true)
  const flags = (recipe) => recipe.ingredients.map((item) => item.isAlreadyAtHome)
  assert.deepEqual(flags(next.recipes.recipes[0]), [false, true])

  const locked = next.swipe().state
  locked.toggleAtHome(locked.currentRecipe.ingredients[1])
  assert.deepEqual(flags(locked.currentRecipe), [false, true])

  const pdf = pdfData(t, next)
  assert.equal(pdf.length, 1)
  assert.equal(pdf[0].id, dish.id)
  assert.deepEqual(flags(pdf[0]), [false, true])
})

for (const action of ['reset', 'removePending']) {
  test(`a successful submission survives ${action} in another tab`, async (t) => {
    const other = await setup(t)
    other.choose(11)
    const notify = storageEvents(t)
    const sending = await other.openTab()
    const reply = deferred()
    const sent = []
    const submit = sending.swipe((id) => {
      sent.push(id)
      return reply.promise
    })
    const pending = submit.state.submit()
    assert.deepEqual(sent, [11])

    const card = other.screen('components/SwipeCard.vue', 'reset, removePending')
    if (action === 'reset') card.state.reset()
    else card.state.removePending(11)
    notify()
    await setImmediate()
    assert.deepEqual(sending.recipes.likedRecipes, [])

    reply.resolve()
    await pending
    assert.deepEqual(sending.recipes.submittedRecipes, [{ ...soup, submitted: true }])
    assert.equal(sending.recipes.isMarkedAsAtHome('Salt'), true)
    const reloaded = await sending.openTab()
    assert.deepEqual(pdfData(t, reloaded), [{ ...soup, submitted: true }])
    reloaded.choose(11)
    await reloaded.swipe(async (id) => sent.push(id)).state.submit()
    assert.deepEqual(sent, [11])
  })
}

for (const returnTo of ['same tab', 'reloaded tab']) {
  test(`choices remain removable after checking the list in the ${returnTo}`, async (t) => {
    const tab = await setup(t)
    tab.choose(11, 12, 13)
    const sent = []
    async function addRecipe(id) {
      sent.push(id)
      if (id === 12) throw new Error('unconfirmed write')
    }
    const original = tab.swipe(addRecipe)
    await original.state.submit()
    assert.deepEqual(sent, [11, 12])
    original.unmount()
    const list = tab.screen('views/ShoppingListView.vue', 'hasShoppingList', {
      shoppingListService: { getShoppingList: async () => [salt] },
    })
    await setImmediate()
    assert.equal(list.state.hasShoppingList, true)
    list.unmount()

    const next = returnTo === 'same tab' ? tab : await tab.openTab()
    let mount
    const page = next.screen('views/RecipeView.vue', 'showSwipeCard', {
      onMounted(callback) {
        mount = callback
      },
      recipeService: { getAllRecipes: async () => [] },
    })
    await mount()
    assert.equal(page.state.showSwipeCard, true)
    const card = next.screen('components/SwipeCard.vue', 'pendingRecipes, removePending, submit', {
      shoppingListService: { addRecipe },
    })
    const pendingIds = () => Array.from(card.state.pendingRecipes, (recipe) => recipe.id)
    assert.deepEqual(pendingIds(), [12, 13])
    card.state.removePending(12)
    assert.deepEqual(pendingIds(), [13])
    await card.state.submit()
    assert.deepEqual(sent, [11, 12, 13])
    assert.deepEqual(pendingIds(), [])
    assert.deepEqual(Array.from(next.recipes.submittedRecipes, (recipe) => recipe.id), [11, 13])
  })
}

test('partial submission retains confirmations across logins and avoids duplicate sends', async (t) => {
  const { recipes, choose, restore, visits, messages, swipe } = await setup(t)
  choose(11, 11, 12)
  const ids = []
  const add = async (id) => {
    ids.push(id)
    if (ids.length === 2) throw new Error('offline')
  }
  const first = swipe(add).state
  await Promise.all([first.submit(), first.submit()])
  assert.deepEqual(ids, [11, 12])
  assert.deepEqual(visits, [])
  assert.match(messages.at(-1)[1], /1 av 2/)
  assert.equal(recipes.submittedRecipes.length, 1)
  await restore(member)
  await restore(admin)
  const next = swipe(add).state
  await next.submit()
  assert.deepEqual(ids, [11, 12, 12])
  assert.deepEqual(visits, ['/shoppinglist'])
  choose(13)
  next.reset()
  await next.submit()
  assert.deepEqual(ids, [11, 12, 12])
  assert.equal(recipes.likedRecipes.length, 2)
  assert.equal(isLoading.value, false)
})

test('changing accounts during submit cancels further writes and stale navigation', async (t) => {
  const { choose, restore, recipes, list, visits, swipe } = await setup(t)
  choose(11, 12)
  let resolve
  const ids = []
  const ui = swipe((id) => {
    ids.push(id)
    return new Promise((done) => {
      resolve = done
    })
  })
  const pending = ui.state.submit()
  await restore(member)
  choose(11)
  assert.equal(list.updating, false)
  resolve()
  await pending
  assert.deepEqual(ids, [11])
  assert.deepEqual(visits, [])
  assert.deepEqual(recipes.submittedRecipes, [])
})

test('only confirmed deletion clears checked IDs, recipes and at-home marks', async (t) => {
  const { choose, recipes, list, table, saved, messages } = await setup(t)
  choose(11)
  recipes.markSubmitted(11)
  list.setShoppingList([salt])
  list.toggleItem(salt.id)
  list.setShoppingList([{ id: 29, ingredientName: 'Bread' }, salt])
  assert.deepEqual(list.completedItems, [31])
  const old = { ...saved }
  let count = 0
  const ui = table(async () => {
    if (++count === 1) throw new Error('offline')
  })
  ui.state.deleteShoppingList()
  assert.equal(count, 0)
  await ui.accept()
  assert.equal(messages.at(-1)[0], 'error')
  assert.deepEqual(saved, old)
  assert.equal(list.ingredients.length, 2)
  assert.equal(recipes.isMarkedAsAtHome('salt'), true)
  ui.state.deleteShoppingList()
  await Promise.all([ui.accept(), ui.accept()])
  assert.equal(count, 2)
  assert.deepEqual(Array.from(list.ingredients), [])
  assert.deepEqual(list.completedItems, [])
  assert.deepEqual(recipes.likedRecipes, [])
  assert.equal(recipes.isMarkedAsAtHome('salt'), false)
  assert.deepEqual(saved, {})
})

test('an old delete confirmation and a late clear cannot affect the new list', async (t) => {
  const { restore, list, table } = await setup(t)
  let resolve
  let calls = 0
  const ui = table(() => {
    calls++
    return new Promise((done) => {
      resolve = done
    })
  })
  ui.state.deleteShoppingList()
  const pending = ui.accept()
  await restore(member)
  list.setShoppingList([salt])
  resolve()
  await pending
  await ui.accept()
  assert.deepEqual(list.ingredients, [salt])
  assert.equal(calls, 1)
})

async function openSharedList(t, locks) {
  const writer = await setup(t, {}, { locks })
  writer.choose(11)
  writer.recipes.markSubmitted(11)
  const notify = storageEvents(t)
  const reader = await writer.openTab()
  const reads = []
  const bindings = 'hasShoppingList, loadFailed, fetchShoppingList'
  const ui = reader.screen('views/ShoppingListView.vue', bindings, {
    shoppingListService: {
      getShoppingList() {
        const reply = deferred()
        reads.push(reply)
        return reply.promise
      },
    },
  })
  t.after(async () => {
    for (const read of reads) read.resolve([])
    await setImmediate()
  })
  await setImmediate()
  assert.equal(reads.length, 1)
  reads[0].resolve([salt])
  await setImmediate()
  assert.equal(ui.state.hasShoppingList, true)
  return { writer, reader, notify, reads, state: ui.state, props: ui.props }
}

for (const timing of ['immediate', 'delayed']) {
  test(`a queued clear needs confirmation again with ${timing} storage events`, async (t) => {
    const lock = deferred()
    const locks = {
      async request(key, { signal }, run) {
        await lock.promise
        signal.throwIfAborted()
        return run()
      },
    }
    const { writer, reader, reads, notify, state, props } = await openSharedList(t, locks)
    let clears = 0
    const table = reader.table(async () => {
      clears++
    })
    // Follow the parent's actual visibility directive when an external change hides the table.
    const directive = props('ShoppingListTable').find((p) => p.name === 'if' || p.name === 'show')
    assert.ok(directive)
    t.after(
      watch(
        () => state.hasShoppingList,
        (shown) => {
          if (!shown && directive.name === 'if') table.unmount()
        },
      ),
    )
    table.state.deleteShoppingList()
    const first = table.accept()
    await setImmediate()
    writer.choose(12)
    writer.recipes.markSubmitted(12)
    if (timing === 'immediate') notify()
    await setImmediate()
    lock.resolve()
    await first
    if (timing === 'delayed') notify()
    await setImmediate()
    assert.equal(clears, 0)
    assert.equal(reader.messages.at(-1)?.[0], 'info')
    assert.match(reader.messages.at(-1)[1], /bekräfta på nytt/i)
    assert.equal(reads.length, 2)
    reads[1].resolve([salt, { id: 32, ingredientName: 'Sugar' }])
    await setImmediate()
    assert.equal(reader.list.ingredients.length, 2)
    assert.equal(reader.recipes.submittedRecipes.length, 2)
    table.state.deleteShoppingList()
    assert.equal(clears, 0)
    await table.accept()
    assert.equal(clears, 1)
    assert.equal(reader.list.ingredients.length, 0)
    assert.equal(isLoading.value, false)
  })
}

test('external confirmations hide stale ingredients and only the latest read wins', async (t) => {
  const { writer, reader, notify, reads, state } = await openSharedList(t)
  writer.choose(12, 13)
  notify()
  await setImmediate()
  assert.equal(reads.length, 1)
  for (const id of [12, 13]) {
    writer.recipes.markSubmitted(id)
    notify()
    await setImmediate()
    assert.equal(state.hasShoppingList, false)
  }
  assert.equal(reads.length, 3)
  const latest = [salt, { id: 32, ingredientName: 'Sugar' }, { id: 33, ingredientName: 'Milk' }]
  reads[2].resolve(latest)
  await setImmediate()
  assert.equal(state.hasShoppingList, true)
  assert.deepEqual(reader.list.ingredients, latest)
  reads[1].resolve(latest.slice(0, 2))
  await setImmediate()
  assert.deepEqual(reader.list.ingredients, latest)
  assert.equal(state.loadFailed, false)
  assert.equal(isLoading.value, false)
})

test('an external clear hides the old table until an empty list is confirmed', async (t) => {
  const { writer, reader, notify, reads, state } = await openSharedList(t)
  const table = writer.table(async () => {})
  table.state.deleteShoppingList()
  await table.accept()
  notify()
  await setImmediate()
  assert.equal(reads.length, 2)
  assert.equal(state.hasShoppingList, false)
  reads[1].resolve([])
  await setImmediate()
  assert.deepEqual(reader.recipes.submittedRecipes, [])
  assert.deepEqual(reader.list.ingredients, [])
  assert.equal(state.hasShoppingList, false)
  assert.equal(state.loadFailed, false)
})

test('a failed external refresh keeps cached items and checks hidden until retry', async (t) => {
  const { writer, reader, notify, reads, state } = await openSharedList(t)
  reader.list.toggleItem(salt.id)
  writer.choose(12)
  writer.recipes.markSubmitted(12)
  notify()
  await setImmediate()
  reads[1].reject(new Error('offline'))
  await setImmediate()
  assert.equal(state.loadFailed, true)
  assert.equal(state.hasShoppingList, false)
  assert.deepEqual(reader.list.ingredients, [salt])
  assert.deepEqual(reader.list.completedItems, [salt.id])
  assert.equal(reader.recipes.submittedRecipes.length, 2)
  const retry = state.fetchShoppingList()
  await setImmediate()
  const latest = [salt, { id: 32, ingredientName: 'Sugar' }]
  reads[2].resolve(latest)
  await retry
  assert.equal(state.loadFailed, false)
  assert.equal(state.hasShoppingList, true)
  assert.deepEqual(reader.list.ingredients, latest)
  assert.deepEqual(reader.list.completedItems, [salt.id])
})

test('clearing the open list locally does not trigger a redundant read', async (t) => {
  const { reader, reads, state } = await openSharedList(t)
  const table = reader.table(async () => {})
  table.state.deleteShoppingList()
  await table.accept()
  await setImmediate()
  assert.equal(reads.length, 1)
  assert.equal(state.hasShoppingList, false)
  assert.deepEqual(reader.recipes.submittedRecipes, [])
  assert.deepEqual(Array.from(reader.list.ingredients), [])
})

test('shopping list waits for active writes and an unmounted read cannot replace it', async (t) => {
  const { screen, list } = await setup(t)
  list.updating = true
  let signal, resolve
  const ui = screen('views/ShoppingListView.vue', 'hasShoppingList', {
    shoppingListService: {
      getShoppingList(options) {
        signal = options.signal
        return new Promise((done) => {
          resolve = done
        })
      },
    },
  })
  assert.equal(signal, undefined)
  list.updating = false
  await setImmediate()
  assert.equal(signal.aborted, false)
  ui.unmount()
  assert.equal(signal.aborted, true)
  resolve([salt])
  await setImmediate()
  assert.deepEqual(Array.from(list.ingredients), [])
  const next = screen('views/ShoppingListView.vue', 'hasShoppingList', {
    shoppingListService: { getShoppingList: async () => [salt] },
  })
  await setImmediate()
  assert.equal(next.state.hasShoppingList, true)
  assert.deepEqual(list.ingredients, [salt])
})

test('swipe view fetches via the recipe service and rejects late responses', async (t) => {
  const { screen, recipes, restore } = await setup(t)
  let mount
  const open = (
    load = async ({ signal }) => {
      assert.equal(signal.aborted, false)
      return [soup]
    },
  ) =>
    screen('views/RecipeView.vue', 'hasRecipes', {
      onMounted(callback) {
        mount = callback
      },
      recipeService: { getAllRecipes: load },
    })
  const first = open()
  await mount()
  assert.equal(first.state.hasRecipes, true)
  let resolve
  open(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  const pending = mount()
  await restore(member)
  resolve([soup])
  await pending
  assert.deepEqual(recipes.recipes, [])
})

test('switching identity during a pending API read invalidates its result', async (t) => {
  const { auth } = await setup(t)
  let current = admin
  let resolve
  const api = createApi({
    async adapter(config) {
      if (config.url === '/auth/me') return { status: 200, config, data: current }
      return new Promise((done) => {
        resolve = () => done({ status: 200, config, data: [salt] })
      })
    },
  })
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const other = createAuthStore(createAuthService(api))(pinia)
  await other.restoreSession()
  const pending = api.get('/shopping-list')
  await setImmediate()
  current = member
  await other.restoreSession()
  resolve()
  await assert.rejects(pending, { code: 'ERR_CANCELED' })
  assert.equal(other.user.id, member.id)
  assert.equal(auth.user.id, admin.id)
})

test('a failed list fetch never reports success or clears existing data', async (t) => {
  const { screen, list, messages } = await setup(t)
  list.setShoppingList([salt])
  list.toggleItem(salt.id)
  const ui = screen('views/ShoppingListView.vue', 'loadFailed', {
    shoppingListService: {
      async getShoppingList() {
        throw new Error('offline')
      },
    },
  })
  await setImmediate()
  assert.equal(ui.state.loadFailed, true)
  assert.deepEqual(
    messages.map(([level]) => level),
    ['error'],
  )
  assert.deepEqual(list.ingredients, [salt])
  assert.deepEqual(list.completedItems, [31])
  assert.equal(isLoading.value, false)
})
