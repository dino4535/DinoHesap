// Sahte e-Logo PostBoxService: "e-Logo Webservis Döküman2" belgesindeki örnek cevapların biçimiyle konuşur. Ağa çıkmaz.
import http from 'node:http'
import { once } from 'node:events'

const KULLANICI = 'ornek'
const SIFRE = 'ornek&<1234>'
const zarf = (x) => `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${x}</s:Body></s:Envelope>`
const NS =
  'xmlns:a="http://schemas.datacontract.org/2004/07/eFaturaWebService" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"'
const sonuc = (kod, mesaj, cikti = '<a:outputList i:nil="true"/>') =>
  `${cikti}<a:resultCode>${kod}</a:resultCode><a:resultMsg>${mesaj}</a:resultMsg>`

/** iptaller: [{ ettn, no, neden, aciklama, gun }]; belgeler: günün giden belgeleri [{ ettn, no, gun, kod, aciklama, tur, iptal, yanit }]. istekler: çağrılan metotlar sırayla. */
export async function ornekElogo(iptaller, belgeler = []) {
  const istekler = []
  const sunucu = http.createServer(async (req, res) => {
    let govde = ''
    for await (const p of req) govde += p
    const metot = String(req.headers.soapaction ?? '')
      .replace(/"/g, '')
      .split('/')
      .pop()
    istekler.push(metot)
    const al = (ad) => new RegExp(`<tem:${ad}>([^<]*)</tem:${ad}>`).exec(govde)?.[1]
    const param = Object.fromEntries(
      [...govde.matchAll(/<arr:string>([^=<]+)=([^<]*)<\/arr:string>/g)].map((m) => [m[1], m[2]]),
    )
    const yaz = (x, kod = 200) => res.writeHead(kod, { 'Content-Type': 'text/xml; charset=utf-8' }).end(zarf(x))
    const hata = (kod, metin) =>
      yaz(`<s:Fault><faultcode>${kod}</faultcode><faultstring xml:lang="tr-TR">${metin}</faultstring></s:Fault>`, 500)

    if (metot === 'Login') {
      // Alanlar WSDL'deki sırayla gelmezse servis onları boş okur.
      const uygun =
        /<efat:passWord>ornek&amp;&lt;1234&gt;<\/efat:passWord>[\s\S]*<efat:userName>ornek<\/efat:userName>/.test(govde)
      if (!uygun) return hata('LoginFailed', 'Geçersiz kullanıcı adı/şifre')
      return yaz(
        '<LoginResponse xmlns="http://tempuri.org/"><LoginResult>true</LoginResult><sessionID>oturum-1</sessionID></LoginResponse>',
      )
    }
    if (al('sessionID') !== 'oturum-1') return hata('InvalidSession', 'Geçersiz session id. Lütfen önce login olun!')
    if (metot === 'Logout') return yaz('<LogoutResponse xmlns="http://tempuri.org/"/>')
    if (metot === 'GetDocumentList') {
      // Gerçek serviste görülen kural; belgede yazmıyor
      if (Date.parse(param.ENDDATE) - Date.parse(param.BEGINDATE) > 30 * 86_400_000)
        return yaz(
          `<GetDocumentListResponse xmlns="http://tempuri.org/"><GetDocumentListResult ${NS}>${sonuc(-1, 'Başlangıç ve bitiş tarih aralığı 30 günden fazla olamaz!')}</GetDocumentListResult></GetDocumentListResponse>`,
        )
      const iptalSorgusu =
        param.DOCUMENTTYPE === 'EINVOICE' && param.OPTYPE === '1' && param.DATEBY === '2' && param.KEPCANCELLED === '1'
const gunluk = param.OPTYPE === '1' && param.DATEBY === '1' && !param.KEPCANCELLED
      const kaynak = iptalSorgusu ? iptaller : gunluk ? belgeler.filter((x) => (x.tur ?? 'EINVOICE') === param.DOCUMENTTYPE) : []
      const l = kaynak.filter((x) => x.gun >= param.BEGINDATE && x.gun <= param.ENDDATE)
      const satirlar = l.map(
        (x) =>
          `<a:Document><a:docInfo xmlns:b="http://schemas.microsoft.com/2003/10/Serialization/Arrays"><b:string>ENVELOPEID=0c42b343</b:string><b:string>KepStatus=${x.neden}</b:string><b:string>KepStatusDesc=${x.aciklama ?? ''}</b:string><b:string>KepCanceledDate=${x.gun}T10:20:30</b:string></a:docInfo><a:documentId i:nil="true"/><a:documentJSon i:nil="true"/><a:documentUuid>${x.ettn}</a:documentUuid></a:Document>`,
      )
      return yaz(
        `<GetDocumentListResponse xmlns="http://tempuri.org/"><GetDocumentListResult ${NS}>${sonuc(1, 'Başarılı')}</GetDocumentListResult><docList ${NS}>${satirlar.join('')}</docList></GetDocumentListResponse>`,
      )
    }
    // yanit: sayı ya da hata metni
    if (metot === 'getInvoiceApplicationResponse') {
      const y = [...belgeler, ...iptaller].find((x) => x.ettn === al('uuid'))?.yanit ?? 0
      if (typeof y === 'string') return hata('YanitYok', y)
      return yaz(
        `<getInvoiceApplicationResponseResponse xmlns="http://tempuri.org/"><getInvoiceApplicationResponseResult>${y}</getInvoiceApplicationResponseResult></getInvoiceApplicationResponseResponse>`,
      )
    }
    if (metot === 'GetDocumentStatus') {
      const x = [...iptaller, ...belgeler].find((y) => y.ettn === al('uuid') && (y.tur ?? 'EINVOICE') === param.DOCUMENTTYPE)
      const cikti = `<a:outputList xmlns:b="http://schemas.microsoft.com/2003/10/Serialization/Arrays"><b:string>ElementId=${x?.no}</b:string></a:outputList>`
      return yaz(
        `<GetDocumentStatusResponse xmlns="http://tempuri.org/"><GetDocumentStatusResult ${NS}>${x?.no ? sonuc(1, 'Başarılı', cikti) : sonuc(-1, 'Belge bulunamadı')}</GetDocumentStatusResult><statusInfo ${NS}><a:code>${x?.kod ?? 1300}</a:code><a:description>${x?.aciklama ?? ''}</a:description><a:isCancel>${!!x?.iptal}</a:isCancel><a:status>1</a:status></statusInfo></GetDocumentStatusResponse>`,
      )
    }
    return hata('Beklenmeyen', metot)
  })
  await once(sunucu.listen(0, '127.0.0.1'), 'listening')
  const url = `http://127.0.0.1:${sunucu.address().port}/PostBoxService.svc`
  return {
    url,
    istekler,
    ayar: { url, kullanici: KULLANICI, sifre: SIFRE },
    ortam: { ELOGO_URL: url, ELOGO_USER: KULLANICI, ELOGO_PASSWORD: SIFRE },
    kapat: () => new Promise((r) => sunucu.close(r)),
  }
}
