'use client'
import { useEffect, useRef } from 'react'
import { playFallbackChime } from '@/lib/chime'
import { createClient } from '@/lib/supabase/client'

/**
 * Drop into the delivery-orders staff screen (dashboard/delivery-orders/page.tsx).
 * ActivityToast already shows a silent visual toast for new delivery orders,
 * but the delivery kiosk tablet usually sits on a counter with nobody looking
 * at it — this adds the audio cue that screen already relies on elsewhere
 * (cashier's playNewOrderAlert, driver's DriverOrderAlert).
 */
export default function DeliveryOrderAlert({ restaurantId }: { restaurantId: string | null }) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const mp3FailedRef = useRef(false)

  useEffect(() => {
    const audio = new Audio('/sounds/order-alert.mp3')
    audio.loop = false
    audio.preload = 'auto'
    audio.addEventListener('error', () => {
      mp3FailedRef.current = true
    })
    audioRef.current = audio
  }, [])

  const playAlertSound = () => {
    if (mp3FailedRef.current || !audioRef.current) {
      playFallbackChime()
      return
    }
    audioRef.current.currentTime = 0
    audioRef.current.play().catch(() => playFallbackChime())
  }

  useEffect(() => {
    if (!restaurantId) return
    const supabase = createClient()

    const channel = supabase
      .channel(`delivery-order-alert-${restaurantId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantId}` },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (payload: any) => {
          if (payload.new?.source !== 'delivery') return
          playAlertSound()
          if (navigator.vibrate) navigator.vibrate([200, 100, 200])
        },
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [restaurantId])

  return null
}
