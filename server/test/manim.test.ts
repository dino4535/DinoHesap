import { expect, it } from 'vitest'
import { SAYFA, esZamanli, manimDeposu } from '../src/manimDepo.js'

const bekle = (ms: number) => new Promise((r) => setTimeout(r, ms))
const hesaplar = Array.from({ length: 54 }, (_, i) => ({ id: `h${i}`, label: `Banka ${i}` }))
const GUN = ['2026-12-20T21:00:00.000Z', '2026-12-21T20:59:59.999Z'] as const

function sahteBanka(s: { gecikme?: number; adet?: number; bozuk?: () => boolean } = {}) {
  const sayac = { istek: 0, suren: 0, enCok: 0, hesapListesi: 0 }
  let saat = Date.parse('2026-12-21T12:00:00Z')
  const depo = manimDeposu({
    simdi: () => saat,
    hesaplariGetir: async () => {
      sayac.hesapListesi++
      return hesaplar
    },
    sayfaGetir: async (hesap, aralik, atla) => {
      sayac.istek++
      sayac.enCok = Math.max(sayac.enCok, ++sayac.suren)
      await bekle(s.gecikme ?? 0)
      sayac.suren--
      if (s.bozuk?.()) throw new Error('banka cevap vermedi')
      const n = Math.max(0, Math.min(SAYFA, (s.adet ?? 1) - atla))
      const gun = Date.parse(aralik.endIso) - 12 * 3600_000
      return { alinan: n, satirlar: Array.from({ length: n }, (_, i) => ({ receiptNo: `${hesap}-${atla + i}`, receiptDate: new Date(gun).toISOString() })) }
    },
  })
  return { depo, sayac, ileri: (dk: number) => (saat += dk * 60_000) }
}

it('54 hesap aynı anda en çok 10 istekle sorulur', async () => {
  const { depo, sayac } = sahteBanka({ gecikme: 30 })
  const t = Date.now()
  const r = await depo.hareketler(hesaplar, ...GUN)
  expect(r).toHaveLength(54)
  expect(r[53]).toMatchObject({ bankAccountId: 'h53', bankAccountLabel: 'Banka 53' })
  expect(sayac).toMatchObject({ istek: 54, enCok: 10 })
  expect(Date.now() - t).toBeLessThan(54 * 30 * 0.5)
})

it('aynı anda gelen, dar aralıklı ve tekrarlanan sorgular bankaya yeniden gitmez; iki dakika sonra gider', async () => {
  const { depo, sayac, ileri } = sahteBanka({ gecikme: 5 })
  const genis = ['2026-12-07T21:00:00.000Z', GUN[1]] as const
  await Promise.all([depo.hareketler(hesaplar, ...genis), depo.hareketler(hesaplar.slice(0, 5), ...GUN)])
  const dar = await depo.hareketler(hesaplar, ...GUN)
  expect([sayac.istek, dar.length]).toEqual([54, 54])
  expect(await depo.hareketler(hesaplar, '2026-12-08T21:00:00.000Z', '2026-12-09T20:59:59.999Z')).toHaveLength(0)
  ileri(3)
  await depo.hareketler(hesaplar, ...GUN)
  expect(sayac.istek).toBe(108)
  await depo.hesaplar()
  await depo.hesaplar()
  expect(sayac.hesapListesi).toBe(1)
})

it('bir sayfaya sığmayan hareketler eksik kalmaz', async () => {
  const { depo } = sahteBanka({ adet: 2 * SAYFA + 7 })
  expect(await depo.hareketler(hesaplar.slice(0, 1), ...GUN)).toHaveLength(2 * SAYFA + 7)
})

it('hata saklanmaz ve eksik liste doğruymuş gibi dönmez', async () => {
  let bozuk = true
  const { depo } = sahteBanka({ bozuk: () => bozuk })
  await expect(depo.hareketler(hesaplar, ...GUN)).rejects.toThrow('cevap vermedi')
  bozuk = false
  expect(await depo.hareketler(hesaplar, ...GUN)).toHaveLength(54)
})

it('eş zamanlı işler sırayı korur', async () => {
  expect(await esZamanli([30, 1, 10], 3, async (x) => (await bekle(x), x * 2))).toEqual([60, 2, 20])
})
