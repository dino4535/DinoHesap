import type { AktarimBelgesi, KontrolSatiri, PozisyonDurumu } from '../data/netsis'

export type SonucTuru = 'yok' | 'eski' | 'sorun' | 'uyari' | 'bekliyor' | 'aktarilmis' | 'hazir' | 'suruyor'
export type Sonuc = { tur: SonucTuru; metin: string; ayrinti?: string }

export const suruyorMu = (p: PozisyonDurumu) => p.aktarim?.durum === 'SIRADA' || p.aktarim?.durum === 'SURUYOR' || (p.digerSirketler ?? []).some((x) => x.suruyor)
/** Seçili şirkette bizim yazdığımız (ya da yazmış olabileceğimiz) belgesi var. */
export const geriAlinabilir = (p: PozisyonDurumu) => !suruyorMu(p) && (p.aktarim?.yazilan ?? 0) + (p.aktarim?.belirsiz ?? 0) > 0
/** Yazılıp yazılmadığı kesin olmayan belgesi var ya da işi yarıda kalmış: yeniden aktarınca kesinleşir. */
export const kesinlesmeli = (p: PozisyonDurumu) => p.aktarim?.tur === 'AKTAR' && (p.aktarim.durum === 'YARIDA' || p.aktarim.belirsiz > 0)

/** Pozisyonun tek bakışta görülen durumu: önce aktarımın sonucu, sonra kontrol. */
export function pozisyonSonucu(p: PozisyonDurumu): Sonuc {
  const a = p.aktarim
  // Belgelerini başka program yazmış pozisyon kilitli değildir; hesabı açılmış ya da verisi değişmişse eski sonuç geçersizdir.
  const gecersiz = !!a && a.yazilan + a.belirsiz === 0 && ['TAMAM', 'EKSIK'].includes(a.durum) && (p.hesap !== 'COMPLETED' || !p.kontrol?.guncel)
  if (a && a.durum !== 'GERIALINDI' && !gecersiz) {
    const geri = a.tur === 'GERIAL'
    if (a.durum === 'SIRADA') return { tur: 'suruyor', metin: 'Sırada' }
    if (a.durum === 'SURUYOR') return { tur: 'suruyor', metin: `${geri ? 'Geri alınıyor' : 'Aktarılıyor'}${a.toplam ? ` ${a.islenen}/${a.toplam}` : ''}` }
    if (a.durum === 'TAMAM') return { tur: 'aktarilmis', metin: 'Aktarıldı' }
    if (a.durum === 'YARIDA' && geri) return { tur: 'sorun', metin: 'Geri alma yarıda kaldı', ayrinti: `${a.mesaj ?? ''} Kalan belgeler için İncele'den yeniden geri alın.`.trim() }
    if (a.durum === 'YARIDA') return { tur: 'sorun', metin: 'Yarıda kaldı', ayrinti: `${a.mesaj ?? ''} Yeniden aktarın; yazılmış belgeler çoğalmaz.`.trim() }
    if (a.durum === 'HATA') return { tur: 'sorun', metin: geri ? 'Geri alınamadı' : 'Aktarılamadı', ayrinti: a.mesaj ?? undefined }
    if (geri) return { tur: 'sorun', metin: `${a.yazilan + a.belirsiz} belge geri alınamadı`, ayrinti: a.mesaj ?? undefined }
    const yazilan = `${a.yazilan + a.kayitli} belge yazıldı`
    if (a.belirsiz > 0) return { tur: 'sorun', metin: `${a.belirsiz} belge yazılmış olabilir`, ayrinti: `${yazilan}. Netsis'e elle girmeyin; yeniden aktarınca kesinleşir.` }
    return a.basarisiz > 0
      ? { tur: 'sorun', metin: `${a.basarisiz} belge yazılamadı`, ayrinti: a.atlanan > 0 ? `${yazilan}, ${a.atlanan} uyarılı belge bekliyor` : yazilan }
      : { tur: 'uyari', metin: `${a.atlanan} uyarılı belge bekliyor`, ayrinti: yazilan }
  }
  const k = p.kontrol
  if (!k) return { tur: 'yok', metin: 'Kontrol edilmedi' }
  if (!k.guncel) return { tur: 'eski', metin: 'Veri değişti, yeniden kontrol edin' }
  const ayrinti = k.sorunlar.join(' ') || undefined
  if (!k.torbaTutuyor) return { tur: 'sorun', metin: 'Torba tutmuyor', ayrinti }
  const hata = k.durumlar.Hata ?? 0
  if (hata > 0) return { tur: 'sorun', metin: `${hata} belge aktarılamaz`, ayrinti }
  if (p.hesap !== 'COMPLETED') return { tur: 'bekliyor', metin: 'Hesap bekliyor' }
  const uyari = k.durumlar.Uyari ?? 0
  if (uyari > 0) return { tur: 'uyari', metin: `${uyari} uyarı` }
  const hazir = k.durumlar.Hazir ?? 0
  return hazir === 0 && (k.durumlar.Aktarilmis ?? 0) > 0 ? { tur: 'aktarilmis', metin: "Netsis'te kayıtlı" } : { tur: 'hazir', metin: 'Hazır' }
}

/** Şimdi aktarılabilir mi? Hatalı belgesi olan pozisyonun diğer belgeleri yine aktarılabilir. */
export function aktarilabilir(p: PozisyonDurumu) {
  const k = p.kontrol
  if (p.hesap !== 'COMPLETED' || p.yenidenKaydet || !k?.guncel || !k.torbaTutuyor || suruyorMu(p)) return false
  return (k.durumlar.Hazir ?? 0) + (k.durumlar.Uyari ?? 0) > 0 || kesinlesmeli(p)
}

/** Onay penceresindeki toplamlar. */
export function aktarimOzeti(l: PozisyonDurumu[]) {
  const say = (d: string) => l.reduce((t, p) => t + (p.kontrol?.durumlar[d] ?? 0), 0)
  return { pozisyon: l.length, hazir: say('Hazir'), uyari: say('Uyari'), hata: say('Hata'), kayitli: say('Aktarilmis'), kasaNet: Math.round(l.reduce((t, p) => t + (p.kontrol?.kasaNet ?? 0), 0) * 100) / 100 }
}

/** Kontrol satırının aktarım sonucu; faturanın ayrı yazılan nakdi faturanın yanında gösterilir. */
export function satirBelgesi(s: KontrolSatiri, belgeler: AktarimBelgesi[]) {
  const ayni = belgeler.filter((b) => b.belgeNo === (s.belgeNo ?? '') && b.cariKod === (s.cariKod ?? '') && (b.tur === s.tur || (s.tur === 'fatura' && b.tur === 'nakit')))
  return ayni.find((b) => b.durum !== 'YAZILDI' && b.durum !== 'KAYITLI') ?? ayni[0]
}

export const HESAP_ADI = { COMPLETED: 'Kapandı', DRAFT: 'Yarım kaldı' } as const
