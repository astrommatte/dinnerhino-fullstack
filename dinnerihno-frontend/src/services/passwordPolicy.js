const minCharacters = 15
const maxBytes = 72

export const passwordRequirements =
  `Minst ${minCharacters} tecken och högst ${maxBytes} byte i UTF-8. Enbart blanksteg räcker inte.`

export function isValidNewPassword(password) {
  // Avvisa ensamma surrogat innan TextEncoder ersätter dem med ett annat tecken.
  return (
    typeof password === 'string' &&
    password.length <= maxBytes &&
    password.trim().length > 0 &&
    !/[\uD800-\uDFFF]/u.test(password) &&
    [...password].length >= minCharacters &&
    new TextEncoder().encode(password).byteLength <= maxBytes
  )
}
