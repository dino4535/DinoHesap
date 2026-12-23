import { useState, type ReactNode } from 'react'
import { formatMoney } from '../domain/format'
import { Modal } from './Modal'

export const Hata = (p: { mesaj: string; onDene?: () => void }) => (
  <div className="netsis-bildirim sorun" role="alert">
    {p.mesaj} {p.onDene ? <button className="netsis-baglanti" type="button" onClick={p.onDene}>Yeniden dene</button> : null}
  </div>
)

/** Bilinmeyen tutar (null) hiçbir zaman 0 görünmez. */
export const Tutar = (p: { n: number | null; yoksa?: string }) => (p.n === null ? <span className="nakit-bilinmiyor">{p.yoksa ?? '-'}</span> : <span className={p.n === 0 ? 'nakit-sifir' : undefined}>{formatMoney(p.n)}</span>)

export const SecimKutusu = (p: { ad: string; /** Ad kutunun yanında yazar */ gorunur?: boolean; durum: 'bos' | 'kismen' | 'hepsi'; kapali?: boolean; neden?: string; onSec: (evet: boolean) => void }) => (
  <label className="nakit-kutu" title={p.kapali ? p.neden : undefined}>
    <input
      type="checkbox"
      aria-label={p.gorunur ? undefined : p.ad}
      checked={p.durum === 'hepsi'}
      ref={(e) => {
        if (e) e.indeterminate = p.durum === 'kismen'
      }}
      disabled={p.kapali}
      onChange={(e) => p.onSec(e.target.checked)}
    />
    {p.gorunur ? <span>{p.ad}</span> : null}
  </label>
)

/** Form penceresi: Escape kapatır, kapanınca odak açan düğmeye döner, işlem sürerken kapanmaz. */
export function NakitPencere(props: { baslik: string; dugme: string; surerken: string; mesgul: boolean; kapali: boolean; tehlikeli?: boolean; genis?: boolean; hata: string; onKapat: () => void; onGonder: () => void; children: ReactNode }) {
  const { mesgul, kapali } = props
  const [acan] = useState(() => document.activeElement)
  const kapat = () => {
    if (mesgul) return
    props.onKapat()
    if (acan instanceof HTMLElement) acan.focus()
  }
  return (
    <Modal title={props.baslik} open onClose={kapat} size={props.genis ? 'large' : 'default'}>
      <form
        noValidate
        onKeyDown={(e) => {
          if (e.key === 'Escape') kapat()
        }}
        onSubmit={(e) => {
          e.preventDefault()
          if (!mesgul && !kapali) props.onGonder()
        }}
      >
        {props.children}
        {props.hata ? <Hata mesaj={props.hata} /> : null}
        <div className="netsis-dugmeler">
          <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={kapat}>Vazgeç</button>
          <button className={`btn ${props.tehlikeli ? 'btn-danger' : 'btn-primary'}`} type="submit" disabled={mesgul || kapali}>{mesgul ? props.surerken : props.dugme}</button>
        </div>
      </form>
    </Modal>
  )
}
