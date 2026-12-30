import 'server-only'
import type { CurrentUser, Db, SelfServeAccountType } from '../db/types'
import type { UserId } from '../ids'
import { isSelfServeAccountType } from './account-rules'
import { ServiceError, toServiceError } from './errors'

/**
 * The signed-in person, or null when nobody is signed in, or when the Auth
 * account isn't linked to an Exchange user yet (see completeSignUp).
 *
 * Reads the verified token claims (`getClaims`), never `getSession()`, which
 * trusts the cookie as it is. RLS also lets a person read people who share an
 * organization with them, so the auth_user_id filter is what picks the caller's
 * own row. Don't drop it.
 */
export async function getCurrentUser(db: Db): Promise<CurrentUser | null> {
  const { data: claims, error: claimsError } = await db.auth.getClaims()
  const sub = claims?.claims.sub
  if (claimsError || !sub) return null

  const { data, error, status } = await db
    .from('users')
    .select('id, email, name, auth_user_id, user_account_types(account_type)')
    .eq('auth_user_id', sub)
    .maybeSingle()
  if (error) throw toServiceError(error, status)
  if (!data) return null

  return {
    id: data.id as UserId,
    email: data.email,
    name: data.name,
    authUserId: data.auth_user_id ?? sub,
    accountTypes: data.user_account_types.map((t) => t.account_type).sort(),
  }
}

/**
 * Link the signed-in Auth account to an Exchange user and record a self-serve
 * account type (public.complete_sign_up). Asking again for the type already
 * held changes nothing. Publisher and staff are by invitation only, so they are
 * refused here without calling the database.
 *
 * The database cleans the name (strips whitespace, caps it at 200 characters,
 * stores null if empty) and never rejects one, so it is passed through as is.
 * Errors: `forbidden` (invitation-only type, email not verified, sign-in method
 * not allowed for the type), `conflict` (the other self-serve type is already
 * held, or the email belongs to another account), `unauthenticated`.
 */
export async function completeSignUp(
  db: Db,
  input: { accountType: SelfServeAccountType; name?: string },
): Promise<CurrentUser> {
  // The type system already says this; the check is for values that come from a form.
  if (!isSelfServeAccountType(input.accountType)) {
    throw new ServiceError('forbidden', { message: 'That account type is by invitation only.' })
  }

  // The function's name argument is typed `string`, but it accepts null and stores null.
  const { error, status } = await db.rpc('complete_sign_up', {
    p_account_type: input.accountType,
    p_name: (input.name ?? null) as string,
  })
  if (error) throw toServiceError(error, status)

  const user = await getCurrentUser(db)
  if (!user) throw new ServiceError('unexpected', { message: 'Your account was set up but could not be read back.' })
  return user
}
