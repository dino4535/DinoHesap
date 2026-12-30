import { useEffect, useMemo, useState } from 'react'
import { netsisGeriAl, netsisSatirlar, type AktarimBelgesi, type BelgeTuru, type GunDurumu, type KontrolSatiri, type PozisyonDurumu } from '../data/netsis'
import { formatMoney } from '../domain/format'
import { GRUPLAR, TURLER, TUR_ADI, aranan, geriAlinabilir, satirBelgesi, satirGrubu, suruyorMu, type BelgeGrubu, type SonucTuru } from '../domain/netsisDurum'
import { Modal } from './Modal'

const SATIR_DURUMU: Record<KontrolSatiri['durum'], { ad: string; tur: SonucTuru }> = {
  Hata: { ad: 'Aktarılamaz', tur: 'sorun' },
  Uyari: { ad: 'Uyarı', tur: 'uyari' },
  Hazir: { ad: 'Hazır', tur: 'hazir' },
  Aktarilmis: { ad: "Netsis'te kayıtlı", tur: 'aktarilmis' },
  Haric: { ad: 'Yazılmaz', tur: 'bekliyor' },
  Iptal: { ad: 'İptal', tur: 'bekliyor' },
}
const BELGE_DURUMU: Record<AktarimBelgesi['durum'], { ad: string; tur: SonucTuru }> = {
  YAZILDI: { ad: 'Yazıldı', tur: 'aktarilmis' },
  KAYITLI: { ad: "Netsis'te kayıtlı", tur: 'aktarilmis' },
  YAZILIYOR: { ad: 'Yazılmış olabilir', tur: 'uyari' },
  ATLANDI: { ad: 'Uyarı, yazılmadı', tur: 'uyari' },
  HATA: { ad: 'Aktarılamadı', tur: 'sorun' },
  BASARISIZ: { ad: 'Yazılamadı', tur: 'sorun' },
  GERIALINDI: { ad: 'Geri alındı', tur: 'bekliyor' },
}
const SATIR_SIRASI = Object.keys(SATIR_DURUMU) as Array<KontrolSatiri['durum']>
const SAYFA = 200

export const Rozet = (p: { tur: SonucTuru; metin: string }) => <span className={`netsis-rozet ${p.tur}`}>{p.metin}</span>
const hataMetni = (e: unknown) => (e instanceof Error ? e.message : 'Beklenmeyen hata')

export type BelgeSuzgeci = { tur: BelgeTuru | null; grup: BelgeGrubu | null }

/** Belge listesi: tür, durum ve metinle süzülür. Süzgeç dışarıdan verilir, böylece dökümdeki bir sayıya tıklayınca buraya gelinir. */
export function BelgeTablosu(props: { satirlar: KontrolSatiri[]; belgeler: AktarimBelgesi[]; suzgec: BelgeSuzgeci; onSuzgec: (s: BelgeSuzgeci) => void; pozisyonGoster?: boolean; onPozisyon?: (kod: string) => void }) {
  const { satirlar, belgeler, suzgec, onSuzgec } = props
  const [ara, setAra] = useState('')
  const [sinir, setSinir] = useState(SAYFA)

  // Büyük günlerde her satır için bütün sonuçlar taranmasın diye belge numarasına göre ayrılır.
  const sonuclar = useMemo(() => {
    const m = new Map<string, AktarimBelgesi[]>()
    for (const b of belgeler) m.set(b.belgeNo, [...(m.get(b.belgeNo) ?? []), b])
    return m
  }, [belgeler])
  const eslesen = useMemo(() => satirlar.filter((s) => aranan(ara, s.belgeNo, s.cariKod, s.cariAd, s.pozisyon)), [satirlar, ara])
  const turSayisi = (t: BelgeTuru | null) => eslesen.filter((s) => (!t || s.tur === t) && (!suzgec.grup || satirGrubu(s.durum).grup === suzgec.grup)).length
  const grupSayisi = (g: BelgeGrubu) => eslesen.filter((s) => (!suzgec.tur || s.tur === suzgec.tur) && satirGrubu(s.durum).grup === g).length
  const gorunen = useMemo(
    () =>
      eslesen
        .filter((s) => (!suzgec.tur || s.tur === suzgec.tur) && (!suzgec.grup || satirGrubu(s.durum).grup === suzgec.grup))
        .sort((a, b) => SATIR_SIRASI.indexOf(a.durum) - SATIR_SIRASI.indexOf(b.durum)),
    [eslesen, suzgec],
  )
  const degistir = (s: Partial<BelgeSuzgeci>) => {
    setSinir(SAYFA)
    onSuzgec({ ...suzgec, ...s })
  }
  const toplam = (f: (s: KontrolSatiri) => number) => gorunen.reduce((t, s) => t + f(s), 0)

  return (
    <>
      <div className="netsis-suzgec">
        <div className="netsis-secenekler" role="group" aria-label="Belge türü">
          {[null, ...TURLER].map((t) => (
            <button key={t ?? 'hepsi'} type="button" aria-pressed={suzgec.tur === t} onClick={() => degistir({ tur: t })}>
              {t ? TUR_ADI[t] : 'Hepsi'} <span>{turSayisi(t)}</span>
            </button>
          ))}
        </div>
        <select aria-label="Belge durumu" value={suzgec.grup ?? ''} onChange={(e) => degistir({ grup: (e.target.value || null) as BelgeGrubu | null })}>
          <option value="">Bütün durumlar</option>
          {GRUPLAR.map((g) => (
            <option key={g.grup} value={g.grup}>{g.ad} ({grupSayisi(g.grup)})</option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Belge ara"
          placeholder={props.pozisyonGoster ? 'Belge no, cari ya da pozisyon ara' : 'Belge no ya da cari ara'}
          value={ara}
          onChange={(e) => {
            setSinir(SAYFA)
            setAra(e.target.value)
          }}
        />
      </div>
      <div className="netsis-satirlar">
        <table className="netsis-tablo">
          <thead>
            <tr>
              <th>Belge</th>
              {props.pozisyonGoster ? <th>Pozisyon</th> : null}
              <th>Cari</th>
              <th>Netsis işlemi</th>
              <th className="td-num">Tutar</th>
              <th className="td-num">Kasa</th>
              <th>Durum</th>
            </tr>
          </thead>
          <tbody>
            {gorunen.length === 0 ? (
              <tr>
                <td colSpan={props.pozisyonGoster ? 7 : 6} className="netsis-bos-satir">Bu süzgece uyan belge yok.</td>
              </tr>
            ) : null}
            {gorunen.slice(0, sinir).map((s, i) => {
              const b = satirBelgesi(s, sonuclar.get(s.belgeNo ?? '') ?? [])
              // Yazılmış belgede kontrolün "kayıtlı" bilgisi yerine aktarımın sonucu gösterilir.
              const rozet = b ? BELGE_DURUMU[b.durum] : SATIR_DURUMU[s.durum]
              const mesaj = b && b.durum !== 'GERIALINDI' ? b.mesaj : s.mesaj
              return (
                <tr key={`${s.pozisyon ?? ''}|${s.tur}|${s.belgeNo ?? ''}|${s.cariKod ?? ''}|${i}`}>
                  <td>
                    <span className="netsis-no">{s.belgeNo ?? '-'}</span>
                    <div className="netsis-alt">{TUR_ADI[s.tur]}</div>
                  </td>
                  {props.pozisyonGoster ? (
                    <td>
                      <button className="netsis-baglanti" type="button" onClick={() => props.onPozisyon?.(s.pozisyon!)}>{s.pozisyon}</button>
                    </td>
                  ) : null}
                  <td>
                    {s.cariAd ?? '-'}
                    <div className="netsis-alt">{s.cariKod}</div>
                  </td>
                  <td>
                    {s.islem}
                    {s.degisiklik ? <div className="netsis-alt">{s.degisiklik}</div> : s.odemeTipi ? <div className="netsis-alt">Ödeme tipi: {s.odemeTipi}</div> : null}
                  </td>
                  <td className="td-num">{formatMoney(s.tutar)}</td>
                  <td className="td-num">{s.kasa ? formatMoney(s.kasa) : '-'}</td>
                  <td className="netsis-mesaj">
                    <Rozet tur={rozet.tur} metin={rozet.ad} />
                    {mesaj ? <div className="netsis-alt">{mesaj}</div> : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
          {gorunen.length > 0 ? (
            <tfoot>
              <tr>
                <td colSpan={props.pozisyonGoster ? 4 : 3}>{gorunen.length} belge</td>
                <td className="td-num">{formatMoney(toplam((s) => s.tutar))}</td>
                <td className="td-num">{formatMoney(toplam((s) => s.kasa))}</td>
                <td></td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {gorunen.length > sinir ? (
        <button className="btn btn-secondary netsis-devam" type="button" onClick={() => setSinir(sinir + SAYFA)}>
          {Math.min(SAYFA, gorunen.length - sinir)} belge daha göster
        </button>
      ) : null}
    </>
  )
}

/** Tek pozisyonun belgeleri ve geri alma. */
export function PozisyonBelgeleri(props: { tarih: string; depo: string; sirket: string; canli: boolean; pozisyon: PozisyonDurumu; yonetici: boolean; onKapat: () => void; onGeriAlindi: (g: GunDurumu) => void }) {
  const { tarih, depo, pozisyon } = props
  const [veri, setVeri] = useState<{ satirlar: KontrolSatiri[]; belgeler: AktarimBelgesi[] } | null>(null)
  const [hata, setHata] = useState('')
  const [suzgec, setSuzgec] = useState<BelgeSuzgeci>({ tur: null, grup: null })
  useEffect(() => {
    netsisSatirlar(tarih, depo, pozisyon.kod).then(setVeri, (e) => setHata(hataMetni(e)))
  }, [tarih, depo, pozisyon.kod])

  const k = pozisyon.kontrol!
  const temsilci = Math.round((k.kasaNet - k.kasayaYazilacak) * 100) / 100
  const fark = pozisyon.torba == null ? 0 : Math.round((k.kasayaYazilacak - pozisyon.torba) * 100) / 100
  return (
    <Modal title={`${pozisyon.kod} ${pozisyon.ad === pozisyon.kod ? '' : pozisyon.ad}`} open onClose={props.onKapat} size="wide">
      <dl className="netsis-rakamlar">
        <div><dt>Torba</dt><dd>{pozisyon.torba == null ? '-' : formatMoney(pozisyon.torba)}</dd></div>
        <div><dt>Netsis kasası</dt><dd>{formatMoney(k.kasayaYazilacak)}</dd></div>
        {fark ? <div className="sorun"><dt>Torba farkı</dt><dd>{formatMoney(fark)}</dd></div> : null}
        {temsilci ? <div><dt>Temsilci açığı / fazlası</dt><dd>{formatMoney(temsilci)}</dd></div> : null}
        {temsilci ? <div><dt>Kasadaki net artış</dt><dd>{formatMoney(k.kasaNet)}</dd></div> : null}
      </dl>
      {k.sorunlar.map((s) => <div key={s} className="netsis-bildirim sorun">{s}</div>)}
      {k.alinmayan > 0 ? <p className="netsis-alt">{k.alinmayan} kayıt kapanmış başka bir hesaba ait olduğu için burada yok.</p> : null}
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      {veri ? <BelgeTablosu satirlar={veri.satirlar} belgeler={veri.belgeler} suzgec={suzgec} onSuzgec={setSuzgec} /> : hata ? null : <p className="netsis-bos">Yükleniyor…</p>}
      {(pozisyon.digerSirketler ?? []).map((x) => (
        <p key={x.sirket} className="netsis-alt">
          Bu pozisyonun {x.sirket} şirketinde de {x.sayi} belgesi var{x.canli ? ' (canlı)' : ''}. Hesap açılmadan önce orada da geri alınmalı.
        </p>
      ))}
      {props.yonetici && !suruyorMu(pozisyon) ? (
        <div className="netsis-gerialmalar">
          {geriAlinabilir(pozisyon) ? <GeriAl tarih={tarih} depo={depo} pozisyonlar={[pozisyon.kod]} sirket={props.sirket} canli={props.canli} sayi={(pozisyon.aktarim?.yazilan ?? 0) + (pozisyon.aktarim?.belirsiz ?? 0)} onBitti={props.onGeriAlindi} /> : null}
          {(pozisyon.digerSirketler ?? []).filter((x) => x.sayi > 0).map((x) => (
            <GeriAl key={x.sirket} tarih={tarih} depo={depo} pozisyonlar={[pozisyon.kod]} sirket={x.sirket} canli={x.canli} sayi={x.sayi} onBitti={props.onGeriAlindi} />
          ))}
        </div>
      ) : null}
    </Modal>
  )
}

/** Birden çok pozisyon verilirse hepsi sırayla geri alınır. */
export function GeriAl(props: { tarih: string; depo: string; pozisyonlar: string[]; sirket: string; canli: boolean; sayi: number; onBitti: (g: Awaited<ReturnType<typeof netsisGeriAl>>) => void }) {
  const [acik, setAcik] = useState(false)
  const [neden, setNeden] = useState('')
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')
  const [onay, setOnay] = useState('')
  const kimlik = `geriAl-${props.sirket}`
  const toplu = props.pozisyonlar.length > 1
  if (!acik)
    return (
      <button className="btn btn-secondary" type="button" onClick={() => setAcik(true)}>
        {toplu ? `Günün ${props.sirket} aktarımını geri al (${props.pozisyonlar.length} pozisyon, ${props.sayi} belge)` : `${props.sirket} aktarımını geri al (${props.sayi} belge)`}
      </button>
    )
  return (
    <div className="netsis-gerial">
      {props.canli ? <div className="netsis-canli">Canlı şirket: {props.sirket}. Belgeler gerçek muhasebeden silinir.</div> : null}
      <label htmlFor={kimlik}>{toplu ? `${props.pozisyonlar.length} pozisyonun ` : ''}{props.sayi} belgesi {props.sirket} şirketinden silinecek. Neden geri alıyorsunuz?</label>
      <input id={kimlik} value={neden} onChange={(e) => setNeden(e.target.value)} autoFocus />
      {props.canli ? (
        <>
          <label htmlFor={`${kimlik}-onay`}>Onaylamak için şirket adını yazın: {props.sirket}</label>
          <input id={`${kimlik}-onay`} value={onay} onChange={(e) => setOnay(e.target.value)} autoComplete="off" />
        </>
      ) : null}
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      <div className="netsis-dugmeler">
        <button className="btn btn-secondary" type="button" onClick={() => setAcik(false)} disabled={mesgul}>
          Vazgeç
        </button>
        <button
          className="btn btn-danger"
          type="button"
          disabled={mesgul || neden.trim().length < 5 || (props.canli && onay.trim() !== props.sirket)}
          onClick={async () => {
            setMesgul(true)
            setHata('')
            try {
              props.onBitti(await netsisGeriAl({ date: props.tarih, depot: props.depo, positions: props.pozisyonlar, company: props.sirket, reason: neden.trim(), confirm: onay.trim() }))
            } catch (e) {
              setHata(hataMetni(e))
              setMesgul(false)
            }
          }}
        >
          Netsis'ten sil
        </button>
      </div>
    </div>
  )
}
