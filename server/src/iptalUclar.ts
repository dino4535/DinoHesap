import type { Express, Request, Response } from 'express'
import type mssql from 'mssql'
import {
  iptalFaturalar,
  iptalKitabi,
  SuzgecHatasi,
  suzgecOku,
  type IptalFatura,
  type IptalSuzgeci,
} from './iptalFatura.js'
import { xlsxYaz } from './xlsx.js'

type Bagimlilik = {
  havuz: () => Promise<mssql.ConnectionPool>
  /** Kullanıcı aktif değilse null */
  rol: (pool: mssql.ConnectionPool, userName: string) => Promise<string | null>
}

/** İptal Faturalar ekranının uçları. Temsilci dışında her kullanıcıya açıktır. */
export function iptalUclari(app: Express, b: Bagimlilik) {
  const uc =
    (gonder: (res: Response, satirlar: IptalFatura[], s: IptalSuzgeci) => void) =>
    async (req: Request, res: Response) => {
      try {
        const kullanici = String(req.header('x-user') ?? '').trim()
        const pool = kullanici ? await b.havuz() : null
        const rol = pool ? await b.rol(pool, kullanici) : null
        if (!pool || !rol) {
          res.status(401).send('Oturum gerekli')
          return
        }
        if (rol === 'TEMSILCI') {
          res.status(403).send('Bu işlem için yetkiniz yok')
          return
        }
        const s = suzgecOku(req.query)
        const satirlar = await iptalFaturalar(pool, s)
        res.setHeader('Cache-Control', 'no-store')
        gonder(res, satirlar, s)
      } catch (e) {
        if (e instanceof SuzgecHatasi) {
          res.status(400).send(e.message)
          return
        }
        console.error('İptal faturalar:', e)
        res.status(500).send('İptal faturalar alınamadı')
      }
    }

  app.get(
    '/api/iptal-faturalar',
    uc((res, satirlar) => res.json({ ok: true, satirlar })),
  )
  app.get(
    '/api/iptal-faturalar/excel',
    uc((res, satirlar, s) => {
      const dosya = xlsxYaz(iptalKitabi(satirlar, s, new Date()))
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename="iptal-faturalar_${s.bas}_${s.bit}.xlsx"`)
      res.send(dosya)
    }),
  )
}
