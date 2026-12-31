import type { EslesmeSatiri, Sonuc, SubeOzeti } from '../data/faturaEslestirme'

/** Önce işe yarayanlar; sıra ekrandaki düğmelerin sırasıdır. */
export const SORUNLAR: Sonuc[] = ['NETSIS_YOK', 'ELOGO_YOK', 'RED', 'IPTAL', 'HATALI', 'TUTAR_FARKLI']
const DIGER: Sonuc[] = ['TAMAM', 'GECERSIZ', 'KAGIT', 'BAKILMADI']
/** tur, netsis-rozet sınıfıdır. */
export const SONUC: Record<Sonuc, { ad: string; tur: string }> = {
  NETSIS_YOK: { ad: "Netsis'te yok", tur: 'sorun' },
  ELOGO_YOK: { ad: "e-Logo'da yok", tur: 'sorun' },
  RED: { ad: 'Reddedildi', tur: 'sorun' },
  IPTAL: { ad: 'İptal edildi', tur: 'sorun' },
  HATALI: { ad: 'Zarf hatalı', tur: 'sorun' },
  TUTAR_FARKLI: { ad: 'Tutar farklı', tur: 'uyari' },
  TAMAM: { ad: 'Tamam', tur: 'aktarilmis' },
  GECERSIZ: { ad: "Geçersiz, Netsis'te de yok", tur: 'eski' },
  KAGIT: { ad: 'e-Belge numarası değil', tur: 'eski' },
  BAKILMADI: { ad: "e-Logo'da bakılmadı", tur: '' },
}
const YANIT = { 0: 'Yanıt yok', 1: 'Kabul edildi', 2: 'Reddedildi', 3: 'Otomatik kabul', 4: 'Yanıt gerekmez ya da iade' } as const

const say = (l: SubeOzeti[], s: Sonuc) => l.reduce((t, x) => t + (x.sayilar[s] ?? 0), 0)
export const sorunSayisi = (o: Pick<SubeOzeti, 'sayilar'>) => SORUNLAR.reduce((t, s) => t + (o.sayilar[s] ?? 0), 0)
/** Seçilen şubenin (boşsa hepsinin) sonuç düğmeleri; sayısı sıfır olan görünmez. */
export function sonucDugmeleri(ozet: SubeOzeti[], sube: string) {
  const l = sube ? ozet.filter((x) => (x.sube === null ? 'BELIRSIZ' : String(x.sube)) === sube) : ozet
  return [
    { anahtar: 'SORUNLU' as const, ad: 'Sorunlu', adet: l.reduce((t, x) => t + sorunSayisi(x), 0) },
    ...[...SORUNLAR, ...DIGER].map((s) => ({ anahtar: s, ad: SONUC[s].ad, adet: say(l, s) })).filter((x) => x.adet > 0),
    { anahtar: 'HEPSI' as const, ad: 'Hepsi', adet: l.reduce((t, x) => t + x.toplam, 0) },
  ]
}

/** e-Logo sütununun altındaki açıklama: belge türü, alıcı yanıtı, zarf durumu */
export function elogoAyrintisi(x: EslesmeSatiri): string {
  if (!x.tur) return ''
  const tamam = x.kod === 1300 || x.kod === 40
  return [x.tur === 'E_ARSIV' ? 'e-Arşiv' : 'e-Fatura', x.yanit === null ? '' : YANIT[x.yanit], tamam ? '' : x.aciklama].filter(Boolean).join(', ')
}
/** Numaranın Netsis'te atılan hanesi görünsün diye iki yazılış yan yana verilir. */
export const numaralar = (x: Pick<EslesmeSatiri, 'netsisNo' | 'resmiNo'>) => ({ ust: x.resmiNo || x.netsisNo, alt: x.netsisNo ? `Netsis: ${x.netsisNo}` : "Netsis'te yok" })
