import type { PozisyonDurumu } from '../data/netsis'

export type SonucTuru = 'yok' | 'eski' | 'sorun' | 'uyari' | 'bekliyor' | 'aktarilmis' | 'hazir'
export type Sonuc = { tur: SonucTuru; metin: string }

/** Pozisyonun tek bakışta görülen durumu. Sorun, hesabın kapanmasını beklemekten önce gösterilir. */
export function pozisyonSonucu(p: PozisyonDurumu): Sonuc {
  const k = p.kontrol
  if (!k) return { tur: 'yok', metin: 'Kontrol edilmedi' }
  if (!k.guncel) return { tur: 'eski', metin: 'Veri değişti, yeniden kontrol edin' }
  const hata = k.durumlar.Hata ?? 0
  if (hata > 0) return { tur: 'sorun', metin: `${hata} belge aktarılamaz` }
  if (!k.torbaTutuyor) return { tur: 'sorun', metin: 'Torba tutmuyor' }
  if (p.hesap !== 'COMPLETED') return { tur: 'bekliyor', metin: 'Hesap bekliyor' }
  const uyari = k.durumlar.Uyari ?? 0
  if (uyari > 0) return { tur: 'uyari', metin: `${uyari} uyarı` }
  const hazir = k.durumlar.Hazir ?? 0
  return hazir === 0 && (k.durumlar.Aktarilmis ?? 0) > 0 ? { tur: 'aktarilmis', metin: "Netsis'te kayıtlı" } : { tur: 'hazir', metin: 'Hazır' }
}

export const HESAP_ADI = { COMPLETED: 'Kapandı', DRAFT: 'Yarım kaldı' } as const
