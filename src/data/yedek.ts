/** Yönetim > Yedekler bölümünün sunucu sözleşmesi (server/src/yedek.ts). */
export type YedekTuru = 'ELLE' | 'OTOMATIK' | 'GERI_DONUS_ONCESI' | 'DIGER'
/** zaman: YYYY-MM-DDTHH:mm:ss, SQL Server'ın yerel saati. boyut: bayt */
export type Yedek = { ad: string; zaman: string; boyut: number; tur: YedekTuru; alan: string }
/** Yedekten sonra yapılmış işler. netsis: Netsis'e yazılmış ve orada kalacak belge sayısı */
export type YedekEtkisi = { dosya: number; hesap: number; netsis: number }
/** otomatik.hata: son günlük yedek alınamadıysa nedeni */
export type YedekListesi = { klasor: string; yedekler: Yedek[]; otomatik: { acik: boolean; hata: string } }
export const GERI_DON_ONAYI = 'GERİ DÖN'

const YOL = '/api/admin/yedekler'
async function iste<T>(yol: string, govde?: object): Promise<T> {
  const r = await fetch(yol, govde && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde) })
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return (await r.json()) as T
}

export const yedekleriGetir = () => iste<YedekListesi>(YOL)
export const yedekEtkisiGetir = (ad: string) => iste<YedekEtkisi>(`${YOL}/etki?${new URLSearchParams({ ad })}`)
export const yedekAl = () => iste<{ ad: string }>(YOL, {})
export const yedegeDon = (ad: string, onay: string) => iste<{ guvenlikYedegi: string }>(`${YOL}/geri-don`, { ad, onay })
