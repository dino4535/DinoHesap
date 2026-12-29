import { describe, expect, it } from 'vitest'
import type { IptalFatura } from '../data/iptal'
import { aralikHatasi, depoOzeti, durumSayilari, elogoSonucu, iptalKaydiOlmayan, durumuUyan, varsayilanAralik } from './iptal'

const f = (depo: string, toplam: number) => ({ depo, toplam }) as IptalFatura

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

it('durumlar sayılır ve süzülür; durumu olmayan ayrı görünür', () => {
  const d = (kod?: 'IADE_KESILDI' | 'GIB_IPTAL') => ({ durum: kod ? { kod, ekleyen: '', zaman: '' } : null }) as IptalFatura
  const l = [d(), d('IADE_KESILDI'), d(), d('GIB_IPTAL')]
  expect(durumSayilari(l)).toEqual({ '': 4, YOK: 2, IADE_KESILDI: 1, GIB_IPTAL: 1 })
  expect(durumuUyan(l, 'YOK')).toEqual([l[0], l[2]])
  expect(durumuUyan(l, 'GIB_IPTAL')).toEqual([l[3]])
  expect(durumuUyan(l, '')).toEqual(l)
})
it('e-Logo sonucu: sorgulanmayan ile iptal kaydı olmayan karışmaz', () => {
  const e = (iptal: boolean, neden: 1 | 2 | 3 | null = null) => ({ iptal, neden, aciklama: '', gun: '', zaman: '' })
  expect(elogoSonucu(null)).toEqual({ tur: '', metin: 'Sorgulanmadı' })
  expect(elogoSonucu(e(false))).toEqual({ tur: 'sorun', metin: 'İptal kaydı yok' })
  expect(elogoSonucu(e(true, 3))).toEqual({ tur: 'aktarilmis', metin: "GİB Portal'dan iptal edildi" })
  expect(elogoSonucu(e(true)).metin).toBe('İptal edildi')
  const f2 = (x: Partial<IptalFatura>) => ({ durum: null, elogo: null, ...x }) as IptalFatura
  // Elle durumu eklenmiş fatura artık uyarı konusu değildir
  const l = [f2({}), f2({ elogo: e(false) }), f2({ elogo: e(true, 1) }), f2({ elogo: e(false), durum: { kod: 'IADE_KESILDI', ekleyen: '', zaman: '' } })]
  expect(iptalKaydiOlmayan(l)).toEqual([l[1]])
})
it('depoOzeti her şubeyi ayrı toplar, kuruşu yuvarlar', () => {
  expect(depoOzeti([f('DIST2F', 5), f('DIST2K', 0.1), f('DIST2K', 0.2)])).toEqual([
    { depo: 'DIST2K', adet: 2, toplam: 0.3 },
    { depo: 'DIST2F', adet: 1, toplam: 5 },
  ])
  expect(depoOzeti([])).toEqual([])
})
