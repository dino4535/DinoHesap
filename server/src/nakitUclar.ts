import type { Express, Request, Response } from 'express'
import type mssql from 'mssql'
import { NakitHatasi, aralikDenetle, baslangicDenetle, baslangicYaz, baslangiclar, gonderimDenetle, gonderimGeriAl, gonderimler, kasaKarsilastir, loomiseGonder, nakitSatirlari } from './nakit.js'

type Bagimlilik = {
  havuz: () => Promise<mssql.ConnectionPool>
  /** Kullanıcı aktif değilse null */
  rol: (pool: mssql.ConnectionPool, userName: string) => Promise<string | null>
}

/** Nakit Takibi ekranının uçları. Ekranı izni olan görür (ekranIzni.ts); değişikliği Admin ve Planlama/Muhasebe yapar. */
export function nakitUclari(app: Express, b: Bagimlilik) {
  const uc = (is: (req: Request, pool: mssql.ConnectionPool, kullanici: string) => Promise<object | void>) => async (req: Request, res: Response) => {
    try {
      const kullanici = String(req.header('x-user') ?? '').trim()
      const pool = await b.havuz()
      const rol = kullanici ? await b.rol(pool, kullanici) : null
      if (!rol) {
        res.status(401).send('Yetkisiz')
        return
      }
      if (rol === 'TEMSILCI' || (req.method !== 'GET' && rol !== 'ADMIN' && rol !== 'PLAN_MUHASEBE')) {
        res.status(403).send('Nakit takibinde değişikliği yalnızca Admin ya da Planlama/Muhasebe yapabilir')
        return
      }
      res.json({ ok: true, ...(await is(req, pool, kullanici)) })
    } catch (e) {
      if (!(e instanceof NakitHatasi)) console.error('Nakit ucu:', e)
      res.status(e instanceof NakitHatasi ? e.kod : 500).send(e instanceof Error ? e.message : 'Bilinmeyen hata')
    }
  }

  app.get('/api/nakit', uc(async (req, pool) => ({ satirlar: await nakitSatirlari(pool, aralikDenetle(req.query, 92)) })))
  app.get('/api/nakit/loomis', uc(async (req, pool) => ({ gonderimler: await gonderimler(pool, aralikDenetle(req.query, 366)) })))
  app.post('/api/nakit/loomis', uc(async (req, pool, kullanici) => loomiseGonder(pool, gonderimDenetle(req.body), kullanici)))
  app.post('/api/nakit/loomis/:id/geri-al', uc(async (req, pool, kullanici) => {
    const id = String(req.params.id)
    if (!/^[1-9]\d{0,8}$/.test(id)) throw new NakitHatasi(404, 'Gönderim bulunamadı')
    const neden = typeof req.body?.neden === 'string' ? req.body.neden.trim() : ''
    if (neden.length < 5 || neden.length > 400) throw new NakitHatasi(400, 'Neden geri aldığınızı yazın (en az 5, en çok 400 karakter)')
    await gonderimGeriAl(pool, Number(id), neden, kullanici)
  }))
  app.get('/api/nakit/baslangic', uc(async (_req, pool) => ({ baslangiclar: await baslangiclar(pool) })))
  app.put('/api/nakit/baslangic', uc(async (req, pool, kullanici) => baslangicYaz(pool, baslangicDenetle(req.body), kullanici)))
  app.get('/api/nakit/kasa', uc(async (req, pool) => kasaKarsilastir(pool, aralikDenetle(req.query, 92, true))))
}
