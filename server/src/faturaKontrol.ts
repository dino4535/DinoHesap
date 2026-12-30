import mssql from 'mssql'
import type { ElogoAyari, ElogoBelge } from './elogo.js'
import { elogoGunu } from './elogo.js'
import { faturaTuru, gibHatasi } from './iptalFatura.js'
import { ServisHatasi, ayarOku, servisCagir } from './netsis.js'
import type { Db } from './ortak.js'
import type { Satir, Sayfa, Sutun } from './xlsx.js'

// Cevabın biçimi src/data/faturaKontrol.ts ile aynıdır.
export type Varlik = 'VAR' | 'YOK' | 'BILINMIYOR'
export type Sorun = 'ELOGO_YOK' | 'ELOGO_HATA' | 'ELOGO_IPTAL' | 'IPTAL_GECERLI' | 'NETSIS_YOK' | 'NETSIS_FAZLA'
export type KontrolFaturasi = {
  faturaNo: string
  kod: string
  tur: 'E_FATURA' | 'E_ARSIV' | 'BELIRSIZ'
  /** Satış dosyasında iptal */
  iptal: boolean
  /** YYYY-MM-DDTHH:mm:ss, İstanbul saati */
  kesim: string
  pozisyon: string
  temsilci: string
  cariKod: string
  unvan: string
  tutar: number
  elogo: { varlik: Varlik; kod: number | null; aciklama: string; iptal: boolean }
  netsis: Varlik
  sorunlar: Sorun[]
}
export type FaturaKontrolu = {
  satirlar: KontrolFaturasi[]
  /** Netsis'in bakılan şirketi; okunamadıysa hata dolu */
  netsis: { sirket: string; hata: string }
  /** Bütün günlerin tarandığı en eski an; taranmamış gün varsa null */
  taramaZamani: string | null
}

export const SORUN_ADI: Record<Sorun, string> = {
  ELOGO_YOK: "e-Logo'da yok",
  ELOGO_HATA: "e-Logo'da hatalı",
  ELOGO_IPTAL: "e-Logo'da iptal, dosyada geçerli",
  IPTAL_GECERLI: "Dosyada iptal, e-Logo'da geçerli",
  NETSIS_YOK: "Netsis'te yok",
  NETSIS_FAZLA: "Dosyada iptal, Netsis'te var",
}
const DEPO_ADI: Record<string, string> = { DIST2F: 'Manisa', DIST2K: 'İzmir', DIST28: 'Salihli' }
const TUR_ADI = { E_FATURA: 'e-Fatura', E_ARSIV: 'e-Arşiv', BELIRSIZ: 'Belirsiz' }

/**
 * e-Fatura durum kodları (GİB zarfı): 1300 tamamlandı. Hatalı olanlar gibHatasi'nda, diğerleri yolda.
 * e-Arşivde 40 GİB'e raporlandı demektir; sonradan iptal edilebildiği için kesinleşmiş sayılmaz, her taramada yeniden sorulur.
 */
export const BITTI = 1300

/** Netsis'teki belge numarası: resmî numaranın 8. hanesi atılır (aktarim: Kurallar.FaturaNo). */
const belgeNo = (no: string) => (no.length === 16 ? no.slice(0, 7) + no.slice(8) : no)

/** Üç kaynağın uyuşmadığı yerler. Bilinmeyen (sorulmamış, okunamamış) hiçbir zaman "yok" sayılmaz. */
export function sorunlariBul(f: Pick<KontrolFaturasi, 'iptal' | 'elogo' | 'netsis'>): Sorun[] {
  const { iptal, elogo: e, netsis } = f
  const s: Sorun[] = []
  if (iptal) {
    // Hiç gönderilmeden iptal edilen fatura e-Logo'da olmayabilir; bu beklenen durumdur.
    if (e.varlik === 'VAR' && !e.iptal && !gibHatasi(e.kod)) s.push('IPTAL_GECERLI')
    if (netsis === 'VAR') s.push('NETSIS_FAZLA')
    return s
  }
  if (e.varlik === 'YOK') s.push('ELOGO_YOK')
  if (e.varlik === 'VAR' && e.iptal) s.push('ELOGO_IPTAL')
  else if (e.varlik === 'VAR' && gibHatasi(e.kod)) s.push('ELOGO_HATA')
  if (netsis === 'YOK') s.push('NETSIS_YOK')
  return s
}

const gunler = (kesimler: string[]) => [...new Set(kesimler.map((x) => x.slice(0, 10)))].sort()
const metin = (x: unknown) => String(x ?? '').trim()

async function netsisteOlanlar(sirket: string, nolar: string[]) {
  const { kayitlar } = await servisCagir<{ kayitlar: string[] }>(
    '/faturalar',
    JSON.stringify({ sirket, nolar: [...new Set(nolar.map(belgeNo))] }),
    60,
  )
  return new Set(kayitlar.map((x) => x.toUpperCase()))
}

export async function kontrolListesi(db: Db, gun: string, depo: string): Promise<FaturaKontrolu> {
  const r = await db.request().input('Gun', mssql.Date, new Date(gun)).input('Depo', mssql.NVarChar(32), depo).query(`
SELECT LTRIM(RTRIM(i.legal_number)) AS faturaNo, i.invoice_code AS kod, i.status AS durum, CONVERT(CHAR(19), i.issue_date, 126) AS kesim, i.position_code AS pozisyon,
  ISNULL(t.RepresentativeName, '') AS temsilci, i.customer_code AS cariKod, ISNULL(c.registered_name, '') AS unvan, i.net_amount AS tutar,
  b.Ettn AS ettn, b.Kod AS elogoKod, b.Aciklama AS elogoAciklama, CASE WHEN b.Iptal = 1 OR e.Iptal = 1 THEN 1 ELSE 0 END AS elogoIptal,
  CASE WHEN e.Yanit = 2 OR (SELECT TOP 1 m.Durum FROM dbo.IptalFaturaDurum m WHERE m.FaturaNo = LTRIM(RTRIM(i.legal_number)) ORDER BY m.Id DESC) IS NOT NULL THEN 1 ELSE 0 END AS iptalTamam
FROM dist2k.FACT_INVOICE i
LEFT JOIN dist2k.DIM_CUSTOMER c ON c.customer_code = i.customer_code
LEFT JOIN dbo.PositionRepresentativeMap t ON t.PositionCode = i.position_code
LEFT JOIN dbo.IptalFaturaElogo e ON e.FaturaNo = LTRIM(RTRIM(i.legal_number))
-- Hata alıp yeniden gönderilen faturanın birden çok ETTN'si olabilir; tamamlanan geçerlidir.
OUTER APPLY (SELECT TOP 1 x.Ettn, x.Kod, x.Aciklama, x.Iptal FROM dbo.ElogoBelge x WHERE x.FaturaNo = LTRIM(RTRIM(i.legal_number)) ORDER BY CASE WHEN x.Kod = ${BITTI} THEN 0 ELSE 1 END, x.Zaman DESC) b
WHERE i.source_file_date = @Gun AND i.source_depot_code = @Depo
ORDER BY i.position_code, i.legal_number, i.invoice_code;
SELECT CONVERT(CHAR(10), Gun, 23) AS gun, Zaman FROM dbo.ElogoTarama`)
  const [faturalar, taramalar] = r.recordsets as unknown as [
    Array<Record<string, unknown>>,
    Array<{ gun: string; Zaman: Date }>,
  ]
  const tarama = new Map(taramalar.map((x) => [x.gun, new Date(x.Zaman)]))
  const { sirket } = await ayarOku(db)

  let hata = ''
  let netsiste: Set<string> | null = null
  if (faturalar.length > 0)
    try {
      netsiste = await netsisteOlanlar(
        sirket,
        faturalar.map((x) => metin(x.faturaNo)),
      )
    } catch (e) {
      if (!(e instanceof ServisHatasi)) console.error('Fatura kontrolü, Netsis:', e)
      hata = e instanceof Error && e.message ? e.message : 'Netsis okunamadı'
    }

  const satirlar = faturalar.map((x): KontrolFaturasi => {
    const kesim = metin(x.kesim)
    // Taramadan sonra kesilen fatura için e-Logo'ya henüz bakılmamıştır.
    const an = tarama.get(kesim.slice(0, 10))
    const bakildi = an !== undefined && an > new Date(`${kesim}+03:00`)
    const f = {
      faturaNo: metin(x.faturaNo),
      kod: metin(x.kod),
      tur: faturaTuru(metin(x.faturaNo)),
      iptal: x.durum === 'X',
      kesim,
      pozisyon: metin(x.pozisyon),
      temsilci: metin(x.temsilci),
      cariKod: metin(x.cariKod),
      unvan: metin(x.unvan),
      tutar: Number(x.tutar) || 0,
      elogo: {
        varlik: (x.ettn ? 'VAR' : bakildi ? 'YOK' : 'BILINMIYOR') as Varlik,
        kod: x.elogoKod == null ? null : Number(x.elogoKod),
        aciklama: metin(x.elogoAciklama),
        iptal: x.elogoIptal === 1,
      },
      netsis: (!netsiste
        ? 'BILINMIYOR'
        : netsiste.has(`${belgeNo(metin(x.faturaNo))}|${metin(x.cariKod)}`.toUpperCase())
          ? 'VAR'
          : 'YOK') as Varlik,
    }
    // Alıcının reddettiği ya da İptal E-Faturalar'da durumu eklenmiş fatura geçerli sayılmaz.
    return { ...f, sorunlar: sorunlariBul(f).filter((s) => s !== 'IPTAL_GECERLI' || x.iptalTamam !== 1) }
  })
  const zamanlar = gunler(satirlar.map((x) => x.kesim)).map((g) => tarama.get(g)?.getTime())
  return {
    satirlar,
    netsis: { sirket, hata },
    taramaZamani:
      zamanlar.length > 0 && zamanlar.every((x) => x !== undefined)
        ? new Date(Math.min(...(zamanlar as number[]))).toISOString()
        : null,
  }
}

/** Dosyadaki faturaların kesildiği günler; e-Logo bu günlere göre taranır. */
export async function kesimGunleri(db: Db, gun: string, depo: string) {
  const r = await db.request().input('Gun', mssql.Date, new Date(gun)).input('Depo', mssql.NVarChar(32), depo)
    .query(`SELECT DISTINCT CONVERT(CHAR(10), issue_date, 23) AS gun FROM dist2k.FACT_INVOICE
WHERE source_file_date = @Gun AND source_depot_code = @Depo AND issue_date >= DATEADD(DAY, -31, @Gun) ORDER BY 1 DESC`)
  return r.recordset.map((x) => String(x.gun))
}

/** Bir günün e-Logo'daki bütün belgelerini öğrenir. Sonucu kesinleşmiş belge yeniden sorulmaz; yarıda kalırsa kaldığı yerden sürer. */
export async function gunuTara(
  pool: mssql.ConnectionPool,
  ayar: ElogoAyari,
  gun: string,
  ilerleme: (yapilan: number, toplam: number) => void,
) {
  const bitmis = await pool
    .request()
    .query(`SELECT Ettn FROM dbo.ElogoBelge WHERE Kod = ${BITTI}`)
    .then((r) => new Set(r.recordset.map((x) => String(x.Ettn).toLowerCase())))
  const belge = await elogoGunu(ayar, gun, bitmis, (b) => belgeYaz(pool, gun, b), ilerleme)
  await pool.request().input('Gun', mssql.Date, new Date(gun)).input('Belge', mssql.Int, belge).query(`
UPDATE dbo.ElogoTarama SET Zaman = SYSUTCDATETIME(), Belge = @Belge WHERE Gun = @Gun;
IF @@ROWCOUNT = 0 INSERT dbo.ElogoTarama (Gun, Belge) VALUES (@Gun, @Belge);`)
}

/** e-Logo'dan öğrenilen belgeyi saklar. */
export const belgeYaz = (pool: mssql.ConnectionPool, gun: string, b: ElogoBelge) =>
  pool
    .request()
    .input('Ettn', mssql.NVarChar(64), b.ettn)
    .input('No', mssql.NVarChar(64), b.faturaNo)
    .input('Tur', mssql.VarChar(10), b.tur)
    .input('Gun', mssql.Date, new Date(gun))
    .input('Kod', mssql.Int, b.kod)
    .input('Aciklama', mssql.NVarChar(400), b.aciklama.slice(0, 400) || null)
    .input('Iptal', mssql.Bit, b.iptal)
    .query(
      `UPDATE dbo.ElogoBelge SET FaturaNo = @No, Kod = @Kod, Aciklama = @Aciklama, Iptal = @Iptal, Zaman = SYSUTCDATETIME() WHERE Ettn = @Ettn;
IF @@ROWCOUNT = 0 INSERT dbo.ElogoBelge (Ettn, FaturaNo, Tur, Gun, Kod, Aciklama, Iptal) VALUES (@Ettn, @No, @Tur, @Gun, @Kod, @Aciklama, @Iptal);`,
    )
    .then(() => undefined)

/**
 * Sabah kendiliğinden taranacak günler: son 7 günde dosyası yüklenmiş, bitişinden sonra (ertesi gün 06.00) henüz taranmamış olanlar.
 * Her gün için bir kez çalışır.
 */
export async function taranacakGunler(db: Db, simdi: Date) {
  const r = await db.request().input('Simdi', mssql.DateTime2, simdi).query(`
SELECT DISTINCT CONVERT(CHAR(10), i.source_file_date, 23) AS gun FROM dist2k.FACT_INVOICE i
LEFT JOIN dbo.ElogoTarama t ON t.Gun = i.source_file_date
WHERE i.source_file_date >= DATEADD(DAY, -7, @Simdi) AND DATEADD(HOUR, 27, CAST(i.source_file_date AS DATETIME2)) <= @Simdi
  AND (t.Zaman IS NULL OR t.Zaman < DATEADD(HOUR, 27, CAST(i.source_file_date AS DATETIME2)))
ORDER BY 1`)
  return r.recordset.map((x) => String(x.gun))
}

// ---- Excel

const varlikAdi = { VAR: 'Var', YOK: 'Yok', BILINMIYOR: 'Bilinmiyor' }
const LISTE: Array<Sutun & { deger: (x: KontrolFaturasi) => string | number }> = [
  {
    baslik: 'Sonuç',
    genislik: 34,
    tur: 'metin',
    deger: (x) => x.sorunlar.map((s) => SORUN_ADI[s]).join(', ') || 'Tamam',
  },
  { baslik: 'Fatura no', genislik: 20, tur: 'metin', deger: (x) => x.faturaNo },
  { baslik: 'Tür', genislik: 10, tur: 'metin', deger: (x) => TUR_ADI[x.tur] },
  { baslik: 'Dosyada', genislik: 10, tur: 'metin', deger: (x) => (x.iptal ? 'İptal' : 'Geçerli') },
  { baslik: 'e-Logo', genislik: 11, tur: 'metin', deger: (x) => varlikAdi[x.elogo.varlik] },
  {
    baslik: 'e-Logo durumu',
    genislik: 34,
    tur: 'metin',
    deger: (x) => (x.elogo.iptal ? 'İptal edildi' : x.elogo.aciklama),
  },
  { baslik: 'Netsis', genislik: 11, tur: 'metin', deger: (x) => varlikAdi[x.netsis] },
  { baslik: 'Kesim zamanı', genislik: 17, tur: 'an', deger: (x) => x.kesim },
  { baslik: 'Pozisyon', genislik: 12, tur: 'metin', deger: (x) => x.pozisyon },
  { baslik: 'Temsilci', genislik: 24, tur: 'metin', deger: (x) => x.temsilci },
  { baslik: 'Cari kodu', genislik: 16, tur: 'metin', deger: (x) => x.cariKod },
  { baslik: 'Müşteri', genislik: 42, tur: 'metin', deger: (x) => x.unvan },
  { baslik: 'Tutar (KDV dahil)', genislik: 18, tur: 'tutar', deger: (x) => x.tutar },
]

export function kontrolKitabi(k: FaturaKontrolu, gun: string, depo: string): Sayfa[] {
  const kurus = (l: KontrolFaturasi[]) => Math.round(l.reduce((t, x) => t + x.tutar, 0) * 100) / 100
  const sorunlu = k.satirlar.filter((x) => x.sorunlar.length > 0)
  const satir = (ad: string, l: KontrolFaturasi[], kalin?: true): Satir => ({
    h: [ad, l.length, kurus(l)],
    ...(kalin && { kalin }),
  })
  const sayfa = (ad: string, l: KontrolFaturasi[]): Sayfa => ({
    ad,
    sutunlar: LISTE.map(({ baslik, genislik, tur }) => ({ baslik, genislik, tur })),
    suz: true,
    satirlar: l.map((x) => ({ h: LISTE.map((s) => s.deger(x)) })),
  })
  return [
    {
      ad: 'Özet',
      ust: [
        ['Gün', gun.split('-').reverse().join('.')],
        ['Depo', DEPO_ADI[depo] ?? depo],
        ['Netsis şirketi', k.netsis.hata ? `${k.netsis.sirket}: okunamadı` : k.netsis.sirket],
        ['e-Logo', k.taramaZamani ? 'Tarandı' : 'Taranmadı ya da eksik'],
      ],
      sutunlar: [
        { baslik: 'Sonuç', genislik: 36, tur: 'metin' },
        { baslik: 'Fatura sayısı', genislik: 14, tur: 'adet' },
        { baslik: 'Tutar (KDV dahil)', genislik: 20, tur: 'tutar' },
      ],
      satirlar: [
        ...(Object.keys(SORUN_ADI) as Sorun[]).map((s) =>
          satir(
            SORUN_ADI[s],
            k.satirlar.filter((x) => x.sorunlar.includes(s)),
          ),
        ),
        satir('Dosyadaki bütün faturalar', k.satirlar, true),
      ],
    },
    sayfa('Sorunlu faturalar', sorunlu),
    sayfa('Bütün faturalar', k.satirlar),
  ]
}
