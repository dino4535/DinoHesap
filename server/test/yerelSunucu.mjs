// Sunucuyu geçici LocalDB veritabanlarıyla açar; .env okumaz, ağdaki sunuculara bağlanmaz.
// Elle: node test/yerelSunucu.mjs [port]   (Ctrl+C ile veritabanları da kaldırılır)
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { yerelDb } from './yerelDb.mjs'

const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const aktarimKok = path.resolve(kok, '../aktarim') // önce: dotnet build aktarim/src

export async function sunucuAc(port, ekOrtam = {}) {
  const [db, cari] = await Promise.all([yerelDb('HesapTestUc'), yerelDb('TEST_HesapNetsis')])
  // Netsis belgelerinden üretilen tablo yapısı ve İzmir (şube 4) için uydurma kartlar
  await cari.pool.request().batch(fs.readFileSync(path.join(aktarimKok, 'tests/netsis-sema.sql'), 'utf8'))
  await cari.pool.request().batch(`
INSERT TBLCASABIT (SUBE_KODU, ISLETME_KODU, CARI_KOD, CARI_ISIM, VERGI_NUMARASI, M_KOD) VALUES (4, 1, 'D2K0001', N'ÞÝRÝN BÜFE', '1111111111', '120-04-99-0001'), (4, 1, 'D2K0002', N'IÞIK MARKET', '2222222222', '120-04-99-0002'), (4, 1, 'P001', N'AHMET YILMAZ', NULL, '195-01'), (4, 1, 'P002', N'AYÞE DEMÝR', NULL, '195-02');
INSERT TBLSTSABIT (SUBE_KODU, ISLETME_KODU, STOK_KODU, STOK_ADI, SATIS_FIAT4) VALUES (4, 1, 'URUN1', N'URUN 1', 104.71);
INSERT TBLKASAMAS (SUBE_KODU, KSMAS_KOD, KSMAS_NAME, MUH_KOD) VALUES (0, 'GAZ01', N'GAZÝEMÝR KASA', '100-04');
INSERT TBLMUPLAN (SUBE_KODU, ISLETME_KODU, HESAP_KODU, HS_ADI, HS_GRKOD) VALUES (4, 1, '600-04-01-0001', 'H', 12), (4, 1, '391-04-01-0003', 'H', 12), (4, 1, '611-04-01-0001', 'H', 12), (4, 1, '391-04-01-0004', 'H', 12), (4, 1, '100-04', 'H', 12), (4, 1, '120-04-99-0001', 'H', 12), (4, 1, '120-04-99-0002', 'H', 12), (4, 1, '195-01', 'H', 12), (4, 1, '195-02', 'H', 12);`)
  const yedek = fs.mkdtempSync(path.join(os.tmpdir(), 'dinohesap-yedek-'))
  const aktarimAnahtar = crypto.randomBytes(24).toString('hex')
  const ortak = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, LOCALAPPDATA: process.env.LOCALAPPDATA, USERPROFILE: process.env.USERPROFILE, TEMP: process.env.TEMP }
  const servis = spawn('dotnet', [path.join(aktarimKok, 'src/bin/Debug/net8.0/aktarim.dll'), '--urls', `http://localhost:${port + 1}`], {
    cwd: aktarimKok, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...ortak, AKTARIM_ANAHTAR: aktarimAnahtar, NETSIS_SIRKETLER: '', NETSIS_CANLI_ONAY: '', YEDEK_KLASORU: yedek, NETSIS_TEST_BAGLANTI: 'Server=(localdb)\\MSSQLLocalDB;Integrated Security=true;Pooling=false;Connect Timeout=30' },
  })
  const adminSecret = crypto.randomBytes(24).toString('hex')
  const surec = spawn(process.execPath, ['--import', 'tsx', '--import', './test/kanca.mjs', 'src/index.ts'], {
    cwd: kok,
    env: {
      ...ortak, ENV_DOSYASI: 'kapali', AKTARIM_URL: `http://localhost:${port + 1}`, AKTARIM_ANAHTAR: aktarimAnahtar,
      SQL_SERVER: 'yerel', SQL_USER: 'yerel', SQL_PASSWORD: 'yerel', SQL_DATABASE: db.ad,
      CARI_SQL_SERVER: 'yerel', CARI_SQL_USER: 'yerel', CARI_SQL_PASSWORD: 'yerel', CARI_SQL_DATABASE: cari.ad,
      AUTH_TOKEN_SECRET: crypto.randomBytes(48).toString('hex'), ADMIN_SECRET: adminSecret, PORT: String(port),
      // Deneme sunucusu, istenmedikçe SQL Server'ın yedek klasörüne yazmasın
      OTOMATIK_YEDEK: 'false', ...ekOrtam,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let cikti = ''
  for (const p of [surec, servis]) for (const y of [p.stdout, p.stderr]) y.on('data', (x) => (cikti += x))
  const kapat = async () => {
    for (const p of [surec, servis]) {
      if (p.exitCode !== null) continue
      p.kill()
      await once(p, 'exit')
    }
    await Promise.all([db.kapat(), cari.kapat()])
    fs.rmSync(yedek, { recursive: true, force: true })
  }
  const adres = `http://localhost:${port}`
  for (let i = 0; i < 100; i++) {
    if (surec.exitCode !== null || servis.exitCode !== null) break
    const hazir = await Promise.all([`${adres}/api/health`, `http://localhost:${port + 1}/saglik`].map((u) => fetch(u).then((r) => r.ok, () => false)))
    if (hazir.every(Boolean)) return { adres, adminSecret, db, netsis: cari, yedek, kapat, cikti: () => cikti }
    await new Promise((r) => setTimeout(r, 150))
  }
  await kapat()
  throw new Error(`Sunucu açılmadı: ${cikti}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { ornekBanka } = await import('./ornekBanka.mjs')
  const { ornekElogo } = await import('./ornekElogo.mjs')
  const elogo = await ornekElogo([
    { ettn: 'ORNEK-1', no: 'D362026000000007', neden: 3, gun: '2026-12-28' },
    { ettn: 'ORNEK-2', no: 'D402026000000003', neden: 1, aciklama: 'Tutar hatası', gun: '2026-12-29' },
    { ettn: 'GELEN-3', no: 'FTR2026000000003', neden: 3, gun: '2026-12-29', yon: 'GELEN' },
  ], [...[0, 1, 2, 3, 4].map((yanit) => ({ ettn: `YANIT-${yanit}`, no: `D362026${String(200 + yanit).padStart(9, '0')}`, gun: '2026-12-28', aciklama: 'Başarıyla tamamlandı', yanit })), ...Array.from({ length: 40 }, (_, i) => ({ ettn: `BELGE-${i}`, no: `${i % 4 ? 'D36' : 'I03'}2026${String(100 + i).padStart(9, '0')}`, gun: '2026-12-28', kod: i === 5 ? 1160 : i === 6 ? 50 : 1300, aciklama: i === 5 ? 'Şema kontrolünde hata' : i === 6 ? "GIB'e gönderildi" : 'Başarıyla tamamlandı', tur: i % 4 ? 'EINVOICE' : 'EARCHIVE' })), ...Array.from({ length: 8 }, (_, i) => ({ ettn: `GELEN-${i}`, yon: 'GELEN', no: `FTR2026${String(i).padStart(9, '0')}`, gun: '2026-12-28', vergiNo: i % 2 ? '1111111111' : '2222222222', unvan: i % 2 ? 'ÖRNEK SATICI LTD. ŞTİ.' : 'DENEME TOPTAN A.Ş.', tutar: 1000 + i * 250.5, yanit: i === 5 ? 2 : 3, senaryo: 'TICARIFATURA' }))])
  const s = await sunucuAc(Number(process.argv[2] ?? 3101), { ...(await ornekBanka()), ...elogo.ortam, YEDEK_DIZINI: fs.mkdtempSync(path.join(os.tmpdir(), 'dinohesap-deneme-yedek-')), OTOMATIK_YEDEK: 'true', OTOMATIK_YEDEK_ILK_MS: '3000' })
  // Yalnızca bu geçici veritabanında geçerli deneme kullanıcısı
  const r = await fetch(`${s.adres}/api/users`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-secret': s.adminSecret }, body: JSON.stringify({ userName: 'deneme', password: 'deneme-1234', roleCode: 'ADMIN' }) })
  const { VARSAYILAN_AYAR } = await import('./varsayilanAyar.mjs')
  await s.db.pool.request().input('j', JSON.stringify({ ...VARSAYILAN_AYAR, sirket: s.netsis.ad })).query("INSERT dbo.NetsisAyar (Id, AyarJson, UpdatedBy) VALUES (1, @j, 'deneme')")
  // Fatura Eşleştirme için uydurma Netsis faturaları: çoğu e-Logo'dakilerle eşleşir, bir kısmı eksik ya da fazladır
  const fatura = (sube, yon, no, cari, tutar) => `(${sube}, 1, '${yon}', '${no}', '${cari}', '2026-12-28', 2, ${tutar}, ${yon === 2 ? `'${no.slice(0, 7)}0${no.slice(7)}'` : 'NULL'})`
  const kisa = (seri, n) => `${seri}2026${String(n).padStart(8, '0')}`
  await s.netsis.pool.request().query(`INSERT TBLFATUIRS (SUBE_KODU, ISLETME_KODU, FTIRSIP, FATIRS_NO, CARI_KODU, TARIH, TIPI, GENELTOPLAM, GIB_FATIRS_NO) VALUES ${[
    ...Array.from({ length: 38 }, (_, i) => fatura(4, 1, kisa(i % 4 ? 'D36' : 'I03', 100 + i), i % 2 ? 'D2K0001' : 'D2K0002', 100 + i)),
    ...[0, 1, 2, 3].map((i) => fatura(4, 1, kisa('D36', 200 + i), 'D2K0001', 500)), fatura(4, 1, kisa('D36', 7), 'D2K0002', 75), fatura(2, 1, kisa('D11', 1), 'D2K0001', 90), fatura(2, 1, kisa('D11', 2), 'D2K0002', 91),
    ...[0, 1, 2, 3, 5].map((i) => fatura(i % 2 ? 4 : 6, 2, kisa('FTR', i), i % 2 ? 'D2K0001' : 'D2K0002', i === 2 ? 999 : 1000 + i * 250.5)), fatura(2, 2, '000000901618991', 'D2K0001', 45),
  ].join(', ')}`)
  console.log(`Hazır: ${s.adres} (kullanıcı: ${r.status})`)
  for (const sinyal of ['SIGINT', 'SIGTERM']) process.on(sinyal, () => s.kapat().then(() => process.exit(0)))
}
