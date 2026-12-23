import { describe, expect, it } from 'vitest'
import type { IptalFatura } from '../data/iptal'
import { aralikHatasi, turOzeti, varsayilanAralik } from './iptal'

const f = (tur: IptalFatura['tur'], toplam: number) => ({ tur, toplam }) as IptalFatura

describe('varsayilanAralik', () => {
  it('seçili günün ay başından o güne kadar', () => {
    expect(varsayilanAralik('2026-12-21', '2027-02-05')).toEqual({ bas: '2026-12-01', bit: '2026-12-21' })
  })
  it('gün seçili değilse içinde bulunulan ay', () => {
    expect(varsayilanAralik('', '2027-02-05')).toEqual({ bas: '2027-02-01', bit: '2027-02-05' })
  })
})

describe('aralikHatasi', () => {
  it('sunucunun kuralıyla aynıdır', () => {
    expect(aralikHatasi('2026-12-01', '2026-12-01')).toBe('')
    expect(aralikHatasi('2028-01-01', '2028-12-31')).toBe('')
    expect(aralikHatasi('2028-01-01', '2029-01-01')).toContain('366')
    expect(aralikHatasi('2026-12-02', '2026-12-01')).toContain('sonra')
    expect(aralikHatasi('', '2026-12-01')).toContain('seçin')
    expect(aralikHatasi('0202-12-01', '0202-12-02')).toContain('seçin')
  })
})

it('turOzeti her türü sayar, kuruşu yuvarlar', () => {
  expect(turOzeti([f('E_FATURA', 0.1), f('E_FATURA', 0.2), f('BELIRSIZ', 5)])).toEqual({
    E_FATURA: { adet: 2, toplam: 0.3 },
    E_ARSIV: { adet: 0, toplam: 0 },
    BELIRSIZ: { adet: 1, toplam: 5 },
    HEPSI: { adet: 3, toplam: 5.3 },
  })
})
