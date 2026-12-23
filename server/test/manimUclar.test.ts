import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { sunucuAc } from './yerelSunucu.mjs'

// Sahte Manim: 54 hesap, her istek 60 ms; adres /api ile başlar, ilk istekte bir kez 500 döner.
const GECIKME = 60
const sayac = { hesap: 0, hareket: 0, yanlisAdres: 0, suren: 0, enCok: 0 }
let bozuk = true
const banka = http.createServer(async (req, res) => {
  const yaz = (durum: number, x: unknown) => res.writeHead(durum, { 'Content-Type': 'application/json' }).end(JSON.stringify(x))
  const [, uc, sorgu] = /^\/api\/(bankAccount|receipt)\/where\/(.+)$/.exec(req.url ?? '') ?? []
  if (!uc) {
    sayac.yanlisAdres++
    return yaz(404, { message: 'Not Found' })
  }
  if (req.headers.authorization !== 'Bearer deneme-anahtari') return yaz(401, {})
  sayac.enCok = Math.max(sayac.enCok, ++sayac.suren)
  await new Promise((r) => setTimeout(r, GECIKME))
  sayac.suren--
  if (uc === 'bankAccount') {
    sayac.hesap++
    return yaz(200, Array.from({ length: 54 }, (_, i) => ({ _id: `h${i}`, label: i < 3 ? `Garanti ${i}` : `Ziraat ${i}` })))
  }
  if (bozuk) {
    bozuk = false
    return yaz(500, {})
  }
  sayac.hareket++
  const { query } = JSON.parse(decodeURIComponent(sorgu)) as { query: { bankAccount: string } }
  yaz(200, query.bankAccount === 'h1' ? [{ receiptNo: 'D1', receiptDate: '2026-12-21T10:00:00.000Z', receiptAmount: 1500, direction: 'in', explanation: 'yatan' }] : [])
})

let s: Awaited<ReturnType<typeof sunucuAc>>
let token = ''
const iste = async (yol: string) => {
  const t = Date.now()
  const r = await fetch(s.adres + yol, { headers: { Authorization: `Bearer ${token}` } })
  return { durum: r.status, veri: (await r.json()) as any, ms: Date.now() - t }
}
beforeAll(async () => {
  await new Promise<void>((r) => banka.listen(0, '127.0.0.1', r))
  s = await sunucuAc(3207, { MANIM_BASE_URL: `http://127.0.0.1:${(banka.address() as AddressInfo).port}`, MANIM_TOKEN: 'deneme-anahtari' })
  const json = { 'Content-Type': 'application/json' }
  const kimlik = JSON.stringify({ userName: 'yonetici', password: 'deneme-1234', roleCode: 'ADMIN' })
  await fetch(`${s.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': s.adminSecret }, body: kimlik })
  token = ((await (await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: kimlik })).json()) as { token: string }).token
})
afterAll(async () => {
  await s?.kapat()
  banka.close()
})

it('bütün bankalar birlikte sorulur, sonraki adımlar aynı sonucu kullanır', async () => {
  const ilk = await iste('/api/manim/receipts?date=2026-12-23&fromDate=2026-12-10&allBanks=1&untilNow=1&limit=5000')
  expect(ilk.veri.receipts).toEqual([expect.objectContaining({ receiptNo: 'D1', amount: 1500, bankAccountLabel: 'Garanti 1' })])
  // Sırayla sorulsaydı en az 54 x 60 = 3240 ms sürerdi
  expect(ilk.ms).toBeLessThan(1800)
  expect(sayac).toMatchObject({ hesap: 1, hareket: 54, enCok: 10 })

  const dekont = await iste('/api/manim/dekont?bankName=Garanti&date=2026-12-21&amount=1500')
  expect(dekont.veri.match).toMatchObject({ receiptNo: 'D1', bankAccountLabel: 'Garanti 1' })
  const liste = await iste('/api/manim/receipts?date=2026-12-21&bankName=Garanti')
  expect(liste.veri.receipts).toHaveLength(1)
  expect(sayac.hareket).toBe(54)
  // Çalışan adres bulunduktan sonra yanlış adres yeniden denenmez
  expect(sayac.yanlisAdres).toBe(1)
})
