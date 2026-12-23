// Sunucuyu geçici LocalDB veritabanlarıyla açar; .env okumaz, ağdaki sunuculara bağlanmaz.
// Elle: node test/yerelSunucu.mjs [port]   (Ctrl+C ile veritabanları da kaldırılır)
import crypto from 'node:crypto'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { yerelDb } from './yerelDb.mjs'

const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export async function sunucuAc(port) {
  const [db, cari] = await Promise.all([yerelDb('HesapTestUc'), yerelDb('HesapTestNetsis')])
  await cari.pool.request().query(`CREATE TABLE dbo.TBLCASABIT (CARI_KOD varchar(15), CARI_ISIM varchar(100), VERGI_NUMARASI varchar(15));
INSERT dbo.TBLCASABIT VALUES ('D2K0001', N'ÞÝRÝN BÜFE', '1111111111'), ('P001', N'AHMET YILMAZ', NULL), ('P002', N'AYÞE DEMÝR', NULL)`)
  const adminSecret = crypto.randomBytes(24).toString('hex')
  const surec = spawn(process.execPath, ['--import', 'tsx', '--import', './test/kanca.mjs', 'src/index.ts'], {
    cwd: kok,
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, LOCALAPPDATA: process.env.LOCALAPPDATA, USERPROFILE: process.env.USERPROFILE, TEMP: process.env.TEMP,
      SQL_SERVER: 'yerel', SQL_USER: 'yerel', SQL_PASSWORD: 'yerel', SQL_DATABASE: db.ad,
      CARI_SQL_SERVER: 'yerel', CARI_SQL_USER: 'yerel', CARI_SQL_PASSWORD: 'yerel', CARI_SQL_DATABASE: cari.ad,
      AUTH_TOKEN_SECRET: crypto.randomBytes(48).toString('hex'), ADMIN_SECRET: adminSecret, PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let cikti = ''
  surec.stdout.on('data', (x) => (cikti += x))
  surec.stderr.on('data', (x) => (cikti += x))
  const kapat = async () => {
    if (surec.exitCode === null) {
      surec.kill()
      await once(surec, 'exit')
    }
    await Promise.all([db.kapat(), cari.kapat()])
  }
  const adres = `http://localhost:${port}`
  for (let i = 0; i < 100; i++) {
    if (surec.exitCode !== null) break
    if ((await fetch(`${adres}/api/health`).catch(() => null))?.ok) return { adres, adminSecret, db, kapat, cikti: () => cikti }
    await new Promise((r) => setTimeout(r, 150))
  }
  await kapat()
  throw new Error(`Sunucu açılmadı: ${cikti}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await sunucuAc(Number(process.argv[2] ?? 3101))
  // Yalnızca bu geçici veritabanında geçerli deneme kullanıcısı
  const r = await fetch(`${s.adres}/api/users`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-secret': s.adminSecret }, body: JSON.stringify({ userName: 'deneme', password: 'deneme-1234', roleCode: 'ADMIN' }) })
  console.log(`Hazır: ${s.adres} (kullanıcı: ${r.status})`)
  for (const sinyal of ['SIGINT', 'SIGTERM']) process.on(sinyal, () => s.kapat().then(() => process.exit(0)))
}
