import { cn } from '@/lib/utils'

// Pulse placeholders for the settings pages while their data loads.
export function Skel({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-xl bg-white/8', className)} />
}

export function SkelSection({ lines = 2 }: { lines?: number }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/3 overflow-hidden">
      <div className="px-5 py-3.5 border-b border-white/8 bg-white/3">
        <Skel className="h-3.5 w-36 rounded-md" />
      </div>
      <div className="p-5 space-y-3">
        {Array.from({ length: lines }).map((_, i) => (
          <Skel key={i} className={cn('h-11 rounded-xl', i === 1 ? 'w-3/4' : 'w-full')} />
        ))}
      </div>
    </div>
  )
}
