import { describe, expect, it } from 'vitest'
import type { NetsisAyar, PozisyonDurumu } from '../data/netsis'
import { aktarilabilir, aktarimOzeti, aranan, ayarDegisti, belgeDokumu, eksikAlanlar, kasaOzeti, pozisyonGruplari, geriAlinabilir, pozisyonSonucu, suruyorMu } from './netsisDurum'

type K = NonNullable<PozisyonDurumu['kontrol']>
const p = (kontrol: Partial<K> | null, hesap: PozisyonDurumu['hesap'] = 'COMPLETED'): PozisyonDurumu => ({
  kod: 'P', ad: '', hesap, yenidenKaydet: false, torba: 1, faturaSayisi: 1, tahsilatSayisi: 0,
  kontrol: kontrol && { guncel: true, zaman: '', kullanici: '', kasayaYazilacak: 1, kasaNet: 1, torbaTutuyor: true, sorunlar: [], durumlar: { Hazir: 1 }, alinmayan: 0, turler: {}, ...kontrol },
})
const tur = (...a: Parameters<typeof p>) => pozisyonSonucu(p(...a)).tur

describe('pozisyonSonucu', () => {
  it('kontrol edilmemiş ya da eskimiş sonuç hazır sayılmaz', () => {
    expect([tur(null), tur({ guncel: false })]).toEqual(['yok', 'eski'])
  })
  it('kapanan hesapta eksik olanın onay değil Netsis kontrolü olduğu söylenir', () => {
    expect(pozisyonSonucu(p(null))).toMatchObject({ metin: 'Netsis kontrolü yapılmadı', ayrinti: expect.stringContaining('Hesap kapandı') })
    expect(pozisyonSonucu(p(null, 'DRAFT')).ayrinti).toBeUndefined()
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

describe('sayfa özeti', () => {
  it('belgeler tür ve gruba göre toplanır; kontrol edilmemiş pozisyon atlanır', () => {
    const d = belgeDokumu([
      p({ turler: { fatura: { Hazir: { adet: 2, tutar: 200.1, kasa: 100 } }, tahsilat: { Hazir: { adet: 1, tutar: 50, kasa: 50 }, Haric: { adet: 1, tutar: 70, kasa: 0 }, Iptal: { adet: 1, tutar: 5, kasa: 0 } } } }),
      p({ turler: { fatura: { Hazir: { adet: 1, tutar: 0.2, kasa: 0 }, Hata: { adet: 1, tutar: 10, kasa: 0 } } } }),
      p(null),
    ])
    expect(d.satirlar[0]).toMatchObject({ tur: 'fatura', toplam: { adet: 4, tutar: 210.3, kasa: 100 }, gruplar: { yazilacak: { adet: 3, tutar: 200.3 }, sorunlu: { adet: 1 } } })
    expect(d.gruplar.yazilmaz).toEqual({ adet: 2, tutar: 75, kasa: 0 })
    expect(d.toplam.adet).toBe(7)
  })
  it('kasa yalnızca torbası girilmiş ve kontrolü güncel pozisyonlarda karşılaştırılır', () => {
    const x = { ...p({ kasayaYazilacak: 150, kasaNet: 140 }), torba: 150 }
    expect(kasaOzeti([x, { ...p({ kasayaYazilacak: 90, kasaNet: 90 }), torba: 100 }, { ...x, torba: null }, { ...x, ...p({ guncel: false }) }, { ...x, yenidenKaydet: true }])).toEqual({ torba: 250, kasa: 240, fark: -10, temsilci: -10, net: 230, dahil: 2, haric: 3 })
  })
  it('hatalı belgesi olan pozisyon hem sorunlu hem aktarılabilir listesindedir', () => {
    expect(pozisyonGruplari(p({ durumlar: { Hazir: 2, Hata: 1 } }))).toEqual(['aktarilabilir', 'sorunlu'])
    expect(pozisyonGruplari(p(null))).toEqual(['bekleyen'])
  })
  it('arama Türkçe büyük-küçük harfe takılmaz', () => {
    expect([aranan('şirin', 'ŞİRİN BÜFE'), aranan('ılıca', null, 'ILICA'), aranan('x', 'abc'), aranan(' ', 'abc')]).toEqual([true, true, false, true])
  })
})

describe('ayarlar', () => {
  const sube = { sube: 4, kasa: 'GAZ01', kasaSubesi: 0, depo: 0, proje: '1', satisHesabi: '600', kdvHesabi: '391', ozelMatrahHesabi: '392', cariHesapOneki: '120' }
  const ayar: NetsisAyar = { sirket: 'TEST2026', depolar: { DIST2K: sube }, odemeKodlari: {} }
  it('aynı değer değişiklik sayılmaz', () => {
    expect(ayarDegisti(ayar, { ...ayar, otomatikAktar: false, odemeKodlari: { Nakit: '' }, depolar: { DIST2K: { ...sube, sube: '4' as never } } })).toBe(false)
    expect(ayarDegisti(ayar, { ...ayar, depolar: { DIST2K: { ...sube, kasa: 'GAZ02' } } })).toBe(true)
  })
  it('zorunlu alanlar', () => {
    expect([eksikAlanlar(sube), eksikAlanlar({ ...sube, sube: '' as never, kasa: ' ' }), eksikAlanlar(undefined).length]).toEqual([[], ['sube', 'kasa'], 5])
  })
})
