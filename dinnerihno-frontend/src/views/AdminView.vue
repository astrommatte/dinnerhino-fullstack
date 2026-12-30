<template>
  <UserListTable
    @edit-user="openEditDialog"
    @delete-user="deleteUser"
    @edit-user-toggle-active="toggleActive"
  />

  <UserForm
    v-model="editDialogVisible"
    :userData="editUser"
    @save="saveEdit"
    @cancel="cancelEdit"
  />

  <RecipeListTable
  />
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import UserListTable from '@/components/UserListTable.vue'
import UserForm from '@/components/UserForm.vue'
import RecipeListTable from '@/components/RecipeListTable.vue'
import userService from '@/services/userService.js'
import recipeService from '@/services/recipeService.js'
import { useAuthStore } from '@/stores/useAuthStore'
import { useSessionScope } from '@/stores/useSessionScope.js'
import { useUserListStore } from '@/stores/useUserStore'
import { useConfirmationStore } from '@/stores/useConfirmationStore'
import { useRecipeStore } from '@/stores/useRecipeStore'
import { useToaster } from '@/stores/useToastStore'

const { showSuccessToast, showErrorToast, showInfoToast } = useToaster()
const { signal, isCurrent, sameSession } = useSessionScope()
const router = useRouter()
const authStore = useAuthStore()
const confirmationStore = useConfirmationStore()
const userStore = useUserListStore()
const recipeStore = useRecipeStore()

const editDialogVisible = ref(false)
const editUser = ref({})
let latestUserRequest = 0

function openEditDialog(user) {
  editUser.value = { ...user }
  editDialogVisible.value = true
}

function cancelEdit() {
  editDialogVisible.value = false
}

function reportError(error, message) {
  if (isCurrent() && error.code !== 'ERR_CANCELED' && error.code !== 'UNAUTHORIZED') {
    showErrorToast(message)
  }
}

async function updateUser(save, passwordChanged) {
  if (!isCurrent()) return
  try {
    const updated = await save()
    // Ändringar av det egna kontot gäller även om administratören har lämnat vyn.
    if (!sameSession()) return
    if (authStore.applyUserUpdate(updated, passwordChanged)) {
      showInfoToast('Ditt konto har uppdaterats. Logga in igen.')
      await router.replace('/login')
      return
    }
    if (!isCurrent()) return
    showSuccessToast('Användare uppdaterad!')
    await fetchUsers()
  } catch (error) {
    reportError(error, 'Kunde inte uppdatera användaren.')
  }
}

function saveEdit(user) {
  if (!isCurrent()) return
  editDialogVisible.value = false
  return updateUser(() => userService.updateUser(user.id, user), Boolean(user.password?.trim()))
}

function deleteUser(user) {
  if (!isCurrent()) return
  confirmationStore.confirmDeleteUser(user, async () => {
    if (!isCurrent()) return
    try {
      await userService.deleteUser(user.id)
      if (!isCurrent()) return
      showSuccessToast('Användaren är nu borttagen!')
      await fetchUsers()
    } catch (error) {
      reportError(error, 'Kunde inte ta bort användaren.')
    }
  })
}

function toggleActive(user) {
  if (!isCurrent()) return
  confirmationStore.confirmActivateToggleUser(user, () =>
    updateUser(() => userService.updateActiveStatus(user.id, !user.active), false),
  )
}

async function fetchUsers() {
  if (!isCurrent()) return
  const request = ++latestUserRequest
  try {
    const users = await userService.getAllUsers({ signal })
    if (isCurrent() && request === latestUserRequest) userStore.setUserList(users)
  } catch (error) {
    if (request === latestUserRequest) reportError(error, 'Gick inte att hämta användare')
  }
}

async function fetchRecipes() {
  if (!isCurrent()) return
  try {
    let skipped = 0
    const recipes = await recipeService.getAllRecipes({
      signal,
      onSkipped(count) {
        skipped = count
      },
    })
    if (!isCurrent()) return
    recipeStore.setRecipes(recipes)
    if (skipped) showInfoToast(`Visar ${recipes.length} av ${recipes.length + skipped} recept.`)
    else showSuccessToast('Alla recept hämtade')
  } catch (error) {
    reportError(error, 'Kunde inte hämta recept')
  }
}

onMounted(() => {
  fetchUsers()
  fetchRecipes()
})
</script>
