import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

// For route handlers. The cookie client acts as the signed-in user (RLS
// applies); the admin client bypasses RLS and must only be used after the
// caller has been authorised some other way.

export async function createCookieClient () {
  const cookieStore = await cookies()
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll () {
          return cookieStore.getAll()
        },
        setAll () {
          // Read-only here
        }
      }
    }
  )
}

// null when SUPABASE_SERVICE_ROLE_KEY isn't configured
export function createAdminClient () {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return null
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false } }
  )
}
