import { supabase } from '@/lib/supabase/client'
import {
  Transaction,
  CreateTransactionDTO,
  TransactionType
} from '@/lib/types/transaction'
import { REPORTING_CURRENCY } from '@/lib/types/wallet'
import { fxService } from '@/lib/services/fx'
import { startOfMonth, endOfMonth } from 'date-fns'

interface CategoryRow {
  category_id: string
  amount: number
  type: TransactionType
}

// A month's visible transactions for the by-category views. One wallet's rows
// stay in its own currency. Across wallets (no walletId, or 'all') each row is
// converted to REPORTING_CURRENCY at today's rate so the sums don't mix
// currencies; a currency with no stored rate is left out.
async function monthCategoryRows (
  walletId: string | undefined,
  month: Date,
  type?: 'expense' | 'income'
): Promise<CategoryRow[]> {
  const {
    data: { user }
  } = await supabase.auth.getUser()
  if (!user) throw new Error('User not authenticated')

  const allWallets = !walletId || walletId === 'all'

  let query = supabase
    .from('transactions')
    .select('category_id, amount, type, wallet:wallets!inner(currency)')
    .eq('user_id', user.id)
    .eq('is_deleted', false)
    .eq('is_hidden', false)
    .gte('date', startOfMonth(month).toISOString())
    .lte('date', endOfMonth(month).toISOString())

  if (type) query = query.eq('type', type)
  if (!allWallets) query = query.eq('wallet_id', walletId)

  const { data, error } = await query
  if (error) throw error

  const rows = (data || []).map(row => ({
    category_id: row.category_id || 'uncategorized',
    amount: Number(row.amount),
    type: row.type as TransactionType,
    currency: (row.wallet as unknown as { currency: string }).currency
  }))
  if (!allWallets) return rows

  const rates = await fxService.ratesTo(
    new Date(),
    rows.map(row => row.currency),
    REPORTING_CURRENCY
  )
  return rows.flatMap(row => {
    const rate = rates.get(row.currency)
    return rate == null ? [] : [{ ...row, amount: row.amount * rate }]
  })
}

function sumByCategory (rows: CategoryRow[]) {
  const totals: Record<string, number> = {}
  for (const row of rows) {
    totals[row.category_id] = (totals[row.category_id] || 0) + row.amount
  }
  return Object.entries(totals).map(([category_id, amount]) => ({
    category_id,
    amount
  }))
}

// Expenses minus income per category, keeping only categories that net out
// as spending
function netByCategory (rows: CategoryRow[]) {
  return sumByCategory(
    rows
      .filter(row => row.type === 'expense' || row.type === 'income')
      .map(row => ({
        ...row,
        amount: row.type === 'income' ? -row.amount : row.amount
      }))
  ).filter(item => item.amount > 0)
}

export const transactionService = {
  // Create a new transaction
  async create (transaction: CreateTransactionDTO): Promise<Transaction | null> {
    try {
      const {
        data: { user }
      } = await supabase.auth.getUser()
      if (!user) throw new Error('User must be logged in')

      console.log('Authenticated user:', user.id)
      console.log('Creating transaction:', {
        ...transaction,
        user_id: user.id,
        date: transaction.date || new Date().toISOString()
      })

      const { data, error } = await supabase
        .from('transactions')
        .insert([
          {
            ...transaction,
            user_id: user.id,
            date: transaction.date || new Date().toISOString(),
            category_id: transaction.category_id,
            source: 'manual'
          }
        ])
        .select()
        .single()

      if (error) {
        console.error('Supabase error:', error)
        throw error
      }

      console.log('Transaction created:', data)
      return data
    } catch (error) {
      console.error('Transaction creation failed:', error)
      throw error
    }
  },

  // Get all transactions for the current user
  async getAll (): Promise<Transaction[]> {
    const {
      data: { user }
    } = await supabase.auth.getUser()
    if (!user) throw new Error('User must be logged in')

    // Fetch all transactions using pagination to overcome Supabase's 1000 row limit
    let allTransactions: Transaction[] = []
    let page = 0
    const pageSize = 1000
    let hasMore = true

    while (hasMore) {
      const { data, error } = await supabase
        .from('transactions')
        .select('*, wallet:wallets(id, name)')
        .eq('user_id', user.id)
        .eq('is_deleted', false)
        .order('date', { ascending: false })
        .range(page * pageSize, (page + 1) * pageSize - 1)

      if (error) throw error

      if (data && data.length > 0) {
        allTransactions = allTransactions.concat(data)
        page++
        hasMore = data.length === pageSize
      } else {
        hasMore = false
      }
    }

    return allTransactions
  },

  // Get transactions for a specific wallet
  async getByWalletId (walletId: string): Promise<Transaction[]> {
    const {
      data: { user }
    } = await supabase.auth.getUser()
    if (!user) throw new Error('User must be logged in')

    const { data, error } = await supabase
      .from('transactions')
      .select('*, wallet:wallets(id, name)')
      .eq('user_id', user.id)
      .eq('wallet_id', walletId)
      .eq('is_deleted', false)
      .order('date', { ascending: false })

    if (error) throw error
    return data || []
  },

  // Get a specific transaction by ID
  async getById (id: string): Promise<Transaction | null> {
    const {
      data: { user }
    } = await supabase.auth.getUser()
    if (!user) throw new Error('User must be logged in')

    const { data, error } = await supabase
      .from('transactions')
      .select('*, wallet:wallets(id, name)')
      .eq('user_id', user.id)
      .eq('id', id)
      .eq('is_deleted', false)
      .single()

    if (error) throw error
    return data
  },

  // Update a transaction
  async update (
    transactionId: string,
    updates: Partial<{
      amount: number
      description: string
      date: string
      type: TransactionType
      category_id: string
      wallet_id: string
      is_hidden: boolean
    }>
  ): Promise<void> {
    const {
      data: { user }
    } = await supabase.auth.getUser()
    if (!user) throw new Error('User must be logged in')

    // If we're updating the category, we need to verify the category exists
    if (updates.category_id) {
      // Check if the category exists by ID
      const { data: category, error: categoryError } = await supabase
        .from('categories')
        .select('id')
        .eq('id', updates.category_id)
        .single()

      if (categoryError || !category) {
        throw new Error('Category not found')
      }
    }

    const { error } = await supabase
      .from('transactions')
      .update(updates)
      .eq('id', transactionId)
      .eq('user_id', user.id)

    if (error) throw error
  },

  // Delete a transaction
  async delete (id: string): Promise<void> {
    const { error } = await supabase
      .from('transactions')
      .update({ is_deleted: true })
      .eq('id', id)

    if (error) throw error
  },

  // Add new method for fetching summary
  async getSummary (): Promise<{ totalExpenses: number; totalIncome: number }> {
    const {
      data: { user }
    } = await supabase.auth.getUser()
    if (!user) throw new Error('User must be logged in')

    const { data, error } = await supabase
      .from('transactions')
      .select('amount, type, wallet:wallets!inner(id)')
      .eq('user_id', user.id)
      .eq('wallets.is_deleted', false)

    if (error) throw error

    const transactions = data || []
    return {
      totalExpenses: transactions
        .filter(t => t.type === 'expense')
        .reduce((sum, t) => sum + t.amount, 0),
      totalIncome: transactions
        .filter(t => t.type === 'income')
        .reduce((sum, t) => sum + t.amount, 0)
    }
  },

  // Add new method for fetching transactions by date range and wallet
  async getByWalletAndDateRange (
    walletId: string,
    startDate: Date,
    endDate: Date
  ): Promise<Transaction[]> {
    const { data, error } = await supabase
      .from('transactions')
      .select('*, wallet:wallets(id, name, currency)')
      .eq('wallet_id', walletId)
      .gte('date', startDate.toISOString())
      .lte('date', endDate.toISOString())
      .eq('wallets.is_deleted', false)
      .order('date', { ascending: false })

    if (error) throw error
    return data || []
  },

  async countNewTransactions (
    walletId: string,
    timestamp: number
  ): Promise<number> {
    const { count } = await supabase
      .from('transactions')
      .select('*', { count: 'exact', head: true })
      .eq('wallet_id', walletId)
      .gt('created_at', new Date(timestamp).toISOString())

    return count || 0
  },

  async getFilteredTransactions ({
    userId,
    walletId,
    searchQuery,
    category,
    offset = 0,
    limit, // Remove default value
    showHidden = false,
    minAmount,
    maxAmount,
    fromDate,
    toDate
  }: {
    userId: string
    walletId?: string
    searchQuery?: string
    category?: string
    offset?: number
    limit?: number // Make it optional
    showHidden?: boolean
    minAmount?: number
    maxAmount?: number
    fromDate?: Date
    toDate?: Date
  }): Promise<Transaction[]> {
    let query = supabase
      .from('transactions')
      .select('*, wallet:wallets!inner(name, id, currency)')
      .eq('user_id', userId)
      .eq('is_deleted', false)
      .eq('wallets.is_deleted', false)

    if (!showHidden) {
      query = query.eq('is_hidden', false)
    }

    if (walletId && walletId !== 'all') {
      query = query.eq('wallet_id', walletId)
    }

    if (searchQuery) {
      query = query.ilike('description', `%${searchQuery}%`)
    }

    if (category) {
      query = query.eq('category_id', category)
    }

    // Add amount range filtering
    if (minAmount !== undefined) {
      query = query.gte('amount', minAmount)
    }

    if (maxAmount !== undefined) {
      query = query.lte('amount', maxAmount)
    }

    // Add date range filtering
    if (fromDate) {
      query = query.gte('date', fromDate.toISOString())
    }

    if (toDate) {
      query = query.lte('date', toDate.toISOString())
    }

    // Only apply range if limit is specified
    if (limit !== undefined) {
      query = query.range(offset, offset + limit - 1)
    }

    const { data, error } = await query
      .order('date', { ascending: false })
      .order('id', { ascending: false })

    if (error) throw error
    return data || []
  },

  async getTransactionForDelete (id: string) {
    const { data, error } = await supabase
      .from('transactions')
      .select('id, monobank_id')
      .eq('id', id)
      .single()

    if (error) throw error
    return data
  },

  async softDelete (id: string): Promise<void> {
    const { error } = await supabase
      .from('transactions')
      .update({ is_deleted: true })
      .eq('id', id)

    if (error) throw error
  },

  async getMonthlyTransactions (params: {
    walletId: string
    startDate: string
    endDate: string
  }): Promise<Transaction[]> {
    const {
      data: { user }
    } = await supabase.auth.getUser()
    if (!user) throw new Error('User not authenticated')

    const { data, error } = await supabase
      .from('transactions')
      .select('*, wallet:wallets!inner(id, currency)')
      .eq('user_id', user.id)
      .eq('wallet_id', params.walletId)
      .eq('is_deleted', false)
      .eq('wallets.is_deleted', false)
      .gte('date', params.startDate)
      .lte('date', params.endDate)
      .order('date', { ascending: true })

    if (error) throw error
    return data || []
  },

  processTransactionsForChart (
    transactions: Transaction[]
  ): { date: string; expenses: number; income: number }[] {
    const groupedByDate = transactions.reduce(
      (
        acc: Record<string, { expenses: number; income: number }>,
        transaction
      ) => {
        const date = transaction.date.split('T')[0]

        if (!acc[date]) {
          acc[date] = {
            expenses: 0,
            income: 0
          }
        }

        if (transaction.type === 'expense') {
          acc[date].expenses += transaction.amount
        } else if (transaction.type === 'income') {
          acc[date].income += transaction.amount
        }

        return acc
      },
      {}
    )

    return Object.keys(groupedByDate).map(date => ({
      date,
      expenses: groupedByDate[date].expenses,
      income: groupedByDate[date].income
    }))
  },

  async fetchWallets (userId: string): Promise<{ id: string; name: string }[]> {
    const { data, error } = await supabase
      .from('wallets')
      .select('id, name')
      .eq('user_id', userId)
      .eq('is_deleted', false)

    if (error) throw error
    return data || []
  },

  async getCurrentMonthExpensesByCategory (
    walletId?: string
  ): Promise<{ category_id: string; amount: number }[]> {
    return sumByCategory(
      await monthCategoryRows(walletId, new Date(), 'expense')
    )
  },

  async getCurrentMonthIncomeByCategory (walletId?: string) {
    return sumByCategory(
      await monthCategoryRows(walletId, new Date(), 'income')
    )
  },

  async getMonthlyIncomeByCategory (
    walletId: string,
    year: number,
    month: number
  ): Promise<{ category_id: string; amount: number }[]> {
    return sumByCategory(
      await monthCategoryRows(walletId, new Date(year, month, 1), 'income')
    )
  },

  async getRecentTransactions (
    offset: number = 0,
    limit: number = 5
  ): Promise<Transaction[]> {
    const {
      data: { user }
    } = await supabase.auth.getUser()
    if (!user) throw new Error('User must be logged in')

    const { data, error } = await supabase
      .from('transactions')
      .select('*, wallet:wallets(id, name, currency)')
      .eq('user_id', user.id)
      .eq('is_deleted', false)
      .order('date', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1)

    if (error) throw error
    return data || []
  },

  async restore (id: string): Promise<void> {
    const { error } = await supabase
      .from('transactions')
      .update({ is_deleted: false })
      .eq('id', id)

    if (error) throw error
  },

  async hideTransaction (id: string): Promise<void> {
    const { error } = await supabase
      .from('transactions')
      .update({ is_hidden: true })
      .eq('id', id)
    if (error) throw error
  },

  async getMonthlyExpensesByCategory (
    walletId: string,
    year: number,
    month: number
  ): Promise<{ category_id: string; amount: number }[]> {
    return sumByCategory(
      await monthCategoryRows(walletId, new Date(year, month, 1), 'expense')
    )
  },

  async getCurrentMonthNetByCategory (
    walletId?: string
  ): Promise<{ category_id: string; amount: number }[]> {
    return netByCategory(await monthCategoryRows(walletId, new Date()))
  },

  async getMonthlyNetByCategory (
    walletId: string,
    year: number,
    month: number
  ): Promise<{ category_id: string; amount: number }[]> {
    return netByCategory(
      await monthCategoryRows(walletId, new Date(year, month, 1))
    )
  },

  // Efficiently get available months with expense transactions for a wallet
  // Uses Supabase RPC function to aggregate months in the database
  async getAvailableMonthsForWallet (
    walletId: string,
    lookbackYears: number = 2
  ): Promise<Date[]> {
    const {
      data: { user }
    } = await supabase.auth.getUser()
    if (!user) throw new Error('User must be logged in')

    // Call the PostgreSQL RPC function
    // This runs the aggregation directly in the database instead of fetching all rows
    const { data, error } = await supabase.rpc('get_available_months', {
      p_wallet_id: walletId,
      p_lookback_years: lookbackYears
    })

    if (error) throw error

    // Convert the returned date strings to Date objects
    return (data || []).map((row: { month_date: string }) => new Date(row.month_date))
  },

  // Current month's expenses across all wallets, each with its wallet's
  // currency. Hidden transactions are left out, as on the other monthly views.
  async getCurrentMonthExpenses (): Promise<
    { date: string; currency: string; amount: number }[]
  > {
    const {
      data: { user }
    } = await supabase.auth.getUser()
    if (!user) throw new Error('User not authenticated')

    const now = new Date()
    const { data, error } = await supabase
      .from('transactions')
      .select('date, amount, wallet:wallets!inner(currency)')
      .eq('user_id', user.id)
      .eq('type', 'expense')
      .eq('is_deleted', false)
      .eq('is_hidden', false)
      .eq('wallets.is_deleted', false)
      .gte('date', startOfMonth(now).toISOString())
      .lte('date', endOfMonth(now).toISOString())

    if (error) throw error

    return (data || []).map(row => ({
      date: row.date,
      currency: (row.wallet as unknown as { currency: string }).currency,
      amount: Number(row.amount)
    }))
  }
}
