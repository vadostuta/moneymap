import { createHash, randomBytes } from 'node:crypto'

// Personal access tokens for /api/ingest/*. Server-only (node:crypto).
// Only the sha256 is stored; the prefix is kept so the settings page can show
// which token is which.

export function generateToken () {
  const token = `mm_${randomBytes(24).toString('base64url')}`
  return { token, hash: hashToken(token), prefix: token.slice(0, 8) }
}

export function hashToken (token: string) {
  return createHash('sha256').update(token).digest('hex')
}
