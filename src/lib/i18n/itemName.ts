import type { Lang } from './translations'

export interface TranslatableName {
  name: string
  name_en?: string | null
  name_ar?: string | null
}

/**
 * The item name to show in the current UI language. `name` is the main name;
 * English and Arabic fall back to it when their translation is empty.
 */
export function itemName(item: TranslatableName, lang: Lang): string {
  const alt = lang === 'en' ? item.name_en : lang === 'ar' ? item.name_ar : null
  return alt?.trim() || item.name
}

/** True when the search text matches the item in any of its names. */
export function itemNameMatches(item: TranslatableName, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [item.name, item.name_en, item.name_ar].some(n => n?.toLowerCase().includes(q))
}
