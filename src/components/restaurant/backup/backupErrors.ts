import type en from '@/lib/i18n/en'

type T = Record<keyof typeof en, string>

/** Error codes from the backup-key and restore routes, in the user's language. */
export function backupErrorText(t: T, code: unknown, detail?: unknown): string {
  switch (code) {
    case 'bad_pin':
      return t.db_err_bad_pin
    case 'bad_password':
      return t.db_err_bad_password
    case 'locked':
      return t.db_err_locked
    case 'too_many':
      return t.db_err_too_many
    case 'no_pin':
      return t.db_err_no_pin
    case 'wrong_backup_password':
    case 'wrong_password':
      return t.db_err_wrong_backup_password
    case 'not_a_backup':
      return t.db_err_not_a_backup
    case 'damaged':
      return t.db_err_damaged
    case 'other_restaurant':
      return t.db_err_other_restaurant
    case 'too_large':
      return t.db_err_too_large
    case 'weak_password':
      return t.db_err_weak_password
    case 'refused':
      return t.db_err_refused.replace('{msg}', typeof detail === 'string' ? detail : '')
    default:
      return t.db_err_generic
  }
}
