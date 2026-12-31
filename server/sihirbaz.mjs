// Docker kurulumunun soruları: .env dosyasını doldurur, uygulamanın veritabanını ve SQL kullanıcısını oluşturur. kur.sh çalıştırır.
// SQL yönetici şifresi yalnızca o an kullanılır, hiçbir yere yazılmaz.
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import { pathToFileURL } from 'node:url'
import mssql from 'mssql'
import { konsol } from './kurulum.mjs'

// --- .env ---------------------------------------------------------------------

/** docker compose'un aynen geri okuduğu biçimde yazar: sade olmayan değer çift tırnağa alınır; " \ ve $ kaçışlı yazılır. */
export function envDegeri(x) {
  const s = String(x)
  if (/[\r\n]/.test(s)) throw new Error('Değer tek satır olmalı')
  return /^[\w.,:/@-]*$/.test(s) ? s : `"${s.replace(/["\\$]/g, '\\$&')}"`
}
export function envOku(metin) {
  const o = {}
  for (const satir of metin.split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(satir)
    if (!m) continue
    const d = m[2].trim()
    o[m[1]] = /^'.*'$/.test(d)
      ? d.slice(1, -1).replaceAll("\\'", "'")
      : /^".*"$/.test(d)
        ? d.slice(1, -1).replace(/\\(.)/g, '$1')
        : d.replace(/\s+#.*$/, '')
  }
  return o
}
/** Verilen değerleri yerinde değiştirir; açıklamalar ve diğer satırlar kalır. null değer satırı kaldırır. */
export function envYaz(metin, degerler) {
  let s = metin
  for (const [ad, deger] of Object.entries(degerler)) {
    const satir = new RegExp(`^${ad}=.*(\\r?\\n|$)`, 'm')
    if (deger === null) s = s.replace(satir, '')
    else if (satir.test(s)) s = s.replace(satir, (_, son) => `${ad}=${envDegeri(deger)}${son}`)
    else s = `${s.replace(/\n*$/, '\n')}${ad}=${envDegeri(deger)}\n`
  }
  return s
}

// --- SQL Server -----------------------------------------------------------------

/** "sunucu", "sunucu,1433", "sunucu:1433" ya da "sunucu\ORNEK". Kabın içinden "localhost" kabın kendisidir, kabul edilmez. */
export function adresOku(x) {
  const s = String(x).trim().replace(/^tcp:/i, '')
  const m = /^([a-z0-9._-]+)(?:\\([\w$]+))?(?:[,:]\s*(\d{1,5}))?$/i.exec(s)
  if (!m || (m[3] && !(m[3] >= 1 && m[3] <= 65535)))
    return { hata: 'Adres anlaşılamadı. Örnek: 192.168.1.10 ya da 192.168.1.10,1433' }
  if (/^(localhost|127\..*|\.)$/i.test(m[1]))
    return {
      hata: 'Uygulama Docker içinde çalıştığı için "localhost" kullanılamaz; SQL Server’ın ağdaki adresini yazın.',
    }
  return {
    adres: `${m[1]}${m[2] ? `\\${m[2]}` : ''}${m[3] ? `,${m[3]}` : ''}`,
    server: m[1] + (m[2] ? `\\${m[2]}` : ''),
    port: m[3] ? Number(m[3]) : undefined,
  }
}

const TLS = /ssl|tls|handshake|secure|certificate|EPROTO|socket hang up|pre-?login/i
export function hataMetni(e) {
  const m = [e?.originalError?.message, e?.message].filter(Boolean).join(' ')
  if (e?.code === 'ELOGIN' || /login failed/i.test(m))
    return 'Giriş reddedildi: kullanıcı adı ya da şifre yanlış, ya da bu kullanıcının veritabanına izni yok.'
  if (
    /ETIMEOUT|ESOCKET|ECONNREFUSED|EHOSTUNREACH|ENOTFOUND|EINSTLOOKUP|EAI_AGAIN|failed to connect/i.test(
      `${e?.code} ${m}`,
    )
  )
    return `Sunucuya ulaşılamadı. Adres doğru mu, SQL Server’da TCP/IP açık mı, güvenlik duvarı bağlantı noktasına (genelde 1433) izin veriyor mu? (${m})`
  return m || String(e)
}

/** Node, TLS sunucu adı olarak IP kabul etmez; adres IP ise yerine sabit bir ad verilir (sertifikanın adı zaten denetlenmiyor). */
export const tlsAdi = (server) => (net.isIP(server.split('\\')[0]) ? { serverName: 'sqlserver' } : {})

/** Önce şifreli bağlanır; sunucu desteklemiyorsa şifresiz dener. */
async function sqlBaglan({ adres, kullanici, sifre, veritabani = 'master', sifreli }) {
  const { server, port } = adresOku(adres)
  const ac = async (encrypt) => {
    const pool = new mssql.ConnectionPool({
      server,
      port,
      user: kullanici,
      password: sifre,
      database: veritabani,
      connectionTimeout: 15_000,
      requestTimeout: 120_000,
      options: { encrypt, trustServerCertificate: true, ...tlsAdi(server) },
    })
    pool.on('error', () => undefined)
    await pool.connect()
    return { pool, sifreli: encrypt }
  }
  if (sifreli === false) return ac(false)
  try {
    return await ac(true)
  } catch (e) {
    if (e?.code === 'ELOGIN' || !TLS.test(`${e?.originalError?.message ?? ''} ${e?.message ?? ''}`)) throw e
    return ac(false)
  }
}

const AD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
const metinSql = (x) => `N'${String(x).replaceAll("'", "''")}'`
/** Var olan veritabanı kime ait: yok, bos, bizim (Dino Hesap), yabanci (başka uygulamanın; dokunulmaz) */
export async function veritabaniDurumu(pool, ad) {
  if (!AD.test(ad)) throw new Error('Geçersiz veritabanı adı')
  if (/^(master|model|msdb|tempdb|hesapkapatma)$/i.test(ad)) return 'yabanci'
  const [{ id }] = (await pool.request().query(`SELECT DB_ID(${metinSql(ad)}) AS id`)).recordset
  if (id == null) return 'yok'
  const adlar = (
    await pool.request().query(`SELECT name FROM [${ad}].sys.tables WHERE is_ms_shipped = 0`)
  ).recordset.map((x) => x.name.toLowerCase())
  if (!adlar.length) return 'bos'
  return ['users', 'mutabakat', 'satisdosyasi', 'satispozisyon'].every((x) => adlar.includes(x)) ? 'bizim' : 'yabanci'
}

/** Veritabanını (yoksa), SQL kullanıcısını (sifre verildiyse) ve yalnızca bu veritabanındaki yetkisini oluşturur. */
export async function veritabaniOlustur(pool, { ad, kullanici, sifre }) {
  if (!AD.test(ad) || !AD.test(kullanici)) throw new Error('Geçersiz ad')
  const durum = await veritabaniDurumu(pool, ad)
  if (durum === 'yabanci') throw new Error(`${ad} başka bir uygulamanın veritabanı; dokunulmadı.`)
  // Önce kullanıcı: şifre SQL Server'ın kurallarına uymazsa yarım veritabanı kalmasın.
  if (sifre)
    await pool
      .request()
      .batch(`CREATE LOGIN [${kullanici}] WITH PASSWORD = ${metinSql(sifre)}, DEFAULT_DATABASE = [master]`)
  if (durum === 'yok') await pool.request().batch(`CREATE DATABASE [${ad}] COLLATE Turkish_CI_AS`)
  // Başka sunucudan geri yüklenen veritabanında aynı adlı kullanıcı eski sunucuya bağlı kalır; yenisine bağlanır.
  const icerde = `IF USER_ID(${metinSql(kullanici)}) IS NULL CREATE USER [${kullanici}] FOR LOGIN [${kullanici}] ELSE ALTER USER [${kullanici}] WITH LOGIN = [${kullanici}];
ALTER ROLE db_owner ADD MEMBER [${kullanici}];`
  await pool.request().batch(`EXEC [${ad}].sys.sp_executesql ${metinSql(icerde)}`)
}

/**
 * Uygulamayla aynı yığındaki SQL Server'da veritabanını ve kullanıcısını kurar; yarıda kalmış kurulumu da tamamlar.
 * Kullanıcı veritabanının sahibidir: Yönetim > Yedekler'den dönülen yedekte bu kullanıcı tanımlı olmasa da erişebilir.
 */
export async function icVeritabani(pool, { ad, kullanici, sifre }) {
  if (!AD.test(ad) || !AD.test(kullanici)) throw new Error('Geçersiz ad')
  const [g, s] = [metinSql(kullanici), metinSql(sifre)]
  await pool.request().batch(`IF SUSER_ID(${g}) IS NULL CREATE LOGIN [${kullanici}] WITH PASSWORD = ${s}, DEFAULT_DATABASE = [master]
ELSE ALTER LOGIN [${kullanici}] WITH PASSWORD = ${s};`)
  // Yedeğe dönmek (RESTORE) bu rolü ister.
  await pool.request().batch(`ALTER SERVER ROLE dbcreator ADD MEMBER [${kullanici}]`)
  if ((await veritabaniDurumu(pool, ad)) === 'yok') await pool.request().batch(`CREATE DATABASE [${ad}] COLLATE Turkish_CI_AS`)
  await pool.request().batch(`EXEC [${ad}].sys.sp_executesql ${metinSql(`IF USER_ID(${g}) IS NOT NULL DROP USER [${kullanici}]`)}`)
  await pool.request().batch(`ALTER AUTHORIZATION ON DATABASE::[${ad}] TO [${kullanici}]`)
}

/** SQL Server'ın şifre kuralına uyan rastgele şifre */
export const sifreUret = () => `Dh1-${crypto.randomBytes(24).toString('base64url')}`

// --- Sorular --------------------------------------------------------------------

/** @param d .env'deki şimdiki değerler  @param kaydet bölüm bittikçe çağrılır  @param baglan testte değiştirilir */
export async function sihirbaz({ d, sor, yaz, kaydet, baglan = sqlBaglan, sunucuIp = '' }) {
  const metin = async (soru, varsayilan = '', denetle = () => '') => {
    for (;;) {
      const x = (await sor(`  ${soru}${varsayilan ? ` [${varsayilan}]` : ''}: `)) || varsayilan
      const hata = denetle(x)
      if (!hata) return x
      yaz(`  ! ${hata}`)
    }
  }
  const zorunlu = (x) => (x ? '' : 'Boş bırakılamaz.')
  const gizli = async (soru, eski = '') => {
    for (;;) {
      const x =
        (await sor(`  ${soru}${eski ? ' (değişmeyecekse boş bırakın)' : ''}, yazarken görünmez: `, true)) || eski
      if (x) return x
      yaz('  ! Boş bırakılamaz.')
    }
  }
  const evet = async (soru, varsayilan) => {
    for (;;) {
      const x = (await sor(`  ${soru} (e/h) [${varsayilan ? 'e' : 'h'}]: `)).toLocaleLowerCase('tr')
      if (!x) return varsayilan
      if (/^(e|evet)$/.test(x)) return true
      if (/^(h|hayır|hayir)$/.test(x)) return false
    }
  }
  const adresSor = async (soru, varsayilan) =>
    adresOku(
      await metin(soru, varsayilan, (x) => {
        const { hata } = adresOku(x)
        return hata ? hata + (sunucuIp && /localhost/.test(hata) ? ` Bu sunucudaysa: ${sunucuIp}` : '') : ''
      }),
    ).adres
  const adKurali = (x) => (AD.test(x) ? '' : 'Harfle başlamalı; yalnızca İngilizce harf, rakam ve _ kullanın.')
  const bolum = (no, ad, aciklama) => yaz(`\n${no}/6  ${ad}\n${aciklama}`)
  const dolu = (...adlar) => adlar.every((x) => d[x])
  const bitir = async (yeni) => {
    Object.assign(d, yeni)
    await kaydet(yeni)
  }
  const denemeyi = async (is) => {
    try {
      return { sonuc: await is() }
    } catch (e) {
      yaz(`  ! ${hataMetni(e)}`)
      return { hata: true }
    }
  }
  const kapat = (b) => b.pool.close().catch(() => undefined)

  yaz('\nDino Hesap kurulumu. Köşeli parantezdeki değeri kabul etmek için Enter’a basın. Vazgeçmek için Ctrl+C.')

  // 1. Uygulamanın veritabanı
  bolum(1, 'Uygulamanın veritabanı', '  Hesapların tutulacağı SQL Server. Netsis’in veritabanı değildir.')
  if (d.MSSQL_SA_PASSWORD) {
    // kur.sh SQL Server'ı aynı yığında açtı: soracak bir şey yok.
    if (d.SQL_SERVER !== 'mssql' || !dolu('SQL_USER', 'SQL_PASSWORD', 'SQL_DATABASE')) {
      const [ad, kullanici, sifre] = ['DinoHesap', 'dinohesap', sifreUret()]
      const y = await baglan({ adres: 'mssql', kullanici: 'sa', sifre: d.MSSQL_SA_PASSWORD })
      try {
        await icVeritabani(y.pool, { ad, kullanici, sifre })
        await kapat(await baglan({ adres: 'mssql', kullanici, sifre, veritabani: ad, sifreli: y.sifreli }))
      } finally {
        await kapat(y)
      }
      await bitir({ SQL_SERVER: 'mssql', SQL_USER: kullanici, SQL_PASSWORD: sifre, SQL_DATABASE: ad, SQL_ENCRYPT: String(y.sifreli), YEDEK_DIZINI: '/yedek' })
    }
    yaz('  Tamam: veritabanı bu sunucuda, uygulamayla birlikte çalışıyor.')
  } else if (
    !dolu('SQL_SERVER', 'SQL_USER', 'SQL_PASSWORD', 'SQL_DATABASE') ||
    (await evet(`Şu an: ${d.SQL_SERVER} / ${d.SQL_DATABASE}. Değiştirilsin mi?`, false))
  ) {
    const yeniMi =
      (await metin('1) Veritabanını şimdi oluştur   2) Hazır veritabanını kullan', '1', (x) =>
        /^[12]$/.test(x) ? '' : '1 ya da 2 yazın.',
      )) === '1'
    let [adres, veritabani, kullanici, yonetici] = [
      d.SQL_SERVER,
      d.SQL_DATABASE || 'DinoHesap',
      d.SQL_USER || 'dinohesap',
      'sa',
    ]
    for (let tamam = false; !tamam; ) {
      adres = await adresSor('SQL Server adresi', adres)
      if (yeniMi) {
        yaz('  Veritabanını oluşturabilecek SQL yöneticisi (yalnızca şimdi kullanılır, kaydedilmez):')
        yonetici = await metin('Yönetici kullanıcı', yonetici, zorunlu)
        const yoneticiSifre = await gizli('Yönetici şifresi')
        const { sonuc: y } = await denemeyi(() => baglan({ adres, kullanici: yonetici, sifre: yoneticiSifre }))
        if (!y) continue
        try {
          const [izin] = (
            await y.pool
              .request()
              .query(
                "SELECT HAS_PERMS_BY_NAME(NULL, NULL, 'CREATE ANY DATABASE') AS vt, HAS_PERMS_BY_NAME(NULL, NULL, 'ALTER ANY LOGIN') AS giris",
              )
          ).recordset
          if (!izin.vt || !izin.giris) {
            yaz(
              `  ! ${yonetici} kullanıcısının veritabanı ya da kullanıcı oluşturma yetkisi yok. Yetkili bir kullanıcı yazın (ör. sa).`,
            )
            continue
          }
          while (!tamam) {
            veritabani = await metin('Oluşturulacak veritabanının adı', veritabani, adKurali)
            const durum = await veritabaniDurumu(y.pool, veritabani)
            if (durum === 'yabanci') {
              yaz(`  ! ${veritabani} başka bir uygulamanın veritabanı; dokunulmaz. Başka bir ad yazın.`)
              veritabani = 'DinoHesap'
              continue
            }
            if (
              durum === 'bizim' &&
              !(await evet(
                `${veritabani} zaten var ve Dino Hesap verisi içeriyor. Verileri korunarak kullanılsın mı?`,
                true,
              ))
            )
              continue
            kullanici = await metin(
              'Uygulamanın SQL kullanıcısı',
              kullanici,
              (x) =>
                adKurali(x) ||
                (/^(sa|dbo|guest)$/i.test(x) || x.toLowerCase() === yonetici.toLowerCase()
                  ? 'Yönetici olmayan, uygulamaya özel bir ad yazın.'
                  : ''),
            )
            const [{ var: girisVar }] = (await y.pool.request().query(`SELECT SUSER_ID(${metinSql(kullanici)}) AS var`))
              .recordset
            let sifre
            if (girisVar != null) {
              yaz(`  ${kullanici} adında bir SQL kullanıcısı zaten var.`)
              sifre = await sor('  Şifresi (yeni bir ad vermek için boş bırakın), yazarken görünmez: ', true)
              if (!sifre) {
                kullanici = `${kullanici}2`
                continue
              }
              const { sonuc: k } = await denemeyi(() => baglan({ adres, kullanici, sifre, sifreli: y.sifreli }))
              if (!k) continue
              await kapat(k)
            } else
              sifre =
                (await sor(
                  '  Bu kullanıcının şifresi (boş bırakırsanız güçlü bir şifre üretilir), yazarken görünmez: ',
                  true,
                )) || sifreUret()
            const { hata } = await denemeyi(async () => {
              await veritabaniOlustur(y.pool, {
                ad: veritabani,
                kullanici,
                sifre: girisVar == null ? sifre : undefined,
              })
              await kapat(await baglan({ adres, kullanici, sifre, veritabani, sifreli: y.sifreli }))
            })
            if (hata) continue
            await bitir({
              SQL_SERVER: adres,
              SQL_USER: kullanici,
              SQL_PASSWORD: sifre,
              SQL_DATABASE: veritabani,
              SQL_ENCRYPT: String(y.sifreli),
            })
            yaz(
              `  Tamam: ${veritabani} veritabanı ${durum === 'yok' ? 'oluşturuldu' : 'hazır'}, ${kullanici} kullanıcısının yetkisi yalnızca bu veritabanında.`,
            )
            tamam = true
          }
        } catch (e) {
          yaz(`  ! ${hataMetni(e)}`)
        } finally {
          await kapat(y)
        }
      } else {
        veritabani = await metin('Veritabanının adı', veritabani, adKurali)
        kullanici = await metin('SQL kullanıcısı', kullanici, zorunlu)
        const sifre = await gizli('Şifresi')
        const { sonuc: b } = await denemeyi(() => baglan({ adres, kullanici, sifre, veritabani }))
        if (!b) continue
        const { sonuc } = await denemeyi(async () => ({
          durum: await veritabaniDurumu(b.pool, veritabani),
          yetkili: (await b.pool.request().query("SELECT IS_MEMBER('db_owner') AS x")).recordset[0].x === 1,
        }))
        await kapat(b)
        if (!sonuc) continue
        if (sonuc.durum === 'yabanci') yaz(`  ! ${veritabani} başka bir uygulamanın veritabanı; kullanılamaz.`)
        else if (!sonuc.yetkili)
          yaz(`  ! ${kullanici} kullanıcısı bu veritabanında tablo kuramaz. db_owner yetkisi verin.`)
        else {
          await bitir({
            SQL_SERVER: adres,
            SQL_USER: kullanici,
            SQL_PASSWORD: sifre,
            SQL_DATABASE: veritabani,
            SQL_ENCRYPT: String(b.sifreli),
          })
          yaz(`  Tamam: ${veritabani} veritabanına bağlanıldı.`)
          tamam = true
        }
      }
    }
    if (d.SQL_ENCRYPT === 'false')
      yaz('  Not: SQL Server şifreli bağlantıyı desteklemediği için bağlantı ofis ağında şifresiz.')
  }

  /** Dış SQL sunucusu; bağlanamazsa yeniden sorar ya da olduğu gibi kaydeder. */
  const disSql = async ({ on, vtAlani, vtSorusu, vtVarsayilan, tablo }) => {
    for (;;) {
      const adres = await adresSor('SQL Server adresi', d[`${on}_SQL_SERVER`])
      const kullanici = await metin('SQL kullanıcısı', d[`${on}_SQL_USER`], zorunlu)
      const sifre = await gizli('Şifresi', d[`${on}_SQL_PASSWORD`])
      const veritabani = await metin(vtSorusu, d[vtAlani] || vtVarsayilan, (x) =>
        /^[\w .-]+$/.test(x) ? '' : 'Veritabanı adını yazın.',
      )
      const { hata } = await denemeyi(async () => {
        const b = await baglan({ adres, kullanici, sifre, veritabani, sifreli: false })
        try {
          const [{ n }] = (
            await b.pool
              .request()
              .query(`SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = ${metinSql(tablo)}`)
          ).recordset
          if (!n)
            throw new Error(
              `Bağlanıldı ama ${veritabani} içinde ${tablo} tablosu görünmüyor. Veritabanı adı ve kullanıcının okuma izni doğru mu?`,
            )
        } finally {
          await kapat(b)
        }
      })
      if (!hata) yaz('  Tamam: bağlanıldı.')
      if (!hata || !(await evet('Bilgiler yeniden yazılsın mı? (h: olduğu gibi kaydedilir)', true)))
        return bitir({
          [`${on}_SQL_SERVER`]: adres,
          [`${on}_SQL_USER`]: kullanici,
          [`${on}_SQL_PASSWORD`]: sifre,
          [vtAlani]: veritabani,
        })
      Object.assign(d, { [`${on}_SQL_SERVER`]: adres, [`${on}_SQL_USER`]: kullanici, [vtAlani]: veritabani })
    }
  }

  // 2. Netsis
  bolum(
    2,
    'Netsis',
    '  Kontrol için okuma, aktarım için TEST şirketinde yazma yetkili SQL kullanıcısı. Canlı şirkete yazma kapalı kalır.',
  )
  if (
    dolu('NETSIS_SQL_USER', 'NETSIS_SQL_PASSWORD')
      ? await evet(`Şu an: ${d.NETSIS_SQL_SERVER} / ${d.NETSIS_SIRKET}. Değiştirilsin mi?`, false)
      : await evet('Şimdi tanımlansın mı?', true)
  )
    await disSql({
      on: 'NETSIS',
      vtAlani: 'NETSIS_SIRKET',
      vtSorusu: 'Netsis veritabanı',
      vtVarsayilan: 'TEST2026',
      tablo: 'TBLCASABIT',
    })

  // 3. Manim
  bolum(3, 'Manim', '  Banka hareketlerinin geldiği servis.')
  if (
    dolu('MANIM_BASE_URL')
      ? await evet(`Şu an: ${d.MANIM_BASE_URL}. Değiştirilsin mi?`, false)
      : await evet('Şimdi tanımlansın mı?', true)
  ) {
    const url = await metin('Adresi (https://…)', d.MANIM_BASE_URL, (x) =>
      /^https?:\/\/[^\s/]+\S*$/.test(x) ? '' : 'http:// ya da https:// ile başlayan adresi yazın.',
    )
    const kullanici = await metin('Kullanıcı', d.MANIM_USER, zorunlu)
    await bitir({
      MANIM_BASE_URL: url.replace(/\/+$/, ''),
      MANIM_USER: kullanici,
      MANIM_PASSWORD: await gizli('Şifresi', d.MANIM_PASSWORD),
    })
    yaz('  Kaydedildi; bağlantısı kurulumun sonunda denenir.')
  }

  // 4. ISMS
  bolum(4, 'ISMS', '  Bayi bakiyelerinin okunduğu SQL Server.')
  if (
    dolu('CARI2_SQL_SERVER')
      ? await evet(`Şu an: ${d.CARI2_SQL_SERVER} / ${d.CARI2_SQL_DATABASE}. Değiştirilsin mi?`, false)
      : await evet('Şimdi tanımlansın mı?', true)
  )
    await disSql({
      on: 'CARI2',
      vtAlani: 'CARI2_SQL_DATABASE',
      vtSorusu: 'ISMS veritabanı',
      tablo: d.CARI2_SQL_TABLE || 'Cari$',
    })

  // 5. e-Logo
  bolum(5, 'e-Logo', '  Faturaların iptal, red ve zarf durumu sorgulanır; belge gönderilmez.')
  if (
    dolu('ELOGO_URL', 'ELOGO_USER', 'ELOGO_PASSWORD')
      ? await evet(`Şu an: ${d.ELOGO_URL}. Değiştirilsin mi?`, false)
      : await evet('Şimdi tanımlansın mı?', true)
  ) {
    const url = await metin('Web servis adresi (https://…)', d.ELOGO_URL, (x) =>
      /^https:\/\/[^\s/]+\S*$/.test(x) ? '' : 'https:// ile başlayan adresi yazın.',
    )
    const kullanici = await metin('Kullanıcı', d.ELOGO_USER, zorunlu)
    await bitir({ ELOGO_URL: url, ELOGO_USER: kullanici, ELOGO_PASSWORD: await gizli('Şifresi', d.ELOGO_PASSWORD) })
    yaz('  Kaydedildi; Fatura Eşleştirme ya da İptal E-Faturalar ekranında denenir.')
  }

  // 6. Adres
  bolum(6, 'Uygulamanın adresi', '  Ofis içinden http://sunucu:numara ile açılır.')
  const port = await metin('Bağlantı noktası', d.WEB_PORT || '8090', (x) =>
    /^\d{2,5}$/.test(x) && x <= 65535 ? '' : 'Bir numara yazın, örneğin 8090.',
  )
  yaz('  Telefonlardan, ofis dışından girilecekse alan adı gerekir (README: "Telefondan, dış ağdan giriş").')
  const site = await metin('Alan adı, ör. hesap.firmaniz.com (kapalı kalsın: -)', d.SITE_ADRESI || '-', (x) =>
    x === '-' || /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(x)
      ? ''
      : 'Yalnızca küçük harfle alan adını yazın; http:// yazmayın.',
  )
  await bitir({ WEB_PORT: port, SITE_ADRESI: site === '-' ? '' : site })
  await kaydet({ KURULUM_YARIM: null })
  yaz('\nAyarlar .env dosyasına kaydedildi.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dosya = process.argv[2]
  const k = konsol(() => process.exit(130), 'Kurulum tamamlanmadan pencere kapatıldı.')
  sihirbaz({
    d: envOku(fs.readFileSync(dosya, 'utf8')),
    sor: k.sor,
    yaz: (x) => console.log(x),
    sunucuIp: process.env.SUNUCU_IP,
    // Dosya kaba tek başına bağlandığı için yerine yenisi konmaz, içine yazılır.
    kaydet: (yeni) => fs.writeFileSync(dosya, envYaz(fs.readFileSync(dosya, 'utf8'), yeni)),
  }).then(
    () => process.exit(0),
    (e) => {
      console.error(`\n${e instanceof Error ? e.message : e}`)
      process.exit(1)
    },
  )
}
