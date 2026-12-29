import type { KasaGunu, LoomisGonderimi, NakitSatiri, YeniGonderim } from '../data/nakit'
import { DEPOLAR, depotLabel } from './depo'
import { formatDateTr, formatMoney } from './format'
import { aranan } from './netsisDurum'

export type Aralik = { bas: string; bit: string; depo: string }
export type NakitDurumu = 'depoda' | 'gonderildi' | 'kapanmadi' | 'yok'
export type NakitSuzgeci = 'hepsi' | 'depoda' | 'gonderilen' | 'kapanmayan'

const EN_COK_GUN = 92
const kurus = (n: number) => Math.round(n * 100) / 100
const topla = <T>(l: T[], f: (x: T) => number) => kurus(l.reduce((t, x) => t + f(x), 0))

/* Tarih ve depo */

export const bugun = (simdi = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(simdi)
export function gunEkle(gun: string, n: number) {
  const d = new Date(`${gun}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export function varsayilanAralik(tarih: string, bugunku: string) {
  // Gönderimler bugünün tarihiyle yazılır; seçili gün yakınsa aralık bugüne uzar ki listede görünsünler.
  const gun = tarih || bugunku
  return { bas: gunEkle(gun < bugunku ? gun : bugunku, -6), bit: gun < gunEkle(bugunku, -45) ? gun : bugunku }
}
/** Sorulamayacak aralığın nedeni; sorun yoksa boş metin. */
export function aralikHatasi(bas: string, bit: string) {
  if (!bas || !bit) return 'Başlangıç ve bitiş tarihini seçin.'
  if (bas > bit) return 'Başlangıç tarihi bitişten sonra olamaz.'
  return (Date.parse(bit) - Date.parse(bas)) / 86_400_000 >= EN_COK_GUN ? `En çok ${EN_COK_GUN} gün seçilebilir.` : ''
}
export const depoSirasi = (a: string, b: string) => depotLabel(a).localeCompare(depotLabel(b), 'tr')
export function depoListesi(dosyalar: Array<{ depotCode?: string }>, secili: string) {
  const l = new Set([...dosyalar.map((f) => (f.depotCode ?? '').trim()), secili].filter(Boolean))
  return (l.size > 0 ? [...l] : DEPOLAR.map(([kod]) => kod as string)).sort(depoSirasi)
}

/* Günlük nakit */

export const satirAnahtari = (s: Pick<NakitSatiri, 'depo' | 'tarih' | 'pozisyon'>) => `${s.depo}|${s.tarih}|${s.pozisyon}`
export const nakitDurumu = (s: NakitSatiri): NakitDurumu => (s.loomis ? 'gonderildi' : s.nakit === null ? 'kapanmadi' : kurus(s.nakit) > 0 ? 'depoda' : 'yok')

export function nakitToplami(l: NakitSatiri[]) {
  const nakit = topla(l, (s) => s.nakit ?? 0)
  const gonderilen = topla(l, (s) => (s.loomis ? (s.nakit ?? 0) : 0))
  return { hesap: l.length, nakit, depoda: kurus(nakit - gonderilen), gonderilen, banka: topla(l, (s) => s.banka), kapanmayan: l.filter((s) => nakitDurumu(s) === 'kapanmadi').length }
}

/** Gün ve depo başına bir bölüm: her şubenin parası ayrıdır, aynı günde bile toplanmaz. */
export function gunlereAyir(l: NakitSatiri[]) {
  const bolumler = new Map<string, NakitSatiri[]>()
  for (const s of l) {
    const anahtar = `${s.tarih}|${s.depo}`
    const b = bolumler.get(anahtar)
    if (b) b.push(s)
    else bolumler.set(anahtar, [s])
  }
  return [...bolumler]
    .map(([anahtar, satirlar]) => ({ anahtar, tarih: satirlar[0].tarih, depo: satirlar[0].depo, satirlar: satirlar.sort((a, b) => a.pozisyon.localeCompare(b.pozisyon, 'tr', { numeric: true })) }))
    .sort((a, b) => b.tarih.localeCompare(a.tarih) || depoSirasi(a.depo, b.depo))
}
export const depolaraAyir = <T extends { depo: string }>(l: T[]) => [...new Set(l.map((x) => x.depo))].sort(depoSirasi).map((depo) => ({ depo, kayitlar: l.filter((x) => x.depo === depo) }))

const SUZGEC_DURUMU: Record<Exclude<NakitSuzgeci, 'hepsi'>, NakitDurumu> = { depoda: 'depoda', gonderilen: 'gonderildi', kapanmayan: 'kapanmadi' }
const arananlar = (l: NakitSatiri[], ara: string) => l.filter((s) => aranan(ara, s.pozisyon, s.temsilci))
const suzgeceUyar = (s: NakitSatiri, suzgec: NakitSuzgeci) => suzgec === 'hepsi' || nakitDurumu(s) === SUZGEC_DURUMU[suzgec]

export const nakitSuz = (l: NakitSatiri[], suzgec: NakitSuzgeci, ara: string) => arananlar(l, ara).filter((s) => suzgeceUyar(s, suzgec))
export function durumSayilari(l: NakitSatiri[], ara: string): Record<NakitSuzgeci, number> {
  const uyan = arananlar(l, ara)
  const say = (x: NakitSuzgeci) => uyan.filter((s) => suzgeceUyar(s, x)).length
  return { hepsi: uyan.length, depoda: say('depoda'), gonderilen: say('gonderilen'), kapanmayan: say('kapanmayan') }
}

/* Seçim: bir gönderim tek depodan yapılır. */

export const gecerliSecim = (l: NakitSatiri[], secili: ReadonlySet<string>) => l.filter((s) => nakitDurumu(s) === 'depoda' && secili.has(satirAnahtari(s)))
export const secimDeposu = (secilenler: NakitSatiri[]) => secilenler[0]?.depo ?? ''
export function secimiDegistir(secili: ReadonlySet<string>, l: NakitSatiri[], evet: boolean) {
  const y = new Set(secili)
  for (const s of l) {
    if (evet) y.add(satirAnahtari(s))
    else y.delete(satirAnahtari(s))
  }
  return y
}
/** Bir günün ya da listenin toplu seçimi. Hangi deponun isteneceği belli değilse hiçbiri seçilmez (cokDepo). */
export function topluSecim(l: NakitSatiri[], secili: ReadonlySet<string>, depo: string): { satirlar: NakitSatiri[]; cokDepo: boolean; durum: 'bos' | 'kismen' | 'hepsi' } {
  const uygun = l.filter((s) => nakitDurumu(s) === 'depoda' && (!depo || s.depo === depo))
  if (new Set(uygun.map((s) => s.depo)).size > 1) return { satirlar: [], cokDepo: true, durum: 'bos' }
  const n = uygun.filter((s) => secili.has(satirAnahtari(s))).length
  return { satirlar: uygun, cokDepo: false, durum: n === 0 ? 'bos' : n === uygun.length ? 'hepsi' : 'kismen' }
}

/* Loomis gönderimi */

export const gonderimOzeti = (l: NakitSatiri[]) => ({
  hesap: l.length,
  gun: new Set(l.map((s) => s.tarih)).size,
  toplam: topla(l, (s) => s.nakit ?? 0),
  sonGun: l.reduce((t, s) => (s.tarih > t ? s.tarih : t), ''),
})
export function gonderimHatasi(tarih: string, sonGun: string, bugunku: string) {
  if (!tarih) return 'Gönderim tarihini seçin.'
  if (tarih > bugunku) return 'Gönderim tarihi ileri bir gün olamaz.'
  return tarih < sonGun ? `Gönderim tarihi, seçilen son gün olan ${formatDateTr(sonGun)} tarihinden önce olamaz.` : ''
}
export const yeniGonderim = (l: NakitSatiri[], x: { tarih: string; fisNo: string; aciklama: string }): YeniGonderim => ({
  depo: secimDeposu(l),
  tarih: x.tarih,
  fisNo: x.fisNo.trim(),
  aciklama: x.aciklama.trim(),
  satirlar: l.map((s) => ({ tarih: s.tarih, pozisyon: s.pozisyon, tutar: s.nakit ?? 0 })),
})
export function loomisOzeti(l: LoomisGonderimi[]) {
  const gecerli = l.filter((g) => !g.iptal)
  return { adet: gecerli.length, toplam: topla(gecerli, (g) => g.toplam), geriAlinan: l.length - gecerli.length }
}

/* Başlangıç tutarı */

/** "40.000" kırk bindir. Anlaşılmayan metin 0 sayılmaz, null döner. */
export function tutarCoz(metin: string) {
  const t = metin.replace(/[₺\s]|TL\s*$/gi, '')
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t) || /^\d+(,\d{1,2})?$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'))
  return /^\d+\.\d{1,2}$/.test(t) ? Number(t) : null
}
export const tutarMetni = (n: number) => n.toFixed(2).replace('.', ',')

/* Netsis kasası */

/** Netsis kasasının o günün başındaki bakiyesi, devir dahil; o gün okunmadıysa null. */
export function netsisAcilisi(gunler: KasaGunu[], tarih: string) {
  const g = gunler.find((x) => x.tarih === tarih)
  return g && g.netsisBakiye !== null && g.netsisGiris !== null && g.netsisCikis !== null ? kurus(g.netsisBakiye - g.netsisGiris + g.netsisCikis) : null
}
export const hareketliMi = (g: KasaGunu) => [g.nakit, g.banka, g.loomis, g.netsisGiris, g.netsisCikis, g.acikHesap].some((x) => !!x)

/**
 * Bir günün farkını sözle anlatır. Farkın o günkü değişimi giriş farkı eksi çıkış farkıdır;
 * kalan kısım önceki günlerden, başlangıç gününde ise başlangıç tutarından gelir.
 */
export function farkAciklamasi(g: KasaGunu, baslangicTarihi: string): { girisFarki: number | null; cikisFarki: number | null; oncekiFark: number | null; cumleler: string[] } {
  const bos = { girisFarki: null, cikisFarki: null, oncekiFark: null }
  if (g.depodaki === null) return { ...bos, cumleler: [baslangicTarihi ? 'Başlangıç gününden önce. Bu günün nakdi hesaba katılmaz.' : 'İlk kapanan hesaptan önce. Depodaki nakit hesaplanmadı.'] }
  if (g.netsisGiris === null || g.netsisCikis === null || g.fark === null) return { ...bos, cumleler: ['Netsis bilgisi alınamadığı için karşılaştırılamadı.'] }

  // "+ 0", eksi sıfırı sıfıra çevirir.
  const girisFarki = kurus(g.netsisGiris - g.nakit - g.banka) + 0
  const cikisFarki = kurus(g.netsisCikis - g.banka - g.loomis) + 0
  const oncekiFark = kurus(g.fark - girisFarki + cikisFarki) + 0
  const cumleler: string[] = []

  if (girisFarki < 0) cumleler.push(`Netsis'e ${formatMoney(-girisFarki)} eksik giriş var: ${g.aktarilmayan > 0 ? `${g.aktarilmayan} hesap aktarılmamış` : "kapanan hesapların hepsi aktarılmış, Netsis'teki kasa kayıtlarına bakın"}.`)
  if (girisFarki > 0) cumleler.push(`Netsis'te ${formatMoney(girisFarki)} fazla giriş var: bu tutar günün kapanan hesaplarında yok.`)

  const cikislar = [g.banka ? `bankaya yatan ${formatMoney(g.banka)}` : '', g.loomis ? `Loomis'e giden ${formatMoney(g.loomis)}` : ''].filter(Boolean).join(' ve ')
  if (cikisFarki < 0) cumleler.push(g.netsisCikis === 0 ? `${cikislar[0].toUpperCase()}${cikislar.slice(1)} için Netsis'te çıkış girilmemiş.` : `Netsis'te ${formatMoney(-cikisFarki)} eksik çıkış var: ${cikislar}, Netsis'e girilen çıkış ${formatMoney(g.netsisCikis)}.`)
  if (cikisFarki > 0) cumleler.push(`Netsis'te ${formatMoney(cikisFarki)} fazla çıkış var: ${cikislar || "bu gün bankaya yatan ya da Loomis'e giden para yok"}, Netsis'e girilen çıkış ${formatMoney(g.netsisCikis)}.`)

  if (girisFarki !== 0 && girisFarki === cikisFarki) cumleler.push('Bu iki fark birbirini götürüyor; bu gün yeni fark oluşmadı.')
  if (oncekiFark !== 0) cumleler.push(g.tarih === baslangicTarihi ? `Başlangıç tutarı ile Netsis'in o günkü açılış bakiyesi arasındaki fark: ${formatMoney(oncekiFark)}.` : `Önceki günlerden gelen fark: ${formatMoney(oncekiFark)}.`)
  if (cumleler.length === 0) cumleler.push('Fark yok. Netsis kasası depodaki nakitle aynı.')
  if (g.acikHesap > 0) cumleler.push(`${g.acikHesap} hesap henüz kapanmadı; nakitleri hesaba katılmadı.`)
  return { girisFarki, cikisFarki, oncekiFark, cumleler }
}
