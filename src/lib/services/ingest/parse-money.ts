import { CurrencyType } from '@/lib/types/wallet'

// The Shortcuts "Transaction" trigger hands over the amount as the Wallet app
// formats it for the phone's locale: "12,50 zł", "PLN 12.50", "€1,234.56",
// "1 234,56 zł". Shortcuts may also send a plain number.

const SYMBOLS: [RegExp, CurrencyType][] = [
  [/zł|PLN/i, 'PLN'],
  [/€|EUR/i, 'EUR'],
  [/£|GBP/i, 'GBP'],
  [/₴|грн|UAH/i, 'UAH'],
  [/\$|USD/i, 'USD']
]

export interface ParsedMoney {
  amount: number
  // null when the text names no currency we know
  currency: CurrencyType | null
}

export function parseMoney (input: unknown): ParsedMoney | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? { amount: Math.abs(input), currency: null } : null
  }
  if (typeof input !== 'string' || input.length > 64) return null

  const currency = SYMBOLS.find(([pattern]) => pattern.test(input))?.[1] ?? null

  const digits = input.replace(/[^\d.,]/g, '')
  if (!/\d/.test(digits)) return null

  // The last "," or "." followed by 1-2 digits is the decimal mark; every
  // other separator groups thousands
  const decimal = digits.match(/[.,](\d{1,2})$/)
  const whole = (decimal ? digits.slice(0, decimal.index) : digits).replace(/[.,]/g, '')
  const amount = Number(`${whole || '0'}.${decimal?.[1] ?? '0'}`)

  return Number.isFinite(amount) ? { amount, currency } : null
}
