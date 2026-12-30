using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using DinoAktarim;
using Xunit;
using Xunit.Abstractions;

public class Testler
{
    readonly ITestOutputHelper _cikti;
    public Testler(ITestOutputHelper c) { _cikti = c; Gunluk.Kapali = true; }

    static readonly SubeAyari Sube = new SubeAyari { Sube = 2, Kasa = "MNS01", Proje = "1", IskontoHesabi = "611-01" };

    static DosyaFatura Fatura(string no = "D242026000000123", string cari = "D2K000001", string tur = "VADELISATIS", params (string kod, decimal tutar)[] odeme) => new DosyaFatura
    {
        CODE = "x", LEGALNUMBER = no, STATUS = "I         ", SALESTYPE = tur, ISSUEDATE = new DateTime(2026, 12, 21, 11, 5, 0), DUEDATE = new DateTime(2026, 12, 23),
        CREDITDAYS = 2, NETAMOUNT = 1241.50m, TAXAMOUNT = 216.67m, POSITION = new Kod { CODE = "D2KDR21" },
        CUSTOMER = new Musteri { CODE = cari, REGISTEREDNAME = "ALİ'NİN BÜFESİ", TAXNUMBER = "11111111111", LICENSENUMBER = "R1" },
        PAYMENTS = odeme.Select(o => new Odeme { AMOUNT = o.tutar, PAYMENTFORM = new Kod { CODE = o.kod } }).ToList(),
        DETAILS = new List<Detay> { new Detay { PRODUCT = new Kod { CODE = "MLR100" }, QUANTITY = 10, PRICE = 124.15m }, new Detay { PRODUCT = new Kod { CODE = "YOK" }, QUANTITY = 0, PRICE = 1 } }
    };

    static DosyaTahsilat Tahsilat(string kod = "2K137989807", string tip = "VADETAH") => new DosyaTahsilat
    {
        CODE = kod, INVOICE_CODE = "20260522_2KEB27_D492026000003613", POSITION = new Kod { CODE = "D2KDR27 " }, ISSUEDATE = new DateTime(2026, 12, 21, 9, 47, 0), AMOUNT = 1000,
        PAYMENTFORM = new Kod { CODE = tip, DESCRIPTION = tip }, CUSTOMER = new Musteri { CODE = "D2K000001", REGISTEREDNAME = "A" }
    };

    static DemoOturum Netsis()
    {
        var n = new DemoOturum(); n.StokTablosu["MLR100"] = new StokBilgi { Kod = "MLR100", PerakendeFiyat = 130 }; n.CariTablosu.Add("D2K000001"); return n;
    }
    static AktarimServisi Servis(INetsisOturum n, string sirket = "DINO2026") => new AktarimServisi(n, new Ayarlar(), Sube, sirket);
    static List<FaturaSatiri> S(params DosyaFatura[] f) => f.Select(x => new FaturaSatiri { Kaynak = x }).ToList();
    static List<TahsilatSatiri> S(params DosyaTahsilat[] f) => f.Select(x => new TahsilatSatiri { Kaynak = x }).ToList();

    [Fact] public void FaturaNo_eski_programla_ayni() => Assert.Equal("D24202600000123", Kurallar.FaturaNo("D242026000000123"));
    [Fact] public void FaturaNo_kisa_ise_null() => Assert.Null(Kurallar.FaturaNo("D24"));

    [Fact] public void Kdv_perakende_fiyattan() =>
        Assert.Equal(216.67m, Kurallar.OzelMatrahKdv(new[] { new NetsisKalem { Miktar = 10, PerakendeFiyat = 130 } }, 20));

    [Fact]
    public void Ozel_matrah_nihai_kdv_eksi_hesaplanan_kdv()
    {
        Assert.Equal((204.97m, 11.70m), Kurallar.KdvAyir(1241.50m, 216.67m, 20)); // MFTB, 1 karton
        Assert.Equal((9783.84m, 615.33m), Kurallar.KdvAyir(59318.38m, 10399.17m, 20)); // 268,85 iskontolu fatura: net 48.919,21
        Assert.Throws<AktarimHatasi>(() => Kurallar.KdvAyir(1241.50m, 200m, 20));
    }

    [Theory]
    [InlineData(null, "120-02-99-0001")]
    [InlineData("120-02-99-0492", "120-02-99-0493")]
    public void Hesap_sirasi(string son, string beklenen) => Assert.Equal(beklenen, Kurallar.SonrakiHesap("120-02-99-", son));

    [Fact]
    public void Nakit_sicak_satis_kapali_ve_kasali()
    {
        var s = S(Fatura(tur: "HHSATIS", odeme: ("CASH", 1241.50m)))[0];
        var f = Kurallar.Cevir(s, new Ayarlar(), Sube);
        Assert.True(f.Kapali); Assert.Equal("MNS01", f.KasaKodu); Assert.Single(f.Kalemler);
    }

    [Fact]
    public void Havale_sicak_satis_acik()
    {
        var f = Kurallar.Cevir(S(Fatura(tur: "HHSATIS", odeme: ("HAVALE", 1241.50m)))[0], new Ayarlar(), Sube);
        Assert.False(f.Kapali); Assert.Null(f.KasaKodu);
    }

    [Fact]
    public void Karma_odeme_uyari_ve_secilmez()
    {
        var s = S(Fatura(tur: "HHSATIS", odeme: new[] { ("CASH", 241.50m), ("HAVALE", 1000m) }));
        Servis(Netsis()).Kontrol(s);
        Assert.Equal(Durum.Uyari, s[0].Durum); Assert.False(s[0].Secili); Assert.Equal("Açık + nakit", s[0].Tur); Assert.Equal(241.50m, s[0].NakitTahsilat);
        s[0].NakitElle = 200; var c = Kurallar.Cevir(s[0], new Ayarlar(), Sube); Assert.Equal(200, c.NakitTahsilat); Assert.False(c.Kapali);
        s[0].NakitElle = 5000; Servis(Netsis()).Kontrol(s); Assert.Equal(Durum.Hata, s[0].Durum);
    }

    [Fact]
    public void Vadelide_havale_odemesi_uyari_degil() { var s = S(Fatura(odeme: ("HAVALE", 100m))); Servis(Netsis()).Kontrol(s); Assert.Equal(Durum.Hazir, s[0].Durum); Assert.Contains("yazılmaz", s[0].Mesaj); }

    [Fact]
    public void Satir_iskontosu_dosyadan_gelir_eksikse_orantili_dagitilir()
    {
        var f = Fatura(); f.DETAILS[0].NETAMOUNT = 1216.17m; f.TOTAL_DISCOUNT = 25.33m; f.NETAMOUNT = 1216.17m; Assert.Equal(25.33m, Kurallar.Cevir(S(f)[0], new Ayarlar(), Sube).Kalemler.Single().IskontoTutari);
        f.DETAILS.Add(new Detay { PRODUCT = new Kod { CODE = "B" }, QUANTITY = 10, PRICE = 124.15m, NETAMOUNT = 1241.50m }); f.TOTAL_DISCOUNT = 100; Assert.Equal(new[] { 50m, 50m }, Kurallar.Cevir(S(f)[0], new Ayarlar(), Sube).Kalemler.Select(k => k.IskontoTutari));
        f.TOTAL_DISCOUNT = 0; Assert.All(Kurallar.Cevir(S(f)[0], new Ayarlar(), Sube).Kalemler, k => Assert.Equal(0, k.IskontoTutari));
    }

    [Fact]
    public void Odeme_tipi_satis_turu_ve_odemeden_bulunur()
    {
        Assert.Equal(OdemeTipi.Nakit, Kurallar.OdemeTipiBul(Fatura(tur: "HHSATIS", odeme: ("CASH", 1241.50m)))); Assert.Equal(OdemeTipi.Havale, Kurallar.OdemeTipiBul(Fatura(tur: "HHSATIS", odeme: ("HAVALE", 1241.50m))));
        Assert.Equal(OdemeTipi.NakitVeHavale, Kurallar.OdemeTipiBul(Fatura(tur: "HHSATIS", odeme: new[] { ("CASH", 1m), ("HAVALE", 2m) }))); Assert.Equal(OdemeTipi.Vadeli, Kurallar.OdemeTipiBul(Fatura(odeme: ("CASH", 8m))));
    }

    [Fact]
    public void Iptal_aktarilmaz() { var f = Fatura(); f.STATUS = "X  "; var s = S(f); Servis(Netsis()).Kontrol(s); Assert.Equal(Durum.Iptal, s[0].Durum); }

    [Fact]
    public void Stok_her_faturada_kontrol_edilir_ve_digerlerini_durdurmaz()
    {
        var f2 = Fatura("D242026000000124"); f2.DETAILS[0].PRODUCT.CODE = "EKSIK";
        var s = S(Fatura(), f2); Servis(Netsis()).Kontrol(s);
        Assert.Equal(Durum.Hazir, s[0].Durum); Assert.Equal(Durum.Hata, s[1].Durum); Assert.Contains("EKSIK", s[1].Mesaj);
    }

    [Fact]
    public void Yil_sirketle_uyusmali()
    {
        var s = S(Fatura()); Servis(Netsis(), "DINO2025").Kontrol(s); Assert.Equal(Durum.Hata, s[0].Durum);
        Servis(Netsis(), "TEST2019").Kontrol(s); Assert.Equal(Durum.Hazir, s[0].Durum);
    }

    [Fact]
    public void Netsis_fiyati_esastir_eskiyse_uyarir()
    {
        var n = Netsis(); n.StokTablosu["MLR100"].PerakendeFiyat = 125; var s = S(Fatura()); var sv = Servis(n); sv.Kontrol(s); Assert.Equal(Durum.Uyari, s[0].Durum); Assert.False(s[0].Secili);
        Assert.Contains("MLR100 Netsis 125,00, dosyaya göre 130,00", s[0].Mesaj); Assert.Equal((125m, 130m), sv.FiyatFarklari["MLR100"]); Assert.Equal(125, Kurallar.Cevir(s[0], new Ayarlar(), Sube).Kalemler.Single().PerakendeFiyat);
        n.StokTablosu["MLR100"].PerakendeFiyat = 130; sv.Kontrol(s); Assert.Equal(Durum.Hazir, s[0].Durum); Assert.Empty(sv.FiyatFarklari);
    }
    [Fact]
    public void Fiyat_gecisinde_netsis_fiyatina_uymayan_fatura_uyarir()
    {
        var yeni = Fatura("D242026000000124"); yeni.DETAILS[0].PRICE = 133.70m; yeni.NETAMOUNT = 1337m; yeni.TAXAMOUNT = 233.33m; var s = S(Fatura(), yeni); Servis(Netsis()).Kontrol(s); Assert.Equal(Durum.Hazir, s[0].Durum); Assert.Equal(Durum.Uyari, s[1].Durum); Assert.Contains("140,00", s[1].Mesaj);
    }
    [Fact]
    public void Kdvsi_dosyanin_geneline_uymayan_fatura_uyarir()
    {
        var l = Enumerable.Range(1, 8).Select(i => Fatura("D24202600000020" + i)).ToArray(); l[7].TAXAMOUNT = 230; var s = S(l); Servis(Netsis()).Kontrol(s);
        Assert.Equal(Durum.Uyari, s[7].Durum); Assert.Contains("KDV'yi kontrol edin", s[7].Mesaj); Assert.All(s.Take(7), x => Assert.Equal(Durum.Hazir, x.Durum));
        var n = Netsis(); n.StokTablosu["MLR100"].PerakendeFiyat = 138; Servis(n).Kontrol(s); Assert.Equal(Durum.Hazir, s[7].Durum); Assert.Equal(138, Kurallar.Cevir(s[7], new Ayarlar(), Sube).Kalemler.Single().PerakendeFiyat);
    }

    [Fact]
    public void Ayni_dosya_ikinci_kez_yazilmaz()
    {
        var n = Netsis(); var s = S(Fatura()); var sv = Servis(n); sv.Kontrol(s); sv.Isle(s, true, CancellationToken.None);
        Assert.Equal(Durum.Aktarildi, s[0].Durum);
        var s2 = S(Fatura()); sv.Kontrol(s2); Assert.Equal(Durum.Aktarilmis, s2[0].Durum);
    }

    [Fact]
    public void Kontrol_ile_aktarim_arasinda_yazilan_fatura_yakalanir()
    {
        var n = Netsis(); var s = S(Fatura()); var sv = Servis(n); sv.Kontrol(s);
        n.FaturaTablosu.Add("D24202600000123|D2K000001"); var yazildi = false; n.KayitSonrasi = f => yazildi = true;
        sv.Isle(s, true, CancellationToken.None); Assert.Equal(Durum.Aktarilmis, s[0].Durum); Assert.False(yazildi);
    }

    [Fact]
    public void Netsis_kdvsi_tutmazsa_kaydedilmez_ve_devam_eder()
    {
        var n = Netsis(); var s = S(Fatura(), Fatura("D242026000000124")); var sv = Servis(n); sv.Kontrol(s);
        n.KdvHesabi = f => f.No.EndsWith("123") ? 206.92m : 216.67m;
        sv.Isle(s, true, CancellationToken.None);
        Assert.Equal(Durum.Basarisiz, s[0].Durum); Assert.Contains("Kaydedilmedi", s[0].Mesaj); Assert.Equal(Durum.Aktarildi, s[1].Durum);
        Assert.Single(n.FaturaTablosu);
    }

    [Fact]
    public void Kaydetmeden_hesaplama_yazmaz()
    {
        var n = Netsis(); var s = S(Fatura()); var sv = Servis(n); sv.Kontrol(s); sv.Isle(s, false, CancellationToken.None);
        Assert.Equal(Durum.Hesaplandi, s[0].Durum); Assert.Empty(n.FaturaTablosu); Assert.True(s[0].Secilebilir);
    }

    [Fact]
    public void Hata_sonrasi_olusan_kayit_bildirilir()
    {
        var n = Netsis(); n.KayitSonrasi = f => throw new Exception("bağlantı koptu"); var s = S(Fatura()); var sv = Servis(n); sv.Kontrol(s);
        sv.Isle(s, true, CancellationToken.None); Assert.Equal(Durum.Basarisiz, s[0].Durum); Assert.Contains("oluşmuş", s[0].Mesaj);
    }

    [Fact]
    public void Yeni_cari_bir_kez_acilir()
    {
        var n = Netsis(); var s = S(Fatura(cari: "D2K000009"), Fatura("D242026000000124", "D2K000009")); var sv = Servis(n); sv.Kontrol(s);
        Assert.Contains("Yeni cari", s[0].Mesaj); sv.Isle(s, true, CancellationToken.None);
        Assert.Single(n.AcilanCariler); Assert.All(s, x => Assert.Equal(Durum.Aktarildi, x.Durum));
    }

    [Fact]
    public void Tahsilat_alanlari()
    {
        var t = Kurallar.Cevir(S(Tahsilat())[0], Sube);
        Assert.Equal("2K137989807", t.FisNo); Assert.Equal("D2KDR27", t.Plasiyer); Assert.Equal("D492026000003613 NOLU FT NTAH.", t.Aciklama);
    }

    [Fact]
    public void Tahsilat_mukerrer_benzer_ve_havale()
    {
        var n = Netsis(); var sv = Servis(n); var s = S(Tahsilat(), Tahsilat("2K2", "VADETAHHAV")); sv.Kontrol(s);
        Assert.Equal(Durum.Hazir, s[0].Durum); Assert.Equal(Durum.Haric, s[1].Durum); Assert.False(s[1].Secilebilir);
        sv.Isle(new[] { s[0] }, true, CancellationToken.None); Assert.Equal(Durum.Aktarildi, s[0].Durum);
        var s2 = S(Tahsilat(), Tahsilat("2K3")); sv.Kontrol(s2); Assert.Equal(Durum.Aktarilmis, s2[0].Durum); Assert.Equal(Durum.Uyari, s2[1].Durum);
    }

    [Fact]
    public void Gercek_dosya_uctan_uca()
    {
        var k = new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory); FileInfo dosya = null;
        while (k != null && dosya == null) { dosya = k.GetFiles("20261221_DIST2K_SALES.json").FirstOrDefault(); k = k.Parent; }
        if (dosya == null) { _cikti.WriteLine("ATLANDI: gerçek dosya yok"); return; }
        var d = SatisDosyasi.Oku(dosya.FullName); var f = S(d.INVOICES.ToArray()); var t = S(d.COLLECTIONS.ToArray());
        var n = Demo.Hazirla(d); var sv = Servis(n); sv.Kontrol(f, t);
        _cikti.WriteLine($"Ödeme ilişkisi: {string.Join(", ", f.GroupBy(x => x.Iliski).Select(g => g.Key + " " + g.Count()))}; kaydı olmayan ödeme {f.Count(x => x.KayitsizOdeme > 0)} fatura, {f.Sum(x => x.KayitsizOdeme):N2} TL");
        foreach (var g in f.GroupBy(x => x.Durum)) _cikti.WriteLine($"Fatura {g.Key}: {g.Count()}");
        foreach (var g in f.Where(x => x.Uyarilar().Any()).GroupBy(x => x.Uyarilar().First().Split('(', ':')[0])) _cikti.WriteLine($"  {g.Key}: {g.Count()}");
        foreach (var g in t.GroupBy(x => x.Durum)) _cikti.WriteLine($"Tahsilat {g.Key}: {g.Count()}");
        Assert.DoesNotContain(f, x => x.Durum == Durum.Hata);
        var fark = f.Where(x => x.Secilebilir).Select(x => Kurallar.Cevir(x, new Ayarlar(), Sube)).Select(x => Math.Abs(x.Kalemler.Sum(k => k.Miktar * Kurallar.NetFiyat(k, 20)) - (x.BeklenenToplam - x.BeklenenKdv))).ToList();
        _cikti.WriteLine($"Perakende fiyat denetimi: {f.Count(x => x.Secilebilir && x.PerakendeOrani != null)} fatura, oranlar {string.Join(", ", f.Where(x => x.PerakendeOrani != null).Select(x => x.PerakendeOrani).Distinct())}, bulunamayan {f.Count(x => x.Secilebilir && x.PerakendeOrani == null)}");
        _cikti.WriteLine("Ödeme tipi: " + string.Join(", ", f.Where(x => x.Secilebilir).GroupBy(x => Kurallar.OdemeTipiBul(x.Kaynak)).Select(g => g.Key.Ad() + " " + g.Count())));
        var kdv = f.Where(x => x.Secilebilir).Select(x => Kurallar.KdvAyir(x.Kaynak.NETAMOUNT, x.Kaynak.TAXAMOUNT, 20)).ToList();
        _cikti.WriteLine($"KDV ayırımı: hesaplanan {kdv.Sum(x => x.hesaplanan):N2}, özel matrah {kdv.Sum(x => x.ozelMatrah):N2}, en küçük özel matrah {kdv.Min(x => x.ozelMatrah):N2}");
        _cikti.WriteLine($"Net satır toplamı farkı: {fark.Count} fatura, en büyük {fark.Max():N4} TL, 0,05 üstü {fark.Count(x => x > 0.05m)}");
        sv.Isle(f.Where(x => x.Secili).ToList(), true, CancellationToken.None);
        foreach (var x in f.Where(x => x.Durum == Durum.Basarisiz).Take(5)) _cikti.WriteLine(x.BelgeNo + " " + x.Mesaj);
        _cikti.WriteLine($"Aktarılan {f.Count(x => x.Durum == Durum.Aktarildi)}, başarısız {f.Count(x => x.Durum == Durum.Basarisiz)}");
        Assert.Equal(0, f.Count(x => x.Durum == Durum.Basarisiz));
    }
}

static class Yardimci { public static IEnumerable<string> Uyarilar(this Satir s) => s.Durum == Durum.Uyari ? new[] { s.Mesaj } : new string[0]; }

public class RaporTestleri
{
    [Fact] public void Bos_dosya_anlasilir_hata_verir() => Assert.Throws<InvalidDataException>(() => SatisDosyasi.Coz("{}"));
    [Fact] public void Bozuk_dosya_anlasilir_hata_verir() => Assert.Throws<InvalidDataException>(() => SatisDosyasi.Coz("{\"INVOICES\": ["));
}

/// <summary>SQL yolunu yerel LocalDB üzerinde, Netsis belgelerinden üretilen şemayla sınar; gerçek sunucuya bağlanmaz.</summary>
public class SqlTestleri : IDisposable
{
    const string Srv = @"Server=(localdb)\MSSQLLocalDB;Integrated Security=true;Pooling=false;Connect Timeout=30;";
    static readonly SubeAyari Sube = new SubeAyari { Sube = 2, Kasa = "MNS01", KasaSubesi = 3, IskontoHesabi = "611-01" };
    readonly string _db = "DinoTest_" + Guid.NewGuid().ToString("N"); readonly SqlOturum _n;

    void Sql(string s, string db = null) { using (var c = new System.Data.SqlClient.SqlConnection(Srv + "Database=" + (db ?? _db))) { c.Open(); new System.Data.SqlClient.SqlCommand(s, c).ExecuteNonQuery(); } }
    decimal Oku(string s) { using (var c = new System.Data.SqlClient.SqlConnection(Srv + "Database=" + _db)) { c.Open(); return Convert.ToDecimal(new System.Data.SqlClient.SqlCommand(s, c).ExecuteScalar()); } }
    int Satir(params string[] t) => t.Sum(x => (int)Oku("SELECT COUNT(*) FROM " + x));

    public SqlTestleri()
    {
        Sql($"CREATE DATABASE {_db} COLLATE Turkish_CI_AS", "master");
        Sql(File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "netsis-sema.sql")));
        foreach (var h in new[] { "600-02-01-0001", "391-02-01-0004", "391-02-01-0003", "611-01", "100-02", "120-02-99-0001" }) Sql($"INSERT TBLMUPLAN(SUBE_KODU,ISLETME_KODU,HESAP_KODU,HS_ADI,HS_GRKOD) VALUES(2,1,'{h}','H',12)");
        Sql("INSERT TBLKASAMAS(SUBE_KODU,KSMAS_KOD,MUH_KOD) VALUES(2,'MNS01','100-02'); INSERT TBLCASABIT(SUBE_KODU,ISLETME_KODU,CARI_KOD,CARI_ISIM,M_KOD) VALUES(2,1,'C1','ALİ','120-02-99-0001'); INSERT EFATCARIEKR VALUES('1234567890')");
        _n = new SqlOturum(new Ayarlar(), Sube, Srv + "Database=" + _db);
    }
    public void Dispose() { _n.Dispose(); Sql($"ALTER DATABASE {_db} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE {_db}", "master"); }

    [Fact]
    public void Baglanti_istekleri_tek_ag_paketine_sigan_parcalarla_gonderir()
    {
        var b = new System.Data.SqlClient.SqlConnectionStringBuilder(SqlOturum.BaglantiMetni(new Ayarlar { SqlSunucu = "s", VtKullanici = "k", VtSifre = "p" }, "TEST"));
        Assert.InRange(b.PacketSize, 512, 1460); Assert.False(b.Pooling);
    }

    [Fact]
    public void Yavas_sorgularin_suresi_dosyaya_yazilir_belge_ve_cari_yazilmaz()
    {
        var dosya = Path.Combine(Path.GetTempPath(), "sure-" + Guid.NewGuid().ToString("N") + ".log");
        try
        {
            using (var o = new SqlOturum(new Ayarlar(), Sube, Srv + "Database=" + _db))
            using (var c = new System.Data.SqlClient.SqlConnection(Srv + "Database=" + _db))
            {
                c.Open(); var t = c.BeginTransaction(); new System.Data.SqlClient.SqlCommand("SELECT COUNT(*) FROM TBLCASABIT WITH (TABLOCKX, HOLDLOCK)", c, t).ExecuteScalar();
                var birak = System.Threading.Tasks.Task.Run(() => { Thread.Sleep(1500); t.Rollback(); });
                Assert.Contains("C1", o.Cariler(new[] { "C1" })); birak.Wait(); Gunluk.SureDosyasi = dosya;
            }
            var satir = File.ReadAllLines(dosya).Single(x => x.Contains("okuma TBLCASABIT 1x")); Assert.Contains("SQL süreleri: toplam", satir); Assert.DoesNotContain("C1", satir);
            Gunluk.SureDosyasi = Path.Combine(dosya, "olmaz", "x.log"); Gunluk.Sure("yazılamasa da hata vermez");
        }
        finally { Gunluk.SureDosyasi = ""; File.Delete(dosya); }
    }

    static NetsisFatura F(string no = "D24202700000001", bool kapali = false, string vergi = "11111111111") => new NetsisFatura
    {
        No = no, YasalNo = "D242027000000001", CariKod = "C1", CariAd = "ALİ", VergiNo = vergi, DisRef = "REF1", Plasiyer = "D2KDR21", Tarih = new DateTime(2027, 1, 4), Vade = new DateTime(2027, 1, 6), VadeGun = 2,
        Kapali = kapali, KasaKodu = kapali ? "MNS01" : null, KdvOrani = 20, BeklenenToplam = 1241.50m, BeklenenKdv = 216.67m,
        Kalemler = { new NetsisKalem { StokKodu = "MLR100", Miktar = 10, Fiyat = 124.15m, PerakendeFiyat = 130 } }
    };

    [Fact]
    public void Acik_fatura_yil_faturadan_ve_fis_dengeli()
    {
        Assert.Empty(_n.Denetle(out _)); _n.FaturaIsle(F(), true);
        Assert.Equal(2027, Oku("SELECT MAX(YIL_KODU) FROM TBLMUHFIS")); Assert.Equal(0, Oku("SELECT SUM(CASE BA WHEN '1' THEN TUTAR ELSE -TUTAR END) FROM TBLMUHFIS")); Assert.Equal(4, Satir("TBLMUHFIS"));
        Assert.Equal(1024.83m, Math.Round(Oku("SELECT SUM(STHAR_NF*STHAR_GCMIK) FROM TBLSTHAR"), 2)); Assert.Equal(1024.83m, Oku("SELECT BRUTTUTAR FROM TBLFATUIRS"));
        Assert.Equal(204.97m, Oku("SELECT TUTAR FROM TBLMUHFIS WHERE HES_KOD='391-02-01-0003'")); Assert.Equal(11.70m, Oku("SELECT TUTAR FROM TBLMUHFIS WHERE HES_KOD='391-02-01-0004'")); Assert.Equal(1024.83m, Oku("SELECT TUTAR FROM TBLMUHFIS WHERE HES_KOD='600-02-01-0001'")); Assert.Equal(0, Satir("TBLKASA", "TBLEFATURA")); Assert.Equal(1241.50m, Oku("SELECT SUM(BORC-ALACAK) FROM TBLCAHAR"));
    }
    [Fact]
    public void Hesaplar_sube_ayarindan_gelir_ve_tanimsiz_sube_yazmaz()
    {
        foreach (var h in new[] { "600-X", "391-A", "391-B" }) Sql($"INSERT TBLMUPLAN(SUBE_KODU,ISLETME_KODU,HESAP_KODU,HS_ADI,HS_GRKOD) VALUES(2,1,'{h}','{h} ADI',12)");
        var s = new SubeAyari { Sube = 5, Kasa = "MNS01", KasaSubesi = 3, SatisHesabi = "600-X", KdvHesabi = "391-A", OzelMatrahHesabi = "391-B", CariHesapOneki = "120-05-77-" };
        using (var o = new SqlOturum(new Ayarlar(), s, Srv + "Database=" + _db))
        {
            var f = F(); f.CariKod = "C5"; f.YeniCari = new YeniCari { Kod = "C5", Ad = "X", VergiNo = "1", Sube = 5, HesapOneki = s.CariHesapOneki }; Assert.Null(new Func<string>(() => { o.HedefDenetle(); return null; })()); o.FaturaIsle(f, true); Assert.Equal("391-A ADI", o.HesapAdlari(new[] { "391-A", "YOK" }).Single().Value);
        }
        Assert.Equal(204.97m, Oku("SELECT TUTAR FROM TBLMUHFIS WHERE HES_KOD='391-A'")); Assert.Equal(11.70m, Oku("SELECT TUTAR FROM TBLMUHFIS WHERE HES_KOD='391-B' AND HESAPISMI='391-B ADI'")); Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLCASABIT WHERE M_KOD='120-05-77-0001'"));
        using (var o = new SqlOturum(new Ayarlar(), new SubeAyari { Sube = 5, Kasa = "MNS01", KasaSubesi = 3 }, Srv + "Database=" + _db)) Assert.Contains("Yönetim > Depolar", Assert.Throws<AktarimHatasi>(() => o.FaturaIsle(F("D24202700000009"), true)).Message);
    }
    [Fact]
    public void Yil_uc_tabloya_yazilir_ve_ay_sirasi_yili_bos_fisten_de_devam_eder()
    {
        Sql("INSERT TBLMUHFISEK(SUBE_KODU,MUHAY_KODU,MUHFISNO,MUHSIRA,AYSIRA) VALUES(2,1,'N1',1,500); INSERT TBLMUHFISEK(SUBE_KODU,MUHAY_KODU,MUHFISNO,MUHSIRA,AYSIRA,MUHYIL_KODU) VALUES(2,1,'N2',1,900,2026)");
        _n.FaturaIsle(F(), true); Assert.Equal(501, Oku("SELECT MIN(AYSIRA) FROM TBLMUHFISEK WHERE MUHYIL_KODU=2027")); Assert.Equal(504, Oku("SELECT MAX(AYSIRA) FROM TBLMUHFISEK WHERE MUHYIL_KODU=2027"));
        Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLMUHMAS WHERE YIL_KODU=2027 AND AY_KODU=1")); Assert.Equal(4, Oku("SELECT COUNT(*) FROM TBLMUHFIS WHERE YIL_KODU=2027 AND AY_KODU=1"));
    }
    [Fact]
    public void Iskonto_genel_iskonto_1e_yazilir_satirda_yalniz_net_fiyata_islenir()
    {
        var f = F(); f.IskontoTutari = 25.33m; f.BeklenenToplam = 1216.17m; f.Kalemler[0].IskontoTutari = 25.33m; _n.FaturaIsle(f, true);
        Assert.Equal(0, Oku("SELECT STHAR_SATISK FROM TBLSTHAR")); Assert.Equal(124.15m, Oku("SELECT STHAR_BF FROM TBLSTHAR")); Assert.Equal(99.9503m, Math.Round(Oku("SELECT STHAR_NF FROM TBLSTHAR"), 4)); Assert.Equal(999.50m, Math.Round(Oku("SELECT SUM(STHAR_NF*STHAR_GCMIK) FROM TBLSTHAR"), 2));
        Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLFATUIRS WHERE SAT_ISKT=0 AND GEN_ISK1T=25.33 AND GEN_ISK1O=2.04027386 AND BRUTTUTAR=1024.83 AND GENELTOPLAM=1216.17")); Assert.Equal(1024.83m, Oku("SELECT TUTAR FROM TBLMUHFIS WHERE HES_KOD='600-02-01-0001' AND BA='2'"));
        Assert.Equal(199.90m, Oku("SELECT TUTAR FROM TBLMUHFIS WHERE HES_KOD='391-02-01-0003'")); Assert.Equal(16.77m, Oku("SELECT TUTAR FROM TBLMUHFIS WHERE HES_KOD='391-02-01-0004'"));
        Assert.Equal(25.33m, Oku("SELECT TUTAR FROM TBLMUHFIS WHERE HES_KOD='611-01' AND BA='1'")); Assert.Equal(0, Oku("SELECT SUM(CASE BA WHEN '1' THEN TUTAR ELSE -TUTAR END) FROM TBLMUHFIS")); Assert.Equal(5, Satir("TBLMUHFIS"));
    }
    [Fact]
    public void Iskonto_hesabi_bossa_iskontolu_fatura_hic_yazilmaz()
    {
        var f = F(); f.IskontoTutari = 25.33m; f.BeklenenToplam = 1216.17m; f.Kalemler[0].IskontoTutari = 25.33m;
        using var o = new SqlOturum(new Ayarlar(), new SubeAyari { Sube = 2, Kasa = "MNS01", KasaSubesi = 3 }, Srv + "Database=" + _db);
        Assert.Contains("iskonto hesabı", Assert.Throws<AktarimHatasi>(() => o.FaturaIsle(f, true)).Message); Assert.Equal(0, Satir("TBLFATUIRS")); Assert.Equal(0, Satir("TBLMUHFIS"));
    }
    [Fact]
    public void Perakende_fiyat_yoksa_yazilmaz()
    {
        var f = F(); f.Kalemler[0].PerakendeFiyat = 0; Assert.Contains("MLR100", Assert.Throws<AktarimHatasi>(() => _n.FaturaIsle(f, true)).Message); Assert.Equal(0, Satir("TBLFATUIRS", "TBLSTHAR"));
    }
    [Fact]
    public void Kapali_fatura_kasaya_girer_ve_bakiye_sifir()
    {
        _n.FaturaIsle(F(kapali: true), true); Assert.Equal(6, Satir("TBLMUHFIS")); Assert.Equal(0, Oku("SELECT SUM(BORC-ALACAK) FROM TBLCAHAR")); Assert.Equal(1241.50m, Oku("SELECT SUM(TUTAR) FROM TBLKASA WHERE SUBE_KODU=3 AND TIP='F'"));
    }
    [Fact]
    public void Kismi_nakit_faturayla_birlikte_yazilir_ve_silinir()
    {
        var f = F(); f.NakitTahsilat = 500; _n.FaturaIsle(f, false); Assert.Equal(0, Satir(Belge));
        _n.FaturaIsle(f, true); Assert.Equal(741.50m, Oku("SELECT SUM(BORC-ALACAK) FROM TBLCAHAR")); Assert.Equal(500, Oku("SELECT TUTAR FROM TBLKASA WHERE TIP='C' AND SUBE_KODU=3 AND FISNO='D24202700000001'")); Assert.Equal(2, Satir("TBLMUHMAS"));
        Assert.Equal(0, Oku("SELECT SUM(CASE BA WHEN '1' THEN TUTAR ELSE -TUTAR END) FROM TBLMUHFIS")); var b = Yazilan(); Assert.Equal(2, b.Count);
        _n.Sil(b.Single(x => x.Fatura), true, k => { }); Assert.Equal(0, Satir(Belge));
    }
    [Fact]
    public void Eksik_nakit_sonradan_yazilir_fis_no_ile_bulunur_ve_faturayla_silinir()
    {
        _n.FaturaIsle(F(), true); Assert.Empty(_n.KasaFisleri(new[] { "D24202700000001" })); var t = T("D24202700000001"); _n.TahsilatYaz(t, false); Assert.Equal(0, Satir("TBLKASA")); _n.TahsilatYaz(t, true);
        var k = _n.KasaFisleri(new[] { "D24202700000001", "YOK" }).Single(); Assert.Equal("C1", k.CariKod); Assert.Equal(50, k.Tutar); Assert.Throws<ZatenKayitliHatasi>(() => _n.TahsilatYaz(t, true));
        _n.Sil(Yazilan().Single(x => x.Fatura), true, x => { }); Assert.Equal(0, Satir(Belge));
    }
    [Fact]
    public void Dogrulama_netsis_kaydindan_farki_bulur_ve_iz_birakmaz()
    {
        Assert.Contains("bulunamadı", _n.TahsilatDogrula(T("T9")).Single());
        for (var i = 1; i <= 4; i++) _n.TahsilatYaz(T("N" + i), true); _n.FaturaIsle(F(), true);
        Sql("UPDATE TBLKASA SET KAYITYAPANKUL='AYSE'; UPDATE TBLFATUIRS SET KAYITYAPANKUL='AYSE'"); var once = Satir(Belge); var ayni = _n.TahsilatDogrula(T("T9")); Assert.Contains("uyuşuyor", ayni[0]);
        Sql("UPDATE TBLCAHAR SET HAREKET_TURU='K' WHERE BELGE_NO LIKE 'N%'; UPDATE TBLKASA SET REFKOD='R1' WHERE FISNO LIKE 'N%'; DELETE TBLMUHFIS WHERE BA='2' AND ENTEGREFKEY LIKE '06CG%'");
        once = Satir(Belge); var l = _n.TahsilatDogrula(T("T9")); Assert.Equal(once, Satir(Belge));
        Assert.Contains(l, x => x.Contains("HAREKET_TURU: Netsis [K], bizde [D]")); Assert.Contains(l, x => x.Contains("REFKOD") && x.Contains("BİZDE BOŞ")); Assert.Contains(l, x => x.Contains("alacak satırı")); Assert.DoesNotContain(l, x => x.Contains("C1") || x.Contains("ALİ"));
        var f = _n.FaturaDogrula(F("D24202700000002")); Assert.Contains("uyuşuyor", f[0]); Assert.Equal(once, Satir(Belge));
    }
    [Fact]
    public void Plasiyer_butun_kayitlarda_pozisyon_kodudur()
    {
        var f = F(kapali: true); _n.FaturaIsle(f, true); var a = F("D24202700000002"); a.NakitTahsilat = 100; _n.FaturaIsle(a, true); var t = T("T1"); t.Plasiyer = "D2KDR21"; _n.TahsilatYaz(t, true);
        foreach (var (tablo, kolon) in new[] { ("TBLFATUIRS", "PLA_KODU"), ("TBLSTHAR", "PLASIYER_KODU"), ("TBLCAHAR", "PLASIYER_KODU"), ("TBLKASA", "PLASIYER_KODU") }) { Assert.True(Satir(tablo) > 0); Assert.Equal(0, Oku($"SELECT COUNT(*) FROM {tablo} WHERE ISNULL({kolon},'')<>'D2KDR21'")); }
        Assert.Empty(_n.TanimsizPlasiyerler(new[] { "D2KDR21" })); Sql("CREATE TABLE TBLCARIPLASIYER(PLASIYER_KODU varchar(8)); INSERT TBLCARIPLASIYER VALUES('D2KDR21')"); Assert.Equal(new[] { "D2KDR99" }, _n.TanimsizPlasiyerler(new[] { "D2KDR21", "D2KDR99" }));
    }
    [Fact]
    public void Odeme_kodu_ayardan_yazilir_bossa_yazilmaz_tanimsizsa_durur()
    {
        _n.FaturaIsle(F(), true); Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLFATUIRS WHERE ODEKOD IS NULL")); var a = new Ayarlar(); a.OdemeKodlari[OdemeTipi.Havale] = "HVL"; a = Ayarlar.JsonOku(a.Json()); Assert.Equal("HVL", a.OdemeKodu(OdemeTipi.Havale)); Assert.Null(a.OdemeKodu(OdemeTipi.Nakit));
        Sql("CREATE TABLE TBLCAODEMAS(ODEKOD varchar(8), ACIKLAMA varchar(50))");
        using (var o = new SqlOturum(a, Sube, Srv + "Database=" + _db)) { Assert.Contains("HVL", Assert.Throws<AktarimHatasi>(() => o.HedefDenetle()).Message); Sql("INSERT TBLCAODEMAS VALUES('HVL','Havale')"); o.HedefDenetle(); var f = F("D24202700000002"); f.OdemeKodu = "HVL"; o.FaturaIsle(f, true); }
        Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLFATUIRS WHERE ODEKOD='HVL'"));
    }
    [Fact]
    public void Cok_satirli_faturada_her_satir_kendi_ozel_matrah_kaydini_alir()
    {
        var f = F(vergi: "1234567890"); f.Kalemler = Enumerable.Range(1, 15).Select(i => new NetsisKalem { StokKodu = "S" + i, Miktar = 1, Fiyat = 100, PerakendeFiyat = 110 }).ToList(); f.BeklenenToplam = 1500; f.BeklenenKdv = 275; _n.FaturaIsle(f, true);
        Assert.Equal(15, Oku("SELECT COUNT(DISTINCT S.SIRA) FROM TBLKALEMDETAY K JOIN TBLSTHAR S ON S.INCKEYNO=K.REFINCKEYNO WHERE S.STOK_KODU='S'+CONVERT(varchar,S.SIRA)"));
    }
    [Fact]
    public void Turkce_harf_latin1_veritabaninda_netsis_gibi_saklanir()
    {
        var db = _db + "_L"; Sql($"CREATE DATABASE {db} COLLATE SQL_Latin1_General_CP1_CI_AS", "master");
        try
        {
            Sql(File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "netsis-sema.sql")), db);
            using (var o = new SqlOturum(new Ayarlar(), Sube, Srv + "Database=" + db))
            {
                o.CariAc(new YeniCari { Kod = "C9", Ad = "İŞ ĞÜÇÖ ığş", VergiNo = "1", Sube = 2, HesapOneki = "120-02-99-" });
                using (var c = new System.Data.SqlClient.SqlConnection(Srv + "Database=" + db)) { c.Open(); var b = (byte[])new System.Data.SqlClient.SqlCommand("SELECT CONVERT(varbinary(100), CARI_ISIM) FROM TBLCASABIT", c).ExecuteScalar(); Assert.Equal("İŞ ĞÜÇÖ ığş", System.Text.Encoding.GetEncoding(1254).GetString(b)); }
                Sql("INSERT TBLKASAMAS(SUBE_KODU,KSMAS_KOD,KSMAS_NAME) VALUES(2,'M',CONVERT(varchar(50),0x4D414E DD5341))".Replace("0x4D414E DD", "0x4D414EDD"), db); Assert.Equal("MANİSA", o.Kasalar().Single().Ad);
            }
        }
        finally { Sql($"ALTER DATABASE {db} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE {db}", "master"); }
    }
    [Fact]
    public void Efatura_resmi_fatura_numarasini_alir()
    {
        _n.FaturaIsle(F(vergi: "1234567890"), true); _n.FaturaIsle(F("D24202700000002", vergi: "1234567890"), true);
        Assert.Equal(2, Oku("SELECT COUNT(*) FROM TBLFATUIRS F JOIN TBLEFATURA E ON E.FATIRS_NO=F.FATIRS_NO AND E.GIB_FATIRS_NO=F.GIB_FATIRS_NO")); Assert.Equal(2, Oku("SELECT COUNT(*) FROM TBLFATUIRS WHERE GIB_FATIRS_NO='D242027000000001'"));
        Assert.Equal(2, Oku("SELECT COUNT(*) FROM TBLKALEMDETAY K JOIN TBLSTHAR S ON S.INCKEYNO=K.REFINCKEYNO"));
    }
    [Fact]
    public void Yarida_hata_olursa_hicbir_satir_kalmaz()
    {
        Sql("DELETE TBLMUPLAN WHERE HESAP_KODU LIKE '391%0003'"); // son adımlardan biri olan muhasebe fişi bozulur
        var f = F(); f.CariKod = "C2"; f.YeniCari = new YeniCari { Kod = "C2", Ad = new string('A', 90), VergiNo = "1", Sube = 2, HesapOneki = "120-02-99-" };
        var h = Assert.Throws<AktarimHatasi>(() => _n.FaturaIsle(f, true)); Assert.Contains("391-02-01-0003", h.Message);
        Assert.Equal(0, Satir("TBLFATUIRS", "TBLSTHAR", "TBLCAHAR", "TBLMUHMAS", "TBLMUHFIS", "TBLFATUEK")); Assert.Equal(1, Satir("TBLCASABIT"));
    }
    [Fact]
    public void Kaydetmeden_deneme_iz_birakmaz_ve_mukerrer_reddedilir()
    {
        _n.FaturaIsle(F(), false); Assert.Equal(0, Satir("TBLFATUIRS", "TBLSTHAR", "TBLMUHFIS")); _n.FaturaIsle(F(), true);
        Assert.Throws<ZatenKayitliHatasi>(() => _n.FaturaIsle(F(), true)); Assert.Equal(1, Satir("TBLFATUIRS"));
    }
    [Fact]
    public void Uzun_adli_yeni_cari_acilir_ve_hesap_sirasi_artar()
    {
        var f = F(); f.CariKod = "C2"; f.YeniCari = new YeniCari { Kod = "C2", Ad = new string('A', 90), VergiNo = "1234567890", Sube = 2, HesapOneki = "120-02-99-" }; _n.FaturaIsle(f, true);
        Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLCASABIT WHERE CARI_KOD='C2' AND M_KOD='120-02-99-0002' AND LEN(CARI_ISIM)=90"));
    }
    [Fact]
    public void Ayni_saniyedeki_tahsilatlar_ayri_anahtar_alir()
    {
        foreach (var n in new[] { "T1", "T2" }) _n.TahsilatYaz(new NetsisTahsilat { FisNo = n, KasaKodu = "MNS01", CariKod = "C1", CariAd = "ALİ", FaturaNo = "X", Aciklama = "A", Tarih = new DateTime(2027, 1, 4), Tutar = 50 }, true);
        Assert.Equal(2, Oku("SELECT COUNT(DISTINCT ENTEGREFKEY) FROM TBLKASA")); Assert.Equal(100, Oku("SELECT SUM(ALACAK) FROM TBLCAHAR WHERE SUBE_KODU=3")); Assert.Equal(2, Satir("TBLMUHMAS"));
    }
    static readonly string[] Belge = { "TBLFATUIRS", "TBLSTHAR", "TBLFATUEK", "TBLEFATURA", "TBLKALEMDETAY", "TBLCAHAR", "TBLKASA", "TBLMUHMAS", "TBLMUHFIS", "TBLMUHFISEK" };
    static NetsisTahsilat T(string no) => new NetsisTahsilat { FisNo = no, KasaKodu = "MNS01", CariKod = "C1", CariAd = "ALİ", FaturaNo = "X", Aciklama = "A", Tarih = new DateTime(2027, 1, 4), Tutar = 50 };
    List<YazilanBelge> Yazilan() => _n.Yazilanlar(DateTime.Today, DateTime.Today);
    string SilmeHatasi() { var b = Yazilan().Single(); var once = Satir(Belge); var h = Assert.Throws<AktarimHatasi>(() => _n.Sil(b, true, k => { })).Message; Assert.Equal(once, Satir(Belge)); return h; }

    [Fact]
    public void Silme_yalnizca_secilen_belgeyi_her_tablodan_siler()
    {
        _n.FaturaIsle(F(), true); _n.TahsilatYaz(T("T1"), true); var once = Belge.Select(x => Satir(x)).ToArray();
        _n.FaturaIsle(F("D24202700000002", kapali: true, vergi: "1234567890"), true); _n.TahsilatYaz(T("T2"), true);
        var l = Yazilan(); Assert.Equal(4, l.Count); Assert.True(l.Single(x => x.No == "D24202700000002").Efatura); var yedek = new List<string>();
        foreach (var b in l.Where(x => x.No.EndsWith("2"))) { _n.Sil(b, false, k => { }); _n.Sil(b, true, k => yedek.AddRange(k.Keys)); }
        Assert.Equal(once, Belge.Select(x => Satir(x)).ToArray()); Assert.Equal(2, Yazilan().Count); Assert.Contains("TBLKALEMDETAY", yedek); Assert.Contains("TBLMUHFIS", yedek);
        _n.FaturaIsle(F("D24202700000002"), true); // silinen belge yeniden aktarılabilir
    }
    [Fact]
    public void Eski_programin_kayitlari_silme_listesine_girmez()
    {
        _n.FaturaIsle(F(), true); _n.TahsilatYaz(T("T1"), true); Sql("UPDATE TBLFATUIRS SET EXTERNALAPPID=NULL; UPDATE TBLKASA SET GECERLI=NULL; UPDATE TBLMUHMAS SET MASACIK2=NULL"); Assert.Empty(Yazilan());
    }
    [Fact] public void Resmi_deftere_giren_silinmez() { _n.FaturaIsle(F(), true); Sql("UPDATE TBLMUHMAS SET RES_YEVM_NO=5"); Assert.Contains("resmî deftere", SilmeHatasi()); }
    [Fact] public void Gonderilmis_efatura_silinmez() { _n.FaturaIsle(F(vergi: "1234567890"), true); Sql("UPDATE TBLEFATURA SET ZARFID='Z'"); Assert.Contains("gönderilmiş", SilmeHatasi()); }
    [Fact] public void Netsiste_degistirilen_silinmez() { _n.FaturaIsle(F(), true); Sql("UPDATE TBLFATUIRS SET DUZELTMEYAPANKUL='ALI'"); Assert.Contains("değiştirilmiş", SilmeHatasi()); }
    [Fact] public void Fise_satir_eklenmisse_silinmez() { _n.TahsilatYaz(T("T1"), true); Sql("UPDATE TBLMUHFIS SET ENTEGREFKEY='BASKA' WHERE SIRA=2"); Assert.Contains("başka satırlar", SilmeHatasi()); }
    [Fact] public void Stok_satiri_baska_subeye_tasinmissa_silinmez() { _n.FaturaIsle(F(), true); Sql("UPDATE TBLSTHAR SET SUBE_KODU=9"); Assert.Contains("stok satırları", SilmeHatasi()); }
    [Fact] public void Islenen_efatura_silinmez() { _n.FaturaIsle(F(vergi: "1234567890"), true); if (Oku("SELECT COUNT(*) FROM sys.columns WHERE object_id=OBJECT_ID('TBLEFATURA') AND name='UUID'") == 0) Sql("ALTER TABLE TBLEFATURA ADD UUID varchar(50)"); Sql("UPDATE TBLEFATURA SET UUID='U'"); Assert.Contains("gönderilmiş", SilmeHatasi()); }
    [Fact] public void E_deftere_giren_silinmez() { _n.FaturaIsle(F(), true); if (Oku("SELECT COUNT(*) FROM sys.columns WHERE object_id=OBJECT_ID('TBLMUHFIS') AND name='EDEFTER_SIRA'") == 0) Sql("ALTER TABLE TBLMUHFIS ADD EDEFTER_SIRA int"); Sql("UPDATE TBLMUHFIS SET EDEFTER_SIRA=0"); Sql("UPDATE TBLMUHFIS SET EDEFTER_SIRA=7 WHERE SIRA=2"); Assert.Contains("resmî deftere", SilmeHatasi()); }
    [Fact] public void Kasasi_degistirilen_silinmez() { _n.TahsilatYaz(T("T1"), true); if (Oku("SELECT COUNT(*) FROM sys.columns WHERE object_id=OBJECT_ID('TBLKASA') AND name='DUZELTMEYAPANKUL'") == 0) Sql("ALTER TABLE TBLKASA ADD DUZELTMEYAPANKUL varchar(12)"); Sql("UPDATE TBLKASA SET DUZELTMEYAPANKUL='ALI'"); Assert.Contains("Kasa kaydı", SilmeHatasi()); }
    [Fact] public void Silme_yarida_hata_verirse_her_sey_yerinde_kalir() { _n.FaturaIsle(F(), true); Sql("CREATE TRIGGER X1 ON TBLMUHMAS AFTER DELETE AS RAISERROR('DUR',16,1); ROLLBACK"); Assert.Contains("silinemedi", SilmeHatasi()); }
    [Fact] public void Yedek_alinamazsa_silinmez() { _n.FaturaIsle(F(), true); Assert.Throws<IOException>(() => _n.Sil(Yazilan().Single(), true, k => throw new IOException())); Assert.Equal(1, Satir("TBLFATUIRS")); }

    [Fact]
    public void Kasa_subesi_fatura_subesinden_ayri_yazilir_ve_denetlenir()
    {
        _n.FaturaIsle(F(kapali: true), true); _n.TahsilatYaz(T("T1"), true);
        Assert.Equal(2, Oku("SELECT SUBE_KODU FROM TBLFATUIRS")); Assert.Equal(2, Oku("SELECT COUNT(*) FROM TBLKASA WHERE SUBE_KODU=3")); Assert.Equal(3, Oku("SELECT SUBE_KODU FROM TBLCAHAR WHERE BELGE_NO='T1'"));
        Assert.Contains("şube 2", _n.HedefDenetle()); Assert.Equal("MNS01", _n.Kasalar().Single().Kod);
        using (var o = new SqlOturum(new Ayarlar(), new SubeAyari { Sube = 2, Kasa = "YOK", KasaSubesi = 3 }, Srv + "Database=" + _db)) Assert.Contains("YOK", Assert.Throws<AktarimHatasi>(() => o.HedefDenetle()).Message);
    }

    [Fact]
    public void Karsilastirma_eksik_alani_gosterir()
    {
        _n.FaturaIsle(F(), true); _n.FaturaIsle(F("D24202700000002"), true); Sql("UPDATE TBLFATUIRS SET KOD1='X' WHERE FATIRS_NO='D24202700000001'; DELETE TBLFATUEK WHERE FATIRSNO='D24202700000002'");
        var l = _n.Karsilastir("D24202700000001", "D24202700000002"); Assert.Contains(l, x => x.Contains("KOD1") && x.Contains("BİZDE BOŞ")); Assert.Contains(l, x => x.StartsWith("TBLFATUEK") && x.Contains("TABLO FARKI"));
    }
}

public class OdemeEslestirmeTestleri
{
    static readonly SubeAyari Sube = new SubeAyari { Sube = 2, Kasa = "MNS01", KasaSubesi = 3 };
    /// <summary>1000 TL'lik fatura: nakit ödeme, bağlı nakit tahsilat ve kalan borç.</summary>
    static (DemoOturum n, AktarimServisi sv, FaturaSatiri f, TahsilatSatiri t) Kur(decimal nakit, decimal tahsilat, decimal kalan, string tur = "VADELISATIS")
    {
        Gunluk.Kapali = true; var n = new DemoOturum(); n.StokTablosu["S"] = new StokBilgi { Kod = "S", PerakendeFiyat = 110 }; n.CariTablosu.Add("C");
        var m = new Musteri { CODE = "C", REGISTEREDNAME = "A", TAXNUMBER = "1" }; const string kod = "20261221_P_D242026000000123";
        var f = new FaturaSatiri { Kaynak = new DosyaFatura { CODE = kod, LEGALNUMBER = "D242026000000123", STATUS = "I", SALESTYPE = tur, ISSUEDATE = new DateTime(2026, 12, 21), DUEDATE = new DateTime(2026, 12, 23), NETAMOUNT = 1000, TAXAMOUNT = 183.33m, OUTSTANDINGAMOUNT = kalan, CUSTOMER = m,
            PAYMENTS = nakit > 0 ? new List<Odeme> { new Odeme { AMOUNT = nakit, PAYMENTFORM = new Kod { CODE = "CASH" } } } : new List<Odeme>(), DETAILS = new List<Detay> { new Detay { PRODUCT = new Kod { CODE = "S" }, QUANTITY = 10, PRICE = 100 } } } };
        var t = new TahsilatSatiri { Kaynak = new DosyaTahsilat { CODE = "2K1", INVOICE_CODE = kod, ISSUEDATE = new DateTime(2026, 12, 21), AMOUNT = tahsilat, PAYMENTFORM = new Kod { CODE = "VADETAH", DESCRIPTION = "Nakit" }, CUSTOMER = m } };
        return (n, new AktarimServisi(n, new Ayarlar(), Sube, "DINO2026"), f, t);
    }
    static void Aktar(AktarimServisi sv, FaturaSatiri f, TahsilatSatiri t) { if (f.Secilebilir) sv.Isle(new[] { f }, true, default); if (t.Secilebilir) sv.Isle(new[] { t }, true, default); }
    static void Kontrol(AktarimServisi sv, FaturaSatiri f, TahsilatSatiri t) => sv.Kontrol(new[] { f }, new[] { t });

    [Fact]
    public void Ayni_para_bir_kez_yazilir()
    {
        var (n, sv, f, t) = Kur(200, 200, 800); Kontrol(sv, f, t); Assert.Equal(OdemeIliskisi.Ayni, f.Iliski); Assert.Equal(Durum.Haric, t.Durum);
        Aktar(sv, f, t); Assert.Equal(200, n.KasaTablosu.Sum(k => k.Tutar)); Assert.Equal(Durum.Aktarilmis, t.Durum);
        Kontrol(sv, f, t); Assert.Equal(Durum.Aktarilmis, f.Durum); Assert.Equal(Durum.Aktarilmis, t.Durum);
    }
    [Fact]
    public void Ayri_paralar_ikisi_de_yazilir()
    {
        var (n, sv, f, t) = Kur(200, 300, 500); Kontrol(sv, f, t); Assert.Equal(OdemeIliskisi.Ayri, f.Iliski); Aktar(sv, f, t); Assert.Equal(500, n.KasaTablosu.Sum(k => k.Tutar));
    }
    [Fact]
    public void Ayri_ve_esit_tutarlar_da_iki_kez_yazilir()
    {
        var (n, sv, f, t) = Kur(200, 200, 600); Kontrol(sv, f, t); Aktar(sv, f, t); Kontrol(sv, f, t); Assert.Equal(400, n.KasaTablosu.Sum(k => k.Tutar)); Assert.Equal(Durum.Aktarilmis, t.Durum);
    }
    [Fact]
    public void Tutmayan_tutar_ikisinde_de_uyarir()
    {
        var (_, sv, f, t) = Kur(200, 150, 100); Kontrol(sv, f, t); Assert.Equal(OdemeIliskisi.Belirsiz, f.Iliski); Assert.Equal(Durum.Uyari, f.Durum); Assert.Equal(Durum.Uyari, t.Durum); Assert.False(t.Secili);
    }
    [Fact]
    public void Once_tahsilattan_yazilan_nakit_faturayla_tekrar_yazilmaz()
    {
        var (n, sv, f, t) = Kur(200, 200, 800); n.TahsilatYaz(Kurallar.Cevir(t, Sube), true); Kontrol(sv, f, t); Assert.True(f.NakitKasada); Assert.Equal(Durum.Hazir, f.Durum); Aktar(sv, f, t); Assert.Equal(200, n.KasaTablosu.Sum(k => k.Tutar)); Assert.Single(n.FaturaTablosu);
    }
    [Fact]
    public void Kayitli_faturanin_eksik_nakdi_tek_basina_yazilir()
    {
        var (n, sv, f, t) = Kur(200, 200, 800); n.FaturaTablosu.Add("D24202600000123|C"); Kontrol(sv, f, t); Assert.True(f.YalnizNakit); Assert.Equal(Durum.Uyari, f.Durum); Assert.Equal(Durum.Haric, t.Durum);
        Aktar(sv, f, t); Assert.Equal(200, n.KasaTablosu.Single().Tutar); Assert.Single(n.FaturaTablosu); Kontrol(sv, f, t); Assert.Equal(Durum.Aktarilmis, f.Durum); Assert.False(f.YalnizNakit);
    }
    [Fact]
    public void Faturada_sifir_yapilan_nakit_tahsilattan_yazilir()
    {
        var (n, sv, f, t) = Kur(200, 200, 800); Kontrol(sv, f, t); f.NakitElle = 0; AktarimServisi.NakitDegisti(f); Assert.Equal(Durum.Hazir, t.Durum); Aktar(sv, f, t); Assert.Equal("2K1", n.KasaTablosu.Single().FisNo);
        Kontrol(sv, f, t); Assert.Equal(Durum.Aktarilmis, t.Durum); Assert.Equal(Durum.Aktarilmis, f.Durum);
    }
    [Fact]
    public void Baska_gunun_dosyasindaki_ayni_nakit_uyarilir()
    {
        var (n, sv, f, t) = Kur(200, 200, 800); n.KasaTablosu.Add(new KasaHareketi { FisNo = "D24202600000123", CariKod = "C", Tarih = new DateTime(2026, 12, 20), Tutar = 200 }); sv.Kontrol(new FaturaSatiri[0], new[] { t }); Assert.Equal(Durum.Uyari, t.Durum); Assert.Contains("20.12.2026", t.Mesaj);
    }
    [Fact]
    public void Kaydi_olmayan_odeme_gosterilir()
    {
        var (_, sv, f, _) = Kur(0, 1, 700); sv.Kontrol(new[] { f }, new TahsilatSatiri[0]); Assert.Equal(300, f.KayitsizOdeme); Assert.Equal(Durum.Hazir, f.Durum); Assert.Contains("300", f.Mesaj);
    }
}
