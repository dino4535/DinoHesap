import type { Express, Request, Response } from 'express'
import type mssql from 'mssql'
import { ElogoHatasi, elogoAyari, elogoSirasi } from './elogo.js'
import { gunuTara, kesimGunleri, kontrolKitabi, kontrolListesi, taranacakGunler } from './faturaKontrol.js'
import { NakitHatasi, aralikDenetle } from './nakit.js'
import { xlsxYaz } from './xlsx.js'

type Bagimlilik = {
  havuz: () => Promise<mssql.ConnectionPool>
  /** Kullanıcı aktif değilse null */
  rol: (pool: mssql.ConnectionPool, userName: string) => Promise<string | null>
}
type Tarama = { suruyor: boolean; gun: string; yapilan: number; toplam: number; hata: string }

const SAAT = 3_600_000

/** Fatura Kontrol ekranının uçları. Temsilci dışında herkes görür; e-Logo taramasını Admin ve Planlama/Muhasebe başlatır. */
export function faturaKontrolUclari(app: Express, b: Bagimlilik) {
  // Aynı anda tek tarama yapılır; e-Logo aynı hesaptan çok istek almasın.
  let tarama: Tarama = { suruyor: false, gun: '', yapilan: 0, toplam: 0, hata: '' }
  async function tara(pool: mssql.ConnectionPool, gunler: string[]) {
    const ayar = elogoAyari(process.env)
    if (tarama.suruyor) return
    tarama = { suruyor: true, gun: gunler[0] ?? '', yapilan: 0, toplam: 0, hata: '' }
    try {
      for (const gun of gunler)
        await elogoSirasi(() => gunuTara(pool, ayar, gun, (yapilan, toplam) => (tarama = { ...tarama, gun, yapilan, toplam })))
      tarama = { ...tarama, suruyor: false }
    } catch (e) {
      if (!(e instanceof ElogoHatasi)) console.error('e-Logo taraması:', e)
      tarama = {
        ...tarama,
        suruyor: false,
        hata: e instanceof ElogoHatasi ? e.message : 'e-Logo taraması tamamlanamadı',
      }
    }
  }

  const uc =
    (yazma: boolean, is: (res: Response, pool: mssql.ConnectionPool, gun: string, depo: string) => Promise<void>) =>
    async (req: Request, res: Response) => {
      try {
        const kullanici = String(req.header('x-user') ?? '').trim()
        const pool = kullanici ? await b.havuz() : null
        const rol = pool ? await b.rol(pool, kullanici) : null
        if (!pool || !rol) {
          res.status(401).send('Oturum gerekli')
          return
        }
        if (rol === 'TEMSILCI' || (yazma && rol !== 'ADMIN' && rol !== 'PLAN_MUHASEBE')) {
          res.status(403).send('Bu işlem için yetkiniz yok')
          return
        }
        const g = (yazma ? (req.body ?? {}) : req.query) as Record<string, unknown>
        const { bas, depo } = aralikDenetle({ bas: g.gun, bit: g.gun, depot: g.depot }, 1, true)
        res.setHeader('Cache-Control', 'no-store')
        await is(res, pool, bas, depo)
      } catch (e) {
        if (e instanceof NakitHatasi) res.status(e.kod).send(e.message)
        else if (e instanceof ElogoHatasi) res.status(502).send(e.message)
        else {
          console.error('Fatura kontrolü:', e)
          res.status(500).send('Fatura kontrolü yapılamadı')
        }
      }
    }

  app.get(
    '/api/fatura-kontrol',
    uc(false, async (res, pool, gun, depo) => {
      // Listeden önceki durum gönderilir: liste hazırlanırken biten tarama "bitti" görünürse ekranda eski liste kalır.
      const once = { ...tarama }
      res.json({ ok: true, ...(await kontrolListesi(pool, gun, depo)), tarama: once })
    }),
  )
  app.get(
    '/api/fatura-kontrol/tarama',
    uc(false, async (res) => {
      res.json({ ok: true, tarama })
    }),
  )
  app.get(
    '/api/fatura-kontrol/excel',
    uc(false, async (res, pool, gun, depo) => {
      const dosya = xlsxYaz(kontrolKitabi(await kontrolListesi(pool, gun, depo), gun, depo))
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="fatura-kontrol_${gun}_${depo.replace(/[^\w-]/g, '')}.xlsx"`,
      )
      res.send(dosya)
    }),
  )
  // Tarama dakikalar sürebilir: başlatılır, ilerlemesi ayrıca sorulur.
  app.post(
    '/api/fatura-kontrol/tara',
    uc(true, async (res, pool, gun, depo) => {
      elogoAyari(process.env)
      if (!tarama.suruyor) void tara(pool, await kesimGunleri(pool, gun, depo))
      res.json({ ok: true, tarama })
    }),
  )

  /** Rapor sabah hazır olsun: biten her gün ertesi sabah 06.00'dan sonra bir kez kendiliğinden taranır. */
  const otomatik = async () => {
    try {
      elogoAyari(process.env)
    } catch {
      return
    }
    try {
      const pool = await b.havuz()
      const gunler = await taranacakGunler(pool, new Date())
      if (gunler.length > 0) await tara(pool, gunler)
    } catch (e) {
      console.error('Otomatik e-Logo taraması:', e)
    }
  }
  if (process.env.ELOGO_OTOMATIK !== 'false') {
    setTimeout(() => void otomatik(), 60_000).unref()
    setInterval(() => void otomatik(), SAAT).unref()
  }
}
