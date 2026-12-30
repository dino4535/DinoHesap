using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using DinoAktarim;
using Xunit;

/// <summary>Aktarım ve geri alma, Netsis şemasındaki geçici LocalDB veritabanında.</summary>
public class AktarimTestleri : IDisposable
{
    const string Srv = @"Server=(localdb)\MSSQLLocalDB;Integrated Security=true;Pooling=false;Connect Timeout=30;";
    static readonly DateTime Gun = new DateTime(2026, 12, 21);
    string _kasa = "GAZ01"; SubeAyari Sube => new SubeAyari { Sube = 4, Kasa = _kasa, KasaSubesi = 0 };
    static readonly string[] Tablolar = { "TBLFATUIRS", "TBLFATUEK", "TBLSTHAR", "TBLKALEMDETAY", "TBLEFATURA", "TBLCAHAR", "TBLKASA", "TBLMUHMAS", "TBLMUHFIS", "TBLMUHFISEK" };
    readonly string _db = "DinoTest_" + Guid.NewGuid().ToString("N"), _yedek = Path.Combine(Path.GetTempPath(), "dinotest_" + Guid.NewGuid().ToString("N"));

    void Sql(string s, string db = null) { using (var c = new System.Data.SqlClient.SqlConnection(Srv + "Database=" + (db ?? _db))) { c.Open(); new System.Data.SqlClient.SqlCommand(s, c).ExecuteNonQuery(); } }
    decimal Oku(string s) { using (var c = new System.Data.SqlClient.SqlConnection(Srv + "Database=" + _db)) { c.Open(); return Convert.ToDecimal(new System.Data.SqlClient.SqlCommand(s, c).ExecuteScalar()); } }
    int[] Sayilar() => Tablolar.Select(t => (int)Oku("SELECT COUNT(*) FROM " + t)).ToArray();

    public AktarimTestleri()
    {
        Gunluk.Kapali = true; Sql($"CREATE DATABASE {_db} COLLATE Turkish_CI_AS", "master"); Sql(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "netsis-sema.sql")));
        foreach (var h in new[] { "600-04-01-0001", "391-04-01-0004", "391-04-01-0003", "100-04", "120-04-99-0001", "195-01" }) Sql($"INSERT TBLMUPLAN(SUBE_KODU,ISLETME_KODU,HESAP_KODU,HS_ADI,HS_GRKOD) VALUES(4,1,'{h}','H',12)");
        Sql("INSERT TBLKASAMAS(SUBE_KODU,KSMAS_KOD,MUH_KOD) VALUES(0,'GAZ01','100-04'); INSERT TBLSTSABIT(SUBE_KODU,ISLETME_KODU,STOK_KODU,STOK_ADI,SATIS_FIAT4) VALUES(4,1,'S','S',110);" +
            "INSERT TBLCASABIT(SUBE_KODU,ISLETME_KODU,CARI_KOD,CARI_ISIM,M_KOD) VALUES(4,1,'C1','ALİ','120-04-99-0001'),(4,1,'P1','AYŞE','195-01')");
    }
    public void Dispose() { Sql($"ALTER DATABASE {_db} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE {_db}", "master"); if (Directory.Exists(_yedek)) Directory.Delete(_yedek, true); }

    static DosyaFatura F(int no, string odeme = "CASH", string cari = "C1", decimal kdv = 183.33m) => new DosyaFatura
    {
        CODE = "K" + no, LEGALNUMBER = "D502026" + no.ToString("D9"), STATUS = "I", SALESTYPE = odeme == null ? "VADELISATIS" : "HHSATIS", ISSUEDATE = Gun, DUEDATE = Gun, NETAMOUNT = 1000, TAXAMOUNT = kdv, POSITION = new Kod { CODE = "P" }, CUSTOMER = new Musteri { CODE = cari, REGISTEREDNAME = "AD " + cari, TAXNUMBER = "1" },
        PAYMENTS = odeme == null ? new List<Odeme>() : new List<Odeme> { new Odeme { AMOUNT = 1000, PAYMENTFORM = new Kod { CODE = odeme } } }, DETAILS = new List<Detay> { new Detay { PRODUCT = new Kod { CODE = "S" }, QUANTITY = 10, PRICE = 100 } }
    };
    static DosyaTahsilat T(string no, string cari = "C1", decimal tutar = 200) => new DosyaTahsilat { CODE = no, INVOICE_CODE = "20261220_X_D502026000000099", ISSUEDATE = Gun, AMOUNT = tutar, POSITION = new Kod { CODE = "P" }, PAYMENTFORM = new Kod { CODE = "VADETAH", DESCRIPTION = "Vadeli Tahsilat" }, CUSTOMER = new Musteri { CODE = cari, REGISTEREDNAME = "AD " + cari } };
    static EkKayit E(string tip, decimal t, string cari) => new EkKayit { Id = tip, Tip = tip, Tutar = t, CariKod = cari, CariAd = "AD " + cari };

    List<AktarimOlayi> Aktar(decimal? torba, IEnumerable<DosyaFatura> f, IEnumerable<DosyaTahsilat> t = null, bool uyarililar = false, params EkKayit[] ek)
    {
        var l = new List<AktarimOlayi>(); var i = new KontrolIstegi { Sirket = "TEST2026", Tarih = Gun, Sube = Sube, Dosya = new SatisDosyasi { INVOICES = f.ToList(), COLLECTIONS = (t ?? new DosyaTahsilat[0]).ToList() }, Pozisyonlar = new List<PozisyonIstegi> { new PozisyonIstegi { Kod = "P", Torba = torba, Ekler = ek.ToList() } } };
        using (var o = new SqlOturum(new Ayarlar(), Sube, Srv + "Database=" + _db)) AktarimIsi.Calistir(i, uyarililar, o, new Ayarlar(), l.Add, default); return l;
    }
    List<AktarimOlayi> GeriAlma(IEnumerable<AktarimOlayi> yazilan)
    {
        var l = new List<AktarimOlayi>(); using (var o = new SqlOturum(new Ayarlar(), Sube, Srv + "Database=" + _db)) GeriAl.Calistir(yazilan.Where(x => x.Olay == "sonuc" && x.Durum == "Aktarildi").Select(x => new BelgeAnahtari { Tur = x.Tur, BelgeNo = x.BelgeNo, CariKod = x.CariKod }).ToList(), o, "TEST2026", _yedek, l.Add); return l;
    }
    static Dictionary<string, int> Durumlar(IEnumerable<AktarimOlayi> l) => l.Where(x => x.Olay == "sonuc").GroupBy(x => x.Durum).ToDictionary(g => g.Key, g => g.Count());
    void Dengeli() { Assert.Equal(0, Oku("SELECT ISNULL(SUM(CASE BA WHEN '1' THEN TUTAR ELSE -TUTAR END),0) FROM TBLMUHFIS")); Assert.Equal(0, Oku("SELECT COUNT(*) FROM (SELECT FISNO, SUBE_KODU FROM TBLMUHFIS GROUP BY FISNO, SUBE_KODU HAVING SUM(CASE BA WHEN '1' THEN TUTAR ELSE -TUTAR END)<>0) X")); }

    static EkKayit[] Ekler => new[] { E("GELMEYEN_HAVALE_NAKIT", 50, "C1"), E("ACIK", 30, "P1"), E("FAZLA", -5, "P1"), E("DIGER", 9, null) };

    [Fact]
    public void Butun_belgeler_yazilir_kasa_ve_cari_dogru_cikar()
    {
        var l = Aktar(1250, new[] { F(1), F(2, null), F(3, "HAVALE") }, new[] { T("T1") }, false, Ekler);
        Assert.Equal(new Dictionary<string, int> { ["Aktarildi"] = 7 }, Durumlar(l)); Assert.Equal("bitti", l.Last().Olay); Dengeli();
        Assert.Equal(1225, Oku("SELECT SUM(CASE IO WHEN 'G' THEN TUTAR ELSE -TUTAR END) FROM TBLKASA")); Assert.Equal(3, Oku("SELECT COUNT(*) FROM TBLFATUIRS"));
        // Müşteri: 2 açık fatura 2000 borç, 250 tahsilat; personel: 30 açık - 5 fazla
        Assert.Equal(1750, Oku("SELECT SUM(BORC-ALACAK) FROM TBLCAHAR WHERE CARI_KOD='C1'")); Assert.Equal(25, Oku("SELECT SUM(BORC-ALACAK) FROM TBLCAHAR WHERE CARI_KOD='P1'"));
        Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLKASA K JOIN TBLMUHFIS F ON F.ENTEGREFKEY=K.ENTEGREFKEY JOIN TBLMUHMAS M ON M.MAS_FISNO=F.FISNO AND M.SUBE_KODU=F.SUBE_KODU WHERE K.IO='C' AND K.GECERLI='H' AND K.SUBE_KODU=0 AND M.FISTIP='E' AND F.BA='1' AND F.HES_KOD='195-01' AND F.TUTAR=30"));
        Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLKASA WHERE ACIKLAMA NOT LIKE ' %' AND FISNO LIKE 'GH%' AND TUTAR=50"));
    }
    [Fact]
    public void Kendi_yazdigimiz_kasa_kayitlari_kasa_okumasinda_sayilir()
    {
        Aktar(1250, new[] { F(1), F(2, null), F(3, "HAVALE") }, new[] { T("T1") }, false, Ekler); Assert.Equal(2, Oku("SELECT COUNT(DISTINCT GECERLI) FROM TBLKASA")); // kapalı faturada E, diğerlerinde H: ikisi de kasada
        using (var o = new SqlOturum(new Ayarlar(), Sube, Srv + "Database=" + _db)) { var k = o.KasaHareketleri("GAZ01", Gun, Gun); var g = Assert.Single(k.Gunler); Assert.Equal(("2026-12-21", 1255m, 30m, 0m, 0), (g.Tarih, g.Giris, g.Cikis, k.Onceki, k.DigerHareket)); Assert.Equal(1225, o.KasaHareketleri("GAZ01", Gun.AddDays(1), Gun.AddDays(1)).Onceki); }
    }
    [Fact]
    public void Ikinci_kez_calisinca_yeni_kayit_acilmaz()
    {
        Aktar(1250, new[] { F(1), F(2, null) }, new[] { T("T1") }, false, Ekler); var once = Sayilar();
        var l = Aktar(1250, new[] { F(1), F(2, null) }, new[] { T("T1") }, false, Ekler); Assert.Equal(new Dictionary<string, int> { ["Aktarilmis"] = 6 }, Durumlar(l)); Assert.DoesNotContain(l, x => x.Olay == "basliyor"); Assert.Equal(once, Sayilar());
    }
    [Fact]
    public void Torba_tutmazsa_ya_da_hesap_kaydedilmemisse_hic_yazilmaz()
    {
        var once = Sayilar(); Assert.Contains("fark var", Assert.Single(Aktar(900, new[] { F(1) })).Mesaj); Assert.Equal("hata", Assert.Single(Aktar(null, new[] { F(1) })).Olay); Assert.Equal(once, Sayilar());
    }
    [Fact]
    public void Uyarili_belge_istenmedikce_atlanir_hatali_belge_digerlerini_durdurmaz()
    {
        var bozuk = F(3, null); bozuk.DETAILS[0].PRODUCT.CODE = "YOK"; var u = F(2, null, kdv: 190m);
        Assert.Equal(new Dictionary<string, int> { ["Aktarildi"] = 1, ["Atlandi"] = 1, ["Hata"] = 1 }, Durumlar(Aktar(1000, new[] { F(1), u, bozuk })));
        Assert.Equal(new Dictionary<string, int> { ["Aktarilmis"] = 1, ["Aktarildi"] = 1, ["Hata"] = 1 }, Durumlar(Aktar(1000, new[] { F(1), u, bozuk }, null, true)));
    }
    [Fact]
    public void Faturayla_acilan_carinin_tahsilati_ayni_aktarimda_yazilir()
    {
        var l = Aktar(200, new[] { F(1, null, "YENI") }, new[] { T("T1", "YENI") }); Assert.Equal(new Dictionary<string, int> { ["Aktarildi"] = 2 }, Durumlar(l)); Assert.Equal(800, Oku("SELECT SUM(BORC-ALACAK) FROM TBLCAHAR WHERE CARI_KOD='YENI'"));
    }
    [Fact]
    public void Geri_alinca_kayitlar_baslangica_doner_ve_yedegi_kalir()
    {
        var once = Sayilar(); var l = Aktar(1250, new[] { F(1), F(2, null) }, new[] { T("T1") }, false, Ekler); Assert.NotEqual(once, Sayilar());
        var g = GeriAlma(l); Assert.Equal(new Dictionary<string, int> { ["Silindi"] = 6 }, Durumlar(g)); Assert.Equal(once, Sayilar()); var dosyalar = Directory.GetFiles(_yedek, "*.xml.gz", SearchOption.AllDirectories); Assert.Equal(6, dosyalar.Length);
        var okunan = dosyalar.Select(x => { var d = new System.Data.DataSet(); using (var z = new System.IO.Compression.GZipStream(File.OpenRead(x), System.IO.Compression.CompressionMode.Decompress)) d.ReadXml(z); return d; }).ToList();
        Assert.Equal(2, okunan.Count(d => d.Tables.Contains("TBLFATUIRS"))); Assert.All(okunan, d => Assert.True(d.Tables["TBLMUHFIS"].Rows.Count >= 2));
        Assert.All(GeriAlma(l).Where(x => x.Olay == "sonuc"), x => Assert.Contains("zaten yok", x.Mesaj));
        Assert.Equal(new Dictionary<string, int> { ["Aktarildi"] = 6 }, Durumlar(Aktar(1250, new[] { F(1), F(2, null) }, new[] { T("T1") }, false, Ekler)));
    }
    [Fact]
    public void Kasa_ayari_degisince_tahsilatlar_ikinci_kez_yazilmaz()
    {
        Aktar(1250, new[] { F(1) }, new[] { T("T1") }, false, Ekler); var once = Sayilar(); Sql("INSERT TBLKASAMAS(SUBE_KODU,KSMAS_KOD,MUH_KOD) VALUES(0,'GAZ02','100-04')"); _kasa = "GAZ02";
        Assert.Equal(new Dictionary<string, int> { ["Aktarilmis"] = 5 }, Durumlar(Aktar(1250, new[] { F(1) }, new[] { T("T1") }, false, Ekler))); Assert.Equal(once, Sayilar());
    }
    [Fact]
    public void Baska_programin_faturasi_silinmez()
    {
        var l = Aktar(1000, new[] { F(1) }); Sql("UPDATE TBLFATUIRS SET EXTERNALAPPID=NULL"); var once = Sayilar(); Assert.Equal(new Dictionary<string, int> { ["Basarisiz"] = 1 }, Durumlar(GeriAlma(l))); Assert.Equal(once, Sayilar());
    }
    [Fact]
    public void Kayitli_faturanin_yalniz_nakdi_geri_alinir_fatura_kalir()
    {
        var f = F(1, null); f.PAYMENTS = new List<Odeme> { new Odeme { AMOUNT = 300, PAYMENTFORM = new Kod { CODE = "CASH" } } }; Aktar(300, new[] { f }, null, true); Sql("DELETE FROM TBLKASA");
        var l = Aktar(300, new[] { f }, null, true); Assert.Equal("nakit", Assert.Single(l, x => x.Olay == "sonuc").Tur); GeriAlma(l); Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLFATUIRS")); Assert.Equal(0, Oku("SELECT COUNT(*) FROM TBLKASA"));
    }
    [Fact]
    public void Iptal_edilince_suren_belgeden_sonra_durur()
    {
        var iptal = new System.Threading.CancellationTokenSource(); var l = new List<AktarimOlayi>(); var i = new KontrolIstegi { Sirket = "TEST2026", Tarih = Gun, Sube = Sube, Dosya = new SatisDosyasi { INVOICES = new List<DosyaFatura> { F(1), F(2) }, COLLECTIONS = new List<DosyaTahsilat>() }, Pozisyonlar = new List<PozisyonIstegi> { new PozisyonIstegi { Kod = "P", Torba = 2000 } } };
        using (var o = new SqlOturum(new Ayarlar(), Sube, Srv + "Database=" + _db)) AktarimIsi.Calistir(i, false, o, new Ayarlar(), x => { l.Add(x); if (x.Olay == "sonuc") iptal.Cancel(); }, iptal.Token);
        Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLFATUIRS")); Assert.Equal("durduruldu", l.Last().Olay);
    }
    [Fact]
    public void Baglanti_kopunca_geri_alma_durur()
    {
        var l = Aktar(2000, new[] { F(1), F(2) }); var iptal = new System.Threading.CancellationTokenSource(); var g = new List<AktarimOlayi>();
        using (var o = new SqlOturum(new Ayarlar(), Sube, Srv + "Database=" + _db)) GeriAl.Calistir(l.Where(x => x.Durum == "Aktarildi").Select(x => new BelgeAnahtari { Tur = x.Tur, BelgeNo = x.BelgeNo, CariKod = x.CariKod }).ToList(), o, "TEST2026", _yedek, x => { g.Add(x); if (x.Olay == "sonuc") iptal.Cancel(); }, iptal.Token);
        Assert.Equal(1, Oku("SELECT COUNT(*) FROM TBLFATUIRS")); Assert.Equal("durduruldu", g.Last().Olay);
    }
    [Fact]
    public void Kayitli_belgenin_sahibi_netsisteki_isaretten_bulunur()
    {
        Aktar(1250, new[] { F(1), F(2, null) }, new[] { T("T1") }, false, Ekler); Sql("UPDATE TBLFATUIRS SET EXTERNALAPPID='DINOAKTARIM' WHERE TIPI=2; UPDATE TBLMUHMAS SET MASACIK2='DINOAKTARIM' WHERE MAS_FISNO IN (SELECT F.FISNO FROM TBLMUHFIS F JOIN TBLKASA K ON K.ENTEGREFKEY=F.ENTEGREFKEY WHERE K.FISNO='T1') AND FISTIP='T'");
        var l = Aktar(1250, new[] { F(1), F(2, null) }, new[] { T("T1") }, false, Ekler).Where(x => x.Olay == "sonuc").ToList(); Assert.All(l, x => Assert.Equal("Aktarilmis", x.Durum)); Assert.Equal(4, l.Count(x => x.Bizim)); Assert.False(l.Single(x => x.BelgeNo == "T1").Bizim);
    }
    [Fact]
    public void Kasa_cikisi_netsis_kaydiyla_karsilastirilir_iz_birakmaz()
    {
        Aktar(0, new DosyaFatura[0], null, false, E("ACIK", 30, "P1")); var once = Sayilar();
        using (var o = new SqlOturum(new Ayarlar(), Sube, Srv + "Database=" + _db))
        {
            var t = new NetsisTahsilat { FisNo = "TA9", KasaKodu = "GAZ01", CariKod = "P1", CariAd = "A", Aciklama = "X", Tarih = Gun, Tutar = 1, Plasiyer = "P" }; Assert.Contains("bulunamadı", o.KasaCikisDogrula(t).Single());
            Sql("UPDATE TBLKASA SET KAYITYAPANKUL='AYSE'"); Assert.Contains("kasa çıkışı", string.Join("\n", o.KasaCikisDogrula(t))); Assert.Equal(once, Sayilar());
        }
    }
    [Theory]
    [InlineData("TEST2026", "", true)]
    [InlineData("DINO2026", "", false)]
    [InlineData("DINO2026", "DINO2025, DINO2026", true)]
    [InlineData("DINO2026", "DINO", false)]
    public void Canli_sirkete_yazmak_ayri_onay_ister(string sirket, string onay, bool beklenen) => Assert.Equal(beklenen, AktarimIsi.YazmaAcik(sirket, onay));
}
