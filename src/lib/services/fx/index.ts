import { supabase } from '@/lib/supabase/client'
import { createFxService } from './rates'

export type { ResolvedRate } from './types'

export const fxService = createFxService(supabase)
