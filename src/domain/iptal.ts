import type { IptalFatura, IptalTuru } from '../data/iptal'

export const TUR_ADI: Record<IptalTuru, string> = { E_FATURA: 'e-Fatura', E_ARSIV: 'e-Arşiv', BELIRSIZ: 'Belirsiz' }
const EN_COK_GUN = 366

/** Seçili günün ayı, o güne kadar; gün seçili değilse bugünün ayı. */
export function varsayilanAralik(tarih: string, bugun: string) {
  const bit = tarih || bugun
  return { bas: `${bit.slice(0, 8)}01`, bit }
}

/** Sunucudaki kuralın aynısı (server/src/iptalFatura.ts); geçersiz aralık için istek gönderilmez. */
export function aralikHatasi(bas: string, bit: string) {
  // Yıl yazılırken tarih kutusu 0202 gibi ara değerler verir.
  if (!(bas >= '1900-01-01') || !(bit >= '1900-01-01')) return 'Başlangıç ve bitiş tarihini seçin.'
  if (bas > bit) return 'Başlangıç tarihi bitiş tarihinden sonra olamaz.'
  if ((Date.parse(bit) - Date.parse(bas)) / 86_400_000 >= EN_COK_GUN) return `En çok ${EN_COK_GUN} gün seçilebilir.`
  return ''
}

export type TurToplami = { adet: number; toplam: number }

export function turOzeti(satirlar: IptalFatura[]): Record<IptalTuru | 'HEPSI', TurToplami> {
  const topla = (l: IptalFatura[]) => ({ adet: l.length, toplam: Math.round(l.reduce((a, x) => a + x.toplam, 0) * 100) / 100 })
  const tur = (t: IptalTuru) => topla(satirlar.filter((x) => x.tur === t))
  return { E_FATURA: tur('E_FATURA'), E_ARSIV: tur('E_ARSIV'), BELIRSIZ: tur('BELIRSIZ'), HEPSI: topla(satirlar) }
}
