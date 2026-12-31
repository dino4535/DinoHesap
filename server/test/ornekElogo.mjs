// Sahte e-Logo PostBoxService: "e-Logo Webservis Döküman2" belgesindeki örnek cevapların biçimiyle konuşur. Ağa çıkmaz.
import http from 'node:http'
import { once } from 'node:events'
import zlib from 'node:zlib'

const KULLANICI = 'ornek'
const SIFRE = 'ornek&<1234>'
const zarf = (x) => `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${x}</s:Body></s:Envelope>`
const NS =
  'xmlns:a="http://schemas.datacontract.org/2004/07/eFaturaWebService" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"'
const sonuc = (kod, mesaj, cikti = '<a:outputList i:nil="true"/>') =>
  `${cikti}<a:resultCode>${kod}</a:resultCode><a:resultMsg>${mesaj}</a:resultMsg>`

/** Tek dosyalı zip (deflate) */
function zip(metin) {
  const veri = zlib.deflateRawSync(Buffer.from(metin))
  const yerel = Buffer.alloc(35)
  yerel.writeUInt32LE(0x04034b50, 0)
  yerel.writeUInt16LE(5, 26)
  yerel.write('x.xml', 30)
  const dizin = Buffer.alloc(51)
  dizin.writeUInt32LE(0x02014b50, 0)
  dizin.writeUInt16LE(8, 10)
  dizin.writeUInt32LE(veri.length, 20)
  dizin.writeUInt16LE(5, 28)
  dizin.write('x.xml', 46)
  const son = Buffer.alloc(22)
  son.writeUInt32LE(0x06054b50, 0)
  son.writeUInt32LE(35 + veri.length, 16)
  return Buffer.concat([yerel, veri, dizin, son])
}
/** Gelen fatura; asıl alanlarla karışabilecek aynı adlı alanlar da vardır */
const ubl = (x) => `<Invoice xmlns:cac="a" xmlns:cbc="b" xmlns:ext="e"><ext:UBLExtensions><ds:Signature Id="1"><cbc:ID>IMZA</cbc:ID></ds:Signature></ext:UBLExtensions><cbc:ProfileID>${x.senaryo ?? 'TEMELFATURA'}</cbc:ProfileID><cbc:ID>${x.no}</cbc:ID><cbc:UUID>${x.ettn}</cbc:UUID><cbc:IssueDate>${x.gun}</cbc:IssueDate><cbc:DocumentCurrencyCode>${x.para ?? 'TRY'}</cbc:DocumentCurrencyCode><cac:AdditionalDocumentReference><cbc:ID>EK</cbc:ID><cbc:IssueDate>2000-01-01</cbc:IssueDate></cac:AdditionalDocumentReference><cac:Signature><cbc:ID schemeID="VKN_TCKN">9999999999</cbc:ID></cac:Signature><cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="MERSISNO">0123</cbc:ID></cac:PartyIdentification><cac:PartyIdentification><cbc:ID schemeID="${x.vergiNo.length === 11 ? 'TCKN' : 'VKN'}">${x.vergiNo}</cbc:ID></cac:PartyIdentification>${x.kisi ? `<cac:Person><cbc:FirstName>${x.kisi[0]}</cbc:FirstName><cbc:FamilyName>${x.kisi[1]}</cbc:FamilyName></cac:Person>` : `<cac:PartyName><cbc:Name>${x.unvan}</cbc:Name></cac:PartyName>`}</cac:Party></cac:AccountingSupplierParty><cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="TRY">${x.tutar}</cbc:PayableAmount></cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:ID>1</cbc:ID></cac:InvoiceLine></Invoice>`

/** iptaller: [{ ettn, no, neden, aciklama, gun }]; belgeler: günün giden belgeleri [{ ettn, no, gun, kod, aciklama, tur, iptal, yanit }]; yon: 'GELEN' olanlar gelen faturadır (ek olarak vergiNo, unvan ya da kisi, tutar). istekler: çağrılan metotlar sırayla. */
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
        param.DOCUMENTTYPE === 'EINVOICE' && ['1', '2'].includes(param.OPTYPE) && param.DATEBY === '2' && param.KEPCANCELLED === '1'
      const yonde = (x) => (x.yon === 'GELEN' ? '2' : '1') === param.OPTYPE
      const gunluk = param.DATEBY === '1' && !param.KEPCANCELLED
      const kaynak = iptalSorgusu ? iptaller : gunluk ? belgeler.filter((x) => (x.tur ?? 'EINVOICE') === param.DOCUMENTTYPE) : []
      const l = kaynak.filter((x) => yonde(x) && x.gun >= param.BEGINDATE && x.gun <= param.ENDDATE)
      const satirlar = l.map(
        (x) =>
          `<a:Document><a:docInfo xmlns:b="http://schemas.microsoft.com/2003/10/Serialization/Arrays"><b:string>ENVELOPEID=0c42b343</b:string><b:string>KepStatus=${x.neden}</b:string><b:string>KepStatusDesc=${x.aciklama ?? ''}</b:string><b:string>KepCanceledDate=${x.gun}T10:20:30</b:string></a:docInfo><a:documentId i:nil="true"/><a:documentJSon i:nil="true"/><a:documentUuid>${x.ettn}</a:documentUuid></a:Document>`,
      )
      return yaz(
        `<GetDocumentListResponse xmlns="http://tempuri.org/"><GetDocumentListResult ${NS}>${sonuc(1, 'Başarılı')}</GetDocumentListResult><docList ${NS}>${satirlar.join('')}</docList></GetDocumentListResponse>`,
      )
    }
    if (metot === 'GetDocumentData') {
      const x = belgeler.find((y) => y.yon === 'GELEN' && y.ettn === al('uuid'))
      if (param.DATAFORMAT !== 'UBL' || !x) return hata('BelgeYok', 'Belge bulunamadı')
      const veri = x.bozuk ? 'AAAA' : zip(ubl(x)).toString('base64')
      return yaz(
        `<GetDocumentDataResponse xmlns="http://tempuri.org/"><GetDocumentDataResult ${NS}>${sonuc(1, 'Başarılı')}</GetDocumentDataResult><document ${NS}><a:binaryData><a:Value>${veri}</a:Value></a:binaryData></document></GetDocumentDataResponse>`,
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
      const x = [...iptaller, ...belgeler].find((y) => y.ettn === al('uuid') && y.yon !== 'GELEN' && (y.tur ?? 'EINVOICE') === param.DOCUMENTTYPE)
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
