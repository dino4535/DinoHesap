import { afterEach, describe, expect, it } from 'vitest'
import { ElogoHatasi, elogoAyari, elogoIptalleri } from '../src/elogo.js'
import { ornekElogo } from './ornekElogo.mjs'

const no = (n: number) => `D362026${String(n).padStart(9, '0')}`
const ARALIK = { bas: '2026-12-01', bit: '2026-12-29' }
let e: Awaited<ReturnType<typeof ornekElogo>> | undefined
afterEach(async () => {
  await e?.kapat()
  e = undefined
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
