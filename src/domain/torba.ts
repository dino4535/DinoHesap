import { allocationAmountForType, computePaymentKey, deriveInvoiceAllocations, derivePaymentAllocations, getInvoiceAllocations, getPaymentAllocations, invoiceTotalAmount, type Allocation } from './allocations'
import type { Collection, Invoice } from './models'
import { normalizePaymentType } from './paymentTypes'

export type Dagilim = Record<string, Allocation[]>

const iptalMi = (inv: Invoice) => (inv.status ?? '').trim().toUpperCase() === 'X'
const varMi = (d: Allocation[] | undefined): d is Allocation[] => Array.isArray(d) && d.length > 0
const nakit = (d: Allocation[]) => allocationAmountForType(d, 'NAKIT') + allocationAmountForType(d, 'VADETAH')
const kurus = (x: number) => Math.round(x * 100) / 100

/** Dosyaya göre faturayla birlikte alınan nakit; iptal fatura sayılmaz. */
export function faturaDosyaNakdi(inv: Invoice) {
  if (iptalMi(inv)) return 0
  return (inv.payments ?? []).reduce((s, p) => (normalizePaymentType(p.paymentFormCode, p.paymentFormDescription) === 'NAKIT' ? s + (Number(p.amount) || 0) : s), 0)
}

/** Ödeme tipi düzeltmesinden sonra faturanın nakdi: dosyadaki nakit ± nakde giren ya da çıkan tutar. */
export function faturaNakdi(inv: Invoice, faturaDagilim: Dagilim) {
  const dosyada = faturaDosyaNakdi(inv)
  if (iptalMi(inv) || !varMi(faturaDagilim[inv.code])) return dosyada
  const degisim = nakit(getInvoiceAllocations(inv, faturaDagilim)) - nakit(deriveInvoiceAllocations(inv))
  return Math.min(Math.max(dosyada + degisim, 0), invoiceTotalAmount(inv))
}

export const tahsilatAnahtari = (c: Collection & { paymentKey?: string }) => c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c)

export function tahsilatNakdi(c: Collection & { paymentKey?: string }, tahsilatDagilim: Dagilim) {
  const key = tahsilatAnahtari(c)
  return nakit(varMi(tahsilatDagilim[key]) ? getPaymentAllocations(key, c, tahsilatDagilim) : derivePaymentAllocations(c))
}

/** Temsilcinin torbasında olması gereken nakit. */
export function torbaHesapla(a: { faturalar: Invoice[]; tahsilatlar: Array<Collection & { paymentKey?: string }>; faturaDagilim: Dagilim; tahsilatDagilim: Dagilim }) {
  return kurus(a.faturalar.reduce((s, i) => s + faturaNakdi(i, a.faturaDagilim), 0) + a.tahsilatlar.reduce((s, c) => s + tahsilatNakdi(c, a.tahsilatDagilim), 0))
}
