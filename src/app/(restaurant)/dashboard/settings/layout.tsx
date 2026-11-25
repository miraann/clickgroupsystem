'use client'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Store,
  UtensilsCrossed,
  Coffee,
  Truck,
  ShoppingBag,
  Wine,
  CalendarDays,
  Monitor,
  SlidersHorizontal,
  Settings2,
  Receipt,
  BarChart3,
  Database,
  Users,
  UserCircle,
  CreditCard,
  ArrowLeft,
  ChevronRight,
  Home,
  Palette,
  DollarSign,
  Star,
  Ban,
  ActivitySquare,
  Package,
  MessageCircle,
  RefreshCw,
  Smartphone,
} from 'lucide-react'
import { usePathname, useRouter } from 'next/navigation'
import { UpgradeWall, moduleLabel } from '@/components/ModuleGate'
import { PermissionDenied } from '@/components/settings/PermissionDenied'
import { useNavButtonStyle } from '@/hooks/useNavButtonStyle'
import { useRestaurant } from '@/hooks/useRestaurant'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import type { TranslationKey } from '@/lib/i18n/translations'
import { getSettingsModuleKey, isModuleEnabled } from '@/lib/modules'
import { usePermissions } from '@/lib/permissions/PermissionsContext'
import { cn } from '@/lib/utils'
import type { LucideIcon } from 'lucide-react'

// permKey may name a real leaf permission ("settings.users") or a group/parent
// key ("menu") whose access is decided by canAny — "has at least one leaf
// permission under this prefix". ownerOnly hides a page from every non-owner
// regardless of permissions (used for power-user tools with no granular key).
interface NavItem {
  labelKey: TranslationKey
  href: string
  icon: LucideIcon
  permKey?: string
  ownerOnly?: boolean
}
interface NavGroup {
  labelKey: TranslationKey
  items: NavItem[]
}

// Routes that have a real settings page but no NAV_GROUPS entry (no tile / nav
// item). They must still be gated — otherwise a deep link renders to any staff
// who can reach /dashboard/settings. Value is the permKey (canAny) required.
const EXTRA_PERM_MAP: Record<string, string> = {
  '/dashboard/settings/sales': 'finance.report',
  '/dashboard/settings/report': 'finance.report',
}

const NAV_GROUPS: NavGroup[] = [
  {
    labelKey: 'sg_general',
    items: [
      {
        labelKey: 'si_restaurant_info',
        href: '/dashboard/settings/restaurant-info',
        icon: Store,
        permKey: 'settings.restaurant_info',
      },
      {
        labelKey: 'si_appearance',
        href: '/dashboard/settings/appearance',
        icon: Palette,
        permKey: 'settings.appearance',
      },
      {
        labelKey: 'si_preference',
        href: '/dashboard/settings/preference',
        icon: SlidersHorizontal,
        permKey: 'settings.preference',
      },
      { labelKey: 'si_device', href: '/dashboard/settings/device', icon: Monitor, permKey: 'settings.device' },
    ],
  },
  {
    labelKey: 'sg_operations',
    items: [
      { labelKey: 'si_menu', href: '/dashboard/settings/menu', icon: UtensilsCrossed, permKey: 'menu' },
      { labelKey: 'si_dine_in', href: '/dashboard/settings/dine-in', icon: Coffee, permKey: 'settings.dine_in' },
      { labelKey: 'si_delivery', href: '/dashboard/settings/delivery', icon: Truck, permKey: 'settings.delivery' },
      { labelKey: 'si_takeout', href: '/dashboard/settings/takeout', icon: ShoppingBag, permKey: 'settings.takeout' },
      { labelKey: 'si_coffee_bar', href: '/dashboard/settings/bar', icon: Wine, permKey: 'settings.bar' },
      {
        labelKey: 'si_reservation',
        href: '/dashboard/settings/reservation',
        icon: CalendarDays,
        permKey: 'settings.reservation',
      },
      {
        labelKey: 'si_kds_monitor',
        href: '/dashboard/settings/kds-monitor',
        icon: ActivitySquare,
        permKey: 'settings.kds_monitor',
      },
      { labelKey: 'si_inventory', href: '/dashboard/settings/inventory', icon: Package, permKey: 'settings.inventory' },
    ],
  },
  {
    labelKey: 'sg_finance',
    items: [
      { labelKey: 'si_finance', href: '/dashboard/settings/finance', icon: BarChart3, permKey: 'finance.report' },
      { labelKey: 'si_expense', href: '/dashboard/settings/expense', icon: DollarSign, permKey: 'finance.expense' },
      {
        labelKey: 'si_pay_later',
        href: '/dashboard/settings/pay-later',
        icon: CreditCard,
        permKey: 'finance.pay_later',
      },
      { labelKey: 'si_receipt', href: '/dashboard/settings/receipt', icon: Receipt, permKey: 'finance.receipt' },
      { labelKey: 'si_void_items', href: '/dashboard/settings/void-items', icon: Ban, permKey: 'settings.void_items' },
    ],
  },
  {
    labelKey: 'sg_people',
    items: [
      { labelKey: 'si_users', href: '/dashboard/settings/users', icon: Users, permKey: 'settings.users' },
      { labelKey: 'si_member', href: '/dashboard/settings/member', icon: Star, permKey: 'settings.member' },
      { labelKey: 'si_customer', href: '/dashboard/settings/customer', icon: UserCircle, permKey: 'settings.customer' },
    ],
  },
  {
    labelKey: 'sg_system',
    items: [
      { labelKey: 'si_advanced', href: '/dashboard/settings/advanced', icon: Settings2, ownerOnly: true },
      { labelKey: 'si_database', href: '/dashboard/settings/database', icon: Database, ownerOnly: true },
      {
        labelKey: 'si_audit_log',
        href: '/dashboard/settings/audit-log',
        icon: ActivitySquare,
        permKey: 'settings.audit_log',
      },
      { labelKey: 'si_apps', href: '/dashboard/settings/apps', icon: Smartphone, ownerOnly: true },
    ],
  },
  {
    labelKey: 'sg_marketing',
    items: [
      {
        labelKey: 'si_whatsapp',
        href: '/dashboard/settings/whatsapp',
        icon: MessageCircle,
        permKey: 'settings.whatsapp',
      },
    ],
  },
]

// Icon-over-label nav buttons; width grows with the label so longer
// translations (e.g. نوێکردنەوە) don't clip
const NAV_BTN =
  'min-w-16 h-[54px] px-1.5 shrink-0 rounded-2xl border flex flex-col items-center justify-center gap-1 active:scale-95 transition-all'
const NAV_LABEL = 'text-xs font-semibold leading-none whitespace-nowrap'

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const { t, isRTL } = useLanguage()
  const { restaurant } = useRestaurant()
  const { navCn, navStyle } = useNavButtonStyle()

  const isHome = pathname === '/dashboard/settings'
  const isWidePage =
    pathname === '/dashboard/settings/whatsapp' ||
    pathname === '/dashboard/settings/appearance' ||
    pathname === '/dashboard/settings/audit-log' ||
    pathname === '/dashboard/settings/delivery' ||
    pathname === '/dashboard/settings/receipt' ||
    pathname === '/dashboard/settings/users' ||
    pathname === '/dashboard/settings/device' ||
    pathname === '/dashboard/settings/inventory'
  const currentItem = NAV_GROUPS.flatMap(g => g.items).find(
    i => i.href === pathname || pathname.startsWith(i.href + '/'),
  )
  const extraKey = Object.entries(EXTRA_PERM_MAP).find(
    ([base]) => pathname === base || pathname.startsWith(base + '/'),
  )?.[1]
  const knownRoute = !!currentItem || !!extraKey

  // Role-permission gate — separate from the plan/module gate below. Owner
  // always passes. Every other settings sub-page is DENIED by default unless it
  // resolves to a permKey (NAV_GROUPS or EXTRA_PERM_MAP) the role satisfies; an
  // ownerOnly page or an unmapped route is denied for all non-owners.
  const { isOwner, canAny, loading: permsLoading } = usePermissions()
  // Block rendering (rather than briefly showing then hiding) while
  // permissions are still resolving — isOwner/canAny aren't trustworthy yet.
  const permCheckPending = !isHome && permsLoading
  const permissionDenied =
    !isHome &&
    !permsLoading &&
    !isOwner &&
    (!knownRoute ||
      currentItem?.ownerOnly === true ||
      (!!currentItem?.permKey && !canAny(currentItem.permKey)) ||
      (!!extraKey && !canAny(extraKey)))

  // Module gate — derived from the shared useRestaurant() settings cache, so
  // it costs no extra query and is instant on any warm navigation.
  const activeModuleKey = getSettingsModuleKey(pathname)
  const moduleEnabled: boolean | null =
    !activeModuleKey || !restaurant
      ? null
      : isModuleEnabled(
          ((restaurant.settings as Record<string, unknown>)?.modules ?? {}) as Record<string, boolean>,
          activeModuleKey,
        )

  return (
    <div className="h-screen flex flex-col overflow-hidden" style={{ background: 'var(--app-bg, #022658)' }}>
      {/* Top bar */}
      <header
        className="sticky top-0 z-30 border-b border-white/8 backdrop-blur-2xl"
        style={{ background: 'var(--app-anchor-80, rgba(2,38,88,0.8))' }}
      >
        {/* Nav buttons sit on the physical left in both LTR and RTL (row-reverse
            in RTL), breadcrumb right after them — matches the order screen */}
        <div className={cn('flex items-center gap-3 px-5 py-4', isRTL && 'flex-row-reverse')}>
          {/* Back: home → dashboard, sub-page → settings home */}
          <button
            onClick={() => router.push(isHome ? '/dashboard' : '/dashboard/settings')}
            className={cn(NAV_BTN, navCn)}
            style={navStyle('back')}
          >
            <ArrowLeft className="w-6 h-6" />
            <span className={NAV_LABEL}>{t.back}</span>
          </button>

          <button onClick={() => router.push('/dashboard')} className={cn(NAV_BTN, navCn)} style={navStyle('home')}>
            <Home className="w-6 h-6" />
            <span className={NAV_LABEL}>{t.ord_home}</span>
          </button>

          <button onClick={() => window.location.reload()} className={cn(NAV_BTN, navCn)} style={navStyle('refresh')}>
            <RefreshCw className="w-6 h-6" />
            <span className={NAV_LABEL}>{t.ord_refresh}</span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs">
              {isHome ? (
                <span className="text-white/60 font-medium">{t.nav_settings}</span>
              ) : (
                <>
                  <button
                    onClick={() => router.push('/dashboard/settings')}
                    className="text-white/30 hover:text-white/60 transition-colors"
                  >
                    {t.nav_settings}
                  </button>
                  {currentItem && (
                    <>
                      <ChevronRight className={cn('w-3 h-3 text-white/30', isRTL && 'rotate-180')} />
                      <span className="text-white/60 font-medium">{t[currentItem.labelKey]}</span>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Page content — no sidebar anywhere */}
      <main className="flex-1 overflow-y-auto">
        {isHome ? (
          children
        ) : pathname === '/dashboard/settings/menu' || pathname.startsWith('/dashboard/settings/menu/') ? (
          /* Menu sub-pages — menu layout owns all spacing via its own -m-6 + fluid px */
          <div className="h-full">
            {permCheckPending ? null : moduleEnabled === false && activeModuleKey ? (
              <div className="p-6 max-w-2xl mx-auto">
                <UpgradeWall moduleName={moduleLabel(activeModuleKey)} />
              </div>
            ) : permissionDenied ? (
              <div className="p-6 max-w-2xl mx-auto">
                <PermissionDenied label={currentItem && t[currentItem.labelKey]} />
              </div>
            ) : (
              children
            )}
          </div>
        ) : (
          <div className="p-4 sm:p-6">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div
                key={pathname}
                className={isWidePage ? 'w-full' : 'max-w-2xl mx-auto'}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10, scale: 0.98 }}
                transition={{ duration: 0.22, ease: 'circOut' }}
              >
                {permCheckPending ? null : moduleEnabled === false && activeModuleKey ? (
                  <UpgradeWall moduleName={moduleLabel(activeModuleKey)} />
                ) : permissionDenied ? (
                  <PermissionDenied label={currentItem && t[currentItem.labelKey]} />
                ) : (
                  children
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        )}
      </main>
    </div>
  )
}
