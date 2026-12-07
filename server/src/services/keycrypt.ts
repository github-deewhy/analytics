import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { config } from '../config.js'

function secretKey(): Buffer {
  const s = config.keyEncryptionSecret
  if (s.length < 16) throw new Error('KEY_ENCRYPTION_SECRET must be set (at least 16 characters)')
  return createHash('sha256').update(`analytics-api-keys\0${s}`).digest()
}

/** AES-256-GCM. Output: base64(iv | tag | ciphertext). */
export function encryptKey(plain: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', secretKey(), iv)
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')
}

export function decryptKey(enc: string): string {
  const b = Buffer.from(enc, 'base64')
  const d = createDecipheriv('aes-256-gcm', secretKey(), b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}

export function assertKeySecret() {
  secretKey()
}
