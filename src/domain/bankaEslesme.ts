import type { ManimReceiptRow } from '../data/api'

export type Dekont = { banka: string; tutar: number; dekontNo: string; tarih: string; aciklama: string }

export const BANKALAR = ['Ziraat', 'İş Bankası', 'Garanti', 'Yapı Kredi', 'Akbank', 'VakıfBank', 'Halkbank', 'QNB', 'DenizBank'] as const

const kelimeler = (x?: string) =>
  String(x ?? '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
const bitisik = (x?: string) => kelimeler(x).join('')

/**
 * Banka açıklamasında temsilcinin adı geçiyor mu? Adın her kelimesi açıklamada ayrı bir kelime olmalı:
 * "Ali" ararken "Halil" bulunmaz. Banka uzun adı kesmiş ya da bitişik yazmışsa yine eşleşir.
 */
export function adGeciyor(metin: string, ad: string) {
  const aranan = kelimeler(ad.replace(/\(.*?\)/g, ' ')).filter((k) => k.length > 1 && !/\d/.test(k))
  if (aranan.length === 0) return false
  const l = kelimeler(metin)
  if (aranan.every((a) => l.some((k) => k === a || (k.length >= 4 && a.startsWith(k))))) return true
  return aranan.length > 1 && l.some((k) => k.startsWith(aranan.join('')))
}

const giris = (yon?: string) => !['out', 'outgoing', 'cikis', 'giden', 'withdraw', 'debit', 'borc'].includes(bitisik(yon))

/** Hesap etiketindeki banka ("GARANTİ BBVA TL" → Garanti); tanınmazsa etiketin kendisi. */
export function bankaAdi(etiket?: string) {
  const e = bitisik(etiket)
  return BANKALAR.filter((b) => e.includes(bitisik(b))).sort((a, b) => b.length - a.length)[0] ?? (etiket ?? '').trim().slice(0, 64)
}

export const hareketAnahtari = (r: Pick<ManimReceiptRow, 'bankAccountId' | 'receiptNo' | 'receiptDate' | 'amount'>) => `${r.bankAccountId ?? ''}|${r.receiptNo}|${r.receiptDate}|${r.amount}`

/** Hesaba giren hareketler, en yenisi üstte. */
export const girisler = (l: ManimReceiptRow[]) => l.filter((r) => giris(r.direction) && Number(r.amount) > 0).sort((a, b) => b.receiptDate.localeCompare(a.receiptDate))

export const temsilciHareketleri = (l: ManimReceiptRow[], ad: string) =>
  girisler(l).filter((r) => adGeciyor(`${r.explanation ?? ''} ${r.correspondentLabel ?? ''} ${r.correspondentCode ?? ''}`, ad))

export const dekontaCevir = (r: ManimReceiptRow): Dekont => ({ banka: bankaAdi(r.bankAccountLabel), tutar: Number(r.amount) || 0, dekontNo: (r.receiptNo ?? '').trim(), tarih: r.receiptDate ?? '', aciklama: (r.explanation ?? '').trim() })

/** "1.234,56", "1234,56" ve "1234.56" aynı tutardır. */
export const tutarOku = (x: string) => {
  const t = x.trim()
  // "40.000" kırk bindir; "1234.56" ise ondalıklıdır.
  return Number(t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t) || 0
}

export const ayniDekont = (a: Dekont, b: Dekont) => a.dekontNo !== '' && a.dekontNo === b.dekontNo && a.banka === b.banka

export const dekontToplami = (l: Dekont[]) => Math.round(l.reduce((t, d) => t + (Number(d.tutar) || 0), 0) * 100) / 100

/** Kaydetmeyi engelleyen eksik; yoksa boş metin. */
export function dekontEksigi(l: Dekont[]) {
  if (l.length === 0) return 'Bankaya yatan için dekont seçin ya da elle ekleyin'
  if (l.some((d) => !d.banka)) return 'Elle eklenen dekontta banka seçin'
  if (l.some((d) => !(d.tutar > 0))) return 'Elle eklenen dekontta tutar yazın'
  return ''
}
