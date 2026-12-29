/** Nakit Takibi ekranının sunucu sözleşmesi. Tarihler YYYY-MM-DD, tutarlar TL. */

/** Bir pozisyonun bir günü. Hesabı kapanmamışsa nakit bilinmez (null). */
export type NakitSatiri = {
  tarih: string
  depo: string
  pozisyon: string
  temsilci: string
  nakit: number | null
  banka: number
  loomis: { id: number; tarih: string; fisNo: string } | null
}
export type LoomisGonderimi = {
  id: number
  depo: string
  tarih: string
  fisNo: string
  aciklama: string
  toplam: number
  gonderen: string
  zaman: string
  iptal: { eden: string; zaman: string; neden: string } | null
  /** kupurler: hesap kapanışında sayılan banknot adetleri ("1" bozuk paranın TL tutarı); sayım yoksa ya da gönderim geri alındıysa null */
  satirlar: Array<{ tarih: string; pozisyon: string; temsilci: string; tutar: number; kupurler: Record<string, number> | null }>
}
export type YeniGonderim = { depo: string; tarih: string; fisNo: string; aciklama: string; satirlar: Array<{ tarih: string; pozisyon: string; tutar: number }> }
export type NakitBaslangici = { depo: string; tarih: string; tutar: number; giren: string; zaman: string }
export type KasaGunu = {
  tarih: string
  /** Kapanan hesaplardan o gün gelen nakit ve bankaya yatan */
  nakit: number
  banka: number
  /** O gün Loomis'e verilen */
  loomis: number
  /** Gün sonunda depoda olması gereken; başlangıç gününden önce null */
  depodaki: number | null
  /** Hesabı kapanmamış ve kapanıp Netsis'e aktarılmamış pozisyon sayısı */
  acikHesap: number
  aktarilmayan: number
  /** Netsis'e ulaşılamadıysa hepsi null */
  netsisGiris: number | null
  netsisCikis: number | null
  netsisBakiye: number | null
  /** Netsis bakiyesi eksi depodaki */
  fark: number | null
}
export type KasaKarsilastirma = {
  depo: string
  sirket: string
  kasa: string
  baslangic: NakitBaslangici | null
  netsis:
    | { durum: 'tamam'; kasaAdi: string; digerHareket: number; devirTarihi: string | null; devirTutari: number }
    | { durum: 'hata'; mesaj: string }
  /** Seçilen aralıktaki bütün takvim günleri, eskiden yeniye */
  gunler: KasaGunu[]
}

async function iste<T>(yol: string, method = 'GET', govde?: unknown): Promise<T> {
  const r = await fetch(yol, { method, ...(govde ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde) } : {}) })
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return (await r.json()) as T
}
const aralik = (bas: string, bit: string, depo: string) => new URLSearchParams({ bas, bit, depot: depo }).toString()

/** Depo boşsa bütün depolar. */
export const nakitGetir = (bas: string, bit: string, depo: string) => iste<{ satirlar: NakitSatiri[] }>(`/api/nakit?${aralik(bas, bit, depo)}`).then((r) => r.satirlar)
export const loomisGetir = (bas: string, bit: string, depo: string) => iste<{ gonderimler: LoomisGonderimi[] }>(`/api/nakit/loomis?${aralik(bas, bit, depo)}`).then((r) => r.gonderimler)
export const loomisGonder = (g: YeniGonderim) => iste<{ id: number; toplam: number }>('/api/nakit/loomis', 'POST', g)
export const loomisGeriAl = (id: number, neden: string) => iste(`/api/nakit/loomis/${id}/geri-al`, 'POST', { neden })
export const baslangiclariGetir = () => iste<{ baslangiclar: NakitBaslangici[] }>('/api/nakit/baslangic').then((r) => r.baslangiclar)
export const baslangicYaz = (g: { depo: string; tarih: string; tutar: number }) => iste('/api/nakit/baslangic', 'PUT', g)
export const kasaGetir = (bas: string, bit: string, depo: string) => iste<KasaKarsilastirma>(`/api/nakit/kasa?${aralik(bas, bit, depo)}`)
