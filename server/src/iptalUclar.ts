import type { Express, Request, Response } from 'express'
import type mssql from 'mssql'
import { elogoAyari, ElogoHatasi, elogoIptalleri, elogoYanitlari } from './elogo.js'
import { belgeYaz } from './faturaKontrol.js'
import {
  bilinenEttnler,
  durumYaz,
  elogoYaz,
  iptalFaturalar,
  IptalHatasi,
  iptalKitabi,
  suzgecOku,
} from './iptalFatura.js'
import { istanbulGunu } from './nakit.js'
import { xlsxYaz } from './xlsx.js'

type Bagimlilik = {
  havuz: () => Promise<mssql.ConnectionPool>
  /** Kullanıcı aktif değilse null */
  rol: (pool: mssql.ConnectionPool, userName: string) => Promise<string | null>
}

/** İptal E-Faturalar ekranının uçları. Temsilci dışında herkes görür; durumu Admin ve Planlama/Muhasebe ekler. */
export function iptalUclari(app: Express, b: Bagimlilik) {
  const uc =
    (yazma: boolean, is: (req: Request, res: Response, pool: mssql.ConnectionPool, kullanici: string) => Promise<void>) =>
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
          res.status(403).send(yazma ? 'Bunu yalnızca Admin ya da Planlama/Muhasebe yapabilir' : 'Bu işlem için yetkiniz yok')
          return
        }
        res.setHeader('Cache-Control', 'no-store')
        await is(req, res, pool, kullanici)
      } catch (e) {
        if (e instanceof IptalHatasi) {
          res.status(e.kod).send(e.message)
          return
        }
        if (e instanceof ElogoHatasi) {
          res.status(502).send(e.message)
          return
        }
        console.error('İptal e-Faturalar:', e)
        res.status(500).send(yazma ? 'Kaydedilemedi' : 'İptal e-Faturalar alınamadı')
      }
    }

  app.get(
    '/api/iptal-faturalar',
    uc(false, async (req, res, pool) => {
      res.json({ ok: true, ...(await iptalFaturalar(pool, suzgecOku(req.query))) })
    }),
  )
  app.get(
    '/api/iptal-faturalar/excel',
    uc(false, async (req, res, pool) => {
      const s = suzgecOku(req.query)
      const dosya = xlsxYaz(iptalKitabi(await iptalFaturalar(pool, s), s, new Date()))
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename="iptal-e-faturalar_${s.bas}_${s.bit}.xlsx"`)
      res.send(dosya)
    }),
  )
  app.post(
    '/api/iptal-faturalar/durum',
    uc(true, async (req, res, pool, kullanici) => {
      res.json({ ok: true, durum: await durumYaz(pool, req.body, kullanici) })
    }),
  )

  let sorguSuruyor = false
  app.post(
    '/api/iptal-faturalar/elogo',
    uc(true, async (req, res, pool, kullanici) => {
      const s = { ...suzgecOku(req.body ?? {}), durum: '' as const }
      const ayar = elogoAyari(process.env)
      if (sorguSuruyor) throw new IptalHatasi('Başka bir e-Logo sorgusu sürüyor. Biraz sonra yeniden deneyin.', 409)
      sorguSuruyor = true
      try {
        const { satirlar } = await iptalFaturalar(pool, s)
        if (satirlar.length > 0) {
          // Fatura, satış dosyasının gününden sonra da iptal edilmiş olabilir: bugüne kadar bakılır.
          const bugun = istanbulGunu()
          const aralik = { bas: s.bas, bit: s.bit > bugun ? s.bit : bugun }
          const bilinen = await bilinenEttnler(pool)
          const sorulan = new Map(satirlar.map((x) => [x.faturaNo.toUpperCase(), { faturaNo: x.faturaNo, gun: x.kesim.slice(0, 10) }]))
          const iptaller = await elogoIptalleri(ayar, aralik, bilinen)
          const yanitlar = await elogoYanitlari(ayar, [...sorulan.values()], bilinen, (gun, belge) => belgeYaz(pool, gun, belge))
          await elogoYaz(pool, iptaller, yanitlar, kullanici)
        }
      } finally {
        sorguSuruyor = false
      }
      res.json({ ok: true, ...(await iptalFaturalar(pool, s)) })
    }),
  )
}
