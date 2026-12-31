// Dino Hesap'ı bu bilgisayarda açar: "DinoHesap-Baslat.bat" çağırır.
// Uygulamanın verisi LocalDB'deki DinoHesap veritabanında kalıcı durur. Yalnızca bu bilgisayardan erişilir.
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import util from 'node:util'
import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import dotenv from 'dotenv'
import { baglantilariYaz, ilkYonetici } from '../kurulum.mjs'
import { ayarDosyasiniBul } from './ayarDosyasi.mjs'
import mssql, { ORNEK, YEREL, baglantiHatasi } from './surucu.mjs'

const sunucu = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const kok = path.resolve(sunucu, '..')
// DINO_DENEME: geliştirme sırasında açık uygulamaya dokunmadan ayrı port, veritabanı ve ayar dosyasıyla açar.
const deneme = process.env.DINO_DENEME
const [WEB, API, AKTARIM] = deneme ? [8190, 8191, 8192] : [8090, 8091, 8092]
const VERITABANI = deneme ? 'DinoHesapDeneme' : 'DinoHesap'
const adres = `http://localhost:${WEB}`
const yaz = (x) => console.log(x)
let ayarDosyasi = ''

function ayarOku() {
  ayarDosyasi = deneme || ayarDosyasiniBul(kok, yaz)
  if (!fs.existsSync(ayarDosyasi)) {
    fs.writeFileSync(
      ayarDosyasi,
      `# Dino Hesap: bu bilgisayardaki ayarlar. Kaydettikten sonra uygulamayı kapatıp yeniden açın.
# Bu dosya şifre içerir; kimseye göndermeyin.

# Netsis SQL Server. Kontrol için okuma, aktarım için TEST şirketinde yazma yetkili kullanıcı gerekir.
# Şifrede # ya da boşluk varsa tek tırnak içine alın: '...'
NETSIS_SQL_SERVER=192.168.12.192
NETSIS_SQL_USER=
NETSIS_SQL_PASSWORD=
NETSIS_SIRKET=TEST2026

# Manim ve ISMS bilgileri eski Hesap Kapatma'nın bu ayar dosyasından okunur (yalnızca MANIM_ ve CARI2_ alanları).
# Boş bırakılırsa bağlanmaz.
ESKI_HESAP_KAPATMA_AYARI=

# e-Logo web servisi: iptal e-Faturaların durumu sorgulanır, belge gönderilmez. Boş bırakılırsa bağlanmaz.
# Test adresi: https://pb-demo.elogo.com.tr/PostBoxService.svc   Canlı adresi e-Logo'dan öğrenin.
ELOGO_URL=
ELOGO_USER=
ELOGO_PASSWORD=
`,
    )
  }
  return dotenv.parse(fs.readFileSync(ayarDosyasi))
}

/** Eski Hesap Kapatma ayarından yalnızca Manim ve ISMS alanları alınır; veritabanı ve yönetici bilgileri alınmaz. */
function disBaglantilar(ayar) {
  const izinli = (x) => Object.fromEntries(Object.entries(x).filter(([k, v]) => /^(MANIM|CARI2)_/.test(k) && v))
  const elogo = Object.fromEntries(Object.entries(ayar).filter(([k, v]) => /^ELOGO_/.test(k) && v))
  const yol = ayar.ESKI_HESAP_KAPATMA_AYARI
  let eski = {}
  if (yol && fs.existsSync(yol)) eski = izinli(dotenv.parse(fs.readFileSync(yol)))
  else if (yol) yaz(`Uyarı: ESKI_HESAP_KAPATMA_AYARI dosyası bulunamadı: ${yol}`)
  return { CARI2_SQL_ENCRYPT: 'false', ...eski, ...izinli(ayar), ...elogo }
}

const portAcik = (port) =>
  new Promise((tamam) => {
    const s = net.connect({ port, host: '127.0.0.1' })
    s.once('connect', () => (s.destroy(), tamam(true)))
    s.once('error', () => tamam(false))
  })
const tarayici = () => !deneme && spawn('explorer.exe', [adres], { stdio: 'ignore', detached: true }).unref()

/** Sürücü bazı hataları nesne olarak verir; okunabilir metne çevirir. */
function hataMetni(e) {
  const l = (Array.isArray(e) ? e : [e?.originalError ?? e, e]).flat()
  const m = l.map((x) => x?.message).find((x) => typeof x === 'string' && x && x !== '[object Object]')
  return m ?? util.inspect(e, { depth: 4 })
}

function localDbKomutu() {
  const klasor = 'C:\\Program Files\\Microsoft SQL Server'
  const surumler = fs.existsSync(klasor) ? fs.readdirSync(klasor).filter((x) => /^\d+$/.test(x)).sort((a, b) => b - a) : []
  const yol = surumler.map((x) => path.join(klasor, x, 'Tools\\Binn\\SqlLocalDB.exe')).find((x) => fs.existsSync(x))
  if (!yol) throw new Error('SQL Server LocalDB kurulu değil. Microsoft SQL Server Express LocalDB kurun.')
  return yol
}

async function veritabani() {
  const localDb = localDbKomutu()
  const var_ = execFileSync(localDb, ['info'], { encoding: 'utf8' }).split(/\r?\n/).some((x) => x.trim().toLowerCase() === ORNEK.toLowerCase())
  try {
    if (!var_) execFileSync(localDb, ['create', ORNEK], { stdio: 'pipe' })
    execFileSync(localDb, ['start', ORNEK], { stdio: 'pipe' })
  } catch (e) {
    throw new Error(`Yerel veritabanı sunucusu (LocalDB ${ORNEK}) açılamadı:\n${String(e.stdout ?? '').trim() || hataMetni(e)}`)
  }
  let ana
  for (let i = 1; !ana; i++) {
    try {
      ana = await new mssql.ConnectionPool({ server: YEREL, database: 'master' }).connect()
    } catch {
      if (i === 3) throw new Error(`Yerel veritabanına bağlanılamadı: ${await baglantiHatasi()}`)
      await new Promise((r) => setTimeout(r, 2000))
    }
  }
  await ana.request().query(`IF DB_ID('${VERITABANI}') IS NULL CREATE DATABASE ${VERITABANI} COLLATE Turkish_CI_AS`)
  await ana.close()
}

const surecler = []
let kapaniyor = false
function kapat(kod, mesaj) {
  if (kapaniyor) return
  kapaniyor = true
  if (mesaj) console.error(`\n${mesaj}`)
  for (const s of surecler) s.kill()
  process.exit(kod)
}
function ac(ad, komut, args, cwd, env) {
  const s = spawn(komut, args, { cwd, env: { ...process.env, NODE_NO_WARNINGS: '1', ...env }, stdio: ['ignore', 'ignore', 'inherit'] })
  s.on('error', (e) => kapat(1, `${ad} açılamadı: ${e.message}`))
  s.on('exit', (kod) => kapat(1, `${ad} beklenmedik biçimde kapandı (${kod}).`))
  surecler.push(s)
}
async function bekle(ad, url) {
  for (let i = 0; i < 200; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`${ad} 30 saniyede açılmadı.`)
}

async function ana() {
  if (await portAcik(WEB)) {
    yaz('Dino Hesap zaten açık, tarayıcıda gösteriliyor.')
    tarayici()
    process.exit(0)
  }
  for (const p of [API, AKTARIM]) if (await portAcik(p)) throw new Error(`${p} numaralı bağlantı noktasını başka bir program kullanıyor.`)
  const ayar = ayarOku()
  const sirket = ayar.NETSIS_SIRKET || 'TEST2026'
  // İlk açılıştaki veritabanı; sonra Yönetim > Veritabanı bölümünden değişir. Canlı şirkete yazma yerelde hep kapalıdır.
  if (!/^TEST\w*$/i.test(sirket)) throw new Error(`.env: NETSIS_SIRKET yalnızca TEST ile başlayan bir şirket olabilir (yazılan: ${sirket}).`)

  yaz('Dino Hesap hazırlanıyor...')
  await veritabani()
  execFileSync('dotnet', ['build', 'aktarim/src', '-c', 'Release', '-v', 'q', '--nologo'], { cwd: kok, stdio: ['ignore', 'ignore', 'inherit'] })
  process.env.API_ADRESI = `http://127.0.0.1:${API}`
  process.chdir(kok)
  const vite = await import(pathToFileURL(path.join(kok, 'node_modules/vite/dist/node/index.js')).href)
  await vite.build({ root: kok, logLevel: 'warn' })

  const [aktarimAnahtar, yonetici] = [crypto.randomBytes(32).toString('hex'), crypto.randomBytes(32).toString('hex')]
  const oturum = path.join(kok, 'node_modules/.dinohesap-oturum')
  // .env içinde YEDEK_DIZINI ile başka bir disk seçilebilir.
  const yedekDizini = ayar.YEDEK_DIZINI?.trim() || path.join(kok, 'veritabani', 'yedek')
  try {
    fs.mkdirSync(yedekDizini, { recursive: true })
  } catch (e) {
    // Takılı olmayan disk uygulamayı durdurmasın; Yönetim > Yedekler yedeğin alınamadığını gösterir.
    yaz(`Uyarı: yedek klasörü açılamadı: ${yedekDizini} (${hataMetni(e)})`)
  }
  if (!fs.existsSync(oturum)) fs.writeFileSync(oturum, crypto.randomBytes(48).toString('hex'))
  ac('Netsis kontrol servisi', 'dotnet', ['aktarim/src/bin/Release/net8.0/aktarim.dll', '--urls', `http://127.0.0.1:${AKTARIM}`, '--Logging:LogLevel:Default=Warning'], kok, {
    AKTARIM_ANAHTAR: aktarimAnahtar, NETSIS_SIRKETLER: '', NETSIS_CANLI_ONAY: '', YEDEK_KLASORU: path.join(kok, 'netsis-yedek'),
    SURE_DOSYASI: path.join(kok, 'sorgu-sureleri.log'),
    NETSIS_SQL_SERVER: ayar.NETSIS_SQL_SERVER ?? '', NETSIS_SQL_USER: ayar.NETSIS_SQL_USER ?? '', NETSIS_SQL_PASSWORD: ayar.NETSIS_SQL_PASSWORD ?? '',
  })
  ac('Uygulama sunucusu', process.execPath, ['--import', 'tsx', '--import', './yerel/kanca.mjs', 'src/index.ts'], sunucu, {
    ...disBaglantilar(ayar),
    YEDEK_DIZINI: yedekDizini, OTOMATIK_YEDEK: ayar.OTOMATIK_YEDEK ?? '',
    ENV_DOSYASI: 'kapali', HOST: '127.0.0.1', PORT: String(API), SQL_SERVER: YEREL, SQL_USER: 'yerel', SQL_PASSWORD: 'yerel', SQL_DATABASE: VERITABANI,
    CARI_SQL_SERVER: ayar.NETSIS_SQL_SERVER ?? '', CARI_SQL_USER: ayar.NETSIS_SQL_USER ?? '', CARI_SQL_PASSWORD: ayar.NETSIS_SQL_PASSWORD ?? '', CARI_SQL_DATABASE: sirket, CARI_SQL_ENCRYPT: 'false',
    AUTH_TOKEN_SECRET: fs.readFileSync(oturum, 'utf8'), ADMIN_SECRET: yonetici, AKTARIM_URL: `http://127.0.0.1:${AKTARIM}`, AKTARIM_ANAHTAR: aktarimAnahtar,
  })
  await Promise.all([bekle('Uygulama sunucusu', `http://127.0.0.1:${API}/api/health`), bekle('Netsis kontrol servisi', `http://127.0.0.1:${AKTARIM}/saglik`)])
  await ilkYonetici(`http://127.0.0.1:${API}`, yonetici, () => kapat(0))
  await vite.preview({ root: kok, preview: { port: WEB, strictPort: true, host: '127.0.0.1' }, logLevel: 'warn' })

  yaz(`\nHazır: ${adres}`)
  if (!ayar.NETSIS_SQL_USER || !ayar.NETSIS_SQL_PASSWORD) yaz(`Netsis bağlantısı tanımlı değil: cari arama ve Netsis kontrolü çalışmaz.\nTanımlamak için ${ayarDosyasi} dosyasına kullanıcı ve şifreyi yazıp uygulamayı yeniden açın.`)
  yaz('Kapatmak için bu pencereyi kapatın.')
  tarayici()
  await baglantilariYaz(`http://127.0.0.1:${API}`, yonetici)
}

for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => kapat(0))
ana().catch((e) => kapat(1, hataMetni(e)))
