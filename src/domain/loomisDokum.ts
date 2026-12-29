import type { LoomisGonderimi } from '../data/nakit'
import { depotLabel } from './depo'

/** Hesap kapatırken sayılan değerler. 1 bozuk paradır: adedi değil TL tutarı girilir. */
export const KUPURLER = [200, 100, 50, 20, 10, 5, 1] as const

const kurus = (n: number) => Math.round(n * 100)
const sayilan = (k: Record<string, number> | null) => KUPURLER.reduce((t, d) => t + kurus((k?.[d] ?? 0) * d), 0)

/** Gönderimin banknot toplamları. fark: gönderilen tutar eksi sayılan banknotlar; sıfır değilse formda gösterilir. */
export function loomisDokumu(g: LoomisGonderimi) {
  const kupurler = KUPURLER.map((kupur) => {
    const n = g.satirlar.reduce((t, s) => t + kurus(s.kupurler?.[kupur] ?? 0), 0) / 100
    return { kupur, adet: kupur === 1 ? null : n, tutar: n * kupur }
  })
  return {
    kupurler,
    adet: kupurler.reduce((t, k) => t + (k.adet ?? 0), 0),
    fark: g.satirlar.reduce((t, s) => t + kurus(s.tutar) - sayilan(s.kupurler), 0) / 100,
    uyusmayan: g.satirlar
      .map((s) => ({ tarih: s.tarih, pozisyon: s.pozisyon, fark: (kurus(s.tutar) - sayilan(s.kupurler)) / 100 }))
      .filter((x) => x.fark !== 0),
  }
}

const BIRLER = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz']
const ONLAR = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan']
const BASAMAKLAR = ['', 'bin', 'milyon', 'milyar', 'trilyon']

function sayiYazisi(n: number) {
  let yazi = ''
  for (let i = 0; n > 0; i++, n = Math.floor(n / 1000)) {
    const u = n % 1000
    if (u === 0) continue
    const yuz = Math.floor(u / 100)
    const uclu = (yuz > 0 ? `${yuz > 1 ? BIRLER[yuz] : ''}yüz` : '') + ONLAR[Math.floor(u / 10) % 10] + BIRLER[u % 10]
    // "birbin" denmez, "bin" denir
    yazi = (i === 1 && u === 1 ? '' : uclu) + BASAMAKLAR[i] + yazi
  }
  return yazi || 'sıfır'
}

/** Para belgelerinde sayılar araya ekleme yapılamasın diye bitişik yazılır. */
export function tutarYazisi(tutar: number) {
  const k = kurus(tutar)
  const lira = Math.floor(k / 100)
  return [
    'Yalnız',
    lira > 0 || k === 0 ? `${sayiYazisi(lira)} Türk lirası` : '',
    k % 100 > 0 ? `${sayiYazisi(k % 100)} kuruş` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

const HARF: Record<string, string> = {
  ı: 'i',
  İ: 'I',
  ş: 's',
  Ş: 'S',
  ğ: 'g',
  Ğ: 'G',
  ç: 'c',
  Ç: 'C',
  ö: 'o',
  Ö: 'O',
  ü: 'u',
  Ü: 'U',
}
/** Kaydedilen PDF'in adı */
export const formAdi = (g: LoomisGonderimi) =>
  `Loomis-Nakit-Teslim-${depotLabel(g.depo).replace(/[ıİşŞğĞçÇöÖüÜ]/g, (h) => HARF[h])}-${g.tarih}-${g.id}`
