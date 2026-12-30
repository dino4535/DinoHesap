import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { netsisAktar, netsisDurum, netsisGecmis, netsisGunBelgeleri, netsisKontrol, type AktarimBelgesi, type AktarimIsi, type BelgeTuru, type GunDurumu, type KontrolSatiri, type PozisyonDurumu } from '../data/netsis'
import { depotLabel } from '../domain/depo'
import { formatDateTimeTr, formatDateTr, formatMoney } from '../domain/format'
import { GRUPLAR, POZISYON_GRUPLARI, TUR_ADI, aktarilabilir, aktarimOzeti, geriAlinabilir, aranan, belgeDokumu, isSonucu, kasaOzeti, pozisyonGruplari, pozisyonSonucu, suruyorMu, type BelgeGrubu, type PozisyonGrubu } from '../domain/netsisDurum'
import { BelgeTablosu, GeriAl, PozisyonBelgeleri, Rozet, type BelgeSuzgeci } from './NetsisBelgeler'
import { AktarOnayi } from './NetsisOnay'

type Sekme = 'pozisyonlar' | 'belgeler' | 'gecmis'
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
  const [incelenen, setIncelenen] = useState<string | null>(null)
  const [secili, setSecili] = useState<Set<string>>(new Set())
  const [onay, setOnay] = useState(false)
  const [bilgi, setBilgi] = useState('')
  const [takip, setTakip] = useState(0)
  const [sekme, setSekme] = useState<Sekme>('pozisyonlar')
  const [suzgec, setSuzgec] = useState<BelgeSuzgeci>({ tur: null, grup: null })
  const listeRef = useRef<HTMLDivElement>(null)
  const gun = veri?.anahtar === anahtar ? veri.gun : null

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
  const kontrolSuruyor = gun?.kontrolDurumu?.suruyor === true
  const suren = kontrolSuruyor || !!gun?.pozisyonlar.some(suruyorMu)
  useEffect(() => {
    if (!suren && takip <= 0) return
    const z = window.setTimeout(() => {
      void oku()
      setTakip((t) => (suren ? 6 : t - 1))
    }, 1500)
    return () => window.clearTimeout(z)
  }, [suren, takip, oku, veri])

  const pozisyonlar = useMemo(() => gun?.pozisyonlar ?? [], [gun])
  const secilenler = useMemo(() => pozisyonlar.filter((p) => secili.has(p.kod) && aktarilabilir(p)), [pozisyonlar, secili])
  // Belge listesi ve geçmiş yalnızca bir şey değişince yeniden istenir.
  const surum = `${anahtar}|${gun?.sirket ?? ''}|${pozisyonlar.map((p) => `${p.kontrol?.zaman ?? ''}${p.aktarim?.zaman ?? ''}${p.aktarim?.durum ?? ''}`).join()}`

  const bitenler = (l: Array<{ kod: string; neden: string }>, ne: string) => setBilgi(l.length > 0 ? `${ne}: ${l.map((x) => `${x.kod} (${x.neden})`).join(', ')}` : '')
  const aktar = async (uyarililar: boolean, sirketOnayi: string) => {
    if (!gun) return
    const r = await netsisAktar({ date: tarih, depot: depo, company: gun.sirket, positions: secilenler.map((p) => p.kod), includeWarnings: uyarililar, confirm: sirketOnayi })
    setVeri({ anahtar, gun: r })
    bitenler(r.baslamayan, 'Başlatılamayan pozisyonlar')
    setSecili(new Set())
    setTakip(6)
    setOnay(false)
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
  const belgelereGit = (tur: BelgeTuru | null, grup: BelgeGrubu | null) => {
    setSuzgec({ tur, grup })
    setSekme('belgeler')
    listeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }

  const kontrolluler = pozisyonlar.filter((p) => p.kontrol)
  const sonKontrol = kontrolluler.map((p) => p.kontrol!.zaman).sort().at(-1)
  const acik = pozisyonlar.find((p) => p.kod === incelenen && p.kontrol)
  const secilenOzet = aktarimOzeti(secilenler)
  const geriAlinacak = props.yonetici && gun && !gun.canli ? pozisyonlar.filter(geriAlinabilir) : []

  return (
    <div className="netsis">
      <div className="netsis-ust">
        <div className="netsis-alan">
          <label htmlFor="netsisTarih">Tarih</label>
          <select id="netsisTarih" value={tarih} onChange={(e) => props.onTarih(e.target.value)}>
            <option value="">Seçiniz</option>
            {props.tarihler.map((d) => (
              <option key={d} value={d}>{formatDateTr(d)}</option>
            ))}
          </select>
        </div>
        <div className="netsis-alan">
          <label htmlFor="netsisDepo">Depo</label>
          <select id="netsisDepo" value={depo} onChange={(e) => props.onDepo(e.target.value)} disabled={!tarih}>
            <option value="">Seçiniz</option>
            {props.depolar.map((d) => (
              <option key={d} value={d}>{depotLabel(d)}</option>
            ))}
          </select>
        </div>
        {gun ? (
          <div className="netsis-hedef">
            <span className={`netsis-sirket ${gun.canli ? 'canli' : ''}`}>{gun.sirket}</span>
            <span className="netsis-alt">
              {gun.canli ? 'Canlı şirket' : 'Test şirketi'}, otomatik aktarım {gun.otomatikAktar ? 'açık' : 'kapalı'}
            </span>
          </div>
        ) : null}
        <div className="netsis-ust-islem">
          {sonKontrol ? <span className="netsis-alt">Son kontrol<br />{formatDateTimeTr(sonKontrol)}</span> : null}
          <button className="btn btn-primary" type="button" onClick={kontrol} disabled={!anahtar || kontrolde || suren}>
            {kontrolde || kontrolSuruyor ? 'Kontrol ediliyor…' : 'Netsis ile kontrol et'}
          </button>
        </div>
      </div>

      {gun?.canli ? <div className="netsis-canli">Canlı şirket: {gun.sirket}. Aktarılan belgeler gerçek muhasebeye yazılır.</div> : null}
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      {gun?.kontrolDurumu?.hata && !hata && !kontrolde && !kontrolSuruyor ? (
        <div className="netsis-bildirim sorun" role="alert"><strong>Netsis kontrolü yapılamadı, bu yüzden aktarım bekliyor.</strong> {gun.kontrolDurumu.hata}</div>
      ) : null}
      {bilgi ? <div className="netsis-bildirim uyari">{bilgi}</div> : null}
      {gun?.uyarilar.map((u) => (
        <div key={u} className="netsis-bildirim uyari">{u}</div>
      ))}

      {!anahtar ? (
        <p className="netsis-bos">Önce tarih ve depo seçin.</p>
      ) : !gun ? (
        hata ? null : <p className="netsis-bos">Yükleniyor…</p>
      ) : pozisyonlar.length === 0 ? (
        <p className="netsis-bos">Bu gün ve depo için yüklenmiş dosya yok. Dosyayı Pozisyon Hesabı sayfasından yükleyin.</p>
      ) : (
        <>
          {kontrolluler.length > 0 ? (
            <Ozet pozisyonlar={pozisyonlar} onSec={belgelereGit} />
          ) : (
            <div className="netsis-panel netsis-ilk">
              <strong>
                {pozisyonlar.length} pozisyonda {pozisyonlar.reduce((t, p) => t + p.faturaSayisi, 0)} fatura ve {pozisyonlar.reduce((t, p) => t + p.tahsilatSayisi, 0)} tahsilat var
              </strong>
              <p>Hangilerinin yazılabileceğini görmek için "Netsis ile kontrol et" deyin. Kontrol Netsis'e bir şey yazmaz.</p>
            </div>
          )}
          <Surenler pozisyonlar={pozisyonlar} />

          <div className="netsis-panel netsis-liste" ref={listeRef}>
            <div className="netsis-sekmeler" role="tablist">
              {([['pozisyonlar', 'Pozisyonlar'], ['belgeler', 'Belgeler'], ['gecmis', 'İşlem geçmişi']] as const).map(([k, ad]) => (
                <button key={k} type="button" role="tab" aria-selected={sekme === k} onClick={() => setSekme(k)}>{ad}</button>
              ))}
            </div>
            {sekme === 'pozisyonlar' ? (
              <>
                <Pozisyonlar pozisyonlar={pozisyonlar} secili={secili} onSecili={setSecili} onIncele={setIncelenen} onHesap={props.onPozisyon} />
                {geriAlinacak.length > 1 && !suren ? (
                  <div className="netsis-gerialmalar liste">
                    <GeriAl
                      key={surum}
                      tarih={tarih}
                      depo={depo}
                      pozisyonlar={geriAlinacak.map((p) => p.kod)}
                      sirket={gun.sirket}
                      canli={false}
                      sayi={geriAlinacak.reduce((t, p) => t + (p.aktarim?.yazilan ?? 0) + (p.aktarim?.belirsiz ?? 0), 0)}
                      onBitti={(g) => {
                        setVeri({ anahtar, gun: g })
                        bitenler(g.baslamayan, 'Geri alınamayan pozisyonlar')
                        setTakip(6)
                      }}
                    />
                  </div>
                ) : null}
              </>
            ) : sekme === 'belgeler' ? (
              <GunBelgeleri tarih={tarih} depo={depo} surum={surum} suzgec={suzgec} onSuzgec={setSuzgec} onPozisyon={setIncelenen} />
            ) : (
              <Gecmis tarih={tarih} depo={depo} surum={surum} sirket={gun.sirket} />
            )}
          </div>

          {secilenler.length > 0 ? (
            <div className="netsis-secim-cubugu" role="region" aria-label="Seçilen pozisyonlar">
              <div>
                <strong>{secilenler.length} pozisyon seçili</strong>
                <span>
                  {secilenOzet.hazir} belge yazılacak{secilenOzet.uyari > 0 ? `, ${secilenOzet.uyari} uyarılı` : ''}. Kasadaki net artış {formatMoney(secilenOzet.kasaNet)}
                </span>
              </div>
              <button className="btn btn-secondary" type="button" onClick={() => setSecili(new Set())}>Seçimi kaldır</button>
              <button className="btn btn-primary" type="button" onClick={() => setOnay(true)}>{gun.sirket} şirketine aktar</button>
            </div>
          ) : null}
        </>
      )}

      {acik && gun ? (
        <PozisyonBelgeleri
          key={acik.kod}
          tarih={tarih}
          depo={depo}
          sirket={gun.sirket}
          canli={gun.canli === true}
          pozisyon={acik}
          yonetici={props.yonetici}
          onKapat={() => setIncelenen(null)}
          onGeriAlindi={(g) => {
            setVeri({ anahtar, gun: g })
            setTakip(6)
            setIncelenen(null)
          }}
        />
      ) : null}
      {onay && gun ? <AktarOnayi gun={gun} secilenler={secilenler} onKapat={() => setOnay(false)} onAktar={aktar} /> : null}
    </div>
  )
}

/** Günün dökümü: hangi türden kaç belge, ne kadar, hangi durumda; yanında kasa karşılaştırması. */
function Ozet(props: { pozisyonlar: PozisyonDurumu[]; onSec: (tur: BelgeTuru | null, grup: BelgeGrubu | null) => void }) {
  const d = belgeDokumu(props.pozisyonlar)
  const k = kasaOzeti(props.pozisyonlar)
  const tutar = (n: number) => (k.dahil > 0 ? formatMoney(n) : '-')
  const kontrolsuz = props.pozisyonlar.filter((p) => !p.kontrol?.guncel).length
  return (
    <div className="netsis-ozet-alan">
      <section className="netsis-panel netsis-dokum">
        <h2>Günün belgeleri</h2>
        <div className="netsis-serit" aria-hidden="true">
          {GRUPLAR.filter((g) => d.gruplar[g.grup].adet > 0).map((g) => (
            <span key={g.grup} className={g.tur} style={{ flexGrow: d.gruplar[g.grup].adet }} />
          ))}
        </div>
        <div className="netsis-kaydir">
          <table>
            <thead>
              <tr>
                <th></th>
                <th className="td-num">Adet</th>
                <th className="td-num">Tutar</th>
                {GRUPLAR.map((g) => (
                  <th key={g.grup} className="td-num"><i className={g.tur} />{g.ad}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...d.satirlar.map((s) => ({ ...s, ad: TUR_ADI[s.tur] as string, tur: s.tur as BelgeTuru | null })), { tur: null, ad: 'Toplam', gruplar: d.gruplar, toplam: d.toplam }].map((s) => (
                <tr key={s.ad}>
                  <th scope="row">{s.ad}</th>
                  <td className="td-num">{s.toplam.adet}</td>
                  <td className="td-num">{formatMoney(s.toplam.tutar)}</td>
                  {GRUPLAR.map((g) => (
                    <td key={g.grup} className="td-num">
                      {s.gruplar[g.grup].adet > 0 ? (
                        <button type="button" className={g.tur} title={`${formatMoney(s.gruplar[g.grup].tutar)}, listeyi aç`} onClick={() => props.onSec(s.tur, g.grup)}>{s.gruplar[g.grup].adet}</button>
                      ) : (
                        <span className="netsis-yok">0</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="netsis-alt">
          Yazılmaz: havale ve banka tahsilatları ile iptaller Netsis'e gönderilmez.
          {kontrolsuz > 0 ? ` ${kontrolsuz} pozisyonun kontrolü yok ya da eskidi; sayılar değişebilir.` : ''}
        </p>
      </section>
      <section className="netsis-panel netsis-kasa">
        <h2>Kasa</h2>
        <dl>
          <dt>Torba toplamı</dt>
          <dd>{tutar(k.torba)}</dd>
          <dt>Netsis kasası</dt>
          <dd>{tutar(k.kasa)}</dd>
          <dt>Temsilci açığı / fazlası</dt>
          <dd>{tutar(k.temsilci)}</dd>
          <dt className="son">Kasadaki net artış</dt>
          <dd className="son">{tutar(k.net)}</dd>
        </dl>
        <p className={`netsis-tutuyor ${k.dahil === 0 ? '' : k.fark ? 'sorun' : 'tamam'}`}>
          {k.dahil === 0 ? 'Karşılaştırmak için torbası girilmiş ve kontrolü güncel pozisyon yok.' : k.fark ? `Torba ile kasa arasında ${formatMoney(k.fark)} fark var.` : 'Torba ile kasa tutuyor.'}
          {k.dahil > 0 && k.haric > 0 ? ` ${k.haric} pozisyon bu toplamda yok.` : ''}
        </p>
      </section>
    </div>
  )
}

function Surenler(props: { pozisyonlar: PozisyonDurumu[] }) {
  const l = props.pozisyonlar.filter((p) => p.aktarim?.durum === 'SIRADA' || p.aktarim?.durum === 'SURUYOR')
  if (l.length === 0) return null
  const calisan = l.find((p) => p.aktarim!.durum === 'SURUYOR')
  const a = calisan?.aktarim
  return (
    <div className="netsis-panel netsis-suren" role="status">
      <div>
        <strong>{calisan ? `${calisan.kod} ${a!.tur === 'GERIAL' ? 'geri alınıyor' : 'aktarılıyor'}` : 'Aktarım sırada'}</strong>
        <span className="netsis-alt">{l.length > 1 ? `${l.length - (calisan ? 1 : 0)} pozisyon sırada. ` : ''}Bu sayfadan çıkabilirsiniz, işlem sürer.</span>
      </div>
      {a?.toplam ? (
        <>
          <progress value={a.islenen} max={a.toplam} />
          <span className="netsis-sayac">{a.islenen} / {a.toplam} belge</span>
        </>
      ) : null}
    </div>
  )
}

function Pozisyonlar(props: { pozisyonlar: PozisyonDurumu[]; secili: Set<string>; onSecili: (s: Set<string>) => void; onIncele: (kod: string) => void; onHesap: (kod: string) => void }) {
  const { pozisyonlar, secili, onSecili } = props
  const [grup, setGrup] = useState<PozisyonGrubu | null>(null)
  const [ara, setAra] = useState('')
  const l = useMemo(() => pozisyonlar.map((p) => ({ p, s: pozisyonSonucu(p), g: pozisyonGruplari(p) })), [pozisyonlar])
  const gorunen = l.filter((x) => (!grup || x.g.includes(grup)) && aranan(ara, x.p.kod, x.p.ad))
  const secilebilir = gorunen.filter((x) => aktarilabilir(x.p)).map((x) => x.p.kod)
  const hepsi = secilebilir.length > 0 && secilebilir.every((k) => secili.has(k))
  const sec = (kodlar: string[], evet: boolean) => {
    const y = new Set(secili)
    for (const k of kodlar) if (evet) y.add(k)
    else y.delete(k)
    onSecili(y)
  }
  return (
    <>
      <div className="netsis-suzgec">
        <div className="netsis-secenekler" role="group" aria-label="Pozisyon durumu">
          <button type="button" aria-pressed={!grup} onClick={() => setGrup(null)}>Hepsi <span>{l.length}</span></button>
          {POZISYON_GRUPLARI.map((x) => (
            <button key={x.grup} type="button" aria-pressed={grup === x.grup} onClick={() => setGrup(x.grup)}>
              {x.ad} <span>{l.filter((y) => y.g.includes(x.grup)).length}</span>
            </button>
          ))}
        </div>
        <input type="search" aria-label="Pozisyon ara" placeholder="Pozisyon ara" value={ara} onChange={(e) => setAra(e.target.value)} />
      </div>
      <div className="netsis-kaydir">
        <table className="netsis-tablo">
          <thead>
            <tr>
              <th className="netsis-secim-kutusu">
                <input type="checkbox" aria-label="Listedeki aktarılabilir pozisyonların tümünü seç" disabled={secilebilir.length === 0} checked={hepsi} onChange={(e) => sec(secilebilir, e.target.checked)} />
              </th>
              <th>Pozisyon</th>
              <th className="td-num">Fatura</th>
              <th className="td-num">Tahsilat</th>
              <th className="td-num">Torba</th>
              <th className="td-num">Netsis kasası</th>
              <th>Durum</th>
              <th><span className="netsis-gizli">İşlem</span></th>
            </tr>
          </thead>
          <tbody>
            {gorunen.length === 0 ? (
              <tr>
                <td colSpan={8} className="netsis-bos-satir">Bu süzgece uyan pozisyon yok.</td>
              </tr>
            ) : null}
            {gorunen.map(({ p, s }) => {
              const d = p.kontrol ? belgeDokumu([p]).satirlar : null
              const fark = p.torba != null && p.kontrol?.guncel && !p.yenidenKaydet ? Math.round((p.kontrol.kasayaYazilacak - p.torba) * 100) / 100 : 0
              const a = p.aktarim
              const kutu = aktarilabilir(p)
              return (
                <tr key={p.kod} className={secili.has(p.kod) && kutu ? 'secili' : ''}>
                  <td className="netsis-secim-kutusu">
                    <input type="checkbox" aria-label={`${p.kod} seç`} disabled={!kutu} checked={kutu && secili.has(p.kod)} onChange={(e) => sec([p.kod], e.target.checked)} />
                  </td>
                  <td>
                    <strong>{p.kod}</strong>
                    <div className="netsis-alt">{p.ad}</div>
                  </td>
                  <td className="td-num">
                    {d?.[0].toplam.adet ? formatMoney(d[0].toplam.tutar) : '-'}
                    <div className="netsis-alt">{p.faturaSayisi} adet</div>
                  </td>
                  <td className="td-num">
                    {d?.[1].toplam.adet ? formatMoney(d[1].toplam.tutar) : '-'}
                    <div className="netsis-alt">{p.tahsilatSayisi} adet</div>
                  </td>
                  <td className="td-num">{p.torba == null ? '-' : formatMoney(p.torba)}</td>
                  <td className="td-num">
                    {p.kontrol ? formatMoney(p.kontrol.kasayaYazilacak) : '-'}
                    {fark ? <div className="netsis-fark">Fark {formatMoney(fark)}</div> : null}
                  </td>
                  <td className="netsis-durum">
                    <Rozet tur={s.tur} metin={s.metin} />
                    {a?.durum === 'SURUYOR' && a.toplam ? <progress value={a.islenen} max={a.toplam} aria-label={`${p.kod} ilerlemesi`} /> : null}
                    {s.ayrinti ? <div className="netsis-alt">{s.ayrinti}</div> : null}
                    {p.yenidenKaydet ? <div className="netsis-alt">Dosya değişti, hesabı yeniden kaydedin.</div> : p.hesap !== 'COMPLETED' && s.tur !== 'bekliyor' ? <div className="netsis-alt">Hesabı kapanmadı.</div> : null}
                    {(p.digerSirketler ?? []).map((x) => (
                      <div key={x.sirket} className="netsis-alt">{x.suruyor ? `${x.sirket}: işlem sürüyor` : `${x.sirket} şirketinde ${x.sayi} belgesi var`}</div>
                    ))}
                    {a && !suruyorMu(p) ? <div className="netsis-alt">{a.kullanici}, {formatDateTimeTr(a.zaman)}</div> : null}
                  </td>
                  <td className="netsis-islem">
                    {p.hesap !== 'COMPLETED' ? <button className="btn btn-secondary" type="button" onClick={() => props.onHesap(p.kod)}>Hesabı kapat</button> : null}
                    {p.kontrol ? <button className="btn btn-secondary" type="button" onClick={() => props.onIncele(p.kod)}>Belgeler</button> : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

function GunBelgeleri(props: { tarih: string; depo: string; surum: string; suzgec: BelgeSuzgeci; onSuzgec: (s: BelgeSuzgeci) => void; onPozisyon: (kod: string) => void }) {
  const { tarih, depo, surum } = props
  const [veri, setVeri] = useState<{ gun: string; satirlar: KontrolSatiri[]; belgeler: AktarimBelgesi[] } | null>(null)
  const [hata, setHata] = useState('')
  const gun = `${tarih}|${depo}`
  useEffect(() => {
    let gecerli = true
    netsisGunBelgeleri(tarih, depo).then(
      (x) => {
        if (!gecerli) return
        setVeri({ gun: `${tarih}|${depo}`, ...x })
        setHata('')
      },
      (e) => gecerli && setHata(hataMetni(e)),
    )
    return () => {
      gecerli = false
    }
  }, [tarih, depo, surum])
  if (hata) return <div className="netsis-bildirim sorun" role="alert">{hata}</div>
  if (veri?.gun !== gun) return <p className="netsis-bos">Yükleniyor…</p>
  if (veri.satirlar.length === 0) return <p className="netsis-bos">Belgeler kontrolden sonra burada listelenir.</p>
  return <BelgeTablosu satirlar={veri.satirlar} belgeler={veri.belgeler} suzgec={props.suzgec} onSuzgec={props.onSuzgec} pozisyonGoster onPozisyon={props.onPozisyon} />
}

function Gecmis(props: { tarih: string; depo: string; surum: string; sirket: string }) {
  const { tarih, depo, surum } = props
  const [veri, setVeri] = useState<{ gun: string; isler: AktarimIsi[] } | null>(null)
  const [hata, setHata] = useState('')
  useEffect(() => {
    let gecerli = true
    netsisGecmis(tarih, depo).then(
      (isler) => {
        if (!gecerli) return
        setVeri({ gun: `${tarih}|${depo}`, isler })
        setHata('')
      },
      (e) => gecerli && setHata(hataMetni(e)),
    )
    return () => {
      gecerli = false
    }
  }, [tarih, depo, surum])
  if (hata) return <div className="netsis-bildirim sorun" role="alert">{hata}</div>
  if (veri?.gun !== `${tarih}|${depo}`) return <p className="netsis-bos">Yükleniyor…</p>
  if (veri.isler.length === 0) return <p className="netsis-bos">Bu gün için henüz aktarım yapılmadı.</p>
  return (
    <div className="netsis-kaydir">
      <table className="netsis-tablo">
        <thead>
          <tr>
            <th>Zaman</th>
            <th>Pozisyon</th>
            <th>İşlem</th>
            <th className="td-num">Belge</th>
            <th>Kullanıcı</th>
            <th>Sonuç</th>
          </tr>
        </thead>
        <tbody>
          {veri.isler.map((x) => {
            const s = isSonucu(x)
            return (
              <tr key={x.id}>
                <td>{formatDateTimeTr(x.baslangic)}</td>
                <td><strong>{x.pozisyon}</strong></td>
                <td>
                  {x.tur === 'GERIAL' ? 'Geri alma' : 'Aktarım'}
                  {x.sirket !== props.sirket ? <div className="netsis-alt">{x.sirket}</div> : null}
                </td>
                <td className="td-num">{x.toplam ?? '-'}</td>
                <td>{x.kullanici}</td>
                <td className="netsis-durum">
                  <Rozet tur={s.tur} metin={s.ad} />
                  {x.gerekce ? <div className="netsis-alt">Neden: {x.gerekce}</div> : null}
                  {x.mesaj ? <div className="netsis-alt">{x.mesaj}</div> : null}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
