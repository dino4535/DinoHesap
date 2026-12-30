import type { DurumSuzgeci, ElogoKaydi, IptalFatura, ManuelDurum } from '../data/iptal'
import { depotLabel } from './depo'

export const DURUM_ADI: Record<ManuelDurum, string> = { IADE_KESILDI: 'Faturaya iade kesildi', GIB_IPTAL: 'GİB üzerinden iptal edildi' }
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

export const faturaToplami = (l: IptalFatura[]) => ({ adet: l.length, toplam: Math.round(l.reduce((a, x) => a + x.toplam, 0) * 100) / 100 })

export function depoOzeti(satirlar: IptalFatura[]) {
  return [...new Set(satirlar.map((x) => x.depo))]
    .sort((a, b) => depotLabel(a).localeCompare(depotLabel(b), 'tr'))
    .map((depo) => ({ depo, ...faturaToplami(satirlar.filter((x) => x.depo === depo)) }))
}

const ELOGO_NEDENI = { 1: 'KEP ile iptal edildi', 2: 'Noter ile iptal edildi', 3: "GİB Portal'dan iptal edildi" }
type ElogoSonucu = { tur: '' | 'uyari' | 'sorun' | 'aktarilmis'; metin: string }
const YANIT: Record<0 | 1 | 2 | 3 | 4, ElogoSonucu> = {
  0: { tur: 'uyari', metin: 'Yanıt yok' },
  1: { tur: 'sorun', metin: 'Kabul edildi' },
  2: { tur: 'aktarilmis', metin: 'Reddedildi' },
  3: { tur: 'sorun', metin: 'Otomatik kabul (8 gün geçti)' },
  4: { tur: 'uyari', metin: 'İade edilmiş ya da temel fatura' },
}
/** Faturanın alıcıdaki durumu. Fatura bizde iptal olduğu için red beklenen, kabul sorunlu sonuçtur. */
export function elogoSonucu(e: ElogoKaydi | null): ElogoSonucu {
  if (e?.iptal) return { tur: 'aktarilmis', metin: e.neden ? ELOGO_NEDENI[e.neden] : 'İptal edildi' }
  if (!e || e.bulundu === null) return { tur: '', metin: 'Sorgulanmadı' }
  if (!e.bulundu) return { tur: 'uyari', metin: "e-Logo'da yok" }
  if (e.ulasmadi) return { tur: 'uyari', metin: 'Alıcıya ulaşmadı' }
  return e.yanit === null ? { tur: 'uyari', metin: 'Yanıt öğrenilemedi' } : YANIT[e.yanit]
}
/** Bizde iptal, alıcıda geçerli (kabul edilmiş) ve elle durum eklenmemiş faturalar: işlem bekleyenler bunlardır. */
export const alicidaGecerli = (l: IptalFatura[]) => l.filter((x) => !x.durum && elogoSonucu(x.elogo).tur === 'sorun')

/** Fatura gerçekten geçersiz kaldıysa nedeni: elle eklenen durum, e-Logo'da iptal ya da alıcının reddi. Boşsa iş bekliyor. Sunucudaki kuralın aynısı. */
export const tamamNedeni = ({ durum, elogo }: Pick<IptalFatura, 'durum' | 'elogo'>) =>
  durum ? DURUM_ADI[durum.kod] : elogo?.iptal ? elogoSonucu(elogo).metin : elogo?.yanit === 2 ? 'Alıcı reddetti' : ''

export const durumuUyan = (l: IptalFatura[], durum: DurumSuzgeci) =>
  l.filter((x) => !durum || x.durum?.kod === durum || (tamamNedeni(x) ? 'TAMAMLANDI' : 'BEKLIYOR') === durum)
export function durumSayilari(l: IptalFatura[]): Record<DurumSuzgeci, number> {
  const say = (d: DurumSuzgeci) => durumuUyan(l, d).length
  return { '': l.length, BEKLIYOR: say('BEKLIYOR'), TAMAMLANDI: say('TAMAMLANDI'), IADE_KESILDI: say('IADE_KESILDI'), GIB_IPTAL: say('GIB_IPTAL') }
}
