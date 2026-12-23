import type { Express, Request, Response } from 'express'
import type mssql from 'mssql'
import { aktarimBaslat, aktarimBelgeleri, aktarimGecmisi, aktarimOzetleri, canliMi, digerSirketler, geriAlBaslat, gunAktarimBelgeleri, isiCalistir, sahipsizleriIsaretle, yaridaKalanlariIsaretle } from './aktarim.js'
import { ayarDenetle, ayarOku, ayarYaz, gunDurumu, gunSatirlari, gunVerisi, istekHazirla, kontrolEt, pozisyonSatirlari, servisCagir, ServisHatasi, temizMi } from './netsis.js'

type Bagimlilik = {
  havuz: () => Promise<mssql.ConnectionPool>
  yetkili: (pool: mssql.ConnectionPool, userName: string) => Promise<{ bak: boolean; yonet: boolean }>
  tarihOku: (x: unknown) => Date | null | undefined
}
type Gun = { tarih: Date; depo: string }
type Sirketler = { sirketler: string[]; yazilabilir: string[] }

class GirdiHatasi extends Error {}

/** Netsis Aktarımı sayfasının uçları: kontrol, aktarım, geri alma ve ayarlar. */
export function netsisUclari(app: Express, b: Bagimlilik) {
  // Netsis işleri tek sıradan yürür.
  let sira: Promise<unknown> = Promise.resolve()
  const siraya = <T>(is: () => Promise<T>): Promise<T> => {
    const s = sira.then(is, is)
    sira = s.catch(() => undefined)
    return s
  }
  const arkada = (ad: string, is: () => Promise<unknown>) => void siraya(is).catch((e) => console.error(`${ad}:`, e instanceof Error ? e.message : e))

  // Önceki çalışmadan kalan işler bir kez, ilk kullanımdan önce işaretlenir.
  let hazirlik: Promise<void> | null = null
  const havuz = async () => {
    const pool = await b.havuz()
    hazirlik ??= yaridaKalanlariIsaretle(pool)
    await hazirlik.catch((e) => {
      hazirlik = null
      throw e
    })
    return pool
  }

  const uc = (yonet: boolean, is: (req: Request, pool: mssql.ConnectionPool, kullanici: string) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      const kullanici = String(req.header('x-user') ?? '').trim()
      const pool = await havuz()
      const y = kullanici ? await b.yetkili(pool, kullanici) : { bak: false, yonet: false }
      if (!y.bak || (yonet && !y.yonet)) {
        res.status(403).send(yonet ? 'Bu işlemi yalnızca yönetici yapabilir' : 'Netsis Aktarımı yetkiniz yok')
        return
      }
      res.json({ ok: true, ...((await is(req, pool, kullanici)) as object) })
    } catch (e) {
      const bilinen = e instanceof ServisHatasi || e instanceof GirdiHatasi
      if (!bilinen) console.error('Netsis ucu:', e)
      res.status(e instanceof GirdiHatasi ? 400 : e instanceof ServisHatasi ? 502 : 500).send(e instanceof Error ? e.message : 'Bilinmeyen hata')
    }
  }
  const gun = (x: Record<string, unknown>): Gun => {
    const tarih = b.tarihOku(x.date)
    const depo = typeof x.depot === 'string' ? x.depot.trim() : ''
    if (!tarih || !depo) throw new GirdiHatasi('Tarih ve depo zorunlu')
    return { tarih, depo }
  }
  const metin = (x: unknown) => (typeof x === 'string' ? x.trim() : '')

  const suren = new Set<number>()
  const durum = async (pool: mssql.ConnectionPool, g: Gun) => {
    await sahipsizleriIsaretle(pool, Array.from(suren))
    const d = await gunDurumu(pool, g)
    const aktarimlar = await aktarimOzetleri(pool, g, d.sirket)
    const digerleri = await digerSirketler(pool, g, d.sirket)
    return { ...d, canli: canliMi(d.sirket), pozisyonlar: d.pozisyonlar.map((p) => ({ ...p, aktarim: aktarimlar.get(p.kod) ?? null, digerSirketler: digerleri.get(p.kod) ?? [] })) }
  }
  const isleriKuyrugaKoy = (g: Gun, idler: number[], kullanici: string) => {
    for (const id of idler) {
      suren.add(id)
      arkada('Aktarım', async () => {
        try {
          await isiCalistir(await havuz(), id)
        } finally {
          suren.delete(id)
        }
      })
    }
    // Yazılanlar listede "Netsis'te kayıtlı" görünsün diye gün yeniden kontrol edilir.
    if (idler.length > 0) arkada('Aktarım sonrası kontrol', async () => kontrolEt(await havuz(), g, kullanici))
  }
  const yazilabilirMi = async (sirket: string) => {
    if (!(await servisCagir<Sirketler>('/sirketler')).yazilabilir.includes(sirket)) throw new GirdiHatasi(`${sirket} şirketine yazma bu sunucuda açık değil (NETSIS_SIRKETLER, canlı için ayrıca NETSIS_CANLI_ONAY)`)
  }

  const canliOnayi = (sirket: string, onay: unknown, is: string) => {
    if (canliMi(sirket) && metin(onay) !== sirket) throw new GirdiHatasi(`Canlı şirkette ${is} için ${sirket} yazın`)
  }

  app.get('/api/netsis/durum', uc(false, async (req, pool) => durum(pool, gun(req.query))))
  app.post('/api/netsis/kontrol', uc(false, async (req, pool, kullanici) => {
    const g = gun(req.body ?? {})
    await siraya(() => kontrolEt(pool, g, kullanici))
    return durum(pool, g)
  }))
  app.get('/api/netsis/satirlar', uc(false, async (req, pool) => {
    const g = gun(req.query)
    const pozisyon = metin(req.query.position)
    const satirlar = await pozisyonSatirlari(pool, g, pozisyon)
    if (!satirlar) throw new GirdiHatasi('Bu pozisyon henüz kontrol edilmedi')
    return { satirlar, belgeler: await aktarimBelgeleri(pool, g, pozisyon, (await ayarOku(pool)).sirket) }
  }))
  app.get('/api/netsis/gun-belgeleri', uc(false, async (req, pool) => {
    const g = gun(req.query)
    return { satirlar: await gunSatirlari(pool, g), belgeler: await gunAktarimBelgeleri(pool, g, (await ayarOku(pool)).sirket) }
  }))
  app.get('/api/netsis/gecmis', uc(false, async (req, pool) => ({ isler: await aktarimGecmisi(pool, gun(req.query)) })))

  app.post('/api/netsis/aktar', uc(false, async (req, pool, kullanici) => {
    const g = gun(req.body ?? {})
    const pozisyonlar: string[] = Array.isArray(req.body?.positions) ? Array.from(new Set<string>(req.body.positions.map(metin).filter(Boolean))) : []
    if (pozisyonlar.length === 0) throw new GirdiHatasi('Aktarılacak pozisyon seçin')
    const ayar = await ayarOku(pool)
    // Ekran eski ayarla açık kalmış olabilir: kullanıcının gördüğü şirket ile yazılacak şirket aynı olmalı.
    if (metin(req.body?.company) !== ayar.sirket) throw new GirdiHatasi(`Hedef şirket ${ayar.sirket} olarak değişmiş. Sayfayı yenileyip yeniden deneyin.`)
    canliOnayi(ayar.sirket, req.body?.confirm, 'aktarım')
    await yazilabilirMi(ayar.sirket)
    const idler: number[] = []
    const baslamayan: Array<{ kod: string; neden: string }> = []
    for (const kod of pozisyonlar) {
      const r = await aktarimBaslat(pool, g, kod, ayar, req.body?.includeWarnings === true, kullanici)
      if ('id' in r) idler.push(r.id)
      else baslamayan.push({ kod, neden: r.neden })
    }
    isleriKuyrugaKoy(g, idler, kullanici)
    return { baslamayan, ...(await durum(pool, g)) }
  }))
  app.post('/api/netsis/gerial', uc(true, async (req, pool, kullanici) => {
    const g = gun(req.body ?? {})
    const gerekce = metin(req.body?.reason)
    if (gerekce.length < 5) throw new GirdiHatasi('Neden geri aldığınızı yazın (en az 5 karakter)')
    const sirket = metin(req.body?.company)
    if (!sirket) throw new GirdiHatasi('Geri alınacak şirketi belirtin')
    canliOnayi(sirket, req.body?.confirm, 'geri alma')
    await yazilabilirMi(sirket)
    const r = await geriAlBaslat(pool, g, metin(req.body?.position), sirket, gerekce, kullanici)
    if ('neden' in r) throw new GirdiHatasi(r.neden)
    isleriKuyrugaKoy(g, [r.id], kullanici)
    return durum(pool, g)
  }))
  app.post('/api/netsis/dogrula', uc(true, async (req, pool) => {
    const g = gun(req.body ?? {})
    const { govde } = await istekHazirla(pool, g, await ayarOku(pool), await gunVerisi(pool, g))
    return siraya(() => servisCagir<{ rapor: string[] }>('/dogrula', JSON.stringify(govde)))
  }))

  app.get('/api/netsis/ayar', uc(false, async (_req, pool) => ({
    ayar: await ayarOku(pool),
    ...(await servisCagir<Sirketler>('/sirketler').catch(() => ({ sirketler: [], yazilabilir: [] }))),
  })))
  app.put('/api/netsis/ayar', uc(true, async (req, pool, kullanici) => {
    let ayar
    try {
      ayar = ayarDenetle(req.body?.ayar)
    } catch (e) {
      throw new GirdiHatasi((e as Error).message)
    }
    const { sirketler } = await servisCagir<Sirketler>('/sirketler')
    if (!sirketler.includes(ayar.sirket)) throw new GirdiHatasi(`${ayar.sirket} şirketi sunucuda açık değil. Açık olanlar: ${sirketler.join(', ')}`)
    if (ayar.otomatikAktar) {
      await yazilabilirMi(ayar.sirket)
      // Test şirketinde açılmış otomatik aktarım, canlı şirkete geçince sessizce sürmesin.
      const onceki = await ayarOku(pool)
      if (onceki.sirket !== ayar.sirket || !onceki.otomatikAktar) canliOnayi(ayar.sirket, req.body?.confirm, 'otomatik aktarım')
    }
    await ayarYaz(pool, ayar, kullanici)
    return { ayar }
  }))
  app.get('/api/netsis/tanimlar', uc(true, async (req) => servisCagir(`/tanimlar?sirket=${encodeURIComponent(metin(req.query.sirket))}`)))

  return {
    /** Kapanan pozisyonu kontrol eder; otomatik aktarım açıksa ve sonuç temizse aktarır. */
    arkadaKontrol(g: Gun & { pozisyon: string; kullanici: string }) {
      if (!process.env.AKTARIM_URL) return
      arkada('Arka plan kontrolü', async () => {
        const pool = await havuz()
        await kontrolEt(pool, g, g.kullanici)
        const ayar = await ayarOku(pool)
        if (!ayar.otomatikAktar || !(await temizMi(pool, g, g.pozisyon))) return
        const r = await aktarimBaslat(pool, g, g.pozisyon, ayar, false, `otomatik (${g.kullanici})`.slice(0, 64))
        if ('id' in r) isleriKuyrugaKoy(g, [r.id], g.kullanici)
      })
    },
  }
}
