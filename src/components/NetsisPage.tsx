import { useCallback, useEffect, useMemo, useState } from 'react'
import { netsisAktar, netsisDogrula, netsisDurum, netsisGeriAl, netsisKontrol, netsisSatirlar, type AktarimBelgesi, type GunDurumu, type KontrolSatiri, type PozisyonDurumu } from '../data/netsis'
import { formatDateTimeTr, formatDateTr, formatMoney } from '../domain/format'
import { HESAP_ADI, aktarilabilir, aktarimOzeti, geriAlinabilir, kesinlesmeli, pozisyonSonucu, satirBelgesi, suruyorMu, type SonucTuru } from '../domain/netsisDurum'
import { Modal } from './Modal'
import { NetsisAyarModal } from './NetsisAyarModal'

const DEPO_ADI: Record<string, string> = { DIST2F: 'Manisa', DIST2K: 'İzmir', DIST28: 'Salihli' }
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
const TUR_ADI = { fatura: 'Fatura', tahsilat: 'Tahsilat', duzeltme: 'Düzeltme' }

const Rozet = (p: { tur: SonucTuru; metin: string }) => <span className={`netsis-rozet ${p.tur}`}>{p.metin}</span>
const hataMetni = (e: unknown) => (e instanceof Error ? e.message : 'Beklenmeyen hata')

export function NetsisPage(props: {
  yonetici: boolean
  tarih: string
  depo: string
  tarihler: string[]
  depolar: string[]
  onTarih: (x: string) => void
  onDepo: (x: string) => void
  onPozisyon: (kod: string) => void
}) {
  const { tarih, depo } = props
  const anahtar = tarih && depo ? `${tarih}|${depo}` : ''
  const [veri, setVeri] = useState<{ anahtar: string; gun: GunDurumu } | null>(null)
  const [hata, setHata] = useState('')
  const [kontrolde, setKontrolde] = useState(false)
  const [ayarAcik, setAyarAcik] = useState(false)
  const [incelenen, setIncelenen] = useState<PozisyonDurumu | null>(null)
  const gun = veri?.anahtar === anahtar ? veri.gun : null
  const [secili, setSecili] = useState<Set<string>>(new Set())
  const [onay, setOnay] = useState(false)
  const [rapor, setRapor] = useState<string[] | null>(null)
  const [bilgi, setBilgi] = useState('')
  const [takip, setTakip] = useState(0)

  const oku = useCallback(async () => {
    if (!anahtar) return
    try {
      const g = await netsisDurum(tarih, depo)
      setVeri({ anahtar, gun: g })
      setHata('')
    } catch (e) {
      setHata(hataMetni(e))
    }
  }, [anahtar, tarih, depo])

  useEffect(() => {
    void oku()
  }, [oku])

  // Aktarım sürerken liste kendiliğinden yenilenir; bittikten sonra arkadan gelen kontrol için birkaç kez daha bakılır.
  const suren = !!gun?.pozisyonlar.some(suruyorMu)
  useEffect(() => {
    if (!suren && takip <= 0) return
    const z = window.setTimeout(() => {
      void oku()
      setTakip((t) => (suren ? 6 : t - 1))
    }, 1500)
    return () => window.clearTimeout(z)
  }, [suren, takip, oku, veri])

  const secilebilir = useMemo(() => (gun?.pozisyonlar ?? []).filter(aktarilabilir), [gun])
  const secilenler = secilebilir.filter((p) => secili.has(p.kod))
  const sec = (kod: string, evet: boolean) =>
    setSecili((s) => {
      const y = new Set(s)
      if (evet) y.add(kod)
      else y.delete(kod)
      return y
    })

  const aktar = async (uyarililar: boolean, sirketOnayi: string) => {
    if (!gun) return
    const r = await netsisAktar({ date: tarih, depot: depo, company: gun.sirket, positions: secilenler.map((p) => p.kod), includeWarnings: uyarililar, confirm: sirketOnayi })
    setVeri({ anahtar, gun: r })
    setBilgi(r.baslamayan.length > 0 ? `Başlatılamayan pozisyonlar: ${r.baslamayan.map((x) => `${x.kod} (${x.neden})`).join(', ')}` : '')
    setSecili(new Set())
    setTakip(6)
    setOnay(false)
  }

  const dogrula = async () => {
    setKontrolde(true)
    setHata('')
    try {
      setRapor(await netsisDogrula(tarih, depo))
    } catch (e) {
      setHata(hataMetni(e))
    } finally {
      setKontrolde(false)
    }
  }

  const kontrol = async () => {
    setKontrolde(true)
    setHata('')
    try {
      setVeri({ anahtar, gun: await netsisKontrol(tarih, depo) })
    } catch (e) {
      setHata(hataMetni(e))
    } finally {
      setKontrolde(false)
    }
  }

  const ozet = useMemo(() => {
    const l = (gun?.pozisyonlar ?? []).map((p) => ({ p, s: pozisyonSonucu(p) }))
    const say = (...t: SonucTuru[]) => l.filter((x) => t.includes(x.s.tur)).length
    const son = l.map((x) => x.p.kontrol?.zaman ?? '').sort().at(-1)
    return { l, hazir: say('hazir', 'uyari'), sorun: say('sorun'), suren: say('suruyor'), bekliyor: say('bekliyor'), aktarilmis: say('aktarilmis'), kontrolsuz: say('yok', 'eski'), kasa: l.reduce((t, x) => t + (x.p.kontrol?.kasayaYazilacak ?? 0), 0), son }
  }, [gun])

  return (
    <>
      <div className="upload-section netsis-secim">
        <div>
          <label htmlFor="netsisTarih">Tarih</label>
          <select id="netsisTarih" value={tarih} onChange={(e) => props.onTarih(e.target.value)}>
            <option value="">Seçiniz</option>
            {props.tarihler.map((d) => (
              <option key={d} value={d}>{formatDateTr(d)}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="netsisDepo">Depo</label>
          <select id="netsisDepo" value={depo} onChange={(e) => props.onDepo(e.target.value)} disabled={!tarih}>
            <option value="">Seçiniz</option>
            {props.depolar.map((d) => (
              <option key={d} value={d}>{DEPO_ADI[d] ?? d}</option>
            ))}
          </select>
        </div>
        <button className="btn btn-primary" type="button" onClick={kontrol} disabled={!anahtar || kontrolde}>
          {kontrolde ? 'Kontrol ediliyor…' : 'Netsis ile kontrol et'}
        </button>
        <div className="netsis-sirket">
          <span>{gun ? `Şirket: ${gun.sirket}` : ''}</span>
          {props.yonetici ? (
            <button className="btn btn-secondary" type="button" onClick={dogrula} disabled={!anahtar || kontrolde} title="Örnek belgeleri yazıp geri alır, Netsis'in kendi kayıtlarıyla karşılaştırır">
              Kayıtları doğrula
            </button>
          ) : null}
          {props.yonetici ? (
            <button className="btn btn-secondary" type="button" onClick={() => setAyarAcik(true)}>
              Netsis ayarları
            </button>
          ) : null}
        </div>
      </div>

      {gun?.canli ? <div className="netsis-canli">Canlı şirket: {gun.sirket}. Aktarılan belgeler gerçek muhasebeye yazılır.</div> : null}
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      {bilgi ? <div className="netsis-bildirim uyari">{bilgi}</div> : null}
      {gun?.uyarilar.map((u) => (
        <div key={u} className="netsis-bildirim uyari">{u}</div>
      ))}

      {!anahtar ? (
        <p className="netsis-bos">Önce tarih ve depo seçin.</p>
      ) : gun ? (
        <>
          <p className="netsis-ozet">
            <strong>{ozet.hazir} pozisyon hazır</strong>
            {ozet.sorun > 0 ? `, ${ozet.sorun} pozisyonda sorun var` : ''}
            {ozet.bekliyor > 0 ? `, ${ozet.bekliyor} pozisyonun hesabı kapanmadı` : ''}
            {ozet.suren > 0 ? `, ${ozet.suren} pozisyon aktarılıyor` : ''}
            {ozet.aktarilmis > 0 ? `, ${ozet.aktarilmis} pozisyon Netsis'te` : ''}
            {ozet.kontrolsuz > 0 ? `, ${ozet.kontrolsuz} pozisyon kontrol bekliyor` : ''}.
            {ozet.son ? ` Son kontrol: ${formatDateTimeTr(ozet.son)}.` : ''}
            {gun.otomatikAktar ? ' Otomatik aktarım açık: hesabı kapanan temiz pozisyon kendiliğinden aktarılır.' : ''}
          </p>
          <div className="netsis-aktar">
            <button className="btn btn-primary" type="button" disabled={secilenler.length === 0} onClick={() => setOnay(true)}>
              {secilenler.length > 0 ? `${secilenler.length} pozisyonu aktar` : 'Aktar'}
            </button>
            <span className="netsis-alt">
              {secilebilir.length === 0 ? 'Aktarılabilecek pozisyon yok. Hesabı kapanmış ve torbası tutan pozisyonlar seçilebilir.' : secilenler.length === 0 ? 'Aktarmak için pozisyon seçin.' : ''}
            </span>
          </div>
          <div className="table-section">
            <div className="table-wrapper">
              <table className="netsis-tablo">
                <thead>
                  <tr>
                    <th className="netsis-secim-kutusu">
                      <input
                        type="checkbox"
                        aria-label="Aktarılabilecek pozisyonların tümünü seç"
                        disabled={secilebilir.length === 0}
                        checked={secilebilir.length > 0 && secilenler.length === secilebilir.length}
                        onChange={(e) => setSecili(new Set(e.target.checked ? secilebilir.map((p) => p.kod) : []))}
                      />
                    </th>
                    <th>Pozisyon</th>
                    <th>Hesap</th>
                    <th className="td-num">Torba</th>
                    <th className="td-num">Kasaya yazılacak</th>
                    <th>Durum</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {ozet.l.length === 0 ? (
                    <tr>
                      <td colSpan={7}>Bu gün ve depo için yüklenmiş dosya yok.</td>
                    </tr>
                  ) : null}
                  {ozet.l.map(({ p, s }) => (
                    <tr key={p.kod}>
                      <td className="netsis-secim-kutusu">
                        <input type="checkbox" aria-label={`${p.kod} seç`} disabled={!aktarilabilir(p)} checked={aktarilabilir(p) && secili.has(p.kod)} onChange={(e) => sec(p.kod, e.target.checked)} />
                      </td>
                      <td>
                        <strong>{p.kod}</strong>
                        <div className="netsis-alt">{p.ad}</div>
                        <div className="netsis-alt">{p.faturaSayisi} fatura, {p.tahsilatSayisi} tahsilat</div>
                      </td>
                      <td>{p.hesap ? HESAP_ADI[p.hesap] : 'Bekliyor'}</td>
                      <td className="td-num">{p.torba == null ? '-' : formatMoney(p.torba)}</td>
                      <td className="td-num">{p.kontrol ? formatMoney(p.kontrol.kasayaYazilacak) : '-'}</td>
                      <td>
                        <Rozet tur={s.tur} metin={s.metin} />
                        {s.ayrinti ? <div className="netsis-alt">{s.ayrinti}</div> : null}
                        {(p.digerSirketler ?? []).map((x) => (
                          <div key={x.sirket} className="netsis-alt">{x.suruyor ? `${x.sirket}: işlem sürüyor` : `${x.sirket} şirketinde ${x.sayi} belgesi var`}</div>
                        ))}
                        {p.aktarim && !suruyorMu(p) ? <div className="netsis-alt">{`${p.aktarim.kullanici}, ${formatDateTimeTr(p.aktarim.zaman)}`}</div> : null}
                      </td>
                      <td className="netsis-islem">
                        {s.tur === 'bekliyor' ? (
                          <button className="btn btn-secondary" type="button" onClick={() => props.onPozisyon(p.kod)}>
                            Hesabı kapat
                          </button>
                        ) : null}
                        {p.kontrol ? (
                          <button className="btn btn-secondary" type="button" onClick={() => setIncelenen(p)}>
                            İncele
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
                {ozet.l.length > 0 ? (
                  <tfoot>
                    <tr>
                      <td colSpan={4}>Toplam</td>
                      <td className="td-num">{formatMoney(ozet.kasa)}</td>
                      <td colSpan={2}>
                        {ozet.l.reduce((t, x) => t + x.p.faturaSayisi, 0)} fatura, {ozet.l.reduce((t, x) => t + x.p.tahsilatSayisi, 0)} tahsilat
                      </td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          </div>
        </>
      ) : hata ? null : (
        <p className="netsis-bos">Yükleniyor…</p>
      )}

      {incelenen && gun ? <Satirlar key={incelenen.kod} tarih={tarih} depo={depo} sirket={gun.sirket} canli={gun.canli === true} pozisyon={incelenen} onKapat={() => setIncelenen(null)} yonetici={props.yonetici} onGeriAlindi={(g) => {
        setVeri({ anahtar, gun: g })
        setTakip(6)
        setIncelenen(null)
      }} /> : null}
      {onay && gun ? <AktarOnayi gun={gun} secilenler={secilenler} onKapat={() => setOnay(false)} onAktar={aktar} /> : null}
      {rapor ? (
        <Modal title="Netsis kayıtlarıyla karşılaştırma" open onClose={() => setRapor(null)} size="wide">
          <p className="netsis-ozet">Örnek belgeler yazılıp geri alındı, Netsis'te kayıt kalmadı. Farkların hepsi hata değildir; raporu muhasebeyle birlikte inceleyin.</p>
          <pre className="netsis-rapor">{rapor.join('\n')}</pre>
        </Modal>
      ) : null}
      {ayarAcik ? (
        <NetsisAyarModal
          onKapat={(degisti) => {
            setAyarAcik(false)
            if (degisti) void oku()
          }}
        />
      ) : null}
    </>
  )
}

function AktarOnayi(props: { gun: GunDurumu; secilenler: PozisyonDurumu[]; onKapat: () => void; onAktar: (uyarililar: boolean, sirketOnayi: string) => Promise<void> }) {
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
      <dl className="netsis-onay">
        <dt>Pozisyon</dt>
        <dd>{secilenler.map((p) => p.kod).join(', ')}</dd>
        <dt>Yazılacak belge</dt>
        <dd>{yazilacak}</dd>
        <dt>{o.hata > 0 || (o.uyari > 0 && !uyarililar) ? 'Hepsi yazılsa kasadaki net artış' : 'Kasadaki net artış'}</dt>
        <dd>{formatMoney(o.kasaNet)}</dd>
      </dl>
      {o.uyari > 0 ? (
        <label className="netsis-onay-kutu">
          <input type="checkbox" checked={uyarililar} onChange={(e) => setUyarililar(e.target.checked)} />
          <span>
            {o.uyari} uyarılı belgeyi de yaz
            <span className="netsis-alt">Nedenlerini İncele ile gördüyseniz işaretleyin. İşaretlemezseniz bekler, sonra ayrıca aktarabilirsiniz.</span>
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

function GeriAl(props: { tarih: string; depo: string; pozisyon: string; sirket: string; canli: boolean; sayi: number; onBitti: (g: GunDurumu) => void }) {
  const [acik, setAcik] = useState(false)
  const [neden, setNeden] = useState('')
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')
  const [onay, setOnay] = useState('')
  const kimlik = `geriAl-${props.sirket}`
  if (!acik)
    return (
      <button className="btn btn-secondary" type="button" onClick={() => setAcik(true)}>
        {props.sirket} aktarımını geri al ({props.sayi} belge)
      </button>
    )
  return (
    <div className="netsis-gerial">
      {props.canli ? <div className="netsis-canli">Canlı şirket: {props.sirket}. Belgeler gerçek muhasebeden silinir.</div> : null}
      <label htmlFor={kimlik}>{props.sayi} belge {props.sirket} şirketinden silinecek. Neden geri alıyorsunuz?</label>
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
              props.onBitti(await netsisGeriAl({ date: props.tarih, depot: props.depo, position: props.pozisyon, company: props.sirket, reason: neden.trim(), confirm: onay.trim() }))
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

function Satirlar(props: { tarih: string; depo: string; sirket: string; canli: boolean; pozisyon: PozisyonDurumu; yonetici: boolean; onKapat: () => void; onGeriAlindi: (g: GunDurumu) => void }) {
  const { tarih, depo, pozisyon } = props
  const [satirlar, setSatirlar] = useState<KontrolSatiri[] | null>(null)
  const [belgeler, setBelgeler] = useState<AktarimBelgesi[]>([])
  const [hata, setHata] = useState('')
  const [secim, setSecim] = useState<KontrolSatiri['durum'] | null>(null)
  useEffect(() => {
    netsisSatirlar(tarih, depo, pozisyon.kod).then(
      (x) => {
        setSatirlar(x.satirlar)
        setBelgeler(x.belgeler)
      },
      (e) => setHata(hataMetni(e)),
    )
  }, [tarih, depo, pozisyon.kod])

  const k = pozisyon.kontrol!
  const sayi = (d: KontrolSatiri['durum']) => k.durumlar[d] ?? 0
  const gorunen = (satirlar ?? []).filter((s) => !secim || s.durum === secim).sort((a, b) => SATIR_SIRASI.indexOf(a.durum) - SATIR_SIRASI.indexOf(b.durum))

  return (
    <Modal title={`${pozisyon.kod}: Netsis kontrolü`} open onClose={props.onKapat} size="wide">
      <p className="netsis-ozet">
        Kasaya yazılacak <strong>{formatMoney(k.kasayaYazilacak)}</strong>
        {pozisyon.torba == null ? '' : `, torba ${formatMoney(pozisyon.torba)}`}
        {k.kasaNet !== k.kasayaYazilacak ? `, temsilci açığı ve fazlasından sonra kasadaki net artış ${formatMoney(k.kasaNet)}` : ''}.
        {k.alinmayan > 0 ? ` ${k.alinmayan} kayıt kapanmış başka bir hesaba ait olduğu için burada yok.` : ''}
      </p>
      <div className="queue-filters">
        <button className={`queue-chip ${secim ? '' : 'active'}`} type="button" onClick={() => setSecim(null)}>
          Tümü {Object.values(k.durumlar).reduce((a, b) => a + b, 0)}
        </button>
        {SATIR_SIRASI.filter(sayi).map((d) => (
          <button key={d} className={`queue-chip ${secim === d ? 'active' : ''}`} type="button" onClick={() => setSecim(d)}>
            {SATIR_DURUMU[d].ad} {sayi(d)}
          </button>
        ))}
      </div>
      {hata ? <div className="netsis-bildirim sorun">{hata}</div> : null}
      <div className="netsis-satirlar">
        <table className="mini-table">
          <thead>
            <tr>
              <th>Tür</th>
              <th>Belge no</th>
              <th>Cari</th>
              <th>İşlem</th>
              <th className="td-num">Tutar</th>
              <th className="td-num">Kasa</th>
              <th>Durum</th>
            </tr>
          </thead>
          <tbody>
            {!satirlar && !hata ? (
              <tr>
                <td colSpan={7}>Yükleniyor…</td>
              </tr>
            ) : null}
            {gorunen.map((s, i) => {
              const b = satirBelgesi(s, belgeler)
              // Yazılmış belgede kontrolün "kayıtlı" bilgisi yerine aktarımın sonucu gösterilir.
              const rozet = b ? BELGE_DURUMU[b.durum] : SATIR_DURUMU[s.durum]
              const mesaj = b && b.durum !== 'GERIALINDI' ? b.mesaj : s.mesaj
              return (
              <tr key={`${s.tur}|${s.belgeNo ?? ''}|${s.cariKod ?? ''}|${i}`}>
                <td>{TUR_ADI[s.tur]}</td>
                <td>{s.belgeNo ?? '-'}</td>
                <td>
                  {s.cariKod ?? '-'}
                  <div className="netsis-alt">{s.cariAd}</div>
                </td>
                <td>
                  {s.islem}
                  {s.odemeTipi ? <div className="netsis-alt">Ödeme tipi: {s.odemeTipi}</div> : null}
                </td>
                <td className="td-num">{formatMoney(s.tutar)}</td>
                <td className="td-num">{s.kasa ? formatMoney(s.kasa) : '-'}</td>
                <td className="netsis-mesaj">
                  <Rozet tur={rozet.tur} metin={rozet.ad} />
                  {s.degisiklik ? <div className="netsis-alt">{s.degisiklik}</div> : null}
                  {mesaj ? <div className="netsis-alt">{mesaj}</div> : null}
                </td>
              </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {(pozisyon.digerSirketler ?? []).map((x) => (
        <p key={x.sirket} className="netsis-alt">
          Bu pozisyonun {x.sirket} şirketinde de {x.sayi} belgesi var{x.canli ? ' (canlı)' : ''}. Hesap açılmadan önce orada da geri alınmalı.
        </p>
      ))}
      {props.yonetici && !suruyorMu(pozisyon) ? (
        <div className="netsis-gerialmalar">
          {geriAlinabilir(pozisyon) ? <GeriAl tarih={tarih} depo={depo} pozisyon={pozisyon.kod} sirket={props.sirket} canli={props.canli} sayi={(pozisyon.aktarim?.yazilan ?? 0) + (pozisyon.aktarim?.belirsiz ?? 0)} onBitti={props.onGeriAlindi} /> : null}
          {(pozisyon.digerSirketler ?? []).filter((x) => x.sayi > 0).map((x) => (
            <GeriAl key={x.sirket} tarih={tarih} depo={depo} pozisyon={pozisyon.kod} sirket={x.sirket} canli={x.canli} sayi={x.sayi} onBitti={props.onGeriAlindi} />
          ))}
        </div>
      ) : null}
    </Modal>
  )
}
