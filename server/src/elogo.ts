/**
 * e-Logo PostBoxService (SOAP). Belge: "e-Logo Webservis Döküman2.pdf".
 * Yalnızca okuyan metotlar çağrılır: Login, GetDocumentList, GetDocumentStatus, Logout.
 */

/** Kullanıcıya olduğu gibi gösterilen hata. */
export class ElogoHatasi extends Error {}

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
  if (hata) throw new ElogoHatasi(`e-Logo: ${hata}`)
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

async function iptalListesi(ayar: ElogoAyari, oturum: string, aralik: { bas: string; bit: string }) {
  const belgeler = await belgeListesi(ayar, oturum, [
    'DOCUMENTTYPE=EINVOICE',
    `BEGINDATE=${aralik.bas}`,
    `ENDDATE=${aralik.bit}`,
    'OPTYPE=1',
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
