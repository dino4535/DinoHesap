import zlib from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { faturaTuru, iptalKitabi, suzgecOku, type IptalFatura } from '../src/iptalFatura.js'
import { dosya, fatura, type FaturaSecenek } from './ornek.js'
import { ornekElogo } from './ornekElogo.mjs'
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
  const g = { bas: '2026-12-01', bit: '2026-12-21', depot: '' }
  it('geçerli süzgeç', () => {
    expect(suzgecOku({ ...g, depot: ' DIST2K ' })).toEqual({ bas: g.bas, bit: g.bit, depo: 'DIST2K', durum: '' })
    expect(suzgecOku({ bas: g.bas, bit: g.bas, durum: 'BEKLIYOR' })).toEqual({
      bas: g.bas,
      bit: g.bas,
      depo: '',
      durum: 'BEKLIYOR',
    })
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
      [{ durum: 'HEPSI' }, /durum/i],
      [{ durum: ['BEKLIYOR'] }, /durum/i],
      [{ durum: 'YOK' }, /durum/i],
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
  faturaNo: no('D36', 1),
  kod: 'F1',
  kesim: '2026-12-21T11:13:00',
  cariKod: 'C1',
  unvan: 'ŞİRİN BÜFE',
  vergiNo: '0011111111',
  satisTuru: 'HHSATIS',
  kdv: 10,
  toplam: 100,
  durum: null,
  elogo: null,
  ...x,
})

describe('iptalKitabi', () => {
  const s = { bas: '2026-12-01', bit: '2026-12-21', depo: '', durum: '' } as const
  const iade = { kod: 'IADE_KESILDI', ekleyen: 'muhasebe', zaman: '2026-12-21T21:15:00.000Z' } as const
  const elogo = { iptal: true, neden: 3, aciklama: '', gun: '2026-12-22', zaman: '2026-12-22T08:00:00.000Z' } as const
  const satirlar = [ornek({ toplam: 0.1, durum: iade, elogo }), ornek({ toplam: 0.2, depo: 'DIST2F' })]
  it('özet depoya göre toplar, saat İstanbul saatidir', () => {
    const [ozet, liste] = iptalKitabi({ satirlar, taninmayan: 2 }, s, new Date('2026-12-21T21:30:00Z'))
    expect(ozet.ust).toEqual([
      ['Tarih aralığı', '01.12.2026 - 21.12.2026'],
      ['Depo', 'Bütün depolar'],
      ['Numarası tanınmayan', '2 iptal fatura, listede yok'],
      ['Hazırlanma', '22.12.2026 00:30'],
    ])
    expect(ozet.satirlar).toEqual([
      { h: ['İzmir', 1, 10, 0.1] },
      { h: ['Manisa', 1, 10, 0.2] },
      { h: ['Toplam', 2, 20, 0.3], kalin: true },
    ])
    expect(liste.ad).toBe('İptal e-Faturalar')
    expect(liste.satirlar[0].h.slice(-7)).toEqual([
      'Tamamlandı',
      'Faturaya iade kesildi',
      'muhasebe',
      '22.12.2026 00:15',
      "GİB Portal'dan iptal edildi",
      '22.12.2026',
      '22.12.2026 11:00',
    ])
    expect(liste.satirlar[1].h.slice(-7)).toEqual(['Bekliyor', '', '', '', 'Sorgulanmadı', '', ''])
    expect(liste.satirlar.at(-1)).toMatchObject({ kalin: true })
    expect(liste.satirlar.at(-1)!.h).toEqual(expect.arrayContaining(['Toplam', '2 fatura', 20, 0.3]))
  })
  it('hepsi tanındıysa özette ayrıca yazılmaz', () => {
    const [ozet] = iptalKitabi({ satirlar, taninmayan: 0 }, s, new Date())
    expect(ozet.ust!.map((x) => x[0])).toEqual(['Tarih aralığı', 'Depo', 'Hazırlanma'])
  })
})

describe('uçlar', () => {
  let s: Awaited<ReturnType<typeof sunucuAc>>
  let e: Awaited<ReturnType<typeof ornekElogo>>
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
    (await (await cek(`/api/iptal-faturalar?${q}`)).json()) as { satirlar: IptalFatura[]; taninmayan: number }

  beforeAll(async () => {
    e = await ornekElogo([
      { ettn: 'BBBB-1', no: no('D36', 7), neden: 3, gun: '2026-12-22' },
      // Bizde iptal görünmeyen fatura listeye girmez
      { ettn: 'BBBB-2', no: no('D36', 8), neden: 1, gun: '2026-12-23' },
    ], [
      { ettn: 'CCCC-1', no: no('D40', 1), gun: '2026-12-21', yanit: 2, aciklama: 'Başarıyla tamamlandı' },
      { ettn: 'CCCC-2', no: no('D36', 8), gun: '2026-12-21', yanit: 1 },
    ])
    s = await sunucuAc(3213, e.ortam)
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
    await yukle('20261222_DIST2F_SALES.json', 'DIST2F', [
      f('B1', no('M02', 1), { pozisyon: 'M1' }),
      f('B2', no('D40', 1), { pozisyon: 'M1' }),
    ])
    await gonder('/api/position-representatives', {
      positionCode: 'D2KDR01',
      representativeName: 'Ayşe Demir',
      phoneNumber: '1',
    })
  })
  afterAll(async () => {
    await s?.kapat()
    await e?.kapat()
  })

  it('yalnızca iptal e-Faturaları listeler; e-Arşiv gelmez, numarası tanınmayan sayılır', async () => {
    const { satirlar: l, taninmayan } = await liste(Q)
    expect(l.map((x) => [x.tarih, x.depo, x.kod])).toEqual([
      ['2026-12-21', 'DIST2K', 'A1'],
      ['2026-12-22', 'DIST2F', 'B2'],
    ])
    expect(taninmayan).toBe(1)
    expect(l[0]).toEqual({
      tarih: '2026-12-21',
      depo: 'DIST2K',
      pozisyon: 'D2KDR01',
      temsilci: 'Ayşe Demir',
      faturaNo: no('D36', 7),
      kod: 'A1',
      kesim: '2026-12-21T11:13:00',
      cariKod: 'D2K0001',
      unvan: 'ŞİRİN BÜFE D2K0001',
      vergiNo: '1111111111',
      satisTuru: 'HHSATIS',
      kdv: fatura('A1', { tutar: 500.25 }).TAXAMOUNT,
      toplam: 500.25,
      // e-Logo sorgusu bağlanana kadar durum bilinmez
      durum: null,
      elogo: null,
    })
    expect(l[1].temsilci).toBe('')
  })
  it('tarih ve depo süzer', async () => {
    const kodlar = async (q: string) => (await liste(q)).satirlar.map((x) => x.kod)
    expect(await kodlar('bas=2026-12-22&bit=2026-12-22')).toEqual(['B2'])
    expect(await kodlar(`${Q}&depot=DIST2F`)).toEqual(['B2'])
    expect((await liste(`${Q}&depot=DIST2F`)).taninmayan).toBe(0)
    expect(await kodlar('bas=2026-11-01&bit=2026-11-30&depot=')).toEqual([])
  })
  it('geçersiz istek 400', async () => {
    for (const yol of ['/api/iptal-faturalar', '/api/iptal-faturalar/excel']) {
      for (const q of [
        '',
        'bas=2026-02-30&bit=2026-03-01',
        'bas=2026-12-02&bit=2026-12-01',
        'bas=2025-01-01&bit=2026-12-01',
        `${Q}&depot=${'x'.repeat(33)}`,
      ]) {
        const r = await cek(`${yol}?${q}`)
        expect([yol, q, r.status]).toEqual([yol, q, 400])
        expect(await r.text()).toMatch(/tarih|gün|depo/i)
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
  it('manuel durum eklenir, değişir, kaldırılır; süzgeç ve Excel uyar', async () => {
    const yaz = (faturaNo: unknown, durum: unknown, kim = 'yonetici') =>
      fetch(`${s.adres}/api/iptal-faturalar/durum`, {
        method: 'POST',
        headers: { ...json, ...(token[kim] ? { Authorization: `Bearer ${token[kim]}` } : {}) },
        body: JSON.stringify({ faturaNo, durum }),
      })
    const durum = async () => (await liste(Q)).satirlar.find((x) => x.kod === 'A1')!.durum
    const kodlar = async (d: string) => (await liste(`${Q}&durum=${d}`)).satirlar.map((x) => x.kod)
    const A1 = no('D36', 7)

    // Şef görür ama ekleyemez
    expect([(await yaz(A1, 'GIB_IPTAL', 'sef')).status, (await yaz(A1, 'GIB_IPTAL', 'temsilci')).status, (await yaz(A1, 'GIB_IPTAL', 'yok')).status]).toEqual([403, 403, 401])
    expect((await yaz(A1, 'ONAYLANDI')).status).toBe(400)
    // e-Arşiv, iptal edilmemiş ve olmayan faturaya durum yazılmaz
    for (const x of [no('I03', 3), no('D36', 8), no('D36', 999), '', null]) expect((await yaz(x, 'GIB_IPTAL')).status, String(x)).toBe(404)
    expect(await durum()).toBeNull()

    const r = await yaz(A1, 'IADE_KESILDI')
    const beklenen = { kod: 'IADE_KESILDI', ekleyen: 'yonetici', zaman: expect.stringMatching(/T.*Z$/) }
    expect(await r.json()).toEqual({ ok: true, durum: beklenen })
    expect(await durum()).toEqual(beklenen)
    expect([await kodlar('IADE_KESILDI'), await kodlar('GIB_IPTAL'), await kodlar('TAMAMLANDI'), await kodlar('BEKLIYOR')]).toEqual([['A1'], [], ['A1'], ['B2']])
    expect(sayfalar(Buffer.from(await (await cek(`/api/iptal-faturalar/excel?${Q}&durum=IADE_KESILDI`)).arrayBuffer()))).toContain('Faturaya iade kesildi')

    await yaz(A1, 'GIB_IPTAL')
    expect(await durum()).toMatchObject({ kod: 'GIB_IPTAL' })
    expect(await (await yaz(A1, null)).json()).toEqual({ ok: true, durum: null })
    expect(await durum()).toBeNull()
    // Geçmiş silinmez
    const g = await s.db.pool.request().query('SELECT Durum FROM dbo.IptalFaturaDurum ORDER BY Id')
    expect(g.recordset.map((x: { Durum: string | null }) => x.Durum)).toEqual(['IADE_KESILDI', 'GIB_IPTAL', null])
  })
  it('e-Logo sorgusu alıcının yanıtını getirir, sonucu saklar', async () => {
    const sor = (kim: string, govde: object = { bas: '2026-12-01', bit: '2026-12-31', depot: '' }) =>
      fetch(`${s.adres}/api/iptal-faturalar/elogo`, {
        method: 'POST',
        headers: { ...json, Authorization: `Bearer ${token[kim]}` },
        body: JSON.stringify(govde),
      })
    expect((await sor('sef')).status).toBe(403)
    expect((await sor('yonetici', { bas: 'x' })).status).toBe(400)
    expect(e.istekler).toEqual([])

    const r = await sor('yonetici')
    expect(r.status).toBe(200)
    const zaman = expect.stringMatching(/T.*Z$/)
    const beklenen = [
      ['A1', { bulundu: false, yanit: null, ulasmadi: false, durumAciklama: '', iptal: true, neden: 3, aciklama: '', gun: '2026-12-22', zaman }],
      ['B2', { bulundu: true, yanit: 2, ulasmadi: false, durumAciklama: 'Başarıyla tamamlandı', iptal: false, neden: null, aciklama: '', gun: '', zaman }],
    ]
    const al = (l: { satirlar: IptalFatura[] }) => l.satirlar.map((x) => [x.kod, x.elogo])
    expect(al((await r.json()) as { satirlar: IptalFatura[] })).toEqual(beklenen)
    expect(al(await liste(Q))).toEqual(beklenen)

    // Alıcının reddettiği ve e-Logo'da iptal edilen fatura elle durum eklenmeden tamamlanır
    const suz = async (d: string) => (await liste(`${Q}&durum=${d}`)).satirlar.map((x) => x.kod)
    expect([await suz('TAMAMLANDI'), await suz('BEKLIYOR')]).toEqual([['A1', 'B2'], []])

    // İkinci sorguda numarası öğrenilmiş belgeler yeniden sorulmaz; yalnızca iptal faturanın son durumu sorulur
    const once = e.istekler.length
    expect(al((await (await sor('yonetici')).json()) as { satirlar: IptalFatura[] })).toEqual(beklenen)
    const istekler = e.istekler.slice(once)
    expect(new Set(istekler)).toEqual(new Set(['Login', 'GetDocumentList', 'GetDocumentStatus', 'getInvoiceApplicationResponse', 'Logout']))
    expect(istekler.filter((x) => x === 'GetDocumentStatus')).toHaveLength(1)
    expect(sayfalar(Buffer.from(await (await cek(`/api/iptal-faturalar/excel?${Q}`)).arrayBuffer()))).toContain('Reddedildi')
  })
  it('Excel aynı süzgeçle iner', async () => {
    const r = await cek(`/api/iptal-faturalar/excel?${Q}`)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(r.headers.get('content-disposition')).toBe(
      'attachment; filename="iptal-e-faturalar_2026-12-01_2026-12-31.xlsx"',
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
