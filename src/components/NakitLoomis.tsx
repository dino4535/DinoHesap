import { Fragment, useCallback, useState } from 'react'
import { loomisGeriAl, loomisGetir, type LoomisGonderimi } from '../data/nakit'
import { depotLabel } from '../domain/depo'
import { formatDateTimeTr, formatDateTr, formatMoney } from '../domain/format'
import { depolaraAyir, loomisOzeti, type Aralik } from '../domain/nakit'
import { LoomisFormu } from './LoomisFormu'
import { Hata, NakitPencere } from './NakitParcalari'
import { hataMetni, useNakitVerisi } from './NakitVeri'
import { Rozet } from './NetsisBelgeler'

const EN_AZ_NEDEN = 5

/** Yapılan gönderimler. Geri alınan silinmez, soluk görünür ve toplama girmez. */
export function NakitLoomis(props: { yazabilir: boolean; aralik: Aralik; surum: number; onDegisti: (mesaj: string) => void; onYenile: () => void }) {
  const { veri, hata, yukleniyor, yenidenDene } = useNakitVerisi(loomisGetir, props.aralik, props.surum)
  const [acik, setAcik] = useState<number | null>(null)
  const [geri, setGeri] = useState<LoomisGonderimi | null>(null)
  const [form, setForm] = useState<LoomisGonderimi | null>(null)
  const formuKapat = useCallback(() => setForm(null), [])
  if (!veri) return hata ? <Hata mesaj={hata} onDene={yenidenDene} /> : <p className="netsis-bos">Yükleniyor…</p>

  return (
    <>
      {hata ? <Hata mesaj={hata} onDene={yenidenDene} /> : null}
      {veri.length === 0 ? (
        <p className="netsis-bos">Bu tarihlerde Loomis'e gönderim yok. Göndermek için Günlük nakit sekmesinden seçin.</p>
      ) : (
        <>
          <div className="nakit-toplu nakit-depo-toplam">
            {/* Her şube Loomis'e kendi nakdini gönderir; toplamlar birleştirilmez. */}
            {depolaraAyir(veri).map((d) => {
              const ozet = loomisOzeti(d.kayitlar)
              return <p key={d.depo}>{depotLabel(d.depo)}: <strong>{ozet.adet} gönderim, {formatMoney(ozet.toplam)}</strong>{ozet.geriAlinan > 0 ? `. Geri alınan ${ozet.geriAlinan} gönderim toplama girmez.` : ''}</p>
            })}
          </div>
          <div className="netsis-kaydir" aria-busy={yukleniyor}>
            <table className="netsis-tablo tel-kart nakit-loomis">
              <thead>
                <tr><th>Gönderim tarihi</th><th>Depo</th><th>Fiş no</th><th className="td-num">Hesap</th><th className="td-num">Toplam</th><th>Gönderen</th><th><span className="netsis-gizli">İşlem</span></th></tr>
              </thead>
              <tbody>
                {veri.map((g) => (
                  <Fragment key={g.id}>
                    <tr className={g.iptal ? 'nakit-geri' : undefined}>
                      <td className="k-ad">
                        <button className="netsis-baglanti nakit-ac" type="button" aria-expanded={acik === g.id} aria-label={`${formatDateTr(g.tarih)} gönderiminin hesapları`} onClick={() => setAcik(acik === g.id ? null : g.id)}>{formatDateTr(g.tarih)}</button>
                      </td>
                      <td data-ad="Depo">{depotLabel(g.depo)}</td>
                      <td data-ad="Fiş no">{g.fisNo || '-'}</td>
                      <td className="td-num" data-ad="Hesap">{g.satirlar.length}</td>
                      <td className="td-num k-tutar">{formatMoney(g.toplam)}</td>
                      <td data-ad="Gönderen">{g.gonderen}<span className="nakit-zaman">{formatDateTimeTr(g.zaman)}</span></td>
                      <td className={g.iptal ? 'nakit-geri-bilgi' : 'netsis-islem k-islem'}>
                        {g.iptal ? (
                          <>
                            <Rozet tur="bekliyor" metin="Geri alındı" />
                            <div className="netsis-alt">{g.iptal.eden}, {formatDateTimeTr(g.iptal.zaman)}</div>
                            <div className="netsis-alt">Neden: {g.iptal.neden}</div>
                          </>
                        ) : (
                          <>
                            <button className="btn btn-secondary" type="button" disabled={yukleniyor} onClick={() => setForm(g)}>Yazdır / PDF</button>
                            {props.yazabilir ? <button className="btn btn-secondary" type="button" disabled={yukleniyor} onClick={() => setGeri(g)}>Gönderimi geri al</button> : null}
                          </>
                        )}
                      </td>
                    </tr>
                    {acik === g.id ? (
                      <tr className="nakit-ayrinti">
                        <td colSpan={7}>
                          {g.aciklama ? <p>Not: {g.aciklama}</p> : null}
                          <ul className="nakit-hesaplar">
                            {g.satirlar.map((s) => (
                              <li key={`${s.tarih}|${s.pozisyon}`}><span>{formatDateTr(s.tarih)}</span><strong>{s.pozisyon}</strong><span>{s.temsilci || '-'}</span><b>{formatMoney(s.tutar)}</b></li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {form ? <LoomisFormu gonderim={form} onKapat={formuKapat} /> : null}
      {geri ? (
        <GeriAl
          gonderim={geri}
          onKapat={(yenile) => {
            setGeri(null)
            if (yenile) props.onYenile()
          }}
          onAlindi={(mesaj) => {
            setGeri(null)
            props.onDegisti(mesaj)
          }}
        />
      ) : null}
    </>
  )
}

function GeriAl(props: { gonderim: LoomisGonderimi; onKapat: (yenile: boolean) => void; onAlindi: (mesaj: string) => void }) {
  const g = props.gonderim
  const [neden, setNeden] = useState('')
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')
  const geriAl = async () => {
    setMesgul(true)
    setHata('')
    try {
      await loomisGeriAl(g.id, neden.trim())
      props.onAlindi(`Gönderim geri alındı: ${g.satirlar.length} hesap, ${formatMoney(g.toplam)} yeniden depoda.`)
    } catch (e) {
      setHata(hataMetni(e))
      setMesgul(false)
    }
  }
  return (
    <NakitPencere baslik="Gönderimi geri al" dugme="Gönderimi geri al" surerken="Geri alınıyor…" tehlikeli mesgul={mesgul} kapali={neden.trim().length < EN_AZ_NEDEN} hata={hata} onKapat={() => props.onKapat(hata !== '')} onGonder={() => void geriAl()}>
      <p className="netsis-ozet">
        {depotLabel(g.depo)} deposunun {formatDateTr(g.tarih)} tarihli <strong>{formatMoney(g.toplam)}</strong> gönderimi geri alınacak. {g.satirlar.length} hesabın nakdi yeniden depoda görünür. Bu gönderimin kasa çıkışını Netsis'e girdiyseniz onu da silin.
      </p>
      <div className="netsis-alan">
        <label htmlFor="geriAlNeden">Neden geri alıyorsunuz?</label>
        <input id="geriAlNeden" autoFocus autoComplete="off" maxLength={400} value={neden} disabled={mesgul} aria-describedby="geriAlKural" onChange={(e) => setNeden(e.target.value)} />
        <div className="netsis-alt" id="geriAlKural">En az {EN_AZ_NEDEN} karakter yazın.</div>
      </div>
    </NakitPencere>
  )
}
