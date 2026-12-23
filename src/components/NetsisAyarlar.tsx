import { useEffect, useState } from 'react'
import { netsisAyarOku, netsisAyarYaz, netsisDogrula, netsisTanimlar, type NetsisAyar, type SubeAyari, type Tanim } from '../data/netsis'
import { formatDateTr } from '../domain/format'
import { ZORUNLU_ALANLAR, ayarDegisti, eksikAlanlar } from '../domain/netsisDurum'

const DEPOLAR = [['DIST2F', 'Manisa'], ['DIST2K', 'İzmir'], ['DIST28', 'Salihli']] as const
const DEPO_ADI = Object.fromEntries(DEPOLAR) as Record<string, string>
const ODEME = [['Nakit', 'Nakit'], ['Havale', 'Havale'], ['NakitVeHavale', 'Nakit ve havale birlikte'], ['Vadeli', 'Vadeli']] as const
const BOLUMLER = [['sirket', 'Şirket ve aktarım'], ['depolar', 'Depolar'], ['odeme', 'Ödeme kodları'], ['dogrula', 'Kayıt doğrulama']] as const
type Bolum = (typeof BOLUMLER)[number][0]
type Tanimlar = { kasalar: Tanim[]; odemeKodlari: Tanim[] }
const hataMetni = (e: unknown) => (e instanceof Error ? e.message : 'Beklenmeyen hata')

export function NetsisAyarlar(props: { tarih: string; depo: string; onKapat: () => void }) {
  const [ilk, setIlk] = useState<NetsisAyar | null>(null)
  const [ayar, setAyar] = useState<NetsisAyar | null>(null)
  const [sirketler, setSirketler] = useState<string[]>([])
  const [yazilabilir, setYazilabilir] = useState<string[]>([])
  const [tanim, setTanim] = useState<{ sirket: string; veri: Tanimlar | null; hata: string } | null>(null)
  const [bolum, setBolum] = useState<Bolum>('sirket')
  const [depo, setDepo] = useState<string>(DEPO_ADI[props.depo] ? props.depo : DEPOLAR[0][0])
  const [hata, setHata] = useState('')
  const [kaydedildi, setKaydedildi] = useState(false)
  const [mesgul, setMesgul] = useState(false)
  const [onay, setOnay] = useState('')
  const [cikis, setCikis] = useState(false)

  useEffect(() => {
    netsisAyarOku().then(
      (x) => {
        setIlk(x.ayar)
        setAyar(x.ayar)
        setSirketler(x.sirketler)
        setYazilabilir(x.yazilabilir)
        if (x.sirketler.length === 0) setHata('Netsis servisine ulaşılamadı, şirket listesi alınamadı.')
      },
      (e) => setHata(hataMetni(e)),
    )
  }, [])

  // Kasa ve ödeme kodu adları seçilen şirketten kendiliğinden gelir; gelmezse kodlar elle yazılır.
  const sirket = ayar && sirketler.includes(ayar.sirket) ? ayar.sirket : ''
  useEffect(() => {
    if (!sirket) return
    let gecerli = true
    netsisTanimlar(sirket).then(
      (veri) => gecerli && setTanim({ sirket, veri, hata: '' }),
      (e) => gecerli && setTanim({ sirket, veri: null, hata: hataMetni(e) }),
    )
    return () => {
      gecerli = false
    }
  }, [sirket])

  if (!ayar || !ilk)
    return (
      <div className="netsis">
        <button className="netsis-baglanti" type="button" onClick={props.onKapat}>Aktarım ekranına dön</button>
        {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : <p className="netsis-bos">Yükleniyor…</p>}
      </div>
    )

  const degisti = ayarDegisti(ilk, ayar)
  const canli = !/^TEST/i.test(ayar.sirket)
  const canliOnayGerek = canli && ayar.otomatikAktar === true && !(ilk.sirket === ayar.sirket && ilk.otomatikAktar)
  const eksikDepolar = DEPOLAR.filter(([k]) => ayar.depolar[k] && eksikAlanlar(ayar.depolar[k]).length > 0)
  const tanimlar = tanim?.sirket === ayar.sirket ? tanim.veri : null
  const guncelle = (a: NetsisAyar) => {
    setAyar(a)
    setKaydedildi(false)
    setHata('')
    setCikis(false)
  }
  const kaydet = async () => {
    setMesgul(true)
    setHata('')
    try {
      const r = await netsisAyarYaz(ayar, onay.trim())
      setIlk(r.ayar)
      setAyar(r.ayar)
      setOnay('')
      setCikis(false)
      setKaydedildi(true)
    } catch (e) {
      setHata(hataMetni(e))
    } finally {
      setMesgul(false)
    }
  }

  return (
    <div className="netsis">
      <div className="netsis-ayar-ust">
        <button className="btn btn-secondary" type="button" onClick={() => (degisti ? setCikis(true) : props.onKapat())}>Aktarım ekranına dön</button>
        <h2>Netsis ayarları</h2>
      </div>
      <div className="netsis-ayar-govde">
        <nav className="netsis-ayar-menu" aria-label="Ayar bölümleri">
          {BOLUMLER.map(([k, ad]) => (
            <button key={k} type="button" aria-current={bolum === k ? 'page' : undefined} onClick={() => setBolum(k)}>
              {ad}
              {k === 'depolar' && eksikDepolar.length > 0 ? <em>Eksik</em> : null}
            </button>
          ))}
        </nav>
        <section className="netsis-panel netsis-ayar-bolum">
          {bolum === 'sirket' ? (
            <SirketBolumu ayar={ayar} sirketler={sirketler} yazilabilir={yazilabilir} canli={canli} onayGerek={canliOnayGerek} onay={onay} onOnay={setOnay} onAyar={guncelle} />
          ) : bolum === 'depolar' ? (
            <>
              <h3>Depolar</h3>
              <p className="netsis-alt">Her deponun faturaları kendi şubesine, nakdi kendi kasasına yazılır.</p>
              <div className="netsis-secenekler" role="group" aria-label="Depo">
                {DEPOLAR.map(([k, ad]) => (
                  <button key={k} type="button" aria-pressed={depo === k} onClick={() => setDepo(k)}>
                    {ad}{eksikDepolar.some(([x]) => x === k) ? <em>Eksik</em> : null}
                  </button>
                ))}
              </div>
              {tanim?.hata ? <div className="netsis-bildirim uyari">Kasa listesi alınamadı, kodları elle yazabilirsiniz. {tanim.hata}</div> : null}
              <DepoAlanlari key={depo} ad={DEPO_ADI[depo]} deger={ayar.depolar[depo]} kasalar={tanimlar?.kasalar ?? null} onDegis={(x) => guncelle({ ...ayar, depolar: { ...ayar.depolar, [depo]: { ...ayar.depolar[depo], ...x } } })} />
            </>
          ) : bolum === 'odeme' ? (
            <>
              <h3>Ödeme kodları</h3>
              <p className="netsis-alt">Faturaya, ödeme tipine göre yazılacak Netsis ödeme kodu.</p>
              {tanim?.hata ? <div className="netsis-bildirim uyari">Ödeme kodları alınamadı, elle yazabilirsiniz. {tanim.hata}</div> : null}
              <div className="netsis-form">
                {ODEME.map(([k, ad]) => {
                  const deger = ayar.odemeKodlari[k] ?? ''
                  const yaz = (v: string) => guncelle({ ...ayar, odemeKodlari: { ...ayar.odemeKodlari, [k]: v } })
                  return (
                    <div key={k} className="netsis-alan">
                      <label htmlFor={`odeme${k}`}>{ad}</label>
                      {tanimlar ? (
                        <select id={`odeme${k}`} value={deger} onChange={(e) => yaz(e.target.value)}>
                          <option value="">Kod yazma</option>
                          {deger && !tanimlar.odemeKodlari.some((x) => x.kod === deger) ? <option value={deger}>{deger} (Netsis'te yok)</option> : null}
                          {tanimlar.odemeKodlari.map((x) => (
                            <option key={x.kod} value={x.kod}>{x.kod} {x.ad}</option>
                          ))}
                        </select>
                      ) : (
                        <input id={`odeme${k}`} value={deger} onChange={(e) => yaz(e.target.value)} />
                      )}
                    </div>
                  )
                })}
              </div>
            </>
          ) : (
            <Dogrulama tarih={props.tarih} depo={props.depo} sirket={ilk.sirket} degisti={degisti} />
          )}
        </section>
      </div>
      {degisti || kaydedildi || hata ? (
        <div className={`netsis-secim-cubugu ${cikis ? 'uyari' : ''}`} role="status">
          <div>
            <strong>{hata ? 'Sorun var' : degisti ? 'Kaydedilmemiş değişiklik var' : 'Ayarlar kaydedildi'}</strong>
            <span>
              {hata || (!degisti ? 'Değişen ayarlarla yazmak için aktarım ekranında yeniden kontrol edin.' : eksikDepolar.length > 0 ? `Zorunlu alanı boş depo: ${eksikDepolar.map(([, ad]) => ad).join(', ')}` : cikis ? 'Çıkmadan önce kaydedin ya da vazgeçin.' : canliOnayGerek && onay.trim() !== ayar.sirket ? 'Canlı şirkette otomatik aktarımı onaylamanız gerekiyor.' : '')}
            </span>
          </div>
          {degisti ? (
            <>
              <button
                className="btn btn-secondary"
                type="button"
                disabled={mesgul}
                onClick={() => {
                  guncelle(ilk)
                  setOnay('')
                  if (cikis) props.onKapat()
                }}
              >
                Vazgeç
              </button>
              <button className="btn btn-primary" type="button" disabled={mesgul || eksikDepolar.length > 0 || (canliOnayGerek && onay.trim() !== ayar.sirket)} onClick={kaydet}>
                {mesgul ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function SirketBolumu(props: { ayar: NetsisAyar; sirketler: string[]; yazilabilir: string[]; canli: boolean; onayGerek: boolean; onay: string; onOnay: (x: string) => void; onAyar: (a: NetsisAyar) => void }) {
  const { ayar } = props
  return (
    <>
      <h3>Netsis şirketi</h3>
      <p className="netsis-alt">Belgeler seçilen şirkete yazılır. Listede yalnızca sunucuda açılmış şirketler vardır.</p>
      <div className="netsis-sirketler" role="radiogroup" aria-label="Netsis şirketi">
        {Array.from(new Set([ayar.sirket, ...props.sirketler])).map((s) => {
          const test = /^TEST/i.test(s)
          return (
            <label key={s} className={ayar.sirket === s ? 'secili' : ''}>
              <input type="radio" name="netsisSirket" checked={ayar.sirket === s} onChange={() => props.onAyar({ ...ayar, sirket: s, otomatikAktar: false })} />
              <span>
                <strong>{s}</strong>
                <span className="netsis-alt">{test ? 'Test şirketi' : 'Canlı şirket, gerçek muhasebe'}{props.yazilabilir.includes(s) ? '' : ', yalnızca kontrol edilebilir'}</span>
              </span>
            </label>
          )
        })}
      </div>
      <h3>Otomatik aktarım</h3>
      <label className="netsis-onay-kutu">
        <input type="checkbox" checked={ayar.otomatikAktar === true} disabled={!props.yazilabilir.includes(ayar.sirket)} onChange={(e) => props.onAyar({ ...ayar, otomatikAktar: e.target.checked })} />
        <span>
          Hesap kapanınca kendiliğinden aktar
          <span className="netsis-alt">Yalnızca hatası ve uyarısı olmayan, torbası tutan pozisyon aktarılır. Diğerleri aktarım ekranında bekler. Şirket değişince kapanır.</span>
        </span>
      </label>
      {props.onayGerek ? (
        <div className="netsis-onay-sirket">
          <div className="netsis-canli">Hesap kapanınca belgeler sorulmadan gerçek muhasebeye yazılır.</div>
          <label htmlFor="otomatikOnay">Onaylamak için şirket adını yazın: {ayar.sirket}</label>
          <input id="otomatikOnay" value={props.onay} onChange={(e) => props.onOnay(e.target.value)} autoComplete="off" />
        </div>
      ) : null}
    </>
  )
}

function DepoAlanlari(props: { ad: string; deger: SubeAyari | undefined; kasalar: Tanim[] | null; onDegis: (x: Partial<SubeAyari>) => void }) {
  const { deger, kasalar } = props
  const v = (k: keyof SubeAyari) => String(deger?.[k] ?? '')
  const alan = (k: keyof SubeAyari, baslik: string, aciklama?: string) => {
    const eksik = !!deger && ZORUNLU_ALANLAR.includes(k) && v(k).trim() === ''
    return (
      <div className={`netsis-alan ${eksik ? 'eksik' : ''}`}>
        <label htmlFor={`depo-${k}`}>{baslik}</label>
        <input id={`depo-${k}`} value={v(k)} aria-invalid={eksik} aria-describedby={`depo-${k}-not`} onChange={(e) => props.onDegis({ [k]: e.target.value } as Partial<SubeAyari>)} />
        <span id={`depo-${k}-not`} className="netsis-alt">{eksik ? 'Bu alan zorunlu.' : aciklama}</span>
      </div>
    )
  }
  const kasaSubesi = v('kasaSubesi') || v('sube')
  const secili = kasalar?.find((k) => k.kod === v('kasa') && String(k.sube ?? '') === kasaSubesi)
  return (
    <>
      {deger ? null : <div className="netsis-bildirim uyari">{props.ad} deposunun ayarı girilmemiş; bu deponun belgeleri aktarılamaz.</div>}
      <fieldset>
        <legend>{props.ad} kasası</legend>
        {kasalar ? (
          <div className="netsis-form tek">
            <div className={`netsis-alan ${secili || !deger ? '' : 'eksik'}`}>
              <label htmlFor="depo-kasa">Kasa</label>
              <select
                id="depo-kasa"
                value={secili ? `${secili.kod}|${secili.sube ?? ''}` : ''}
                onChange={(e) => {
                  const [kasa, sube] = e.target.value.split('|')
                  props.onDegis({ kasa, ...(sube ? { kasaSubesi: Number(sube) } : {}) })
                }}
              >
                {secili ? null : <option value="">{v('kasa') ? `${v('kasa')} (bu kasa Netsis'te bulunamadı)` : 'Kasa seçin'}</option>}
                {kasalar.map((k) => (
                  <option key={`${k.kod}|${k.sube ?? ''}`} value={`${k.kod}|${k.sube ?? ''}`}>{k.kod} {k.ad}{k.sube == null ? '' : ` (şube ${k.sube})`}</option>
                ))}
              </select>
              <span className="netsis-alt">Nakit fatura ve tahsilatlar bu kasaya girer.</span>
            </div>
          </div>
        ) : (
          <div className="netsis-form">
            {alan('kasa', 'Kasa kodu')}
            {alan('kasaSubesi', 'Kasa şubesi', 'Boşsa faturanın şubesi kullanılır.')}
          </div>
        )}
      </fieldset>
      <fieldset>
        <legend>Fatura</legend>
        <div className="netsis-form uc">
          {alan('sube', 'Şube no')}
          {alan('depo', 'Depo no')}
          {alan('proje', 'Proje kodu')}
        </div>
      </fieldset>
      <fieldset>
        <legend>Muhasebe hesapları</legend>
        <div className="netsis-form">
          {alan('satisHesabi', 'Satış')}
          {alan('kdvHesabi', 'Hesaplanan KDV')}
          {alan('ozelMatrahHesabi', 'Özel matrah KDV')}
          {alan('cariHesapOneki', 'Yeni müşteri hesabının başı', "Netsis'te olmayan müşteri açılırken kullanılır.")}
        </div>
      </fieldset>
    </>
  )
}

function Dogrulama(props: { tarih: string; depo: string; sirket: string; degisti: boolean }) {
  const [rapor, setRapor] = useState<string[] | null>(null)
  const [hata, setHata] = useState('')
  const [mesgul, setMesgul] = useState(false)
  const hazir = !!props.tarih && !!props.depo && !props.degisti
  return (
    <>
      <h3>Kayıt doğrulama</h3>
      <p className="netsis-ozet">
        Seçili günden örnek belgeleri {props.sirket} şirketine yazar, Netsis'te elle girilmiş benzer kayıtlarla karşılaştırır ve hepsini geri alır. Netsis'te kayıt kalmaz. İlk kurulumda ve hesap kodları değişince çalıştırın.
      </p>
      <button
        className="btn btn-secondary"
        type="button"
        disabled={!hazir || mesgul}
        onClick={async () => {
          setMesgul(true)
          setHata('')
          try {
            setRapor(await netsisDogrula(props.tarih, props.depo))
          } catch (e) {
            setHata(hataMetni(e))
          } finally {
            setMesgul(false)
          }
        }}
      >
        {mesgul ? 'Karşılaştırılıyor…' : props.tarih && props.depo ? `${formatDateTr(props.tarih)} ${DEPO_ADI[props.depo] ?? props.depo} ile karşılaştır` : 'Karşılaştır'}
      </button>
      {!hazir ? <p className="netsis-alt">{props.degisti ? 'Önce değişiklikleri kaydedin.' : 'Önce aktarım ekranında tarih ve depo seçin.'}</p> : null}
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      {rapor ? (
        <>
          <p className="netsis-ozet">Farkların hepsi hata değildir; raporu muhasebeyle birlikte inceleyin.</p>
          <pre className="netsis-rapor">{rapor.join('\n')}</pre>
        </>
      ) : null}
    </>
  )
}
