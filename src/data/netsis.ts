export type BelgeTuru = 'fatura' | 'tahsilat' | 'duzeltme'
export type SatirDurumu = 'Hazir' | 'Uyari' | 'Hata' | 'Aktarilmis' | 'Haric' | 'Iptal'
export type Toplam = { adet: number; tutar: number; kasa: number }

export type SubeAyari = {
  sube: number
  kasa: string
  kasaSubesi: number | null
  depo: number
  proje: string
  satisHesabi: string
  kdvHesabi: string
  ozelMatrahHesabi: string
  iskontoHesabi?: string
  cariHesapOneki: string
}
export type NetsisAyar = { sirket: string; depolar: Record<string, SubeAyari>; odemeKodlari: Record<string, string>; otomatikAktar?: boolean; cariVeritabani?: string }
/** Yazılan veritabanı adının denenmesi. */
export type VeritabaniBilgisi = { ad: string; kasaSayisi: number; sonFatura?: string; eksikYetki: string[]; yazmaAcik: boolean }
export type Tanim = { kod: string; ad: string; sube?: number }

export type AktarimOzeti = {
  tur: 'AKTAR' | 'GERIAL'
  durum: 'SIRADA' | 'SURUYOR' | 'TAMAM' | 'EKSIK' | 'HATA' | 'YARIDA' | 'GERIALINDI'
  sirket: string
  zaman: string
  kullanici: string
  mesaj: string | null
  toplam: number | null
  islenen: number
  yazilan: number
  kayitli: number
  atlanan: number
  basarisiz: number
  belirsiz: number
}
export type AktarimBelgesi = {
  pozisyon?: string
  tur: 'fatura' | 'nakit' | 'tahsilat' | 'duzeltme'
  belgeNo: string
  cariKod: string
  cariAd: string | null
  tutar: number
  kasa: number
  durum: 'YAZILIYOR' | 'YAZILDI' | 'KAYITLI' | 'ATLANDI' | 'HATA' | 'BASARISIZ' | 'GERIALINDI'
  mesaj: string | null
}

/** Seçili olmayan bir şirkete daha önce yazılmış belgeler. */
export type DigerSirket = { sirket: string; canli: boolean; sayi: number; suruyor: boolean }

export type PozisyonDurumu = {
  aktarim?: AktarimOzeti | null
  digerSirketler?: DigerSirket[]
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
    /** Tür ve duruma göre adet, tutar, kasa. */
    turler: Partial<Record<BelgeTuru, Partial<Record<SatirDurumu, Toplam>>>>
  }
}
export type GunDurumu = {
  sirket: string
  canli?: boolean
  otomatikAktar?: boolean
  /** Hesap kapanınca arkada yapılan kontrol sürüyor mu, yapılamadıysa nedeni. */
  kontrolDurumu?: { suruyor: boolean; hata: string | null }
  uyarilar: string[]
  pozisyonlar: PozisyonDurumu[]
}
export type KontrolSatiri = {
  tur: BelgeTuru
  pozisyon?: string
  belgeNo?: string
  cariKod?: string
  cariAd?: string
  islem?: string
  odemeTipi?: string
  durum: SatirDurumu
  mesaj?: string
  degisiklik?: string
  tutar: number
  kasa: number
}

export type AktarimIsi = {
  id: number
  tur: 'AKTAR' | 'GERIAL'
  sirket: string
  pozisyon: string
  durum: AktarimOzeti['durum']
  toplam: number | null
  mesaj: string | null
  gerekce: string | null
  kullanici: string
  baslangic: string
  bitis: string | null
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
  iste<{ satirlar: KontrolSatiri[]; belgeler: AktarimBelgesi[] }>(`satirlar?${gun(date, depot)}&position=${encodeURIComponent(position)}`)
export const netsisGunBelgeleri = (date: string, depot: string) => iste<{ satirlar: KontrolSatiri[]; belgeler: AktarimBelgesi[] }>(`gun-belgeleri?${gun(date, depot)}`)
export const netsisGecmis = (date: string, depot: string) => iste<{ isler: AktarimIsi[] }>(`gecmis?${gun(date, depot)}`).then((x) => x.isler)
export const netsisAktar = (x: { date: string; depot: string; company: string; positions: string[]; includeWarnings: boolean; confirm?: string }) =>
  iste<GunDurumu & { baslamayan: Array<{ kod: string; neden: string }> }>('aktar', 'POST', x)
export const netsisGeriAl = (x: { date: string; depot: string; positions: string[]; company: string; reason: string; confirm?: string }) => iste<GunDurumu & { baslamayan: Array<{ kod: string; neden: string }> }>('gerial', 'POST', x)
export const netsisDogrula = (date: string, depot: string) => iste<{ rapor: string[] }>('dogrula', 'POST', { date, depot }).then((x) => x.rapor)
export const netsisAyarOku = () => iste<{ ayar: NetsisAyar; yazmaAcik: boolean; sunucu: string; servis: boolean; cariVarsayilan: string }>('ayar')
export const netsisVeritabani = (ad: string) => iste<VeritabaniBilgisi>(`veritabani?ad=${encodeURIComponent(ad)}`)
export const netsisVeritabanlari = () => iste<{ adlar: string[] }>('veritabanlari').then((x) => x.adlar)
export const netsisAyarYaz = (ayar: NetsisAyar, confirm?: string) => iste<{ ayar: NetsisAyar }>('ayar', 'PUT', { ayar, confirm })
export const netsisTanimlar = (sirket: string) => iste<{ kasalar: Tanim[]; odemeKodlari: Tanim[] }>(`tanimlar?sirket=${encodeURIComponent(sirket)}`)
