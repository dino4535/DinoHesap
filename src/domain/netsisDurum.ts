import type { AktarimBelgesi, AktarimIsi, BelgeTuru, KontrolSatiri, NetsisAyar, PozisyonDurumu, SatirDurumu, SubeAyari, Toplam } from '../data/netsis'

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
    if (a.durum === 'YARIDA' && geri) return { tur: 'sorun', metin: 'Geri alma yarıda kaldı', ayrinti: `${a.mesaj ?? ''} Kalan belgeleri Belgeler düğmesinden yeniden geri alın.`.trim() }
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
  if (!k) return { tur: 'yok', metin: 'Netsis kontrolü yapılmadı', ayrinti: p.hesap === 'COMPLETED' ? 'Hesap kapandı, onay gerekmiyor. Kontrol yapılınca aktarılabilir.' : undefined }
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
  const ayni = belgeler.filter((b) => (!s.pozisyon || !b.pozisyon || s.pozisyon === b.pozisyon) && b.belgeNo === (s.belgeNo ?? '') && b.cariKod === (s.cariKod ?? '') && (b.tur === s.tur || (s.tur === 'fatura' && b.tur === 'nakit')))
  return ayni.find((b) => b.durum !== 'YAZILDI' && b.durum !== 'KAYITLI') ?? ayni[0]
}

export const HESAP_ADI = { COMPLETED: 'Kapandı', DRAFT: 'Yarım kaldı' } as const

export const TUR_ADI: Record<BelgeTuru, string> = { fatura: 'Fatura', tahsilat: 'Tahsilat', duzeltme: 'Düzeltme' }
export const TURLER = Object.keys(TUR_ADI) as BelgeTuru[]

/** Belgenin dökümdeki yeri; "yazilmaz" Netsis'e hiç gitmeyenlerdir (havale, banka, iptal). */
export type BelgeGrubu = 'yazilacak' | 'uyari' | 'sorunlu' | 'kayitli' | 'yazilmaz'
export const GRUPLAR: Array<{ grup: BelgeGrubu; ad: string; tur: SonucTuru; durumlar: SatirDurumu[] }> = [
  { grup: 'yazilacak', ad: 'Yazılacak', tur: 'hazir', durumlar: ['Hazir'] },
  { grup: 'uyari', ad: 'Uyarılı', tur: 'uyari', durumlar: ['Uyari'] },
  { grup: 'sorunlu', ad: 'Aktarılamaz', tur: 'sorun', durumlar: ['Hata'] },
  { grup: 'kayitli', ad: "Netsis'te", tur: 'aktarilmis', durumlar: ['Aktarilmis'] },
  { grup: 'yazilmaz', ad: 'Yazılmaz', tur: 'bekliyor', durumlar: ['Haric', 'Iptal'] },
]
export const satirGrubu = (d: SatirDurumu) => GRUPLAR.find((g) => g.durumlar.includes(d))!

const kurus = (n: number) => Math.round(n * 100) / 100
const topla = (l: Array<Toplam | undefined>): Toplam =>
  l.reduce<Toplam>((t, x) => (x ? { adet: t.adet + x.adet, tutar: kurus(t.tutar + x.tutar), kasa: kurus(t.kasa + x.kasa) } : t), { adet: 0, tutar: 0, kasa: 0 })

/** Pozisyonların belgeleri: her tür için toplam ve gruplara dağılım. */
export function belgeDokumu(l: PozisyonDurumu[]) {
  const satirlar = TURLER.map((tur) => {
    const gruplar = Object.fromEntries(GRUPLAR.map((g) => [g.grup, topla(l.flatMap((p) => g.durumlar.map((d) => p.kontrol?.turler?.[tur]?.[d])))])) as Record<BelgeGrubu, Toplam>
    return { tur, gruplar, toplam: topla(Object.values(gruplar)) }
  })
  const gruplar = Object.fromEntries(GRUPLAR.map((g) => [g.grup, topla(satirlar.map((s) => s.gruplar[g.grup]))])) as Record<BelgeGrubu, Toplam>
  return { satirlar, gruplar, toplam: topla(satirlar.map((s) => s.toplam)) }
}

/** Torba ile kasaya yazılacak tutar yalnızca torbası girilmiş ve kontrolü güncel pozisyonlarda karşılaştırılır. */
export function kasaOzeti(l: PozisyonDurumu[]) {
  const dahil = l.filter((p) => p.torba != null && !p.yenidenKaydet && p.kontrol?.guncel)
  const top = (f: (p: PozisyonDurumu) => number) => kurus(dahil.reduce((t, p) => t + f(p), 0))
  const torba = top((p) => p.torba!)
  const kasa = top((p) => p.kontrol!.kasayaYazilacak)
  const net = top((p) => p.kontrol!.kasaNet)
  return { torba, kasa, fark: kurus(kasa - torba), temsilci: kurus(net - kasa), net, dahil: dahil.length, haric: l.length - dahil.length }
}

export type PozisyonGrubu = 'aktarilabilir' | 'sorunlu' | 'bekleyen' | 'aktarilan'
export const POZISYON_GRUPLARI: Array<{ grup: PozisyonGrubu; ad: string }> = [
  { grup: 'aktarilabilir', ad: 'Aktarılabilir' },
  { grup: 'sorunlu', ad: 'Sorunlu' },
  { grup: 'bekleyen', ad: 'Bekleyen' },
  { grup: 'aktarilan', ad: 'Aktarılan' },
]
/** Bir pozisyon hem sorunlu hem aktarılabilir olabilir: hatalı belgesi dışındakiler yazılabilir. */
export function pozisyonGruplari(p: PozisyonDurumu): PozisyonGrubu[] {
  const { tur } = pozisyonSonucu(p)
  const g: PozisyonGrubu[] = []
  if (aktarilabilir(p)) g.push('aktarilabilir')
  if (tur === 'sorun') g.push('sorunlu')
  if (tur === 'bekliyor' || tur === 'yok' || tur === 'eski' || tur === 'suruyor') g.push('bekleyen')
  if (tur === 'aktarilmis') g.push('aktarilan')
  return g
}

export const aranan = (metin: string, ...alanlar: Array<string | null | undefined>) => {
  const a = metin.trim().toLocaleLowerCase('tr')
  return !a || alanlar.some((x) => (x ?? '').toLocaleLowerCase('tr').includes(a))
}

export const isSonucu = (x: AktarimIsi): { ad: string; tur: SonucTuru } =>
  ({
    SIRADA: { ad: 'Sırada', tur: 'suruyor' },
    SURUYOR: { ad: 'Sürüyor', tur: 'suruyor' },
    TAMAM: { ad: 'Tamamlandı', tur: 'aktarilmis' },
    EKSIK: { ad: 'Eksik kaldı', tur: 'uyari' },
    HATA: { ad: 'Başarısız', tur: 'sorun' },
    YARIDA: { ad: 'Yarıda kaldı', tur: 'sorun' },
    GERIALINDI: { ad: 'Geri alındı', tur: 'bekliyor' },
  })[x.durum] as { ad: string; tur: SonucTuru }

/** Kaydetmeden önce doldurulması gereken alanlar. */
export const ZORUNLU_ALANLAR: Array<keyof SubeAyari> = ['sube', 'kasa', 'satisHesabi', 'kdvHesabi', 'ozelMatrahHesabi']
export const eksikAlanlar = (s: SubeAyari | undefined) => ZORUNLU_ALANLAR.filter((k) => String(s?.[k] ?? '').trim() === '')
/** Kutudan gelen "4" ile kayıtlı 4 aynı sayılır. */
export const ayarDegisti = (a: NetsisAyar, b: NetsisAyar) => {
  const duz = (x: NetsisAyar) => JSON.stringify({
    sirket: x.sirket,
    otomatik: x.otomatikAktar === true,
    cari: x.cariVeritabani ?? '',
    odeme: Object.entries(x.odemeKodlari).filter(([, v]) => v).sort(),
    depolar: Object.entries(x.depolar).sort().map(([k, v]) => [k, Object.entries(v).map(([n, d]) => [n, String(d ?? '')]).sort()]),
  })
  return duz(a) !== duz(b)
}
