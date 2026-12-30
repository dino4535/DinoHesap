// Uydurma satış dosyası; gerçek müşteri verisi içermez.
type Odeme = [kod: 'CASH' | 'HAVALE', tutar: number]
export type FaturaSecenek = { pozisyon?: string; tutar?: number; odeme?: Odeme[]; durum?: string; tur?: string; cari?: string; iskonto?: number }

const cari = (kod: string) => ({ CODE: kod, REGISTEREDNAME: `ŞİRİN BÜFE ${kod}`, TAXNUMBER: '1111111111', LICENSENUMBER: '350000000000' })
const poz = (kod: string) => ({ CODE: kod, DESCRIPTION: `Pozisyon ${kod}` })

/** Koda göre 16 karakterlik uydurma fatura numarası. */
const yasalNo = (kod: string) => 'D502026' + Array.from(kod, (c) => c.charCodeAt(0)).join('').slice(-9).padStart(9, '0')

export function fatura(kod: string, s: FaturaSecenek = {}) {
  const { pozisyon = 'D2KDR01', tutar = 100, odeme = [['CASH', tutar] as Odeme], durum = 'I', tur = 'HHSATIS', cari: c = 'D2K0001', iskonto = 0 } = s
  return {
    CODE: kod, ISEDOS: 0, LEGALNUMBER: yasalNo(kod), STATUS: durum, SALESTYPE: tur, ISSUEDATE: '2026-12-21T11:13:00', DUEDATE: '2026-12-21T00:00:00', CREDITDAYS: 0,
    NETAMOUNT: tutar, OUTSTANDINGAMOUNT: 0, TAXAMOUNT: Math.round(((tutar + iskonto) * 104.71) / 6) / 100, TOTAL_DISCOUNT: iskonto, RETURNGOODS: null, CUSTOMER: cari(c), POSITION: poz(pozisyon),
    DETAILS: [{ PRODUCT: { SEQUENCE: 1, CODE: 'URUN1', DESCRIPTION: 'Ürün 1' }, QUANTITY: 1, NETAMOUNT: tutar, GROSSAMOUNT: tutar + iskonto, PRICE: tutar + iskonto, AVAILABILITY: 1 }],
    PAYMENTS: odeme.map(([k, t], i) => ({ CODE: `${kod}-${i}`, ISSUEDATE: '2026-12-21T11:13:00', AMOUNT: t, PAYMENTFORM: { CODE: k, DESCRIPTION: k === 'CASH' ? 'Nakit' : 'Havale' } })),
  }
}

export function tahsilat(kod: string, s: { pozisyon?: string; tutar?: number; bicim?: string; fatura?: string; cari?: string } = {}) {
  const { pozisyon = 'D2KDR01', tutar = 50, bicim = 'VADETAH', fatura: f = 'ESKI1', cari: c = 'D2K0002' } = s
  return { CODE: kod, INVOICE_CODE: f, ISSUEDATE: '2026-12-21T10:00:00', AMOUNT: tutar, PAYMENTFORM: { CODE: bicim, DESCRIPTION: 'Vadeli Tahsilat' }, CUSTOMER: cari(c), POSITION: poz(pozisyon) }
}

export const dosya = (INVOICES: unknown[], COLLECTIONS: unknown[] = []) => Buffer.from(JSON.stringify({ INVOICES, COLLECTIONS, Id: null, RowCount: 0, ModDate: '0001-01-01T00:00:00' }), 'utf8')
