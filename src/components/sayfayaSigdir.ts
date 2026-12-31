/** A4 dikey sayfanın baskı alanı: kenar boşlukları RaporPenceresi'ndeki @page ile aynıdır (11 + 11 mm, 11 + 13 mm). */
const EN = 188
const BOY = 271
/** 8 punto yazı bunun altında okunmaz; sığmayan rapor olağan boyuyla birden çok sayfaya basılır. */
const EN_KUCUK = 0.72

/** Başka siteden gelen (ör. tarayıcı eklentisi) stil dosyası okunamaz, atlanır. */
const kurallar = (s: CSSStyleSheet) => {
  try {
    return [...s.cssRules]
  } catch {
    return []
  }
}

/**
 * Raporu tek sayfaya sığacak kadar küçültür. Ölçüm için baskı stilleri bir anlığına ekrana uygulanır; ekran bu arada
 * çizilmez. Dönen işlev küçültmeyi geri alır.
 */
export function sayfayaSigdir(rapor: HTMLElement) {
  const baski = [...document.styleSheets].flatMap(kurallar).filter((r): r is CSSMediaRule => r instanceof CSSMediaRule && r.conditionText === 'print')
  const kutu = document.createElement('div')
  kutu.style.cssText = `position:absolute;left:0;top:0;width:${EN}mm;visibility:hidden`
  const kopya = rapor.cloneNode(true) as HTMLElement
  kutu.append(kopya)
  baski.forEach((r) => (r.media.mediaText = 'all'))
  let oran = 1
  try {
    rapor.parentElement!.append(kutu)
    const boy = (BOY * 96) / 25.4
    for (let o = 100; o >= EN_KUCUK * 100; o -= 2) {
      kopya.style.setProperty('zoom', String(o / 100))
      if (kutu.getBoundingClientRect().height > boy) continue
      oran = o / 100
      break
    }
  } finally {
    baski.forEach((r) => (r.media.mediaText = 'print'))
    kutu.remove()
  }
  rapor.style.setProperty('zoom', String(oran))
  return () => rapor.style.removeProperty('zoom')
}
