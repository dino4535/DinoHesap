import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { LoomisGonderimi } from '../data/nakit'
import { depotLabel } from '../domain/depo'
import { formatDateTimeTr, formatDateTr, formatMoney } from '../domain/format'
import { KUPURLER, formAdi, loomisDokumu, tutarYazisi } from '../domain/loomisDokum'
import { adet, uzunTarih } from '../domain/raporMetni'
import { RaporPenceresi } from './RaporParcalari'

const FIRMA = 'dinohesap.firma'
const ikiOndalik = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Bozuk paranın adedi bilinmez, tutarı yazılır. */
const sayi = (kupur: number, n: number) => (!n ? '-' : kupur === 1 ? ikiOndalik(n) : adet(n))
const kupurAdi = (k: number) => (k === 1 ? 'Bozuk para' : `${k} TL`)
const Imza = (p: { baslik: string; kim: string }) => (
  <div>
    <h2>{p.baslik}</h2>
    <p>{p.kim}</p>
    <dl>
      <dt>Ad soyad</dt>
      <dd />
      <dt>Tarih, saat</dt>
      <dd />
      <dt>İmza</dt>
      <dd className="imza" />
    </dl>
  </div>
)

/** Loomis'e verilen nakdin banknot dökümlü teslim formu; ekranda önizlenir, buradan yazdırılır ya da PDF kaydedilir. */
export function LoomisFormu(props: { gonderim: LoomisGonderimi; onKapat: () => void }) {
  const g = props.gonderim
  const [firma, setFirma] = useState(() => localStorage.getItem(FIRMA) ?? '')
  const d = loomisDokumu(g)
  const gunler = [...new Set(g.satirlar.map((s) => s.tarih))].sort()

  return createPortal(
    <RaporPenceresi
      baslik={`${formatDateTr(g.tarih)} Loomis teslim formu`}
      dosyaAdi={formAdi(g)}
      altBilgi={`Nakit Teslim Formu no ${g.id}, ${depotLabel(g.depo)}, ${formatDateTr(g.tarih)}`}
      onKapat={props.onKapat}
      arac={
        <label className="loomis-firma-alani">
          Başlıktaki firma adı
          <input
            value={firma}
            maxLength={80}
            autoComplete="off"
            onChange={(e) => {
              setFirma(e.target.value)
              localStorage.setItem(FIRMA, e.target.value)
            }}
          />
        </label>
      }
    >
      {d.uyusmayan.length > 0 ? (
        <p className="loomis-uyari" role="status">
          Şu hesaplarda sayılan banknotlar gönderilen nakitle aynı değil:{' '}
          {d.uyusmayan.map((x) => `${x.pozisyon} (${formatDateTr(x.tarih)}, ${formatMoney(x.fark)})`).join('; ')}.
          Yazdırmadan önce kontrol edin.
        </p>
      ) : null}
      <article className="rapor dikey loomis-form">
        <header>
          <div>
            {firma.trim() ? <p className="loomis-firma">{firma.trim()}</p> : null}
            <h1>Nakit Teslim Formu</h1>
            <p>{depotLabel(g.depo)} deposundan Loomis'e</p>
            <p>{uzunTarih(g.tarih)}</p>
          </div>
          <dl>
            <dt>Form no</dt>
            <dd>{g.id}</dd>
            <dt>Loomis fiş no</dt>
            <dd>{g.fisNo || '-'}</dd>
            <dt>Hazırlayan</dt>
            <dd>{g.gonderen}</dd>
            <dt>Kayıt zamanı</dt>
            <dd>{formatDateTimeTr(g.zaman)}</dd>
          </dl>
        </header>

        <div className="loomis-ust">
          <section className="loomis-toplam">
            <h2>Teslim edilen tutar</h2>
            <strong>{formatMoney(g.toplam)}</strong>
            <p>{tutarYazisi(g.toplam)}</p>
            <dl>
              <dt>Banknot</dt>
              <dd>{adet(d.adet)} adet</dd>
              <dt>Hesap</dt>
              <dd>{g.satirlar.length}</dd>
              <dt>{gunler.length > 1 ? 'Nakdin günleri' : 'Nakdin günü'}</dt>
              <dd>
                {gunler.length > 1
                  ? `${formatDateTr(gunler[0])} - ${formatDateTr(gunler[gunler.length - 1])}`
                  : formatDateTr(gunler[0])}
              </dd>
              {g.aciklama ? (
                <>
                  <dt>Not</dt>
                  <dd>{g.aciklama}</dd>
                </>
              ) : null}
            </dl>
          </section>
          <section>
            <h2>Banknot dökümü</h2>
            <table className="loomis-banknot">
              <thead>
                <tr>
                  <th>Banknot</th>
                  <th>Adet</th>
                  <th>Tutar</th>
                </tr>
              </thead>
              <tbody>
                {d.kupurler.map((k) => (
                  <tr key={k.kupur} className={k.tutar === 0 ? 'bos' : undefined}>
                    <th scope="row">
                      <i className={`kupur-${k.kupur}`} />
                      {kupurAdi(k.kupur)}
                    </th>
                    <td>{k.adet ? adet(k.adet) : '-'}</td>
                    <td>{k.tutar ? formatMoney(k.tutar) : '-'}</td>
                  </tr>
                ))}
                {d.fark !== 0 ? (
                  <tr className="fark">
                    <th scope="row" colSpan={2}>
                      {d.fark > 0 ? 'Banknot dökümü olmayan' : 'Dökümde fazla görünen'}
                    </th>
                    <td>{formatMoney(d.fark)}</td>
                  </tr>
                ) : null}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Toplam</th>
                  <td>{adet(d.adet)}</td>
                  <td>{formatMoney(g.toplam)}</td>
                </tr>
              </tfoot>
            </table>
          </section>
        </div>

        {/* İmza her zaman tutarla aynı sayfada; uzun hesap listesi sonraki sayfaya taşar. */}
        <section className="loomis-imzalar">
          <Imza baslik="Teslim eden" kim={firma.trim() || `${depotLabel(g.depo)} deposu`} />
          <Imza baslik="Teslim alan" kim="Loomis görevlisi" />
        </section>

        <section>
          <h2>Hesaplara göre banknot adetleri</h2>
          <div className="rapor-tablo">
            <table className="loomis-hesaplar">
              <thead>
                <tr>
                  <th>Gün</th>
                  <th className="metin">Pozisyon</th>
                  <th className="metin">Temsilci</th>
                  {KUPURLER.map((k) => (
                    <th key={k}>{k === 1 ? 'Bozuk (TL)' : k}</th>
                  ))}
                  <th>Tutar</th>
                </tr>
              </thead>
              <tbody>
                {g.satirlar.map((s) => (
                  <tr key={`${s.tarih}|${s.pozisyon}`}>
                    <th scope="row">{formatDateTr(s.tarih)}</th>
                    <td className="metin kod">{s.pozisyon}</td>
                    <td className="metin">{s.temsilci || '-'}</td>
                    {s.kupurler ? (
                      KUPURLER.map((k) => <td key={k}>{sayi(k, s.kupurler?.[k] ?? 0)}</td>)
                    ) : (
                      <td className="yok" colSpan={KUPURLER.length}>
                        Banknot dökümü girilmemiş
                      </td>
                    )}
                    <td className="tutar">{formatMoney(s.tutar)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={3}>
                    {g.satirlar.length} hesap
                  </th>
                  {d.kupurler.map((k) => (
                    <td key={k.kupur}>{sayi(k.kupur, k.adet ?? k.tutar)}</td>
                  ))}
                  <td>{formatMoney(g.toplam)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </article>
    </RaporPenceresi>,
    document.body,
  )
}
