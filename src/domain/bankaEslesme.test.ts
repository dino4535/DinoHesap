import { expect, it } from 'vitest'
import type { ManimReceiptRow } from '../data/api'
import { adGeciyor, bankaAdi, dekontEksigi, dekontToplami, dekontaCevir, temsilciHareketleri, tutarOku } from './bankaEslesme'

it('temsilcinin adı açıklamada kelime olarak aranır', () => {
  const evet = ['AYŞE DEMİR HESABA YATAN', 'demir, ayse - ATM', 'AYSEDEMIR 21.12', 'ATM YATAN AYŞE DEMİ']
  const hayir = ['AYŞE YILMAZ', 'DEMİR ÇELİK LTD', '', 'FAYŞE DEMİRCİ']
  expect(evet.map((m) => adGeciyor(m, 'Ayşe Demir'))).toEqual([true, true, true, true])
  expect(hayir.map((m) => adGeciyor(m, 'Ayşe Demir'))).toEqual([false, false, false, false])
  expect([adGeciyor('HALİL KAYA', 'Ali Kaya'), adGeciyor('ALİ KAYA', 'ALİ KAYA (D2KDR01)'), adGeciyor('x', ''), adGeciyor('ışıl ılıca', 'IŞIL ILICA')]).toEqual([false, true, false, true])
})

const r = (x: Partial<ManimReceiptRow>): ManimReceiptRow => ({ receiptNo: '1', receiptDate: '2026-12-21T10:00:00Z', amount: 10, direction: 'in', explanation: 'Ayşe Demir', bankAccountLabel: 'GARANTİ BBVA TL', ...x })
it('yalnızca hesaba giren hareketler listelenir, en yenisi üstte', () => {
  const l = temsilciHareketleri([r({ receiptNo: 'eski' }), r({ receiptNo: 'giden', direction: 'OUT' }), r({ receiptNo: 'yeni', receiptDate: '2026-12-21T15:00:00Z' }), r({ receiptNo: 'baska', explanation: 'Mehmet' })], 'Ayşe Demir')
  expect(l.map((x) => x.receiptNo)).toEqual(['yeni', 'eski'])
  expect(dekontaCevir(l[0])).toEqual({ banka: 'Garanti', tutar: 10, dekontNo: 'yeni', tarih: '2026-12-21T15:00:00Z', aciklama: 'Ayşe Demir' })
})

it('banka adı hesap etiketinden bulunur; tanınmayan etiket olduğu gibi kalır', () => {
  expect(['T. İŞ BANKASI A.Ş. 123', 'YAPI VE KREDİ', 'YAPI KREDİ TL', 'Odeabank'].map(bankaAdi)).toEqual(['İş Bankası', 'YAPI VE KREDİ', 'Yapı Kredi', 'Odeabank'])
})

it('dekont toplamı ve eksikler', () => {
  const d = dekontaCevir(r({ amount: 0.1 }))
  expect(dekontToplami([d, { ...d, tutar: 0.2 }])).toBe(0.3)
  expect(['40.000', '1.250.000', '40.00', '40.0000'].map(tutarOku)).toEqual([40000, 1250000, 40, 40])
  expect(['1.234,56', '1234,56', '1234.56', '12,', '', 'x'].map(tutarOku)).toEqual([1234.56, 1234.56, 1234.56, 12, 0, 0])
  expect([dekontEksigi([]), dekontEksigi([{ ...d, banka: '' }]), dekontEksigi([{ ...d, tutar: 0 }]), dekontEksigi([d])].map(Boolean)).toEqual([true, true, true, false])
})
