import type { Express, Request, Response } from 'express'
import type mssql from 'mssql'
import { GERI_DON_ONAYI, YedekHatasi, gunlukYedek, yedegeDon, yedekAl, yedekEtkisi, yedekler, type AnaBaglanti } from './yedek.js'

type Bagimlilik = {
  veritabani: string
  /** YEDEK_DIZINI; boşsa SQL Server'ın kendi yedek klasörü */
  klasor: string
  havuz: () => Promise<mssql.ConnectionPool>
  yonetici: (pool: mssql.ConnectionPool, userName: string) => Promise<boolean>
  /** Yalnızca bu iş için 'master' veritabanına tek bağlantı */
  anaAc: () => Promise<AnaBaglanti>
  /** Uygulamanın bağlantılarını kapatır; havuzuAc çağrılana kadar arka plan işleri de bağlanamaz. */
  havuzuKapat: () => Promise<void>
  havuzuAc: () => void
  /** Yüklenmekte olan dosya var mı */
  yuklemeVar: () => boolean
  /** Günlük otomatik yedek; kapalıysa null. ilkMs: açılıştan ne kadar sonra bakılacağı */
  otomatik: { ilkMs: number } | null
  /** Veritabanı değişti: kullanıcı durumu gibi bellekteki bilgiler unutulur */
  unut: () => void
}

const BAKIM_METNI = 'Veritabanı yedeğe geri döndürülüyor. Bir dakika sonra yeniden deneyin.'
const BEKLEME_MS = 15_000
const CEYREK_SAAT = 15 * 60_000
const SURUYOR_SQL = "SELECT COUNT(*) AS n FROM dbo.NetsisAktarim WHERE Durum IN ('SIRADA', 'SURUYOR')"

/**
 * Yönetim > Yedekler. Dönen kapı, uygulamanın bütün /api isteklerinden önce çalışmalı: geri dönerken yeni istek alınmaz, sürenler beklenir.
 */
export function yedekKapisi() {
  const durum = { bakim: false, suren: 0 }
  const kapi = (req: Request, res: Response, next: () => void) => {
    if (durum.bakim && req.path !== '/health') {
      res.status(503).send(BAKIM_METNI)
      return
    }
    durum.suren++
    res.once('close', () => durum.suren--)
    next()
  }
  return { durum, kapi }
}

export function yedekUclari(app: Express, durum: { bakim: boolean; suren: number }, b: Bagimlilik) {
  // Yedek alma ve geri dönme aynı anda yürümez.
  let mesgul = false
  const gunluk = { acik: b.otomatik !== null, hata: '' }
  const uc = (tekBasina: boolean, is: (req: Request, ana: AnaBaglanti, kullanici: string) => Promise<object>) => async (req: Request, res: Response) => {
    let ana: AnaBaglanti | null = null
    let kilitli = false
    try {
      const kullanici = String(req.header('x-user') ?? '').trim()
      if (!kullanici || !(await b.yonetici(await b.havuz(), kullanici))) {
        res.status(403).send('Yedekleri yalnızca Admin yönetebilir')
        return
      }
      if (tekBasina) {
        if (mesgul) throw new YedekHatasi('Başka bir yedek işlemi sürüyor. Bitince yeniden deneyin.')
        mesgul = kilitli = true
      }
      ana = await b.anaAc()
      res.setHeader('Cache-Control', 'no-store')
      res.json({ ok: true, ...(await is(req, ana, kullanici)) })
    } catch (e) {
      if (!(e instanceof YedekHatasi)) console.error('Yedek:', e)
      res.status(e instanceof YedekHatasi ? e.kod : 500).send(e instanceof YedekHatasi ? e.message : 'Yedek işlemi yapılamadı. SQL kullanıcısının yedekleme yetkisini denetleyin.')
    } finally {
      if (kilitli) mesgul = false
      await ana?.close().catch(() => undefined)
    }
  }
  const adOku = (x: unknown) => (typeof x === 'string' ? x : '')

  app.get('/api/admin/yedekler', uc(false, async (_req, ana) => ({ ...(await yedekler(ana, b.veritabani, b.klasor)), otomatik: gunluk })))
  app.get('/api/admin/yedekler/etki', uc(false, async (req, ana) => yedekEtkisi(ana, await b.havuz(), b.veritabani, b.klasor, adOku(req.query.ad))))
  app.post('/api/admin/yedekler', uc(true, async (_req, ana, kullanici) => ({ ad: await yedekAl(ana, b.veritabani, b.klasor, kullanici) })))
  app.post('/api/admin/yedekler/geri-don', uc(true, async (req, ana, kullanici) => {
    if (req.body?.onay !== GERI_DON_ONAYI) throw new YedekHatasi(`Onaylamak için ${GERI_DON_ONAYI} yazın`, 400)
    durum.bakim = true
    try {
      if (b.yuklemeVar()) throw new YedekHatasi('Dosya yükleniyor. Bitince yeniden deneyin.')
      // Bu isteğin kendisi de sayılır.
      for (const son = Date.now() + BEKLEME_MS; durum.suren > 1; await new Promise((r) => setTimeout(r, 100)))
        if (Date.now() > son) throw new YedekHatasi('Süren başka işlemler var. Biraz sonra yeniden deneyin.')
      const s = await (await b.havuz()).request().query(SURUYOR_SQL)
      if (s.recordset[0].n > 0) throw new YedekHatasi('Netsis aktarımı sürüyor. Bitince yeniden deneyin.')
      return await yedegeDon(ana, {
        veritabani: b.veritabani,
        ayar: b.klasor,
        ad: adOku(req.body?.ad),
        kullanici,
        kapat: b.havuzuKapat,
        denetle: async () => {
          b.havuzuAc()
          // havuz() eski yedekte eksik olan tablo ve alanları da ekler.
          const r = await (await b.havuz()).request().query("SELECT COUNT(*) AS n FROM dbo.Users WHERE IsActive = 1 AND (RoleCode = 'ADMIN' OR (RoleCode IS NULL AND IsAdmin = 1))")
          if (r.recordset[0].n === 0) throw new YedekHatasi('bu yedekte açık bir Admin kullanıcısı yok')
        },
      })
    } finally {
      b.havuzuAc()
      b.unut()
      durum.bakim = false
    }
  }))

  // Bilgisayar her saat açık olmadığı için belirli bir saat beklenmez; uygulama açıkken son yedek eskidiyse alınır.
  let enErken = 0
  const gunlukBak = async () => {
    if (mesgul || durum.bakim || b.yuklemeVar() || Date.now() < enErken) return
    mesgul = true
    let ana: AnaBaglanti | null = null
    try {
      if ((await (await b.havuz()).request().query(SURUYOR_SQL)).recordset[0].n > 0) return
      enErken = Date.now() + 4 * CEYREK_SAAT
      ana = await b.anaAc()
      const ad = await gunlukYedek(ana, b.veritabani, b.klasor)
      if (ad) console.log(`Günlük yedek alındı: ${ad}`)
      gunluk.hata = ''
    } catch (e) {
      if (!(e instanceof YedekHatasi)) console.error('Günlük yedek:', e)
      gunluk.hata = e instanceof YedekHatasi ? e.message : 'SQL Server\'a bağlanılamadı ya da yedekleme yetkisi yok.'
    } finally {
      mesgul = false
      await ana?.close().catch(() => undefined)
    }
  }
  if (b.otomatik) {
    setTimeout(() => void gunlukBak(), b.otomatik.ilkMs).unref()
    setInterval(() => void gunlukBak(), CEYREK_SAAT).unref()
  }
}
