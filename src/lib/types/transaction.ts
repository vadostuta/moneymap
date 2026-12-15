export type TransactionType = 'expense' | 'income' | 'transfer'

export type TransactionSource =
  | 'manual'
  | 'monobank'
  | 'xlsx_import'
  | 'apple_pay'
  | 'erste_pdf'

export type TransactionCategory = string

export type TransactionLabel =
  | 'Personal'
  | 'Business'
  | 'Family'
  | 'Important'
  | 'Recurring'

export interface Transaction {
  id: string
  user_id: string
  wallet_id: string
  type: TransactionType
  amount: number
  description?: string
  category_id: string
  label: TransactionLabel
  date: string
  created_at: string
  updated_at: string
  wallet: {
    id: string
    name: string
    currency: string
  }
  monobank_id?: string
  is_hidden?: boolean
  is_deleted?: boolean
  source?: TransactionSource
  // Set by bank statement imports; see plans/apple-pay-capture.md
  external_id?: string | null
  // null on an Apple Pay row = not yet confirmed by a statement
  reconciled_at?: string | null
  original_amount?: number | null
  original_currency?: string | null
}

export type CreateTransactionDTO = Omit<
  Transaction,
  'id' | 'user_id' | 'created_at' | 'updated_at' | 'wallet'
> & {
  date?: string
}

export type UpdateTransactionDTO = Partial<CreateTransactionDTO>
