/** Fatura Kontrol ekranının sunucu sözleşmesi (server/src/faturaKontrol.ts). Netsis'ten ve e-Logo'dan yalnızca okunur. */
export type Varlik = 'VAR' | 'YOK' | 'BILINMIYOR'
export type Sorun = 'ELOGO_YOK' | 'ELOGO_HATA' | 'ELOGO_IPTAL' | 'IPTAL_GECERLI' | 'NETSIS_YOK' | 'NETSIS_FAZLA'
export type KontrolFaturasi = {
  faturaNo: string
  kod: string
  tur: 'E_FATURA' | 'E_ARSIV' | 'BELIRSIZ'
  /** Satış dosyasında iptal */
  iptal: boolean
  kesim: string
  pozisyon: string
  temsilci: string
  cariKod: string
  unvan: string
  tutar: number
  elogo: { varlik: Varlik; kod: number | null; aciklama: string; iptal: boolean }
  netsis: Varlik
  sorunlar: Sorun[]
}
export type Tarama = { suruyor: boolean; gun: string; yapilan: number; toplam: number; hata: string }
export type FaturaKontrolu = {
  satirlar: KontrolFaturasi[]
  netsis: { sirket: string; hata: string }
  /** Günün faturalarının e-Logo'da tarandığı an; hiç taranmadıysa null */
  taramaZamani: string | null
  tarama: Tarama
}

async function iste(yol: string, govde?: object) {
  const r = await fetch(
    `/api/fatura-kontrol${yol}`,
    govde
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde) }
      : undefined,
  )
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return r
}
const sorgu = (gun: string, depo: string) => new URLSearchParams({ gun, depot: depo }).toString()

export const kontrolGetir = async (gun: string, depo: string) =>
  (await (await iste(`?${sorgu(gun, depo)}`)).json()) as FaturaKontrolu
export const taramaDurumu = async (gun: string, depo: string) =>
  ((await (await iste(`/tarama?${sorgu(gun, depo)}`)).json()) as { tarama: Tarama }).tarama
/** Taramayı başlatır, bitmesini beklemez. */
export const taramaBaslat = (gun: string, depo: string) => iste('/tara', { gun, depot: depo })
export const kontrolExceli = async (gun: string, depo: string) => ({
  ad: `fatura-kontrol_${gun}_${depo}.xlsx`,
  veri: await (await iste(`/excel?${sorgu(gun, depo)}`)).blob(),
})
