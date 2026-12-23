import { useState } from 'react'
import type { MutabakatRecord } from '../data/api'
import { formatDateTimeTr } from '../domain/format'

/** Özet adımındaki kapatma düğmeleri: temsilci onaya gönderir, muhasebe onaylar ya da nedeniyle geri gönderir. */
export function OnayAdimi(props: {
  kayit: MutabakatRecord | null
  temsilci: boolean
  onaylayabilir: boolean
  farkUygun: boolean
  hazir: boolean
  onKaydet: () => Promise<unknown>
  onOnayaGonder: () => Promise<unknown>
  onGeriCek: () => Promise<unknown>
  onKapat: () => Promise<unknown>
  onGeriGonder: (neden: string) => Promise<unknown>
}) {
  const { kayit: k, temsilci, onaylayabilir, farkUygun, hazir } = props
  const [mesgul, setMesgul] = useState(false)
  const [geri, setGeri] = useState<string | null>(null)
  const calistir = (is: () => Promise<unknown>) => async () => {
    setMesgul(true)
    await is().catch(() => undefined)
    setMesgul(false)
  }
  const kapali = k?.status === 'COMPLETED'
  const onayda = !kapali && !!k?.onay

  if (kapali) return null
  if (temsilci)
    return (
      <div className="onay-adimi">
        {k?.geri ? (
          <div className="netsis-bildirim sorun" role="alert"><strong>{k.geri.kim} hesabı geri gönderdi:</strong> {k.geri.neden}</div>
        ) : null}
        {onayda ? (
          <>
            <div className="netsis-bildirim uyari" role="status">Hesabınız {formatDateTimeTr(k!.onay!.zaman)} tarihinde onaya gönderildi. Muhasebe onaylayınca kapanır. Değiştirmeniz gerekirse geri çekin.</div>
            <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={calistir(props.onGeriCek)}>Geri çek ve düzenle</button>
          </>
        ) : (
          <>
            <div className="onay-dugmeler">
              <button className="btn btn-secondary" type="button" disabled={mesgul || !hazir} onClick={calistir(props.onKaydet)}>Taslak olarak kaydet</button>
              <button className="btn btn-primary" type="button" disabled={mesgul || !hazir || !farkUygun} onClick={calistir(props.onOnayaGonder)}>{mesgul ? 'Gönderiliyor…' : 'Kaydet ve onaya gönder'}</button>
            </div>
            <p className="netsis-alt">{farkUygun ? 'Muhasebe onayladıktan sonra hesabınız kapanır.' : 'Onaya göndermek için fark kapanmalı: eksik girişi tamamlayın ya da Düzeltmeler adımında nedenini ekleyin.'}</p>
          </>
        )}
      </div>
    )

  return (
    <div className="onay-adimi">
      {onayda ? (
        <div className="netsis-bildirim uyari" role="status">
          <strong>Onay bekliyor.</strong> {k!.onay!.isteyen} bu hesabı {formatDateTimeTr(k!.onay!.zaman)} tarihinde gönderdi. {onaylayabilir ? 'Girişleri, düzeltmeleri ve ödeme tipi değişikliklerini inceleyin.' : 'Yalnızca Admin ya da Planlama/Muhasebe onaylayabilir.'}
        </div>
      ) : null}
      {k?.geri ? <div className="netsis-bildirim uyari">{k.geri.kim} hesabı temsilciye geri gönderdi: {k.geri.neden}</div> : null}
      <div className="onay-dugmeler">
        <button className={`btn ${onayda ? 'btn-secondary' : 'btn-primary'}`} type="button" disabled={mesgul || !hazir} onClick={calistir(props.onKaydet)}>{onayda ? 'Düzeltip kaydet' : 'Kaydet'}</button>
        {onayda && onaylayabilir && geri === null ? <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={() => setGeri('')}>Geri gönder</button> : null}
        <button className={`btn ${onayda ? 'btn-primary' : 'btn-secondary'}`} type="button" disabled={mesgul || !k || !farkUygun || (onayda && !onaylayabilir)} onClick={calistir(props.onKapat)}>{onayda ? 'Onayla ve kapat' : 'Mutabakatı Tamamla'}</button>
      </div>
      {geri !== null && onayda ? (
        <div className="onay-geri">
          <label htmlFor="geriNeden">Temsilci neyi düzeltsin?</label>
          <textarea id="geriNeden" rows={2} maxLength={400} value={geri} autoFocus onChange={(e) => setGeri(e.target.value)} />
          <div className="onay-dugmeler">
            <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={() => setGeri(null)}>Vazgeç</button>
            <button className="btn btn-primary" type="button" disabled={mesgul || geri.trim().length < 5} onClick={calistir(async () => {
              await props.onGeriGonder(geri.trim())
              setGeri(null)
            })}>Temsilciye geri gönder</button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
