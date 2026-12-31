import { format } from 'date-fns'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CurrencyType } from '@/lib/types/wallet'
import { ResolvedRate } from './types'

// Which source quotes which pair is decided here and nowhere else:
// anything involving UAH comes from the NBU (UAH per 1 X), everything else
// from the ECB (X per 1 EUR), crossed through EUR when neither side is EUR.

interface StoredRate {
  rate: number
  date: string
}

// Latest publication on or before `date`
async function latest (
  client: SupabaseClient,
  source: string,
  base: string,
  quote: string,
  date: string
): Promise<StoredRate | null> {
  const { data, error } = await client
    .from('fx_rates')
    .select('rate, rate_date')
    .eq('source', source)
    .eq('base', base)
    .eq('quote', quote)
    .lte('rate_date', date)
    .order('rate_date', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw error
  return data ? { rate: Number(data.rate), date: data.rate_date } : null
}

const older = (a: string, b: string) => (a < b ? a : b)

async function uahRate (
  client: SupabaseClient,
  from: CurrencyType,
  to: CurrencyType,
  date: string
) {
  const foreign = from === 'UAH' ? to : from
  const row = await latest(client, 'nbu', foreign, 'UAH', date)
  if (!row) return null
  return {
    rate: from === 'UAH' ? 1 / row.rate : row.rate,
    date: row.date,
    source: 'nbu'
  }
}

async function ecbRate (
  client: SupabaseClient,
  from: CurrencyType,
  to: CurrencyType,
  date: string
) {
  // EUR per 1 unit is 1; X per 1 EUR comes from the table
  const perEur = async (currency: CurrencyType) =>
    currency === 'EUR'
      ? { rate: 1, date }
      : latest(client, 'ecb', 'EUR', currency, date)

  const [fromRow, toRow] = await Promise.all([perEur(from), perEur(to)])
  if (!fromRow || !toRow) return null
  return {
    // to per 1 from = (to per EUR) / (from per EUR)
    rate: toRow.rate / fromRow.rate,
    date: older(fromRow.date, toRow.date),
    source: 'ecb'
  }
}

// Takes the client so server code can use it without importing the browser
// client (which throws at import time when Supabase env vars are missing,
// e.g. in Preview builds). Pages use fxService from ./index.
export const createFxService = (client: SupabaseClient) => {
  // display-currency units per 1 `from`, or null when nothing is stored
  async function getRate (
    date: Date,
    from: CurrencyType,
    to: CurrencyType
  ): Promise<ResolvedRate | null> {
    const day = format(date, 'yyyy-MM-dd')
    if (from === to) return { rate: 1, date: day, source: 'same' }
    return from === 'UAH' || to === 'UAH'
      ? uahRate(client, from, to, day)
      : ecbRate(client, from, to, day)
  }

  // `to` units per 1 of each currency, null where nothing is stored
  async function ratesTo (
    date: Date,
    currencies: Iterable<string>,
    to: CurrencyType
  ): Promise<Map<string, number | null>> {
    const unique = [...new Set(currencies)]
    const rates = await Promise.all(
      unique.map(from => getRate(date, from as CurrencyType, to))
    )
    return new Map(unique.map((from, i) => [from, rates[i]?.rate ?? null]))
  }

  return { getRate, ratesTo }
}
