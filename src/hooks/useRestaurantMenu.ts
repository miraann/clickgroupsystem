import { useEffect } from 'react'
import useSWR, { mutate as swrMutate } from 'swr'
import { createClient } from '@/lib/supabase/client'

// ── Types ────────────────────────────────────────────────────────
interface MenuRestaurant {
  id: string
  name: string
  logo_url: string | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  settings: any
}

interface MenuCategory {
  id: string
  name: string
  name_en: string | null
  name_ar: string | null
  color: string | null
  icon: string | null
  sort_order: number
}

interface MenuOffer {
  id: string
  title: string
  description: string | null
  date_label: string | null
  image_url: string | null
}

interface MenuItem {
  id: string
  name: string
  name_en: string | null
  name_ar: string | null
  description: string | null
  price: number
  delivery_price: number | null
  image_url: string | null
  category_id: string | null
  available_delivery: boolean
  available_guest: boolean
}

interface KitchenNote {
  id: string
  text: string
}

interface RestaurantMenuData {
  restaurant: MenuRestaurant | null
  categories: MenuCategory[]
  offers: MenuOffer[]
  items: MenuItem[]
  notes: KitchenNote[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  template: any | null
}

// ── Fetcher ──────────────────────────────────────────────────────
async function fetchRestaurantMenu(restaurantId: string): Promise<RestaurantMenuData> {
  const supabase = createClient()

  const [restaurant, categories, offers, items, notes, template] = await Promise.all([
    // `restaurant_public` (not the base `restaurants` table): the tenant-RLS
    // migration 20260829_02 closed anon SELECT on `restaurants`. The view
    // exposes name/logo + an allow-listed slice of `settings` to anon — see
    // supabase/migrations/20260909_02_public_menu_read.sql.
    supabase.from('restaurant_public').select('id, name, logo_url, settings').eq('id', restaurantId).maybeSingle(),
    supabase
      .from('menu_categories')
      .select('id, name, name_en, name_ar, color, icon, sort_order')
      .eq('restaurant_id', restaurantId)
      .eq('active', true)
      .order('sort_order'),
    supabase
      .from('events_offers')
      .select('id, title, description, date_label, image_url')
      .eq('restaurant_id', restaurantId)
      .eq('active', true)
      .order('sort_order'),
    supabase
      .from('menu_items')
      .select(
        'id, name, name_en, name_ar, description, price, delivery_price, image_url, category_id, available_delivery, available_guest',
      )
      .eq('restaurant_id', restaurantId)
      .eq('available', true)
      .order('sort_order'),
    supabase
      .from('kitchen_notes')
      .select('id, text')
      .eq('restaurant_id', restaurantId)
      .eq('active', true)
      .order('sort_order'),
    supabase.from('menu_template_settings').select('*').eq('restaurant_id', restaurantId).maybeSingle(),
  ])

  return {
    restaurant: restaurant.data ?? null,
    categories: (categories.data ?? []) as MenuCategory[],
    offers: (offers.data ?? []) as MenuOffer[],
    items: (items.data ?? []) as MenuItem[],
    notes: (notes.data ?? []) as KitchenNote[],
    template: template.data ?? null,
  }
}

// ── Hook ─────────────────────────────────────────────────────────
export function useRestaurantMenu(restaurantId: string | null) {
  const swrKey = restaurantId ? `restaurant-menu-${restaurantId}` : null

  const result = useSWR<RestaurantMenuData>(swrKey, () => fetchRestaurantMenu(restaurantId!), {
    revalidateOnFocus: false,
    dedupingInterval: 60_000,
    revalidateOnReconnect: true,
    keepPreviousData: true,
  })

  // Realtime: revalidate whenever any menu_item row for this restaurant changes
  useEffect(() => {
    if (!restaurantId) return
    const supabase = createClient()
    const channel = supabase
      .channel(`menu-items-rt-${restaurantId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'menu_items', filter: `restaurant_id=eq.${restaurantId}` },
        () => {
          swrMutate(`restaurant-menu-${restaurantId}`)
        },
      )
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [restaurantId])

  return result
}
