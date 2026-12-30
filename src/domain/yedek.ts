import type { Yedek, YedekEtkisi } from '../data/yedek'

const sayi = (n: number) => n.toLocaleString('tr-TR')

export const boyutMetni = (bayt: number) => `${(bayt / 1_048_576).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`

export const turMetni = (y: Pick<Yedek, 'tur' | 'alan'>) =>
  y.tur === 'ELLE' ? `Uygulamadan alındı${y.alan ? `, ${y.alan}` : ''}` : y.tur === 'OTOMATIK' ? 'Günlük yedek, kendiliğinden' : y.tur === 'GERI_DONUS_ONCESI' ? 'Geri dönmeden önceki hâl, kendiliğinden' : 'Yedekle dosyasıyla alındı'

/** Geri dönünce kaybolacak işler; hiçbiri yoksa boş. */
export const kaybolacaklar = (e: YedekEtkisi) =>
  [e.dosya ? `${sayi(e.dosya)} dosya yüklemesi` : '', e.hesap ? `${sayi(e.hesap)} hesapta yapılan kayıt` : ''].filter(Boolean).join(', ')

/** Onay kutusuna küçük harfle ya da boşlukla yazılsa da kabul edilir. */
export const onayUygun = (yazilan: string, beklenen: string) => yazilan.trim().replace(/\s+/g, ' ').toLocaleUpperCase('tr-TR') === beklenen
