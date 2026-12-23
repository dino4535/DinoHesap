import { describe, expect, it } from 'vitest'
import { nextOpenPosition, positionQueueStatus, summarizeQueue, type QueuePosition } from './workQueue'

const LIMIT = 1

describe('positionQueueStatus', () => {
  it('kaydı olmayan pozisyon bekliyor', () => {
    expect(positionQueueStatus({ code: 'A' }, LIMIT)).toBe('pending')
  })
  it('limit içindeki taslak yarım kaldı', () => {
    expect(positionQueueStatus({ code: 'A', mutabakatStatus: 'DRAFT', mutabakatDiff: -0.5 }, LIMIT)).toBe('draft')
  })
  it('limit dışındaki taslak fark var', () => {
    expect(positionQueueStatus({ code: 'A', mutabakatStatus: 'DRAFT', mutabakatDiff: -12.3 }, LIMIT)).toBe('diff')
  })
  it('tamamlanan pozisyon tamamlandı', () => {
    expect(positionQueueStatus({ code: 'A', mutabakatStatus: 'COMPLETED', mutabakatDiff: 0 }, LIMIT)).toBe('completed')
  })
})

describe('summarizeQueue', () => {
  it('durumları sayar ve yüzdeyi hesaplar', () => {
    const list: QueuePosition[] = [
      { code: 'A', mutabakatStatus: 'COMPLETED' },
      { code: 'B', mutabakatStatus: 'DRAFT', mutabakatDiff: 50 },
      { code: 'C' },
      { code: 'D', mutabakatStatus: 'COMPLETED' },
    ]
    expect(summarizeQueue(list, LIMIT)).toEqual({
      counts: { onay: 0, pending: 1, draft: 0, diff: 1, completed: 2 },
      total: 4,
      completed: 2,
      percent: 50,
    })
  })
  it('boş listede yüzde sıfır', () => {
    expect(summarizeQueue([], LIMIT).percent).toBe(0)
  })
})

describe('nextOpenPosition', () => {
  const list: QueuePosition[] = [
    { code: 'A', mutabakatStatus: 'COMPLETED' },
    { code: 'B' },
    { code: 'C', mutabakatStatus: 'COMPLETED' },
    { code: 'D', mutabakatStatus: 'DRAFT' },
  ]
  it('sıradaki tamamlanmamış pozisyonu verir', () => {
    expect(nextOpenPosition(list, 'B')).toBe('D')
  })
  it('sona gelince baştan arar', () => {
    expect(nextOpenPosition(list, 'D')).toBe('B')
  })
  it('seçim yoksa ilk açık pozisyonu verir', () => {
    expect(nextOpenPosition(list, null)).toBe('B')
  })
  it('hepsi tamamlandıysa null', () => {
    expect(nextOpenPosition([{ code: 'A', mutabakatStatus: 'COMPLETED' }], 'A')).toBeNull()
  })
})

describe('onaya gönderilen hesap', () => {
  const l: QueuePosition[] = [{ code: 'A', mutabakatStatus: 'COMPLETED' }, { code: 'B', mutabakatStatus: 'DRAFT', mutabakatDiff: 0, onayBekliyor: true }, { code: 'C' }]
  it('kendi durumuyla sayılır, kapanınca tamamlandı olur', () => {
    expect(summarizeQueue(l, LIMIT).counts).toEqual({ onay: 1, pending: 1, draft: 0, diff: 0, completed: 1 })
    expect(positionQueueStatus({ ...l[1], mutabakatStatus: 'COMPLETED' }, LIMIT)).toBe('completed')
  })
  it('muhasebe için sıradaki iştir, temsilci için değildir', () => {
    expect([nextOpenPosition(l, 'A'), nextOpenPosition(l, 'A', true)]).toEqual(['B', 'C'])
  })
})
