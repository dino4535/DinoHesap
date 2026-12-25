import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ensureSchema } from '../src/schema'
import { alanAciklama, tabloAciklama } from '../yerel/tabloAciklama.mjs'
import { yapiBelgesi, yapiOku, yapiSql, yedekAl } from '../yerel/yedekle.mjs'
import { yerelDb } from './yerelDb.mjs'
import mssql from './yerelMssql.mjs'

let a: Awaited<ReturnType<typeof yerelDb>>, b: typeof a
let yapi: Awaited<ReturnType<typeof yapiOku>>
beforeAll(async () => {
  ;[a, b] = await Promise.all([yerelDb('HesapTestUc'), yerelDb('HesapTestUc')])
  await ensureSchema(a.pool)
  yapi = await yapiOku(a.pool)
})
afterAll(() => Promise.all([a?.kapat(), b?.kapat()]))

it('çıkan komutlar boş veritabanında birebir aynı yapıyı kurar', async () => {
  for (const komut of yapiSql(yapi).split(/^GO$/m)) if (komut.trim()) await b.pool.request().batch(komut)
  expect(await yapiOku(b.pool)).toEqual(yapi)
  expect(yapi.tablolar.length).toBeGreaterThanOrEqual(31)
  // Süzgeçli tekil dizin, azalan sıra, kural ve bağ kaybolmaz
  const sql = yapiSql(yapi)
  expect(sql).toMatch(/UNIQUE NONCLUSTERED INDEX \[UX_LoomisSatir_Gecerli\].* WHERE \(\[Iptal\]=\(0\)\)/)
  expect(sql).toContain('[CreatedAt] DESC')
  expect(sql).toContain('CHECK ([Id]=(1))')
  expect(sql).toContain('CONSTRAINT [FK_LoomisSatir_Gonderim] FOREIGN KEY ([GonderimId]) REFERENCES [dbo].[LoomisGonderim] ([Id])')
})

it('her tablonun ve alanın Türkçe açıklaması var', () => {
  const eksik = yapi.tablolar.flatMap((t) => [...(tabloAciklama(t.ad) ? [] : [t.ad]), ...t.alanlar.filter((x) => !alanAciklama(t.ad, x.ad)).map((x) => `${t.ad}.${x.ad}`)])
  expect(eksik).toEqual([])
  const belge = yapiBelgesi(yapi)
  for (const t of yapi.tablolar) expect(belge).toContain(`### ${t.ad}\n`)
  expect(belge).not.toContain('## Diğer')
})

it('yedek geri yüklenince veriler aynen gelir', async () => {
  await a.pool.request().query("INSERT dbo.KullaniciPozisyon (UserName, PositionCode) VALUES (N'ŞİRİN ığ', 'D2K01'), (N'ayşe', 'D2K02')")
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), "dinohesap-yedek'ş-"))
  const dosya = path.join(klasor, 'deneme.bak')
  expect(await yedekAl(a.pool, a.ad, dosya)).toBeGreaterThan(100_000)

  const ana = await new mssql.ConnectionPool({ database: 'master' }).connect()
  const yol = `N'${dosya.replaceAll("'", "''")}'`
  const dosyalar = (await ana.request().query(`SELECT name, physical_name FROM sys.master_files WHERE database_id = DB_ID('${b.ad}') ORDER BY file_id`)).recordset
  const icindeki = (await ana.request().query(`RESTORE FILELISTONLY FROM DISK = ${yol}`)).recordset
  await ana.request().batch(`ALTER DATABASE ${b.ad} SET SINGLE_USER WITH ROLLBACK IMMEDIATE`)
  await ana.request().batch(`RESTORE DATABASE ${b.ad} FROM DISK = ${yol} WITH REPLACE, ${icindeki.map((x: { LogicalName: string }, i: number) => `MOVE '${x.LogicalName}' TO '${dosyalar[i].physical_name}'`).join(', ')}`)
  await ana.request().batch(`ALTER DATABASE ${b.ad} SET MULTI_USER`)
  const r = await ana.request().query(`SELECT UserName, PositionCode FROM ${b.ad}.dbo.KullaniciPozisyon ORDER BY PositionCode`)
  await ana.close()
  expect(r.recordset).toEqual([{ UserName: 'ŞİRİN ığ', PositionCode: 'D2K01' }, { UserName: 'ayşe', PositionCode: 'D2K02' }])
  fs.unlinkSync(dosya)
  fs.rmdirSync(klasor)
})
