'use client'

import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { format, parseISO } from 'date-fns'
import { Upload, Loader2, AlertCircle, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { walletService } from '@/lib/services/wallet'
import { toastService } from '@/lib/services/toast'
import { parseErsteStatement, StatementRow } from '@/lib/services/statement/erste-pdf'
import { extractPdfItems } from '@/lib/services/statement/pdf-text'
import { ImportPlan } from '@/lib/services/statement/reconcile'
import {
  statementImportService,
  statementDateRange
} from '@/lib/services/statement/import'
import { cn } from '@/lib/utils'

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024

interface Props {
  onSuccess?: () => void
  onCancel?: () => void
}

type RowStatus = 'new' | 'applePay' | 'imported'

// Erste Bank Polska PDF statement. Rows already in MoneyMap are skipped and
// rows that confirm an Apple Pay capture update it instead of adding a second
// copy (services/statement/reconcile.ts).
export function StatementImportForm ({ onSuccess, onCancel }: Props) {
  const { t } = useTranslation('common')
  const queryClient = useQueryClient()
  const [walletId, setWalletId] = useState('')
  const [fileName, setFileName] = useState('')
  const [rows, setRows] = useState<StatementRow[]>([])
  const [isParsing, setIsParsing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data: wallets = [] } = useQuery({
    queryKey: ['wallets'],
    queryFn: walletService.getAll
  })

  useEffect(() => {
    if (walletId || !wallets.length) return
    const pln = wallets.find(w => w.currency === 'PLN')
    setWalletId((pln ?? wallets[0]).id)
  }, [wallets, walletId])

  const wallet = wallets.find(w => w.id === walletId)
  const currencyMismatch = Boolean(
    wallet && rows.length && rows[0].currency !== wallet.currency
  )

  const { data: plan, isFetching: isPlanning } = useQuery({
    queryKey: ['statement-import-plan', walletId, fileName, rows.length],
    queryFn: () => statementImportService.preview(walletId, rows),
    enabled: Boolean(walletId && rows.length && !currencyMismatch),
    staleTime: 0,
    gcTime: 0
  })

  const importMutation = useMutation({
    mutationFn: () => statementImportService.apply(walletId, plan!),
    onSuccess: result => {
      queryClient.invalidateQueries({ queryKey: ['recent-transactions'] })
      queryClient.invalidateQueries({ queryKey: ['transactions-by-category'] })
      queryClient.invalidateQueries({ queryKey: ['list-transactions'] })
      queryClient.invalidateQueries({ queryKey: ['wallets'] })
      toastService.success(t('statementImport.success', result))
      onSuccess?.()
    },
    onError: err => {
      console.error('Statement import:', err)
      toastService.error(t('statementImport.importError'))
    }
  })

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    setRows([])
    setFileName(file.name)

    if (!file.name.toLowerCase().endsWith('.pdf') || file.size > MAX_FILE_SIZE_BYTES) {
      setError(t('statementImport.invalidFile'))
      return
    }

    setIsParsing(true)
    try {
      const parsed = parseErsteStatement(await extractPdfItems(file))
      if (!parsed.length) setError(t('statementImport.noRows'))
      setRows(parsed)
    } catch (err) {
      console.error('Statement parse:', err)
      setError(t('statementImport.invalidFile'))
    } finally {
      setIsParsing(false)
    }
  }

  const status = statusByRow(plan)

  return (
    <div className='space-y-4'>
      <p className='text-sm text-muted-foreground'>
        {t('statementImport.description')}
      </p>

      <div className='space-y-2'>
        <Label htmlFor='statement-file'>{t('statementImport.selectFile')}</Label>
        <label
          htmlFor='statement-file'
          className='flex items-center justify-center gap-2 h-20 rounded-md border border-dashed cursor-pointer hover:bg-muted/50 text-sm text-muted-foreground'
        >
          {isParsing ? (
            <Loader2 className='h-4 w-4 animate-spin' />
          ) : (
            <Upload className='h-4 w-4' />
          )}
          {fileName || t('statementImport.chooseFile')}
        </label>
        <input
          id='statement-file'
          type='file'
          accept='application/pdf,.pdf'
          className='sr-only'
          onChange={handleFile}
        />
      </div>

      <div className='space-y-2'>
        <Label htmlFor='statement-wallet'>{t('xlsxImport.selectWallet')}</Label>
        <Select value={walletId} onValueChange={setWalletId}>
          <SelectTrigger id='statement-wallet' className='h-10'>
            <SelectValue placeholder={t('wallets.selectWallet')} />
          </SelectTrigger>
          <SelectContent>
            {wallets.map(w => (
              <SelectItem key={w.id} value={w.id}>
                {w.name} ({w.currency})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {(error || currencyMismatch) && (
        <div className='flex items-start gap-2 p-3 rounded-md bg-destructive/10 text-sm text-negative'>
          <AlertCircle className='h-4 w-4 mt-0.5 flex-shrink-0' />
          {error ??
            t('statementImport.currencyMismatch', {
              statement: rows[0]?.currency,
              wallet: wallet?.currency
            })}
        </div>
      )}

      {plan && (
        <div className='space-y-2'>
          <p className='text-sm'>
            {statementDateRange(rows)}:{' '}
            {t('statementImport.summary', {
              new: plan.newRows.length,
              applePay: plan.matches.length,
              imported: plan.alreadyImported.length
            })}
          </p>
          <div className='max-h-[280px] overflow-y-auto rounded-md border p-2 space-y-1'>
            {rows.map(row => (
              <div
                key={row.externalId}
                className={cn(
                  'flex items-center gap-2 p-2 rounded-md bg-muted/50 text-sm',
                  status.get(row.externalId) === 'imported' && 'opacity-50'
                )}
              >
                <span className='text-xs text-muted-foreground w-12 flex-shrink-0'>
                  {format(parseISO(row.operationDate), 'dd.MM')}
                </span>
                <span className='flex-1 min-w-0 truncate'>{row.merchant}</span>
                {status.get(row.externalId) === 'applePay' && (
                  <Badge variant='secondary' className='gap-1'>
                    <Smartphone className='h-3 w-3' />
                    {t('statementImport.applePay')}
                  </Badge>
                )}
                {status.get(row.externalId) === 'imported' && (
                  <Badge variant='outline'>{t('statementImport.imported')}</Badge>
                )}
                <span
                  className={cn(
                    'tabular-nums flex-shrink-0',
                    row.amount < 0 ? 'text-negative' : 'text-positive'
                  )}
                >
                  {row.amount.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className='flex justify-end gap-2'>
        <Button variant='outline' onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button
          onClick={() => importMutation.mutate()}
          disabled={
            !plan ||
            isPlanning ||
            importMutation.isPending ||
            plan.newRows.length + plan.matches.length === 0
          }
        >
          {importMutation.isPending && <Loader2 className='h-4 w-4 mr-2 animate-spin' />}
          {t('xlsxImport.import')}
        </Button>
      </div>
    </div>
  )
}

function statusByRow (plan: ImportPlan | undefined) {
  const status = new Map<string, RowStatus>()
  if (!plan) return status
  for (const row of plan.newRows) status.set(row.externalId, 'new')
  for (const { row } of plan.matches) status.set(row.externalId, 'applePay')
  for (const row of plan.alreadyImported) status.set(row.externalId, 'imported')
  return status
}
