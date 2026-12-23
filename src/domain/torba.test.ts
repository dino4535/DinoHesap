import { describe, expect, it } from 'vitest'
import { computePaymentKey, type Allocation } from './allocations'
import type { Collection, Invoice } from './models'
import { torbaHesapla } from './torba'

const ortak = { customer: { registeredName: 'ŞİRİN BÜFE' }, position: { code: 'P1' } }
const fatura = (odeme: Array<[string, number]>, ek: Partial<Invoice> = {}): Invoice => ({
  ...ortak, code: 'F1', salesType: 'HHSATIS', netAmount: 100, status: 'I',
  payments: odeme.map(([paymentFormCode, amount]) => ({ paymentFormCode, amount })), ...ek,
})
const tahsilat = (paymentFormCode: string): Collection => ({ ...ortak, invoiceCode: 'E1', code: 'T1', amount: 100, paymentFormCode })
const f = (inv: Invoice, d?: Allocation[]) => torbaHesapla({ faturalar: [inv], tahsilatlar: [], faturaDagilim: d ? { F1: d } : {}, tahsilatDagilim: {} })
const t = (c: Collection, d?: Allocation[]) => torbaHesapla({ faturalar: [], tahsilatlar: [c], faturaDagilim: {}, tahsilatDagilim: d ? { [computePaymentKey('E1', c)]: d } : {} })

describe('torba: fatura', () => {
  it('düzeltme yoksa dosyadaki nakit', () => {
    expect(f(fatura([['CASH', 100]]))).toBe(100)
    expect(f(fatura([['HAVALE', 100]]))).toBe(0)
    expect(f(fatura([['CASH', 40], ['HAVALE', 60]]))).toBe(40)
  })
  it('hangi tipten gelirse gelsin nakde çevrilen tutar eklenir', () => {
    expect(f(fatura([['HAVALE', 100]]), [{ type: 'NAKIT', amount: 100 }])).toBe(100)
    expect(f(fatura([['BANKCARD', 100]]), [{ type: 'NAKIT', amount: 100 }])).toBe(100)
    expect(f(fatura([], { salesType: 'VADELISATIS' }), [{ type: 'NAKIT', amount: 100 }])).toBe(100)
    expect(f(fatura([['HAVALE', 100]]), [{ type: 'HAVALE', amount: 60 }, { type: 'NAKIT', amount: 40 }])).toBe(40)
  })
  it('nakitten çıkan tutar düşülür', () => {
    expect(f(fatura([['CASH', 100]]), [{ type: 'VADELI', amount: 100 }])).toBe(0)
    expect(f(fatura([['CASH', 100]]), [{ type: 'BANKCARD', amount: 100 }])).toBe(0)
  })
  it('vadeli satıştaki kısmi nakit, tamamı nakde çevrilince iki kez sayılmaz', () => {
    const inv = fatura([['CASH', 8]], { salesType: 'VADELISATIS' })
    expect(f(inv)).toBe(8)
    expect(f(inv, [{ type: 'NAKIT', amount: 100 }])).toBe(100)
  })
  it('iptal fatura girmez', () => {
    expect(f(fatura([['CASH', 100]], { status: 'X' }))).toBe(0)
  })
})

describe('torba: tahsilat', () => {
  it('yalnızca nakit tahsilat girer', () => {
    expect(['VADETAH', 'VADETAHHAV', 'VADETAHBANK'].map((x) => t(tahsilat(x)))).toEqual([100, 0, 0])
  })
  it('banka tahsilatı nakde çevrilince eklenir, havaleye çevrilince eksiltmez', () => {
    expect(t(tahsilat('VADETAHBANK'), [{ type: 'NAKIT', amount: 100 }])).toBe(100)
    expect(t(tahsilat('VADETAHBANK'), [{ type: 'HAVALE', amount: 100 }])).toBe(0)
    expect(t(tahsilat('VADETAH'), [{ type: 'VADETAHHAV', amount: 100 }])).toBe(0)
  })
})
