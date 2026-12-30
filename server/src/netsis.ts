import mssql from 'mssql'
import { sha256, dosyaOku } from './satisDosyasi.js'
import type { Db } from './ortak.js'
import type { RawCollection, RawInvoice, RawSalesFile } from './satisKayit.js'
import { metin, tahsilatAnahtari } from './yukleme.js'

// ---- ayarlar

export type SubeAyari = {
  sube: number
  kasa: string
  kasaSubesi: number | null
  depo: number
  proje: string
  satisHesabi: string
  kdvHesabi: string
  ozelMatrahHesabi: string
  /** Boşsa iskontolu fatura aktarılmaz. Eski kayıtlı ayarda bulunmaz. */
  iskontoHesabi?: string
  cariHesapOneki: string
}
export type NetsisAyar = { sirket: string; depolar: Record<string, SubeAyari>; odemeKodlari: Record<string, string>; /** Hesap kapanınca temiz pozisyonu kendiliğinden aktar. */ otomatikAktar?: boolean; /** Bakiye ve cari aramanın baktığı Netsis veritabanı; boşsa kurulumdaki (CARI_SQL_DATABASE). */ cariVeritabani?: string }

const sube = (no: number, kasa: string): SubeAyari => {
  const s = String(no).padStart(2, '0')
  return {
    sube: no, kasa, kasaSubesi: 0, depo: 0, proje: '1',
    satisHesabi: `600-${s}-01-0001`, kdvHesabi: `391-${s}-01-0003`, ozelMatrahHesabi: `391-${s}-01-0004`, cariHesapOneki: `120-${s}-99-`,
  }
}
export const ODEME_TIPLERI = ['Nakit', 'Havale', 'NakitVeHavale', 'Vadeli'] as const
export const VARSAYILAN_AYAR: NetsisAyar = {
  sirket: 'TEST2026',
  depolar: { DIST2F: sube(2, 'MAN01'), DIST2K: sube(4, 'GAZ01'), DIST28: sube(7, 'SAL01') },
  odemeKodlari: {},
}

const yazi = (v: unknown, n = 40) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
const tam = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : null)

/** C# servisindeki kuralla aynı: harf, rakam, alt çizgi. */
export const VERITABANI_ADI = /^[\p{L}\p{N}_]{1,64}$/u
export const ADSIZ = 'Veritabanı adını yazın: yalnızca harf, rakam ve alt çizgi, örneğin TEST2026'

/** Aynı Netsis kasası seçilmiş öbür depolar. Her şubenin kasası ayrıdır; ortaksa paraları karışır. */
export function kasayiPaylasanlar(depolar: Record<string, SubeAyari>, depo: string) {
  const kasa = (d: string) => depolar[d].kasa.trim().toUpperCase()
  return Object.keys(depolar).filter((d) => d !== depo && kasa(d) === kasa(depo))
}

/** Ekrandan gelen ayarı denetler; eksik ya da hatalıysa Türkçe hata fırlatır. */
export function ayarDenetle(x: unknown): NetsisAyar {
  const a = (x && typeof x === 'object' ? x : {}) as Partial<Record<keyof NetsisAyar, unknown>>
  const sirket = yazi(a.sirket)
  const cariVeritabani = yazi(a.cariVeritabani, 64)
  if (!VERITABANI_ADI.test(sirket) || (cariVeritabani && !VERITABANI_ADI.test(cariVeritabani))) throw new Error(ADSIZ)
  const depolar: Record<string, SubeAyari> = {}
  for (const [kod, v] of Object.entries((a.depolar ?? {}) as Record<string, Partial<Record<keyof SubeAyari, unknown>>>)) {
    const no = tam(v?.sube)
    const kasa = yazi(v?.kasa, 15)
    if (no == null || !kasa) throw new Error(`${kod}: şube ve kasa kodu zorunlu`)
    depolar[kod] = {
      sube: no, kasa, kasaSubesi: tam(v.kasaSubesi), depo: tam(v.depo) ?? 0, proje: yazi(v.proje, 15) || '1',
      satisHesabi: yazi(v.satisHesabi), kdvHesabi: yazi(v.kdvHesabi), ozelMatrahHesabi: yazi(v.ozelMatrahHesabi), iskontoHesabi: yazi(v.iskontoHesabi), cariHesapOneki: yazi(v.cariHesapOneki),
    }
    if (!depolar[kod].satisHesabi || !depolar[kod].kdvHesabi || !depolar[kod].ozelMatrahHesabi) throw new Error(`${kod}: satış, KDV ve özel matrah hesapları zorunlu`)
  }
  for (const kod of Object.keys(depolar)) {
    const [ortak] = kasayiPaylasanlar(depolar, kod)
    if (ortak) throw new Error(`${depolar[ortak].kasa} kasası hem ${kod} hem ${ortak} için seçilmiş. Her şubenin kasası ayrı olmalı.`)
  }
  const kodlar = (a.odemeKodlari ?? {}) as Record<string, unknown>
  return { sirket, ...(cariVeritabani ? { cariVeritabani } : {}), depolar, otomatikAktar: a.otomatikAktar === true, odemeKodlari: Object.fromEntries(ODEME_TIPLERI.map((t) => [t, yazi(kodlar[t], 8)]).filter(([, k]) => k)) }
}

export async function ayarOku(db: Db): Promise<NetsisAyar> {
  const r = await db.request().query('SELECT AyarJson FROM dbo.NetsisAyar WHERE Id = 1')
  const j = r.recordset?.[0]?.AyarJson as string | undefined
  return j ? (JSON.parse(j) as NetsisAyar) : VARSAYILAN_AYAR
}

/** Şema kurulmadan önce de çağrılabilir. */
export async function cariVeritabaniOku(db: Db): Promise<string> {
  const r = await db.request().query("IF OBJECT_ID('dbo.NetsisAyar', 'U') IS NOT NULL EXEC('SELECT AyarJson FROM dbo.NetsisAyar WHERE Id = 1')")
  const j = r.recordset?.[0]?.AyarJson as string | undefined
  return (j && (JSON.parse(j) as NetsisAyar).cariVeritabani) || ''
}

export async function ayarYaz(db: Db, a: NetsisAyar, kullanici: string) {
  await db.request().input('Ayar', mssql.NVarChar(mssql.MAX), JSON.stringify(a)).input('Kullanici', mssql.NVarChar(64), kullanici).query(`
UPDATE dbo.NetsisAyar SET AyarJson = @Ayar, UpdatedBy = @Kullanici, UpdatedAt = SYSUTCDATETIME() WHERE Id = 1;
IF @@ROWCOUNT = 0 INSERT INTO dbo.NetsisAyar (Id, AyarJson, UpdatedBy) VALUES (1, @Ayar, @Kullanici);`)
}

// ---- kontrol servisi

export class ServisHatasi extends Error {}

function servisAdresi() {
  const adres = process.env.AKTARIM_URL?.trim()
  if (!adres) throw new ServisHatasi('Netsis kontrol servisi tanımlı değil (AKTARIM_URL)')
  return adres
}
const basliklar = () => ({ 'Content-Type': 'application/json', 'X-Aktarim-Anahtar': process.env.AKTARIM_ANAHTAR?.trim() ?? '' })

export type AktarimOlayi = {
  olay: 'basladi' | 'basliyor' | 'sonuc' | 'bitti' | 'durduruldu' | 'hata'
  tur: string; belgeNo?: string; cariKod?: string; cariAd?: string; durum?: string; mesaj?: string; tutar: number; kasa: number; toplam: number
  /** Netsis'te kayıtlı bulunan belgeyi bu uygulama yazmış. */
  bizim?: boolean
}

/** Uzun işi başlatır, servisin satır satır bildirdiği adımları sırayla işler. 5 dakika ses çıkmazsa vazgeçer. */
export async function servisAkisi(yol: string, govde: string, isle: (o: AktarimOlayi) => Promise<void>) {
  const iptal = new AbortController()
  let zaman: NodeJS.Timeout | undefined
  const kur = () => {
    clearTimeout(zaman)
    zaman = setTimeout(() => iptal.abort(), 5 * 60_000)
  }
  try {
    kur()
    const r = await fetch(servisAdresi() + yol, { method: 'POST', headers: basliklar(), body: govde, signal: iptal.signal }).catch(() => {
      throw new ServisHatasi('Netsis aktarım servisine ulaşılamadı')
    })
    if (!r.ok || !r.body) {
      const veri = (await r.json().catch(() => null)) as { hata?: string } | null
      throw new ServisHatasi(veri?.hata ?? `Netsis aktarım servisi hatası (${r.status})`)
    }
    let kalan = ''
    const coz = new TextDecoder()
    for await (const parca of r.body) {
      kur()
      const satirlar = (kalan + coz.decode(parca as Uint8Array, { stream: true })).split('\n')
      kalan = satirlar.pop()!
      for (const s of satirlar) if (s.trim()) await isle(JSON.parse(s) as AktarimOlayi)
    }
  } finally {
    clearTimeout(zaman)
    iptal.abort()
  }
}

export async function servisCagir<T>(yol: string, govde?: string, enCokSaniye = 300): Promise<T> {
  const adres = servisAdresi()
  let r: Response
  try {
    r = await fetch(adres + yol, {
      method: govde ? 'POST' : 'GET',
      headers: basliklar(),
      body: govde,
      signal: AbortSignal.timeout(enCokSaniye * 1000),
    })
  } catch (e) {
    throw new ServisHatasi(e instanceof Error && e.name === 'TimeoutError' ? enCokSaniye >= 300 ? 'Netsis kontrolü 5 dakikada bitmedi' : `Netsis ${enCokSaniye} saniyede cevap vermedi. Süren bir aktarım varsa bitince yeniden deneyin.` : 'Netsis kontrol servisine ulaşılamadı')
  }
  if (r.status === 401) throw new ServisHatasi('Netsis kontrol servisi anahtarı kabul etmedi (AKTARIM_ANAHTAR)')
  const veri = (await r.json().catch(() => null)) as (T & { hata?: string }) | null
  if (!r.ok || !veri) throw new ServisHatasi(veri?.hata ?? `Netsis kontrol servisi hatası (${r.status})`)
  return veri
}

// ---- günün verisi

type Gun = { tarih: Date; depo: string }
type Hesap = { durum: string; torba: number; yenidenKaydet: boolean; duzeltmeler: string | null }
type PozisyonVerisi = { kod: string; ad: string; ozet: string; dosyaId: number; hesap?: Hesap; faturalar: Map<string, string | null>; tahsilatlar: Map<string, string | null> }

const istek = (db: Db, g: Gun) => db.request().input('Tarih', mssql.Date, g.tarih).input('Depo', mssql.NVarChar(32), g.depo)

export async function gunVerisi(db: Db, g: Gun): Promise<Map<string, PozisyonVerisi>> {
  const out = new Map<string, PozisyonVerisi>()
  const poz = await istek(db, g).query(`
SELECT p.PositionCode, p.Ozet, p.DosyaId, d.description, m.Status, m.TorbaTutari, m.YenidenKaydet, m.AdjustmentsJson
FROM dbo.SatisPozisyon p
LEFT JOIN dist2k.DIM_POSITION d ON d.position_code = p.PositionCode
LEFT JOIN dbo.Mutabakat m ON m.SourceFileDate = p.FileDate AND m.DepotCode = p.DepotCode AND m.PositionCode = p.PositionCode
WHERE p.FileDate = @Tarih AND p.DepotCode = @Depo ORDER BY p.PositionCode`)
  for (const s of poz.recordset ?? []) {
    out.set(String(s.PositionCode), {
      kod: String(s.PositionCode), ad: String(s.description ?? ''), ozet: String(s.Ozet), dosyaId: Number(s.DosyaId),
      hesap: s.Status ? { durum: String(s.Status), torba: Number(s.TorbaTutari), yenidenKaydet: Boolean(s.YenidenKaydet), duzeltmeler: s.AdjustmentsJson ?? null } : undefined,
      faturalar: new Map(), tahsilatlar: new Map(),
    })
  }
  const kayit = await istek(db, g).query(`
SELECT 'F' AS tur, i.position_code AS poz, i.invoice_code AS kod, a.AllocationsJson AS dagilim
FROM dist2k.FACT_INVOICE i LEFT JOIN dbo.InvoiceAllocations a ON a.InvoiceCode = i.invoice_code
WHERE i.source_file_date = @Tarih AND i.source_depot_code = @Depo
UNION ALL
SELECT 'T', c.position_code, c.collection_code, a.AllocationsJson
FROM dist2k.FACT_COLLECTION c LEFT JOIN dbo.PaymentAllocations a ON a.PaymentKey = c.collection_code
WHERE c.source_file_date = @Tarih AND c.source_depot_code = @Depo`)
  for (const s of kayit.recordset ?? []) {
    const p = out.get(String(s.poz))
    if (p) (s.tur === 'F' ? p.faturalar : p.tahsilatlar).set(String(s.kod), (s.dagilim as string | null) ?? null)
  }
  return out
}

/** Kontrol sonucunu etkileyen her şeyin özeti. */
export function imza(p: PozisyonVerisi, ayar: NetsisAyar, depo: string) {
  const dagilim = [...p.faturalar, ...p.tahsilatlar].filter(([, d]) => d).map(([k, d]) => `${k}=${d}`).sort()
  return sha256(JSON.stringify([p.ozet, p.dosyaId, p.faturalar.size, p.tahsilatlar.size, dagilim, p.hesap ?? null, ayar.sirket, ayar.depolar[depo] ?? null, ayar.odemeKodlari]))
}

export type KontrolSatiri = { tur: string; belgeNo?: string; cariKod?: string; cariAd?: string; islem?: string; odemeTipi?: string; durum: string; mesaj?: string; degisiklik?: string; tutar: number; kasa: number }
export type PozisyonSonucu = {
  kod: string; kasayaYazilacak: number; kasaNet: number; torba?: number; torbaTutuyor: boolean
  sorunlar: string[]; durumlar: Record<string, number>; satirlar: KontrolSatiri[]
}
type ServisSonucu = { sirket: string; uyarilar: string[]; pozisyonlar: PozisyonSonucu[] }
/** Veritabanında saklanan sonuç. */
export type SakliSonuc = PozisyonSonucu & { uyarilar: string[]; alinmayan: number }

/** Servise gidecek istek: her pozisyonun verisi kendi dosyasının aslından alınır, son ödeme tipleri eklenir. */
export async function istekHazirla(db: Db, g: Gun, ayar: NetsisAyar, pozisyonlar: Map<string, PozisyonVerisi>) {
  const subeAyari = ayar.depolar[g.depo]
  if (!subeAyari) throw new ServisHatasi(`${g.depo} deposunun Netsis şubesi tanımlı değil. Ayarlardan tanımlayın.`)
  const INVOICES: unknown[] = []
  const COLLECTIONS: unknown[] = []
  const alinmayan = new Map<string, number>()
  const isle = (x: RawInvoice | RawCollection, dosyaId: number, tur: 'faturalar' | 'tahsilatlar', kod: string, hedef: unknown[]) => {
    const poz = metin(x.POSITION?.CODE) || 'UNKNOWN'
    const p = pozisyonlar.get(poz)
    if (!p || p.dosyaId !== dosyaId) return
    // Dosyada olup veritabanında olmayan kayıt, kapanmış başka bir hesaba aittir ya da tutarsızdır; o hesapla aktarılır.
    if (!p[tur].has(kod)) return void alinmayan.set(poz, (alinmayan.get(poz) ?? 0) + 1)
    const dagilim = p[tur].get(kod)
    hedef.push(dagilim ? { ...x, DAGILIM: JSON.parse(dagilim) } : x)
  }
  for (const id of new Set(Array.from(pozisyonlar.values(), (p) => p.dosyaId))) {
    const icerik = await dosyaOku(db, id)
    if (!icerik) throw new ServisHatasi('Satış dosyasının aslı bulunamadı')
    const d = JSON.parse(icerik.toString('utf8').replace(/^\uFEFF/, '')) as RawSalesFile
    for (const x of (d.INVOICES ?? []) as RawInvoice[]) isle(x, id, 'faturalar', metin(x.CODE).slice(0, 60), INVOICES)
    for (const x of (d.COLLECTIONS ?? []) as RawCollection[]) isle(x, id, 'tahsilatlar', tahsilatAnahtari(x), COLLECTIONS)
  }
  const govde = {
    sirket: ayar.sirket, tarih: g.tarih.toISOString().slice(0, 10), sube: subeAyari, odemeKodlari: ayar.odemeKodlari,
    dosya: { INVOICES, COLLECTIONS },
    pozisyonlar: Array.from(pozisyonlar.values(), (p) => ({
      kod: p.kod,
      // Yeniden kaydedilmesi gereken taslağın torbası eskidir, karşılaştırılmaz.
      torba: p.hesap && !p.hesap.yenidenKaydet ? p.hesap.torba : null,
      ekler: ((p.hesap?.duzeltmeler ? JSON.parse(p.hesap.duzeltmeler) : []) as Array<Record<string, unknown>>).map((a) => ({ id: a.id, tip: a.type, tutar: Number(a.amount) || 0, cariKod: a.cariKod, cariAd: a.cariAd })),
    })),
  }
  return { govde, alinmayan }
}

/** Günü kontrol eder ve sonucu saklar. */
export async function kontrolEt(db: Db, g: Gun, kullanici: string) {
  const ayar = await ayarOku(db)
  const pozisyonlar = await gunVerisi(db, g)
  if (pozisyonlar.size === 0) throw new ServisHatasi('Bu gün ve depo için yüklenmiş dosya yok')
  const { govde, alinmayan } = await istekHazirla(db, g, ayar, pozisyonlar)
  const sonuc = await servisCagir<ServisSonucu>('/kontrol', JSON.stringify(govde))
  for (const s of sonuc.pozisyonlar) {
    const sakli: SakliSonuc = { ...s, uyarilar: sonuc.uyarilar, alinmayan: alinmayan.get(s.kod) ?? 0 }
    await istek(db, g)
      .input('Pozisyon', mssql.NVarChar(64), s.kod)
      .input('Sirket', mssql.NVarChar(64), sonuc.sirket)
      .input('Imza', mssql.Char(64), imza(pozisyonlar.get(s.kod)!, ayar, g.depo))
      .input('Sonuc', mssql.NVarChar(mssql.MAX), JSON.stringify(sakli))
      .input('Kullanici', mssql.NVarChar(64), kullanici)
      .query(`
UPDATE dbo.NetsisKontrol SET Sirket = @Sirket, Imza = @Imza, SonucJson = @Sonuc, Kullanici = @Kullanici, Zaman = SYSUTCDATETIME() WHERE FileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon;
IF @@ROWCOUNT = 0 INSERT INTO dbo.NetsisKontrol (FileDate, DepotCode, PositionCode, Sirket, Imza, SonucJson, Kullanici) VALUES (@Tarih, @Depo, @Pozisyon, @Sirket, @Imza, @Sonuc, @Kullanici);`)
  }
}

/** Son kontrolü güncel, hatasız, uyarısız ve torbası tutan pozisyon: kendiliğinden aktarılabilir. */
export async function temizMi(db: Db, g: Gun, pozisyon: string) {
  const p = (await gunDurumu(db, g)).pozisyonlar.find((x) => x.kod === pozisyon)
  const k = p?.kontrol
  return p?.hesap === 'COMPLETED' && !!k?.guncel && k.torbaTutuyor && k.sorunlar.length === 0 && !k.durumlar.Hata && !k.durumlar.Uyari
}

/** Belgelerin türe ve duruma göre dökümü. */
function turOzeti(satirlar: KontrolSatiri[]) {
  const o: Record<string, Record<string, { adet: number; tutar: number; kasa: number }>> = {}
  for (const s of satirlar) {
    const d = ((o[s.tur] ??= {})[s.durum] ??= { adet: 0, tutar: 0, kasa: 0 })
    d.adet++
    d.tutar = Math.round((d.tutar + s.tutar) * 100) / 100
    d.kasa = Math.round((d.kasa + s.kasa) * 100) / 100
  }
  return o
}

/** Sayfadaki pozisyon listesi. */
export async function gunDurumu(db: Db, g: Gun) {
  const ayar = await ayarOku(db)
  const veri = await gunVerisi(db, g)
  const r = await istek(db, g).query('SELECT PositionCode, Imza, SonucJson, Zaman, Kullanici FROM dbo.NetsisKontrol WHERE FileDate = @Tarih AND DepotCode = @Depo')
  const kontroller = new Map((r.recordset ?? []).map((s) => [String(s.PositionCode), s]))
  const uyarilar = new Set<string>()
  const pozisyonlar = Array.from(veri.values(), (p) => {
    const k = kontroller.get(p.kod)
    const ozet = { kod: p.kod, ad: p.ad, hesap: p.hesap?.durum ?? null, yenidenKaydet: p.hesap?.yenidenKaydet ?? false, torba: p.hesap?.torba ?? null, faturaSayisi: p.faturalar.size, tahsilatSayisi: p.tahsilatlar.size }
    if (!k) return { ...ozet, kontrol: null }
    const s = JSON.parse(k.SonucJson) as SakliSonuc
    const guncel = k.Imza === imza(p, ayar, g.depo)
    if (guncel) s.uyarilar.forEach((u) => uyarilar.add(u))
    return {
      ...ozet,
      kontrol: { guncel, zaman: new Date(k.Zaman).toISOString(), kullanici: String(k.Kullanici), kasayaYazilacak: s.kasayaYazilacak, kasaNet: s.kasaNet, torbaTutuyor: s.torbaTutuyor, sorunlar: s.sorunlar, durumlar: s.durumlar, alinmayan: s.alinmayan, turler: turOzeti(s.satirlar) },
    }
  })
  return { sirket: ayar.sirket, otomatikAktar: ayar.otomatikAktar === true, uyarilar: Array.from(uyarilar), pozisyonlar }
}

/** Günün bütün belgeleri, pozisyonlarıyla. */
export async function gunSatirlari(db: Db, g: Gun) {
  const r = await istek(db, g).query('SELECT PositionCode, SonucJson FROM dbo.NetsisKontrol WHERE FileDate = @Tarih AND DepotCode = @Depo ORDER BY PositionCode')
  return (r.recordset ?? []).flatMap((x) => (JSON.parse(x.SonucJson) as SakliSonuc).satirlar.map((s) => ({ ...s, pozisyon: String(x.PositionCode) })))
}

export async function pozisyonSatirlari(db: Db, g: Gun, pozisyon: string): Promise<KontrolSatiri[] | null> {
  const r = await istek(db, g).input('Pozisyon', mssql.NVarChar(64), pozisyon).query('SELECT SonucJson FROM dbo.NetsisKontrol WHERE FileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon')
  const j = r.recordset?.[0]?.SonucJson as string | undefined
  return j ? (JSON.parse(j) as SakliSonuc).satirlar : null
}
