import { describe, expect, it } from 'vitest'
import type { KasaGunu, LoomisGonderimi, NakitSatiri } from '../data/nakit'
import { formatMoney } from './format'
import { aralikHatasi, bugun, depoListesi, depolaraAyir, durumSayilari, farkAciklamasi, gecerliSecim, gonderimHatasi, gonderimOzeti, gunEkle, gunlereAyir, hareketliMi, loomisOzeti, netsisAcilisi, nakitDurumu, nakitSuz, nakitToplami, satirAnahtari, secimDeposu, secimiDegistir, topluSecim, tutarCoz, tutarMetni, varsayilanAralik, yeniGonderim } from './nakit'

const s = (x: Partial<NakitSatiri> = {}): NakitSatiri => ({ tarih: '2026-12-21', depo: 'DIST2F', pozisyon: 'M01', temsilci: 'Ayşe Demir', nakit: 100, banka: 0, loomis: null, ...x })
const giden = { id: 1, tarih: '2026-12-22', fisNo: '77' }

describe('tarihler', () => {
  it('varsayılan aralık seçili günden bir hafta önce başlar, bugün biter; çok eski gün kendi haftasını gösterir', () => {
    expect(varsayilanAralik('2026-12-21', '2026-12-24')).toEqual({ bas: '2026-12-15', bit: '2026-12-24' })
    expect(varsayilanAralik('2026-06-10', '2026-12-24')).toEqual({ bas: '2026-06-04', bit: '2026-06-10' })
    expect(varsayilanAralik('', '2027-01-03')).toEqual({ bas: '2026-12-28', bit: '2027-01-03' })
  })
  it('bugün İstanbul saatine göredir', () => {
    expect(bugun(new Date('2026-12-23T21:30:00Z'))).toBe('2026-12-24')
    expect(bugun(new Date('2026-12-23T20:59:00Z'))).toBe('2026-12-23')
  })
  it('gün eklerken ay ve yıl atlar', () => {
    expect([gunEkle('2026-12-31', 1), gunEkle('2027-03-01', -1)]).toEqual(['2027-01-01', '2027-02-28'])
  })
  it('sunucunun kabul etmeyeceği aralık sorulmaz', () => {
    expect(aralikHatasi('2026-12-01', '2026-12-01')).toBe('')
    expect(aralikHatasi('2026-10-01', '2026-12-31')).toBe('')
    expect(aralikHatasi('2026-09-30', '2026-12-31')).toContain('92')
    expect(aralikHatasi('2026-12-02', '2026-12-01')).toContain('sonra')
    expect(aralikHatasi('', '2026-12-01')).toContain('seçin')
  })
})

it('depo listesi yüklenen dosyalardan gelir; seçili depo eksik kalmaz, dosya yoksa bilinen depolar', () => {
  expect(depoListesi([{ depotCode: 'DIST2F' }, { depotCode: ' DIST2K ' }, { depotCode: 'DIST2F' }, {}], '')).toEqual(['DIST2K', 'DIST2F'])
  expect(depoListesi([{ depotCode: 'DIST2F' }], 'DIST28')).toEqual(['DIST2F', 'DIST28'])
  expect(depoListesi([], '')).toHaveLength(3)
})

describe('günlük nakit', () => {
  it('nakdi bilinmeyen hesap sıfır sayılmaz', () => {
    expect([s(), s({ loomis: giden }), s({ nakit: null }), s({ nakit: 0 }), s({ nakit: -5 })].map(nakitDurumu)).toEqual(['depoda', 'gonderildi', 'kapanmadi', 'yok', 'yok'])
  })
  it('toplam kuruş kaybetmez; depoda ile gönderilenin toplamı nakittir', () => {
    const t = nakitToplami([s({ nakit: 0.1 }), s({ nakit: 0.2 }), s({ nakit: 50, loomis: giden, banka: 5.05 }), s({ nakit: null })])
    expect(t).toEqual({ hesap: 4, nakit: 50.3, depoda: 0.3, gonderilen: 50, banka: 5.05, kapanmayan: 1 })
  })
  it('en yeni gün üstte; aynı günün depoları ayrı bölüm, tutarları birbirine karışmaz', () => {
    const g = gunlereAyir([s({ pozisyon: 'M10' }), s({ pozisyon: 'M2' }), s({ tarih: '2026-12-22' }), s({ depo: 'DIST2K', pozisyon: 'Z' })])
    expect(g.map((x) => [x.tarih, x.depo, x.satirlar.map((y) => y.pozisyon)])).toEqual([['2026-12-22', 'DIST2F', ['M01']], ['2026-12-21', 'DIST2K', ['Z']], ['2026-12-21', 'DIST2F', ['M2', 'M10']]])
    expect(new Set(g.map((x) => x.anahtar)).size).toBe(3)
  })
  it('depolara ayrılınca her deponun yalnızca kendi kayıtları toplanır', () => {
    const l = depolaraAyir([s({ nakit: 5 }), s({ depo: 'DIST2K', nakit: 70 }), s({ nakit: 6, tarih: '2026-12-22' })])
    expect(l.map((x) => [x.depo, nakitToplami(x.kayitlar).nakit])).toEqual([['DIST2K', 70], ['DIST2F', 11]])
    expect(depolaraAyir([])).toEqual([])
  })
  it('durum ve temsilci adıyla süzülür; sayılar aramaya uyar', () => {
    const l = [s(), s({ pozisyon: 'M02', temsilci: 'Işıl Kaya', loomis: giden }), s({ pozisyon: 'M03', nakit: null }), s({ pozisyon: 'M04', nakit: 0 })]
    expect(nakitSuz(l, 'hepsi', 'IŞIL').map((x) => x.pozisyon)).toEqual(['M02'])
    expect(nakitSuz(l, 'depoda', '').map((x) => x.pozisyon)).toEqual(['M01'])
    expect(nakitSuz(l, 'kapanmayan', 'm0').map((x) => x.pozisyon)).toEqual(['M03'])
    expect(durumSayilari(l, '')).toEqual({ hepsi: 4, depoda: 1, gonderilen: 1, kapanmayan: 1 })
    expect(durumSayilari(l, 'ayşe')).toEqual({ hepsi: 3, depoda: 1, gonderilen: 0, kapanmayan: 1 })
  })
})

describe('seçim', () => {
  const a = s()
  const b = s({ pozisyon: 'M02' })
  const izmir = s({ depo: 'DIST2K', pozisyon: 'I01' })
  const anahtarlar = (...l: NakitSatiri[]) => new Set(l.map(satirAnahtari))

  it('aynı pozisyonun iki günü ayrı seçilir', () => {
    expect(satirAnahtari(a)).not.toBe(satirAnahtari(s({ tarih: '2026-12-20' })))
    expect(secimiDegistir(anahtarlar(a), [b], true)).toEqual(anahtarlar(a, b))
    expect(secimiDegistir(anahtarlar(a, b), [b], false)).toEqual(anahtarlar(a))
  })
  it('liste yenilenince gönderilmiş ya da yeniden açılmış hesap seçimden düşer', () => {
    expect(gecerliSecim([s({ loomis: giden }), s({ pozisyon: 'M02', nakit: null }), izmir], anahtarlar(a, b, izmir))).toEqual([izmir])
  })
  it('birden çok depo varken toplu seçim yapılmaz, ilk seçimden sonra o depoyla sınırlanır', () => {
    expect(topluSecim([a, b, izmir], new Set(), '')).toEqual({ satirlar: [], cokDepo: true, durum: 'bos' })
    expect(secimDeposu([izmir])).toBe('DIST2K')
    expect(secimDeposu([])).toBe('')
    expect(topluSecim([a, b, izmir], anahtarlar(a), 'DIST2F')).toEqual({ satirlar: [a, b], cokDepo: false, durum: 'kismen' })
    expect(topluSecim([a, b], anahtarlar(a, b), 'DIST2F').durum).toBe('hepsi')
    expect(topluSecim([izmir], anahtarlar(a), 'DIST2F')).toEqual({ satirlar: [], cokDepo: false, durum: 'bos' })
  })
  it('yalnızca depodaki nakit seçilir', () => {
    expect(topluSecim([a, s({ loomis: giden }), s({ nakit: null }), s({ nakit: 0 })], new Set(), '').satirlar).toEqual([a])
  })
})

describe('gönderim', () => {
  const l = [s({ nakit: 0.1 }), s({ nakit: 0.2, tarih: '2026-12-22' }), s({ nakit: 10, pozisyon: 'M02' })]
  it('özet ve gövde ekrandaki tutarları taşır', () => {
    expect(gonderimOzeti(l)).toEqual({ hesap: 3, gun: 2, toplam: 10.3, sonGun: '2026-12-22' })
    expect(yeniGonderim(l, { tarih: '2026-12-23', fisNo: ' 12 ', aciklama: ' a ' })).toEqual({
      depo: 'DIST2F', tarih: '2026-12-23', fisNo: '12', aciklama: 'a',
      satirlar: [{ tarih: '2026-12-21', pozisyon: 'M01', tutar: 0.1 }, { tarih: '2026-12-22', pozisyon: 'M01', tutar: 0.2 }, { tarih: '2026-12-21', pozisyon: 'M02', tutar: 10 }],
    })
  })
  it('gönderim tarihi son seçilen günden önce ve gelecekte olamaz', () => {
    expect(gonderimHatasi('2026-12-22', '2026-12-22', '2026-12-24')).toBe('')
    expect(gonderimHatasi('2026-12-24', '2026-12-22', '2026-12-24')).toBe('')
    expect(gonderimHatasi('2026-12-21', '2026-12-22', '2026-12-24')).toContain('22.12.2026')
    expect(gonderimHatasi('2026-12-25', '2026-12-22', '2026-12-24')).toContain('ileri')
    expect(gonderimHatasi('', '2026-12-22', '2026-12-24')).toContain('seçin')
  })
  it('geri alınan gönderim toplama girmez', () => {
    const g = (toplam: number, iptal: LoomisGonderimi['iptal'] = null): LoomisGonderimi => ({ id: 1, depo: 'DIST2F', tarih: '2026-12-22', fisNo: '', aciklama: '', toplam, gonderen: '', zaman: '', iptal, satirlar: [] })
    expect(loomisOzeti([g(0.1), g(0.2), g(500, { eden: 'x', zaman: '', neden: 'yanlış' })])).toEqual({ adet: 2, toplam: 0.3, geriAlinan: 1 })
  })
})

describe('tutar yazma', () => {
  it('noktalı binlik kuruş sanılmaz', () => {
    expect(['40.000', '1.234.567,5', '1234,56', '1234.56', '0', ' 12 TL', '₺5'].map(tutarCoz)).toEqual([40000, 1234567.5, 1234.56, 1234.56, 0, 12, 5])
  })
  it('anlaşılmayan tutar sıfır sayılmaz', () => {
    expect(['', 'abc', '1,2,3', '-5', '12,345', '1.23.4'].map(tutarCoz)).toEqual([null, null, null, null, null, null])
  })
  it('kutuya yazılan tutar yeniden okunur', () => {
    expect(tutarMetni(1234.5)).toBe('1234,50')
    expect(tutarCoz(tutarMetni(40000))).toBe(40000)
  })
})

describe('farkın nedeni', () => {
  const g = (x: Partial<KasaGunu> = {}): KasaGunu => ({ tarih: '2026-12-21', nakit: 0, banka: 0, loomis: 0, depodaki: 0, acikHesap: 0, aktarilmayan: 0, netsisGiris: 0, netsisCikis: 0, netsisBakiye: 0, fark: 0, ...x })
  const metin = (x: Partial<KasaGunu>, bas = '') => farkAciklamasi(g(x), bas).cumleler.join(' ')

  it('fark yoksa bunu söyler', () => {
    expect(farkAciklamasi(g({ nakit: 10, banka: 5, netsisGiris: 15, netsisCikis: 5, depodaki: 10, netsisBakiye: 10 }), '')).toEqual({ girisFarki: 0, cikisFarki: 0, oncekiFark: 0, cumleler: ['Fark yok. Netsis kasası depodaki nakitle aynı.'] })
  })
  it('eksik giriş, girilmemiş çıkış ve önceki günlerin payı ayrılır', () => {
    // Giriş 12.500 eksik, çıkış 48.000 eksik, önceki günlerden 1.000: fark = -12.500 + 48.000 + 1.000
    const x = { nakit: 50000, banka: 8000, loomis: 40000, netsisGiris: 45500, netsisCikis: 0, aktarilmayan: 2, fark: 36500 }
    const a = farkAciklamasi(g(x), '')
    expect([a.girisFarki, a.cikisFarki, a.oncekiFark]).toEqual([-12500, -48000, 1000])
    expect(a.cumleler).toEqual([
      `Netsis'e ${formatMoney(12500)} eksik giriş var: 2 hesap aktarılmamış.`,
      `Bankaya yatan ${formatMoney(8000)} ve Loomis'e giden ${formatMoney(40000)} için Netsis'te çıkış girilmemiş.`,
      `Önceki günlerden gelen fark: ${formatMoney(1000)}.`,
    ])
  })
  it('kısmen girilen çıkışta eksik tutarı söyler', () => {
    expect(metin({ banka: 8000, loomis: 40000, netsisGiris: 8000, netsisCikis: 8000, fark: 40000 })).toBe(`Netsis'te ${formatMoney(40000)} eksik çıkış var: bankaya yatan ${formatMoney(8000)} ve Loomis'e giden ${formatMoney(40000)}, Netsis'e girilen çıkış ${formatMoney(8000)}.`)
    expect(metin({ banka: 8000, netsisGiris: 8000, fark: 8000 })).toBe(`Bankaya yatan ${formatMoney(8000)} için Netsis'te çıkış girilmemiş.`)
  })
  it('Netsis fazlası ve aktarılmayan hesabı olmayan eksik ayrı anlatılır', () => {
    expect(metin({ netsisGiris: 10, fark: 10 })).toContain('fazla giriş')
    expect(metin({ netsisCikis: 10, fark: -10 })).toContain('fazla çıkış')
    expect(metin({ nakit: 10, fark: -10 })).toContain('kapanan hesapların hepsi aktarılmış')
  })
  it('giriş ve çıkış birbirini götürse de söylenir', () => {
    const a = farkAciklamasi(g({ nakit: 0, banka: 100, aktarilmayan: 1, fark: 0 }), '')
    expect(a.cumleler).toHaveLength(3)
    expect(a.cumleler[2]).toContain('birbirini götürüyor')
  })
  it('kapanmamış hesap ve başlangıç günü belirtilir', () => {
    expect(metin({ acikHesap: 3 })).toContain('3 hesap henüz kapanmadı')
    expect(metin({ depodaki: 100, netsisBakiye: 0, fark: -100 }, '2026-12-21')).toContain('Başlangıç tutarı')
  })
  it('Netsis alınamadıysa ya da başlangıçtan önceyse hesap yapılmaz', () => {
    const yok = { netsisGiris: null, netsisCikis: null, netsisBakiye: null, fark: null }
    expect(farkAciklamasi(g(yok), '')).toEqual({ girisFarki: null, cikisFarki: null, oncekiFark: null, cumleler: ['Netsis bilgisi alınamadığı için karşılaştırılamadı.'] })
    expect(metin({ depodaki: null, fark: null }, '2026-12-25')).toContain('Başlangıç gününden önce')
    expect(metin({ depodaki: null, fark: null })).toContain('İlk kapanan hesaptan önce')
  })
  it('kuruş artığı fark sayılmaz', () => {
    expect(farkAciklamasi(g({ nakit: 0.1, banka: 0.2, netsisGiris: 0.3, netsisCikis: 0.2, fark: 1e-10 }), '').oncekiFark).toBe(0)
  })
  it('günün başındaki Netsis bakiyesi depo kasasının başlangıcı olarak önerilir', () => {
    const l = [g({ netsisGiris: 300.1, netsisCikis: 100, netsisBakiye: 1200.3 }), g({ tarih: '2026-12-22', netsisGiris: null, netsisCikis: null, netsisBakiye: null })]
    expect(netsisAcilisi(l, '2026-12-21')).toBe(1000.2)
    // Okunamayan ya da listede olmayan gün için tutar uydurulmaz
    expect([netsisAcilisi(l, '2026-12-22'), netsisAcilisi(l, '2026-12-20')]).toEqual([null, null])
  })
  it('hareketsiz gün ayırt edilir', () => {
    expect([g(), g({ depodaki: 50, netsisBakiye: 50 }), g({ loomis: 1 }), g({ netsisCikis: 1 }), g({ acikHesap: 1 })].map(hareketliMi)).toEqual([false, false, true, true, true])
  })
})
