'use client'

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { XlsxImportForm } from './XlsxImportForm'
import { StatementImportForm } from './StatementImportForm'
import { useTranslation } from 'react-i18next'

interface XlsxImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function XlsxImportDialog ({
  open,
  onOpenChange
}: XlsxImportDialogProps) {
  const { t } = useTranslation('common')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-[600px] max-h-[90vh] overflow-y-auto'>
        <DialogHeader>
          <DialogTitle>{t('xlsxImport.title')}</DialogTitle>
        </DialogHeader>
        <Tabs defaultValue='xlsx'>
          <TabsList className='grid grid-cols-2'>
            <TabsTrigger value='xlsx'>{t('statementImport.tabXlsx')}</TabsTrigger>
            <TabsTrigger value='erste'>{t('statementImport.tabErste')}</TabsTrigger>
          </TabsList>
          <TabsContent value='xlsx'>
            <XlsxImportForm
              onSuccess={() => onOpenChange(false)}
              onCancel={() => onOpenChange(false)}
            />
          </TabsContent>
          <TabsContent value='erste'>
            <StatementImportForm
              onSuccess={() => onOpenChange(false)}
              onCancel={() => onOpenChange(false)}
            />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
