import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { hashToken } from '@/lib/services/ingest/tokens'
import { parseMoney } from '@/lib/services/ingest/parse-money'
import { createFxService } from '@/lib/services/fx/rates'
import { CurrencyType } from '@/lib/types/wallet'

// Called by the iOS Shortcuts "Transaction" automation on every Apple Pay
// payment: `Authorization: Bearer mm_…`, body `{ amount, merchant, card? }`.
// The row stays pending (reconciled_at null) until a statement import
// confirms it. See plans/apple-pay-capture.md.

// A Shortcut that times out may run again; the same payment within this
// window is returned instead of inserted twice
const RETRY_WINDOW_MS = 2 * 60 * 1000

export async function POST (req: NextRequest) {
  const admin = createAdminClient()
  if (!admin) {
    console.error('Apple Pay ingest: missing SUPABASE_SERVICE_ROLE_KEY')
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
  }

  const bearer = req.headers.get('authorization')?.match(/^Bearer (mm_\S+)$/)?.[1]
  if (!bearer) {
    return NextResponse.json({ error: 'Missing token' }, { status: 401 })
  }

  const { data: token } = await admin
    .from('api_tokens')
    .select('id, user_id, wallet_id, wallets!inner(currency, is_deleted)')
    .eq('token_hash', hashToken(bearer))
    .is('revoked_at', null)
    .maybeSingle()

  const wallet = token?.wallets as unknown as
    | { currency: CurrencyType, is_deleted: boolean | null }
    | undefined
  if (!token || !wallet || wallet.is_deleted) {
    return NextResponse.json({ error: 'Invalid token' }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  const money = parseMoney(body?.amount)
  const merchant =
    typeof body?.merchant === 'string' ? body.merchant.trim().slice(0, 200) : ''
  if (!money || money.amount <= 0 || money.amount >= 1e9 || !merchant) {
    return NextResponse.json(
      { error: 'Expected { amount, merchant }', received: body },
      { status: 400 }
    )
  }

  const now = new Date()
  const foreign = money.currency && money.currency !== wallet.currency
  let amount = money.amount
  if (foreign) {
    // An estimate until the statement brings the booked figure. With no rate
    // stored the foreign amount stands in rather than losing the payment.
    const rate = await createFxService(admin)
      .getRate(now, money.currency!, wallet.currency)
      .catch(() => null)
    if (rate) amount = Math.round(money.amount * rate.rate * 100) / 100
  }

  const { data: recent } = await admin
    .from('transactions')
    .select('id, amount')
    .eq('wallet_id', token.wallet_id)
    .eq('source', 'apple_pay')
    .eq('description', merchant)
    .eq('amount', amount)
    .gte('created_at', new Date(now.getTime() - RETRY_WINDOW_MS).toISOString())
    .limit(1)
    .maybeSingle()
  if (recent) {
    return NextResponse.json({
      id: recent.id,
      duplicate: true,
      message: `Already added: ${merchant}`
    })
  }

  // Same category as the last time this merchant appeared
  const { data: previous } = await admin
    .from('transactions')
    .select('category_id')
    .eq('user_id', token.user_id)
    .ilike('description', merchant.replace(/[\\%_]/g, '\\$&'))
    .not('category_id', 'is', null)
    .eq('is_deleted', false)
    .order('date', { ascending: false })
    .limit(1)
    .maybeSingle()

  const { data: inserted, error } = await admin
    .from('transactions')
    .insert({
      user_id: token.user_id,
      wallet_id: token.wallet_id,
      type: 'expense',
      amount,
      description: merchant,
      category_id: previous?.category_id ?? null,
      label: 'Personal',
      date: now.toISOString(),
      source: 'apple_pay',
      original_amount: foreign ? money.amount : null,
      original_currency: foreign ? money.currency : null
    })
    .select('id')
    .single()

  if (error) {
    console.error('Apple Pay ingest', token.user_id, error)
    return NextResponse.json({ error: 'Failed to save' }, { status: 500 })
  }

  await admin
    .from('api_tokens')
    .update({ last_used_at: now.toISOString() })
    .eq('id', token.id)

  const shown = foreign
    ? `${money.amount} ${money.currency} ≈ ${amount} ${wallet.currency}`
    : `${amount} ${wallet.currency}`
  return NextResponse.json(
    { id: inserted.id, message: `Added ${shown} · ${merchant}` },
    { status: 201 }
  )
}
