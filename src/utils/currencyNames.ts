// Intl.DisplayNames construction is expensive and the app asks for the same
// locale hundreds of times while building the currency list, so keep one
// formatter per locale.
const displayNamesCache = new Map<string, Intl.DisplayNames>()

export function getCurrencyName(code: string, locale: string = 'ru-RU'): string {
  try {
    let displayNames = displayNamesCache.get(locale)
    if (!displayNames) {
      displayNames = new Intl.DisplayNames([locale], { type: 'currency' })
      displayNamesCache.set(locale, displayNames)
    }
    return displayNames.of(code) ?? code
  } catch {
    return code
  }
}
