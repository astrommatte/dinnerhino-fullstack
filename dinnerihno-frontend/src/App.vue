<template>
  <Navbar
    v-if="
      authStore.isLoggedIn &&
      !authStore.retryPath &&
      route.matched.length &&
      !route.meta.guestOnly &&
      !route.meta.publicLink
    "
  />
  <ConfirmDialog :key="`confirm-${authStore.sessionVersion}`" />
  <Toast position="top-center" />
  <section v-if="authStore.retryPath" role="alert">
    <p>Det gick inte att kontrollera din session.</p>
    <p v-if="authStore.isLoggedIn">
      Kontrollera sessionen igen innan du loggar ut. Se sedan att rätt användarnamn visas i menyn.
    </p>
    <Button label="Försök igen" :disabled="authStore.isLoading" @click="retrySession" />
  </section>
  <router-view
    v-else-if="canShowView"
    :key="route.meta.guestOnly ? 'guest' : authStore.sessionVersion"
  />

  <div
    v-if="starting || authStore.isLoading || isLoading || authStore.checkingTab"
    class="overlay-spinner"
    :class="{ 'checking-tab': authStore.checkingTab }"
  >
    <ProgressSpinner />
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Navbar from './components/Navbar.vue'
import { useAuthStore } from './stores/useAuthStore'
import { isLoading } from './stores/useLoadingStore'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const starting = computed(() => !route.matched.length && !authStore.retryPath)
// Dölj skyddat innehåll direkt om sessionen upphör innan omdirigeringen är färdig.
const canShowView = computed(
  () =>
    route.matched.length > 0 &&
    (route.meta.publicLink ||
      route.meta.guestOnly ||
      (authStore.isLoggedIn && (!route.meta.requiresAdmin || authStore.isAdmin))),
)

async function retrySession() {
  if (!authStore.retryPath || authStore.isLoading) return
  const target = authStore.retryPath
  const previous = route.fullPath
  try {
    const { path, query, hash } = router.resolve(target)
    await router.replace({ path, query, hash, force: true })
  } catch {
    if (route.fullPath === previous && !authStore.retryPath) authStore.retryPath = target
  }
}
</script>

<style>

  .overlay-spinner {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background-color: rgba(0, 0, 0, 0.3);
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 1100;
  }

  .overlay-spinner.checking-tab {
    background-color: var(--p-content-background, white);
    z-index: 9999;
  }

  .p-toast{
    max-width: 300px;
  }

  @media (prefers-color-scheme: dark) {
    .overlay {
      background-color: rgba(255, 255, 255, 0.15);
    }
  }

</style>
