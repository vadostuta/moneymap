import { describe, expect, it } from 'vitest'
import { parseMoney } from './parse-money'

describe('parseMoney', () => {
  it.each([
    ['12,50 zł', 12.5, 'PLN'],
    ['1 234,56 zł', 1234.56, 'PLN'],
    ['1 234,56 zł', 1234.56, 'PLN'],
    ['PLN 12.50', 12.5, 'PLN'],
    ['PLN12.50', 12.5, 'PLN'],
    ['€1,234.56', 1234.56, 'EUR'],
    ['1.234,5 €', 1234.5, 'EUR'],
    ['$5', 5, 'USD'],
    ['-£3.99', 3.99, 'GBP'],
    ['250 грн', 250, 'UAH'],
    ['1,234', 1234, null],
    ['7', 7, null]
  ])('%s → %d %s', (input, amount, currency) => {
    expect(parseMoney(input)).toEqual({ amount, currency })
  })

  it('takes plain numbers', () => {
    expect(parseMoney(-9.99)).toEqual({ amount: 9.99, currency: null })
  })

  it('rejects junk', () => {
    expect(parseMoney('zł')).toBeNull()
    expect(parseMoney('')).toBeNull()
    expect(parseMoney(null)).toBeNull()
    expect(parseMoney(NaN)).toBeNull()
    expect(parseMoney('1'.repeat(100))).toBeNull()
  })
})
