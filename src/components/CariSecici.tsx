import { useEffect, useState } from 'react'
import { cariAra, type Cari } from '../data/api'

/** Netsis cari kartı seçimi. Boşken `oneriler` listelenir; en az iki harf yazılınca Netsis'te aranır. */
export function CariSecici(props: { deger?: Cari; onSec: (cari: Cari | undefined) => void; oneriler?: Cari[]; placeholder: string; disabled?: boolean }) {
  const [metin, setMetin] = useState('')
  const [acik, setAcik] = useState(false)
  const [bulunan, setBulunan] = useState<Cari[] | null>(null)
  const [hata, setHata] = useState('')
  const aranan = metin.trim()

  useEffect(() => {
    if (aranan.length < 2) return
    const iptal = new AbortController()
    const zaman = window.setTimeout(() => {
      cariAra(aranan, iptal.signal)
        .then((r) => {
          setBulunan(r)
          setHata('')
        })
        .catch((e) => {
          if (iptal.signal.aborted) return
          setBulunan([])
          setHata(e instanceof Error ? e.message : 'Cari aranamadı')
        })
    }, 300)
    return () => {
      window.clearTimeout(zaman)
      iptal.abort()
    }
  }, [aranan])

  if (props.deger?.kod) {
    return (
      <div className="cari-secili">
        <span>
          <strong>{props.deger.kod}</strong> {props.deger.ad}
        </span>
        <button className="btn btn-secondary" type="button" disabled={props.disabled} onClick={() => props.onSec(undefined)}>
          Değiştir
        </button>
      </div>
    )
  }

  const kucuk = aranan.toLocaleLowerCase('tr-TR')
  const oneriler = (props.oneriler ?? []).filter((c) => !kucuk || `${c.kod} ${c.ad}`.toLocaleLowerCase('tr-TR').includes(kucuk))
  const liste = aranan.length < 2 ? oneriler : [...oneriler, ...(bulunan ?? []).filter((c) => !oneriler.some((o) => o.kod === c.kod))]
  const bilgi = hata || (aranan.length < 2 ? (liste.length === 0 ? 'Kod ya da ad yazın' : '') : liste.length === 0 ? (bulunan === null ? 'Aranıyor…' : 'Bu adla cari bulunamadı') : '')

  return (
    <div className="cari-secici" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setAcik(false)}>
      <input
        value={metin}
        aria-label={props.placeholder}
        placeholder={props.placeholder}
        disabled={props.disabled}
        onFocus={() => setAcik(true)}
        onChange={(e) => {
          setMetin(e.target.value)
          setBulunan(null)
          setHata('')
          setAcik(true)
        }}
      />
      {acik ? (
        <div className="cari-liste">
          {liste.slice(0, 30).map((c) => (
            <button
              key={c.kod}
              type="button"
              onClick={() => {
                props.onSec(c)
                setMetin('')
                setAcik(false)
              }}
            >
              <strong>{c.kod}</strong> {c.ad}
            </button>
          ))}
          {bilgi ? <div className="cari-bilgi">{bilgi}</div> : null}
        </div>
      ) : null}
    </div>
  )
}
