/** Manim banka hareketlerini hesap hesap, aynı anda birkaç istekle getirir ve kısa süre saklar. */

export type ManimHesabi = { id: string; label: string }
type Hareket = { receiptNo: string; receiptDate: string }
type Aralik = { bas: number; son: number }

const DAKIKA = 60_000
export const SAYFA = 1000

/** İşleri en çok `sinir` tanesi aynı anda yürüyecek biçimde yapar; biri başarısızsa hata fırlatır. */
export async function esZamanli<T, R>(liste: T[], sinir: number, is: (x: T) => Promise<R>): Promise<R[]> {
  const sonuc = new Array<R>(liste.length)
  let sira = 0
  let durdu = false
  await Promise.all(
    Array.from({ length: Math.min(sinir, liste.length) }, async () => {
      while (!durdu && sira < liste.length) {
        const i = sira++
        try {
          sonuc[i] = await is(liste[i])
        } catch (e) {
          durdu = true
          throw e
        }
      }
    }),
  )
  return sonuc
}

export function manimDeposu<H extends Hareket>(g: {
  hesaplariGetir: () => Promise<ManimHesabi[]>
  /** Aralıktaki hareketlerin bir sayfası, en yenisi önce. */
  sayfaGetir: (hesap: string, aralik: { startIso: string; endIso: string }, atla: number) => Promise<{ satirlar: H[]; alinan: number }>
  esZaman?: number
  simdi?: () => number
}) {
  const simdi = g.simdi ?? Date.now
  let hesaplar: { bitis: number; is: Promise<ManimHesabi[]> } | null = null
  // Aynı hesabın süren sorgusu da saklanır: ekran aynı anda birkaç liste isterken bankaya bir kez gidilir.
  const saklanan = new Map<string, Array<Aralik & { bitis: number; is: Promise<H[]> }>>()

  const getir = async (hesap: string, a: Aralik) => {
    const aralik = { startIso: new Date(a.bas).toISOString(), endIso: new Date(a.son).toISOString() }
    const hepsi: H[] = []
    // Bir sayfaya sığmayan yoğun hesaplarda gerisi de alınır; yoksa hareketler sessizce eksik kalır.
    for (let atla = 0; ; atla += SAYFA) {
      const { satirlar, alinan } = await g.sayfaGetir(hesap, aralik, atla)
      hepsi.push(...satirlar)
      if (alinan < SAYFA) return hepsi
      if (atla > 50 * SAYFA) throw new Error('Manim hesabında beklenenden çok hareket var')
    }
  }

  const hesapHareketleri = (hesap: string, a: Aralik) => {
    const t = simdi()
    const l = (saklanan.get(hesap) ?? []).filter((x) => x.bitis > t)
    let k = l.find((x) => x.bas <= a.bas && x.son >= a.son)
    if (!k) {
      const yeni = { ...a, bitis: t + 2 * DAKIKA, is: getir(hesap, a) }
      yeni.is.catch(() => saklanan.set(hesap, (saklanan.get(hesap) ?? []).filter((x) => x !== yeni)))
      l.push(yeni)
      k = yeni
    }
    saklanan.set(hesap, l)
    return k.is
  }

  return {
    hesaplar() {
      if (!hesaplar || hesaplar.bitis <= simdi()) {
        const yeni = { bitis: simdi() + 30 * DAKIKA, is: g.hesaplariGetir() }
        hesaplar = yeni
        yeni.is.catch(() => {
          if (hesaplar === yeni) hesaplar = null
        })
      }
      return hesaplar.is
    },
    /** Verilen hesapların aralıktaki hareketleri. Aralığın sonu bugünse saat değil gün sonu verilmelidir; yoksa saklanan sonuç kullanılamaz. */
    async hareketler(l: ManimHesabi[], startIso: string, endIso: string): Promise<Array<H & { bankAccountId: string; bankAccountLabel: string }>> {
      const a = { bas: Date.parse(startIso), son: Date.parse(endIso) }
      const r = await esZamanli(l, g.esZaman ?? 10, async (h) =>
        (await hesapHareketleri(h.id, a))
          .filter((x) => {
            const z = Date.parse(x.receiptDate)
            return z >= a.bas && z <= a.son
          })
          .map((x) => ({ ...x, bankAccountId: h.id, bankAccountLabel: h.label })),
      )
      return r.flat()
    },
  }
}
