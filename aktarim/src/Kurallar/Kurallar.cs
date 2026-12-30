using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace DinoAktarim
{
    public enum Durum { Bekliyor, Hazir, Uyari, Aktarilmis, Iptal, Haric, Hata, Hesaplandi, Aktarildi, Basarisiz }

    public abstract class Satir
    {
        public bool Secili { get; set; }
        public Durum Durum { get; set; }
        public string Mesaj { get; set; } = "";
        public abstract string BelgeNo { get; }
        public abstract string CariKod { get; }
        public abstract string CariAd { get; }
        public abstract DateTime Tarih { get; }
        public abstract string Tur { get; }
        public abstract decimal Tutar { get; }
        protected abstract Kod PozisyonKaydi { get; }
        /// <summary>Satışı yapan pozisyon, ör. D2KDR01; dosyada yoksa "(boş)".</summary>
        public string Pozisyon => string.IsNullOrWhiteSpace(PozisyonKaydi?.CODE) ? "(boş)" : PozisyonKaydi.CODE.Trim();
        public string PozisyonAd => PozisyonKaydi?.DESCRIPTION?.Trim() ?? "";
        public bool Secilebilir => Durum == Durum.Hazir || Durum == Durum.Uyari || Durum == Durum.Hesaplandi || Durum == Durum.Basarisiz;

        internal readonly List<string> Hatalar = new List<string>(), Uyarilar = new List<string>(), Bilgiler = new List<string>();

        internal void Sonuclandir()
        {
            Durum = Hatalar.Count > 0 ? Durum.Hata : Uyarilar.Count > 0 ? Durum.Uyari : Durum.Hazir;
            Mesaj = string.Join(" • ", Hatalar.Concat(Uyarilar).Concat(Bilgiler));
            Secili = Durum == Durum.Hazir;
        }
        internal void Belirle(Durum d, string mesaj) { Durum = d; Mesaj = mesaj; Secili = false; }
    }

    /// <summary>Faturadaki ödeme ile aynı faturanın tahsilat kayıtları arasındaki ilişki.</summary>
    public enum OdemeIliskisi { Yok, Ayri, Ayni, Belirsiz }

    public class FaturaSatiri : Satir
    {
        /// <summary>Dosyada bu faturaya bağlı nakit tahsilatlar.</summary>
        public List<TahsilatSatiri> Tahsilatlar = new List<TahsilatSatiri>();
        public OdemeIliskisi Iliski;
        /// <summary>Aynı nakit daha önce Tahsilatlar'dan yazılmış; faturayla yeniden yazılmaz.</summary>
        public bool NakitKasada;
        /// <summary>Fatura Netsis'te var ama nakdi kasada yok: aktarılırsa yalnızca nakit yazılır.</summary>
        public bool YalnizNakit;
        /// <summary>Dosyaya göre ödenmiş ama ne faturada ne tahsilatta kaydı olan tutar.</summary>
        public decimal KayitsizOdeme;
        public DosyaFatura Kaynak;
        public bool CariYok;
        /// <summary>Kullanıcının düzelttiği nakit tutar; null ise dosyadaki tutar geçerlidir.</summary>
        public decimal? NakitElle;
        public bool KismiNakit => Kurallar.KismiNakit(Kaynak) > 0;
        public decimal NakitTahsilat => NakitKasada ? 0 : KismiNakit ? NakitElle ?? Kurallar.KismiNakit(Kaynak) : 0;
        public Dictionary<string, StokBilgi> Stoklar;
        /// <summary>Satış fiyatı / perakende fiyat; faturanın KDV'siyle doğrulanmıştır. Yalnızca Netsis fiyatını denetlemek içindir, kayda yazılmaz.</summary>
        public decimal? PerakendeOrani;
        public override string BelgeNo => Kurallar.FaturaNo(Kaynak.LEGALNUMBER) ?? Kaynak.LEGALNUMBER ?? Kaynak.CODE;
        public override string CariKod => Kaynak.CUSTOMER?.CODE?.Trim();
        public override string CariAd => Kaynak.CUSTOMER?.REGISTEREDNAME?.Trim();
        public override DateTime Tarih => Kaynak.ISSUEDATE;
        public override string Tur => Kurallar.KapaliMi(Kaynak) ? "Kapalı (nakit)" : KismiNakit ? "Açık + nakit" : "Açık";
        public override decimal Tutar => Kaynak.NETAMOUNT;
        protected override Kod PozisyonKaydi => Kaynak.POSITION;
    }

    public class TahsilatSatiri : Satir
    {
        /// <summary>Aynı dosyadaki faturası; yoksa null.</summary>
        public FaturaSatiri Fatura;
        public string FaturaNo => Kurallar.FaturaNo((Kaynak.INVOICE_CODE ?? "").Split('_').Last());
        public DosyaTahsilat Kaynak;
        public override string BelgeNo => Kaynak.CODE?.Trim();
        public override string CariKod => Kaynak.CUSTOMER?.CODE?.Trim();
        public override string CariAd => Kaynak.CUSTOMER?.REGISTEREDNAME?.Trim();
        public override DateTime Tarih => Kaynak.ISSUEDATE;
        public override string Tur => Kaynak.PAYMENTFORM?.DESCRIPTION?.Trim();
        public override decimal Tutar => Kaynak.AMOUNT;
        protected override Kod PozisyonKaydi => Kaynak.POSITION;
    }

    /// <summary>Dosyadaki kaydın Netsis'e nasıl yazılacağını belirleyen, Netsis'e erişmeyen kurallar.</summary>
    public static class Kurallar
    {
        static readonly StringComparison Yok = StringComparison.OrdinalIgnoreCase;

        /// <summary>16 karakterlik yasal numaranın 8. karakteri atılır; Netsis alanı 15 karakterdir.</summary>
        public static string FaturaNo(string yasalNo)
        {
            yasalNo = yasalNo?.Trim();
            return yasalNo?.Length == 16 ? yasalNo.Substring(0, 7) + yasalNo.Substring(8) : null;
        }

        static bool Nakit(Odeme o) => string.Equals(o.PAYMENTFORM?.CODE?.Trim(), "CASH", Yok)
                                   || string.Equals(o.PAYMENTFORM?.DESCRIPTION?.Trim(), "Nakit", Yok);
        static bool SicakSatis(DosyaFatura f) => string.Equals(f.SALESTYPE?.Trim(), "HHSATIS", Yok);
        static List<Odeme> Odemeler(DosyaFatura f) => f.PAYMENTS ?? new List<Odeme>();

        public static bool KapaliMi(DosyaFatura f) => SicakSatis(f) && Odemeler(f).Count > 0 && Odemeler(f).All(Nakit);

        /// <summary>Kapalı olmayan faturadaki nakit ödeme toplamı.</summary>
        public static decimal KismiNakit(DosyaFatura f) => KapaliMi(f) ? 0 : Odemeler(f).Where(Nakit).Sum(o => o.AMOUNT);

        public static bool NakitTahsilatMi(DosyaTahsilat t) => string.Equals(t.PAYMENTFORM?.CODE?.Trim(), "VADETAH", Yok);

        /// <summary>
        /// Faturalarla tahsilatları bağlar. Kalan borç hangisi olduğunu söyler: ödenen = ödeme + tahsilat ise ayrı paralardır,
        /// ödenen = yalnızca ödeme ise tahsilat aynı paranın ikinci kaydıdır.
        /// </summary>
        public static void Bagla(IReadOnlyList<FaturaSatiri> faturalar, IReadOnlyList<TahsilatSatiri> tahsilatlar)
        {
            var kod = new Dictionary<string, FaturaSatiri>(); foreach (var f in faturalar) { f.Tahsilatlar.Clear(); f.Iliski = OdemeIliskisi.Yok; f.KayitsizOdeme = 0; f.NakitKasada = f.YalnizNakit = false; if (!string.IsNullOrWhiteSpace(f.Kaynak.CODE)) kod[f.Kaynak.CODE.Trim()] = f; }
            var hepsi = new Dictionary<FaturaSatiri, decimal>();
            foreach (var t in tahsilatlar)
            {
                t.Fatura = t.Kaynak.INVOICE_CODE != null && kod.TryGetValue(t.Kaynak.INVOICE_CODE.Trim(), out var f) ? f : null; if (t.Fatura == null) continue;
                hepsi.TryGetValue(t.Fatura, out var x); hepsi[t.Fatura] = x + t.Tutar; if (NakitTahsilatMi(t.Kaynak)) t.Fatura.Tahsilatlar.Add(t);
            }
            foreach (var f in faturalar.Where(f => AktarilabilirDurum(f.Kaynak)))
            {
                hepsi.TryGetValue(f, out var tahsilat); var odeme = Odemeler(f.Kaynak).Sum(o => o.AMOUNT); var odenen = f.Kaynak.OUTSTANDINGAMOUNT == null ? (decimal?)null : f.Tutar - f.Kaynak.OUTSTANDINGAMOUNT.Value;
                bool Esit(decimal a) => odenen != null && Math.Abs(a - odenen.Value) <= 0.05m;
                if (odeme > 0 && f.Tahsilatlar.Count > 0)
                    f.Iliski = Esit(odeme + tahsilat) ? OdemeIliskisi.Ayri : Esit(odeme) && Odemeler(f.Kaynak).Where(Nakit).Sum(o => o.AMOUNT) is var n && Math.Abs(n - f.Tahsilatlar.Sum(t => t.Tutar)) <= 0.05m ? OdemeIliskisi.Ayni : OdemeIliskisi.Belirsiz;
                if (odenen != null && odenen - odeme - tahsilat > 0.05m) f.KayitsizOdeme = odenen.Value - odeme - tahsilat;
            }
        }

        /// <summary>Netsis'te kayıtlı faturanın eksik nakdi; fiş numarası fatura numarasıdır.</summary>
        public static NetsisTahsilat NakitCevir(FaturaSatiri s, SubeAyari sube) => new NetsisTahsilat
        {
            FisNo = s.BelgeNo, KasaKodu = sube.Kasa, Proje = sube.Proje, CariKod = s.CariKod, CariAd = s.CariAd, FaturaNo = s.Kaynak.LEGALNUMBER.Trim(), Plasiyer = s.Kaynak.POSITION?.CODE?.Trim(),
            Tarih = s.Tarih.Date, Tutar = s.NakitTahsilat, Aciklama = Kes($"{s.Kaynak.LEGALNUMBER.Trim()} NOLU FT NTAH.", 50)
        };

        /// <summary>Dosyadaki satış türü ve ödeme biçiminden faturanın ödeme tipi.</summary>
        public static OdemeTipi OdemeTipiBul(DosyaFatura f)
        {
            if (KapaliMi(f)) return OdemeTipi.Nakit; var o = Odemeler(f); if (!SicakSatis(f) || o.Count == 0) return OdemeTipi.Vadeli;
            return o.Any(Nakit) ? OdemeTipi.NakitVeHavale : OdemeTipi.Havale;
        }
        public static string Ad(this OdemeTipi t) => t == OdemeTipi.NakitVeHavale ? "Nakit + havale" : t.ToString();

        public static bool AktarilabilirDurum(DosyaFatura f) => (f.STATUS ?? "").TrimStart().StartsWith("I", StringComparison.Ordinal);

        /// <summary>Tütünde KDV, satış fiyatından değil perakende satış fiyatından (KDV dahil) hesaplanır.</summary>
        public static decimal OzelMatrahKdv(IEnumerable<NetsisKalem> kalemler, decimal oran) =>
            Math.Round(kalemler.Sum(k => k.Miktar * k.PerakendeFiyat) * oran / (100 + oran), 2);

        /// <summary>
        /// Faturadaki toplam (nihai) KDV'yi ikiye ayırır. Hesaplanan KDV, iskonto düşülmüş KDV'siz satışın (600 − 611) KDV'sidir (391-XX-01-0003);
        /// kalanı bayi kârının KDV'si, özel matrahtır (391-XX-01-0004). Örnek: satış 1.241,50, nihai KDV 216,67 → net 1.024,83 → 204,97 + 11,70.
        /// </summary>
        public static (decimal hesaplanan, decimal ozelMatrah) KdvAyir(decimal satisToplami, decimal nihaiKdv, decimal oran)
        {
            var hesaplanan = Math.Round((satisToplami - nihaiKdv) * oran / 100, 2, MidpointRounding.AwayFromZero);
            if (nihaiKdv < hesaplanan) throw new AktarimHatasi($"Nihai KDV ({nihaiKdv:N2}) net satışın KDV'sinden ({hesaplanan:N2}) düşük. Özel matrah hesaplanamadı.");
            return (hesaplanan, nihaiKdv - hesaplanan);
        }

        /// <summary>KDV'siz ve iskontolu birim fiyat: satış fiyatından satır iskontosu ve perakende fiyatın içindeki gerçek KDV düşülür.</summary>
        public static decimal NetFiyat(NetsisKalem k, decimal oran)
        {
            if (k.PerakendeFiyat <= 0) throw new AktarimHatasi($"{k.StokKodu} stok kartında perakende fiyat (Satış Fiyatı 4) yok; net fiyat hesaplanamadı.");
            return Math.Round(k.Fiyat - (k.Miktar > 0 ? k.IskontoTutari / k.Miktar : 0) - k.PerakendeFiyat * oran / (100 + oran), 8);
        }

        public const string IskontoHesabiYok = "Faturada iskonto var ama iskonto hesabı tanımlı değil. Yönetim > Depolar bölümünde yazın";

        const decimal KdvPayi = 0.10m;

        /// <summary>
        /// Netsis'teki perakende fiyatı denetlemek için dosyadan karşılığını bulur. Bayi kâr oranı sabit olduğu için satış fiyatı / perakende fiyat oranı faturaların KDV'sinden
        /// çıkar; oran dosyada yaygınsa ve faturanın kendi KDV'sini tutturuyorsa kullanılır.
        /// </summary>
        public static void PerakendeOranlariniBul(IReadOnlyList<FaturaSatiri> satirlar, decimal kdvOrani)
        {
            var l = satirlar.Where(s => AktarilabilirDurum(s.Kaynak) && s.Kaynak.TAXAMOUNT > 0 && s.Kaynak.DETAILS != null).Select(s => (s, kalem: s.Kaynak.DETAILS.Where(d => d.QUANTITY > 0).ToList())).Where(x => x.kalem.Count > 0).ToList();
            foreach (var s in satirlar) s.PerakendeOrani = null;
            decimal Oran((FaturaSatiri s, List<Detay> kalem) x) => Math.Round(x.kalem.Sum(d => d.QUANTITY * d.PRICE) * kdvOrani / (100 + kdvOrani) / x.s.Kaynak.TAXAMOUNT, 4);
            // Az faturalı dosyada tek örnek yeter; büyük dosyada tek faturaya özgü oran hatalı KDV işareti olabilir.
            var enAz = l.Count >= 6 ? 3 : 1;
            var adaylar = l.GroupBy(Oran).Where(g => g.Key >= 0.85m && g.Key <= 1 && g.Count() >= enAz).OrderByDescending(g => g.Count()).Select(g => g.Key).Take(5).ToList();
            foreach (var (s, kalem) in l)
                foreach (var o in adaylar)
                    if (Math.Abs(kalem.Sum(d => d.QUANTITY * Math.Round(d.PRICE / o, 2, MidpointRounding.AwayFromZero)) * kdvOrani / (100 + kdvOrani) - s.Kaynak.TAXAMOUNT) <= KdvPayi) { s.PerakendeOrani = o; break; }
        }

        public static NetsisFatura Cevir(FaturaSatiri s, Ayarlar a, SubeAyari sube)
        {
            var f = s.Kaynak;
            var kalemler = f.DETAILS.Where(d => d.QUANTITY > 0).Select(d =>
            {
                var kod = d.PRODUCT.CODE.Trim();
                StokBilgi b = null; s.Stoklar?.TryGetValue(kod, out b);
                return new NetsisKalem { StokKodu = kod, Miktar = d.QUANTITY, Fiyat = d.PRICE, PerakendeFiyat = b?.PerakendeFiyat ?? 0, IskontoTutari = f.TOTAL_DISCOUNT > 0 ? d.QUANTITY * d.PRICE - d.NETAMOUNT : 0 };
            }).ToList();
            // Satırlar toplam iskontoyu vermiyorsa iskonto satırlara tutarla orantılı dağıtılır.
            if (f.TOTAL_DISCOUNT > 0 && (kalemler.Any(k => k.IskontoTutari < 0) || Math.Abs(kalemler.Sum(k => k.IskontoTutari) - f.TOTAL_DISCOUNT) > 0.05m))
            {
                var toplam = kalemler.Sum(k => k.Miktar * k.Fiyat); foreach (var k in kalemler) k.IskontoTutari = toplam > 0 ? Math.Round(f.TOTAL_DISCOUNT * k.Miktar * k.Fiyat / toplam, 4) : 0;
            }
            var kapali = KapaliMi(f);
            return new NetsisFatura
            {
                No = FaturaNo(f.LEGALNUMBER), YasalNo = f.LEGALNUMBER.Trim(), CariKod = s.CariKod,
                CariAd = s.CariAd, VergiNo = f.CUSTOMER.TAXNUMBER?.Trim(), DisRef = Kes(f.CODE?.Trim(), 50), OdemeKodu = a.OdemeKodu(OdemeTipiBul(f)), IskontoTutari = f.TOTAL_DISCOUNT, NakitTahsilat = s.NakitTahsilat,
                Plasiyer = f.POSITION?.CODE?.Trim(), Proje = sube.Proje, KasaKodu = kapali ? sube.Kasa : null,
                Tarih = f.ISSUEDATE.Date, Vade = f.DUEDATE.Date, VadeGun = f.CREDITDAYS, Depo = sube.Depo, Kapali = kapali,
                KdvOrani = a.KdvOrani,
                BeklenenToplam = f.NETAMOUNT, BeklenenKdv = f.TAXAMOUNT, Kalemler = kalemler
            };
        }

        public static NetsisTahsilat Cevir(TahsilatSatiri s, SubeAyari sube)
        {
            // Hesap kapatma düzeltmesi: bağlı faturası yoktur.
            if (string.IsNullOrWhiteSpace(s.Kaynak.INVOICE_CODE))
                return new NetsisTahsilat { FisNo = s.BelgeNo, KasaKodu = sube.Kasa, Proje = sube.Proje, CariKod = s.CariKod, CariAd = s.CariAd, FaturaNo = "", Plasiyer = s.Kaynak.POSITION?.CODE?.Trim(), Tarih = s.Tarih.Date, Tutar = s.Tutar, Aciklama = Kes(s.Tur, 50) };
            // INVOICE_CODE: yyyyMMdd_PLASIYER_FATURANO
            var p = (s.Kaynak.INVOICE_CODE ?? "").Split('_');
            var faturaNo = p.Length == 3 ? p[2] : s.Kaynak.INVOICE_CODE;
            return new NetsisTahsilat
            {
                FisNo = s.BelgeNo, KasaKodu = sube.Kasa, Proje = sube.Proje, CariKod = s.CariKod, CariAd = s.CariAd, FaturaNo = faturaNo,
                Plasiyer = s.Kaynak.POSITION?.CODE?.Trim(), Tarih = s.Tarih.Date, Tutar = s.Tutar,
                Aciklama = Kes($"{faturaNo} NOLU FT NTAH.", 50)
            };
        }

        public static YeniCari CariOlustur(FaturaSatiri s, Ayarlar a, SubeAyari sube) => new YeniCari
        {
            Kod = s.CariKod, Ad = Kes(s.CariAd, 100), VergiNo = s.Kaynak.CUSTOMER.TAXNUMBER?.Trim(),
            RuhsatNo = Kes(s.Kaynak.CUSTOMER.LICENSENUMBER?.Trim(), 50), Plasiyer = s.Kaynak.POSITION?.CODE?.Trim(),
            RaporKodu5 = a.CariRaporKodu5, Sube = sube.Sube, HesapOneki = sube.Kopya().BosHesaplariDoldur().CariHesapOneki
        };

        public static string Kes(string x, int n) => x == null || x.Length <= n ? x : x.Substring(0, n);

        /// <summary>120-02-99-0041 → 120-02-99-0042</summary>
        public static string SonrakiHesap(string onek, string sonHesap)
        {
            if (string.IsNullOrWhiteSpace(sonHesap)) return onek + "0001";
            if (!sonHesap.StartsWith(onek, StringComparison.Ordinal) || !int.TryParse(sonHesap.Trim().Substring(onek.Length), out var n))
                throw new AktarimHatasi($"Son muhasebe hesabı beklenen biçimde değil: {sonHesap}");
            return onek + (n + 1).ToString("D4");
        }

        public static void DosyaKontrol(IReadOnlyList<FaturaSatiri> satirlar)
        {
            var tekrar = new HashSet<string>(satirlar.GroupBy(s => s.BelgeNo).Where(g => g.Count() > 1).Select(g => g.Key));
            foreach (var s in satirlar)
            {
                var f = s.Kaynak; Temizle(s);
                if (!AktarilabilirDurum(f)) { s.Belirle(Durum.Iptal, $"Dosyada durumu \"{f.STATUS?.Trim()}\": aktarılmaz"); continue; }
                if (FaturaNo(f.LEGALNUMBER) == null) s.Hatalar.Add("Yasal fatura numarası 16 karakter değil");
                CariKontrol(s);
                if (tekrar.Contains(s.BelgeNo)) s.Hatalar.Add("Aynı numara dosyada birden fazla");
                if (f.ISSUEDATE.Year < 2000) s.Hatalar.Add("Fatura tarihi yok");
                if (f.NETAMOUNT <= 0) s.Hatalar.Add("Tutar sıfır veya negatif");
                var kalem = (f.DETAILS ?? new List<Detay>()).Where(d => d.QUANTITY != 0).ToList();
                if (kalem.Count == 0) s.Hatalar.Add("Ürün satırı yok");
                if (kalem.Any(d => d.QUANTITY < 0)) s.Hatalar.Add("Negatif miktar var");
                if (kalem.Any(d => string.IsNullOrWhiteSpace(d.PRODUCT?.CODE))) s.Hatalar.Add("Ürün kodu boş satır var");
                var fark = kalem.Sum(d => d.QUANTITY * d.PRICE) - f.TOTAL_DISCOUNT - f.NETAMOUNT;
                if (Math.Abs(fark) > 0.05m) s.Hatalar.Add($"Satır toplamı ile fatura tutarı arasında {fark:N2} fark var");

                var o = Odemeler(f);
                if (SicakSatis(f))
                {
                    if (o.Count == 0) s.Uyarilar.Add("Sıcak satış ama ödeme yok: açık fatura yazılır");
                    else if (o.All(Nakit) && Math.Abs(o.Sum(x => x.AMOUNT) - f.NETAMOUNT) > 0.05m) s.Uyarilar.Add($"Nakit ödeme ({o.Sum(x => x.AMOUNT):N2}) fatura tutarından farklı, fatura tamamen kapanır");
                }
                if (s.KismiNakit) s.Uyarilar.Add("Kısmi nakit ödeme: açık fatura yazılır, nakit kısmı kasaya tahsilat olarak işlenir. Tutarı kontrol edip seçin");
                else if (!SicakSatis(f) && o.Count > 0) s.Bilgiler.Add($"Havale ödemesi ({o.Sum(x => x.AMOUNT):N2}) yazılmaz");
                if (s.NakitTahsilat < 0 || s.NakitTahsilat > f.NETAMOUNT) s.Hatalar.Add("Nakit tutar fatura tutarından büyük");
                if (s.Iliski == OdemeIliskisi.Ayni && !KapaliMi(f)) s.Bilgiler.Add("Bu nakit Tahsilatlar'da da var, bir kez yazılır");
                if (s.Iliski == OdemeIliskisi.Belirsiz) s.Uyarilar.Add($"Aynı faturanın {s.Tahsilatlar.Sum(t => t.Tutar):N2} nakit tahsilatı da var ve kalan borçla tutmuyor: aynı para mı kontrol edin");
                if (s.KayitsizOdeme > 0) s.Bilgiler.Add($"Dosyaya göre {s.KayitsizOdeme:N2} ödenmiş ama ödeme kaydı yok; cariye açık yazılır");
                s.Sonuclandir(); if (s.Durum != Durum.Hata) { s.Durum = Durum.Bekliyor; s.Secili = false; }
            }
        }

        public static void DosyaKontrol(IReadOnlyList<TahsilatSatiri> satirlar)
        {
            var tekrar = new HashSet<string>(satirlar.GroupBy(s => s.BelgeNo ?? "").Where(g => g.Count() > 1).Select(g => g.Key));
            foreach (var s in satirlar)
            {
                Temizle(s);
                // Yalnızca nakit tahsilat kasaya yazılır; havale ve banka tahsilatları bu programla hiç aktarılmaz.
                if (!NakitTahsilatMi(s.Kaynak)) { s.Belirle(Durum.Haric, $"{s.Tur}: nakit değil, aktarılmaz"); continue; }
                CariKontrol(s);
                if (string.IsNullOrEmpty(s.BelgeNo) || s.BelgeNo.Length > 15) s.Hatalar.Add("Tahsilat kodu boş ya da 15 karakterden uzun");
                else if (tekrar.Contains(s.BelgeNo)) s.Hatalar.Add("Aynı tahsilat kodu dosyada birden fazla");
                if (s.Tutar <= 0) s.Hatalar.Add("Tutar sıfır veya negatif");
                if (s.Tarih.Year < 2000) s.Hatalar.Add("Tahsilat tarihi yok");
                s.Sonuclandir(); if (s.Durum != Durum.Hata) { s.Durum = Durum.Bekliyor; s.Secili = false; }
            }
        }

        static void Temizle(Satir s) { s.Hatalar.Clear(); s.Uyarilar.Clear(); s.Bilgiler.Clear(); }

        static void CariKontrol(Satir s)
        {
            if (string.IsNullOrEmpty(s.CariKod) || s.CariKod.Length > 15) s.Hatalar.Add("Cari kodu boş ya da 15 karakterden uzun");
            if (string.IsNullOrEmpty(s.CariAd)) s.Hatalar.Add("Cari adı boş");
        }

        /// <summary>DINO2025 gibi yıl taşıyan şirkete başka yılın belgesi yazılmasın. TEST şirketleri hariç.</summary>
        public static bool YilUyumsuz(string sirket, DateTime tarih)
        {
            if (sirket.StartsWith("TEST", Yok)) return false;
            var m = Regex.Match(sirket, @"(20\d\d)$");
            return m.Success && int.Parse(m.Value) != tarih.Year;
        }
    }
}
