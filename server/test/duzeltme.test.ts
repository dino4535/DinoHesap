import type mssql from 'mssql'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cariAra } from '../src/cariArama.js'
import { eksikCariler } from '../src/duzeltme.js'
import { yerelDb } from './yerelDb.mjs'

describe('düzeltmede cari', () => {
  it('gelmeyen havale, açık ve fazla cari ister', () => {
    expect(eksikCariler([{ type: 'GELMEYEN_HAVALE_NAKIT', amount: 10 }, { type: 'ACIK', amount: 5, cariKod: ' ' }, { type: 'FAZLA', amount: -5 }])).toHaveLength(3)
    expect(eksikCariler(JSON.stringify([{ type: 'ACIK', amount: 5, cariKod: 'P001' }]))).toEqual([])
  })
  it('tutarı sıfır olan ve diğer tipler cari istemez', () => {
    expect(eksikCariler([{ type: 'ACIK', amount: 0 }, { type: 'HATALI_TAHSILAT', amount: 5 }, { type: 'DIGER', amount: 5 }])).toEqual([])
    expect(eksikCariler(null)).toEqual([])
  })
})

describe('cari arama', () => {
  let db: Awaited<ReturnType<typeof yerelDb>>
  const ara = (x: string) => cariAra(db.pool as unknown as mssql.ConnectionPool, x)
  beforeAll(async () => {
    db = await yerelDb('HesapTestCari')
    // Netsis gibi: Latin1 veritabanında 1254 baytları ("ŞİRİN IŞIK" → "ÞÝRÝN IÞIK")
    await db.pool.request().query(`CREATE TABLE dbo.TBLCASABIT (CARI_KOD varchar(15), CARI_ISIM varchar(100));
INSERT dbo.TBLCASABIT VALUES ('D2K1', N'ÞÝRÝN IÞIK'), ('P001', N'AHMET YILMAZ'), ('X%1', N'YÜZDE')`)
  })
  afterAll(() => db?.kapat())
  it('Türkçe adı küçük harfle de bulur ve doğru gösterir', async () => {
    expect(await ara('şirin')).toEqual([{ kod: 'D2K1', ad: 'ŞİRİN IŞIK' }])
    expect(await ara('ışık')).toHaveLength(1)
  })
  it('koddan arar, % işaretini harf sayar, tek harfte sorgulamaz', async () => {
    expect((await ara('P00'))[0].kod).toBe('P001')
    expect((await ara('X%')).map((x) => x.kod)).toEqual(['X%1'])
    expect(await ara('D')).toEqual([])
  })
})
