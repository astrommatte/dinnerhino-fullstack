import api from './api.js'
import { isValidNewPassword } from './passwordPolicy.js'
import { isId, isText, request, requireInput, requireResponse } from './serviceUtils.js'

function profilePayload(input) {
  const { firstName, lastName, username, password } = input ?? {}
  requireInput([firstName, lastName, username].every(isText))
  requireInput(password == null || typeof password === 'string')

  const payload = {
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    username: username.trim(),
  }
  if (isText(password)) {
    requireInput(isValidNewPassword(password))
    payload.password = password
  }
  return payload
}

function readUser(data) {
  const { id, firstName, lastName, username, role, active } = data ?? {}
  requireResponse(
    isId(id) &&
      [firstName, lastName, username].every(isText) &&
      ['ADMIN', 'USER'].includes(role) &&
      typeof active === 'boolean',
  )
  return { id, firstName, lastName, username, role, active }
}

export function createUserService(client = api) {
  async function save(path, id, payload, expectedActive = payload.active) {
    const user = readUser(await request(() => client.put(path, payload)))
    requireResponse(user.id === id)
    if (expectedActive !== undefined) requireResponse(user.active === expectedActive)
    return user
  }

  return {
    async getAllUsers(options) {
      const users = await request(() => client.get('/users', options))
      requireResponse(Array.isArray(users))
      return users.map(readUser)
    },

    async updateUser(id, user) {
      requireInput(isId(id))
      const payload = profilePayload(user)
      const { active } = user
      if (active !== undefined) {
        requireInput(typeof active === 'boolean')
        payload.active = active
      }
      return save(`/users/${id}`, id, payload)
    },

    async updateActiveStatus(id, active) {
      requireInput(isId(id) && typeof active === 'boolean')
      return save(`/users/${id}/active`, id, { active })
    },

    async deleteUser(id) {
      requireInput(isId(id))
      await request(() => client.delete(`/users/${id}`), 204)
    },

    async updateProfile(id, profile) {
      requireInput(isId(id))
      return save(`/users/my-page/${id}`, id, profilePayload(profile), true)
    },
  }
}

export default createUserService()
