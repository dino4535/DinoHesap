import { expect, it } from 'vitest'
import { gunlereAyir } from './yuklemeler'

it('yüklemeler gün ve depoya göre toplanır, en yeni gün üsttedir', () => {
  const f = (fileName: string, fileDate?: string, depotCode?: string) => ({ fileName, fileDate, depotCode }) as Parameters<typeof gunlereAyir>[0][number]
  const g = gunlereAyir([f('a', '2026-12-20', 'DIST2K'), f('b', '2026-12-21', 'DIST2K'), f('c', '2026-12-20', 'DIST2K'), f('', '2026-12-22', 'DIST2K'), f('d', '2026-12-21', 'DIST28')])
  expect(g.map((x) => [x.tarih, x.depo, x.dosyalar.map((y) => y.fileName)])).toEqual([
    ['2026-12-21', 'DIST28', ['d']],
    ['2026-12-21', 'DIST2K', ['b']],
    ['2026-12-20', 'DIST2K', ['a', 'c']],
  ])
})
