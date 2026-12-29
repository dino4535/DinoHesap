import type { KontrolFaturasi, Sorun, Varlik } from '../data/faturaKontrol'
import { aranan } from './netsisDurum'

export const SORUN_ADI: Record<Sorun, string> = {
  ELOGO_YOK: "e-Logo'da yok",
  ELOGO_HATA: "e-Logo'da hatalı",
  ELOGO_IPTAL: "e-Logo'da iptal, dosyada geçerli",
  IPTAL_GECERLI: "Dosyada iptal, e-Logo'da geçerli",
  NETSIS_YOK: "Netsis'te yok",
  NETSIS_FAZLA: "Dosyada iptal, Netsis'te var",
}
export type KontrolSuzgeci = 'sorunlu' | 'hepsi' | Sorun

const topla = (l: KontrolFaturasi[]) => ({
  adet: l.length,
  tutar: Math.round(l.reduce((t, x) => t + x.tutar, 0) * 100) / 100,
})
const say = (l: Varlik[]) => {
  const n = { VAR: 0, YOK: 0, BILINMIYOR: 0 }
  for (const x of l) n[x]++
  return n
}
const sorunlular = (l: KontrolFaturasi[]) => l.filter((x) => x.sorunlar.length > 0)

export const kontrolOzeti = (l: KontrolFaturasi[]) => ({
  toplam: topla(l),
  elogo: say(l.map((x) => x.elogo.varlik)),
  netsis: say(l.map((x) => x.netsis)),
  sorunlu: topla(sorunlular(l)),
})

export function suzgecler(l: KontrolFaturasi[]): Array<{ anahtar: KontrolSuzgeci; ad: string; adet: number }> {
  return [
    { anahtar: 'sorunlu', ad: 'Sorunlu', adet: sorunlular(l).length },
    ...(Object.keys(SORUN_ADI) as Sorun[])
      .map((s) => ({ anahtar: s, ad: SORUN_ADI[s], adet: l.filter((x) => x.sorunlar.includes(s)).length }))
      .filter((x) => x.adet > 0),
    { anahtar: 'hepsi', ad: 'Hepsi', adet: l.length },
  ]
}
export const faturaSuz = (l: KontrolFaturasi[], suzgec: KontrolSuzgeci, ara: string) =>
  (suzgec === 'hepsi' ? l : suzgec === 'sorunlu' ? sorunlular(l) : l.filter((x) => x.sorunlar.includes(suzgec))).filter(
    (x) => aranan(ara, x.faturaNo, x.unvan, x.cariKod, x.pozisyon, x.temsilci),
  )

/** e-Faturada 1300, e-Arşivde 40: GİB'de tamam. */
const TAMAM = [1300, 40]
/** tur, netsis-rozet sınıfıdır. */
export function elogoHucresi({ elogo: e, sorunlar }: KontrolFaturasi): { tur: string; metin: string; alt: string } {
  if (e.varlik === 'BILINMIYOR') return { tur: '', metin: 'Bakılmadı', alt: '' }
  if (e.varlik === 'YOK') return { tur: sorunlar.includes('ELOGO_YOK') ? 'sorun' : '', metin: 'Yok', alt: '' }
  if (e.iptal) return { tur: sorunlar.includes('ELOGO_IPTAL') ? 'sorun' : 'eski', metin: 'İptal edildi', alt: '' }
  if (sorunlar.includes('ELOGO_HATA')) return { tur: 'sorun', metin: 'Hatalı', alt: e.aciklama }
  if (sorunlar.includes('IPTAL_GECERLI')) return { tur: 'sorun', metin: 'Geçerli', alt: e.aciklama }
  return e.kod !== null && TAMAM.includes(e.kod) ? { tur: 'aktarilmis', metin: 'Var', alt: '' } : { tur: 'hazir', metin: 'Var', alt: e.aciklama }
}
export function netsisHucresi({ netsis, sorunlar }: KontrolFaturasi): { tur: string; metin: string } {
  if (netsis === 'BILINMIYOR') return { tur: '', metin: 'Bakılamadı' }
  const sorun = sorunlar.includes('NETSIS_YOK') || sorunlar.includes('NETSIS_FAZLA')
  return netsis === 'VAR'
    ? { tur: sorun ? 'sorun' : 'aktarilmis', metin: 'Var' }
    : { tur: sorun ? 'sorun' : '', metin: 'Yok' }
}
