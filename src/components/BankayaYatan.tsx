import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchManimReceipts, type ManimReceiptRow } from '../data/api'
import { BANKALAR, ayniDekont, dekontToplami, dekontaCevir, girisler, hareketAnahtari, temsilciHareketleri, tutarOku, type Dekont } from '../domain/bankaEslesme'
import { formatDateTimeTr, formatMoney } from '../domain/format'
import { aranan } from '../domain/netsisDurum'

const SINIR = 50

/**
 * Bankaya yatan tutarlar. Önce temsilcinin adıyla bütün bankalarda aranır; bulunmazsa banka seçtirilir.
 * Birden çok dekont işaretlenebilir. Pozisyon değişince baştan başlaması için pozisyon anahtarıyla (key) kullanılır.
 */
export function BankayaYatan(props: { userName: string; tarih: string; temsilci: string; dekontlar: Dekont[]; onDekontlar: (f: (onceki: Dekont[]) => Dekont[]) => void; kilitli: boolean; hata: string; /** Temsilci girişi: bankaların bütün hareketleri gösterilmez, yalnızca kendi adına olanlar. */ yalnizAdi: boolean }) {
  const { userName, tarih, temsilci, dekontlar, onDekontlar, kilitli } = props
  const [arama, setArama] = useState<{ durum: 'suruyor' | 'bitti' | 'hata'; satirlar: ManimReceiptRow[]; mesaj: string }>({ durum: 'suruyor', satirlar: [], mesaj: '' })
  const [gorunum, setGorunum] = useState<'temsilci' | 'banka'>('temsilci')
  const [banka, setBanka] = useState('')
  const [hareketler, setHareketler] = useState<{ banka: string; satirlar: ManimReceiptRow[]; hata: string } | null>(null)
  const [ara, setAra] = useState('')
  const [deneme, setDeneme] = useState(0)
  // Arama bittiğinde kullanıcı kendisi bir şey eklemişse üstüne yazılmaz.
  const bosMu = useRef(true)
  useEffect(() => {
    bosMu.current = dekontlar.length === 0
  }, [dekontlar])

  useEffect(() => {
    if (kilitli || !temsilci) return
    let gecerli = true
    fetchManimReceipts({ userName, date: tarih, allBanks: true, untilNow: true, limit: 5000 }).then(
      (r) => {
        if (!gecerli) return
        if (!r.ok) return setArama({ durum: 'hata', satirlar: [], mesaj: r.message || '' })
        const l = temsilciHareketleri(r.receipts ?? [], temsilci)
        setArama({ durum: 'bitti', satirlar: l, mesaj: '' })
        if (l.length === 1 && bosMu.current) onDekontlar((o) => (o.length === 0 ? [dekontaCevir(l[0])] : o))
      },
      (e: unknown) => gecerli && setArama({ durum: 'hata', satirlar: [], mesaj: e instanceof Error ? e.message : '' }),
    )
    return () => {
      gecerli = false
    }
  }, [userName, tarih, temsilci, kilitli, onDekontlar, deneme])

  useEffect(() => {
    if (!banka) return
    let gecerli = true
    const bitti = (satirlar: ManimReceiptRow[], hata: string) => gecerli && setHareketler({ banka, satirlar: girisler(satirlar), hata })
    fetchManimReceipts({ userName, date: tarih, bankName: banka, limit: 5000 }).then(
      (r) => bitti(r.ok ? (r.receipts ?? []) : [], r.ok ? '' : r.message || 'Banka hareketleri alınamadı'),
      () => bitti([], 'Banka hareketleri alınamadı'),
    )
    return () => {
      gecerli = false
    }
  }, [banka, tarih, userName])

  // Temsilci adıyla sonuç yoksa doğrudan banka seçimine geçilir.
  const bulunamadi = !temsilci || arama.durum === 'hata' || (arama.durum === 'bitti' && arama.satirlar.length === 0)
  const bankadan = !props.yalnizAdi && (bulunamadi || gorunum === 'banka')
  const secili = (r: ManimReceiptRow) => dekontlar.some((d) => ayniDekont(d, dekontaCevir(r)))
  const isaretle = (r: ManimReceiptRow) => {
    const y = dekontaCevir(r)
    onDekontlar((o) => (o.some((d) => ayniDekont(d, y)) ? o.filter((d) => !ayniDekont(d, y)) : [...o, y]))
  }
  const degistir = (i: number, x: Partial<Dekont>) => onDekontlar((o) => o.map((d, n) => (n === i ? { ...d, ...x } : d)))
  const bankaHareketleri = hareketler?.banka === banka ? hareketler : null
  const suzulen = useMemo(() => (bankaHareketleri?.satirlar ?? []).filter((r) => aranan(ara, r.receiptNo, r.explanation, r.correspondentLabel, String(r.amount), String(r.amount).replace('.', ','))), [bankaHareketleri, ara])

  return (
    <section className="yatan">
      <h3>Bankaya yatan</h3>
      {kilitli ? null : (
        <>
          {!temsilci ? (
            <p className="netsis-bildirim uyari">Bu pozisyona temsilci tanımlı değil, adıyla aranamadı. {props.yalnizAdi ? 'Muhasebeye bildirin; dekontunuzu şimdilik elle ekleyin.' : 'Pozisyon - Temsilci ekranından tanımlayabilirsiniz. Şimdilik banka seçin.'}</p>
          ) : arama.durum === 'suruyor' ? (
            <p className="yatan-durum" role="status">{temsilci} adıyla bütün bankalarda aranıyor…</p>
          ) : arama.durum === 'hata' ? (
            <p className="netsis-bildirim sorun" role="alert">
              Bankalarda aranamadı. {arama.mesaj} {props.yalnizAdi ? 'Dekontu elle ekleyin' : 'Banka seçerek devam edebilirsiniz'} ya da{' '}
              <button className="netsis-baglanti" type="button" onClick={() => { setArama({ durum: 'suruyor', satirlar: [], mesaj: '' }); setDeneme((x) => x + 1) }}>yeniden arayın</button>.
            </p>
          ) : arama.satirlar.length === 0 ? (
            <p className="netsis-bildirim uyari">{temsilci} adına bu gün bankaya giren hareket bulunamadı. {props.yalnizAdi ? 'Dekontunuzu elle ekleyin.' : 'Paranın yattığı bankayı seçin.'}</p>
          ) : (
            <p className="yatan-durum" role="status">
              {temsilci} adına {arama.satirlar.length === 1 ? 'tek hareket bulundu ve seçildi.' : `${arama.satirlar.length} hareket bulundu. Bu hesaba ait olanları işaretleyin.`}{' '}
              {props.yalnizAdi ? null : <button className="netsis-baglanti" type="button" onClick={() => setGorunum(bankadan ? 'temsilci' : 'banka')}>{bankadan ? 'Temsilcinin hareketlerine dön' : 'Listede yok, banka seçeceğim'}</button>}
            </p>
          )}

          {!bankadan && arama.satirlar.length > 0 ? <Hareketler satirlar={arama.satirlar} secili={secili} onSec={isaretle} /> : null}

          {bankadan && (arama.durum !== 'suruyor' || !temsilci || gorunum === 'banka') ? (
            <>
              <div className="yatan-secim">
                <div className="netsis-alan">
                  <label htmlFor="yatanBanka">Banka</label>
                  <select id="yatanBanka" value={banka} onChange={(e) => { setBanka(e.target.value); setAra('') }}>
                    <option value="">Banka seçin</option>
                    {BANKALAR.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>
                {bankaHareketleri && bankaHareketleri.satirlar.length > 0 ? <input type="search" aria-label="Harekette ara" placeholder="Açıklama, dekont no ya da tutar ara" value={ara} onChange={(e) => setAra(e.target.value)} /> : null}
              </div>
              {!banka ? null : !bankaHareketleri ? (
                <p className="yatan-durum" role="status">{banka} hareketleri getiriliyor…</p>
              ) : bankaHareketleri.hata ? (
                <p className="netsis-bildirim sorun" role="alert">{bankaHareketleri.hata}</p>
              ) : suzulen.length === 0 ? (
                <p className="yatan-durum">{ara ? 'Aramaya uyan hareket yok.' : `${banka} hesaplarına bu gün giren para yok. Dekontu elle ekleyebilirsiniz.`}</p>
              ) : (
                <>
                  <Hareketler satirlar={suzulen.slice(0, SINIR)} secili={secili} onSec={isaretle} />
                  {suzulen.length > SINIR ? <p className="yatan-durum">{suzulen.length} hareketin ilk {SINIR} tanesi görünüyor; arayarak daraltın.</p> : null}
                </>
              )}
            </>
          ) : null}
        </>
      )}

      <div className="yatan-secilen">
        <h4>Hesaba alınan dekontlar</h4>
        {dekontlar.length === 0 ? <p className="yatan-durum">Henüz dekont yok.</p> : (
          <ul>
            {dekontlar.map((d, i) => (
              <li key={i}>
                <div className="netsis-alan">
                  <label htmlFor={`dekontBanka${i}`}>Banka</label>
                  <select id={`dekontBanka${i}`} value={d.banka} disabled={kilitli} onChange={(e) => degistir(i, { banka: e.target.value })}>
                    <option value="">Seçin</option>
                    {Array.from(new Set<string>([...BANKALAR, d.banka].filter(Boolean))).map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>
                <div className="netsis-alan">
                  <label htmlFor={`dekontTutar${i}`}>Tutar (TL)</label>
                  <TutarKutusu id={`dekontTutar${i}`} deger={d.tutar} kilitli={kilitli} onDegis={(tutar) => degistir(i, { tutar })} />
                </div>
                <div className="netsis-alan">
                  <label htmlFor={`dekontNo${i}`}>Dekont no</label>
                  <input id={`dekontNo${i}`} value={d.dekontNo} disabled={kilitli} onChange={(e) => degistir(i, { dekontNo: e.target.value })} />
                </div>
                <p className="netsis-alt">{[d.tarih ? formatDateTimeTr(d.tarih) : '', d.aciklama].filter(Boolean).join(', ') || 'Elle eklendi'}</p>
                {kilitli ? null : <button className="netsis-baglanti" type="button" onClick={() => onDekontlar((o) => o.filter((_, n) => n !== i))}>Çıkar</button>}
              </li>
            ))}
          </ul>
        )}
        <div className="yatan-toplam">
          {kilitli ? null : <button className="btn btn-secondary" type="button" onClick={() => onDekontlar((o) => [...o, { banka, tutar: 0, dekontNo: '', tarih: '', aciklama: '' }])}>Elle dekont ekle</button>}
          <span>Bankaya yatan toplam <strong>{formatMoney(dekontToplami(dekontlar))}</strong></span>
        </div>
        {props.hata ? <div className="field-error" id="yatanHata" role="alert">{props.hata}</div> : null}
      </div>
    </section>
  )
}

/** Virgüllü tutar yazılabilsin diye yazılan metin ayrı tutulur. */
function TutarKutusu(props: { id: string; deger: number; kilitli: boolean; onDegis: (n: number) => void }) {
  const [metin, setMetin] = useState<string | null>(null)
  const goster = metin !== null && tutarOku(metin) === props.deger ? metin : props.deger ? String(props.deger).replace('.', ',') : ''
  return (
    <input
      id={props.id}
      inputMode="decimal"
      value={goster}
      disabled={props.kilitli}
      onChange={(e) => {
        const x = e.target.value.replace(/[^\d.,]/g, '')
        setMetin(x)
        props.onDegis(tutarOku(x))
      }}
    />
  )
}

function Hareketler(props: { satirlar: ManimReceiptRow[]; secili: (r: ManimReceiptRow) => boolean; onSec: (r: ManimReceiptRow) => void }) {
  return (
    <div className="netsis-satirlar yatan-hareketler">
      <table className="netsis-tablo tel-kart">
        <thead>
          <tr><th className="netsis-secim-kutusu"><span className="netsis-gizli">Seç</span></th><th>Zaman</th><th>Hesap</th><th>Açıklama</th><th>Dekont no</th><th className="td-num">Tutar</th></tr>
        </thead>
        <tbody>
          {props.satirlar.map((r) => {
            const s = props.secili(r)
            return (
              <tr key={hareketAnahtari(r)} className={s ? 'secili' : ''} onClick={(e) => { if (!(e.target instanceof HTMLInputElement)) props.onSec(r) }}>
                <td className="netsis-secim-kutusu"><input type="checkbox" checked={s} aria-label={`${r.receiptNo} numaralı ${formatMoney(r.amount)} dekontu`} onChange={() => props.onSec(r)} /></td>
                <td data-ad="Zaman">{formatDateTimeTr(r.receiptDate)}</td>
                <td data-ad="Hesap">{r.bankAccountLabel || '-'}</td>
                <td className="yatan-aciklama k-ad">{r.explanation || r.correspondentLabel || '-'}</td>
                <td data-ad="Dekont no">{r.receiptNo}</td>
                <td className="td-num k-tutar">{formatMoney(r.amount)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
