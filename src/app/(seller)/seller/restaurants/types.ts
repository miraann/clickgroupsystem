import type { RestaurantStatus } from '@/types'

export interface Restaurant {
  id: string
  name: string
  email: string | null
  phone: string | null
  plan: string
  status: RestaurantStatus
  created_at: string
  settings: Record<string, unknown>
}

export const EMPTY_FORM = {
  name: '',
  ownerName: '',
  email: '',
  phone: '',
  plan: 'professional',
  password: '',
}
