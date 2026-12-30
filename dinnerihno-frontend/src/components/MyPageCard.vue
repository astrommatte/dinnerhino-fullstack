<template>
  <form @submit.prevent="updateUser">
    <div class="field">
      <FloatLabel variant="on">
        <label for="firstName">Förnamn</label>
        <InputText id="firstName" v-model="user.firstName"/>
      </FloatLabel>
    </div>

    <div class="field">
      <FloatLabel variant="on">
        <label for="lastName">Efternamn</label>
        <InputText id="lastName" v-model="user.lastName" autocomplete="true"/>
      </FloatLabel>
    </div>

    <div class="field">
      <FloatLabel variant="on">
        <label for="username">Användarnamn</label>
        <InputText id="username" v-model="user.username" />
      </FloatLabel>
    </div>

    <div class="field">
      <Password
        inputId="password"
        v-model="user.password"
        toggleMask
        placeholder="Nytt lösenord (valfritt)"
        :feedback="false"
        :invalid="passwordInvalid"
        :inputProps="{ autocomplete: 'new-password', 'aria-describedby': 'password-hint' }"
      />
      <small id="password-hint" aria-live="polite">
        {{ passwordHint(user.password?.trim() ? user.password : '') }}
      </small>
    </div>

    <div class="update-button">
      <Button
        icon="pi pi-user-edit"
        type="submit"
        label="Uppdatera"
        :disabled="submitting || passwordInvalid"
      />
    </div>
  </form>
</template>

<script setup>
import { ref, onMounted, computed } from 'vue'
import { useRouter } from 'vue-router'
import InputText from 'primevue/inputtext'
import Password from 'primevue/password'
import Button from 'primevue/button'
import { FloatLabel } from 'primevue'
import userService from '@/services/userService.js'
import { isValidNewPassword, passwordHint } from '@/services/passwordPolicy.js'
import { useAuthStore } from '@/stores/useAuthStore'
import { useSessionScope } from '@/stores/useSessionScope.js'
import { useToaster } from '@/stores/useToastStore'
import { showLoading, hideLoading } from '@/stores/useLoadingStore'

const { showSuccessToast, showErrorToast, showInfoToast } = useToaster()
const { isCurrent, sameSession } = useSessionScope()
const router = useRouter()
const authStore = useAuthStore()
const currentUser = computed(() => authStore.user)
const submitting = ref(false)
const user = ref({
  firstName: '',
  lastName: '',
  username: '',
  password: '',
})
const passwordInvalid = computed(
  () => Boolean(user.value.password?.trim()) && !isValidNewPassword(user.value.password),
)

function fillProfile({ firstName, lastName, username }) {
  user.value = { firstName, lastName, username, password: '' }
}

onMounted(() => {
  if (isCurrent() && currentUser.value) fillProfile(currentUser.value)
})

async function updateUser() {
  if (!isCurrent() || !currentUser.value || submitting.value) return
  const profile = { ...user.value }
  const passwordChanged = Boolean(profile.password?.trim())
  submitting.value = true
  showLoading()
  try {
    const updated = await userService.updateProfile(currentUser.value.id, profile)
    if (!sameSession()) return
    if (authStore.applyUserUpdate(updated, passwordChanged)) {
      showInfoToast('Din profil är uppdaterad. Logga in igen med dina nya uppgifter.')
      await router.replace('/login')
      return
    }
    if (!isCurrent()) return
    fillProfile(updated)
    showSuccessToast('Din profil är uppdaterad!')
  } catch (error) {
    if (!isCurrent() || error.code === 'ERR_CANCELED' || error.code === 'UNAUTHORIZED') return
    showErrorToast(
      error.code === 'CONFLICT' ? 'Användarnamnet är redan upptaget.' : 'Gick inte att uppdatera',
    )
  } finally {
    user.value.password = ''
    submitting.value = false
    hideLoading()
  }
}
</script>

<style scoped>
.field {
  margin-bottom: 1rem;
  display: flex;
  flex-direction: column;
}

.update-button {
  margin-top: 2rem;
  display: flex;
  justify-content: center;
}

.card {
  display: flex;
  justify-content: center;
}

.p-inputtext,
.p-password,
.p-password-input {
  display: grid;
  width: 100%;
  box-sizing: border-box;
}
</style>
