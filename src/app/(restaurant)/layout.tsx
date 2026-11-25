import { ErrorBoundary } from '@/components/ErrorBoundary'
import ActivityToast from '@/components/restaurant/ActivityToast'
import AppearanceBgProvider from '@/components/restaurant/AppearanceBgProvider'
import AuthGuard from '@/components/restaurant/AuthGuard'
import FaviconSync from '@/components/restaurant/favicon-sync'
import KioskGuard from '@/components/restaurant/KioskGuard'
import { PageTransition } from '@/components/restaurant/PageTransition'
import PushNavigation from '@/components/restaurant/PushNavigation'
import PWARegister from '@/components/restaurant/pwa-register'
import WakeLock from '@/components/restaurant/wake-lock'
import { LanguageProvider } from '@/lib/i18n/LanguageContext'
import { PermissionsProvider } from '@/lib/permissions/PermissionsContext'

export default function RestaurantLayout({ children }: { children: React.ReactNode }) {
  return (
    <ErrorBoundary>
      <LanguageProvider>
        <PermissionsProvider>
          <AuthGuard>
            <AppearanceBgProvider>
              <div className="min-h-screen" style={{ background: 'var(--app-bg, #022658)' }}>
                <FaviconSync />
                <WakeLock />
                <PWARegister />
                <PageTransition>{children}</PageTransition>
                <ActivityToast />
                <PushNavigation />
                <KioskGuard />
              </div>
            </AppearanceBgProvider>
          </AuthGuard>
        </PermissionsProvider>
      </LanguageProvider>
    </ErrorBoundary>
  )
}
