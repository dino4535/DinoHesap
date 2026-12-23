// Pozisyon listesini günlük iş kuyruğu olarak ele alan saf yardımcılar.

export type QueueStatus = 'onay' | 'pending' | 'draft' | 'diff' | 'completed'

export interface QueuePosition {
  code: string
  mutabakatStatus?: 'DRAFT' | 'COMPLETED' | null
  mutabakatDiff?: number | null
  onayBekliyor?: boolean
}

export const QUEUE_STATUS_LABEL: Record<QueueStatus, string> = {
  onay: 'Onay bekliyor',
  pending: 'Bekliyor',
  draft: 'Yarım kaldı',
  diff: 'Fark var',
  completed: 'Tamamlandı',
}

export const QUEUE_STATUS_ORDER: QueueStatus[] = ['onay', 'pending', 'draft', 'diff', 'completed']

export function positionQueueStatus(p: QueuePosition, diffLimitTl: number): QueueStatus {
  if (p.mutabakatStatus === 'COMPLETED') return 'completed'
  if (p.onayBekliyor) return 'onay'
  if (p.mutabakatStatus === 'DRAFT') {
    const diff = Math.abs(Number(p.mutabakatDiff) || 0)
    return diff > diffLimitTl + 1e-9 ? 'diff' : 'draft'
  }
  return 'pending'
}

export function summarizeQueue(positions: QueuePosition[], diffLimitTl: number) {
  const counts: Record<QueueStatus, number> = { onay: 0, pending: 0, draft: 0, diff: 0, completed: 0 }
  for (const p of positions) counts[positionQueueStatus(p, diffLimitTl)] += 1
  const total = positions.length
  return { counts, total, completed: counts.completed, percent: total > 0 ? Math.round((counts.completed / total) * 100) : 0 }
}

/**
 * Listede `currentCode`'dan sonra gelen ilk tamamlanmamış pozisyon (sona gelinirse baştan aranır).
 * Hepsi tamamlandıysa null. Temsilci için onaya gönderdikleri de atlanır.
 */
export function nextOpenPosition(positions: QueuePosition[], currentCode: string | null, onaydakiniAtla = false): string | null {
  const n = positions.length
  if (n === 0) return null
  const start = currentCode ? positions.findIndex((p) => p.code === currentCode) : -1
  for (let i = 1; i <= n; i++) {
    const p = positions[(start + i + n) % n]
    if (p.code !== currentCode && p.mutabakatStatus !== 'COMPLETED' && !(onaydakiniAtla && p.onayBekliyor)) return p.code
  }
  return null
}
