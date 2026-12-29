import { computed, ref } from 'vue'

const pending = ref(0)
export const isLoading = computed(() => pending.value > 0)

export function showLoading() {
  pending.value++
}

export function hideLoading() {
  if (pending.value > 0) pending.value--
}
