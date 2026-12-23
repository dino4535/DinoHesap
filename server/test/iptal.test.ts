import zlib from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { faturaTuru, iptalKitabi, suzgecOku, type IptalFatura } from '../src/iptalFatura.js'
import { dosya, fatura, type FaturaSecenek } from './ornek.js'
import { sunucuAc } from './yerelSunucu.mjs'

const no = (seri: string, sira: number) => `${seri}2026${String(sira).padStart(9, '0')}`

describe('faturaTuru', () => {
  it('ilk harfe göre ayırır', () => {
    expect(['D36', 'D20', 'I03', 'S01', 'M02'].map((s) => faturaTuru(no(s, 1)))).toEqual([
      'E_FATURA',
      'E_FATURA',
      'E_ARSIV',
      'E_ARSIV',
      'E_ARSIV',
    ])
    expect(faturaTuru(` ${no('d36', 1).toLowerCase()} `)).toBe('E_FATURA')
    expect(faturaTuru(no('i03', 1))).toBe('E_ARSIV')
  })
  it('tanımadığını tahmin etmez', () => {
    const belirsiz = [
      '',
      null,
      undefined,
      no('A01', 1),
      no('İ03', 1),
      no('ı03', 1),
      no('D36', 1).slice(1),
      `${no('D36', 1)}0`,
      'D362026-00000001',
      'D2KDR01-00000042',
      'IADE000000000001',
      '2026000000000001',
    ]
    expect(belirsiz.map(faturaTuru)).toEqual(belirsiz.map(() => 'BELIRSIZ'))
  })
})

describe('suzgecOku', () => {
  const g = { bas: '2026-12-01', bit: '2026-12-21', depot: '', tur: '' }
  it('geçerli süzgeç', () => {
    expect(suzgecOku({ ...g, depot: ' DIST2K ', tur: 'E_ARSIV' })).toEqual({
      bas: g.bas,
      bit: g.bit,
      depo: 'DIST2K',
      tur: 'E_ARSIV',
    })
    expect(suzgecOku({ bas: g.bas, bit: g.bas })).toEqual({ bas: g.bas, bit: g.bas, depo: '', tur: '' })
    expect(suzgecOku({ ...g, bas: '2028-01-01', bit: '2028-12-31' })).toMatchObject({ bas: '2028-01-01' })
  })
  it('geçersiz süzgeç Türkçe hata verir', () => {
    const bozuk: Array<[object, RegExp]> = [
      [{ bas: '' }, /tarih/i],
      [{ bas: '2026-02-30' }, /tarih/i],
      [{ bas: '21.12.2026' }, /tarih/i],
      [{ bas: ['2026-12-01', '2026-12-02'] }, /tarih/i],
      [{ bas: '0000-01-01' }, /tarih/i],
      [{ bas: '2026-12-22' }, /sonra/],
      [{ bas: '2025-12-20' }, /366/],
      [{ tur: 'HEPSI' }, /tür/i],
      [{ tur: ['E_ARSIV'] }, /tür/i],
      [{ depot: ['a'] }, /depo/i],
      [{ depot: 'x'.repeat(33) }, /depo/i],
    ]
    for (const [x, metin] of bozuk) expect(() => suzgecOku({ ...g, ...x })).toThrow(metin)
  })
})

const ornek = (x: Partial<IptalFatura>): IptalFatura => ({
  tarih: '2026-12-21',
  depo: 'DIST2K',
  pozisyon: 'P1',
  temsilci: 'Ayşe',
  tur: 'E_FATURA',
  faturaNo: no('D36', 1),
  kod: 'F1',
  kesim: '2026-12-21T11:13:00',
  cariKod: 'C1',
  unvan: 'ŞİRİN BÜFE',
  vergiNo: '0011111111',
  satisTuru: 'HHSATIS',
  kdv: 10,
  toplam: 100,
  ...x,
})

describe('iptalKitabi', () => {
  const s = { bas: '2026-12-01', bit: '2026-12-21', depo: '', tur: '' } as const
  const satirlar = [ornek({ toplam: 0.1 }), ornek({ toplam: 0.2, depo: 'DIST2F' }), ornek({ tur: 'E_ARSIV' })]
  it('Belirsiz sayfası yalnızca gerektiğinde açılır', () => {
    expect(iptalKitabi(satirlar, s, new Date()).map((x) => x.ad)).toEqual(['Özet', 'e-Fatura', 'e-Arşiv'])
    expect(iptalKitabi([ornek({ tur: 'BELIRSIZ' })], s, new Date()).map((x) => x.ad)).toEqual([
      'Özet',
      'e-Fatura',
      'e-Arşiv',
      'Belirsiz',
    ])
    expect(iptalKitabi([ornek({})], { ...s, tur: 'E_FATURA' }, new Date()).map((x) => x.ad)).toEqual([
      'Özet',
      'e-Fatura',
    ])
  })
  it('özet tür ve depoya göre toplar, saat İstanbul saatidir', () => {
    const [ozet, eFatura] = iptalKitabi(satirlar, s, new Date('2026-12-21T21:30:00Z'))
    expect(ozet.ust).toEqual([
      ['Tarih aralığı', '01.12.2026 - 21.12.2026'],
      ['Depo', 'Bütün depolar'],
      ['Fatura türü', 'Hepsi'],
      ['Hazırlanma', '22.12.2026 00:30'],
    ])
    expect(ozet.satirlar).toEqual([
      { h: ['e-Fatura', 'İzmir', 1, 10, 0.1] },
      { h: ['e-Fatura', 'Manisa', 1, 10, 0.2] },
      { h: ['e-Fatura toplamı', null, 2, 20, 0.3], kalin: true },
      { h: ['e-Arşiv', 'İzmir', 1, 10, 100] },
      { h: ['e-Arşiv toplamı', null, 1, 10, 100], kalin: true },
      { h: ['Genel toplam', null, 3, 30, 100.3], kalin: true },
    ])
    expect(eFatura.satirlar.at(-1)).toMatchObject({ kalin: true })
    expect(eFatura.satirlar.at(-1)!.h).toEqual(expect.arrayContaining(['Toplam', '2 fatura', 20, 0.3]))
  })
})

describe('uçlar', () => {
  let s: Awaited<ReturnType<typeof sunucuAc>>
  const token: Record<string, string> = {}
  const json = { 'Content-Type': 'application/json' }
  const cek = (yol: string, kim = 'sef') =>
    fetch(s.adres + yol, { headers: token[kim] ? { Authorization: `Bearer ${token[kim]}` } : {} })
  const gonder = (yol: string, govde: object) =>
    fetch(s.adres + yol, {
      method: 'POST',
      headers: { ...json, Authorization: `Bearer ${token.yonetici}` },
      body: JSON.stringify(govde),
    })
  const giris = async (userName: string) => {
    token[userName] = (
      (await (
        await fetch(`${s.adres}/api/auth/login`, {
          method: 'POST',
          headers: json,
          body: JSON.stringify({ userName, password: 'deneme-1234' }),
        })
      ).json()) as { token: string }
    ).token
  }
  const yukle = async (ad: string, depo: string, faturalar: unknown[]) => {
    const f = new FormData()
    f.append('files', new Blob([new Uint8Array(dosya(faturalar))]), ad)
    f.append('depotMap', JSON.stringify({ [ad]: depo }))
    const r = (await (
      await fetch(`${s.adres}/api/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token.yonetici}` },
        body: f,
      })
    ).json()) as { statusUrl: string }
    for (;;) {
      const v = (await (await cek(r.statusUrl, 'yonetici')).json()) as any
      const is = v.job ?? v
      if (is.status === 'completed') return
      if (is.status === 'failed') throw new Error(JSON.stringify(is))
      await new Promise((x) => setTimeout(x, 80))
    }
  }
  const f = (kod: string, legal: string | null, x: FaturaSecenek = {}) => ({
    ...fatura(kod, { durum: 'X', ...x }),
    LEGALNUMBER: legal,
  })
  const Q = 'bas=2026-12-01&bit=2026-12-31'
  const liste = async (q: string) =>
    ((await (await cek(`/api/iptal-faturalar?${q}`)).json()) as { satirlar: IptalFatura[] }).satirlar

  beforeAll(async () => {
    s = await sunucuAc(3213)
    await fetch(`${s.adres}/api/users`, {
      method: 'POST',
      headers: { ...json, 'x-admin-secret': s.adminSecret },
      body: JSON.stringify({ userName: 'yonetici', password: 'deneme-1234', roleCode: 'ADMIN' }),
    })
    await giris('yonetici')
    await gonder('/api/users', { userName: 'sef', password: 'deneme-1234', roleCode: 'SHEF' })
    await gonder('/api/users', {
      userName: 'temsilci',
      password: 'deneme-1234',
      roleCode: 'TEMSILCI',
      pozisyonlar: ['D2KDR01'],
    })
    await giris('sef')
    await giris('temsilci')
    await yukle('20261221_DIST2K_SALES.json', 'DIST2K', [
      f('A1', no('D36', 7), { tutar: 500.25 }),
      f('A2', no('I03', 3), { pozisyon: 'D2KDR02' }),
      f('A3', null),
      f('GECERLI', no('D36', 8), { durum: 'I' }),
    ])
    await yukle('20261222_DIST2F_SALES.json', 'DIST2F', [f('B1', no('M02', 1), { pozisyon: 'M1' })])
    await gonder('/api/position-representatives', {
      positionCode: 'D2KDR01',
      representativeName: 'Ayşe Demir',
      phoneNumber: '1',
    })
  })
  afterAll(() => s?.kapat())

  it('yalnızca iptalleri, türü ve kesim saatiyle listeler', async () => {
    const l = await liste(Q)
    expect(l.map((x) => [x.tarih, x.depo, x.kod, x.tur])).toEqual([
      ['2026-12-21', 'DIST2K', 'A3', 'BELIRSIZ'],
      ['2026-12-21', 'DIST2K', 'A1', 'E_FATURA'],
      ['2026-12-21', 'DIST2K', 'A2', 'E_ARSIV'],
      ['2026-12-22', 'DIST2F', 'B1', 'E_ARSIV'],
    ])
    expect(l[1]).toEqual({
      tarih: '2026-12-21',
      depo: 'DIST2K',
      pozisyon: 'D2KDR01',
      temsilci: 'Ayşe Demir',
      tur: 'E_FATURA',
      faturaNo: no('D36', 7),
      kod: 'A1',
      kesim: '2026-12-21T11:13:00',
      cariKod: 'D2K0001',
      unvan: 'ŞİRİN BÜFE D2K0001',
      vergiNo: '1111111111',
      satisTuru: 'HHSATIS',
      kdv: fatura('A1', { tutar: 500.25 }).TAXAMOUNT,
      toplam: 500.25,
    })
    expect(l[2].temsilci).toBe('')
  })
  it('tarih, depo ve tür süzer', async () => {
    const kodlar = async (q: string) => (await liste(q)).map((x) => x.kod)
    expect(await kodlar('bas=2026-12-22&bit=2026-12-22')).toEqual(['B1'])
    expect(await kodlar(`${Q}&depot=DIST2F`)).toEqual(['B1'])
    expect(await kodlar(`${Q}&tur=E_ARSIV`)).toEqual(['A2', 'B1'])
    expect(await kodlar(`${Q}&tur=BELIRSIZ&depot=DIST2K`)).toEqual(['A3'])
    expect(await kodlar('bas=2026-11-01&bit=2026-11-30&depot=&tur=')).toEqual([])
  })
  it('geçersiz istek 400', async () => {
    for (const yol of ['/api/iptal-faturalar', '/api/iptal-faturalar/excel']) {
      for (const q of [
        '',
        'bas=2026-02-30&bit=2026-03-01',
        'bas=2026-12-02&bit=2026-12-01',
        'bas=2025-01-01&bit=2026-12-01',
        `${Q}&tur=X`,
      ]) {
        const r = await cek(`${yol}?${q}`)
        expect([yol, q, r.status]).toEqual([yol, q, 400])
        expect(await r.text()).toMatch(/tarih|gün|tür/i)
      }
    }
  })
  it('oturumsuz 401, temsilciye 403', async () => {
    for (const yol of ['/api/iptal-faturalar', '/api/iptal-faturalar/excel']) {
      expect((await cek(`${yol}?${Q}`, 'yok')).status).toBe(401)
      // Kullanıcısı olmayan yönetici anahtarı da listeyi açmaz.
      expect((await fetch(`${s.adres}${yol}?${Q}`, { headers: { 'x-admin-secret': s.adminSecret } })).status).toBe(401)
      expect((await cek(`${yol}?${Q}`, 'temsilci')).status).toBe(403)
      expect((await cek(`${yol}?${Q}`, 'yonetici')).status).toBe(200)
    }
  })
  it('Excel aynı süzgeçle iner', async () => {
    const r = await cek(`/api/iptal-faturalar/excel?${Q}&tur=E_FATURA`)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(r.headers.get('content-disposition')).toBe(
      'attachment; filename="iptal-faturalar_2026-12-01_2026-12-31.xlsx"',
    )
    expect(r.headers.get('cache-control')).toBe('no-store')
    const b = Buffer.from(await r.arrayBuffer())
    expect(b.readUInt32LE(0)).toBe(0x04034b50)
    const metin = sayfalar(b)
    expect(metin).toContain(no('D36', 7))
    expect(metin).toContain('<v>500.25</v>')
    expect(metin).not.toContain(no('I03', 3))
    expect(metin).not.toContain(no('D36', 8))
  })
})

/** Dosyadaki bütün parçaların açılmış metni. */
function sayfalar(b: Buffer) {
  let metin = ''
  for (let p = 0; b.readUInt32LE(p) === 0x04034b50; ) {
    const veri = p + 30 + b.readUInt16LE(p + 26) + b.readUInt16LE(p + 28)
    const son = veri + b.readUInt32LE(p + 18)
    metin += zlib.inflateRawSync(b.subarray(veri, son)).toString('utf8')
    p = son
  }
  return metin
}
