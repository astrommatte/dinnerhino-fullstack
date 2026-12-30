<template>
  <section class="email-settings">
    <h3>E-post för lösenordsåterställning</h3>
    <template v-if="addresses">
      <p>
        {{
          addresses.email
            ? 'Verifierad adress: ' + addresses.email
            : 'Ingen verifierad e-postadress.'
        }}
      </p>
      <p v-if="addresses.pendingEmail">
        Väntar på bekräftelse av {{ addresses.pendingEmail }}. Skicka en ny länk vid behov.
      </p>
      <form @submit.prevent="submit">
        <label for="profile-email">E-postadress</label>
        <InputText
          id="profile-email"
          v-model="email"
          type="email"
          required
          maxlength="254"
          autocomplete="email"
          :disabled="busy"
        />
        <label for="email-password">Nuvarande lösenord för Dinnerhino</label>
        <InputText
          id="email-password"
          v-model="password"
          type="password"
          required
          autocomplete="current-password"
          :disabled="busy"
        />
        <Button
          type="submit"
          label="Skicka verifieringslänk"
          :loading="busy"
          :disabled="busy || !email.trim() || !password"
        />
      </form>
    </template>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <Button v-if="!addresses && error" label="Försök igen" @click="load" />
  </section>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import accountEmail, { emailError } from '@/services/accountEmail.js'
import { useSessionScope } from '@/stores/useSessionScope.js'

const { isCurrent, signal } = useSessionScope()
const addresses = ref(null)
const email = ref('')
const password = ref('')
const busy = ref(false)
const error = ref('')
const message = ref('')

async function load() {
  if (!isCurrent() || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const data = await accountEmail.addresses(signal)
    if (!isCurrent()) return
    addresses.value = data
    email.value = data.pendingEmail ?? ''
  } catch (failure) {
    if (isCurrent()) error.value = emailError(failure)
  } finally {
    busy.value = false
  }
}

async function submit() {
  if (!isCurrent() || busy.value || !addresses.value) return
  busy.value = true
  error.value = ''
  message.value = ''
  try {
    await accountEmail.change(email.value, password.value)
    if (!isCurrent()) return
    addresses.value.pendingEmail = email.value.trim()
    message.value =
      'Öppna länken i mejlet inom 24 timmar. Din gamla adress gäller tills du har bekräftat den nya.'
  } catch (failure) {
    if (isCurrent())
      error.value =
        failure.code === 'INVALID'
          ? 'Kontrollera lösenordet och ange en ny, giltig e-postadress.'
          : emailError(failure)
  } finally {
    password.value = ''
    busy.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.email-settings {
  margin-top: 2rem;
  overflow-wrap: anywhere;
}
form {
  display: grid;
  gap: 0.75rem;
}
</style>
