import { useMemo, useState } from 'react'
import { nakitGetir, type NakitSatiri } from '../data/nakit'
import { depotLabel } from '../domain/depo'
import { formatDateTr, formatMoney } from '../domain/format'
import { depolaraAyir, durumSayilari, gecerliSecim, gonderimOzeti, gunlereAyir, nakitDurumu, nakitSuz, nakitToplami, satirAnahtari, secimDeposu, secimiDegistir, topluSecim, type Aralik, type NakitSuzgeci } from '../domain/nakit'
import { uzunTarih } from '../domain/raporMetni'
import { NakitGonder } from './NakitGonder'
import { Hata, SecimKutusu, Tutar } from './NakitParcalari'
import { useNakitVerisi } from './NakitVeri'
import { Rozet } from './NetsisBelgeler'

const SUZGECLER: Array<[NakitSuzgeci, string]> = [['hepsi', 'Hepsi'], ['depoda', 'Depoda'], ['gonderilen', 'Gönderilen'], ['kapanmayan', 'Kapanmayan']]
const GUN_SINIRI = 31
const SUTUN = 6
const BOS: ReadonlySet<string> = new Set()
const COK_DEPO = 'Birden çok depo var. Önce depo seçin ya da o depodan bir satır işaretleyin.'

/** Gün gün, pozisyon pozisyon nakit. Depoda olanlar seçilip Loomis'e gönderilir. */
export function NakitGunleri(props: { yazabilir: boolean; aralik: Aralik; surum: number; onDegisti: (mesaj: string) => void; onYenile: () => void }) {
  const { kapsam, veri, hata, yukleniyor, yenidenDene } = useNakitVerisi(nakitGetir, props.aralik, props.surum)
  const [suzgec, setSuzgec] = useState<NakitSuzgeci>('hepsi')
  const [ara, setAra] = useState('')
  const [sinir, setSinir] = useState(GUN_SINIRI)
  const [secim, setSecim] = useState({ kapsam, anahtarlar: BOS })
  const [gonderilecek, setGonderilecek] = useState<NakitSatiri[] | null>(null)

  // Tarih ya da depo değişince seçim düşer; eski aralığa dönünce de geri gelmez.
  if (secim.kapsam !== kapsam) setSecim({ kapsam, anahtarlar: BOS })
  const secili = secim.anahtarlar
  const satirlar = useMemo(() => veri ?? [], [veri])
  const gorunen = useMemo(() => nakitSuz(satirlar, suzgec, ara), [satirlar, suzgec, ara])
  const gunler = useMemo(() => gunlereAyir(gorunen), [gorunen])
  const gunToplami = useMemo(() => new Map(gunlereAyir(satirlar).map((g) => [g.anahtar, nakitToplami(g.satirlar)])), [satirlar])
  const sayilar = useMemo(() => durumSayilari(satirlar, ara), [satirlar, ara])
  const secilenler = useMemo(() => gecerliSecim(satirlar, secili), [satirlar, secili])

  if (!veri) return hata ? <Hata mesaj={hata} onDene={yenidenDene} /> : <p className="netsis-bos">Yükleniyor…</p>
  if (satirlar.length === 0)
    return (
      <>
        {hata ? <Hata mesaj={hata} onDene={yenidenDene} /> : null}
        <p className="netsis-bos">Bu tarihlerde hesap yok. Tarihleri ya da depoyu değiştirin.</p>
      </>
    )

  const butunDepolar = !props.aralik.depo
  const depo = secimDeposu(secilenler)
  const ozet = gonderimOzeti(secilenler)
  const gorunmeyen = secilenler.length - gecerliSecim(gorunen, secili).length
  const sec = (l: NakitSatiri[], evet: boolean) => setSecim({ kapsam, anahtarlar: secimiDegistir(secili, l, evet) })
  const seciliDegil = () => setSecim({ kapsam, anahtarlar: BOS })
  const tumu = topluSecim(gorunen, secili, depo)
  const suzgecle = (is: () => void) => {
    is()
    setSinir(GUN_SINIRI)
  }

  return (
    <>
      {hata ? <Hata mesaj={hata} onDene={yenidenDene} /> : null}
      <div className="netsis-suzgec">
        <div className="netsis-secenekler" role="group" aria-label="Nakit durumu">
          {SUZGECLER.map(([k, ad]) => (
            <button key={k} type="button" aria-pressed={suzgec === k} onClick={() => suzgecle(() => setSuzgec(k))}>{ad} <span>{sayilar[k]}</span></button>
          ))}
        </div>
        <input type="search" aria-label="Pozisyon ya da temsilci ara" placeholder="Pozisyon ya da temsilci ara" value={ara} onChange={(e) => suzgecle(() => setAra(e.target.value))} />
      </div>

      <div className="nakit-toplu">
        {props.yazabilir ? (
          <SecimKutusu
            ad={tumu.satirlar.length > 0 ? `Tümünü seç (${tumu.satirlar.length})` : 'Tümünü seç'}
            gorunur
            durum={tumu.durum}
            kapali={tumu.satirlar.length === 0}
            neden={tumu.cokDepo ? COK_DEPO : 'Listede depoda nakit yok.'}
            onSec={(evet) => sec(tumu.satirlar, evet)}
          />
        ) : null}
        <div className="nakit-depo-toplam">
          {/* Şubelerin parası ayrıdır, tek toplamda birleştirilmez. */}
          {depolaraAyir(gorunen).map((d) => {
            const t = nakitToplami(d.kayitlar)
            return <p key={d.depo}>{butunDepolar ? `${depotLabel(d.depo)}, ` : 'Listelenen '}{t.hesap} hesap: nakit <strong>{formatMoney(t.nakit)}</strong>, depoda <strong>{formatMoney(t.depoda)}</strong>, gönderilen <strong>{formatMoney(t.gonderilen)}</strong></p>
          })}
        </div>
      </div>
      {props.yazabilir && butunDepolar && (depo || tumu.cokDepo) ? (
        <p className="nakit-tek-depo" role="status">
          {depo ? `Bir gönderim tek depodan yapılır. Şu an ${depotLabel(depo)} seçili; başka depodan seçmek için önce seçimi kaldırın.` : 'Bir gönderim tek depodan yapılır. Toplu seçmek için yukarıdan depo seçin ya da önce o depodan bir satır işaretleyin.'}
        </p>
      ) : null}

      <div className="netsis-kaydir" aria-busy={yukleniyor}>
        <table className="netsis-tablo tel-kart nakit-tablo">
          <thead>
            <tr>
              <th className="netsis-secim-kutusu"><span className="netsis-gizli">Seç</span></th>
              <th>Pozisyon</th>
              <th>Temsilci</th>
              <th className="td-num">Nakit</th>
              <th className="td-num">Bankaya yatan</th>
              <th>Durum</th>
            </tr>
          </thead>
          {gunler.length === 0 ? <tbody><tr><td colSpan={SUTUN} className="netsis-bos-satir">Bu süzgece uyan hesap yok.</td></tr></tbody> : null}
          {gunler.slice(0, sinir).map((g) => {
            const t = gunToplami.get(g.anahtar)!
            const gunSecimi = topluSecim(g.satirlar, secili, depo)
            return (
              <tbody key={g.anahtar}>
                <tr className="nakit-gun">
                  <td className="netsis-secim-kutusu">
                    {props.yazabilir && g.satirlar.some((s) => nakitDurumu(s) === 'depoda') ? (
                      <SecimKutusu
                        ad={`${formatDateTr(g.tarih)} ${depotLabel(g.depo)} nakdini seç`}
                        durum={gunSecimi.durum}
                        kapali={gunSecimi.satirlar.length === 0}
                        neden={`Seçiminiz ${depotLabel(depo)} deposundan. Bir gönderim tek depodan yapılır.`}
                        onSec={(evet) => sec(gunSecimi.satirlar, evet)}
                      />
                    ) : null}
                  </td>
                  <th scope="rowgroup" colSpan={SUTUN - 1}>
                    <div>
                      <strong>{butunDepolar ? `${depotLabel(g.depo)}, ` : ''}{uzunTarih(g.tarih)}</strong>
                      <span>Günün nakdi <b>{formatMoney(t.nakit)}</b></span>
                      <span>Depoda <b>{formatMoney(t.depoda)}</b></span>
                      <span>Gönderilen <b>{formatMoney(t.gonderilen)}</b></span>
                      {t.kapanmayan > 0 ? <span>{t.kapanmayan} hesap kapanmadı</span> : null}
                    </div>
                  </th>
                </tr>
                {g.satirlar.map((s) => {
                  const durum = nakitDurumu(s)
                  const isaretli = durum === 'depoda' && secili.has(satirAnahtari(s))
                  const baskaDepo = !!depo && s.depo !== depo
                  return (
                    <tr key={satirAnahtari(s)} className={isaretli ? 'secili' : undefined}>
                      <td className="netsis-secim-kutusu">
                        {props.yazabilir && durum === 'depoda' ? (
                          <SecimKutusu
                            ad={`${formatDateTr(s.tarih)} ${s.pozisyon} ${s.temsilci} seç`}
                            durum={isaretli ? 'hepsi' : 'bos'}
                            kapali={baskaDepo}
                            neden={`Seçiminiz ${depotLabel(depo)} deposundan. Bir gönderim tek depodan yapılır.`}
                            onSec={(evet) => sec([s], evet)}
                          />
                        ) : null}
                      </td>
                      <td className="k-ad"><strong>{s.pozisyon}</strong></td>
                      <td data-ad="Temsilci">{s.temsilci || '-'}</td>
                      <td className="td-num k-tutar"><Tutar n={s.nakit} /></td>
                      <td className={`td-num ${s.banka ? '' : 'k-gizli'}`} data-ad="Bankaya yatan">{s.nakit === null ? '-' : <Tutar n={s.banka} />}</td>
                      <td className="nakit-durum"><Durum satir={s} /></td>
                    </tr>
                  )
                })}
              </tbody>
            )
          })}
        </table>
      </div>
      {gunler.length > sinir ? <button className="btn btn-secondary netsis-devam" type="button" onClick={() => setSinir(sinir + GUN_SINIRI)}>Daha eski günleri göster</button> : null}

      {secilenler.length > 0 ? (
        <div className="netsis-secim-cubugu" role="region" aria-label="Seçilen nakitler">
          <div>
            <strong>{ozet.hesap} hesap seçili, {formatMoney(ozet.toplam)}</strong>
            <span>{butunDepolar ? `${depotLabel(depo)}, ` : ''}{ozet.gun} gün{gorunmeyen > 0 ? `, ${gorunmeyen} tanesi şu an listede görünmüyor` : ''}</span>
          </div>
          <button className="btn btn-secondary" type="button" onClick={seciliDegil}>Seçimi kaldır</button>
          <button className="btn btn-primary" type="button" disabled={yukleniyor} onClick={() => setGonderilecek(secilenler)}>Loomis'e gönder</button>
        </div>
      ) : null}
      {gonderilecek ? (
        <NakitGonder
          satirlar={gonderilecek}
          onKapat={(yenile) => {
            setGonderilecek(null)
            if (yenile) props.onYenile()
          }}
          onGonderildi={(mesaj) => {
            setGonderilecek(null)
            seciliDegil()
            props.onDegisti(mesaj)
          }}
        />
      ) : null}
    </>
  )
}

function Durum({ satir: s }: { satir: NakitSatiri }) {
  const d = nakitDurumu(s)
  if (d === 'gonderildi')
    return (
      <>
        <Rozet tur="aktarilmis" metin={`Loomis'e gönderildi (${formatDateTr(s.loomis!.tarih)})`} />
        {s.loomis!.fisNo ? <div className="netsis-alt">Fiş no {s.loomis!.fisNo}</div> : null}
      </>
    )
  if (d === 'depoda') return <Rozet tur="hazir" metin="Depoda" />
  if (d === 'kapanmadi') return <Rozet tur="uyari" metin="Hesap kapanmadı" />
  return s.nakit! < 0 ? <Rozet tur="sorun" metin="Nakit eksi" /> : <Rozet tur="bekliyor" metin="Nakit yok" />
}
