// Elle denemede kullanılan uydurma Manim: 54 hesap, 21.12.2026 hareketleri.
import http from 'node:http'

const hesaplar = Array.from({ length: 54 }, (_, i) => ({ _id: `h${i}`, label: `${['GARANTİ BBVA', 'ZİRAAT BANKASI', 'T. İŞ BANKASI', 'AKBANK'][i % 4]} TL ${1000 + i}` }))
const h = (hesap, no, saat, tutar, aciklama, yon = 'in') => ({ hesap, receiptNo: no, receiptDate: `2026-12-21T${saat}:00.000Z`, receiptAmount: tutar, direction: yon, explanation: aciklama })
const hareketler = [
  h('h0', 'GR1001', '13:05', 100, 'AYŞE DEMİR ATM YATAN'),
  h('h1', 'ZR2001', '14:20', 50, 'DEMİR AYŞE HESABA YATAN'),
  h('h0', 'GR1002', '09:00', 700, 'ŞİRİN BÜFE HAVALE'),
  h('h3', 'AK3001', '15:10', 75, 'MEHMET KAYA'),
  h('h3', 'AK3002', '15:40', 25, 'NAKİT YATIRMA'),
  h('h2', 'IS4001', '16:00', 4050, 'FATMA ŞAHİN YATAN'),
]

export async function ornekBanka() {
  const s = http.createServer((req, res) => {
    const yaz = (durum, x) => res.writeHead(durum, { 'Content-Type': 'application/json' }).end(JSON.stringify(x))
    const [, uc, sorgu] = /^\/api\/(bankAccount|receipt)\/where\/(.+)$/.exec(req.url ?? '') ?? []
    if (!uc) return yaz(404, { message: 'Not Found' })
    if (uc === 'bankAccount') return yaz(200, hesaplar)
    const { query } = JSON.parse(decodeURIComponent(sorgu))
    setTimeout(() => yaz(200, hareketler.filter((x) => x.hesap === query.bankAccount && x.receiptDate >= query.receiptDate.$gte && x.receiptDate <= query.receiptDate.$lte)), 120)
  })
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  s.unref()
  return { MANIM_BASE_URL: `http://127.0.0.1:${s.address().port}`, MANIM_TOKEN: 'deneme' }
}
