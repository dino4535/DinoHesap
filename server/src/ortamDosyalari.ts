import path from 'node:path'

/**
 * Sunucunun kendisinin okuyacağı .env dosyaları. Yerelde ayarları başlatma programı verir ve ENV_DOSYASI=kapali yazar:
 * böylece test ve deneme sunucuları kökteki gerçek şifreleri göremez.
 */
export function ortamDosyalari(ortam: Record<string, string | undefined>, modul: string, calisma: string) {
  if (ortam.ENV_DOSYASI === 'kapali') return []
  const klasorler = [path.resolve(modul, '..'), path.resolve(modul, '../..'), path.resolve(modul, 'server'), calisma, path.resolve(calisma, 'server')]
  return [...new Set(klasorler.flatMap((k) => ['.env', '.env.local', '.env.production', '.env.development'].map((ad) => path.join(k, ad))))]
}
