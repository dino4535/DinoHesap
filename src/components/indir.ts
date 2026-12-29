/** Tarayıcıya dosya indirtir. */
export function indir(ad: string, veri: Blob) {
  const url = URL.createObjectURL(veri)
  const a = document.createElement('a')
  a.href = url
  a.download = ad
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
