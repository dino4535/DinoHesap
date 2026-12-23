import { formatMoney } from './format'
import type { OdemeDagilimi, SatisToplami } from './gunSonu'
import { paymentTypeLabel, type PaymentType } from './paymentTypes'

const ODEME: Array<{ k: keyof OdemeDagilimi; ad: string }> = [
  { k: 'nakit', ad: 'Nakit satış' },
  { k: 'havale', ad: 'Havale satış' },
  { k: 'vadeli', ad: 'Vadeli satış' },
  { k: 'kart', ad: 'Kartlı satış' },
]
/** Kartlı satış yalnızca varsa gösterilir. */
export const odemeTurleri = (t: SatisToplami) => ODEME.filter((x) => x.k !== 'kart' || t.odeme.kart > 0)
export const DUZELTME: Record<string, string> = { ACIK: 'Temsilci açığı', FAZLA: 'Temsilci fazlası', GELMEYEN_HAVALE_NAKIT: 'Gelmeyen havale, nakit', HATALI_TAHSILAT: 'Hatalı tahsilat', DIGER: 'Diğer' }

export const adet = (n: number) => new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(n)
export const yuzde = (n: number, toplam: number) => (toplam > 0 ? `%${new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format((n * 100) / toplam)}` : '-')
export const uzunTarih = (d: string) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
export const para = (n: number) => (n ? formatMoney(n) : '-')
export function dagilimMetni(json?: string) {
  try {
    const l = JSON.parse(json ?? '') as Array<{ type: PaymentType; amount: number }>
    return l.filter((x) => Number(x.amount) > 0).map((x) => `${paymentTypeLabel(x.type) ?? x.type} ${formatMoney(Number(x.amount))}`).join(', ') || '-'
  } catch {
    return '-'
  }
}
