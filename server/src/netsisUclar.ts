import type { Express, Request, Response } from 'express'
import type mssql from 'mssql'
import { ayarDenetle, ayarOku, ayarYaz, gunDurumu, kontrolEt, pozisyonSatirlari, servisCagir, ServisHatasi } from './netsis.js'

type Bagimlilik = {
  havuz: () => Promise<mssql.ConnectionPool>
  yetkili: (pool: mssql.ConnectionPool, userName: string) => Promise<{ bak: boolean; yonet: boolean }>
  tarihOku: (x: unknown) => Date | null | undefined
}

/** Netsis Aktarımı sayfasının uçları. Bu sürümde Netsis'e yazan uç yoktur. */
export function netsisUclari(app: Express, b: Bagimlilik) {
  // Aynı anda tek kontrol çalışır; sonrakiler sıraya girer.
  let sira: Promise<unknown> = Promise.resolve()
  const siraya = <T>(is: () => Promise<T>): Promise<T> => {
    const s = sira.then(is, is)
    sira = s.catch(() => undefined)
    return s
  }

  const uc = (yonet: boolean, is: (req: Request, pool: mssql.ConnectionPool, kullanici: string) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      const kullanici = String(req.header('x-user') ?? '').trim()
      const pool = await b.havuz()
      const y = kullanici ? await b.yetkili(pool, kullanici) : { bak: false, yonet: false }
      if (!y.bak || (yonet && !y.yonet)) {
        res.status(403).send(yonet ? 'Netsis ayarlarını yalnızca yönetici değiştirebilir' : 'Netsis Aktarımı yetkiniz yok')
        return
      }
      res.json({ ok: true, ...((await is(req, pool, kullanici)) as object) })
    } catch (e) {
      const bilinen = e instanceof ServisHatasi || e instanceof GirdiHatasi
      if (!bilinen) console.error('Netsis ucu:', e)
      res.status(e instanceof GirdiHatasi ? 400 : e instanceof ServisHatasi ? 502 : 500).send(e instanceof Error ? e.message : 'Bilinmeyen hata')
    }
  }
  const gun = (x: Record<string, unknown>) => {
    const tarih = b.tarihOku(x.date)
    const depo = typeof x.depot === 'string' ? x.depot.trim() : ''
    if (!tarih || !depo) throw new GirdiHatasi('Tarih ve depo zorunlu')
    return { tarih, depo }
  }

  app.get('/api/netsis/durum', uc(false, async (req, pool) => gunDurumu(pool, gun(req.query))))
  app.post('/api/netsis/kontrol', uc(false, async (req, pool, kullanici) => {
    const g = gun(req.body ?? {})
    await siraya(() => kontrolEt(pool, g, kullanici))
    return gunDurumu(pool, g)
  }))
  app.get('/api/netsis/satirlar', uc(false, async (req, pool) => {
    const satirlar = await pozisyonSatirlari(pool, gun(req.query), String(req.query.position ?? '').trim())
    if (!satirlar) throw new GirdiHatasi('Bu pozisyon henüz kontrol edilmedi')
    return { satirlar }
  }))
  app.get('/api/netsis/ayar', uc(false, async (_req, pool) => ({ ayar: await ayarOku(pool), sirketler: (await servisCagir<{ sirketler: string[] }>('/sirketler').catch(() => ({ sirketler: [] }))).sirketler })))
  app.put('/api/netsis/ayar', uc(true, async (req, pool, kullanici) => {
    let ayar
    try {
      ayar = ayarDenetle(req.body?.ayar)
    } catch (e) {
      throw new GirdiHatasi((e as Error).message)
    }
    const { sirketler } = await servisCagir<{ sirketler: string[] }>('/sirketler')
    if (!sirketler.includes(ayar.sirket)) throw new GirdiHatasi(`${ayar.sirket} şirketi sunucuda açık değil. Açık olanlar: ${sirketler.join(', ')}`)
    await ayarYaz(pool, ayar, kullanici)
    return { ayar }
  }))
  app.get('/api/netsis/tanimlar', uc(true, async (req) => servisCagir(`/tanimlar?sirket=${encodeURIComponent(String(req.query.sirket ?? ''))}`)))

  return {
    arkadaKontrol(g: { tarih: Date; depo: string; kullanici: string }) {
      if (!process.env.AKTARIM_URL) return
      siraya(async () => kontrolEt(await b.havuz(), g, g.kullanici)).catch((e) => console.error('Arka plan kontrolü:', e instanceof Error ? e.message : e))
    },
  }
}

class GirdiHatasi extends Error {}
