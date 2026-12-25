// Unutulan giriş şifresini yeniler: "DinoHesap-Sifre-Yenile.bat" çağırır.
// Yalnızca bu bilgisayardaki DinoHesap veritabanında seçilen kullanıcının şifresini değiştirir; uygulama açıkken de çalışır.
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { konsol } from '../kurulum.mjs'
import mssql, { YEREL, baglantiHatasi } from './surucu.mjs'

const EN_KISA = 8
const ROL = { ADMIN: 'Yönetici', PLAN_MUHASEBE: 'Planlama/Muhasebe', SHEF: 'Şef', TEMSILCI: 'Temsilci' }

/** Kullanıcıyı ve yeni şifreyi sorar, kaydeder; açık oturumları da kapanır. Kullanıcı adını döndürür. */
export async function sifreYenile(pool, sor, yaz) {
  const { recordset: tablo } = await pool.request().query("SELECT OBJECT_ID('dbo.Users') AS Id")
  const kullanicilar = tablo[0].Id == null ? [] : (await pool.request().query("SELECT UserName, RoleCode, IsActive FROM dbo.Users ORDER BY CASE WHEN RoleCode = 'ADMIN' THEN 0 ELSE 1 END, UserName")).recordset
  if (!kullanicilar.length) throw new Error('Henüz kullanıcı yok. DinoHesap-Baslat.bat dosyasını açın; yönetici adını ve şifresini orada belirlersiniz.')
  yaz('\nKullanıcılar:')
  kullanicilar.forEach((k, i) => yaz(`  ${i + 1}) ${k.UserName} (${ROL[k.RoleCode] ?? k.RoleCode}${k.IsActive ? '' : ', girişi kapalı'})`))

  let secilen
  while (!secilen) {
    const no = await sor('\nŞifresi yenilenecek kullanıcının numarası: ')
    secilen = /^\d+$/.test(no) ? kullanicilar[Number(no) - 1] : undefined
    if (!secilen) yaz(`1 ile ${kullanicilar.length} arasında bir numara yazın.`)
  }
  let sifre = ''
  while (!sifre) {
    const ilk = await sor(`${secilen.UserName} için yeni şifre (en az ${EN_KISA} karakter, yazarken görünmez): `, true)
    if (ilk.length < EN_KISA) yaz(`Şifre en az ${EN_KISA} karakter olmalı.`)
    else if ((await sor('Yeni şifre, bir kez daha: ', true)) !== ilk) yaz('İki şifre aynı değil, baştan yazın.')
    else sifre = ilk
  }

  // Sunucudaki hashPassword ile aynı olmalı (src/index.ts).
  const tuz = crypto.randomBytes(16)
  const ozet = await promisify(crypto.pbkdf2)(sifre, tuz, 120_000, 32, 'sha256')
  const r = await pool
    .request()
    .input('Ad', mssql.NVarChar(64), secilen.UserName)
    .input('Tuz', mssql.VarBinary(16), tuz)
    .input('Ozet', mssql.VarBinary(32), ozet)
    .input('Zaman', mssql.BigInt, Date.now())
    .query('UPDATE dbo.Users SET PasswordSalt = @Tuz, PasswordHash = @Ozet, SifreZamani = @Zaman WHERE UserName = @Ad')
  if (r.rowsAffected[0] !== 1) throw new Error('Şifre değiştirilemedi: kullanıcı bulunamadı.')
  yaz(`\nTamam: ${secilen.UserName} artık yeni şifreyle girebilir.`)
  if (!secilen.IsActive) yaz('Bu kullanıcının girişi kapalı; bir yönetici Yönetim > Kullanıcılar bölümünden açmalı.')
  return secilen.UserName
}

async function ana() {
  const VERITABANI = process.env.DINO_DENEME ? 'DinoHesapDeneme' : 'DinoHesap'
  const pool = await new mssql.ConnectionPool({ server: YEREL, database: VERITABANI }).connect().catch(async () => {
    const neden = await baglantiHatasi()
    throw new Error(`${VERITABANI} veritabanı açılamadı. Uygulamayı bu bilgisayarda en az bir kez DinoHesap-Baslat.bat ile açmış olmanız gerekir.${neden === 'neden bilinmiyor' ? '' : `\n${neden}`}`)
  })
  const k = konsol(() => process.exit(1), 'Şifre değiştirilmeden pencere kapatıldı.')
  try {
    await sifreYenile(pool, k.sor, (x) => console.log(x))
  } finally {
    k.kapat()
    await pool.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  ana().then(
    () => process.exit(0),
    (e) => {
      console.error(`\n${e instanceof Error ? e.message : e}`)
      process.exit(1)
    },
  )
