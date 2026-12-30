<template>
  <section v-if="authStore.pendingLoginId" class="card">
    <h2 class="title-text">Kontrollera inloggningen</h2>
    <p v-if="authStore.isLoading" role="status">Kontrollerar sessionen …</p>
    <p v-else role="alert">
      Servern godkände inloggningen, men vi kunde inte hämta din profil.
      Du kan fortfarande vara inloggad. Försök igen utan att ange lösenordet eller logga ut.
    </p>
    <div class="login-view-buttons">
      <Button
        label="Försök igen"
        :disabled="submitting || authStore.isLoading"
        @click="retryLogin"
      />
      <Button
        label="Logga ut"
        severity="secondary"
        :disabled="submitting || authStore.isLoading"
        @click="handleLogout"
      />
    </div>
  </section>
  <form v-else class="card" @submit.prevent="handleSubmit">
    <h2 class="title-text">{{ isRegistering ? 'Skapa konto' : 'Logga in' }}</h2>

    <div class="field">
      <FloatLabel variant="on">
        <InputText
          id="username"
          v-model="username"
          autocomplete="username"
          :disabled="submitting"
        />
        <label for="username">Användarnamn</label>
      </FloatLabel>
    </div>

    <div v-if="isRegistering" class="field">
      <FloatLabel variant="on">
        <InputText
          id="firstName"
          v-model="firstName"
          autocomplete="given-name"
          :disabled="submitting"
        />
        <label for="firstName">Förnamn</label>
      </FloatLabel>
    </div>

    <div v-if="isRegistering" class="field">
      <FloatLabel variant="on">
        <InputText
          id="lastName"
          v-model="lastName"
          autocomplete="family-name"
          :disabled="submitting"
        />
        <label for="lastName">Efternamn</label>
      </FloatLabel>
    </div>

    <div v-if="isRegistering" class="field">
      <FloatLabel variant="on">
        <InputText
          id="email"
          v-model="email"
          type="email"
          autocomplete="email"
          required
          maxlength="254"
          :disabled="submitting"
        />
        <label for="email">E-postadress</label>
      </FloatLabel>
    </div>

    <div class="field">
      <Password
        :key="isRegistering ? 'register' : 'login'"
        v-model="password"
        inputId="password"
        aria-label="Lösenord"
        placeholder="Lösenord"
        toggleMask
        :feedback="false"
        :invalid="passwordInvalid"
        :disabled="submitting"
        :inputProps="{
          autocomplete: isRegistering ? 'new-password' : 'current-password',
          'aria-describedby': isRegistering ? 'password-hint' : undefined,
        }"
      />
      <small v-if="isRegistering" id="password-hint" aria-live="polite">
        {{ passwordHint(password) }}
      </small>
    </div>

    <RouterLink v-if="!isRegistering && !submitting" to="/forgot-password">
      Glömt lösenordet?
    </RouterLink>
    <div class="login-view-buttons">
      <Button type="submit" :disabled="submitting || passwordInvalid" :loading="submitting">
        {{ isRegistering ? 'Skapa konto' : 'Logga in' }}
      </Button>
      <Button type="button" class="toggle-button" :disabled="submitting" @click="toggleMode">
        {{ isRegistering ? 'Har du redan ett konto?' : 'Skapa ny användare' }}
      </Button>
    </div>
  </form>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import InputText from 'primevue/inputtext'
import Password from 'primevue/password'
import Button from 'primevue/button'
import { FloatLabel } from 'primevue'
import authService from '@/services/authService.js'
import { isValidNewPassword, passwordHint } from '@/services/passwordPolicy.js'
import { useAuthStore } from '@/stores/useAuthStore'
import { useToaster } from '@/stores/useToastStore'

const router = useRouter()
const authStore = useAuthStore()
const { showInfoToast, showSuccessToast, showErrorToast } = useToaster()
const isRegistering = ref(false)
const submitting = ref(false)
const firstName = ref('')
const lastName = ref('')
const email = ref('')
const username = ref('')
const password = ref('')
const passwordInvalid = computed(
  () => isRegistering.value && Boolean(password.value) && !isValidNewPassword(password.value),
)

const messages = {
  INVALID_CREDENTIALS: 'Inloggningen misslyckades. Kontrollera dina uppgifter.',
  INVALID_INPUT: 'Kontrollera att alla uppgifter är korrekt ifyllda.',
  USERNAME_TAKEN: 'Användarnamnet är redan upptaget.',
  EMAIL_LIMITED: 'För många verifieringsmejl. Vänta 15 minuter och försök igen.',
  REGISTRATION_DISABLED: 'Registrering är för närvarande avstängd.',
  CSRF_INVALID: 'Säkerhetskontrollen behöver förnyas. Försök igen.',
  UNAUTHORIZED: 'Sessionen har upphört. Försök igen.',
  NETWORK: 'Det gick inte att kontakta servern. Försök igen.',
}

function toggleMode() {
  isRegistering.value = !isRegistering.value
  firstName.value = ''
  lastName.value = ''
  email.value = ''
  username.value = ''
  password.value = ''
}

async function handleSubmit() {
  if (submitting.value || authStore.pendingLoginId) return
  const missingRegistrationFields =
    isRegistering.value &&
    (!firstName.value.trim() || !lastName.value.trim() || !email.value.trim())
  const missingPassword = isRegistering.value ? !password.value.trim() : !password.value
  if (!username.value.trim() || missingPassword || missingRegistrationFields) {
    showErrorToast('Alla fält måste fyllas i!')
    return
  }

  submitting.value = true
  try {
    if (isRegistering.value) {
      await authService.register({
        firstName: firstName.value,
        lastName: lastName.value,
        email: email.value,
        username: username.value,
        password: password.value,
      })
      toggleMode()
      showInfoToast(
        'Kontot inväntar godkännande av administratör. Bekräfta din e-postadress via mejlet eller på Mina sidor när kontot är aktivt.',
      )
      return
    }

    // Lösenordet ska aldrig skickas som argument till en Pinia-action.
    const accountId = await authService.login({
      username: username.value,
      password: password.value,
    })
    username.value = ''
    authStore.invalidateSession()
    authStore.pendingLoginId = accountId
  } catch (error) {
    if (error.code === 'ERR_CANCELED') return
    const fallback = isRegistering.value
      ? 'Det gick inte att skapa kontot.'
      : 'Inloggningen kunde inte bekräftas. Försök igen.'
    showErrorToast(messages[error.code] ?? fallback)
    return
  } finally {
    password.value = ''
    submitting.value = false
  }
  await retryLogin()
}

async function retryLogin() {
  if (submitting.value || authStore.isLoading || !authStore.pendingLoginId) return
  submitting.value = true
  try {
    const profile = await authStore.restoreSession()
    if (!profile) {
      showErrorToast('Sessionen har upphört eller ändrats. Logga in igen.')
      return
    }
    await router.replace('/recipes')
    showSuccessToast('Du är nu inloggad!')
  } catch (error) {
    if (error.code !== 'ERR_CANCELED') {
      showErrorToast(messages[error.code] ?? 'Det gick inte att bekräfta inloggningen.')
    }
  } finally {
    submitting.value = false
  }
}

async function handleLogout() {
  if (submitting.value || authStore.isLoading || !authStore.pendingLoginId) return
  submitting.value = true
  try {
    const confirmed = await authStore.logout()
    showInfoToast(confirmed ? 'Du är nu utloggad.' : 'Sessionen har redan upphört.')
  } catch {
    showErrorToast('Utloggningen kunde inte bekräftas. Kontrollera sessionen igen.')
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.card {
  max-width: 400px;
  width: 90%;
  margin: 2rem auto;
  padding: 2rem;
  border-radius: 8px;
  box-shadow: 0 0 10px #ccc;
}

.field {
  width: 100%;
  margin-bottom: 1rem;
  display: flex;
  flex-direction: column;
}

.p-inputtext,
.p-password,
.p-component,
.p-password-input {
  display: grid;
  width: 100%;
  box-sizing: border-box;
}

.login-view-buttons {
  gap: 1rem;
  margin-top: 1rem;
}

.p-button {
  width: 100%;
  font-size: 14px;
  margin-top: 5px;
}

:deep(.p-password),
:deep(.p-password-input) {
  width: 100%;
}
</style>
