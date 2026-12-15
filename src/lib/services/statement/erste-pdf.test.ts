import { describe, expect, it } from 'vitest'
import {
  PdfTextItem,
  parseErsteStatement,
  parsePolishAmount,
  parsePolishDate
} from './erste-pdf'

// Synthetic rows laid out like the real export (made-up merchants and
// amounts): pdfjs splits words at Polish letters, so pieces are positioned
// next to each other without spaces
const CHAR = 5
function piece (str: string, x: number, y: number, page: number): PdfTextItem {
  return { str, x, y, width: str.length * CHAR, page }
}
function pieces (parts: string[], x: number, y: number, page: number) {
  return parts.map((str, i) =>
    piece(str, x + parts.slice(0, i).join('').length * CHAR, y, page)
  )
}

function row (
  page: number,
  y: number,
  date: string[],
  booking: string[],
  description: string[][],
  amount: string[],
  balance: string[]
) {
  return [
    ...pieces(date, 40, y, page),
    ...pieces(['Data ksi', 'ę', 'gowania'], 40, y - 14, page),
    ...pieces(booking, 40, y - 26, page),
    ...description.flatMap((line, i) => pieces(line, 144, y - 14 * i, page)),
    ...amount.map((line, i) => piece(line, 406, y - 14 * i, page)),
    ...balance.map((line, i) => piece(line, 479, y - 14 * i, page))
  ]
}

const header = (page: number) => [
  piece('Konto', 184, 793, page),
  piece('Data operacji', 40, 721, page),
  piece('Operacja', 144, 721, page),
  piece('Kwota', 437, 721, page),
  piece('Saldo', 523, 721, page)
]

const items: PdfTextItem[] = [
  ...header(1),
  ...row(1, 702, ['29 lis 2026'], ['01 gru 2026'],
    [['Dop. Visa 400000******0000 P', 'ł', 'atno', 'ść', ' Kart', 'ą', ' 12.50'], ['Pln Corner Shop Wroclaw']],
    ['-12,50 PLN'], ['1 000,00 PLN']),
  ...row(1, 656, ['31 pa', 'ź', ' 2026'], ['31 pa', 'ź', ' 2026'],
    [['Zakup Blik Example S.a. Ul. Polna 1'], ['Ref:12345678901']],
    ['-1 200,00', 'PLN'], ['1 012,50 PLN']),
  ...row(1, 611, ['30 pa', 'ź', ' 2026'], ['30 pa', 'ź', ' 2026'],
    [['00105278000000000001 - Transakcja Efx Kurs:'], ['4.4000000']],
    ['2 212,50 PLN'], ['2 212,50', 'PLN']),
  ...header(2),
  ...row(2, 702, ['28 pa', 'ź', ' 2026'], ['02 lis 2026'],
    [['Dop. Visa 400000******0000 P', 'ł', 'atno', 'ść', ' Kart', 'ą', ' 90.00'], ['Uah Some Service 380000000000']],
    ['-7,76 PLN'], ['0,00 PLN']),
  // legal footer under the last row
  piece('Dokument jest wydrukiem komputerowym', 60, 650, 2),
  piece('Bank Polska S.A. z siedzib', 60, 636, 2)
]

describe('parseErsteStatement', () => {
  const rows = parseErsteStatement(items)

  it('finds every row, across pages', () => {
    expect(rows).toHaveLength(4)
  })

  it('reads a card payment', () => {
    expect(rows[0]).toMatchObject({
      operationDate: '2026-11-29',
      bookingDate: '2026-12-01',
      amount: -12.5,
      balance: 1000,
      currency: 'PLN',
      kind: 'card',
      merchant: 'Corner Shop Wroclaw',
      originalAmount: null,
      originalCurrency: null,
      externalId: 'erste:2026-11-29:2026-12-01:-12.50:1000.00'
    })
  })

  it('reads BLIK with a wrapped amount and a split month name', () => {
    expect(rows[1]).toMatchObject({
      operationDate: '2026-10-31',
      amount: -1200,
      kind: 'blik',
      merchant: 'Example S.a. Ul. Polna 1'
    })
  })

  it('reads a currency exchange with a wrapped balance', () => {
    expect(rows[2]).toMatchObject({
      amount: 2212.5,
      balance: 2212.5,
      kind: 'fx',
      merchant: 'Transakcja Efx Kurs: 4.4000000'
    })
  })

  it('keeps what the merchant charged in a foreign currency', () => {
    expect(rows[3]).toMatchObject({
      amount: -7.76,
      originalAmount: 90,
      originalCurrency: 'UAH',
      merchant: 'Some Service 380000000000'
    })
    expect(rows[3].description).not.toContain('Dokument')
  })
})

describe('parsePolishDate', () => {
  it.each([
    ['29 lis 2026', '2026-11-29'],
    ['31 paź 2026', '2026-10-31'],
    ['31 paź2026', '2026-10-31'],
    ['01 sty 2026', '2026-01-01'],
    ['Data księgowania', null],
    ['31 foo 2026', null]
  ])('%s → %s', (input, expected) => {
    expect(parsePolishDate(input)).toBe(expected)
  })
})

describe('parsePolishAmount', () => {
  it.each([
    ['-788,19 PLN', -788.19],
    ['-1 200,00 PLN', -1200],
    ['10 952,83 PLN', 10952.83],
    ['0,00 PLN', 0]
  ])('%s → %d', (input, amount) => {
    expect(parsePolishAmount(input)).toEqual({ amount, currency: 'PLN' })
  })

  it('rejects text', () => {
    expect(parsePolishAmount('Kwota')).toBeNull()
  })
})
