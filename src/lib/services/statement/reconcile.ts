import { differenceInCalendarDays, format, parseISO } from 'date-fns'
import type { StatementRow } from './erste-pdf'

// Decides, for each statement row, whether it is already in MoneyMap, confirms
// an Apple Pay row captured by the iOS Shortcut, or is new. Pure, so the
// one-payment-one-row rules are unit tested. See plans/apple-pay-capture.md.

export interface PendingCapture {
  id: string
  date: string // ISO timestamp of the tap
  amount: number
  original_amount: number | null
  original_currency: string | null
}

export interface ImportPlan {
  newRows: StatementRow[]
  matches: { row: StatementRow; captureId: string }[]
  alreadyImported: StatementRow[]
}

// The statement's "Data operacji" is the tap day in Polish time; the capture
// timestamp is converted to the browser's day. One day either side covers a
// tap just before midnight and phones in another timezone.
const MAX_DAY_GAP = 1

const sameMoney = (a: number | null, b: number | null) =>
  a !== null && b !== null && Math.abs(a - b) < 0.005

function amountsMatch (row: StatementRow, capture: PendingCapture) {
  if (sameMoney(Math.abs(row.amount), capture.amount)) return true
  // Foreign currency: Apple Pay saw what the merchant charged, and the
  // statement prints that too ("Płatność Kartą 90.00 Uah …")
  return (
    row.originalCurrency !== null &&
    row.originalCurrency === capture.original_currency &&
    sameMoney(row.originalAmount, capture.original_amount)
  )
}

export function planImport (
  rows: StatementRow[],
  existingExternalIds: Set<string>,
  pending: PendingCapture[]
): ImportPlan {
  const alreadyImported = rows.filter(row => existingExternalIds.has(row.externalId))
  const fresh = rows.filter(row => !existingExternalIds.has(row.externalId))

  const pairs: { rowIndex: number; captureId: string; gap: number }[] = []
  fresh.forEach((row, rowIndex) => {
    if (row.amount >= 0) return
    for (const capture of pending) {
      const gap = Math.abs(
        differenceInCalendarDays(
          parseISO(row.operationDate),
          parseISO(format(new Date(capture.date), 'yyyy-MM-dd'))
        )
      )
      if (gap <= MAX_DAY_GAP && amountsMatch(row, capture)) {
        pairs.push({ rowIndex, captureId: capture.id, gap })
      }
    }
  })

  // Closest day first; each capture and each row is used at most once, so two
  // identical coffees on one day pair with two statement rows
  pairs.sort((a, b) => a.gap - b.gap || a.rowIndex - b.rowIndex)
  const usedRows = new Set<number>()
  const usedCaptures = new Set<string>()
  const matches: ImportPlan['matches'] = []
  for (const pair of pairs) {
    if (usedRows.has(pair.rowIndex) || usedCaptures.has(pair.captureId)) continue
    usedRows.add(pair.rowIndex)
    usedCaptures.add(pair.captureId)
    matches.push({ row: fresh[pair.rowIndex], captureId: pair.captureId })
  }

  return {
    newRows: fresh.filter((_, i) => !usedRows.has(i)),
    matches,
    alreadyImported
  }
}

// Groups one merchant's rows so a category chosen once is reused: Bolt rides
// ("Bolt.eu/o/2611271221 Warsaw") and shop branches ("Zabka Z4466 K.1") differ
// only in digits
export function merchantKey (merchant: string) {
  return merchant
    .toLowerCase()
    .replace(/\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
