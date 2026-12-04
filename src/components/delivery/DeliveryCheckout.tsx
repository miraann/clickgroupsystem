'use client'

import { motion, AnimatePresence } from 'framer-motion'
import {
  Loader2,
  MapPin,
  X,
  Check,
  CheckCircle2,
  AlertCircle,
  Truck,
  Clock,
  Package,
  Crosshair,
  Eye,
  ShieldCheck,
  ChevronRight,
  User,
  Phone,
  Tag,
} from 'lucide-react'
import dynamic from 'next/dynamic'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useLanguage } from '@/lib/i18n/LanguageContext'

// Lazy-load the map to avoid SSR
const LocationPickerMap = dynamic(() => import('@/components/delivery/LocationPickerMap'), {
  ssr: false,
  loading: () => (
    <div
      className="w-full flex items-center justify-center"
      style={{ height: 160, background: 'rgba(255,255,255,0.03)' }}
    >
      <Loader2 className="w-5 h-5 animate-spin text-amber-400/40" />
    </div>
  ),
})

// Map height: 160px on small phones, 200px on larger screens
const MAP_H = typeof window !== 'undefined' && window.innerWidth < 390 ? 160 : 200

// ─── Constants ────────────────────────────────────────────────────────────────
// @vladmandic/face-api ships model weights INSIDE the npm package (model/ dir),
// so jsDelivr can serve them reliably — unlike face-api.js which omits weights.
const MODEL_CDN = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model'

const EAR_CLOSE = 0.21 // EAR drops below → eye closed
const EAR_OPEN = 0.27 // EAR rises above → blink complete

// Face validation thresholds — tuned for whole-face / mid-distance capture
const SCORE_MIN = 0.8 // slightly lower: smaller face = harder to detect
const AREA_MIN = 0.1 // face can be as little as 10% of frame (user further back)
const AREA_MAX = 0.38 // cap: if face exceeds 38% the user is too close
const CENTRE_MAX = 0.2 // face centre within ±20% of frame centre
const ROLL_MAX = 15 // max head roll in degrees
const YAW_MAX = 0.3 // slightly more lenient yaw for mid-distance
const HOLD_MS = 3000 // ms face must stay valid before auto-capture

// ─── Types ────────────────────────────────────────────────────────────────────
interface Pt {
  x: number
  y: number
}

export interface DeliveryCheckoutProps {
  restaurantId: string
  primaryColor: string
  cartCount: number
  cartTotal: number
  formatPrice: (n: number) => string
  onClose: () => void
  // Prices, fee and discount are recomputed server-side from the coupon code —
  // nothing money-related is passed up from here.
  onConfirm: (
    name: string,
    phone: string,
    lat: number | null,
    lng: number | null,
    address: string | null,
    couponCode: string | null,
    selfieUrl: string | null,
  ) => void
  placing: boolean
  placeError: string | null
  deliveryFee: number
  estimatedTime: number
  minOrder: number
  faceScanEnabled?: boolean
}

type Step = 'details' | 'scan'
type ScanPhase = 'loading' | 'searching' | 'face_found' | 'captured' | 'error'

// ─── Math helpers ─────────────────────────────────────────────────────────────
function dist(a: Pt, b: Pt): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2)
}

// Eye Aspect Ratio — 6 ordered eye landmarks:
// [0]=left-corner, [1]=top-left, [2]=top-right,
// [3]=right-corner, [4]=bottom-right, [5]=bottom-left
function calcEAR(pts: Pt[]): number {
  const a = dist(pts[1], pts[5])
  const b = dist(pts[2], pts[4])
  const c = dist(pts[0], pts[3])
  if (c === 0) return 1
  return (a + b) / (2 * c)
}

// ─── Face Scan Panel ──────────────────────────────────────────────────────────
type Guidance = 'move_back' | 'move_closer' | 'center_face' | 'look_straight' | 'show_full_face' | null
const GUIDE_CFG: Record<
  NonNullable<Guidance>,
  {
    icon: string
    key:
      | 'dck_fs_move_back'
      | 'dck_fs_move_closer'
      | 'dck_fs_center_face'
      | 'dck_fs_look_straight'
      | 'dck_fs_show_full_face'
    color: string
    bg: string
    border: string
  }
> = {
  move_back: { icon: '↕', key: 'dck_fs_move_back', color: '#ffffff', bg: '#F59E0B', border: '#D97706' },
  move_closer: {
    icon: '↔',
    key: 'dck_fs_move_closer',
    color: '#fbbf24',
    bg: 'rgba(245,158,11,0.22)',
    border: 'rgba(245,158,11,0.50)',
  },
  center_face: {
    icon: '◎',
    key: 'dck_fs_center_face',
    color: '#7dd3fc',
    bg: 'rgba(56,189,248,0.20)',
    border: 'rgba(56,189,248,0.45)',
  },
  look_straight: {
    icon: '👁',
    key: 'dck_fs_look_straight',
    color: '#f9a8d4',
    bg: 'rgba(244,114,182,0.20)',
    border: 'rgba(244,114,182,0.45)',
  },
  show_full_face: {
    icon: '↕',
    key: 'dck_fs_show_full_face',
    color: '#fbbf24',
    bg: 'rgba(245,158,11,0.22)',
    border: 'rgba(245,158,11,0.50)',
  },
}

function FaceScanPanel({
  onVerified,
  placing,
  placeError,
}: {
  onVerified: (selfieUrl: string) => void
  placing: boolean
  placeError: string | null
}) {
  const { t } = useLanguage()
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const rafRef = useRef<number>(0)
  const frameCount = useRef(0)
  const eyeDown = useRef(false)
  const validSince = useRef<number | null>(null)
  const didCapture = useRef(false)
  // Last validated face bounding box (video pixel coords, un-mirrored) — used by doCapture
  const lastBoxRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null)

  const [phase, setPhase] = useState<ScanPhase>('loading')
  const [errMsg, setErrMsg] = useState('')
  const [captured, setCaptured] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [retryKey, setRetryKey] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [uploadErr, setUploadErr] = useState<string | null>(null)
  const [guidance, setGuidance] = useState<Guidance>(null)
  const [hasFace, setHasFace] = useState(false)

  // Order submission (fired after upload) failed — re-enable confirm/retake so the user can retry
  useEffect(() => {
    if (placeError) setUploading(false)
  }, [placeError])

  function retake() {
    didCapture.current = false
    frameCount.current = 0
    eyeDown.current = false
    validSince.current = null
    lastBoxRef.current = null
    setCaptured(null)
    setProgress(0)
    setErrMsg('')
    setUploadErr(null)
    setGuidance(null)
    setHasFace(false)
    setPhase('loading')
    setRetryKey(k => k + 1)
  }

  async function uploadSelfie(dataUrl: string): Promise<string> {
    const res = await fetch('/api/upload/selfie', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl }),
    })
    const json = (await res.json()) as { ok: boolean; url?: string; error?: string }
    if (!res.ok || !json.ok) throw new Error(json.error ?? t.dck_fs_upload_fail)
    return json.url!
  }

  useEffect(() => {
    let cancelled = false
    didCapture.current = false
    frameCount.current = 0
    eyeDown.current = false
    validSince.current = null
    lastBoxRef.current = null

    // ── Capture: draw FIRST, then stop stream (stopping first blacks out iOS) ──
    // Uses the last validated face bounding box for a face-centred padded crop.
    function doCapture() {
      const vid = videoRef.current
      if (!vid || didCapture.current) return
      didCapture.current = true
      cancelAnimationFrame(rafRef.current)

      const W = vid.videoWidth || 480
      const H = vid.videoHeight || 640
      const OUT = 320 // output canvas size (square, device-agnostic)
      // tinyFaceDetector box only covers tight facial features (eyes→chin).
      // 1.85× gives generous margin for hair, ears, and chin/beard.
      const PAD = 1.85

      const off = document.createElement('canvas')
      off.width = OUT
      off.height = OUT
      const ctx = off.getContext('2d')!

      const fb = lastBoxRef.current
      if (fb) {
        // ── Face-centred padded crop ────────────────────────────────────────────
        // The face-api box is in un-mirrored video coords (CSS scaleX(-1) is only visual).
        // fCy at 0.45 of box height (5% above geometric centre) gives proportionally
        // more headroom above the box for hair while keeping the chin in frame.
        const fCx = fb.x + fb.w / 2
        const fCy = fb.y + fb.h * 0.45
        const half = (Math.max(fb.w, fb.h) * PAD) / 2

        // Clamp to video bounds (cropPadOk guard prevents this in practice)
        const srcX = Math.max(0, Math.round(fCx - half))
        const srcY = Math.max(0, Math.round(fCy - half))
        const srcX2 = Math.min(W, Math.round(fCx + half))
        const srcY2 = Math.min(H, Math.round(fCy + half))
        const srcW = srcX2 - srcX
        const srcH = srcY2 - srcY

        // Mirror the crop to match the mirrored video preview the user sees
        ctx.translate(OUT, 0)
        ctx.scale(-1, 1)
        ctx.drawImage(vid, srcX, srcY, srcW, srcH, 0, 0, OUT, OUT)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
      } else {
        // Fallback: letterboxed full frame (should never reach here after validation)
        const scale = OUT / Math.max(W, H)
        const fW = Math.round(W * scale)
        const fH = Math.round(H * scale)
        const offX = Math.round((OUT - fW) / 2)
        const offY = Math.round((OUT - fH) / 2)
        ctx.fillStyle = '#111'
        ctx.fillRect(0, 0, OUT, OUT)
        ctx.translate(OUT, 0)
        ctx.scale(-1, 1)
        ctx.drawImage(vid, offX, offY, fW, fH)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
      }

      streamRef.current?.getTracks().forEach(t => t.stop())
      setCaptured(off.toDataURL('image/webp', 0.82))
      setPhase('captured')
    }

    async function boot() {
      // 1. Start camera first — request portrait (taller) dimensions for 9:16
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 640 } },
        audio: false,
      })
      if (cancelled) {
        stream.getTracks().forEach(t => t.stop())
        return
      }
      streamRef.current = stream
      const vid = videoRef.current!
      vid.srcObject = stream
      await new Promise<void>(r => {
        vid.onloadedmetadata = () => r()
      })
      await vid.play()

      // 2. Load models in parallel (camera already streaming)
      const faceapi = await import('@vladmandic/face-api')
      try {
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_CDN),
          faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_CDN),
        ])
      } catch (modelErr) {
        throw new Error(`Model weights failed: ${(modelErr as Error).message}`)
      }
      if (cancelled) return
      setPhase('searching')

      const canvas = canvasRef.current!
      const ctx2d = canvas.getContext('2d')!

      async function tick() {
        if (cancelled || didCapture.current) return
        frameCount.current++

        const W = vid.videoWidth || 640
        const H = vid.videoHeight || 480
        if (canvas.width !== W) {
          canvas.width = W
          canvas.height = H
        }
        ctx2d.clearRect(0, 0, W, H)

        // Throttle to every 6th frame (~5 fps on a 30 fps camera)
        if (frameCount.current % 6 !== 0) {
          rafRef.current = requestAnimationFrame(tick)
          return
        }

        try {
          const det = await faceapi
            .detectSingleFace(vid, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 }))
            .withFaceLandmarks(true)

          if (cancelled || didCapture.current) return

          const cx = W / 2,
            cy = H / 2
          const rx = W * 0.2,
            ry = H * 0.28
          let isValid = false
          let faceDetected = false

          if (det) {
            faceDetected = true
            const box = det.detection.box
            const score = det.detection.score
            const le = det.landmarks.getLeftEye() as unknown as Pt[]
            const re = det.landmarks.getRightEye() as unknown as Pt[]

            const areaRatio = (box.width * box.height) / (W * H)
            const faceCx = box.x + box.width / 2
            const faceCy = box.y + box.height / 2
            const offX = Math.abs((faceCx - cx) / W)
            const offY = Math.abs((faceCy - cy) / H)

            const leMid: Pt = { x: (le[0].x + le[3].x) / 2, y: (le[0].y + le[3].y) / 2 }
            const reMid: Pt = { x: (re[0].x + re[3].x) / 2, y: (re[0].y + re[3].y) / 2 }
            const roll = Math.abs((Math.atan2(reMid.y - leMid.y, reMid.x - leMid.x) * 180) / Math.PI)

            const nose = det.landmarks.getNose() as unknown as Pt[]
            const noseTip = nose[3]
            const eyeMidX = (leMid.x + reMid.x) / 2
            const interEye = dist(leMid, reMid)
            const yaw = interEye > 0 ? Math.abs(noseTip.x - eyeMidX) / interEye : 1

            const jaw = det.landmarks.getJawOutline() as unknown as Pt[]
            const lBrow = det.landmarks.getLeftEyeBrow() as unknown as Pt[]
            const rBrow = det.landmarks.getRightEyeBrow() as unknown as Pt[]
            const chinY = jaw[8].y
            const browTopY = Math.min(...[...lBrow, ...rBrow].map((p: Pt) => p.y))
            const eyeMidY = (leMid.y + reMid.y) / 2
            const faceSpan = chinY - browTopY
            const wholeface =
              chinY > eyeMidY && browTopY < eyeMidY && faceSpan >= H * 0.18 && browTopY > H * 0.01 && chinY < H * 0.99

            const noClip = box.x >= 0 && box.y >= 0 && box.x + box.width <= W && box.y + box.height <= H

            // Padded crop region must fit entirely within the video frame.
            // CROP_PAD and the fCy shift must mirror doCapture constants exactly.
            const CROP_PAD = 1.85
            const cropFCy = box.y + box.height * 0.45 // same vertical shift as doCapture
            const cropHalf = (Math.max(box.width, box.height) * CROP_PAD) / 2
            const cropPadOk =
              faceCx - cropHalf >= 0 && cropFCy - cropHalf >= 0 && faceCx + cropHalf <= W && cropFCy + cropHalf <= H

            isValid =
              score >= SCORE_MIN &&
              noClip &&
              cropPadOk &&
              areaRatio >= AREA_MIN &&
              areaRatio <= AREA_MAX &&
              offX <= CENTRE_MAX &&
              offY <= CENTRE_MAX &&
              roll <= ROLL_MAX &&
              yaw <= YAW_MAX &&
              wholeface

            // Save validated box so doCapture can crop precisely at this position
            if (isValid) lastBoxRef.current = { x: box.x, y: box.y, w: box.width, h: box.height }

            // Specific user guidance
            let newGuidance: Guidance = null
            if (!isValid) {
              if (areaRatio > AREA_MAX || !cropPadOk) newGuidance = 'move_back'
              else if (areaRatio < AREA_MIN) newGuidance = 'move_closer'
              else if (!wholeface) newGuidance = 'show_full_face'
              else if (offX > CENTRE_MAX || offY > CENTRE_MAX) newGuidance = 'center_face'
              else if (roll > ROLL_MAX || yaw > YAW_MAX) newGuidance = 'look_straight'
            }
            setGuidance(isValid ? null : newGuidance)

            // Blink detection (EAR)
            const ear = (calcEAR(le) + calcEAR(re)) / 2
            if (ear < EAR_CLOSE && !eyeDown.current) {
              eyeDown.current = true
            } else if (ear > EAR_OPEN && eyeDown.current) {
              eyeDown.current = false
              if (!didCapture.current && isValid) {
                doCapture()
                return
              }
            }

            // Eye landmark dots with glow
            const dotColor = isValid ? '#34d399' : '#F59E0B'
            const dotGlow = isValid ? 'rgba(52,211,153,0.75)' : 'rgba(245,158,11,0.60)'
            ;[...le, ...re].forEach(p => {
              ctx2d.beginPath()
              ctx2d.arc(p.x, p.y, 2.5, 0, Math.PI * 2)
              ctx2d.fillStyle = dotColor
              ctx2d.shadowColor = dotGlow
              ctx2d.shadowBlur = 8
              ctx2d.fill()
              ctx2d.shadowBlur = 0
            })
          } else {
            setGuidance(null)
          }

          // Face guide oval
          const ovalColor = isValid ? '#34d399' : faceDetected ? 'rgba(245,158,11,0.95)' : 'rgba(255,255,255,0.30)'
          ctx2d.beginPath()
          ctx2d.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
          ctx2d.strokeStyle = ovalColor
          ctx2d.lineWidth = isValid ? 4.5 : 3
          ctx2d.shadowColor = isValid ? 'rgba(52,211,153,0.8)' : faceDetected ? 'rgba(245,158,11,0.6)' : 'transparent'
          ctx2d.shadowBlur = isValid || faceDetected ? 20 : 0
          ctx2d.stroke()
          ctx2d.shadowBlur = 0

          // Corner brackets at oval bounding box
          const bL = cx - rx,
            bR = cx + rx,
            bT = cy - ry,
            bB = cy + ry
          const bl = Math.min(rx, ry) * 0.28
          ctx2d.lineWidth = isValid ? 5.5 : faceDetected ? 4 : 3
          ctx2d.strokeStyle = ovalColor
          ctx2d.lineCap = 'round'
          ctx2d.shadowColor = isValid
            ? 'rgba(52,211,153,1)'
            : faceDetected
              ? 'rgba(245,158,11,0.8)'
              : 'rgba(255,255,255,0.5)'
          ctx2d.shadowBlur = isValid ? 24 : faceDetected ? 16 : 10
          const brackets: [number, number, number, number][] = [
            [bL, bT, 1, 1],
            [bR, bT, -1, 1],
            [bL, bB, 1, -1],
            [bR, bB, -1, -1],
          ]
          brackets.forEach(([x, y, dx, dy]) => {
            ctx2d.beginPath()
            ctx2d.moveTo(x + dx * bl, y)
            ctx2d.lineTo(x, y)
            ctx2d.lineTo(x, y + dy * bl)
            ctx2d.stroke()
          })
          ctx2d.shadowBlur = 0
          ctx2d.lineCap = 'butt'

          setHasFace(faceDetected)

          // Phase + auto-capture countdown
          if (isValid) {
            if (!validSince.current) validSince.current = Date.now()
            const elapsed = Date.now() - validSince.current
            setProgress(Math.min(100, (elapsed / HOLD_MS) * 100))
            setPhase('face_found')
            if (elapsed >= HOLD_MS && !didCapture.current) {
              doCapture()
              return
            }
          } else {
            if (validSince.current) {
              validSince.current = null
              setProgress(0)
            }
            setPhase('searching')
          }
        } catch {
          /* ignore per-frame detection errors */
        }

        if (!cancelled && !didCapture.current) {
          rafRef.current = requestAnimationFrame(tick)
        }
      }

      tick()
    }

    boot().catch(err => {
      if (cancelled) return
      const e = err as DOMException
      setErrMsg(
        e.name === 'NotAllowedError'
          ? t.dck_fs_cam_denied
          : e.name === 'NotFoundError'
            ? t.dck_fs_no_camera
            : t.dck_fs_detect_load_fail,
      )
      setPhase('error')
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(rafRef.current)
      streamRef.current?.getTracks().forEach(t => t.stop())
    }
  }, [retryKey])

  const RING_R = 17
  const RING_C = 2 * Math.PI * RING_R

  return (
    <div className="space-y-2">
      <style>{`
        @keyframes scanSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes facePulse { 0%,100% { opacity:0.9; } 50% { opacity:0.45; } }
      `}</style>

      {/* ── Camera viewport — 3:4 face capture, clamped height ──── */}
      {/*   Height: clamp(200px, 47dvh, 360px) keeps it in the       */}
      {/*   available space on every device without overflow.          */}
      <motion.div
        className="relative rounded-2xl overflow-hidden mx-auto"
        style={{
          height: 'clamp(200px, 47dvh, 360px)',
          width: 'calc(clamp(200px, 47dvh, 360px) * 3 / 4)',
          background: 'rgba(10,13,24,0.92)',
          border:
            phase === 'error'
              ? '1px solid rgba(239,68,68,0.38)'
              : phase === 'captured'
                ? '4px solid rgba(52,211,153,0.88)'
                : hasFace
                  ? '2px solid rgba(245,158,11,0.55)'
                  : '1px solid rgba(148,163,184,0.20)',
          transition: 'border 0.35s ease',
        }}
        animate={
          phase === 'face_found'
            ? {
                boxShadow: [
                  '0 0 0 3px rgba(52,211,153,0.12), 0 0 28px rgba(52,211,153,0.28)',
                  '0 0 0 5px rgba(52,211,153,0.32), 0 0 52px rgba(52,211,153,0.52)',
                  '0 0 0 3px rgba(52,211,153,0.12), 0 0 28px rgba(52,211,153,0.28)',
                ],
              }
            : {
                boxShadow:
                  phase === 'captured' ? '0 0 0 3px rgba(52,211,153,0.28), 0 0 36px rgba(52,211,153,0.32)' : 'none',
              }
        }
        transition={
          phase === 'face_found' ? { duration: 1.5, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.35 }
        }
      >
        {/* Live video */}
        <video
          ref={videoRef}
          className="w-full h-full object-cover"
          style={{ transform: 'scaleX(-1)', display: phase === 'captured' ? 'none' : 'block' }}
          playsInline
          muted
        />

        {/* Landmark + oval canvas */}
        <canvas
          ref={canvasRef}
          className="absolute inset-0 w-full h-full pointer-events-none"
          style={{
            transform: 'scaleX(-1)',
            display: phase === 'searching' || phase === 'face_found' ? 'block' : 'none',
          }}
        />

        {/* ── Loading overlay ── */}
        {phase === 'loading' && (
          <div
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3"
            style={{ backdropFilter: 'blur(10px)', background: 'rgba(8,11,22,0.76)' }}
          >
            <motion.div
              animate={{ rotate: 360 }}
              transition={{ duration: 1.1, repeat: Infinity, ease: 'linear' }}
              style={{
                width: 40,
                height: 40,
                borderRadius: '50%',
                border: '3px solid transparent',
                borderTopColor: '#F59E0B',
                borderRightColor: 'rgba(245,158,11,0.28)',
              }}
            />
            <p className="text-sm text-white/50 font-medium">{t.dck_fs_starting_camera}</p>
          </div>
        )}

        {/* ── Idle: soft breathing rings when no face in frame ── */}
        {phase === 'searching' && !hasFace && (
          <div className="absolute inset-0 pointer-events-none z-10">
            {/* Outer dashed ring — matches oval bounding box proportions */}
            <motion.div
              className="absolute"
              style={{
                left: '28%',
                right: '28%',
                top: '21%',
                bottom: '21%',
                borderRadius: '50%',
                border: '1.5px dashed rgba(148,163,184,0.32)',
              }}
              animate={{ opacity: [0.3, 0.88, 0.3], scale: [0.98, 1.03, 0.98] }}
              transition={{ duration: 3.8, repeat: Infinity, ease: 'easeInOut' }}
            />
            {/* Inner solid ring */}
            <motion.div
              className="absolute"
              style={{
                left: '34%',
                right: '34%',
                top: '27%',
                bottom: '27%',
                borderRadius: '50%',
                border: '1px solid rgba(148,163,184,0.14)',
              }}
              animate={{ opacity: [0.15, 0.55, 0.15], scale: [1.03, 0.97, 1.03] }}
              transition={{ duration: 3.8, repeat: Infinity, ease: 'easeInOut', delay: 0.7 }}
            />
            {/* Centre glow dot */}
            <motion.div
              className="absolute inset-0 flex items-center justify-center"
              animate={{ opacity: [0.22, 0.65, 0.22] }}
              transition={{ duration: 3.8, repeat: Infinity, ease: 'easeInOut', delay: 1.4 }}
            >
              <div
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: 'rgba(148,163,184,0.55)',
                  boxShadow: '0 0 18px 8px rgba(148,163,184,0.18)',
                }}
              />
            </motion.div>
          </div>
        )}

        {/* ── Active scan: amber beam + spin arc, only once face enters frame ── */}
        {phase === 'searching' && hasFace && (
          <div className="absolute inset-0 pointer-events-none z-10">
            {/* Spinning arc */}
            <div
              className="absolute"
              style={{
                left: '28%',
                right: '28%',
                top: '20%',
                bottom: '20%',
                borderRadius: '50%',
                border: '2px solid transparent',
                borderTopColor: 'rgba(245,158,11,0.75)',
                borderRightColor: 'rgba(245,158,11,0.22)',
                animation: 'scanSpin 1.8s linear infinite',
              }}
            />
            {/* Clipped beam — travels within oval bounding box */}
            <div className="absolute overflow-hidden" style={{ top: '22%', bottom: '22%', left: '30%', right: '30%' }}>
              <motion.div
                className="absolute left-0 right-0"
                style={{
                  height: 3,
                  borderRadius: 2,
                  background:
                    'linear-gradient(90deg, transparent 0%, rgba(245,158,11,0.55) 20%, #FFF0A0 50%, rgba(245,158,11,0.55) 80%, transparent 100%)',
                  boxShadow: '0 0 10px 5px rgba(245,158,11,0.68), 0 0 28px 12px rgba(245,158,11,0.28)',
                }}
                animate={{ top: ['-4px', '100%'], opacity: [0, 1, 1, 0] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut', times: [0, 0.06, 0.94, 1] }}
              />
              <motion.div
                className="absolute left-0 right-0"
                style={{
                  height: 64,
                  marginTop: 3,
                  background:
                    'linear-gradient(to bottom, rgba(245,158,11,0.22) 0%, rgba(245,158,11,0.06) 40%, transparent 100%)',
                }}
                animate={{ top: ['-4px', '100%'], opacity: [0, 0.85, 0.85, 0] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut', times: [0, 0.06, 0.94, 1] }}
              />
            </div>
          </div>
        )}

        {/* ── Face-found: circular progress ring (top-right corner) ── */}
        {phase === 'face_found' && (
          <div className="absolute top-3 right-3 z-10 pointer-events-none">
            <svg width="44" height="44" viewBox="0 0 44 44">
              <circle cx="22" cy="22" r={RING_R} stroke="rgba(52,211,153,0.15)" strokeWidth="3" fill="none" />
              <circle
                cx="22"
                cy="22"
                r={RING_R}
                stroke="#34d399"
                strokeWidth="3"
                fill="none"
                strokeLinecap="round"
                transform="rotate(-90 22 22)"
                strokeDasharray={RING_C}
                strokeDashoffset={RING_C * (1 - progress / 100)}
                style={{ transition: 'stroke-dashoffset 0.15s linear' }}
              />
              <text
                x="22"
                y="26"
                textAnchor="middle"
                fill="#34d399"
                fontSize="9"
                fontWeight="700"
                fontFamily="system-ui"
              >
                {Math.round(progress)}%
              </text>
            </svg>
          </div>
        )}

        {/* ── Dynamic guidance overlay (glassmorphism pill, centered) ── */}
        <AnimatePresence>
          {guidance &&
            phase === 'searching' &&
            (() => {
              const cfg = GUIDE_CFG[guidance]
              return (
                <motion.div
                  key={guidance}
                  initial={{ opacity: 0, y: -8, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.9 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="absolute z-20 pointer-events-none"
                  style={{
                    top: '79%',
                    left: '50%',
                    transform: 'translateX(-50%)',
                    background: cfg.bg,
                    backdropFilter: 'blur(18px) saturate(180%)',
                    border: `1px solid ${cfg.border}`,
                    borderRadius: 999,
                    padding: '7px 16px',
                    color: cfg.color,
                    fontSize: 11,
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                    boxShadow: `0 4px 20px ${cfg.bg}`,
                  }}
                >
                  {cfg.icon}
                  {'  '}
                  {t[cfg.key]}
                </motion.div>
              )
            })()}
        </AnimatePresence>

        {/* ── Searching: no-guidance hint ── */}
        {phase === 'searching' && !guidance && (
          <div className="absolute bottom-3 left-0 right-0 flex justify-center z-10 pointer-events-none">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.7 }}
              className="px-3.5 py-1.5 rounded-full text-xs font-medium"
              style={{
                background: 'rgba(0,0,0,0.58)',
                border: '1px solid rgba(255,255,255,0.12)',
                color: 'rgba(255,255,255,0.52)',
                backdropFilter: 'blur(12px)',
              }}
            >
              Position your face in the oval
            </motion.div>
          </div>
        )}

        {/* ── Face found: blink hint (pulsing) ── */}
        {phase === 'face_found' && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            className="absolute bottom-3 left-0 right-0 flex justify-center z-10 pointer-events-none"
          >
            <div
              className="px-3.5 py-1.5 rounded-full text-xs font-semibold"
              style={{
                background: 'rgba(52,211,153,0.18)',
                border: '1px solid rgba(52,211,153,0.42)',
                color: '#34d399',
                backdropFilter: 'blur(12px)',
                animation: 'facePulse 1.4s ease-in-out infinite',
              }}
            >
              Hold still · blink to capture instantly
            </div>
          </motion.div>
        )}

        {/* ── Error ── */}
        {phase === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 z-10">
            <div
              className="w-12 h-12 rounded-full flex items-center justify-center"
              style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.28)' }}
            >
              <AlertCircle className="w-6 h-6 text-rose-400" />
            </div>
            <p className="text-xs text-white/55 text-center leading-relaxed">{errMsg}</p>
            <button
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-xl text-xs font-semibold text-white/80 transition-all active:scale-95"
              style={{ background: 'rgba(255,255,255,0.09)', border: '1px solid rgba(255,255,255,0.14)' }}
            >
              Try Again
            </button>
          </div>
        )}

        {/* ── Captured selfie preview ── */}
        {phase === 'captured' && captured && (
          <img src={captured} alt="Captured selfie" className="w-full h-full object-cover" />
        )}

        {/* ── Glassmorphism upload processing overlay ── */}
        <AnimatePresence>
          {uploading && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22 }}
              className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-4"
              style={{ background: 'rgba(10,13,24,0.86)', backdropFilter: 'blur(22px) saturate(160%)' }}
            >
              <div className="relative w-16 h-16 flex items-center justify-center">
                <motion.div
                  className="absolute inset-0 rounded-full"
                  style={{ border: '2px solid rgba(52,211,153,0.38)' }}
                  animate={{ scale: [1, 1.55, 1], opacity: [0.8, 0, 0.8] }}
                  transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                />
                <motion.div
                  className="absolute inset-0 rounded-full"
                  style={{ border: '2px solid rgba(52,211,153,0.20)' }}
                  animate={{ scale: [1, 1.9, 1], opacity: [0.55, 0, 0.55] }}
                  transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut', delay: 0.45 }}
                />
                <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
              </div>
              <div className="text-center">
                <p className="text-sm text-emerald-400 font-semibold">{t.dck_fs_processing}</p>
                <p className="text-[11px] text-white/35 mt-1">{t.dck_fs_uploading}</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* ── Auto-capture progress bar (below camera) ─────────── */}
      <AnimatePresence>
        {phase === 'face_found' && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.22 }}
            className="space-y-1.5 px-1"
          >
            {/* Percentage centered */}
            <div className="flex flex-col items-center justify-center mx-auto">
              <span className="font-semibold text-xl text-amber-500 tracking-wider">{Math.round(progress)}%</span>
            </div>

            {/* Pill progress bar — outer div has no overflow:hidden so the thumb renders freely */}
            <div className="relative" style={{ height: 36 }}>
              {/* Track + gradient fill (clipped inside pill shape) */}
              <div
                className="absolute inset-0 rounded-full overflow-hidden"
                style={{ background: 'rgba(255,255,255,0.07)', border: '1.5px solid rgba(255,255,255,0.10)' }}
              >
                <motion.div
                  className="absolute left-0 top-0 bottom-0 rounded-full"
                  style={{
                    background: 'linear-gradient(90deg, #D97706 0%, #F59E0B 55%, #EAB308 100%)',
                    boxShadow: '0 0 12px rgba(245,158,11,0.5)',
                  }}
                  animate={{ width: `${Math.max(progress, 10)}%` }}
                  transition={{ duration: 0.15 }}
                />
              </div>

              {/* Circle thumb positioned at fill's right edge */}
              <motion.div
                className="absolute top-1/2"
                animate={{ left: `${Math.max(progress, 10)}%` }}
                transition={{ duration: 0.15 }}
                style={{ zIndex: 2 }}
              >
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: '50%',
                    background: '#ffffff',
                    border: '3px solid #D97706',
                    boxShadow: '0 0 14px rgba(245,158,11,0.70), 0 2px 8px rgba(0,0,0,0.28)',
                    transform: 'translate(-50%, -50%)',
                  }}
                />
              </motion.div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Post-capture: confirm / retake ───────────────────── */}
      {phase === 'captured' && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28 }}
          className="space-y-2"
        >
          <div
            className="flex items-center gap-2 px-3 py-2 rounded-xl"
            style={{ background: 'rgba(52,211,153,0.08)', border: '1px solid rgba(52,211,153,0.22)' }}
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <p className="text-[10px] text-emerald-400 font-semibold">{t.dck_fs_liveness_ok}</p>
          </div>

          {uploadErr && (
            <div
              className="flex items-center gap-2 px-3 py-2 rounded-xl"
              style={{ background: 'rgba(239,68,68,0.07)', border: '1px solid rgba(239,68,68,0.20)' }}
            >
              <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <p className="text-[10px] text-rose-400">{uploadErr}</p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={retake}
              disabled={uploading || placing}
              className="py-3 rounded-2xl text-sm font-semibold transition-all active:scale-95 disabled:opacity-40"
              style={{
                background: 'rgba(0,0,0,0.05)',
                border: '1px solid rgba(0,0,0,0.15)',
                color: 'rgba(0,0,0,0.65)',
              }}
            >
              ↩ {t.dck_fs_retake}
            </button>
            <button
              onClick={async () => {
                if (!captured || uploading || placing) return
                setUploading(true)
                setUploadErr(null)
                try {
                  const url = await uploadSelfie(captured)
                  onVerified(url)
                } catch {
                  setUploadErr(t.dck_fs_upload_retry)
                  setUploading(false)
                }
              }}
              disabled={uploading || placing}
              className="py-3 rounded-2xl text-sm font-bold text-black transition-all active:scale-[0.97] disabled:opacity-60 flex items-center justify-center gap-1.5"
              style={{
                background: 'linear-gradient(135deg, #F59E0B 0%, #D97706 100%)',
                boxShadow: '0 6px 20px rgba(245,158,11,0.35)',
              }}
            >
              {placing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> {t.dck_placing_order}
                </>
              ) : (
                <>{t.dck_fs_confirm} →</>
              )}
            </button>
          </div>
        </motion.div>
      )}

      {/* ── Why verification card — only on taller screens ──────── */}
      {(phase === 'loading' || phase === 'searching') && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5 }}
          className="hidden sm:block rounded-2xl px-4 py-3 space-y-1.5"
          style={{ background: 'rgba(245,158,11,0.04)', border: '1px solid rgba(245,158,11,0.14)' }}
        >
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
            <p className="text-xs font-bold text-amber-400">{t.dck_fs_why_title}</p>
          </div>
          <p className="text-[11px] text-white/40 leading-relaxed">{t.dck_fs_why_body}</p>
        </motion.div>
      )}
    </div>
  )
}

// ─── Step indicator ───────────────────────────────────────────────────────────
function StepIndicator({ step, primaryColor }: { step: Step; primaryColor: string }) {
  const { t } = useLanguage()
  const steps: { id: Step; label: string }[] = [
    { id: 'details', label: t.dck_step_order },
    { id: 'scan', label: t.dck_step_verify },
  ]
  const activeIdx = steps.findIndex(s => s.id === step)

  return (
    <div className="flex items-center gap-2">
      {steps.map((s, i) => {
        const past = i < activeIdx
        const active = i === activeIdx
        return (
          <div key={s.id} className="flex items-center gap-2">
            <div className="flex items-center gap-1.5">
              <div
                className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold transition-all duration-300"
                style={{
                  background: active ? primaryColor : past ? 'rgba(16,185,129,0.14)' : 'rgba(0,0,0,0.06)',
                  color: active ? '#000' : past ? '#059669' : 'rgba(0,0,0,0.28)',
                  border: active ? 'none' : past ? '1px solid rgba(16,185,129,0.30)' : '1px solid rgba(0,0,0,0.10)',
                }}
              >
                {past ? <Check className="w-2.5 h-2.5" strokeWidth={3} /> : i + 1}
              </div>
              <span
                className="text-[10px] font-semibold transition-colors duration-300"
                style={{ color: active ? 'rgba(0,0,0,0.85)' : past ? '#059669' : 'rgba(0,0,0,0.30)' }}
              >
                {s.label}
              </span>
            </div>
            {i < steps.length - 1 && (
              <div
                className="w-8 h-px transition-all duration-500"
                style={{ background: past ? 'rgba(16,185,129,0.35)' : 'rgba(0,0,0,0.10)' }}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─── Tiny shared primitives ───────────────────────────────────────────────────
function inputStyle(error?: string, warn?: boolean): React.CSSProperties {
  return {
    background: error ? 'rgba(239,68,68,0.06)' : warn ? 'rgba(245,158,11,0.05)' : 'rgba(0,0,0,0.04)',
    border: `1px solid ${error ? 'rgba(239,68,68,0.38)' : warn ? 'rgba(245,158,11,0.38)' : 'rgba(0,0,0,0.10)'}`,
    transition: 'border-color 0.2s ease, background 0.2s ease',
  }
}

function FieldWrap({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-2 block">{label}</label>
      {children}
      {error && (
        <p className="text-[11px] text-rose-400 mt-1 flex items-center gap-1">
          <AlertCircle className="w-3 h-3 shrink-0" />
          {error}
        </p>
      )}
    </div>
  )
}

function TotalRow({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div
      className="flex justify-between items-center px-4 py-2.5"
      style={{ borderBottom: '1px solid rgba(0,0,0,0.06)' }}
    >
      <span className={`text-xs ${accent ? 'text-emerald-600' : 'text-gray-400'}`}>{label}</span>
      <span className={`text-xs font-semibold ${accent ? 'text-emerald-600' : 'text-gray-700'}`}>{value}</span>
    </div>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────
export default function DeliveryCheckout({
  restaurantId,
  primaryColor,
  cartCount,
  cartTotal,
  formatPrice,
  onClose,
  onConfirm,
  placing,
  placeError,
  deliveryFee,
  estimatedTime,
  minOrder,
  faceScanEnabled = true,
}: DeliveryCheckoutProps) {
  const { t } = useLanguage()

  // ── Navigation step — details first, face scan (when enabled) confirms last ─
  const [step, setStep] = useState<Step>('details')

  // ── Form state ─────────────────────────────────────────────
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [lat, setLat] = useState<number | null>(null)
  const [lng, setLng] = useState<number | null>(null)
  const [flyLat, setFlyLat] = useState<number | null>(null)
  const [flyLng, setFlyLng] = useState<number | null>(null)
  const [address, setAddress] = useState<string | null>(null)
  const [accuracy, setAccuracy] = useState<number | null>(null)
  const [gpsLoad, setGpsLoad] = useState(false)
  const [gpsErr, setGpsErr] = useState('')
  const [errors, setErrors] = useState<{ name?: string; phone?: string; loc?: string }>({})

  // ── Coupon state ───────────────────────────────────────────
  const [couponCode, setCouponCode] = useState('')
  const [appliedCoupon, setAppliedCoupon] = useState<{ id: string; code: string; discount: number } | null>(null)
  const [couponErr, setCouponErr] = useState<string | null>(null)
  const [couponLoading, setCouponLoading] = useState(false)

  // Restaurant-wide delivery settings. guest_place_delivery_order recomputes
  // the same fee / minimum server-side, so what's shown here is what's charged.
  const effFee = deliveryFee
  const effMinOrder = minOrder
  const effEta = estimatedTime

  // Refs for cleanup
  const watchRef = useRef<number | null>(null)
  const geocodeTO = useRef<ReturnType<typeof setTimeout> | null>(null)

  const phoneOk = /^[\d\s\-\+\(\)]{7,15}$/.test(phone.trim())

  // Cleanup on unmount
  useEffect(
    () => () => {
      if (watchRef.current !== null) navigator.geolocation.clearWatch(watchRef.current)
      if (geocodeTO.current) clearTimeout(geocodeTO.current)
    },
    [],
  )

  // ── Reverse geocode (debounced) ────────────────────────────
  const reverseGeocode = useCallback(async (la: number, lo: number) => {
    if (geocodeTO.current) clearTimeout(geocodeTO.current)
    geocodeTO.current = setTimeout(async () => {
      try {
        const res = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${la}&lon=${lo}&format=json`, {
          headers: { 'Accept-Language': 'en' },
        })
        const data = (await res.json()) as { display_name?: string }
        setAddress(data.display_name ?? null)
      } catch {
        /* silent */
      }
    }, 600)
  }, [])

  const handleMapMove = useCallback(
    (la: number, lo: number) => {
      setLat(la)
      setLng(lo)
      setErrors(e => ({ ...e, loc: undefined }))
      reverseGeocode(la, lo)
    },
    [reverseGeocode],
  )

  const handleGPS = () => {
    if (!navigator.geolocation) {
      setGpsErr(t.dck_err_geo_unsupported)
      return
    }
    setGpsLoad(true)
    setGpsErr('')
    if (watchRef.current !== null) {
      navigator.geolocation.clearWatch(watchRef.current)
      watchRef.current = null
    }

    watchRef.current = navigator.geolocation.watchPosition(
      pos => {
        const { latitude, longitude, accuracy: acc } = pos.coords
        setAccuracy(Math.round(acc))
        setFlyLat(latitude)
        setFlyLng(longitude)
        setLat(latitude)
        setLng(longitude)
        setErrors(e => ({ ...e, loc: undefined }))
        reverseGeocode(latitude, longitude)
        setGpsLoad(false)
        if (acc < 50 && watchRef.current !== null) {
          navigator.geolocation.clearWatch(watchRef.current)
          watchRef.current = null
        }
      },
      err => {
        if (watchRef.current !== null) {
          navigator.geolocation.clearWatch(watchRef.current)
          watchRef.current = null
        }
        setGpsLoad(false)
        setGpsErr(
          err.code === 1 ? t.dck_err_geo_denied : err.code === 2 ? t.dck_err_geo_unavailable : t.dck_err_geo_generic,
        )
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    )
  }

  // ── Coupon ─────────────────────────────────────────────────
  const applyCoupon = async () => {
    if (!couponCode.trim()) return
    setCouponLoading(true)
    setCouponErr(null)
    // Checked on the server (customers must not be able to list a restaurant's codes).
    const res = await fetch('/api/guest/coupon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restaurant_id: restaurantId, code: couponCode.trim() }),
    }).catch(() => null)
    const data = res
      ? ((await res.json().catch(() => null)) as {
          ok: boolean
          reason?: string
          id?: string
          code?: string
          discount_type?: string
          discount_value?: number
          min_order_amount?: number
        } | null)
      : null

    if (!data || !data.ok) {
      setCouponErr(
        data?.reason === 'expired'
          ? t.dck_err_coupon_expired
          : data?.reason === 'used_up'
            ? t.dck_err_coupon_limit
            : t.dck_err_coupon_invalid,
      )
      setCouponLoading(false)
      return
    }
    const minOrder = Number(data.min_order_amount ?? 0)
    const value = Number(data.discount_value ?? 0)
    if (minOrder > 0 && cartTotal < minOrder) {
      setCouponErr(`Minimum order of ${formatPrice(minOrder)} required`)
      setCouponLoading(false)
      return
    }
    const disc =
      data.discount_type === 'percentage' ? Math.min((cartTotal * value) / 100, cartTotal) : Math.min(value, cartTotal)
    setAppliedCoupon({ id: data.id ?? '', code: data.code ?? couponCode.trim(), discount: disc })
    setCouponLoading(false)
  }

  // ── Validation ─────────────────────────────────────────────
  const validateForm = (): boolean => {
    const e: typeof errors = {}
    if (!name.trim()) e.name = t.dck_err_name
    if (!phone.trim()) e.phone = t.dck_err_phone
    else if (!phoneOk) e.phone = t.dck_err_phone_invalid
    if (!lat || !lng) e.loc = t.dck_err_location
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const discountAmount = appliedCoupon?.discount ?? 0
  const grandTotal = cartTotal + effFee - discountAmount
  const belowMin = effMinOrder > 0 && cartTotal < effMinOrder

  // ── Submit — fires once details are valid and (if required) face is verified ─
  const submit = (verifiedSelfieUrl: string | null) => {
    onConfirm(name.trim(), phone.trim(), lat, lng, address, appliedCoupon?.code ?? null, verifiedSelfieUrl)
  }

  // ── Details step CTA — validate, then move to face scan (or submit if disabled) ─
  const goToNext = () => {
    if (!validateForm()) return
    if (faceScanEnabled) setStep('scan')
    else submit(null)
  }

  // ── Liveness verified → submit the order with the selfie URL ─
  const handleVerified = useCallback(
    (url: string) => {
      submit(url)
    },
    [name, phone, lat, lng, address, appliedCoupon],
  )

  // ── Render ─────────────────────────────────────────────────
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.74)', backdropFilter: 'blur(14px)' }}
    >
      <motion.div
        key="checkout-modal"
        initial={{ opacity: 0, y: 48 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 48 }}
        transition={{ type: 'spring', stiffness: 300, damping: 30 }}
        /* Mobile: full-screen, no rounded top. sm+: floating card centered */
        className="relative flex flex-col w-full sm:max-w-md sm:mx-4 sm:mb-4
                   h-dvh sm:h-auto sm:max-h-[92dvh]
                   rounded-none sm:rounded-3xl"
        style={{
          background: '#ffffff',
          border: '1px solid rgba(0,0,0,0.08)',
          boxShadow: '0 32px 80px rgba(0,0,0,0.22), 0 2px 8px rgba(0,0,0,0.08)',
        }}
      >
        {/* ── Sticky header ──────────────────────────────── */}
        <div
          className="sticky top-0 z-20 px-5 pt-5 pb-4"
          style={{ background: 'linear-gradient(to bottom, rgba(255,255,255,0.98) 80%, transparent)' }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                style={{ background: 'rgba(245,158,11,0.14)', border: '1px solid rgba(245,158,11,0.28)' }}
              >
                <Truck className="w-4 h-4 text-amber-400" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-gray-900 leading-tight">{t.dck_delivery_order}</h2>
                <p className="text-[10px] text-gray-400">
                  {cartCount} {cartCount !== 1 ? t.gm_items : t.gm_item} · {formatPrice(cartTotal)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <StepIndicator step={step} primaryColor={primaryColor} />
              <button
                onClick={onClose}
                aria-label={t.dck_close}
                className="w-7 h-7 rounded-full flex items-center justify-center transition-all active:scale-90"
                style={{ background: 'rgba(0,0,0,0.05)', border: '1px solid rgba(0,0,0,0.08)' }}
              >
                <X className="w-3.5 h-3.5 text-gray-400" />
              </button>
            </div>
          </div>

          {/* Mini summary strip */}
          <div
            className="mt-3 grid grid-cols-3 divide-x divide-gray-100 rounded-xl overflow-hidden"
            style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid rgba(0,0,0,0.07)' }}
          >
            <div className="flex items-center gap-1.5 px-3 py-2">
              <Clock className="w-3 h-3 text-gray-400 shrink-0" />
              <span className="text-[10px] text-gray-400">
                ~{effEta} {t.dck_min_eta}
              </span>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-2">
              <Package className="w-3 h-3 text-gray-400 shrink-0" />
              <span className="text-[10px] text-gray-400">
                {deliveryFee === 0 ? (
                  <span className="text-emerald-400/80">{t.dck_free}</span>
                ) : (
                  formatPrice(deliveryFee)
                )}
              </span>
            </div>
            <div className="flex items-center justify-end px-3 py-2">
              <span className="text-[11px] font-bold" style={{ color: primaryColor }}>
                {formatPrice(grandTotal)}
              </span>
            </div>
          </div>
        </div>

        {/* ── Scrollable step content ─────────────────────── */}
        <div className="flex-1 overflow-y-auto overscroll-contain">
          <AnimatePresence mode="wait" initial={false}>
            {step === 'details' ? (
              /* ── Step 1: Delivery details ── */
              <motion.div
                key="details"
                initial={{ opacity: 0, x: -24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -24 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
                className="px-4 pt-1 pb-4 space-y-3"
              >
                {/* Full name */}
                <FieldWrap label={t.dck_full_name} error={errors.name}>
                  <div className="relative">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      type="text"
                      value={name}
                      onChange={e => {
                        setName(e.target.value)
                        setErrors(er => ({ ...er, name: undefined }))
                      }}
                      placeholder={t.dck_full_name_ph}
                      className="w-full pl-10 pr-4 py-2.5 rounded-2xl text-sm text-gray-900 placeholder:text-gray-300 outline-none"
                      style={inputStyle(errors.name)}
                      onFocus={e => {
                        if (!errors.name) e.currentTarget.style.borderColor = `rgba(245,158,11,0.50)`
                      }}
                      onBlur={e => {
                        if (!errors.name) e.currentTarget.style.borderColor = 'rgba(0,0,0,0.10)'
                      }}
                    />
                  </div>
                </FieldWrap>

                {/* Phone */}
                <FieldWrap label={t.dck_phone} error={errors.phone}>
                  <div className="relative">
                    <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      type="tel"
                      inputMode="tel"
                      value={phone}
                      onChange={e => {
                        setPhone(e.target.value)
                        setErrors(er => ({ ...er, phone: undefined }))
                      }}
                      placeholder={t.dck_phone_ph}
                      className="w-full pl-10 pr-10 py-2.5 rounded-2xl text-sm text-gray-900 placeholder:text-gray-300 outline-none"
                      style={inputStyle(errors.phone, !!(phone && !phoneOk))}
                      onFocus={e => {
                        if (!errors.phone) e.currentTarget.style.borderColor = 'rgba(245,158,11,0.50)'
                      }}
                      onBlur={e => {
                        if (!errors.phone)
                          e.currentTarget.style.borderColor =
                            phone && !phoneOk ? 'rgba(245,158,11,0.38)' : 'rgba(0,0,0,0.10)'
                      }}
                    />
                    {phone && (
                      <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                        {phoneOk ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-amber-400" />
                        )}
                      </div>
                    )}
                  </div>
                </FieldWrap>

                {/* Delivery location */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">
                      {t.dck_delivery_location}
                    </label>
                    {lat && lng && (
                      <div className="flex items-center gap-1.5">
                        {accuracy !== null && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                            style={{
                              background:
                                accuracy < 30
                                  ? 'rgba(16,185,129,0.14)'
                                  : accuracy < 100
                                    ? 'rgba(245,158,11,0.14)'
                                    : 'rgba(239,68,68,0.11)',
                              color: accuracy < 30 ? '#34d399' : accuracy < 100 ? '#fbbf24' : '#f87171',
                            }}
                          >
                            ±{accuracy}m
                          </span>
                        )}
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      </div>
                    )}
                  </div>

                  <div
                    className="relative rounded-2xl overflow-hidden"
                    style={{
                      border: `1px solid ${errors.loc ? 'rgba(239,68,68,0.42)' : lat && lng ? 'rgba(52,211,153,0.30)' : 'rgba(0,0,0,0.10)'}`,
                      transition: 'border-color 0.25s ease',
                    }}
                  >
                    <LocationPickerMap flyToLat={flyLat} flyToLng={flyLng} onMove={handleMapMove} height={MAP_H} />

                    {/* GPS button */}
                    <button
                      onClick={handleGPS}
                      disabled={gpsLoad}
                      className="absolute top-2 right-2 z-[1000] flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 disabled:opacity-60"
                      style={{
                        background: 'rgba(255,255,255,0.95)',
                        border: '1px solid rgba(245,158,11,0.42)',
                        color: '#D97706',
                        backdropFilter: 'blur(10px)',
                        boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                      }}
                    >
                      {gpsLoad ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Crosshair className="w-3.5 h-3.5" />
                      )}
                      {gpsLoad ? t.dck_locating : t.dck_live_location}
                    </button>

                    {/* Hint overlay */}
                    {!lat && !lng && (
                      <div
                        className="absolute inset-0 z-[999] flex flex-col items-center justify-center gap-1 pointer-events-none"
                        style={{ background: 'rgba(255,255,255,0.60)', backdropFilter: 'blur(1.5px)' }}
                      >
                        <MapPin className="w-5 h-5 text-gray-400" />
                        <p className="text-[11px] text-gray-500 font-medium">{t.dck_tap_map}</p>
                      </div>
                    )}

                    {/* Accuracy improving banner */}
                    {accuracy !== null && accuracy >= 50 && lat && lng && (
                      <div
                        className="absolute bottom-0 left-0 right-0 z-[1000] flex items-center gap-2 px-3 py-1.5"
                        style={{ background: 'rgba(245,158,11,0.88)' }}
                      >
                        <Loader2 className="w-3 h-3 text-amber-900 animate-spin shrink-0" />
                        <p className="text-[10px] text-amber-900 font-semibold">{t.dck_improving_accuracy}</p>
                      </div>
                    )}
                  </div>

                  {address && lat && lng && (
                    <div className="mt-1.5 flex items-start gap-1.5 px-1">
                      <MapPin className="w-3 h-3 text-emerald-400/55 shrink-0 mt-0.5" />
                      <p className="text-[11px] text-gray-500 leading-relaxed line-clamp-2">{address}</p>
                    </div>
                  )}
                  {gpsErr && (
                    <p className="text-[11px] text-rose-400 mt-1.5 flex items-start gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0 mt-0.5" />
                      {gpsErr}
                    </p>
                  )}
                  {errors.loc && (
                    <p className="text-[11px] text-rose-400 mt-1 flex items-center gap-1">
                      <AlertCircle className="w-3 h-3" />
                      {errors.loc}
                    </p>
                  )}
                </div>

                {/* Coupon */}
                <FieldWrap label={t.dck_coupon_code}>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Tag className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                      <input
                        type="text"
                        value={couponCode}
                        onChange={e => {
                          setCouponCode(e.target.value.toUpperCase())
                          setAppliedCoupon(null)
                          setCouponErr(null)
                        }}
                        placeholder={t.dck_optional}
                        disabled={!!appliedCoupon}
                        className="w-full pl-9 pr-3 py-2.5 rounded-2xl text-sm text-gray-900 placeholder:text-gray-300 font-mono uppercase outline-none disabled:opacity-45"
                        style={{
                          background: 'rgba(0,0,0,0.04)',
                          border: `1px solid ${appliedCoupon ? 'rgba(52,211,153,0.30)' : 'rgba(0,0,0,0.10)'}`,
                        }}
                      />
                    </div>
                    <button
                      onClick={
                        appliedCoupon
                          ? () => {
                              setAppliedCoupon(null)
                              setCouponCode('')
                            }
                          : applyCoupon
                      }
                      disabled={!appliedCoupon && (!couponCode.trim() || couponLoading)}
                      className="px-4 py-2.5 rounded-2xl text-sm font-bold transition-all active:scale-95 disabled:opacity-40 flex items-center gap-1.5"
                      style={{
                        background: appliedCoupon ? 'rgba(52,211,153,0.14)' : 'rgba(245,158,11,0.88)',
                        color: appliedCoupon ? '#34d399' : '#000',
                        border: appliedCoupon ? '1px solid rgba(52,211,153,0.28)' : 'none',
                      }}
                    >
                      {couponLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : appliedCoupon ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          {t.dck_applied}
                        </>
                      ) : (
                        t.dck_apply
                      )}
                    </button>
                  </div>
                  {appliedCoupon && (
                    <p className="text-[11px] text-emerald-400 mt-1.5 flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      {t.dck_coupon_save
                        .replace('{code}', appliedCoupon.code)
                        .replace('{x}', formatPrice(appliedCoupon.discount))}
                    </p>
                  )}
                  {couponErr && (
                    <p className="text-[11px] text-rose-400 mt-1 flex items-center gap-1">
                      <AlertCircle className="w-3 h-3" />
                      {couponErr}
                    </p>
                  )}
                </FieldWrap>

                {/* Min order warning */}
                {belowMin && (
                  <div
                    className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl"
                    style={{ background: 'rgba(245,158,11,0.06)', border: '1px solid rgba(245,158,11,0.18)' }}
                  >
                    <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <p className="text-[11px] text-amber-400">
                      {t.dck_min_order_warn
                        .replace('{min}', formatPrice(effMinOrder))
                        .replace('{more}', formatPrice(effMinOrder - cartTotal))}
                    </p>
                  </div>
                )}

                {/* Order total breakdown */}
                <div
                  className="rounded-2xl overflow-hidden"
                  style={{ border: '1px solid rgba(0,0,0,0.08)', background: 'rgba(0,0,0,0.02)' }}
                >
                  <TotalRow label={t.dck_subtotal} value={formatPrice(cartTotal)} />
                  <TotalRow
                    label={t.dck_delivery_fee}
                    value={effFee === 0 ? t.dck_free : formatPrice(effFee)}
                    accent={effFee === 0}
                  />
                  {discountAmount > 0 && (
                    <TotalRow label={t.dck_discount} value={`−${formatPrice(discountAmount)}`} accent />
                  )}
                  <div
                    className="flex justify-between items-center px-4 py-3.5"
                    style={{ background: 'rgba(245,158,11,0.07)', borderTop: '1px solid rgba(245,158,11,0.16)' }}
                  >
                    <span className="text-sm font-bold text-gray-900">{t.dck_total_to_pay}</span>
                    <span className="text-base font-extrabold tracking-tight" style={{ color: primaryColor }}>
                      {formatPrice(grandTotal)}
                    </span>
                  </div>
                </div>
              </motion.div>
            ) : (
              /* ── Step 2: Face scan liveness check (confirms & submits the order) ── */
              <motion.div
                key="scan"
                initial={{ opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 24 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
                className="px-4 pt-2 pb-4"
              >
                <FaceScanPanel onVerified={handleVerified} placing={placing} placeError={placeError} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {/* end scrollable area */}

        {/* ── Sticky CTA footer ──────────────────────────── */}
        <div
          className="shrink-0 px-4 pb-5 pt-3"
          style={{
            background: 'linear-gradient(to top, rgba(255,255,255,1) 75%, transparent)',
            borderTop: '1px solid rgba(0,0,0,0.06)',
          }}
        >
          {/* Order error — surfaced here since submission now happens after face scan */}
          {placeError && (
            <div
              className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl mb-2.5"
              style={{ background: 'rgba(239,68,68,0.07)', border: '1px solid rgba(239,68,68,0.18)' }}
            >
              <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <p className="text-[11px] text-rose-400">{placeError}</p>
            </div>
          )}

          {step === 'details' ? (
            <button
              onClick={faceScanEnabled ? goToNext : () => submit(null)}
              disabled={placing || belowMin}
              className="w-full py-4 rounded-2xl font-extrabold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-40"
              style={{
                background: `linear-gradient(135deg, #F59E0B 0%, #D97706 100%)`,
                boxShadow: '0 8px 28px rgba(245,158,11,0.30)',
                color: '#000',
              }}
            >
              {!faceScanEnabled && placing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> {t.dck_placing_order}
                </>
              ) : (
                <>
                  {faceScanEnabled ? t.dck_continue : t.dck_place_order}{' '}
                  <ChevronRight className="w-4 h-4" strokeWidth={2.5} />
                </>
              )}
            </button>
          ) : (
            <div
              className="w-full py-4 rounded-2xl font-bold text-sm flex items-center justify-center gap-2.5"
              style={{
                background: 'rgba(0,0,0,0.04)',
                border: '1px solid rgba(0,0,0,0.08)',
                color: 'rgba(0,0,0,0.25)',
                cursor: 'default',
              }}
            >
              {placing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> {t.dck_placing_order}
                </>
              ) : (
                <>
                  <Eye className="w-4 h-4" /> Complete Face Scan to Continue
                </>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  )
}
