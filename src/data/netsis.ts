export type SubeAyari = {
  sube: number
  kasa: string
  kasaSubesi: number | null
  depo: number
  proje: string
  satisHesabi: string
  kdvHesabi: string
  ozelMatrahHesabi: string
  cariHesapOneki: string
}
export type NetsisAyar = { sirket: string; depolar: Record<string, SubeAyari>; odemeKodlari: Record<string, string> }
export type Tanim = { kod: string; ad: string; sube?: number }

export type PozisyonDurumu = {
  kod: string
  ad: string
  hesap: 'DRAFT' | 'COMPLETED' | null
  yenidenKaydet: boolean
  torba: number | null
  faturaSayisi: number
  tahsilatSayisi: number
  kontrol: null | {
    guncel: boolean
    zaman: string
    kullanici: string
    kasayaYazilacak: number
    kasaNet: number
    torbaTutuyor: boolean
    sorunlar: string[]
    durumlar: Record<string, number>
    alinmayan: number
  }
}
export type GunDurumu = { sirket: string; uyarilar: string[]; pozisyonlar: PozisyonDurumu[] }
export type KontrolSatiri = {
  tur: 'fatura' | 'tahsilat' | 'duzeltme'
  belgeNo?: string
  cariKod?: string
  cariAd?: string
  islem?: string
  odemeTipi?: string
  durum: 'Hazir' | 'Uyari' | 'Hata' | 'Aktarilmis' | 'Haric' | 'Iptal'
  mesaj?: string
  degisiklik?: string
  tutar: number
  kasa: number
}

async function iste<T>(yol: string, method = 'GET', govde?: unknown): Promise<T> {
  const r = await fetch(`/api/netsis/${yol}`, { method, headers: govde ? { 'Content-Type': 'application/json' } : undefined, body: govde ? JSON.stringify(govde) : undefined })
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return (await r.json()) as T
}
const gun = (date: string, depot: string) => `date=${encodeURIComponent(date)}&depot=${encodeURIComponent(depot)}`

export const netsisDurum = (date: string, depot: string) => iste<GunDurumu>(`durum?${gun(date, depot)}`)
export const netsisKontrol = (date: string, depot: string) => iste<GunDurumu>('kontrol', 'POST', { date, depot })
export const netsisSatirlar = (date: string, depot: string, position: string) =>
  iste<{ satirlar: KontrolSatiri[] }>(`satirlar?${gun(date, depot)}&position=${encodeURIComponent(position)}`).then((x) => x.satirlar)
export const netsisAyarOku = () => iste<{ ayar: NetsisAyar; sirketler: string[] }>('ayar')
export const netsisAyarYaz = (ayar: NetsisAyar) => iste<{ ayar: NetsisAyar }>('ayar', 'PUT', { ayar })
export const netsisTanimlar = (sirket: string) => iste<{ kasalar: Tanim[]; odemeKodlari: Tanim[] }>(`tanimlar?sirket=${encodeURIComponent(sirket)}`)
