import { NextRequest, NextResponse } from 'next/server'
import { createCookieClient } from '@/lib/supabase/server'
import { generateToken } from '@/lib/services/ingest/tokens'

// Creates a personal access token for the iOS Shortcut. The plaintext is in
// this response only; listing and revoking go through RLS from the browser
// (ApplePayIntegration.tsx).
export async function POST (req: NextRequest) {
  const supabase = await createCookieClient()
  const {
    data: { user }
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  const walletId = typeof body?.walletId === 'string' ? body.walletId : ''
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 60) : ''
  if (!walletId || !name) {
    return NextResponse.json({ error: 'walletId and name are required' }, { status: 400 })
  }

  const { token, hash, prefix } = generateToken()

  // RLS rejects a wallet that isn't the user's
  const { data, error } = await supabase
    .from('api_tokens')
    .insert({
      user_id: user.id,
      wallet_id: walletId,
      name,
      token_hash: hash,
      token_prefix: prefix
    })
    .select('id, name, token_prefix, wallet_id, created_at')
    .single()

  if (error) {
    console.error('Create token', user.id, error)
    return NextResponse.json({ error: 'Failed to create token' }, { status: 400 })
  }

  return NextResponse.json({ ...data, token }, { status: 201 })
}
