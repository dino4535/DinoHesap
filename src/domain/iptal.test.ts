import { describe, expect, it } from 'vitest'
import type { ElogoKaydi, IptalFatura } from '../data/iptal'
import { aralikHatasi, depoOzeti, durumSayilari, elogoSonucu, alicidaGecerli, durumuUyan, tamamNedeni, varsayilanAralik } from './iptal'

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

it('elle durum eklenen, alıcının reddettiği ve e-Logo\'da iptal edilen tamamlanır; kalanı bekler', () => {
  const d = (kod?: 'IADE_KESILDI' | 'GIB_IPTAL') => ({ durum: kod ? { kod, ekleyen: '', zaman: '' } : null }) as IptalFatura
  const e = (x: object) => ({ durum: null, elogo: { bulundu: true, yanit: 0, iptal: false, neden: null, ...x } }) as IptalFatura
  const l = [d(), d('IADE_KESILDI'), e({ yanit: 1 }), d('GIB_IPTAL'), e({ yanit: 2 }), e({ iptal: true, neden: 3 }), e({})]
  expect(l.map(tamamNedeni)).toEqual(['', 'Faturaya iade kesildi', '', 'GİB üzerinden iptal edildi', 'Alıcı reddetti', "GİB Portal'dan iptal edildi", ''])
  expect(durumSayilari(l)).toEqual({ '': 7, BEKLIYOR: 3, TAMAMLANDI: 4, IADE_KESILDI: 1, GIB_IPTAL: 1 })
  expect(durumuUyan(l, 'BEKLIYOR')).toEqual([l[0], l[2], l[6]])
  expect(durumuUyan(l, 'GIB_IPTAL')).toEqual([l[3]])
  expect(durumuUyan(l, '')).toEqual(l)
})
it('e-Logo sonucu alıcının yanıtını gösterir: red beklenen, kabul sorunlu', () => {
  const e = (x: Partial<ElogoKaydi> = {}): ElogoKaydi => ({ bulundu: true, yanit: 0, ulasmadi: false, durumAciklama: '', iptal: false, neden: null, aciklama: '', gun: '', zaman: '', ...x })
  expect(elogoSonucu(null)).toEqual({ tur: '', metin: 'Sorgulanmadı' })
  // Eski sorgunun kaydında yanıt yoktur
  expect(elogoSonucu(e({ bulundu: null, yanit: null }))).toEqual({ tur: '', metin: 'Sorgulanmadı' })
  expect(([0, 1, 2, 3, 4, null] as const).map((yanit) => elogoSonucu(e({ yanit })))).toEqual([
    { tur: 'uyari', metin: 'Yanıt yok' },
    { tur: 'sorun', metin: 'Kabul edildi' },
    { tur: 'aktarilmis', metin: 'Reddedildi' },
    { tur: 'sorun', metin: 'Otomatik kabul (8 gün geçti)' },
    { tur: 'uyari', metin: 'İade edilmiş ya da temel fatura' },
    { tur: 'uyari', metin: 'Yanıt öğrenilemedi' },
  ])
  expect(elogoSonucu(e({ bulundu: false, yanit: null })).metin).toBe("e-Logo'da yok")
  expect(elogoSonucu(e({ ulasmadi: true })).metin).toBe('Alıcıya ulaşmadı')
  expect(elogoSonucu(e({ iptal: true, neden: 3, yanit: 1 }))).toEqual({ tur: 'aktarilmis', metin: "GİB Portal'dan iptal edildi" })
  expect(elogoSonucu(e({ iptal: true })).metin).toBe('İptal edildi')
  const f2 = (x: Partial<IptalFatura>) => ({ durum: null, elogo: null, ...x }) as IptalFatura
  // Elle durumu eklenmiş fatura artık uyarı konusu değildir
  const kabul = e({ yanit: 1 })
  const l = [f2({}), f2({ elogo: kabul }), f2({ elogo: e({ yanit: 2 }) }), f2({ elogo: e() }), f2({ elogo: kabul, durum: { kod: 'IADE_KESILDI', ekleyen: '', zaman: '' } })]
  expect(alicidaGecerli(l)).toEqual([l[1]])
})
it('depoOzeti her şubeyi ayrı toplar, kuruşu yuvarlar', () => {
  expect(depoOzeti([f('DIST2F', 5), f('DIST2K', 0.1), f('DIST2K', 0.2)])).toEqual([
    { depo: 'DIST2K', adet: 2, toplam: 0.3 },
    { depo: 'DIST2F', adet: 1, toplam: 5 },
  ])
  expect(depoOzeti([])).toEqual([])
})
