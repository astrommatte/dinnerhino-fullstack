const minCharacters = 10
const maxBytes = 72

export const passwordRequirements =
  `Minst ${minCharacters} tecken, en stor bokstav och ett specialtecken.`

function isTooLong(password) {
  return password.length > maxBytes || new TextEncoder().encode(password).byteLength > maxBytes
}

export function passwordHint(password) {
  return typeof password === 'string' && isTooLong(password)
    ? 'Lösenordet är för långt. Välj ett kortare lösenord.'
    : passwordRequirements
}

export function isValidNewPassword(password) {
  return (
    typeof password === 'string' &&
    !isTooLong(password) &&
    !/[\uD800-\uDFFF]/u.test(password) &&
    [...password].length >= minCharacters &&
    /\p{Lu}/u.test(password) &&
    /[\p{P}\p{S}]/u.test(password)
  )
}
