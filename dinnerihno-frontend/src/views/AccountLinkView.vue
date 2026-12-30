<template>
  <section class="account-card">
    <h2 class="title-text">{{ title }}</h2>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-else-if="!requesting && !link" role="alert">
      Länken är ogiltig. Öppna den igen från mejlet eller begär en ny.
    </p>
    <form v-else @submit.prevent="submit">
      <template v-if="requesting">
        <p>Ange den e-postadress som du har verifierat i Dinnerhino.</p>
        <label for="recovery-email">E-postadress</label>
        <InputText
          id="recovery-email"
          v-model="email"
          type="email"
          autocomplete="email"
          required
          maxlength="254"
          :disabled="busy"
        />
      </template>
      <template v-else>
        <p v-if="!resetting">
          Bekräfta bara om du själv har begärt det. Ange ditt lösenord för Dinnerhino.
        </p>
        <label for="account-password">{{
          resetting ? 'Nytt lösenord' : 'Nuvarande lösenord'
        }}</label>
        <InputText
          id="account-password"
          v-model="password"
          type="password"
          required
          :autocomplete="resetting ? 'new-password' : 'current-password'"
          :aria-describedby="resetting ? 'password-hint' : undefined"
          :invalid="passwordInvalid"
          :disabled="busy"
        />
        <template v-if="resetting">
          <small id="password-hint" aria-live="polite">{{ passwordHint(password) }}</small>
          <label for="confirm-password">Bekräfta nytt lösenord</label>
          <InputText
            id="confirm-password"
            v-model="confirmation"
            type="password"
            required
            autocomplete="new-password"
            :disabled="busy"
          />
        </template>
      </template>
      <p v-if="error" role="alert">{{ error }}</p>
      <Button type="submit" :label="button" :disabled="busy || passwordInvalid" :loading="busy" />
    </form>
    <a href="/login">Till inloggningen</a>
  </section>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import accountEmail, { emailError, takeAccountLink } from '@/services/accountEmail.js'
import { isValidNewPassword, passwordHint } from '@/services/passwordPolicy.js'

const requesting = useRoute().name === 'forgot'
let link = requesting ? null : takeAccountLink()
const resetting = link?.purpose === 'reset'
const title = requesting
  ? 'Glömt lösenordet?'
  : !link
    ? 'Ogiltig länk'
    : resetting
      ? 'Återställ lösenordet'
      : 'Verifiera e-postadress'
const button = requesting
  ? 'Skicka återställningslänk'
  : resetting
    ? 'Spara nytt lösenord'
    : 'Bekräfta adress'
const email = ref('')
const password = ref('')
const passwordInvalid = computed(
  () => resetting && Boolean(password.value) && !isValidNewPassword(password.value),
)
const confirmation = ref('')
const busy = ref(false)
const message = ref('')
const error = ref('')

async function submit() {
  if (busy.value || message.value || (!requesting && !link)) return
  error.value = ''
  if (resetting && (!password.value || passwordInvalid.value)) return
  if (resetting && password.value !== confirmation.value) {
    error.value = 'Lösenorden stämmer inte överens.'
    return
  }

  busy.value = true
  try {
    if (requesting) {
      await accountEmail.forgot(email.value)
      message.value =
        'Om adressen är verifierad på ett aktivt konto får du ett mejl med en länk som gäller i 15 minuter.'
    } else {
      await accountEmail.complete(link, password.value)
      link = null
      message.value = resetting
        ? 'Lösenordet är ändrat. Logga in med ditt nya lösenord.'
        : 'Din e-postadress är verifierad. Nya konton behöver också godkännas av en administratör.'
    }
  } catch (failure) {
    error.value = emailError(failure)
  } finally {
    password.value = ''
    confirmation.value = ''
    busy.value = false
  }
}
</script>

<style scoped>
.account-card {
  width: min(90%, 400px);
  margin: 2rem auto;
  padding: 1.5rem;
  box-sizing: border-box;
  border-radius: 8px;
  box-shadow: 0 0 10px #ccc;
}
form {
  display: grid;
  gap: 0.75rem;
  margin-bottom: 1rem;
}
</style>
