import { describe, expect, it } from 'vitest'
import type { StatementRow } from './erste-pdf'
import { PendingCapture, merchantKey, planImport } from './reconcile'

let n = 0
function row (operationDate: string, amount: number, extra: Partial<StatementRow> = {}): StatementRow {
  n++
  return {
    operationDate,
    bookingDate: operationDate,
    description: `row ${n}`,
    merchant: `row ${n}`,
    amount,
    balance: n,
    currency: 'PLN',
    kind: 'card',
    originalAmount: null,
    originalCurrency: null,
    externalId: `erste:${n}`,
    ...extra
  }
}

// Midday local time, so the local day is the same in any test timezone
function capture (id: string, day: string, amount: number, extra: Partial<PendingCapture> = {}): PendingCapture {
  return {
    id,
    date: new Date(`${day}T12:00:00`).toISOString(),
    amount,
    original_amount: null,
    original_currency: null,
    ...extra
  }
}

describe('planImport', () => {
  it('confirms an Apple Pay capture instead of adding the row again', () => {
    const shop = row('2026-11-28', -57.83)
    const plan = planImport([shop], new Set(), [capture('a', '2026-11-28', 57.83)])
    expect(plan.matches).toEqual([{ row: shop, captureId: 'a' }])
    expect(plan.newRows).toEqual([])
  })

  it('matches across a day boundary but not further', () => {
    const plan = planImport(
      [row('2026-11-28', -10), row('2026-11-20', -10)],
      new Set(),
      [capture('a', '2026-11-29', 10), capture('b', '2026-11-22', 10)]
    )
    expect(plan.matches.map(m => m.captureId)).toEqual(['a'])
    expect(plan.newRows).toHaveLength(1)
  })

  it('needs the same amount', () => {
    const plan = planImport([row('2026-11-28', -10)], new Set(), [capture('a', '2026-11-28', 10.01)])
    expect(plan.matches).toEqual([])
  })

  it('pairs identical payments one to one', () => {
    const rows = [row('2026-11-28', -6.4), row('2026-11-28', -6.4), row('2026-11-28', -6.4)]
    const plan = planImport(rows, new Set(), [capture('a', '2026-11-28', 6.4), capture('b', '2026-11-28', 6.4)])
    expect(plan.matches.map(m => m.captureId).sort()).toEqual(['a', 'b'])
    expect(new Set(plan.matches.map(m => m.row)).size).toBe(2)
    expect(plan.newRows).toHaveLength(1)
  })

  it('prefers the capture from the same day', () => {
    const plan = planImport(
      [row('2026-11-28', -20)],
      new Set(),
      [capture('yesterday', '2026-11-27', 20), capture('same-day', '2026-11-28', 20)]
    )
    expect(plan.matches[0].captureId).toBe('same-day')
  })

  it('matches foreign payments by the merchant currency amount', () => {
    const novapay = row('2026-11-06', -7.76, { originalAmount: 90, originalCurrency: 'UAH' })
    const plan = planImport([novapay], new Set(), [
      capture('a', '2026-11-06', 7.9, { original_amount: 90, original_currency: 'UAH' })
    ])
    expect(plan.matches).toEqual([{ row: novapay, captureId: 'a' }])
  })

  it('skips rows imported before, and never matches them again', () => {
    const old = row('2026-11-28', -10)
    const plan = planImport([old], new Set([old.externalId]), [capture('a', '2026-11-28', 10)])
    expect(plan.alreadyImported).toEqual([old])
    expect(plan.matches).toEqual([])
    expect(plan.newRows).toEqual([])
  })

  it('never matches income', () => {
    const refund = row('2026-11-28', 10)
    const plan = planImport([refund], new Set(), [capture('a', '2026-11-28', 10)])
    expect(plan.newRows).toEqual([refund])
  })
})

describe('merchantKey', () => {
  it('ignores ride and branch numbers', () => {
    expect(merchantKey('Bolt.eu/o/2611271221 Warsaw')).toBe(merchantKey('Bolt.eu/o/2611131905 Warsaw'))
    expect(merchantKey('Zabka Z4466 K.1 Wroclaw')).toBe(merchantKey('Zabka Z1234 K.2 Wroclaw'))
    expect(merchantKey('Carrefour Wroclaw')).not.toBe(merchantKey('Kaufland Wroclaw'))
  })
})
