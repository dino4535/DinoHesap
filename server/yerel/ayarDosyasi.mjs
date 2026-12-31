import fs from 'node:fs'
import path from 'node:path'

/**
 * Bu bilgisayardaki ayar dosyasının yolu: kökteki .env. Önceki adı yerel-ayar.txt idi; .env yoksa o dosya olduğu gibi
 * yeniden adlandırılır, içeriği değişmez.
 */
export function ayarDosyasiniBul(kok, yaz) {
  const yeni = path.join(kok, '.env')
  const eski = path.join(kok, 'yerel-ayar.txt')
  if (!fs.existsSync(eski)) return yeni
  if (fs.existsSync(yeni)) yaz('Uyarı: ayarlar .env dosyasından okunuyor; yerel-ayar.txt artık kullanılmıyor.')
  else {
    fs.renameSync(eski, yeni)
    yaz('Ayarlar yerel-ayar.txt dosyasından .env dosyasına taşındı.')
  }
  return yeni
}
