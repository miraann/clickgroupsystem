// Initials avatar for a staff name: a stable colour per name (hash into the
// palette) and up to two initials. Used by the audit log and activity toasts.
const AVATAR_COLORS = [
  'bg-cyan-500',
  'bg-amber-500',
  'bg-emerald-500',
  'bg-violet-500',
  'bg-rose-500',
  'bg-sky-500',
  'bg-orange-500',
  'bg-teal-500',
]
export function avatarColor(name?: string | null) {
  if (!name) return 'bg-white/20'
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) & 0xffff
  return AVATAR_COLORS[h % AVATAR_COLORS.length]
}
export function initials(name?: string | null) {
  if (!name) return '?'
  return name
    .split(' ')
    .map(p => p[0]?.toUpperCase())
    .filter(Boolean)
    .slice(0, 2)
    .join('')
}
