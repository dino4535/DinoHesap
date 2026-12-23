import { describe, expect, it } from 'vitest'
import type { PozisyonDurumu } from '../data/netsis'
import { pozisyonSonucu } from './netsisDurum'

type K = NonNullable<PozisyonDurumu['kontrol']>
const p = (kontrol: Partial<K> | null, hesap: PozisyonDurumu['hesap'] = 'COMPLETED'): PozisyonDurumu => ({
  kod: 'P', ad: '', hesap, yenidenKaydet: false, torba: 1, faturaSayisi: 1, tahsilatSayisi: 0,
  kontrol: kontrol && { guncel: true, zaman: '', kullanici: '', kasayaYazilacak: 1, kasaNet: 1, torbaTutuyor: true, sorunlar: [], durumlar: { Hazir: 1 }, alinmayan: 0, ...kontrol },
})
const tur = (...a: Parameters<typeof p>) => pozisyonSonucu(p(...a)).tur

describe('pozisyonSonucu', () => {
  it('kontrol edilmemiş ya da eskimiş sonuç hazır sayılmaz', () => {
    expect([tur(null), tur({ guncel: false })]).toEqual(['yok', 'eski'])
  })
  it('hata ve torba farkı hesap açıkken de görünür', () => {
    expect([tur({ durumlar: { Hata: 1, Hazir: 5 } }, 'DRAFT'), tur({ torbaTutuyor: false }, 'DRAFT')]).toEqual(['sorun', 'sorun'])
  })
  it('hesabı kapanmayan pozisyon hazır olmaz', () => {
    expect([tur({}, 'DRAFT'), tur({}, null)]).toEqual(['bekliyor', 'bekliyor'])
  })
  it('kapanan pozisyon', () => {
    expect([tur({}), tur({ durumlar: { Uyari: 2 } }), tur({ durumlar: { Aktarilmis: 3, Haric: 1 } })]).toEqual(['hazir', 'uyari', 'aktarilmis'])
  })
})
