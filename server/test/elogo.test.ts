import { afterEach, describe, expect, it } from 'vitest'
import { ElogoHatasi, elogoAyari, elogoIptalleri, elogoYanitlari, type ElogoBelge } from '../src/elogo.js'
import { ornekElogo } from './ornekElogo.mjs'

const no = (n: number) => `D362026${String(n).padStart(9, '0')}`
const ARALIK = { bas: '2026-12-01', bit: '2026-12-29' }
let e: Awaited<ReturnType<typeof ornekElogo>> | undefined
afterEach(async () => {
  await e?.kapat()
  e = undefined
})

describe('e-Logo alıcı yanıtı', () => {
  const GUN = '2026-12-21'
  const sor = (nolar: number[], bilinen = new Map<string, string>(), l: ElogoBelge[] = []) =>
    elogoYanitlari(e!.ayar, nolar.map((n) => ({ faturaNo: no(n), gun: GUN })), bilinen, async (_, b) => void l.push(b))
  it('red, kabul ve yanıtsız faturayı ayırır; olmayanı bulunamadı sayar; yalnızca okur', async () => {
    e = await ornekElogo([], [0, 1, 2, 3, 4].map((yanit) => ({ ettn: `EE-${yanit}`, no: no(yanit + 1), gun: GUN, yanit })))
    const r = await sor([1, 2, 3, 4, 5, 99])
    expect(r.map((x) => [x.faturaNo, x.ettn, x.yanit])).toEqual([...[0, 1, 2, 3, 4].map((y) => [no(y + 1), `EE-${y}`, y]), [no(99), null, null]])
    expect(new Set(e.istekler)).toEqual(new Set(['Login', 'GetDocumentList', 'GetDocumentStatus', 'getInvoiceApplicationResponse', 'Logout']))
  })
  it('bir faturanın yanıtı öğrenilemezse nedeni yazılır, diğerleri etkilenmez', async () => {
    e = await ornekElogo([], [
      { ettn: 'EE-1', no: no(1), gun: GUN, yanit: 'Yanıt bulunamadı' },
      { ettn: 'EE-2', no: no(2), gun: GUN, yanit: -1 },
      { ettn: 'EE-3', no: no(3), gun: GUN, yanit: 2 },
    ])
    expect((await sor([1, 2, 3])).map((x) => [x.yanit, x.aciklama])).toEqual([
      [null, 'e-Logo: Yanıt bulunamadı'],
      [null, 'e-Logo yanıt kodu: -1'],
      [2, ''],
    ])
  })
  it('numarası bilinen belgeler taranmaz; öğrenilenler saklanmak üzere verilir', async () => {
    e = await ornekElogo([], [1, 2, 3].map((n) => ({ ettn: `EE-${n}`, no: no(n), gun: GUN, yanit: 2 })))
    const ogrenilen: ElogoBelge[] = []
    await sor([2], new Map([['ee-2', no(2)]]), ogrenilen)
    expect(ogrenilen).toEqual([])
    expect(e.istekler.filter((x) => x === 'GetDocumentStatus')).toHaveLength(1)
    await sor([2], new Map(), ogrenilen)
    expect(ogrenilen.map((x) => x.faturaNo).sort()).toEqual([no(1), no(2), no(3)])
  })
  it('yeniden gönderilen faturada tamamlanan belge geçerlidir', async () => {
    e = await ornekElogo([], [
      { ettn: 'EE-1', no: no(1), gun: GUN, yanit: 2, kod: 1300 },
      { ettn: 'EE-2', no: no(1), gun: GUN, yanit: 0, kod: 1160 },
    ])
    expect(await sor([1])).toMatchObject([{ ettn: 'EE-1', yanit: 2, kod: 1300 }])
  })
  it('okunamayan belge varken "yok" denmez', async () => {
    e = await ornekElogo([], [{ ettn: 'EE-1', no: '', gun: GUN }])
    await expect(sor([1])).rejects.toThrow(/belge okunamadı/)
    expect(e.istekler.at(-1)).toBe('Logout')
  })
})

describe('e-Logo iptal sorgusu', () => {
  it('iptal edilenleri nedeni, günü ve fatura numarasıyla getirir; yalnızca okuyan metotları çağırır', async () => {
    e = await ornekElogo([
      { ettn: 'AAAA-1', no: no(1), neden: 3, gun: '2026-12-22' },
      { ettn: 'AAAA-2', no: no(2), neden: 1, aciklama: 'Yanlış &amp; eksik', gun: '2026-12-23' },
      { ettn: 'AAAA-3', no: no(3), neden: 2, gun: '2026-11-01' },
    ])
    expect(await elogoIptalleri(e.ayar, ARALIK, new Map())).toEqual([
      { ettn: 'AAAA-1', faturaNo: no(1), neden: 3, aciklama: '', gun: '2026-12-22' },
      { ettn: 'AAAA-2', faturaNo: no(2), neden: 1, aciklama: 'Yanlış & eksik', gun: '2026-12-23' },
    ])
    expect(e.istekler).toEqual(['Login', 'GetDocumentList', 'GetDocumentStatus', 'GetDocumentStatus', 'Logout'])
  })
  it('numarası bilinen ETTN yeniden sorulmaz', async () => {
    e = await ornekElogo([{ ettn: 'AAAA-1', no: no(1), neden: 3, gun: '2026-12-22' }])
    const l = await elogoIptalleri(e.ayar, ARALIK, new Map([['aaaa-1', no(1)]]))
    expect(l.map((x) => x.faturaNo)).toEqual([no(1)])
    expect(e.istekler).toEqual(['Login', 'GetDocumentList', 'Logout'])
  })
  it('30 günden uzun aralık parça parça sorulur; hiçbir gün atlanmaz, iki kez sayılmaz', async () => {
    const gunler = ['2026-01-01', '2026-01-30', '2026-01-31', '2026-03-01', '2026-12-29']
    e = await ornekElogo(gunler.map((gun, i) => ({ ettn: `CCCC-${i}`, no: no(i + 1), neden: 3, gun })))
    const l = await elogoIptalleri(e.ayar, { bas: '2026-01-01', bit: '2026-12-29' }, new Map())
    expect(l.map((x) => x.gun)).toEqual(gunler)
    expect(e.istekler.filter((x) => x === 'GetDocumentList')).toHaveLength(13)
    expect(e.istekler.filter((x) => x === 'Login')).toHaveLength(1)
  })
  it('iptal yoksa boş döner', async () => {
    e = await ornekElogo([])
    expect(await elogoIptalleri(e.ayar, ARALIK, new Map())).toEqual([])
  })
  it('numarası okunamayan belge varsa sonuç eksik verilmez; oturum yine kapanır', async () => {
    e = await ornekElogo([
      { ettn: 'AAAA-1', no: no(1), neden: 3, gun: '2026-12-22' },
      { ettn: 'AAAA-2', no: '', neden: 3, gun: '2026-12-22' },
    ])
    await expect(elogoIptalleri(e.ayar, ARALIK, new Map())).rejects.toThrow(
      /1 belgenin fatura numarası okunamadı.*Belge bulunamadı/,
    )
    expect(e.istekler.at(-1)).toBe('Logout')
  })
  it('hatalar anlaşılır ve şifreyi içermez', async () => {
    e = await ornekElogo([])
    const hata = (ek: object) =>
      elogoIptalleri({ ...e!.ayar, ...ek }, ARALIK, new Map()).then(
        () => null,
        (x: unknown) => x as Error,
      )
    const yanlis = await hata({ sifre: 'gizli-sifre' })
    expect(yanlis).toBeInstanceOf(ElogoHatasi)
    expect(yanlis!.message).toBe('e-Logo: Geçersiz kullanıcı adı/şifre')
    expect((await hata({ url: 'http://127.0.0.1:9/x' }))!.message).toContain("e-Logo'ya ulaşılamadı")
  })
})

it('ayar eksikse ya da adres şifresizse bağlanılmaz', () => {
  const tam = { ELOGO_URL: 'https://ornek.test/PostBoxService.svc', ELOGO_USER: 'a', ELOGO_PASSWORD: 'b' }
  expect(elogoAyari(tam)).toEqual({ url: tam.ELOGO_URL, kullanici: 'a', sifre: 'b' })
  // Tanım sayfasının adresi yapıştırılmış olabilir
  expect(elogoAyari({ ...tam, ELOGO_URL: `${tam.ELOGO_URL}?wsdl` }).url).toBe(tam.ELOGO_URL)
  expect(() => elogoAyari({ ...tam, ELOGO_PASSWORD: '' })).toThrow('e-Logo bağlantısı tanımlı değil')
  expect(() => elogoAyari({ ...tam, ELOGO_URL: 'http://ornek.test/x' })).toThrow('https')
  expect(elogoAyari({ ...tam, ELOGO_URL: 'http://127.0.0.1:5/x' }).url).toBe('http://127.0.0.1:5/x')
})
