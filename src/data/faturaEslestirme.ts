/** Fatura Eşleştirme ekranının sunucu sözleşmesi (server/src/faturaEslestirme.ts). Netsis'ten ve e-Logo'dan yalnızca okunur. */
export type Yon = 'GIDEN' | 'GELEN'
export type Sonuc = 'TAMAM' | 'ELOGO_YOK' | 'NETSIS_YOK' | 'RED' | 'IPTAL' | 'HATALI' | 'TUTAR_FARKLI' | 'GECERSIZ' | 'KAGIT' | 'BAKILMADI'
export type EslesmeSatiri = {
  id: string
  sonuc: Sonuc
  sube: number | null
  netsisNo: string
  resmiNo: string
  tarih: string
  elogoTarihi: string
  cariKod: string
  unvan: string
  vergiNo: string
  tutar: number | null
  elogoTutar: number | null
  iade: boolean
  tur: 'E_FATURA' | 'E_ARSIV' | null
  kod: number | null
  aciklama: string
  yanit: 0 | 1 | 2 | 3 | 4 | null
  senaryo: string
  not: string
}
export type SubeOzeti = { sube: number | null; ad: string; toplam: number; sayilar: Partial<Record<Sonuc, number>> }
export type EslesmeTaramasi = { suruyor: boolean; adim: string; yapilan: number; toplam: number; hata: string; uyarilar: string[] }
export type Eslesme = {
  sirket: string
  veritabanlari: string[]
  bakilmayanGun: number
  ozet: SubeOzeti[]
  bulunan: number
  satirlar: EslesmeSatiri[]
  tarama: EslesmeTaramasi
}
export type EslesmeIstegi = { bas: string; bit: string; yon: Yon; sirket: string }
export type EslesmeSuzgeci = { sonuc: Sonuc | 'SORUNLU' | 'HEPSI'; sube: string; ara: string }

async function iste(yol: string, govde?: object) {
  const r = await fetch(
    `/api/fatura-eslestirme${yol}`,
    govde ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde) } : undefined,
  )
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return r
}
const sorgu = (i: EslesmeIstegi, s: EslesmeSuzgeci) => ({ ...i, ...s })

export const eslesmeGetir = async (i: EslesmeIstegi, s: EslesmeSuzgeci, adet: number) =>
  (await (await iste(`?${new URLSearchParams({ ...sorgu(i, s), adet: String(adet)})}`)).json()) as Eslesme
export const eslesmeTaramaDurumu = async () => ((await (await iste('/tarama')).json()) as { tarama: EslesmeTaramasi }).tarama
/** Taramayı başlatır, bitmesini beklemez. */
export const eslesmeTara = (bas: string, bit: string) => iste('/tara', { bas, bit })
export const eslesmeExceli = async (i: EslesmeIstegi, s: EslesmeSuzgeci) => ({
  ad: `fatura-eslestirme_${i.yon.toLowerCase()}_${i.bas}_${i.bit}.xlsx`,
  veri: await (await iste(`/excel?${new URLSearchParams(sorgu(i, s))}`)).blob(),
})
