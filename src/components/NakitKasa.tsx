import { Fragment, useMemo, useState } from 'react'
import { baslangicYaz, kasaGetir, type KasaGunu, type NakitBaslangici } from '../data/nakit'
import { depotLabel } from '../domain/depo'
import { formatDateTr, formatMoney } from '../domain/format'
import { bugun, farkAciklamasi, hareketliMi, netsisAcilisi, tutarCoz, tutarMetni, type Aralik } from '../domain/nakit'
import { uzunTarih } from '../domain/raporMetni'
import { Hata, NakitPencere, Tutar } from './NakitParcalari'
import { hataMetni, useNakitVerisi } from './NakitVeri'

const ALINAMADI = 'alınamadı'
const gunAdi = (d: string) => new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))

/** İki kasa gibi: depodaki nakit ile Netsis kasa bakiyesi her gün eşit olmalı. Netsis'ten yalnızca okunur. */
export function NakitKasa(props: { yazabilir: boolean; aralik: Aralik; surum: number; onDegisti: (mesaj: string) => void }) {
  const { veri, hata, yukleniyor, yenidenDene } = useNakitVerisi(kasaGetir, props.aralik, props.surum)
  const [acik, setAcik] = useState('')
  const [duzenle, setDuzenle] = useState(false)
  const gunler = useMemo(() => [...(veri?.gunler ?? [])].reverse(), [veri])
  if (!veri) return hata ? <Hata mesaj={hata} onDene={yenidenDene} /> : <p className="netsis-bos">Netsis kasası okunuyor…</p>

  const { netsis, baslangic } = veri
  const son = gunler[0]
  const baslangicDugmesi = baslangic ? 'Değiştir' : 'Başlangıç gir'
  return (
    <>
      {hata ? <Hata mesaj={hata} onDene={yenidenDene} /> : null}
      <section className="nakit-kasa-ust">
        <div>
          <h2>{depotLabel(veri.depo)} deposu ve Netsis kasası</h2>
          <p className="netsis-alt">Şirket: {veri.sirket || '-'}. Kasa: {[veri.kasa, netsis.durum === 'tamam' ? netsis.kasaAdi : ''].filter(Boolean).join(' ') || '-'}</p>
          {netsis.durum === 'tamam' && netsis.devirTutari !== 0 ? <p className="netsis-alt">Netsis bakiyesine kasa kartındaki {netsis.devirTarihi ? `${formatDateTr(netsis.devirTarihi)} tarihli ` : ''}{formatMoney(netsis.devirTutari)} devir dahildir.</p> : null}
        </div>
        {son ? (
          <div>
            <p className="netsis-alt">{uzunTarih(son.tarih)}, gün sonu</p>
            <dl className="netsis-rakamlar">
              <div><dt>Depodaki nakit</dt><dd><Tutar n={son.depodaki} /></dd></div>
              <div><dt>Netsis kasa bakiyesi</dt><dd><Tutar n={son.netsisBakiye} yoksa={ALINAMADI} /></dd></div>
              <div><dt>{son.fark === null || esitMi(son.fark) ? 'Sonuç' : 'Eşit değil, fark'}</dt><dd><Fark gun={son} /></dd></div>
            </dl>
          </div>
        ) : null}
      </section>

      {netsis.durum === 'hata' ? <Hata mesaj={`Netsis kasası alınamadı: ${netsis.mesaj.replace(/\.$/, '')}. Aşağıda yalnızca depodaki nakit var.`} onDene={yenidenDene} /> : null}
      {netsis.durum === 'tamam' && netsis.digerHareket > 0 ? <p className="netsis-bildirim uyari">Netsis kasasında giriş ya da çıkış olarak işaretlenmemiş {netsis.digerHareket} kayıt var. Bakiyeye katılmadı.</p> : null}

      <div className={`nakit-baslangic ${baslangic ? '' : 'yok'}`}>
        <p>
          {baslangic ? <>Başlangıç: {formatDateTr(baslangic.tarih)} günü başında <strong>{formatMoney(baslangic.tutar)}</strong></> : 'Başlangıç girilmemiş: depo kasası sıfırdan, Netsis kasası kendi bakiyesinden başlıyor, bu yüzden eşit çıkmaz. İki kasayı aynı noktadan başlatmak için başlangıç girin.'}
        </p>
        {props.yazabilir ? <button className="btn btn-secondary" type="button" onClick={() => setDuzenle(true)}>{baslangicDugmesi}</button> : null}
      </div>

      <div className="netsis-kaydir" aria-busy={yukleniyor}>
        <table className="netsis-tablo tel-kart nakit-kasa">
          <thead>
            <tr>
              <th>Gün</th>
              <th className="td-num">Gelen nakit</th>
              <th className="td-num">Bankaya yatan</th>
              <th className="td-num">Loomis'e giden</th>
              <th className="td-num">Depodaki nakit</th>
              <th className="td-num">Netsis giriş</th>
              <th className="td-num">Netsis çıkış</th>
              <th className="td-num">Netsis kasa bakiyesi</th>
              <th className="td-num">Fark</th>
            </tr>
          </thead>
          <tbody>
            {gunler.map((g) => {
              const hucre = (ad: string, n: number | null, yoksa?: string) => <td className={`td-num ${n === 0 ? 'k-gizli' : ''}`} data-ad={ad}><Tutar n={n} yoksa={yoksa} /></td>
              return (
                <Fragment key={g.tarih}>
                  <tr className={hareketliMi(g) ? undefined : 'nakit-sakin'}>
                    <td className="k-ad">
                      <button className="netsis-baglanti nakit-ac" type="button" aria-expanded={acik === g.tarih} aria-label={`${formatDateTr(g.tarih)} farkının nedeni`} onClick={() => setAcik(acik === g.tarih ? '' : g.tarih)}>{formatDateTr(g.tarih)} <span>{gunAdi(g.tarih)}</span></button>
                    </td>
                    {hucre('Gelen nakit', g.nakit)}
                    {hucre('Bankaya yatan', g.banka)}
                    {hucre("Loomis'e giden", g.loomis)}
                    <td className="td-num nakit-bakiye" data-ad="Depodaki nakit"><Tutar n={g.depodaki} /></td>
                    {hucre('Netsis giriş', g.netsisGiris, ALINAMADI)}
                    {hucre('Netsis çıkış', g.netsisCikis, ALINAMADI)}
                    <td className="td-num nakit-bakiye" data-ad="Netsis kasa bakiyesi"><Tutar n={g.netsisBakiye} yoksa={ALINAMADI} /></td>
                    <td className="td-num nakit-bakiye" data-ad="Fark"><Fark gun={g} /></td>
                  </tr>
                  {acik === g.tarih ? (
                    <tr className="nakit-ayrinti">
                      <td colSpan={9}><ul>{farkAciklamasi(g, baslangic?.tarih ?? '').cumleler.map((c) => <li key={c}>{c}</li>)}</ul></td>
                    </tr>
                  ) : null}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="netsis-alt nakit-dipnot">İki kasa her gün sonunda eşit olmalı. Fark = Netsis kasa bakiyesi − depodaki nakit; nedenini görmek için güne basın.</p>

      {duzenle ? (
        <Baslangic
          depo={veri.depo}
          baslangic={baslangic}
          ilkGun={props.aralik.bas}
          gunler={veri.gunler}
          dugme={baslangicDugmesi}
          onKapat={() => setDuzenle(false)}
          onYazildi={(mesaj) => {
            setDuzenle(false)
            props.onDegisti(mesaj)
          }}
        />
      ) : null}
    </>
  )
}

const esitMi = (fark: number) => Math.abs(fark) < 0.005

function Fark({ gun: g }: { gun: KasaGunu }) {
  // Başlangıçtan önceki günde Netsis okunmuş olsa da fark yoktur; okunamadıysa "alınamadı" denir.
  if (g.fark === null) return <Tutar n={null} yoksa={g.netsisBakiye === null ? ALINAMADI : '-'} />
  return <span className={`nakit-fark ${esitMi(g.fark) ? 'tamam' : 'sorun'}`}>{esitMi(g.fark) ? 'Eşit' : formatMoney(g.fark)}</span>
}

function Baslangic(props: { depo: string; baslangic: NakitBaslangici | null; ilkGun: string; gunler: KasaGunu[]; dugme: string; onKapat: () => void; onYazildi: (mesaj: string) => void }) {
  const { baslangic } = props
  const [tarih, setTarih] = useState(baslangic?.tarih ?? props.ilkGun)
  const [metin, setMetin] = useState(baslangic ? tutarMetni(baslangic.tutar) : '')
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')
  const tutar = tutarCoz(metin)
  const acilis = netsisAcilisi(props.gunler, tarih)
  const tarihHatasi = !tarih ? 'Tarihi seçin.' : tarih > bugun() ? 'Başlangıç ileri bir gün olamaz.' : ''
  const kaydet = async () => {
    if (tutar === null) return
    setMesgul(true)
    setHata('')
    try {
      await baslangicYaz({ depo: props.depo, tarih, tutar })
      props.onYazildi(`${depotLabel(props.depo)} başlangıcı ${baslangic ? 'değiştirildi' : 'girildi'}: ${formatDateTr(tarih)} günü başında ${formatMoney(tutar)}.`)
    } catch (e) {
      setHata(hataMetni(e))
      setMesgul(false)
    }
  }
  return (
    <NakitPencere baslik={`${depotLabel(props.depo)}: ${baslangic ? 'başlangıcı değiştir' : 'başlangıç gir'}`} dugme={props.dugme} surerken="Kaydediliyor…" mesgul={mesgul} kapali={tutar === null || !!tarihHatasi} hata={hata} onKapat={props.onKapat} onGonder={() => void kaydet()}>
      <p className="netsis-ozet">O günün başında depoda bulunan nakit. Önceki günler hesaba katılmaz.</p>
      <div className="netsis-form">
        <div className="netsis-alan">
          <label htmlFor="baslangicTarih">Gün</label>
          <input id="baslangicTarih" type="date" autoFocus value={tarih} max={bugun()} disabled={mesgul} aria-invalid={!!tarihHatasi} onChange={(e) => setTarih(e.target.value)} />
          {tarihHatasi ? <div className="field-error" role="alert">{tarihHatasi}</div> : null}
        </div>
        <div className="netsis-alan">
          <label htmlFor="baslangicTutar">Tutar (TL)</label>
          <input id="baslangicTutar" inputMode="decimal" autoComplete="off" placeholder="0,00" value={metin} disabled={mesgul} aria-invalid={metin !== '' && tutar === null} aria-describedby="baslangicOkunan" onChange={(e) => setMetin(e.target.value)} />
          <div className={metin && tutar === null ? 'field-error' : 'netsis-alt'} id="baslangicOkunan">{!metin ? 'Depoda para yoksa 0 yazın.' : tutar === null ? 'Tutar anlaşılmadı. Örnek: 12.500,00' : formatMoney(tutar)}</div>
        </div>
      </div>
      {acilis !== null && acilis >= 0 ? (
        <p className="nakit-acilis">
          Netsis kasası bu güne <strong>{formatMoney(acilis)}</strong> ile başlıyor (devir dahil). <button className="netsis-baglanti" type="button" disabled={mesgul} onClick={() => setMetin(tutarMetni(acilis))}>Bu tutarı yaz</button>
          <span>Depoda o sabah bu kadar para varsa kullanın. Saydığınız tutar başkaysa onu yazın; fark o zaman görünür.</span>
        </p>
      ) : null}
      {baslangic ? <p className="netsis-alt">Son giren: {baslangic.giren}</p> : null}
    </NakitPencere>
  )
}
