import zlib from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { seriNo, sutunHarfi, xlsxYaz, type Sayfa } from '../src/xlsx.js'

/** Merkez dizinden okur; boyut ve sağlama uyuşmazsa hata verir. */
function ac(b: Buffer) {
  const son = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  const adet = b.readUInt16LE(son + 10)
  const dosyalar: Record<string, string> = {}
  let p = b.readUInt32LE(son + 16)
  expect(p + b.readUInt32LE(son + 12)).toBe(son)
  for (let i = 0; i < adet; i++) {
    expect(b.readUInt32LE(p)).toBe(0x02014b50)
    const [crc, sikisik, boy, adBoyu, ek, yorum, yer] = [
      b.readUInt32LE(p + 16),
      b.readUInt32LE(p + 20),
      b.readUInt32LE(p + 24),
      b.readUInt16LE(p + 28),
      b.readUInt16LE(p + 30),
      b.readUInt16LE(p + 32),
      b.readUInt32LE(p + 42),
    ]
    const ad = b.toString('utf8', p + 46, p + 46 + adBoyu)
    expect(b.readUInt32LE(yer)).toBe(0x04034b50)
    const veri = yer + 30 + b.readUInt16LE(yer + 26) + b.readUInt16LE(yer + 28)
    const icerik = zlib.inflateRawSync(b.subarray(veri, veri + sikisik))
    expect([icerik.length, zlib.crc32(icerik)]).toEqual([boy, crc])
    dosyalar[ad] = icerik.toString('utf8')
    p += 46 + adBoyu + ek + yorum
  }
  return dosyalar
}
const sayfa = (x: Partial<Sayfa> = {}): Sayfa => ({
  ad: 'Liste',
  sutunlar: [
    { baslik: 'Ad', genislik: 20, tur: 'metin' },
    { baslik: 'Tutar', genislik: 14, tur: 'tutar' },
  ],
  satirlar: [],
  ...x,
})
const ilk = (x: Partial<Sayfa>) => ac(xlsxYaz([sayfa(x)]))['xl/worksheets/sheet1.xml']

describe('seri numarası', () => {
  it('Excel 1900 takvimine uyar', () => {
    expect(seriNo('1900-01-01')).toBe(1)
    expect(seriNo('1900-02-28')).toBe(59)
    expect(seriNo('1900-03-01')).toBe(61)
    expect(seriNo('2000-01-01')).toBe(36526)
    expect(seriNo('2026-12-21')).toBe(46377)
    expect(seriNo('2026-12-21T12:00:00')).toBe(46377.5)
    expect(seriNo('2026-12-21T11:13:00')).toBeCloseTo(46377 + 673 / 1440, 9)
  })
  it('takvimin dışındaki ya da bozuk tarih için boş döner', () => {
    for (const x of ['0001-01-01', '1899-12-31', '', 'yarın', '2026-02-30']) expect(seriNo(x)).toBeNull()
  })
})

it('sütun harfleri', () => {
  expect([0, 25, 26, 701, 702].map(sutunHarfi)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA'])
})

describe('dosya', () => {
  it('gerekli parçaları ve birden çok sayfayı içerir', () => {
    const d = ac(xlsxYaz([sayfa(), sayfa({ ad: 'e-Arşiv' })]))
    expect(Object.keys(d).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ])
    expect(d['xl/workbook.xml']).toContain('name="e-Arşiv"')
  })
  it('başlık dondurulur, süzgeç toplam satırını almaz', () => {
    const x = ilk({ satirlar: [{ h: ['a', 1] }, { h: ['b', 2] }, { h: ['Toplam', 3], kalin: true }], suz: true })
    expect(x).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>')
    expect(x).toContain('<autoFilter ref="A1:B3"/>')
    expect(x).toContain('<col min="1" max="1" width="20" customWidth="1"/>')
  })
  it('üst bilgi varken başlık satırı kayar', () => {
    const x = ilk({ ust: [['Tarih', '01.12.2026']], satirlar: [{ h: ['a', 1] }], suz: true })
    expect(x).toContain('ySplit="3" topLeftCell="A4"')
    expect(x).toContain('<autoFilter ref="A3:B4"/>')
  })
  it('sayı sayı, metin metin kalır', () => {
    const x = ilk({ satirlar: [{ h: ['0012345678', 1234.5] }, { h: ['=1+1', -2] }, { h: [null, null] }] })
    expect(x).toMatch(
      /<c r="A2" s="\d+" t="inlineStr"><is><t xml:space="preserve">0012345678<\/t><\/is><\/c><c r="B2" s="\d+"><v>1234.5<\/v><\/c>/,
    )
    expect(x).toContain('>=1+1</t>')
    expect(x).not.toContain('<f>')
  })
  it('takvim dışı tarih metin yazılır', () => {
    const x = ilk({
      sutunlar: [{ baslik: 'Gün', genislik: 12, tur: 'gun' }],
      satirlar: [{ h: ['2026-12-21'] }, { h: ['0001-01-01'] }],
    })
    expect(x).toContain('<v>46377</v>')
    expect(x).toContain('>0001-01-01</t>')
  })
  it('XML işaretleri kaçırılır, yasak karakterler atılır', () => {
    const x = ilk({ satirlar: [{ h: ['A & B <C> "Ş"\u0000\u0007\uFFFE\uD800 😀 _x0041_', 1] }] })
    expect(x).toContain('A &amp; B &lt;C&gt; &quot;Ş&quot; 😀 _x005F_x0041_</t>')
  })
  it('sayfa adı Excel sınırlarına uyar ve tekrarlamaz', () => {
    const adlar = Array.from(
      ac(
        xlsxYaz(['a/b:c*[d]?\\', 'x'.repeat(40), 'X'.repeat(40), "'tırnak'", '', 'History'].map((ad) => sayfa({ ad }))),
      )['xl/workbook.xml'].matchAll(/<sheet name="([^"]*)"/g),
      (m) => m[1],
    )
    expect(adlar[0]).toBe('a b c  d')
    expect(adlar[3]).toBe('tırnak')
    for (const ad of adlar) {
      expect(ad.length).toBeGreaterThan(0)
      expect(ad.length).toBeLessThanOrEqual(31)
    }
    expect(adlar[5].toLowerCase()).not.toBe('history')
    expect(new Set(adlar.map((a) => a.toLowerCase())).size).toBe(6)
  })
  it('sayı olmayan tutar dosyayı bozmaz', () => {
    expect(ilk({ satirlar: [{ h: ['a', Number.NaN] }] })).not.toContain('NaN')
  })
})
