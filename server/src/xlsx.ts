import zlib from 'node:zlib'

/** metin: olduğu gibi · tutar: #,##0.00 · adet: #,##0 · gun: YYYY-MM-DD · an: YYYY-MM-DDTHH:mm:ss */
export type SutunTuru = 'metin' | 'tutar' | 'adet' | 'gun' | 'an'
export type Sutun = { baslik: string; genislik: number; tur: SutunTuru }
export type Hucre = string | number | null
export type Satir = { h: Hucre[]; kalin?: boolean }
export type Sayfa = {
  ad: string
  sutunlar: Sutun[]
  satirlar: Satir[]
  /** Başlığın üstündeki "ad, değer" satırları; altında bir satır boş kalır. */
  ust?: Array<[string, string]>
  /** Başlığa süzgeç koyar; sondaki kalın (toplam) satırlar dışında kalır. */
  suz?: boolean
}

// cellXfs sırası: önce düz, sonra aynı sırayla kalın biçimler. 49 (@) metin biçimidir: hücre elle düzenlense de metin kalır.
const TURLER: SutunTuru[] = ['metin', 'tutar', 'adet', 'gun', 'an']
const BICIM: Record<SutunTuru, number> = { metin: 49, tutar: 4, adet: 3, gun: 164, an: 165 }
const BASLIK = TURLER.length * 2
const BASLIK_SAGA = BASLIK + 1
const bicimNo = (tur: SutunTuru, kalin?: boolean) => TURLER.indexOf(tur) + (kalin ? TURLER.length : 0)

// XML 1.0'da yazılamayan karakterler; eşi olmayan vekil (surrogate) kodlar da bunlara girer.
const YASAK = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu
const kacir = (x: string) =>
  x.replace(YASAK, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// Excel "_x0041_" gibi yazıları karaktere çevirir; alt çizgi kaçırılınca yazı aynı kalır. Bir hücre en çok 32767 karakter alır.
const hucreMetni = (x: string) => kacir(x.slice(0, 32767)).replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')

export function sutunHarfi(i: number): string {
  return (i >= 26 ? sutunHarfi(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26))
}

/** Excel'in 1900 takvimindeki sayı. Excel 1900'ü artık yıl sayar; 1 Mart 1900'den önceki günler bu yüzden bir eksiktir. */
export function seriNo(x: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2}))?$/.exec(x)
  if (!m) return null
  const ms = Date.parse(`${x.slice(0, 10)}T${x.slice(11) || '00:00:00'}Z`)
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== x.slice(0, 10)) return null
  const gun = (ms - Date.UTC(1899, 11, 30)) / 86_400_000
  const seri = gun < 61 ? gun - 1 : gun
  return seri >= 1 ? seri : null
}

const metinHucresi = (yer: string, bicim: number, x: string) =>
  `<c r="${yer}" s="${bicim}" t="inlineStr"><is><t xml:space="preserve">${hucreMetni(x)}</t></is></c>`

function hucre(yer: string, tur: SutunTuru, x: Hucre, kalin?: boolean) {
  const sayi = typeof x === 'number' ? x : typeof x === 'string' && (tur === 'gun' || tur === 'an') ? seriNo(x) : null
  if (sayi !== null && Number.isFinite(sayi)) return `<c r="${yer}" s="${bicimNo(tur, kalin)}"><v>${sayi}</v></c>`
  if (typeof x === 'string' && x !== '') return metinHucresi(yer, bicimNo('metin', kalin), x)
  return kalin ? `<c r="${yer}" s="${bicimNo('metin', true)}"/>` : ''
}

function sayfaYaz(s: Sayfa, ilk: boolean) {
  const ust = s.ust ?? []
  const baslik = ust.length > 0 ? ust.length + 2 : 1
  const sonSutun = sutunHarfi(s.sutunlar.length - 1)
  const sayisal = (t: SutunTuru) => t === 'tutar' || t === 'adet'
  const satir = (no: number, ic: string) => `<row r="${no}">${ic}</row>`
  const satirlar = [
    ...ust.map(([ad, deger], i) =>
      satir(
        i + 1,
        metinHucresi(`A${i + 1}`, bicimNo('metin', true), ad) + metinHucresi(`B${i + 1}`, bicimNo('metin'), deger),
      ),
    ),
    satir(
      baslik,
      s.sutunlar
        .map((k, i) => metinHucresi(`${sutunHarfi(i)}${baslik}`, sayisal(k.tur) ? BASLIK_SAGA : BASLIK, k.baslik))
        .join(''),
    ),
    ...s.satirlar.map((r, i) =>
      satir(
        baslik + 1 + i,
        s.sutunlar.map((k, j) => hucre(`${sutunHarfi(j)}${baslik + 1 + i}`, k.tur, r.h[j] ?? null, r.kalin)).join(''),
      ),
    ),
  ]
  let veriSonu = s.satirlar.length
  while (veriSonu > 0 && s.satirlar[veriSonu - 1].kalin) veriSonu--
  const suzgec = s.suz ? `A${baslik}:${sonSutun}${baslik + veriSonu}` : ''
  const alan = `A1:${sonSutun}${baslik + s.satirlar.length}`
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="${alan}"/><sheetViews><sheetView${ilk ? ' tabSelected="1"' : ''} workbookViewId="0"><pane ySplit="${baslik}" topLeftCell="A${baslik + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${baslik + 1}" sqref="A${baslik + 1}"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${s.sutunlar.map((k, i) => `<col min="${i + 1}" max="${i + 1}" width="${k.genislik}" customWidth="1"/>`).join('')}</cols><sheetData>${satirlar.join('')}</sheetData>${suzgec ? `<autoFilter ref="${suzgec}"/>` : ''}<ignoredErrors><ignoredError sqref="${alan}" numberStoredAsText="1"/></ignoredErrors></worksheet>`
  return { xml, suzgec }
}

/** En çok 31 karakter, yasak işaretsiz ve büyük/küçük harf ayırmadan tekil. */
function sayfaAdlari(adlar: string[]) {
  const kullanilan = new Set<string>()
  return adlar.map((x) => {
    const temiz = x
      .replace(YASAK, '')
      .replace(/[[\]:*?/\\\t\n\r]/g, ' ')
      .trim()
      .replace(/^'+|'+$/g, '')
      .trim()
    // "History" adını Excel kendine ayırır.
    const kok = !temiz ? 'Sayfa' : temiz.toLowerCase() === 'history' ? 'History 1' : temiz
    let ad = kok.slice(0, 31)
    for (let n = 2; kullanilan.has(ad.toLowerCase()); n++) ad = `${kok.slice(0, 30 - String(n).length)} ${n}`
    kullanilan.add(ad.toLowerCase())
    return ad
  })
}

function stiller() {
  const bicim = (kalin: boolean) =>
    TURLER.map(
      (t) =>
        `<xf numFmtId="${BICIM[t]}" fontId="${kalin ? 1 : 0}" fillId="0" borderId="${kalin ? 1 : 0}" xfId="0" applyNumberFormat="1"${kalin ? ' applyFont="1" applyBorder="1"' : ''}${t === 'gun' || t === 'an' ? ' applyAlignment="1"><alignment horizontal="left"/></xf>' : '/>'}`,
    ).join('')
  const baslik = (yon: string) =>
    `<xf numFmtId="49" fontId="1" fillId="2" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${yon}" vertical="center"/></xf>`
  const cizgi = (ust: string, alt: string) =>
    `<border><left/><right/>${ust ? `<top style="thin"><color rgb="FF${ust}"/></top>` : '<top/>'}${alt ? `<bottom style="thin"><color rgb="FF${alt}"/></bottom>` : '<bottom/>'}<diagonal/></border>`
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd.mm.yyyy"/><numFmt numFmtId="165" formatCode="dd.mm.yyyy hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8ECF7"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="3">${cizgi('', '')}${cizgi('9CA3AF', '')}${cizgi('', '9CA3AF')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${BASLIK_SAGA + 1}">${bicim(false)}${bicim(true)}${baslik('left')}${baslik('right')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
}

/** Sıkıştırılmış ZIP. Tarih sabittir (1980-01-01): aynı içerik aynı baytları üretir. */
function zip(dosyalar: Array<[ad: string, icerik: string]>) {
  const govde: Buffer[] = []
  const dizin: Buffer[] = []
  let yer = 0
  for (const [ad, icerik] of dosyalar) {
    const adi = Buffer.from(ad, 'utf8')
    const ham = Buffer.from(icerik, 'utf8')
    const veri = zlib.deflateRawSync(ham)
    // İki başlıkta da aynı sırayla bulunan alanlar
    const ortak = Buffer.alloc(26)
    ortak.writeUInt16LE(20, 0)
    ortak.writeUInt16LE(8, 4)
    ortak.writeUInt16LE(0x21, 8)
    ortak.writeUInt32LE(zlib.crc32(ham), 10)
    ortak.writeUInt32LE(veri.length, 14)
    ortak.writeUInt32LE(ham.length, 18)
    ortak.writeUInt16LE(adi.length, 22)
    const son = Buffer.alloc(14)
    son.writeUInt32LE(yer, 10)
    govde.push(Buffer.from([0x50, 0x4b, 3, 4]), ortak, adi, veri)
    dizin.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), ortak, son, adi)
    yer += 30 + adi.length + veri.length
  }
  const merkez = Buffer.concat(dizin)
  const kapanis = Buffer.alloc(22)
  kapanis.writeUInt32LE(0x06054b50, 0)
  kapanis.writeUInt16LE(dosyalar.length, 8)
  kapanis.writeUInt16LE(dosyalar.length, 10)
  kapanis.writeUInt32LE(merkez.length, 12)
  kapanis.writeUInt32LE(yer, 16)
  return Buffer.concat([...govde, merkez, kapanis])
}

/** Sayfaları gerçek bir .xlsx dosyasına çevirir. */
export function xlsxYaz(sayfalar: Sayfa[]): Buffer {
  const adlar = sayfaAdlari(sayfalar.map((s) => s.ad))
  const yazilan = sayfalar.map((s, i) => sayfaYaz(s, i === 0))
  const BAS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  const TUR = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const ILISKI = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const PAKET = 'http://schemas.openxmlformats.org/package/2006'
  const alanlar = yazilan.flatMap((y, i) =>
    y.suzgec
      ? [
          `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${kacir(adlar[i].replace(/'/g, "''"))}'!${y.suzgec.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>`,
        ]
      : [],
  )
  return zip([
    [
      '[Content_Types].xml',
      `${BAS}<Types xmlns="${PAKET}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TUR}.sheet.main+xml"/>${adlar.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${TUR}.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="${TUR}.styles+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `${BAS}<Relationships xmlns="${PAKET}/relationships"><Relationship Id="rId1" Type="${ILISKI}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      'xl/workbook.xml',
      `${BAS}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${ILISKI}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${adlar.map((ad, i) => `<sheet name="${kacir(ad)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${alanlar.length > 0 ? `<definedNames>${alanlar.join('')}</definedNames>` : ''}</workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${BAS}<Relationships xmlns="${PAKET}/relationships">${adlar.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${ILISKI}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${adlar.length + 1}" Type="${ILISKI}/styles" Target="styles.xml"/></Relationships>`,
    ],
    ['xl/styles.xml', stiller()],
    ...yazilan.map((y, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, y.xml]),
  ])
}
