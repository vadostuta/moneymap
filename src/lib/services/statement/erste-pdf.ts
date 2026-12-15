// Erste Bank Polska "Historia transakcji" PDF (mobile app / web export).
// The PDF has no table structure, only positioned text, so rows are rebuilt
// from coordinates. Columns, by x in PDF points:
//   < 140       Data operacji / "Data księgowania" / booking date
//   140 – 390   Operacja (description, wraps onto 2–3 lines)
//   390 – 475   Kwota    (signed amount, "-1 200,00" may wrap before "PLN")
//   ≥ 475       Saldo    (balance after the row)
// A row starts where a date in the first column has "Data księgowania" under it.

export interface PdfTextItem {
  str: string
  x: number
  y: number
  width: number
  page: number
}

export type StatementRowKind =
  | 'card' // "Dop. Visa … Płatność Kartą 12.50 Pln Merchant City"
  | 'blik' // "Zakup Blik Merchant … Ref:123"
  | 'fx' // "… Transakcja Efx Kurs: 4.40", currency exchange from an own account
  | 'own_transfer' // "Między Twoimi Kontami"
  | 'other' // fees, phone transfers, BLIK cash withdrawals, rent…

export interface StatementRow {
  operationDate: string // YYYY-MM-DD, the day of the payment
  bookingDate: string // YYYY-MM-DD, when the bank booked it (1–5 days later for cards)
  description: string // raw text from the statement
  merchant: string // description without the card/BLIK boilerplate
  amount: number // signed, account currency
  balance: number // account balance after this row
  currency: string
  kind: StatementRowKind
  // card payments in another currency: what the merchant charged
  originalAmount: number | null
  originalCurrency: string | null
  // stable across overlapping exports: dates, amount and the balance after
  // the row, which no two rows share
  externalId: string
}

const DATE_COLUMN_END = 140
const DESCRIPTION_COLUMN_END = 390
const AMOUNT_COLUMN_END = 475
// A row's lines sit within this distance below its date; the next row starts
// further down (≥ 45pt)
const MAX_ROW_HEIGHT = 40
const SAME_LINE = 2

const MONTHS: Record<string, string> = {
  sty: '01',
  lut: '02',
  mar: '03',
  kwi: '04',
  maj: '05',
  cze: '06',
  lip: '07',
  sie: '08',
  wrz: '09',
  paź: '10',
  lis: '11',
  gru: '12'
}

export function parsePolishDate (text: string): string | null {
  const match = text.trim().match(/^(\d{1,2}) ?(\p{L}{3}) ?(\d{4})$/u)
  const month = match && MONTHS[match[2].toLowerCase()]
  return month ? `${match[3]}-${month}-${match[1].padStart(2, '0')}` : null
}

// "-1 200,00 PLN" → { amount: -1200, currency: 'PLN' }
export function parsePolishAmount (text: string) {
  const match = text
    .replace(/[\s ]/g, '')
    .match(/^(-?\d+),(\d{2})([A-Z]{3})$/)
  if (!match) return null
  return { amount: Number(`${match[1]}.${match[2]}`), currency: match[3] }
}

// Items on one baseline, left to right. pdfjs splits words at Polish letters
// ("Data ksi" + "ę" + "gowania"), so pieces that touch are glued and a visible
// gap becomes a space.
function joinLine (items: PdfTextItem[]) {
  let text = ''
  let right = -Infinity
  for (const item of [...items].sort((a, b) => a.x - b.x)) {
    if (text && item.x - right > 1.5) text += ' '
    text += item.str
    right = item.x + item.width
  }
  return text
}

function joinLines (items: PdfTextItem[]) {
  const lines: PdfTextItem[][] = []
  for (const item of [...items].sort((a, b) => b.y - a.y)) {
    const line = lines.find(l => Math.abs(l[0].y - item.y) <= SAME_LINE)
    if (line) line.push(item)
    else lines.push([item])
  }
  return lines
    .map(joinLine)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function describe (description: string) {
  const card = description.match(/Płatność Kartą ([\d.]+) (\p{L}{3}) (.*)$/u)
  if (card) {
    const currency = card[2].toUpperCase()
    const foreign = currency !== 'PLN'
    return {
      kind: 'card' as const,
      merchant: card[3],
      originalAmount: foreign ? Number(card[1]) : null,
      originalCurrency: foreign ? currency : null
    }
  }

  const plain = { originalAmount: null, originalCurrency: null }
  const blik = description.match(/^Zakup Blik (.*?)\s*Ref:\d+/)
  if (blik) return { kind: 'blik' as const, merchant: blik[1], ...plain }
  if (/Transakcja Efx/.test(description)) {
    // "00105278… - Transakcja Efx Kurs: 4.40" → "Transakcja Efx Kurs: 4.40"
    const merchant = description.replace(/^\d+ - /, '')
    return { kind: 'fx' as const, merchant, ...plain }
  }
  if (/^Między Twoimi Kontami/.test(description)) {
    return { kind: 'own_transfer' as const, merchant: description, ...plain }
  }
  return { kind: 'other' as const, merchant: description, ...plain }
}

export function parseErsteStatement (items: PdfTextItem[]): StatementRow[] {
  const rows: StatementRow[] = []
  const pages = [...new Set(items.map(item => item.page))].sort((a, b) => a - b)

  for (const page of pages) {
    const onPage = items.filter(item => item.page === page && item.str.trim())

    // First-column lines, top to bottom
    const dateLines: { y: number; text: string }[] = []
    for (const item of onPage.filter(i => i.x < DATE_COLUMN_END)) {
      const line = dateLines.find(l => Math.abs(l.y - item.y) <= SAME_LINE)
      if (!line) dateLines.push({ y: item.y, text: '' })
    }
    dateLines.sort((a, b) => b.y - a.y)
    for (const line of dateLines) {
      line.text = joinLine(
        onPage.filter(
          i => i.x < DATE_COLUMN_END && Math.abs(i.y - line.y) <= SAME_LINE
        )
      )
    }

    const anchors = dateLines.flatMap((line, i) => {
      const operationDate = parsePolishDate(line.text)
      const label = dateLines[i + 1]
      const bookingDate = dateLines[i + 2] && parsePolishDate(dateLines[i + 2].text)
      return operationDate && label?.text.startsWith('Data ksi') && bookingDate
        ? [{ y: line.y, operationDate, bookingDate }]
        : []
    })

    anchors.forEach((anchor, i) => {
      const bottom = Math.max(anchors[i + 1]?.y ?? -Infinity, anchor.y - MAX_ROW_HEIGHT)
      const inRow = onPage.filter(
        item => item.y <= anchor.y + SAME_LINE && item.y > bottom + SAME_LINE
      )
      const description = joinLines(
        inRow.filter(i => i.x >= DATE_COLUMN_END && i.x < DESCRIPTION_COLUMN_END)
      )
      const amount = parsePolishAmount(
        joinLines(
          inRow.filter(i => i.x >= DESCRIPTION_COLUMN_END && i.x < AMOUNT_COLUMN_END)
        )
      )
      const balance = parsePolishAmount(
        joinLines(inRow.filter(i => i.x >= AMOUNT_COLUMN_END))
      )
      if (!amount || !balance) return

      rows.push({
        operationDate: anchor.operationDate,
        bookingDate: anchor.bookingDate,
        description,
        amount: amount.amount,
        balance: balance.amount,
        currency: amount.currency,
        ...describe(description),
        externalId: [
          'erste',
          anchor.operationDate,
          anchor.bookingDate,
          amount.amount.toFixed(2),
          balance.amount.toFixed(2)
        ].join(':')
      })
    })
  }

  return rows
}
