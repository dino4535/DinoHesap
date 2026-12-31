// İlk yöneticiyi oluşturur (yerel/baslat.mjs) ve bağlantıların durumunu yazar (kur.sh de kullanır).
import readline from 'node:readline'
import { Writable } from 'node:stream'
import { pathToFileURL } from 'node:url'

const yaz = (x) => console.log(x)

/** Konsoldan satır okur; gizli sorularda yazılanlar ekranda görünmez. */
export function konsol(vazgec, kapandi = 'Kullanıcı oluşturulmadan pencere kapatıldı.') {
  let sessiz = false
  const cikti = new Writable({ write: (x, _k, bitti) => (sessiz || process.stdout.write(x), bitti()) })
  const rl = readline.createInterface({ input: process.stdin, output: cikti, terminal: Boolean(process.stdin.isTTY) })
  const satirlar = rl[Symbol.asyncIterator]()
  rl.on('SIGINT', vazgec)
  return {
    kapat: () => rl.close(),
    async sor(soru, gizli = false) {
      process.stdout.write(soru)
      sessiz = gizli
      const { value, done } = await satirlar.next()
      sessiz = false
      if (gizli) process.stdout.write('\n')
      if (done) throw new Error(kapandi)
      return value.trim()
    },
  }
}

/** Hiç kullanıcı yoksa konsoldan yönetici adı ve şifresi alıp oluşturur. */
export async function ilkYonetici(api, anahtar, vazgec = () => process.exit(1)) {
  const h = { 'Content-Type': 'application/json', 'x-admin-secret': anahtar }
  const r = await fetch(`${api}/api/users`, { headers: h })
  if (!r.ok) throw new Error(`Veritabanı hazırlanamadı: ${await r.text()}`)
  if ((await r.json()).users.length > 0) return
  yaz('\nİlk açılış: yönetici kullanıcısını oluşturun. Uygulamaya bununla gireceksiniz.')
  const k = konsol(vazgec)
  let ad = ''
  let sifre = ''
  while (!ad) ad = await k.sor('Kullanıcı adı: ')
  while (sifre.length < 8) sifre = await k.sor('Şifre (en az 8 karakter): ', true)
  k.kapat()
  const y = await fetch(`${api}/api/users`, { method: 'POST', headers: h, body: JSON.stringify({ userName: ad, password: sifre, roleCode: 'ADMIN' }) })
  if (!y.ok) throw new Error(`Kullanıcı oluşturulamadı: ${await y.text()}`)
  yaz(`${ad} oluşturuldu.`)
}

export async function baglantilariYaz(api, anahtar) {
  const r = await fetch(`${api}/api/baglantilar`, { headers: { 'x-admin-secret': anahtar } }).catch(() => null)
  if (!r?.ok) return
  yaz('\nBağlantılar:')
  for (const b of (await r.json()).baglantilar) yaz(`  ${b.ad.padEnd(7)} ${b.durum === 'tamam' ? 'çalışıyor' : b.durum === 'yok' ? 'tanımlı değil' : 'ÇALIŞMIYOR'}${b.durum === 'yok' ? '' : `: ${b.mesaj}`}`)
}

/** Netsis'e yazan servis ayrı bir kapta çalışır; eski SQL Server'ın şifreleme hatası yalnızca orada görülür. */
async function eskiSunucuMu() {
  const { AKTARIM_URL: adres, AKTARIM_ANAHTAR: anahtar, CARI_SQL_USER: kullanici, CARI_SQL_DATABASE: ad } = process.env
  if (!adres || !kullanici || !ad) return false
  const r = await fetch(`${adres}/veritabani?ad=${encodeURIComponent(ad)}`, { headers: { 'X-Aktarim-Anahtar': anahtar ?? '' }, signal: AbortSignal.timeout(60_000) }).catch(() => null)
  if (!r || r.ok) return false
  const hata = String((await r.json().catch(() => null))?.hata ?? `hata ${r.status}`)
  yaz(`  Netsis aktarım servisi ÇALIŞMIYOR: ${hata.replace(/\s+/g, ' ').slice(0, 200)}`)
  return /ssl|tls|handshake|pre-?login/i.test(hata)
}
/** kur.sh bu çıkış kodunu görünce eski sunucu ayarını önerir. */
const ESKI_SUNUCU = 3

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const api = `http://127.0.0.1:${process.env.PORT || 3001}`
  const anahtar = process.env.ADMIN_SECRET ?? ''
  try {
    // İlk yöneticiyi sunucu açılır açılmaz .env'den kurar; ona kısa bir süre tanınır.
    let kullanici = 0
    for (let i = 0; i < 10 && !kullanici; i++) {
      if (i) await new Promise((r) => setTimeout(r, 1000))
      const r = await fetch(`${api}/api/users`, { headers: { 'x-admin-secret': anahtar } })
      if (!r.ok) throw new Error(`Veritabanı hazırlanamadı: ${await r.text()}`)
      kullanici = (await r.json()).users.length
    }
    if (!kullanici) yaz('\nHenüz kullanıcı yok. .env içine YONETICI_ADI ve en az 8 karakterli YONETICI_SIFRE yazıp yeniden çalıştırın: ./kur.sh')
    await baglantilariYaz(api, anahtar)
    if (await eskiSunucuMu()) process.exit(ESKI_SUNUCU)
  } catch (e) {
    console.error(`\n${e instanceof Error ? e.message : e}`)
    process.exit(1)
  }
}
