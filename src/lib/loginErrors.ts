import type { Translations } from '@/lib/i18n/translations'

// Stable codes the sign-in APIs send next to their English `error` text, so
// every login screen can show the message in the user's language. The English
// text stays in the response for older app versions and logs.
export const LOGIN_ERROR = {
  badCredentials: 'bad_credentials',
  missingFields: 'missing_fields',
  noPassword: 'no_password',
  rateLimited: 'rate_limited',
  wrongPin: 'wrong_pin',
  restaurantNotFound: 'restaurant_not_found',
  noOwnerPin: 'no_owner_pin',
  sessionExpired: 'session_expired',
  unavailable: 'unavailable',
  notSetUp: 'not_set_up',
  serverError: 'server_error',
  // Also sent by these APIs, with their own handling on the screens:
  // 'restaurant_suspended' (restaurantStatus.ts) and 'device_not_set_up'.
} as const

export type LoginErrorCode = (typeof LOGIN_ERROR)[keyof typeof LOGIN_ERROR]

type ErrorBody = { error?: unknown; code?: unknown } | null | undefined

/**
 * The message to show for a failed sign-in response. `status` is the HTTP
 * status, used when a response carries no known code; pass `null` as `body`
 * with status 0 for a request that never reached the server.
 */
export function loginErrorText(t: Translations, body: ErrorBody, status: number): string {
  switch (body?.code) {
    case LOGIN_ERROR.badCredentials:
      return t.le_bad_credentials
    case LOGIN_ERROR.missingFields:
      return t.le_missing_fields
    case LOGIN_ERROR.noPassword:
      return t.le_no_password
    case LOGIN_ERROR.rateLimited:
      return t.le_rate_limited
    case LOGIN_ERROR.wrongPin:
      return t.pl_incorrect
    case LOGIN_ERROR.restaurantNotFound:
      return t.le_restaurant_not_found
    case LOGIN_ERROR.noOwnerPin:
      return t.le_no_owner_pin
    case LOGIN_ERROR.sessionExpired:
      return t.le_session_expired
    case LOGIN_ERROR.unavailable:
      return t.le_unavailable
    case LOGIN_ERROR.notSetUp:
      return t.le_not_set_up
    case LOGIN_ERROR.serverError:
      return t.le_server_error
    case 'restaurant_suspended':
      return t.rl_suspended
  }
  if (status === 0) return t.le_network
  if (status === 429) return t.le_rate_limited
  if (status >= 500) return t.le_server_error
  return t.rl_failed
}
