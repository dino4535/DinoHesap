// İlk yöneticiyi oluşturur ve bağlantıların durumunu yazar. Hem yerel açılış (yerel/baslat.mjs) hem Docker kurulumu (kur.sh) kullanır.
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const api = `http://127.0.0.1:${process.env.PORT || 3001}`
  const anahtar = process.env.ADMIN_SECRET ?? ''
  try {
    await ilkYonetici(api, anahtar)
    await baglantilariYaz(api, anahtar)
  } catch (e) {
    console.error(`\n${e instanceof Error ? e.message : e}`)
    process.exit(1)
  }
}
