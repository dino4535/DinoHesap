import zlib from 'node:zlib'

/**
 * e-Logo PostBoxService (SOAP). Belge: "e-Logo Webservis Döküman2.pdf".
 * Yalnızca okuyan metotlar çağrılır: Login, GetDocumentList, GetDocumentStatus, GetDocumentData, getInvoiceApplicationResponse, Logout.
 * GetDocument ve GetDocumentDone çağrılmaz: gelen belgeyi "alındı" diye işaretler, başka programın alacağı fatura kaçar.
 */

/** Kullanıcıya olduğu gibi gösterilen hata. */
export class ElogoHatasi extends Error {}
/** Servise ulaşıldı ama servis isteği reddetti. */
class ElogoCevapHatasi extends ElogoHatasi {}

export type ElogoAyari = { url: string; kullanici: string; sifre: string }
/** e-Logo'da iptal edilmiş e-Fatura. neden: 1 KEP, 2 noter, 3 GİB Portal; bilinmiyorsa null. gun: YYYY-MM-DD ya da boş */
export type ElogoIptali = {
  ettn: string
  faturaNo: string
  neden: 1 | 2 | 3 | null
  aciklama: string
  gun: string
}

export function elogoAyari(ortam: Record<string, string | undefined>): ElogoAyari {
  const [url, kullanici, sifre] = [ortam.ELOGO_URL, ortam.ELOGO_USER, ortam.ELOGO_PASSWORD].map((x) => (x ?? '').trim())
  if (!url || !kullanici || !sifre)
    throw new ElogoHatasi(
      'e-Logo bağlantısı tanımlı değil. Ayar dosyasına ELOGO_URL, ELOGO_USER ve ELOGO_PASSWORD yazıp uygulamayı yeniden açın.',
    )
  // Şifre ağdan açık gitmesin; http yalnızca bu bilgisayardaki deneme sunucusu için.
  if (!/^https:\/\//i.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url))
    throw new ElogoHatasi('e-Logo adresi https:// ile başlamalı (ELOGO_URL)')
  // Tanım sayfasının adresi (?wsdl) yazılmış olabilir; istek servisin kendisine gider.
  return { url: url.split('?')[0], kullanici, sifre }
}

const kacis = (x: string) =>
  x.replace(/[&<>"']/g, (h) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[h]!)
const coz = (x: string) =>
  x
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, h: string, n: string) => String.fromCodePoint(parseInt(n, h ? 16 : 10)))
    .replace(/&(lt|gt|quot|apos);/g, (_, a: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'" })[a]!)
    .replace(/&amp;/g, '&')
    .trim()
/** Ad alanı öneki ne olursa olsun, verilen addaki etiketlerin içi */
const etiketler = (xml: string, ad: string) =>
  [...xml.matchAll(new RegExp(`<(?:\\w+:)?${ad}(?:\\s[^>]*[^/>])?>([\\s\\S]*?)</(?:\\w+:)?${ad}>`, 'g'))].map(
    (m) => m[1],
  )
const etiket = (xml: string, ad: string) => coz(etiketler(xml, ad)[0] ?? '')
/** "ANAHTAR=değer" satırları; anahtarın harf büyüklüğü belgede tutarlı değil. */
const bilgiler = (xml: string) =>
  new Map(
    etiketler(xml, 'string').map((x) => {
      const s = coz(x)
      const i = s.indexOf('=')
      return [s.slice(0, i).trim().toUpperCase(), s.slice(i + 1).trim()] as const
    }),
  )

const gunOku = (x: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(x)
  if (m) return m[0]
  const t = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(x)
  return t ? `${t[3]}-${t[2].padStart(2, '0')}-${t[1].padStart(2, '0')}` : ''
}

async function cagir(ayar: ElogoAyari, metot: string, icerik: string) {
  const govde = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tem="http://tempuri.org/" xmlns:efat="http://schemas.datacontract.org/2004/07/eFaturaWebService" xmlns:arr="http://schemas.microsoft.com/2003/10/Serialization/Arrays"><soapenv:Header/><soapenv:Body><tem:${metot}>${icerik}</tem:${metot}></soapenv:Body></soapenv:Envelope>`
  let durum: number
  let xml: string
  try {
    const r = await fetch(ayar.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: `"http://tempuri.org/IPostBoxService/${metot}"`,
      },
      body: govde,
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    })
    durum = r.status
    xml = await r.text()
  } catch (e) {
    const neden = e instanceof Error ? ((e.cause as Error | undefined)?.message ?? e.message) : ''
    throw new ElogoHatasi(`e-Logo'ya ulaşılamadı${neden ? ` (${neden})` : ''}`)
  }
  const hata = etiket(xml, 'faultstring')
  if (hata) throw new ElogoCevapHatasi(`e-Logo: ${hata}`)
  if (durum !== 200)
    throw new ElogoHatasi(`e-Logo beklenmeyen cevap verdi (HTTP ${durum}). ELOGO_URL adresini denetleyin.`)
  return xml
}

const parametreler = (l: string[]) =>
  `<tem:paramList>${l.map((x) => `<arr:string>${kacis(x)}</arr:string>`).join('')}</tem:paramList>`

type BelgeTuru = 'E_FATURA' | 'E_ARSIV'
const TUR = { E_FATURA: 'EINVOICE', E_ARSIV: 'EARCHIVE' } as const

/** Belge listesinde yalnızca ETTN gelir; fatura numarası da durum da buradan öğrenilir. */
async function belgeSor(ayar: ElogoAyari, oturum: string, ettn: string, tur: BelgeTuru = 'E_FATURA') {
  const xml = await cagir(
    ayar,
    'GetDocumentStatus',
    `${oturum}<tem:uuid>${kacis(ettn)}</tem:uuid>${parametreler([`DOCUMENTTYPE=${TUR[tur]}`])}`,
  )
  const sonuc = etiketler(xml, 'GetDocumentStatusResult')[0] ?? ''
  const durum = etiketler(xml, 'statusInfo')[0] ?? ''
  const kod = etiket(durum, 'code')
  return {
    no: bilgiler(sonuc).get('ELEMENTID') ?? '',
    mesaj: etiket(sonuc, 'resultMsg'),
    kod: /^-?\d+$/.test(kod) ? Number(kod) : null,
    aciklama: etiket(durum, 'description'),
    iptal: etiket(durum, 'isCancel') === 'true',
  }
}

async function oturumda<T>(ayar: ElogoAyari, is: (oturum: string) => Promise<T>): Promise<T> {
  // Alan sırası servis tanımındaki gibi olmalı; sıra bozulursa servis alanı boş okur.
  const giris = await cagir(
    ayar,
    'Login',
    `<tem:login><efat:appStr></efat:appStr><efat:passWord>${kacis(ayar.sifre)}</efat:passWord><efat:source></efat:source><efat:userName>${kacis(ayar.kullanici)}</efat:userName><efat:version></efat:version></tem:login>`,
  )
  const id = etiket(giris, 'sessionID')
  if (etiket(giris, 'LoginResult') !== 'true' || !id) throw new ElogoHatasi('e-Logo girişi kabul etmedi')
  const oturum = `<tem:sessionID>${kacis(id)}</tem:sessionID>`
  try {
    return await is(oturum)
  } finally {
    await cagir(ayar, 'Logout', oturum).catch(() => undefined)
  }
}

/** e-Logo tek sorguda en çok 30 günlük aralık kabul eder. */
const EN_COK_GUN = 30
function parcalar({ bas, bit }: { bas: string; bit: string }) {
  const gunEkle = (gun: string, n: number) => new Date(Date.parse(gun) + n * 86_400_000).toISOString().slice(0, 10)
  const l: Array<{ bas: string; bit: string }> = []
  for (let g = bas; g <= bit; g = gunEkle(g, EN_COK_GUN)) {
    const son = gunEkle(g, EN_COK_GUN - 1)
    l.push({ bas: g, bit: son < bit ? son : bit })
  }
  return l
}

/** İşleri aynı anda en çok n tane çalıştırır; sonuçlar verilen sıradadır. */
async function sirayla<T, S>(l: T[], n: number, is: (x: T) => Promise<S>): Promise<S[]> {
  const sonuc: S[] = []
  let i = 0
  const isci = async () => {
    while (i < l.length) {
      const k = i++
      sonuc[k] = await is(l[k])
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, l.length) }, isci))
  return sonuc
}

async function belgeListesi(ayar: ElogoAyari, oturum: string, istek: string[]) {
  const xml = await cagir(ayar, 'GetDocumentList', oturum + parametreler(istek))
  const sonuc = etiketler(xml, 'GetDocumentListResult')[0] ?? ''
  const mesaj = etiket(sonuc, 'resultMsg')
  if (etiket(sonuc, 'resultCode') !== '1' && !/bulunamad/i.test(mesaj))
    throw new ElogoHatasi(`e-Logo listeyi vermedi${mesaj ? `: ${mesaj}` : ''}`)
  return etiketler(xml, 'Document')
}

async function iptalListesi(ayar: ElogoAyari, oturum: string, aralik: { bas: string; bit: string }, yon: 1 | 2 = 1) {
  const belgeler = await belgeListesi(ayar, oturum, [
    'DOCUMENTTYPE=EINVOICE',
    `BEGINDATE=${aralik.bas}`,
    `ENDDATE=${aralik.bit}`,
    `OPTYPE=${yon}`,
    'DATEBY=2',
    'KEPCANCELLED=1',
  ])
  return belgeler.map((d) => {
    const b = bilgiler(d)
    const neden = Number(b.get('KEPSTATUS'))
    return {
      ettn: etiket(d, 'documentUuid'),
      neden: neden === 1 || neden === 2 || neden === 3 ? (neden as 1 | 2 | 3) : null,
      aciklama: b.get('KEPSTATUSDESC') ?? '',
      gun: gunOku(b.get('KEPCANCELEDDATE') ?? ''),
    }
  })
}

/**
 * Verilen günler arasında e-Logo'da iptal edilmiş (KEP, noter ya da GİB Portal) giden e-Faturalar.
 * bilinen: ETTN'den (küçük harf) fatura numarasına; bunlar için ayrıca sorgu yapılmaz.
 */
export async function elogoIptalleri(
  ayar: ElogoAyari,
  aralik: { bas: string; bit: string },
  bilinen: ReadonlyMap<string, string>,
): Promise<ElogoIptali[]> {
  return oturumda(ayar, async (oturum) => {
    const belgeler = (await sirayla(parcalar(aralik), 3, (p) => iptalListesi(ayar, oturum, p))).flat()
    const numaralar = new Map(bilinen)
    const okunamayan: string[] = []
    await sirayla(
      belgeler.filter((x) => !numaralar.has(x.ettn.toLowerCase())),
      4,
      async (x) => {
        const { no, mesaj } = await belgeSor(ayar, oturum, x.ettn)
        if (no) numaralar.set(x.ettn.toLowerCase(), no)
        else okunamayan.push(mesaj)
      },
    )
    // Eksik listeyle "iptal kaydı yok" denmesin.
    if (okunamayan.length > 0)
      throw new ElogoHatasi(
        `e-Logo'daki ${okunamayan.length} belgenin fatura numarası okunamadı (${okunamayan[0]}). Yeniden deneyin.`,
      )
    return belgeler.map((x) => ({ ...x, faturaNo: numaralar.get(x.ettn.toLowerCase())! }))
  })
}

/**
 * Alıcının uygulama yanıtı. 0: yanıt yok, 1: kabul, 2: red, 3: 8 gün geçtiği için otomatik kabul.
 * 4 belgede çelişkili: GetDocumentList'te temel fatura (yanıt verilemez), getInvoiceApplicationResponse'ta iade edilmiş fatura.
 */
export type ElogoYaniti = 0 | 1 | 2 | 3 | 4
/** ettn null: fatura e-Logo'da yok. yanit null: yanıt öğrenilemedi, nedeni aciklama'da. kod: GİB zarf durumu */
export type FaturaYaniti = {
  faturaNo: string
  ettn: string | null
  yanit: ElogoYaniti | null
  kod: number | null
  aciklama: string
  iptal: boolean
}

/** Belge, liste cevabında da yanıtın geldiğini yazar (APPRESPRESULT) ama gerçek serviste gelmiyor; bu yüzden ayrıca sorulur. */
async function yanitSor(ayar: ElogoAyari, oturum: string, ettn: string): Promise<{ yanit: ElogoYaniti | null; neden: string }> {
  try {
    const xml = await cagir(ayar, 'getInvoiceApplicationResponse', `${oturum}<tem:uuid>${kacis(ettn)}</tem:uuid>`)
    const y = etiket(xml, 'getInvoiceApplicationResponseResult')
    return /^[0-4]$/.test(y) ? { yanit: Number(y) as ElogoYaniti, neden: '' } : { yanit: null, neden: `e-Logo yanıt kodu: ${y || 'boş'}` }
  } catch (e) {
    // Bir faturanın yanıtı verilmedi diye diğerleri de kalmasın; bağlantı hatası ise sorguyu durdurur.
    if (e instanceof ElogoCevapHatasi) return { yanit: null, neden: e.message }
    throw e
  }
}

/**
 * Verilen e-Faturaların alıcıdaki durumu: kabul, red, yanıt bekliyor. gun: faturanın kesildiği gün (YYYY-MM-DD).
 * Listede fatura numarası gelmez; numarası bilinmeyen belgeler sorulur ve ogrenildi ile saklanır.
 * bilinen: ETTN'den (küçük harf) fatura numarasına.
 */
export async function elogoYanitlari(
  ayar: ElogoAyari,
  istenen: Array<{ faturaNo: string; gun: string }>,
  bilinen: ReadonlyMap<string, string>,
  ogrenildi: (gun: string, b: ElogoBelge) => Promise<void>,
): Promise<FaturaYaniti[]> {
  const buyuk = (x: string) => x.trim().toUpperCase()
  return oturumda(ayar, async (oturum) => {
    const numaralar = new Map(bilinen)
    const bulunan = new Map<string, Array<{ ettn: string }>>()
    for (const gun of [...new Set(istenen.map((x) => x.gun))].sort()) {
      const belgeler = (
        await belgeListesi(ayar, oturum, [
          'DOCUMENTTYPE=EINVOICE',
          `BEGINDATE=${gun}`,
          `ENDDATE=${gun}`,
          'OPTYPE=1',
          'DATEBY=1',
        ])
      ).map((d) => ({ ettn: etiket(d, 'documentUuid') }))
      const aranan = new Set(istenen.filter((x) => x.gun === gun).map((x) => buyuk(x.faturaNo)))
      const taninan = new Set(belgeler.map((x) => buyuk(numaralar.get(x.ettn.toLowerCase()) ?? '')))
      if ([...aranan].some((x) => !taninan.has(x)))
        await sirayla(
          belgeler.filter((x) => !numaralar.has(x.ettn.toLowerCase())),
          6,
          async ({ ettn }) => {
            const b = await belgeSor(ayar, oturum, ettn).catch(() => belgeSor(ayar, oturum, ettn))
            // Eksik bilgiyle "e-Logo'da yok" denmesin.
            if (!b.no) throw new ElogoHatasi(`e-Logo'daki bir belge okunamadı${b.mesaj ? ` (${b.mesaj})` : ''}. Yeniden deneyin.`)
            numaralar.set(ettn.toLowerCase(), b.no)
            await ogrenildi(gun, { ettn, tur: 'E_FATURA', faturaNo: b.no, kod: b.kod, aciklama: b.aciklama, iptal: b.iptal })
          },
        )
      for (const x of belgeler) {
        const no = buyuk(numaralar.get(x.ettn.toLowerCase()) ?? '')
        if (aranan.has(no)) bulunan.set(no, [...(bulunan.get(no) ?? []), x])
      }
    }
    return sirayla(istenen, 4, async ({ faturaNo }): Promise<FaturaYaniti> => {
      // Hata alıp yeniden gönderilen faturanın birden çok ETTN'si olabilir; tamamlanan geçerlidir.
      const adaylar = await Promise.all(
        (bulunan.get(buyuk(faturaNo)) ?? []).map(async (x) => ({ ...x, ...(await belgeSor(ayar, oturum, x.ettn)) })),
      )
      const b = adaylar.find((x) => x.kod === 1300) ?? adaylar.at(-1)
      if (!b) return { faturaNo, ettn: null, yanit: null, kod: null, aciklama: '', iptal: false }
      const { yanit, neden } = await yanitSor(ayar, oturum, b.ettn)
      return { faturaNo, ettn: b.ettn, yanit, kod: b.kod, aciklama: neden || b.aciklama, iptal: b.iptal }
    })
  })
}

export type ElogoBelge = {
  ettn: string
  tur: BelgeTuru
  faturaNo: string
  kod: number | null
  aciklama: string
  iptal: boolean
}

/**
 * Bir günün giden bütün e-Fatura ve e-Arşiv belgeleri. Her belge ayrı sorulur; öğrenildikçe yaz çağrılır, yarıda kalırsa öğrenilenler durur.
 * bitmis: sonucu kesinleşmiş ETTN'ler (küçük harf), yeniden sorulmaz. Günün belge sayısını döner.
 */
export async function elogoGunu(
  ayar: ElogoAyari,
  gun: string,
  bitmis: ReadonlySet<string>,
  yaz: (b: ElogoBelge) => Promise<void>,
  ilerleme: (yapilan: number, toplam: number) => void,
): Promise<number> {
  return oturumda(ayar, async (oturum) => {
    const belgeler: Array<{ ettn: string; tur: BelgeTuru }> = []
    for (const tur of ['E_FATURA', 'E_ARSIV'] as const)
      for (const d of await belgeListesi(ayar, oturum, [
        `DOCUMENTTYPE=${TUR[tur]}`,
        `BEGINDATE=${gun}`,
        `ENDDATE=${gun}`,
        'OPTYPE=1',
        'DATEBY=1',
      ]))
        belgeler.push({ ettn: etiket(d, 'documentUuid'), tur })
    const sorulacak = belgeler.filter((x) => !bitmis.has(x.ettn.toLowerCase()))
    let yapilan = belgeler.length - sorulacak.length
    ilerleme(yapilan, belgeler.length)
    await sirayla(sorulacak, 6, async (x) => {
      // Yüzlerce isteğin birinde bağlantı kopabilir; bir kez daha denenir.
      const b = await belgeSor(ayar, oturum, x.ettn, x.tur).catch(() => belgeSor(ayar, oturum, x.ettn, x.tur))
      if (!b.no) throw new ElogoHatasi(`e-Logo'daki bir belge okunamadı${b.mesaj ? ` (${b.mesaj})` : ''}. Yeniden deneyin.`)
      await yaz({ ...x, faturaNo: b.no, kod: b.kod, aciklama: b.aciklama, iptal: b.iptal })
      ilerleme(++yapilan, belgeler.length)
    })
    return belgeler.length
  })
}

// ---- Fatura Eşleştirme: gelen faturalar ve toplu yanıt

let zincir: Promise<unknown> = Promise.resolve()
/** İki ekranın taraması aynı hesaba aynı anda yüklenmesin; işler sırayla yapılır. */
export function elogoSirasi<T>(is: () => Promise<T>): Promise<T> {
  const p = zincir.then(is)
  zincir = p.catch(() => undefined)
  return p
}

/** vergiNo: VKN ya da TCKN. gun: faturanın tarihi. senaryo: TEMELFATURA, TICARIFATURA… */
export type GelenFatura = { ettn: string; no: string; gun: string; vergiNo: string; unvan: string; tutar: number; paraBirimi: string; senaryo: string }

/** Zip dosyasının ilk kaydı. */
function zipIlk(b: Buffer): Buffer {
  const son = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  if (son < 0) throw new Error('zip değil')
  const m = b.readUInt32LE(son + 16)
  if (b.readUInt32LE(m) !== 0x02014b50) throw new Error('zip dizini okunamadı')
  const [yontem, boy, yer] = [b.readUInt16LE(m + 10), b.readUInt32LE(m + 20), b.readUInt32LE(m + 42)]
  const bas = yer + 30 + b.readUInt16LE(yer + 26) + b.readUInt16LE(yer + 28)
  const veri = b.subarray(bas, bas + boy)
  if (yontem === 0) return veri
  if (yontem !== 8) throw new Error(`zip yöntemi ${yontem}`)
  return zlib.inflateRawSync(veri, { maxOutputLength: 50 * 1024 * 1024 })
}

/** Faturanın kendisinden (UBL) satıcı, numara ve tutar. */
export function ublOku(ettn: string, xml: string): GelenFatura {
  let x = xml
  // Görsel tasarım ve imza yüzlerce KB'tır; içlerindeki aynı adlı alanlar da karışmasın.
  for (const ad of ['UBLExtensions', 'Signature', 'AdditionalDocumentReference', 'InvoiceLine']) x = x.replace(new RegExp(`<(?:\\w+:)?${ad}[\\s>][\\s\\S]*?</(?:\\w+:)?${ad}>`, 'g'), '')
  const satici = etiketler(x, 'AccountingSupplierParty')[0] ?? ''
  const vergiNo = /<(?:\w+:)?ID[^>]*schemeID="(?:VKN|TCKN)"[^>]*>\s*(\d{10,11})\s*</.exec(satici)?.[1] ?? ''
  const unvan = etiket(etiketler(satici, 'PartyName')[0] ?? '', 'Name') || [etiket(satici, 'FirstName'), etiket(satici, 'FamilyName')].filter(Boolean).join(' ')
  const odenecek = Number(etiket(x, 'PayableAmount'))
  const f = { ettn, no: etiket(x, 'ID').toUpperCase(), gun: gunOku(etiket(x, 'IssueDate')), vergiNo, unvan, tutar: odenecek, paraBirimi: etiket(x, 'DocumentCurrencyCode') || 'TRY', senaryo: etiket(x, 'ProfileID') }
  if (!f.no || !f.gun || !Number.isFinite(odenecek)) throw new Error('fatura alanları eksik')
  return f
}

/** Aralıktaki (belge tarihine göre) gelen e-Faturaların ETTN'leri. Gelen e-Arşiv e-Logo'da listelenmez. */
export const elogoGelenleri = (ayar: ElogoAyari, aralik: { bas: string; bit: string }) =>
  oturumda(ayar, async (oturum) =>
    (await sirayla(parcalar(aralik), 2, (p) => belgeListesi(ayar, oturum, ['DOCUMENTTYPE=EINVOICE', `BEGINDATE=${p.bas}`, `ENDDATE=${p.bit}`, 'OPTYPE=2', 'DATEBY=1'])))
      .flat()
      .map((d) => etiket(d, 'documentUuid'))
      .filter(Boolean),
  )

/** Gelen faturada durum sorgusu numara vermez; numara, satıcı ve tutar faturanın içinden okunur. Fatura "alındı" diye işaretlenmez. Okunamayan belge sayısını döner. */
export async function elogoGelenIcerikleri(ayar: ElogoAyari, ettnler: string[], yaz: (f: GelenFatura) => Promise<void>, ilerleme: (yapilan: number, toplam: number) => void) {
  if (ettnler.length === 0) return 0
  return oturumda(ayar, async (oturum) => {
    let [yapilan, okunamayan] = [0, 0]
    ilerleme(0, ettnler.length)
    const al = async (ettn: string) => {
      const xml = await cagir(ayar, 'GetDocumentData', `${oturum}<tem:uuid>${kacis(ettn)}</tem:uuid>${parametreler(['DOCUMENTTYPE=EINVOICE', 'DATAFORMAT=UBL'])}`)
      const veri = etiketler(xml, 'Value')[0] ?? etiketler(xml, 'value')[0] ?? ''
      try {
        return ublOku(ettn, zipIlk(Buffer.from(veri, 'base64')).toString('utf8'))
      } catch (e) {
        // Bozuk tek belge taramayı durdurmasın; sayısı ekranda uyarılır.
        console.error(`Gelen fatura okunamadı ${ettn}:`, etiket(xml, 'resultMsg'), (e as Error).message)
        return null
      }
    }
    await sirayla(ettnler, 4, async (ettn) => {
      const f = await al(ettn).catch(() => al(ettn))
      if (f) await yaz(f)
      else okunamayan++
      ilerleme(++yapilan, ettnler.length)
    })
    return okunamayan
  })
}

/** Faturaların alıcı yanıtları. Servisin yanıt vermediği fatura sayısını döner; onlar sonra yeniden sorulur. */
export async function elogoYanitTopla(ayar: ElogoAyari, ettnler: string[], yaz: (ettn: string, yanit: ElogoYaniti) => Promise<void>, ilerleme: (yapilan: number, toplam: number) => void) {
  if (ettnler.length === 0) return 0
  return oturumda(ayar, async (oturum) => {
    let [yapilan, eksik] = [0, 0]
    ilerleme(0, ettnler.length)
    await sirayla(ettnler, 6, async (ettn) => {
      const { yanit } = await yanitSor(ayar, oturum, ettn).catch(() => yanitSor(ayar, oturum, ettn))
      if (yanit === null) eksik++
      else await yaz(ettn, yanit)
      ilerleme(++yapilan, ettnler.length)
    })
    return eksik
  })
}

/** KEP, noter ya da GİB Portal ile iptal edilmiş e-Faturaların ETTN'leri. yon: 1 giden, 2 gelen. */
export const elogoKepIptalleri = (ayar: ElogoAyari, aralik: { bas: string; bit: string }, yon: 1 | 2) =>
  oturumda(ayar, async (oturum) => (await sirayla(parcalar(aralik), 2, (p) => iptalListesi(ayar, oturum, p, yon))).flat().map((x) => x.ettn))
