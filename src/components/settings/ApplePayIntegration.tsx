'use client'

import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, Smartphone } from 'lucide-react'
import { supabase } from '@/lib/supabase/client'
import { toastService } from '@/lib/services/toast'
import { walletService } from '@/lib/services/wallet'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

interface ApiToken {
  id: string
  name: string
  token_prefix: string
  wallet_id: string
  created_at: string
  last_used_at: string | null
}

// Tokens for the iOS Shortcut that posts every Apple Pay payment to
// /api/ingest/apple-pay. Created server-side (/api/tokens) so the plaintext
// never touches the database; listed and revoked here through RLS.
export function ApplePayIntegration () {
  const { t } = useTranslation('common')
  const [tokens, setTokens] = useState<ApiToken[]>([])
  const [wallets, setWallets] = useState<{ id: string; name: string }[]>([])
  const [walletId, setWalletId] = useState('')
  const [name, setName] = useState('iPhone')
  const [isCreating, setIsCreating] = useState(false)
  const [newToken, setNewToken] = useState<string | null>(null)

  const load = async () => {
    const [{ data, error }, walletData] = await Promise.all([
      supabase
        .from('api_tokens')
        .select('id, name, token_prefix, wallet_id, created_at, last_used_at')
        .is('revoked_at', null)
        .order('created_at'),
      walletService.getAllActive()
    ])
    if (error) {
      console.error('Failed to load tokens:', error)
      toastService.error(t('settings.integrations.applePay.loadError'))
    }
    setTokens(data ?? [])
    setWallets(walletData)
  }

  useEffect(() => {
    load()
  }, [])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsCreating(true)
    try {
      const res = await fetch('/api/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ walletId, name })
      })
      if (!res.ok) throw new Error((await res.json()).error)
      const created = await res.json()
      setNewToken(created.token)
      await load()
    } catch (error) {
      console.error('Failed to create token:', error)
      toastService.error(t('settings.integrations.applePay.createError'))
    } finally {
      setIsCreating(false)
    }
  }

  const handleRevoke = async (id: string) => {
    const { error } = await supabase
      .from('api_tokens')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', id)
    if (error) {
      toastService.error(t('settings.integrations.applePay.revokeError'))
      return
    }
    setTokens(prev => prev.filter(token => token.id !== id))
  }

  const copy = (text: string) => {
    navigator.clipboard.writeText(text)
    toastService.success(t('settings.integrations.applePay.copied'))
  }

  const endpoint =
    typeof window === 'undefined'
      ? '/api/ingest/apple-pay'
      : `${window.location.origin}/api/ingest/apple-pay`
  const walletName = (id: string) => wallets.find(w => w.id === id)?.name ?? '—'

  return (
    <div className='bg-card rounded-lg shadow space-y-4'>
      <div className='flex items-center gap-3'>
        <Smartphone className='h-6 w-6 text-foreground' />
        <h2 className='text-xl font-semibold text-foreground'>
          {t('settings.integrations.applePay.title')}
        </h2>
      </div>
      <p className='text-muted-foreground'>
        {t('settings.integrations.applePay.description')}
      </p>

      {tokens.length > 0 && (
        <div className='space-y-2'>
          {tokens.map(token => (
            <div
              key={token.id}
              className='flex items-center justify-between p-3 border border-border rounded-md bg-secondary'
            >
              <div>
                <p className='font-medium text-foreground'>
                  {token.name} → {walletName(token.wallet_id)}
                </p>
                <p className='text-sm text-muted-foreground'>
                  <code>{token.token_prefix}…</code> ·{' '}
                  {token.last_used_at
                    ? t('settings.integrations.applePay.lastUsed', {
                      date: new Date(token.last_used_at).toLocaleString()
                    })
                    : t('settings.integrations.applePay.neverUsed')}
                </p>
              </div>
              <button
                onClick={() => handleRevoke(token.id)}
                className='text-negative hover:text-negative/90'
              >
                {t('settings.integrations.applePay.revoke')}
              </button>
            </div>
          ))}
        </div>
      )}

      {newToken ? (
        <div className='space-y-3 p-4 border border-border rounded-md'>
          <p className='text-sm font-medium text-foreground'>
            {t('settings.integrations.applePay.copyOnce')}
          </p>
          <CopyField value={`Bearer ${newToken}`} onCopy={copy} />
          <ol className='list-decimal pl-5 space-y-1 text-sm text-muted-foreground'>
            <li>{t('settings.integrations.applePay.step1')}</li>
            <li>{t('settings.integrations.applePay.step2')}</li>
            <li>
              {t('settings.integrations.applePay.step3')}
              <CopyField value={endpoint} onCopy={copy} />
            </li>
            <li>{t('settings.integrations.applePay.step4')}</li>
            <li>{t('settings.integrations.applePay.step5')}</li>
            <li>{t('settings.integrations.applePay.step6')}</li>
          </ol>
          <button
            onClick={() => setNewToken(null)}
            className='text-sm text-primary hover:underline'
          >
            {t('settings.integrations.applePay.done')}
          </button>
        </div>
      ) : (
        <form onSubmit={handleCreate} className='space-y-3'>
          <div className='flex flex-col sm:flex-row gap-3'>
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              maxLength={60}
              required
              className='flex-1 p-2 border rounded-md bg-secondary text-foreground'
              placeholder={t('settings.integrations.applePay.deviceName')}
            />
            <div className='flex-1'>
              <Select value={walletId} onValueChange={setWalletId}>
                <SelectTrigger>
                  <SelectValue
                    placeholder={t('settings.integrations.chooseWalletForSync')}
                  />
                </SelectTrigger>
                <SelectContent>
                  {wallets.map(wallet => (
                    <SelectItem key={wallet.id} value={wallet.id}>
                      {wallet.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <button
            type='submit'
            disabled={isCreating || !walletId}
            className='bg-primary text-primary-foreground px-4 py-2 rounded-md hover:bg-primary/90 disabled:opacity-50'
          >
            {t('settings.integrations.applePay.create')}
          </button>
        </form>
      )}
    </div>
  )
}

function CopyField ({
  value,
  onCopy
}: {
  value: string
  onCopy: (value: string) => void
}) {
  return (
    <div className='flex items-center gap-2 mt-1'>
      <code className='flex-1 min-w-0 truncate p-2 rounded-md bg-secondary text-foreground text-xs'>
        {value}
      </code>
      <button
        type='button'
        onClick={() => onCopy(value)}
        className='p-2 rounded-md hover:bg-secondary'
        aria-label='Copy'
      >
        <Copy className='h-4 w-4' />
      </button>
    </div>
  )
}
