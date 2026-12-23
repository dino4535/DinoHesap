import { describe, expect, it } from 'vitest'
import type { PozisyonDurumu } from '../data/netsis'
import { aktarilabilir, aktarimOzeti, geriAlinabilir, pozisyonSonucu, suruyorMu } from './netsisDurum'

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

describe('aktarım durumu', () => {
  const a = (x: Partial<NonNullable<PozisyonDurumu['aktarim']>>) => ({ ...p({}), aktarim: { tur: 'AKTAR', durum: 'TAMAM', sirket: 'T', zaman: '', kullanici: '', mesaj: null, toplam: 5, islenen: 5, yazilan: 5, kayitli: 0, atlanan: 0, basarisiz: 0, belirsiz: 0, ...x } }) as PozisyonDurumu
  it('süren iş ilerlemesiyle görünür ve yeniden başlatılamaz', () => {
    const s = a({ durum: 'SURUYOR', islenen: 2 })
    expect(pozisyonSonucu(s).metin).toBe('Aktarılıyor 2/5')
    expect([aktarilabilir(s), geriAlinabilir(s)]).toEqual([false, false])
  })
  it('eksik aktarımda önce yazılamayan belge söylenir', () => {
    expect(pozisyonSonucu(a({ durum: 'EKSIK', yazilan: 3, basarisiz: 1, atlanan: 1 }))).toEqual({ tur: 'sorun', metin: '1 belge yazılamadı', ayrinti: '3 belge yazıldı, 1 uyarılı belge bekliyor' })
    expect(pozisyonSonucu(a({ durum: 'EKSIK', yazilan: 3, atlanan: 2 }))).toMatchObject({ tur: 'uyari', metin: '2 uyarılı belge bekliyor' })
  })
  it('yarıda kalan geri almada yeniden aktarma önerilmez', () => {
    expect(pozisyonSonucu(a({ tur: 'GERIAL', durum: 'YARIDA' }))).toMatchObject({ metin: 'Geri alma yarıda kaldı', ayrinti: expect.not.stringContaining('aktarın') })
  })
  it('yazılmış olabilecek belge "yazılamadı" diye gösterilmez ve yeniden denenebilir', () => {
    const s = { ...a({ durum: 'EKSIK', yazilan: 1, belirsiz: 1 }), kontrol: { ...p({}).kontrol!, durumlar: { Aktarilmis: 2 } } }
    expect(pozisyonSonucu(s)).toMatchObject({ metin: '1 belge yazılmış olabilir', ayrinti: expect.stringContaining('elle girmeyin') })
    expect(aktarilabilir(s)).toBe(true)
    expect(aktarilabilir({ ...s, aktarim: { ...s.aktarim!, durum: 'YARIDA', belirsiz: 0 } })).toBe(true)
  })
  it('belgelerini başka program yazmış pozisyon yeniden açılınca "Aktarıldı" kalmaz', () => {
    expect(pozisyonSonucu({ ...a({ yazilan: 0, kayitli: 5 }), hesap: 'DRAFT' }).tur).toBe('bekliyor')
    expect(pozisyonSonucu(a({ yazilan: 0, kayitli: 5 })).tur).toBe('aktarilmis')
  })
  it('öteki şirkette süren iş de beklenir', () => {
    expect(suruyorMu({ ...p({}), digerSirketler: [{ sirket: 'X', canli: true, sayi: 1, suruyor: true }] } as PozisyonDurumu)).toBe(true)
  })
  it('geri alınan pozisyon yeniden kontrol durumuna döner', () => {
    expect(pozisyonSonucu(a({ tur: 'GERIAL', durum: 'GERIALINDI', yazilan: 0 })).tur).toBe('hazir')
  })
  it('hesabı kapanmayan, torbası tutmayan ya da kontrolü eski pozisyon aktarılamaz', () => {
    expect([p({}), p({}, 'DRAFT'), p({ torbaTutuyor: false }), p({ guncel: false }), p(null), p({ durumlar: { Aktarilmis: 3 } }), p({ durumlar: { Hata: 1, Hazir: 2 } })].map(aktarilabilir)).toEqual([true, false, false, false, false, false, true])
  })
  it('onay toplamları', () => {
    expect(aktarimOzeti([p({ durumlar: { Hazir: 2, Uyari: 1 }, kasaNet: 10.1 }), p({ durumlar: { Hazir: 1, Hata: 1 }, kasaNet: 0.2 })])).toEqual({ pozisyon: 2, hazir: 3, uyari: 1, hata: 1, kayitli: 0, kasaNet: 10.3 })
  })
})
