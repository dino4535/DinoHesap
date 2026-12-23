import { describe, expect, it } from 'vitest'
import { faturaDagilimi, gunSonuOzeti, type SatisVerisi } from './gunSonu'

type F = SatisVerisi['faturalar'][number]
const f = (x: Partial<F> = {}): F => ({ kod: 'F', pozisyon: 'P1', musteri: 'M1', iptal: false, tur: 'HHSATIS', net: 100, iskonto: 0, odemeler: [{ kod: 'CASH', ad: 'Nakit', tutar: 100 }], ...x })
const HAV = (tutar: number) => ({ kod: 'HAVALE', ad: 'Havale', tutar })
const CASH = (tutar: number) => ({ kod: 'CASH', ad: 'Nakit', tutar })

describe('faturaDagilimi', () => {
  it('satışı ödeme tiplerine böler, toplamı nettir', () => {
    expect(faturaDagilimi(f())).toEqual({ nakit: 100, havale: 0, vadeli: 0, kart: 0 })
    expect(faturaDagilimi(f({ odemeler: [HAV(100)] }))).toEqual({ nakit: 0, havale: 100, vadeli: 0, kart: 0 })
    expect(faturaDagilimi(f({ tur: 'VADELISATIS', odemeler: [] }))).toEqual({ nakit: 0, havale: 0, vadeli: 100, kart: 0 })
    expect(faturaDagilimi(f({ odemeler: [HAV(60), CASH(40)] }))).toEqual({ nakit: 40, havale: 60, vadeli: 0, kart: 0 })
  })
  it('vadeli satışta alınan nakit ve nakit satışta alınmayan kısım doğru yerdedir', () => {
    expect(faturaDagilimi(f({ tur: 'VADELISATIS', odemeler: [CASH(8)] }))).toEqual({ nakit: 8, havale: 0, vadeli: 92, kart: 0 })
    expect(faturaDagilimi(f({ odemeler: [CASH(60)] }))).toEqual({ nakit: 60, havale: 0, vadeli: 40, kart: 0 })
  })
  it('hesap kapatmada değiştirilen ödeme tipi geçerlidir; iptal sayılmaz', () => {
    expect(faturaDagilimi(f({ odemeler: [HAV(100)], dagilim: [{ type: 'NAKIT', amount: 30 }, { type: 'VADELI', amount: 70 }] }))).toEqual({ nakit: 30, havale: 0, vadeli: 70, kart: 0 })
    expect(faturaDagilimi(f({ iptal: true }))).toEqual({ nakit: 0, havale: 0, vadeli: 0, kart: 0 })
  })
  it('kuruşlu bölmede toplam bozulmaz', () => {
    const o = faturaDagilimi(f({ net: 100.01, odemeler: [HAV(33.33), CASH(33.33), { kod: 'BANKCARD', ad: 'Kart', tutar: 33.35 }] }))
    expect(Math.round((o.nakit + o.havale + o.vadeli + o.kart) * 100)).toBe(10001)
    expect(o.vadeli).toBe(0)
  })
})

describe('gunSonuOzeti', () => {
  const v: SatisVerisi = {
    pozisyonlar: [
      { kod: 'P1', ad: 'Bir', temsilci: 'Ali', miktar: 12, hesap: { torba: 150, girilen: 140, banka: 0, duzeltme: 10, fark: 0 } },
      { kod: 'P2', ad: 'İki', temsilci: '', miktar: 3, hesap: null },
    ],
    faturalar: [f({ kod: 'A', iskonto: 5.5 }), f({ kod: 'B', odemeler: [HAV(100)] }), f({ kod: 'C', iptal: true, net: 70 }), f({ kod: 'D', pozisyon: 'P2', musteri: 'M2', tur: 'VADELISATIS', odemeler: [], net: 50 })],
    tahsilatlar: [
      { anahtar: 't1', pozisyon: 'P1', musteri: 'M1', kod: 'VADETAH', ad: 'Vadeli Tahsilat', tutar: 50 },
      { anahtar: 't2', pozisyon: 'P1', musteri: 'M1', kod: 'VADETAHHAV', ad: 'Vadeli Tahsilat Havale', tutar: 20 },
      { anahtar: 't3', pozisyon: 'P2', musteri: 'M1', kod: 'VADETAHHAV', ad: 'Vadeli Tahsilat Havale', tutar: 9, dagilim: [{ type: 'NAKIT', amount: 9 }] },
    ],
    urunler: [{ kod: 'U1', ad: 'Az', sira: 1, miktar: 1, tutar: 10 }, { kod: 'U2', ad: 'Çok', sira: 2, miktar: 14, tutar: 240 }],
  }
  const o = gunSonuOzeti(v)
  it('satış toplamı', () => {
    expect(o.toplam).toEqual({ fatura: 3, musteri: 2, miktar: 1.5, brut: 255.5, iskonto: 5.5, net: 250, iskontoluFatura: 1, iptal: 1, iptalTutari: 70, odeme: { nakit: 100, havale: 100, vadeli: 50, kart: 0 }, tahsilat: { nakit: 59, banka: 20, adet: 3 } })
    expect(o.urunler[0].ad).toBe('Çok')
  })
  it('miktar her yerde karton (10 paket) olarak verilir', () => {
    expect([o.pozisyonlar.map((p) => p.miktar), o.urunler.map((u) => u.miktar)]).toEqual([[1.2, 0.3], [1.4, 0.1]])
  })
  it('kapanan pozisyonun nakdi torbasıyla aynıdır; açık hesaplar ayrı bildirilir', () => {
    const p = o.pozisyonlar[0]
    expect(p.odeme.nakit + p.tahsilat.nakit).toBe(p.hesap!.torba)
    expect([o.acik, o.hesap]).toEqual([['P2'], { kapanan: 1, torba: 150, girilen: 140, banka: 0, duzeltme: 10, fark: 0 }])
  })
})
