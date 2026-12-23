import { useState } from 'react'
import type { GunDurumu, PozisyonDurumu } from '../data/netsis'
import { formatMoney } from '../domain/format'
import { TUR_ADI, aktarimOzeti, belgeDokumu, kesinlesmeli } from '../domain/netsisDurum'
import { Modal } from './Modal'

const hataMetni = (e: unknown) => (e instanceof Error ? e.message : 'Beklenmeyen hata')

/** Aktarımdan önceki son onay: ne yazılacağını türlere göre gösterir. */
export function AktarOnayi(props: { gun: GunDurumu; secilenler: PozisyonDurumu[]; onKapat: () => void; onAktar: (uyarililar: boolean, sirketOnayi: string) => Promise<void> }) {
  const { gun, secilenler } = props
  const o = aktarimOzeti(secilenler)
  const [uyarililar, setUyarililar] = useState(false)
  const [sirket, setSirket] = useState('')
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')
  const yazilacak = o.hazir + (uyarililar ? o.uyari : 0)
  const kesinlesecek = secilenler.filter(kesinlesmeli)
  return (
    <Modal title={`${gun.sirket} şirketine aktar`} open onClose={() => !mesgul && props.onKapat()}>
      {gun.canli ? <div className="netsis-canli">Bu canlı şirket. Belgeler gerçek muhasebeye yazılır.</div> : null}
      <table className="netsis-onay-tablo">
        <thead>
          <tr>
            <th>Yazılacak</th>
            <th className="td-num">Adet</th>
            <th className="td-num">Tutar</th>
          </tr>
        </thead>
        <tbody>
          {belgeDokumu(secilenler).satirlar.map(({ tur, gruplar: g }) => {
            const adet = g.yazilacak.adet + (uyarililar ? g.uyari.adet : 0)
            return (
              <tr key={tur} className={adet ? '' : 'bos'}>
                <td>{TUR_ADI[tur]}</td>
                <td className="td-num">{adet}</td>
                <td className="td-num">{formatMoney(g.yazilacak.tutar + (uyarililar ? g.uyari.tutar : 0))}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <dl className="netsis-onay">
        <dt>Pozisyon</dt>
        <dd>{secilenler.length > 8 ? `${secilenler.length} pozisyon` : secilenler.map((p) => p.kod).join(', ')}</dd>
        <dt>{o.hata > 0 || (o.uyari > 0 && !uyarililar) ? 'Hepsi yazılsa kasadaki net artış' : 'Kasadaki net artış'}</dt>
        <dd>{formatMoney(o.kasaNet)}</dd>
      </dl>
      {o.uyari > 0 ? (
        <label className="netsis-onay-kutu">
          <input type="checkbox" checked={uyarililar} onChange={(e) => setUyarililar(e.target.checked)} />
          <span>
            {o.uyari} uyarılı belgeyi de yaz
            <span className="netsis-alt">Nedenlerini Belgeler listesinde gördüyseniz işaretleyin. İşaretlemezseniz bekler, sonra ayrıca aktarabilirsiniz.</span>
          </span>
        </label>
      ) : null}
      {kesinlesecek.length > 0 ? <p className="netsis-alt">Önceki aktarımı kesinleşmemiş pozisyon: {kesinlesecek.map((p) => p.kod).join(', ')}. Yazılmış belgeler Netsis'te aranır, ikinci kez yazılmaz.</p> : null}
      {o.hata > 0 ? <div className="netsis-bildirim uyari">{o.hata} belge sorunlu olduğu için yazılmayacak, diğerleri yazılır.</div> : null}
      {gun.canli ? (
        <div className="netsis-onay-sirket">
          <label htmlFor="canliOnay">Onaylamak için şirket adını yazın: {gun.sirket}</label>
          <input id="canliOnay" value={sirket} onChange={(e) => setSirket(e.target.value)} autoComplete="off" />
        </div>
      ) : null}
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      <div className="netsis-dugmeler">
        <button className="btn btn-secondary" type="button" onClick={props.onKapat} disabled={mesgul}>
          Vazgeç
        </button>
        <button
          className="btn btn-primary"
          type="button"
          disabled={mesgul || (yazilacak === 0 && kesinlesecek.length === 0) || (gun.canli && sirket.trim() !== gun.sirket)}
          onClick={async () => {
            setMesgul(true)
            setHata('')
            try {
              await props.onAktar(uyarililar, sirket.trim())
            } catch (e) {
              setHata(hataMetni(e))
              setMesgul(false)
            }
          }}
        >
          {mesgul ? 'Başlatılıyor…' : yazilacak === 0 ? 'Belgeleri kesinleştir' : `${yazilacak} belgeyi aktar`}
        </button>
      </div>
    </Modal>
  )
}
