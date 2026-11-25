// Shared by the delivery-desk and driver new-order alerts.
/**
 * Synthesized two-tone chime via Web Audio API — used whenever
 * /sounds/order-alert.mp3 is missing, fails to decode, or playback is
 * blocked. No network/file dependency, so it always works once the
 * AudioContext is allowed to run (any prior user gesture on the page).
 */
export function playFallbackChime() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Ctx: typeof AudioContext = window.AudioContext || (window as any).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()

    const playTone = (freq: number, startAt: number, duration: number) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startAt)
      gain.gain.setValueAtTime(0, ctx.currentTime + startAt)
      gain.gain.linearRampToValueAtTime(0.35, ctx.currentTime + startAt + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startAt + duration)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(ctx.currentTime + startAt)
      osc.stop(ctx.currentTime + startAt + duration + 0.05)
    }

    // Two-note "ding-dong" chime
    playTone(880, 0, 0.25)
    playTone(659, 0.22, 0.35)

    // Free the context once the chime has finished playing
    setTimeout(() => {
      ctx.close().catch(() => {})
    }, 900)
  } catch {
    /* Web Audio unsupported — silently skip, popup + vibration still fire */
  }
}
