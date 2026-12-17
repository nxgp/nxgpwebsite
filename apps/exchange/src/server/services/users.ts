import 'server-only'
import type { Db, User } from '../db/types'
import { ServiceError, toServiceError } from './errors'

/**
 * Change the caller's own display name (public.update_my_name). The name is
 * trimmed; a blank name, or null, clears it. Setting the name it already has
 * changes nothing and emits nothing.
 */
export async function updateMyName(db: Db, input: { name: string | null }): Promise<User> {
  const name = input.name === null ? null : input.name.trim() || null
  if (name !== null && name.length > 200) {
    throw new ServiceError('invalid', { message: 'Name must be 200 characters or fewer.' })
  }

  // The function's argument is typed `string`, but it accepts null and stores null.
  const { data, error, status } = await db.rpc('update_my_name', { p_name: name as string })
  if (error) throw toServiceError(error, status)
  return data
}
