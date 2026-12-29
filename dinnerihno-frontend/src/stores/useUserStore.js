import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { useAuthStore } from './useAuthStore.js'

export const useUserListStore = defineStore('userListStore', () => {
  const auth = useAuthStore()
  const users = ref([])
  watch(
    () => auth.sessionVersion,
    () => {
      users.value = []
    },
    { flush: 'sync' },
  )

  const setUserList = (userList) => {
    users.value = auth.isAdmin ? userList : []
  }

  return {
    users,
    setUserList,
  }
})
