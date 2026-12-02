import useSWR from 'swr'
import { createClient } from '@/lib/supabase/client'

interface ModRow {
  required: boolean | null
  min_select: number | null
  modifier_options: { id: string }[] | null
}

interface LinkRow {
  item_id: string
  menu_modifiers: ModRow | ModRow[] | null
}

const EMPTY = new Set<string>()

/**
 * Menu items that have a modifier group the guest has to choose from
 * (required, or min_select > 0, and at least one option). Quick "+" buttons
 * open the item dialog for these instead of adding the item straight away.
 */
export function useItemsNeedingChoice(restaurantId: string | null): Set<string> {
  const { data } = useSWR(restaurantId ? ['items-needing-choice', restaurantId] : null, async () => {
    const { data: rows } = await createClient()
      .from('menu_item_modifiers')
      .select('item_id, menu_modifiers!inner(restaurant_id, required, min_select, modifier_options(id))')
      .eq('menu_modifiers.restaurant_id', restaurantId as string)

    const ids = new Set<string>()
    for (const row of (rows ?? []) as unknown as LinkRow[]) {
      const mods = Array.isArray(row.menu_modifiers)
        ? row.menu_modifiers
        : row.menu_modifiers
          ? [row.menu_modifiers]
          : []
      if (mods.some(m => (m.modifier_options?.length ?? 0) > 0 && (m.required || (m.min_select ?? 0) > 0))) {
        ids.add(row.item_id)
      }
    }
    return ids
  })
  return data ?? EMPTY
}
