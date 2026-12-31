// Supabase Edge Function (Deno). JWT verification is off on purpose (see
// `functions.jobs-kick.verify_jwt` in supabase/config.jsonc): the database
// can't hold a JWT safely, so this function authenticates each request with
// its own HMAC signature instead. All logic is in handler.ts.
import { handleKick } from './handler.ts'

Deno.serve((req) => handleKick(req, Deno.env.toObject(), fetch))
