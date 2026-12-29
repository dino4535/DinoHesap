import { useState } from 'react'
import { loomisGonder, type NakitSatiri } from '../data/nakit'
import { depotLabel } from '../domain/depo'
import { formatDateTr, formatMoney } from '../domain/format'
import { bugun, gonderimHatasi, gonderimOzeti, secimDeposu, yeniGonderim } from '../domain/nakit'
import { NakitPencere } from './NakitParcalari'
import { hataMetni } from './NakitVeri'

export function NakitGonder(props: { satirlar: NakitSatiri[]; onKapat: (yenile: boolean) => void; onGonderildi: (mesaj: string) => void }) {
  const { satirlar } = props
  const [tarih, setTarih] = useState(() => bugun())
  const [fisNo, setFisNo] = useState('')
  const [aciklama, setAciklama] = useState('')
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')
  const ozet = gonderimOzeti(satirlar)
  const tarihHatasi = gonderimHatasi(tarih, ozet.sonGun, bugun())

  const gonder = async () => {
    setMesgul(true)
    setHata('')
    try {
      const r = await loomisGonder(yeniGonderim(satirlar, { tarih, fisNo, aciklama }))
      props.onGonderildi(`Loomis'e gönderildi: ${ozet.hesap} hesap, ${formatMoney(r.toplam)}. Teslim formunu Loomis gönderimleri sekmesinden yazdırabilirsiniz.`)
    } catch (e) {
      setHata(hataMetni(e))
      setMesgul(false)
    }
  }

  return (
    <NakitPencere baslik="Loomis'e gönder" dugme="Loomis'e gönder" surerken="Gönderiliyor…" genis mesgul={mesgul} kapali={!!tarihHatasi} hata={hata} onKapat={() => props.onKapat(hata !== '')} onGonder={() => void gonder()}>
      <dl className="netsis-rakamlar">
        <div><dt>Toplam</dt><dd>{formatMoney(ozet.toplam)}</dd></div>
        <div><dt>Hesap</dt><dd>{ozet.hesap}</dd></div>
        <div><dt>Gün</dt><dd>{ozet.gun}</dd></div>
        <div><dt>Depo</dt><dd>{depotLabel(secimDeposu(satirlar))}</dd></div>
      </dl>
      <div className="netsis-form">
        <div className="netsis-alan">
          <label htmlFor="gonderimTarih">Gönderim tarihi</label>
          <input id="gonderimTarih" type="date" autoFocus value={tarih} min={ozet.sonGun} max={bugun()} disabled={mesgul} aria-invalid={!!tarihHatasi} aria-describedby={tarihHatasi ? 'gonderimTarihHata' : undefined} onChange={(e) => setTarih(e.target.value)} />
          {tarihHatasi ? <div className="field-error" id="gonderimTarihHata" role="alert">{tarihHatasi}</div> : null}
        </div>
        <div className="netsis-alan">
          <label htmlFor="gonderimFis">Loomis fiş no (isteğe bağlı)</label>
          <input id="gonderimFis" maxLength={50} autoComplete="off" value={fisNo} disabled={mesgul} onChange={(e) => setFisNo(e.target.value)} />
        </div>
        <div className="netsis-alan nakit-tam">
          <label htmlFor="gonderimNot">Not (isteğe bağlı)</label>
          <input id="gonderimNot" maxLength={200} autoComplete="off" value={aciklama} disabled={mesgul} onChange={(e) => setAciklama(e.target.value)} />
        </div>
      </div>
      <div className="netsis-satirlar nakit-gidenler" role="group" aria-label="Gönderilecek nakitler" tabIndex={0}>
        <table className="netsis-tablo tel-kart">
          <thead><tr><th>Pozisyon</th><th>Temsilci</th><th>Gün</th><th className="td-num">Nakit</th></tr></thead>
          <tbody>
            {satirlar.map((s) => (
              <tr key={`${s.tarih}|${s.pozisyon}`}>
                <td className="k-ad">{s.pozisyon}</td>
                <td data-ad="Temsilci">{s.temsilci || '-'}</td>
                <td data-ad="Gün">{formatDateTr(s.tarih)}</td>
                <td className="td-num k-tutar">{formatMoney(s.nakit ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="netsis-alt">Bu para Netsis kasasından kendiliğinden çıkmaz; kasa çıkışını Netsis'e ayrıca girin.</p>
    </NakitPencere>
  )
}
