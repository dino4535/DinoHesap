import { computePaymentKey, getInvoiceAllocations, getPaymentAllocations, derivePaymentAllocations, type Allocation } from './allocations'
import type { Invoice } from './models'
import type { PaymentType } from './paymentTypes'
import { faturaNakdi } from './torba'

export type SatisVerisi = {
  pozisyonlar: Array<{ kod: string; ad: string; temsilci: string; miktar: number; hesap: null | { torba: number; girilen: number; banka: number; duzeltme: number; fark: number } }>
  faturalar: Array<{ kod: string; pozisyon: string; musteri: string; iptal: boolean; tur: string; net: number; iskonto: number; odemeler: Array<{ kod: string; ad: string; tutar: number }>; dagilim?: Allocation[] }>
  tahsilatlar: Array<{ anahtar: string; pozisyon: string; musteri: string; kod: string; ad: string; tutar: number; dagilim?: Allocation[] }>
  urunler: Array<{ kod: string; ad: string; sira: number; miktar: number; tutar: number }>
}

/** Satışın ödeme tipine göre dağılımı; toplamı her zaman net satıştır. */
export type OdemeDagilimi = { nakit: number; havale: number; vadeli: number; kart: number }
export type SatisToplami = {
  fatura: number
  musteri: number
  miktar: number
  brut: number
  iskonto: number
  net: number
  iskontoluFatura: number
  iptal: number
  iptalTutari: number
  odeme: OdemeDagilimi
  tahsilat: { nakit: number; banka: number; adet: number }
}
export type PozisyonSatisi = SatisToplami & { kod: string; ad: string; temsilci: string; hesap: SatisVerisi['pozisyonlar'][number]['hesap'] }

/** Dosyadaki miktar pakettir; raporda karton (10 paket) gösterilir. Netsis'e yazılan miktar değişmez. */
const KARTON = 10
const karton = (paket: number) => Math.round((paket / KARTON) * 100) / 100
const kurus = (n: number) => Math.round(n * 100) / 100
const TUR: Record<PaymentType, keyof OdemeDagilimi> = { NAKIT: 'nakit', VADETAH: 'nakit', HAVALE: 'havale', VADETAHHAV: 'havale', BANKCARD: 'kart', VADELI: 'vadeli' }

/**
 * Faturanın ödeme tipleri. Nakit, torbayla aynı kuralla bulunur; gerisi diğer tiplere dağıtılır.
 * Nakit faturada alınmayan kısım ve vadeli faturada peşin alınan kısım böylece doğru yerde sayılır.
 */
export function faturaDagilimi(f: SatisVerisi['faturalar'][number]): OdemeDagilimi {
  const o: OdemeDagilimi = { nakit: 0, havale: 0, vadeli: 0, kart: 0 }
  if (f.iptal || f.net <= 0) return o
  const inv = {
    code: f.kod, salesType: f.tur, netAmount: f.net, status: 'I',
    payments: f.odemeler.map((p) => ({ amount: p.tutar, paymentFormCode: p.kod, paymentFormDescription: p.ad })),
  } as Invoice
  const degisen = f.dagilim ? { [f.kod]: f.dagilim } : {}
  for (const a of getInvoiceAllocations(inv, degisen)) o[TUR[a.type]] += a.amount
  const nakit = kurus(Math.min(faturaNakdi(inv, degisen), f.net))
  const kalan = kurus(f.net - nakit)
  const diger = o.havale + o.vadeli + o.kart
  o.nakit = nakit
  if (diger > 0) {
    o.havale = kurus((o.havale * kalan) / diger)
    o.kart = kurus((o.kart * kalan) / diger)
  }
  o.vadeli = kurus(kalan - o.havale - o.kart)
  // Yuvarlama kuruşu vadesi olmayan faturada havaleye kalır.
  if (o.vadeli !== 0 && Math.abs(o.vadeli) < 0.05 && o.havale > 0) {
    o.havale = kurus(o.havale + o.vadeli)
    o.vadeli = 0
  }
  return o
}

const bos = (): SatisToplami => ({ fatura: 0, musteri: 0, miktar: 0, brut: 0, iskonto: 0, net: 0, iskontoluFatura: 0, iptal: 0, iptalTutari: 0, odeme: { nakit: 0, havale: 0, vadeli: 0, kart: 0 }, tahsilat: { nakit: 0, banka: 0, adet: 0 } })

export function gunSonuOzeti(v: SatisVerisi) {
  const satirlar = new Map<string, PozisyonSatisi>(v.pozisyonlar.map((p) => [p.kod, { ...bos(), kod: p.kod, ad: p.ad, temsilci: p.temsilci, hesap: p.hesap, miktar: karton(p.miktar) }]))
  const toplam = { ...bos(), miktar: karton(v.pozisyonlar.reduce((t, p) => t + p.miktar, 0)) }
  const musteriler = new Map<SatisToplami, Set<string>>()
  for (const f of v.faturalar) {
    const o = faturaDagilimi(f)
    for (const t of [toplam, satirlar.get(f.pozisyon)]) {
      if (!t) continue
      if (f.iptal) {
        t.iptal++
        t.iptalTutari += f.net
        continue
      }
      t.fatura++
      t.net += f.net
      t.iskonto += f.iskonto
      if (f.iskonto > 0) t.iskontoluFatura++
      for (const k of Object.keys(o) as Array<keyof OdemeDagilimi>) t.odeme[k] += o[k]
      musteriler.set(t, (musteriler.get(t) ?? new Set()).add(f.musteri))
    }
  }
  for (const x of v.tahsilatlar) {
    const p = { amount: x.tutar, paymentFormCode: x.kod, paymentFormDescription: x.ad }
    const anahtar = x.anahtar || computePaymentKey('', p)
    const l = x.dagilim ? getPaymentAllocations(anahtar, p, { [anahtar]: x.dagilim }) : derivePaymentAllocations(p)
    for (const t of [toplam, satirlar.get(x.pozisyon)]) {
      if (!t) continue
      t.tahsilat.adet++
      for (const a of l) t.tahsilat[TUR[a.type] === 'nakit' ? 'nakit' : 'banka'] += a.amount
    }
  }
  for (const t of [toplam, ...satirlar.values()]) {
    t.musteri = musteriler.get(t)?.size ?? 0
    t.net = kurus(t.net)
    t.iskonto = kurus(t.iskonto)
    t.brut = kurus(t.net + t.iskonto)
    t.iptalTutari = kurus(t.iptalTutari)
    for (const k of Object.keys(t.odeme) as Array<keyof OdemeDagilimi>) t.odeme[k] = kurus(t.odeme[k])
    t.tahsilat = { adet: t.tahsilat.adet, nakit: kurus(t.tahsilat.nakit), banka: kurus(t.tahsilat.banka) }
  }
  const pozisyonlar = Array.from(satirlar.values())
  const kapanan = pozisyonlar.filter((p) => p.hesap)
  const hesap = (k: 'torba' | 'girilen' | 'banka' | 'duzeltme' | 'fark') => kurus(kapanan.reduce((t, p) => t + p.hesap![k], 0))
  return {
    toplam,
    pozisyonlar,
    urunler: v.urunler.map((u) => ({ ...u, miktar: karton(u.miktar) })).sort((a, b) => b.tutar - a.tutar || a.sira - b.sira),
    acik: pozisyonlar.filter((p) => !p.hesap).map((p) => p.kod),
    hesap: { kapanan: kapanan.length, torba: hesap('torba'), girilen: hesap('girilen'), banka: hesap('banka'), duzeltme: hesap('duzeltme'), fark: hesap('fark') },
  }
}
export type GunSonuOzeti = ReturnType<typeof gunSonuOzeti>
