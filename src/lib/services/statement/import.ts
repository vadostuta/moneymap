import { format, parseISO, subDays, addDays } from 'date-fns'
import { supabase } from '@/lib/supabase/client'
import { TRANSFERS_CATEGORY_ID } from '@/lib/services/mcc-mapper'
import type { StatementRow } from './erste-pdf'
import { ImportPlan, PendingCapture, merchantKey, planImport } from './reconcile'

// Database side of a bank statement import. preview() reads what's needed to
// plan; apply() writes it. Uniqueness of (wallet_id, external_id) makes a
// repeated import a no-op even if two run at once.

// external_id lists go into the query string
const CHUNK = 100

function chunks<T> (list: T[]) {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK))
  return out
}

export const statementImportService = {
  async preview (walletId: string, rows: StatementRow[]): Promise<ImportPlan> {
    const existing = new Set<string>()
    for (const ids of chunks(rows.map(row => row.externalId))) {
      const { data, error } = await supabase
        .from('transactions')
        .select('external_id')
        .eq('wallet_id', walletId)
        .in('external_id', ids)
      if (error) throw error
      for (const { external_id: id } of data) existing.add(id)
    }

    const days = rows.map(row => row.operationDate).sort()
    let pending: PendingCapture[] = []
    if (days.length) {
      // Deleted captures are included: a payment the user removed must not
      // come back as a new statement row
      const { data, error } = await supabase
        .from('transactions')
        .select('id, date, amount, original_amount, original_currency')
        .eq('wallet_id', walletId)
        .eq('source', 'apple_pay')
        .is('reconciled_at', null)
        .gte('date', subDays(parseISO(days[0]), 2).toISOString())
        .lte('date', addDays(parseISO(days[days.length - 1]), 2).toISOString())
      if (error) throw error
      pending = data.map(c => ({
        ...c,
        amount: Number(c.amount),
        original_amount: c.original_amount === null ? null : Number(c.original_amount)
      }))
    }

    return planImport(rows, existing, pending)
  },

  async apply (walletId: string, plan: ImportPlan) {
    const {
      data: { user }
    } = await supabase.auth.getUser()
    if (!user) throw new Error('User must be logged in')
    const now = new Date().toISOString()

    // The bank's figure replaces the capture's (an FX estimate for foreign
    // payments); the user's category, description and the tap time stay
    for (const { row, captureId } of plan.matches) {
      const { error } = await supabase
        .from('transactions')
        .update({
          external_id: row.externalId,
          reconciled_at: now,
          amount: Math.abs(row.amount),
          original_amount: row.originalAmount,
          original_currency: row.originalCurrency
        })
        .eq('id', captureId)
        .is('reconciled_at', null)
      if (error) throw error
    }

    const categories = await previousCategories()
    const inserts = plan.newRows.map(row => {
      const transfer = row.kind === 'fx' || row.kind === 'own_transfer'
      return {
        user_id: user.id,
        wallet_id: walletId,
        type: transfer ? 'transfer' : row.amount < 0 ? 'expense' : 'income',
        amount: Math.abs(row.amount),
        description: row.merchant,
        category_id: transfer
          ? TRANSFERS_CATEGORY_ID
          : categories.get(merchantKey(row.merchant)) ?? null,
        label: 'Personal',
        // Midday, so the day doesn't shift in any timezone
        date: parseISO(`${row.operationDate}T12:00:00`).toISOString(),
        source: 'erste_pdf',
        external_id: row.externalId,
        reconciled_at: now,
        original_amount: row.originalAmount,
        original_currency: row.originalCurrency
      }
    })

    let inserted = 0
    for (const batch of chunks(inserts)) {
      const { data, error } = await supabase
        .from('transactions')
        .upsert(batch, { onConflict: 'wallet_id,external_id', ignoreDuplicates: true })
        .select('id')
      if (error) throw error
      inserted += data.length
    }

    return { inserted, confirmed: plan.matches.length }
  }
}

// Category last used for each merchant, newest first wins
async function previousCategories () {
  const { data, error } = await supabase
    .from('transactions')
    .select('description, category_id')
    .not('category_id', 'is', null)
    .not('description', 'is', null)
    .eq('is_deleted', false)
    .order('date', { ascending: false })
    .limit(2000)
  if (error) throw error

  const byMerchant = new Map<string, string>()
  for (const { description, category_id: categoryId } of data) {
    const key = merchantKey(description)
    if (key && categoryId !== TRANSFERS_CATEGORY_ID && !byMerchant.has(key)) {
      byMerchant.set(key, categoryId)
    }
  }
  return byMerchant
}

export const statementDateRange = (rows: StatementRow[]) => {
  const days = rows.map(row => row.operationDate).sort()
  return days.length
    ? `${format(parseISO(days[0]), 'd MMM yyyy')} – ${format(parseISO(days[days.length - 1]), 'd MMM yyyy')}`
    : ''
}
