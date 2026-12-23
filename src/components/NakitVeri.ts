import { useEffect, useState } from 'react'
import type { Aralik } from '../domain/nakit'

export const hataMetni = (e: unknown) => (e instanceof Error ? e.message : 'Beklenmeyen hata')

/** Aralık ya da sürüm değişince yeniden okur. Geç gelen eski cevap atılır; yenileme sürerken aynı aralığın son verisi ekranda kalır. */
export function useNakitVerisi<T>(getir: (bas: string, bit: string, depo: string) => Promise<T>, { bas, bit, depo }: Aralik, surum: number) {
  const [sonuc, setSonuc] = useState<{ kapsam: string; istek: string; veri: T | null; hata: string } | null>(null)
  const [deneme, setDeneme] = useState(0)
  const kapsam = `${bas}|${bit}|${depo}`
  const istek = `${kapsam}|${surum}|${deneme}`
  useEffect(() => {
    let gecerli = true
    getir(bas, bit, depo).then(
      (veri) => gecerli && setSonuc({ kapsam, istek, veri, hata: '' }),
      (e: unknown) => gecerli && setSonuc((o) => ({ kapsam, istek, veri: o?.kapsam === kapsam ? o.veri : null, hata: hataMetni(e) })),
    )
    return () => {
      gecerli = false
    }
  }, [getir, bas, bit, depo, kapsam, istek])
  return {
    kapsam,
    veri: sonuc?.kapsam === kapsam ? sonuc.veri : null,
    hata: sonuc?.istek === istek ? sonuc.hata : '',
    yukleniyor: sonuc?.istek !== istek,
    yenidenDene: () => setDeneme((n) => n + 1),
  }
}
