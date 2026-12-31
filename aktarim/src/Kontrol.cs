using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace DinoAktarim
{
    /// <summary>Hesap kapatmadaki düzeltme satırı.</summary>
    public class EkKayit { public string Id, Tip, CariKod, CariAd; public decimal Tutar; }
    public class PozisyonIstegi { public string Kod; public List<EkKayit> Ekler = new List<EkKayit>(); /// <summary>Kaydedilmiş mutabakattaki torba; hesap kaydedilmemişse null.</summary>
        public decimal? Torba; }
    /// <summary>Netsis'teki bir fatura. Yon: 1 satış, 2 alış. Tipi: 1 kapalı, 2 açık, 4 iade.</summary>
    public class NetsisFaturasi { public int Sube, Tipi; public string Yon, No, GibNo, CariKod, CariAd, VergiNo, Tarih; public decimal Tutar; }
    /// <summary>Nolar doluysa tarih aralığına bakılmaz.</summary>
    public class FaturaListesiIstegi { public string Sirket, Yon, Bas, Bit; public List<string> Nolar; }
    public class FaturaSorgusu { public string Sirket; public List<string> Nolar; }
    public class KontrolIstegi
    {
        public string Sirket; public DateTime Tarih; public SubeAyari Sube; public Dictionary<OdemeTipi, string> OdemeKodlari = new Dictionary<OdemeTipi, string>();
        public SatisDosyasi Dosya; public List<PozisyonIstegi> Pozisyonlar = new List<PozisyonIstegi>();
    }

    public class AktarimIstegi : KontrolIstegi { /// <summary>Uyarılı belgeler de yazılsın mı? Kullanıcının açık isteğidir.</summary>
        public bool Uyarililar; }
    public class GeriAlIstegi { public string Sirket; public SubeAyari Sube; public List<BelgeAnahtari> Belgeler = new List<BelgeAnahtari>(); }

    public class KontrolSatiri { public string Tur, BelgeNo, CariKod, CariAd, Islem, OdemeTipi, Durum, Mesaj, Degisiklik; public decimal Tutar, Kasa; }
    public class PozisyonSonucu
    {
        public string Kod; public decimal KasayaYazilacak, KasaNet; public decimal? Torba; public bool TorbaTutuyor;
        public List<string> Sorunlar = new List<string>(); public Dictionary<string, int> Durumlar = new Dictionary<string, int>(); public List<KontrolSatiri> Satirlar = new List<KontrolSatiri>();
    }
    public class KontrolSonucu { public string Sirket; public List<string> Uyarilar = new List<string>(); public List<PozisyonSonucu> Pozisyonlar = new List<PozisyonSonucu>(); }

    /// <summary>Bir günün belgelerini Netsis'e karşı kontrol eder. Yalnızca okur.</summary>
    public static class KontrolServisi
    {
        const string Gelmeyen = "GELMEYEN_HAVALE_NAKIT", Acik = "ACIK", Fazla = "FAZLA";

        /// <summary>Düzeltmenin kasa fiş numarası: aynı satır her seferinde aynı numarayı alır, böylece iki kez yazılamaz.</summary>
        public static string FisNo(EkKayit e, DateTime tarih)
        {
            var on = e.Tip == Gelmeyen ? "GH" : e.Tip == Acik ? "TA" : "TF"; var h = SHA256.HashData(Encoding.UTF8.GetBytes(e.Id ?? ""));
            return on + tarih.ToString("yyMMdd") + Convert.ToHexString(h).Substring(0, 7);
        }

        /// <summary>Kontrol edilmiş günün satırları; aktarım aynı satırlarla sürer.</summary>
        internal sealed class Gun
        {
            public KontrolSonucu Sonuc; public AktarimServisi Servis; public List<FaturaSatiri> Faturalar; public List<TahsilatSatiri> Tahsilatlar;
            public List<(string poz, EkKayit e, TahsilatSatiri s)> Ekler; public Dictionary<EkKayit, KontrolSatiri> Aciklar = new Dictionary<EkKayit, KontrolSatiri>();
        }

        public static KontrolSonucu Calistir(KontrolIstegi i, INetsisOturum netsis, Ayarlar a) => Coz(i, netsis, a).Sonuc;

        internal static Gun Coz(KontrolIstegi i, INetsisOturum netsis, Ayarlar a)
        {
            a.OdemeKodlari = i.OdemeKodlari ?? new Dictionary<OdemeTipi, string>(); i.Sube.BosHesaplariDoldur(); var sonuc = new KontrolSonucu { Sirket = i.Sirket };
            var degisim = new Dictionary<object, string>(ReferenceEqualityComparer.Instance);
            foreach (var x in i.Dosya.INVOICES) if (Duzeltme.Uygula(x) is string m) degisim[x] = m;
            foreach (var x in i.Dosya.COLLECTIONS) if (Duzeltme.Uygula(x) is string m) degisim[x] = m;
            var f = i.Dosya.INVOICES.Select(x => new FaturaSatiri { Kaynak = x }).ToList(); var t = i.Dosya.COLLECTIONS.Select(x => new TahsilatSatiri { Kaynak = x }).ToList();

            // Gelmeyen havale ve temsilci fazlası kasaya giriş olduğu için tahsilatlarla aynı denetimden geçer.
            var ek = new List<(string poz, EkKayit e, TahsilatSatiri s)>();
            foreach (var p in i.Pozisyonlar)
                foreach (var e in p.Ekler.Where(e => e.Tutar != 0))
                {
                    e.Tip = (e.Tip ?? "").Trim().ToUpperInvariant(); TahsilatSatiri s = null;
                    if (e.Tip == Gelmeyen || e.Tip == Fazla) t.Add(s = new TahsilatSatiri { Kaynak = new DosyaTahsilat { CODE = FisNo(e, i.Tarih), POSITION = new Kod { CODE = p.Kod }, ISSUEDATE = i.Tarih, AMOUNT = Math.Abs(e.Tutar),
                        PAYMENTFORM = new Kod { CODE = "VADETAH", DESCRIPTION = e.Tip == Gelmeyen ? "Gelmeyen havale, nakit" : "Temsilci fazlası" }, CUSTOMER = new Musteri { CODE = e.CariKod?.Trim(), REGISTEREDNAME = e.CariAd } } });
                    ek.Add((p.Kod, e, s));
                }

            if (netsis is SqlOturum q)
            {
                if (q.HedefDenetle() is string u) sonuc.Uyarilar.Add(u);
                var eksik = q.TanimsizPlasiyerler(f.Cast<Satir>().Concat(t).Select(x => x.Pozisyon).Where(x => x != "(boş)")); if (eksik.Count > 0) sonuc.Uyarilar.Add("Netsis'te plasiyer kartı olmayan pozisyonlar: " + string.Join(", ", eksik));
            }
            var sv = new AktarimServisi(netsis, a, i.Sube, i.Sirket); sv.Kontrol(f, t);
            if (sv.FiyatFarklari.Count > 0) sonuc.Uyarilar.Add("Stok kartındaki Satış Fiyatı 4 dosyadan farklı: " + string.Join("; ", sv.FiyatFarklari.Take(10).Select(x => $"{x.Key} Netsis {x.Value.netsis:N2}, dosya {x.Value.dosya:N2}")) + (sv.FiyatFarklari.Count > 10 ? $" ve {sv.FiyatFarklari.Count - 10} ürün daha" : ""));
            var gun = new Gun { Sonuc = sonuc, Servis = sv, Faturalar = f, Tahsilatlar = t, Ekler = ek }; var cikislar = netsis.KasaCikislari(ek.Where(x => x.e.Tip == Acik).Select(x => FisNo(x.e, i.Tarih)).ToList());
            var acikCariler = netsis.Cariler(ek.Where(x => x.e.Tip == Acik && !string.IsNullOrWhiteSpace(x.e.CariKod)).Select(x => x.e.CariKod.Trim()).Distinct().ToList());

            foreach (var p in i.Pozisyonlar)
            {
                var r = new PozisyonSonucu { Kod = p.Kod, Torba = p.Torba }; sonuc.Pozisyonlar.Add(r);
                foreach (var s in f.Where(s => s.Pozisyon == p.Kod)) r.Satirlar.Add(Satir("fatura", s, Duzeltme.KasayaGiren(s.Kaynak), degisim, s.Kaynak, Kurallar.OdemeTipiBul(s.Kaynak).Ad()));
                foreach (var s in t.Where(s => s.Pozisyon == p.Kod && !ek.Any(x => x.s == s))) r.Satirlar.Add(Satir("tahsilat", s, Duzeltme.KasayaGiren(s.Kaynak), degisim, s.Kaynak, null));
                foreach (var (_, e, s) in ek.Where(x => x.poz == p.Kod))
                {
                    if (s != null) { r.Satirlar.Add(Satir("duzeltme", s, s.Tutar, degisim, e, null)); continue; }
                    var y = new KontrolSatiri { Tur = "duzeltme", CariKod = e.CariKod?.Trim(), CariAd = e.CariAd, Tutar = Math.Abs(e.Tutar) }; r.Satirlar.Add(y);
                    if (e.Tip != Acik) { y.Islem = e.Tip == "HATALI_TAHSILAT" ? "Hatalı tahsilat" : "Diğer düzeltme"; y.Durum = Durum.Haric.ToString(); y.Mesaj = "Netsis'e yazılmaz"; continue; }
                    y.BelgeNo = FisNo(e, i.Tarih); y.Islem = "Temsilci açığı (kasa çıkışı)"; y.Kasa = -y.Tutar; gun.Aciklar[e] = y;
                    (y.Durum, y.Mesaj) = string.IsNullOrEmpty(y.CariKod) ? (Durum.Hata.ToString(), "Personel carisi seçilmemiş") : cikislar.Contains(y.BelgeNo + "|" + y.CariKod) ? (Durum.Aktarilmis.ToString(), "Kasada kayıtlı") : acikCariler.Contains(y.CariKod) ? (Durum.Hazir.ToString(), "") : (Durum.Hata.ToString(), "Cari Netsis'te yok");
                }
                // Torba, müşteriden alınması gereken nakittir: temsilci açığı ve fazlası dışında kasaya girenlerin toplamı.
                bool Temsilci(KontrolSatiri y) => y.Tur == "duzeltme" && (y.Kasa < 0 || (y.BelgeNo ?? "").StartsWith("TF"));
                r.KasayaYazilacak = Math.Round(r.Satirlar.Where(y => !Temsilci(y)).Sum(y => y.Kasa), 2); r.KasaNet = Math.Round(r.Satirlar.Sum(y => y.Kasa), 2);
                r.TorbaTutuyor = p.Torba == null || Math.Abs(p.Torba.Value - r.KasayaYazilacak) <= 0.01m;
                if (!r.TorbaTutuyor) r.Sorunlar.Add($"Torba {p.Torba:N2}, kasaya yazılacak {r.KasayaYazilacak:N2}: {p.Torba - r.KasayaYazilacak:N2} fark var");
                r.Durumlar = r.Satirlar.GroupBy(y => y.Durum).ToDictionary(g => g.Key, g => g.Count());
            }
            return gun;
        }

        static KontrolSatiri Satir(string tur, Satir s, decimal kasa, Dictionary<object, string> degisim, object kaynak, string odemeTipi) => new KontrolSatiri
        {
            Tur = tur, BelgeNo = s.BelgeNo, CariKod = s.CariKod, CariAd = s.CariAd, Islem = s.Tur, Tutar = s.Tutar, OdemeTipi = odemeTipi, Durum = s.Durum.ToString(), Mesaj = s.Mesaj,
            // Aynı para faturayla birlikte yazılıyorsa tahsilat tarafında ikinci kez sayılmaz.
            Kasa = s is TahsilatSatiri t && t.Fatura?.Iliski == OdemeIliskisi.Ayni ? 0 : kasa, Degisiklik = degisim.TryGetValue(kaynak, out var m) ? m : null
        };
    }
}
