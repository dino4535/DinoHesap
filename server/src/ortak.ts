import type mssql from 'mssql'

/** Havuz ya da açık işlem; ikisinde de sorgu çalıştırılabilir. */
export type Db = Pick<mssql.ConnectionPool | mssql.Transaction, 'request'>

export const toStringOrUndef = (v: unknown) => (typeof v === 'string' ? v : undefined)
export const toNumberOrUndef = (v: unknown) => (typeof v === 'number' ? v : undefined)

export function toNumberFlexible(v: unknown) {
  const n = toNumberOrUndef(v)
  if (typeof n === 'number') return n
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  if (!s) return undefined

  // Normalize localized values like "1.234,56", "1,234.56", "1 234,56", "₺1.234,56"
  const normalized = s
    .replace(/[\s\u00A0\u202F]/g, '')
    .replace(/[^\d,.\-+]/g, '')
  if (!normalized) return undefined

  const lastComma = normalized.lastIndexOf(',')
  const lastDot = normalized.lastIndexOf('.')
  let canonical = normalized
  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) {
      canonical = normalized.replaceAll('.', '').replace(',', '.')
    } else {
      canonical = normalized.replaceAll(',', '')
    }
  } else if (lastComma >= 0) {
    canonical = normalized.replaceAll('.', '').replace(',', '.')
  } else if (lastDot >= 0) {
    const dotCount = (normalized.match(/\./g) ?? []).length
    canonical = dotCount > 1 ? normalized.replaceAll('.', '') : normalized
  }

  const parsed = Number(canonical)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function safeDate(value?: string) {
  if (!value) return null
  // Dosyadaki saatler saat dilimi taşımaz; sunucunun saat diliminden etkilenmesin.
  const d = new Date(/^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(value) ? `${value}Z` : value)
  if (Number.isNaN(d.getTime())) return null
  const y = d.getUTCFullYear()
  if (y < 1 || y > 9999) return null
  return d
}

export function chunk<T>(items: T[], size: number) {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
