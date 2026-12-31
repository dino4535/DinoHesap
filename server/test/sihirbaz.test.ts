import { expect, it } from 'vitest'
import {
  adresOku,
  envOku,
  envYaz,
  hataMetni,
  sifreUret,
  sihirbaz,
  tlsAdi,
  veritabaniDurumu,
  veritabaniOlustur,
} from '../sihirbaz.mjs'
import { ensureSchema } from '../src/schema'
import { yerelDb } from './yerelDb.mjs'

const SABLON =
  '# Şablon\nWEB_PORT=8090\nSQL_SERVER=\nSQL_USER=\nSQL_PASSWORD=\nSQL_DATABASE=DinoHesap\nSQL_ENCRYPT=true\nNETSIS_SQL_SERVER=192.168.1.9\nNETSIS_SQL_USER=\nNETSIS_SQL_PASSWORD=\nNETSIS_SIRKET=TEST2026\n#NETSIS_OPENSSL_CONF=/x\nKURULUM_YARIM=1\n'

it('.env değerleri özel karakterlerle aynen geri okunur, diğer satırlar kalır', () => {
  const sifre = 'a$b#c \'d" &\\e$&'
  const s = envYaz(SABLON, { SQL_PASSWORD: sifre, YENI: 'x', KURULUM_YARIM: null })
  expect(envOku(s)).toMatchObject({ SQL_PASSWORD: sifre, YENI: 'x', WEB_PORT: '8090' })
  expect(s).toContain('# Şablon\n')
  expect(s).toContain('#NETSIS_OPENSSL_CONF=/x\n')
  expect(s).not.toContain('KURULUM_YARIM')
  // docker compose 2.x bu yazımı aynen okuyor (elle denendi); tek tırnaklı yazımda sondaki \\ dosyayı bozuyordu
  expect(envYaz('K=\n', { K: "a'$\\" })).toBe('K="a\'\\$\\\\"\n')
  expect(envOku("K='elle $yazılan#'\nL=düz # not")).toEqual({ K: 'elle $yazılan#', L: 'düz' })
  expect(() => envYaz(SABLON, { SQL_USER: 'a\nADMIN_SECRET=b' })).toThrow('tek satır')
})

it('sunucu adresi: bağlantı noktası ve örnek adı ayrılır, localhost kabul edilmez', () => {
  expect(adresOku('192.168.1.10')).toEqual({ adres: '192.168.1.10', server: '192.168.1.10', port: undefined })
  expect(adresOku('sql.firma.local:1444')).toMatchObject({ adres: 'sql.firma.local,1444', port: 1444 })
  expect(adresOku('SUNUCU\\SQLEXPRESS')).toMatchObject({ server: 'SUNUCU\\SQLEXPRESS' })
  for (const x of ['localhost', '127.0.0.1,1433', '', 'a b', 'x,99999']) expect(adresOku(x).hata).toBeTruthy()
  // Node, TLS sunucu adı olarak IP kabul etmez; ad verilmezse şifreli bağlantı hiç kurulamaz.
  expect(tlsAdi('192.168.1.10')).toEqual({ serverName: 'sqlserver' })
  expect(tlsAdi('192.168.1.10\\ORNEK')).toEqual({ serverName: 'sqlserver' })
  expect(tlsAdi('sql.firma.local')).toEqual({})
  expect(hataMetni({ code: 'ELOGIN', message: "Login failed for user 'x'." })).toContain('Giriş reddedildi')
})

/** Sahte SQL Server: veritabanları ve kullanıcıları bellekte tutar. */
function sahteSunucu(vt: Record<string, string[]>, girisler: Record<string, string>) {
  const komutlar: string[] = []
  const pool = {
    close: async () => undefined,
    request: () => ({
      query: async (q: string) => {
        let m
        if (q.includes('HAS_PERMS')) return { recordset: [{ vt: 1, giris: 1 }] }
        if ((m = /DB_ID\(N'(\w+)'\)/.exec(q))) return { recordset: [{ id: m[1] in vt ? 5 : null }] }
        if ((m = /FROM \[(\w+)\]\.sys\.tables/.exec(q))) return { recordset: vt[m[1]].map((name) => ({ name })) }
        if ((m = /SUSER_ID\(N'(\w+)'\)/.exec(q))) return { recordset: [{ var: m[1] in girisler ? 7 : null }] }
        if (q.includes('INFORMATION_SCHEMA')) return { recordset: [{ n: 1 }] }
        throw new Error(`beklenmeyen: ${q}`)
      },
      batch: async (q: string) => {
        komutlar.push(q)
        let m
        if ((m = /CREATE LOGIN \[(\w+)\] WITH PASSWORD = N'(.*)', DEFAULT/.exec(q)))
          girisler[m[1]] = m[2].replaceAll("''", "'")
        if ((m = /ALTER LOGIN \[(\w+)\] WITH PASSWORD = N'(.*)';/.exec(q))) girisler[m[1]] = m[2].replaceAll("''", "'")
        if ((m = /CREATE DATABASE \[(\w+)\]/.exec(q))) vt[m[1]] = []
      },
    }),
  }
  const baglan = async (b: { adres: string; kullanici: string; sifre: string; veritabani?: string }) => {
    if (girisler[b.kullanici] !== b.sifre) throw Object.assign(new Error('Login failed'), { code: 'ELOGIN' })
    return { pool, sifreli: true }
  }
  return { komutlar, baglan, pool }
}
const calistir = async (env: string, yanitlar: string[], baglan: unknown) => {
  let dosya = env
  const yazilan: string[] = []
  await sihirbaz({
    d: envOku(env),
    baglan: baglan as never,
    yaz: (x: string) => void yazilan.push(x),
    sor: async (soru: string) =>
      yanitlar.length ? yanitlar.shift()! : Promise.reject(new Error(`yanıt bitti: ${soru}`)),
    kaydet: async (yeni: Record<string, string | null>) => void (dosya = envYaz(dosya, yeni)),
  })
  expect(yanitlar).toEqual([])
  return { env: envOku(dosya), metin: yazilan.join('\n') }
}

it('yeni veritabanını ve kullanıcısını oluşturur; yönetici şifresi kaydedilmez', async () => {
  const s = sahteSunucu({ HesapKapatma: ['Users'], Baska: ['Stok'] }, { sa: "yönetici'1" })
  const r = await calistir(
    SABLON,
    [
      '1',
      'localhost',
      '192.168.1.5',
      '',
      'yanlış', // localhost ve yanlış şifre yeniden sorulur
      '',
      '',
      "yönetici'1",
      'Baska',
      'HesapKapatma',
      '', // başka uygulamaların veritabanına dokunulmaz, sonra DinoHesap
      'sa',
      '',
      '', // uygulama kullanıcısı sa olamaz; şifre üretilir
      'h',
      'h',
      'h',
      'h',
      '',
      '',
    ],
    s.baglan,
  )
  expect(r.env).toMatchObject({
    SQL_SERVER: '192.168.1.5',
    SQL_USER: 'dinohesap',
    SQL_DATABASE: 'DinoHesap',
    SQL_ENCRYPT: 'true',
    WEB_PORT: '8090',
    SITE_ADRESI: '',
  })
  expect(r.env.SQL_PASSWORD).toMatch(/^Dh1-[\w-]{32}$/)
  expect(r.env).not.toHaveProperty('KURULUM_YARIM')
  expect(JSON.stringify(r)).not.toContain("yönetici'1")
  expect(r.metin).not.toContain(r.env.SQL_PASSWORD)
  expect(s.komutlar.join('\n')).not.toMatch(/Baska|HesapKapatma/)
  expect(s.komutlar.filter((x) => x.startsWith('CREATE'))).toHaveLength(2)
})

it('var olan Dino Hesap veritabanı ve kullanıcı korunarak kullanılır', async () => {
  const s = sahteSunucu(
    { DinoHesap: ['Users', 'Mutabakat', 'SatisDosyasi', 'SatisPozisyon'] },
    { sa: 'y', dinohesap: 'eski-şifre' },
  )
  const r = await calistir(
    SABLON,
    ['1', '192.168.1.5,1444', '', 'y', '', 'e', '', 'eski-şifre', 'h', 'h', 'h', 'h', '8095', 'hesap.firma.com'],
    s.baglan,
  )
  expect(r.env).toMatchObject({
    SQL_SERVER: '192.168.1.5,1444',
    SQL_PASSWORD: 'eski-şifre',
    WEB_PORT: '8095',
    SITE_ADRESI: 'hesap.firma.com',
  })
  expect(s.komutlar.some((x) => /^CREATE (LOGIN|DATABASE)/.test(x))).toBe(false)
})

it('dolu ayarlar Enter ile olduğu gibi kalır; Netsis bilgisi denenerek kaydedilir', async () => {
  const s = sahteSunucu({}, { okur: "n'$1" })
  const dolu = envYaz(SABLON, { SQL_SERVER: 'x', SQL_USER: 'u', SQL_PASSWORD: "p'$" })
  const r = await calistir(
    dolu,
    ['', 'e', '', 'okur', 'yanlış', '', 'e', '', '', "n'$1", '', 'h', 'h', 'e', 'http://acik', 'https://e.ornek/x.svc', 'logo', 'l$1', '', ''],
    s.baglan,
  )
  expect(r.env).toMatchObject({
    SQL_SERVER: 'x',
    SQL_PASSWORD: "p'$",
    NETSIS_SQL_USER: 'okur',
    NETSIS_SQL_PASSWORD: "n'$1",
    ELOGO_URL: 'https://e.ornek/x.svc',
    ELOGO_USER: 'logo',
    ELOGO_PASSWORD: 'l$1',
    NETSIS_SIRKET: 'TEST2026',
  })
})

it('aynı yığındaki SQL Server sorulmadan kurulur; yarıda kalan kurulum yeniden tamamlanır', async () => {
  const s = sahteSunucu({}, { sa: 'Dh1-yonetici' })
  const ic = envYaz(SABLON, { MSSQL_SA_PASSWORD: 'Dh1-yonetici' })
  const r = await calistir(ic, ['h', 'h', 'h', 'h', '', ''], s.baglan)
  expect(r.env).toMatchObject({ SQL_SERVER: 'mssql', SQL_USER: 'dinohesap', SQL_DATABASE: 'DinoHesap', SQL_ENCRYPT: 'true', YEDEK_DIZINI: '/yedek' })
  expect(r.env.SQL_PASSWORD).toMatch(/^Dh1-[\w-]{32}$/)
  expect(r.metin).not.toContain(r.env.SQL_PASSWORD)
  expect(s.komutlar.join('\n')).toContain('CREATE DATABASE [DinoHesap] COLLATE Turkish_CI_AS')

  // .env'e yazılamadan kesilmiş: kullanıcı ve veritabanı var, şifre bilinmiyor
  const once = s.komutlar.length
  const y = await calistir(ic, ['h', 'h', 'h', 'h', '', ''], s.baglan)
  expect(y.env.SQL_PASSWORD).not.toBe(r.env.SQL_PASSWORD)
  expect(s.komutlar.slice(once).some((x) => x.startsWith('CREATE DATABASE'))).toBe(false)

  // Kurulmuşsa ayarlar yeniden sorulurken veritabanına dokunulmaz
  const son = s.komutlar.length
  const dolu = envYaz(ic, { SQL_SERVER: 'mssql', SQL_USER: 'dinohesap', SQL_PASSWORD: 'x' })
  expect((await calistir(dolu, ['h', 'h', 'h', 'h', '', ''], s.baglan)).env.SQL_PASSWORD).toBe('x')
  expect(s.komutlar).toHaveLength(son)
})

it('ada komut sızdırılamaz, başka uygulamanın veritabanı doğrudan çağrıda da korunur', async () => {
  const s = sahteSunucu({ Baska: ['Stok'] }, {})
  await expect(veritabaniOlustur(s.pool as never, { ad: 'x] y', kullanici: 'a', sifre: 'b' })).rejects.toThrow(
    'Geçersiz',
  )
  await expect(veritabaniOlustur(s.pool as never, { ad: 'Baska', kullanici: 'a', sifre: 'b' })).rejects.toThrow(
    'dokunulmadı',
  )
  expect(s.komutlar).toEqual([])
  expect(sifreUret()).not.toBe(sifreUret())
})

it('var olan veritabanı gerçek SQL Server’da doğru tanınır', async () => {
  const db = await yerelDb('HesapTestUc')
  try {
    expect(await veritabaniDurumu(db.pool, `${db.ad}x`)).toBe('yok')
    expect(await veritabaniDurumu(db.pool, 'HesapKapatma')).toBe('yabanci')
    expect(await veritabaniDurumu(db.pool, db.ad)).toBe('bos')
    await ensureSchema(db.pool)
    expect(await veritabaniDurumu(db.pool, db.ad)).toBe('bizim')
  } finally {
    await db.kapat()
  }
})
