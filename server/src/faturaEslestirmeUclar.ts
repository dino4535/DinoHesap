import type { Express, Request, Response } from 'express'
import type mssql from 'mssql'
import { ElogoHatasi, elogoAyari } from './elogo.js'
import {
  SONUC_ADI,
  araligiTara,
  eslesmeHazirla,
  eslesmeKitabi,
  ozetle,
  suz,
  type Eslesme,
  type Istek,
  type Sonuc,
  type Suzgec,
} from './faturaEslestirme.js'
import { NakitHatasi, aralikDenetle } from './nakit.js'
import { ServisHatasi, VERITABANI_ADI } from './netsis.js'
import { xlsxYaz } from './xlsx.js'

type Bagimlilik = {
  havuz: () => Promise<mssql.ConnectionPool>
  /** Kullanıcı aktif değilse null */
  rol: (pool: mssql.ConnectionPool, userName: string) => Promise<string | null>
}
type Tarama = { suruyor: boolean; adim: string; yapilan: number; toplam: number; hata: string; uyarilar: string[] }

const EN_COK_GUN = 31
const EN_COK_SATIR = 2000
const SAKLAMA_MS = 3 * 60_000
const istanbulGunu = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date())

/** Fatura Eşleştirme ekranının uçları. Ekranı izni olan görür (ekranIzni.ts); taramayı Admin ve Planlama/Muhasebe başlatır. */
export function faturaEslestirmeUclari(app: Express, b: Bagimlilik) {
  let tarama: Tarama = { suruyor: false, adim: '', yapilan: 0, toplam: 0, hata: '', uyarilar: [] }
  // Süzgeç ve arama değiştikçe on binlerce fatura Netsis'ten yeniden okunmasın.
  let saklanan: { anahtar: string; an: number; sonuc: Promise<Eslesme> } | null = null

  const hazirla = (pool: mssql.ConnectionPool, i: Istek) => {
    const anahtar = JSON.stringify(i)
    if (saklanan?.anahtar !== anahtar || Date.now() - saklanan.an > SAKLAMA_MS) {
      const s = { anahtar, an: Date.now(), sonuc: eslesmeHazirla(pool, i) }
      saklanan = s
      s.sonuc.catch(() => {
        if (saklanan === s) saklanan = null
      })
    }
    return saklanan!.sonuc
  }

  const istekOku = (q: Record<string, unknown>): Istek => {
    const { bas, bit } = aralikDenetle({ bas: q.bas, bit: q.bit }, EN_COK_GUN)
    // Netsis'te her yıl ayrı veritabanındadır.
    if (bas.slice(0, 4) !== bit.slice(0, 4)) throw new NakitHatasi(400, 'Aralık tek bir yılın içinde olmalı')
    const sirket = typeof q.sirket === 'string' ? q.sirket.trim() : ''
    if (sirket && !VERITABANI_ADI.test(sirket)) throw new NakitHatasi(400, 'Veritabanı adı geçersiz')
    return { bas, bit, yon: q.yon === 'GELEN' ? 'GELEN' : 'GIDEN', sirket }
  }
  const suzgecOku = (q: Record<string, unknown>): Suzgec => {
    const s = String(q.sonuc ?? '')
    const sube = String(q.sube ?? '')
    return {
      sonuc: s === 'HEPSI' || Object.hasOwn(SONUC_ADI, s) ? (s as Sonuc | 'HEPSI') : 'SORUNLU',
      sube: sube === 'BELIRSIZ' ? 'BELIRSIZ' : /^\d{1,5}$/.test(sube) ? Number(sube) : null,
      ara: String(q.ara ?? '').slice(0, 100),
    }
  }

  const uc =
    (is: (req: Request, res: Response, pool: mssql.ConnectionPool) => Promise<void>) =>
    async (req: Request, res: Response) => {
      try {
        const kullanici = String(req.header('x-user') ?? '').trim()
        const pool = kullanici ? await b.havuz() : null
        const rol = pool ? await b.rol(pool, kullanici) : null
        if (!pool || !rol) {
          res.status(401).send('Oturum gerekli')
          return
        }
        if (rol === 'TEMSILCI' || (req.method !== 'GET' && rol !== 'ADMIN' && rol !== 'PLAN_MUHASEBE')) {
          res.status(403).send("e-Logo'yu yalnızca Admin ya da Planlama/Muhasebe tarayabilir")
          return
        }
        res.setHeader('Cache-Control', 'no-store')
        await is(req, res, pool)
      } catch (e) {
        if (e instanceof NakitHatasi) res.status(e.kod).send(e.message)
        else if (e instanceof ElogoHatasi || e instanceof ServisHatasi) res.status(502).send(e.message)
        else {
          console.error('Fatura eşleştirme:', e)
          res.status(500).send('Fatura eşleştirme yapılamadı')
        }
      }
    }

  app.get(
    '/api/fatura-eslestirme',
    uc(async (req, res, pool) => {
      const once = { ...tarama }
      const i = istekOku(req.query)
      const s = suzgecOku(req.query)
      const e = await hazirla(pool, i)
      const l = suz(e.satirlar, s)
      const adet = Math.min(EN_COK_SATIR, Math.max(1, Number(req.query.adet) || 100))
      res.json({
        ok: true,
        sirket: e.sirket,
        veritabanlari: e.veritabanlari,
        bakilmayanGun: e.bakilmayanGun,
        ozet: ozetle(e.satirlar),
        bulunan: l.length,
        satirlar: l.slice(0, adet),
        tarama: once,
      })
    }),
  )
  app.get(
    '/api/fatura-eslestirme/tarama',
    uc(async (_req, res) => {
      res.json({ ok: true, tarama })
    }),
  )
  app.get(
    '/api/fatura-eslestirme/excel',
    uc(async (req, res, pool) => {
      const i = istekOku(req.query)
      const e = await hazirla(pool, i)
      const dosya = xlsxYaz(eslesmeKitabi(suz(e.satirlar, suzgecOku(req.query)), { ...i, sirket: e.sirket }))
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="fatura-eslestirme_${i.yon.toLowerCase()}_${i.bas}_${i.bit}.xlsx"`,
      )
      res.send(dosya)
    }),
  )
  // Dakikalar sürebilir: başlatılır, ilerlemesi ayrıca sorulur.
  app.post(
    '/api/fatura-eslestirme/tara',
    uc(async (req, res, pool) => {
      const ayar = elogoAyari(process.env)
      const { bas, bit } = istekOku((req.body ?? {}) as Record<string, unknown>)
      if (!tarama.suruyor) {
        tarama = { suruyor: true, adim: 'Başlıyor', yapilan: 0, toplam: 0, hata: '', uyarilar: [] }
        void araligiTara(
          pool,
          ayar,
          bas,
          bit,
          istanbulGunu(),
          (adim, yapilan, toplam) => (tarama = { ...tarama, adim, yapilan, toplam }),
        ).then(
          (uyarilar) => {
            saklanan = null
            tarama = { ...tarama, suruyor: false, uyarilar }
          },
          (e: unknown) => {
            if (!(e instanceof ElogoHatasi)) console.error('Fatura eşleştirme taraması:', e)
            saklanan = null
            tarama = {
              ...tarama,
              suruyor: false,
              hata: e instanceof ElogoHatasi ? e.message : 'e-Logo taraması tamamlanamadı',
            }
          },
        )
      }
      res.json({ ok: true, tarama })
    }),
  )
}
