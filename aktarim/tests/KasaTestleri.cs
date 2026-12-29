using System;
using System.IO;
using System.Linq;
using DinoAktarim;
using Newtonsoft.Json;
using Xunit;

/// <summary>Kasa hareketlerinin okunması, Netsis şemasındaki geçici LocalDB veritabanında.</summary>
public class KasaTestleri : IDisposable
{
    const string Srv = @"Server=(localdb)\MSSQLLocalDB;Integrated Security=true;Pooling=false;Connect Timeout=30;";
    static readonly DateTime Bas = new DateTime(2026, 12, 10), Bit = new DateTime(2026, 12, 12);
    readonly string _db = "DinoTest_" + Guid.NewGuid().ToString("N");

    void Sql(string s, string db = null) { using (var c = new System.Data.SqlClient.SqlConnection(Srv + "Database=" + (db ?? _db))) { c.Open(); new System.Data.SqlClient.SqlCommand(s, c).ExecuteNonQuery(); } }
    static string Yazi(string x) => x == null ? "NULL" : "'" + x + "'";
    void Hareket(string kasa, string tarih, string io, string tutar) => Sql($"INSERT TBLKASA(KSMAS_KOD,TARIH,IO,TUTAR) VALUES('{kasa}',{Yazi(tarih)},{Yazi(io)},{tutar})");
    KasaDurumu Oku(string kasa = "GAZ01") { using (var o = new SqlOturum(new Ayarlar(), new SubeAyari { Sube = -1 }, Srv + "Database=" + _db)) return o.KasaHareketleri(kasa, Bas, Bit); }
    static string Gunler(KasaDurumu k) => string.Join(" ", k.Gunler.Select(g => FormattableString.Invariant($"{g.Tarih}:{g.Giris}/{g.Cikis}")));

    public KasaTestleri()
    {
        Gunluk.Kapali = true; Sql($"CREATE DATABASE {_db} COLLATE Turkish_CI_AS", "master"); Sql(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "netsis-sema.sql")));
        Sql("INSERT TBLKASAMAS(SUBE_KODU,KSMAS_KOD,KSMAS_NAME) VALUES(0,'GAZ01',N'GAZİ KASA '),(0,'GAZ02','B')");
    }
    public void Dispose() => Sql($"ALTER DATABASE {_db} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE {_db}", "master");

    [Fact]
    public void Onceki_bakiye_ve_gunler_ayrilir_son_gun_tam_sayilir()
    {
        Hareket("GAZ01", "20251231", "G", "1000"); Hareket("GAZ01", "20261209 23:59:59", "C", "250.25");
        Hareket("GAZ01", "20261212 23:59", "G", "7"); Hareket("GAZ01", "20261210 00:00", "G", "100.005"); Hareket("GAZ01", "20261210 15:30", "G", "0.10"); Hareket("GAZ01", "20261210 16:00", "C", "40");
        Hareket("GAZ01", "20261213 00:00", "G", "5000"); Hareket("GAZ02", "20261201", "G", "900"); Hareket("GAZ02", "20261211", "G", "900");
        var k = Oku(); Assert.Equal("GAZİ KASA", k.KasaAdi); Assert.Equal(749.75m, k.Onceki); Assert.Equal("2026-12-10:100.11/40.00 2026-12-12:7.00/0.00", Gunler(k)); Assert.Equal(0, k.DigerHareket);
    }
    [Fact]
    public void Yonu_bilinmeyen_kayit_bakiyeye_girmez_ama_bildirilir()
    {
        Hareket("GAZ01", "20261201", null, "1"); Hareket("GAZ01", "20261211", "X", "1"); Hareket("GAZ01", "20261211", " ", "1"); Hareket("GAZ01", "20261213", "X", "1"); Hareket("GAZ02", "20261211", "X", "1"); Hareket("GAZ01", "20261212", "G", "NULL");
        var k = Oku(); Assert.Equal(3, k.DigerHareket); Assert.Equal(0, k.Onceki); Assert.Equal("2026-12-12:0.00/0.00", Gunler(k));
    }
    [Fact]
    public void Dolgulu_ve_kucuk_harfli_kodlar_da_sayilir()
    {
        Sql("ALTER TABLE TBLKASA ALTER COLUMN IO char(3); ALTER TABLE TBLKASA ALTER COLUMN KSMAS_KOD char(8)"); Hareket("gaz01", "20261211", "g", "10"); Hareket("GAZ01", "20261211", "c", "4"); Hareket("GAZ01  ", "20261211", " G", "1");
        foreach (var kasa in new[] { "GAZ01", " gaz01 " }) { var k = Oku(kasa); Assert.Equal("2026-12-11:11.00/4.00", Gunler(k)); Assert.Equal(0, k.DigerHareket); }
    }
    [Fact]
    public void Hareketsiz_kasa_bos_doner_tanimsiz_kasa_hatadir()
    {
        var k = Oku("GAZ02"); Assert.Equal(0, k.Onceki); Assert.Empty(k.Gunler);
        Assert.Equal("YOK kasası Netsis'te tanımlı değil.", Assert.Throws<AktarimHatasi>(() => Oku("YOK")).Message); Assert.Throws<AktarimHatasi>(() => Oku("GAZ0%"));
    }
    [Fact]
    public void Kasa_kartindaki_devir_bakiyeye_katilir_devirden_onceki_hareket_iki_kez_sayilmaz()
    {
        Hareket("GAZ01", "20251231", "G", "9000"); Hareket("GAZ01", "20251231", "X", "1"); Hareket("GAZ01", "20260101", "G", "10"); Hareket("GAZ01", "20261209", "C", "4"); Hareket("GAZ01", "20261211", "G", "7");
        Sql("UPDATE TBLKASAMAS SET KSSONDEV_D='20260101 10:00', KSSONDEV_T=500.5 WHERE KSMAS_KOD='GAZ01'"); var k = Oku(); Assert.Equal(("2026-01-01", 500.5m, 506.5m, 0), (k.DevirTarihi, k.DevirTutari, k.Onceki, k.DigerHareket)); Assert.Equal("2026-12-11:7.00/0.00", Gunler(k));
        k = Oku("GAZ02"); Assert.Equal((null, 0m), (k.DevirTarihi, k.DevirTutari)); Assert.Contains("\"devirTarihi\":null", JsonConvert.SerializeObject(k, Program.Json));
        
        // Tarihi boş devir en baştan geçerlidir: 500,5 + 9000 + 10 - 4
        Sql("UPDATE TBLKASAMAS SET KSSONDEV_D='19000101'"); k = Oku(); Assert.Null(k.DevirTarihi); Assert.Equal(9506.5m, k.Onceki);
        Sql("ALTER TABLE TBLKASAMAS DROP COLUMN KSSONDEV_D, KSSONDEV_T"); k = Oku(); Assert.Equal((null, 0m), (k.DevirTarihi, k.DevirTutari));
    }
    [Theory]
    [InlineData("20261211", 95)] // devir aralığın içinde: 11'inin başında 100, 10'undaki +5 geri alınır
    [InlineData("20261220", 77)] // devir aralıktan sonra: 5, 7 ve 13'ündeki 11 geri alınır
    [InlineData("20261213", 88)]
    public void Devirden_onceki_gunler_geriye_dogru_hesaplanir(string devir, int onceki)
    {
        Hareket("GAZ01", "20261209", "G", "1000"); Hareket("GAZ01", "20261210", "G", "5"); Hareket("GAZ01", "20261211", "G", "7"); Hareket("GAZ01", "20261213", "G", "11"); Hareket("GAZ01", "20261221", "G", "3000"); Hareket("GAZ02", "20261210", "G", "9");
        Sql($"UPDATE TBLKASAMAS SET KSSONDEV_D='{devir}', KSSONDEV_T=100 WHERE KSMAS_KOD='GAZ01'"); var k = Oku(); Assert.Equal(onceki, k.Onceki); Assert.Equal("2026-12-10:5.00/0.00 2026-12-11:7.00/0.00", Gunler(k));
    }
    [Fact]
    public void Cevap_sozlesmedeki_adlarla_yazilir()
    {
        Hareket("GAZ01", "20261211", "G", "12.5");
        Assert.Equal("{\"kasaAdi\":\"GAZİ KASA\",\"onceki\":0.00,\"gunler\":[{\"tarih\":\"2026-12-11\",\"giris\":12.50,\"cikis\":0.00}],\"digerHareket\":0,\"devirTarihi\":null,\"devirTutari\":0.0}", JsonConvert.SerializeObject(Oku(), Program.Json));
    }
}

public class KasaIstegiTestleri
{
    [Theory]
    [InlineData("GAZ01", "2026-12-01", "2026-12-01", true)]
    [InlineData("GAZ01", "2026-10-01", "2026-12-31", true)] // 92 gün
    [InlineData("GAZ01", "2026-09-30", "2026-12-31", false)]
    [InlineData("GAZ01", "2026-12-02", "2026-12-01", false)]
    [InlineData("GAZ01", "01.12.2026", "2026-12-01", false)]
    [InlineData("GAZ01", "2026-02-30", "2026-03-01", false)]
    [InlineData("GAZ01", "2026-12-01", null, false)]
    [InlineData("GAZ01", null, "2026-12-01", false)]
    [InlineData("GAZ01", "0001-01-01", "0001-01-01", false)] // SQL datetime 1753'ten başlar
    [InlineData("GAZ01", "9999-12-31", "9999-12-31", false)]
    [InlineData(" ", "2026-12-01", "2026-12-01", false)]
    [InlineData(null, "2026-12-01", "2026-12-01", false)]
    public void Gecersiz_kasa_istegi_sorgulanmadan_reddedilir(string kasa, string bas, string bit, bool gecerli)
    {
        var hata = Program.KasaIstegiHatasi(kasa, bas, bit, out var ilk, out var son); Assert.Equal(gecerli, hata == null);
        if (gecerli) Assert.Equal((bas, bit), (ilk.ToString("yyyy-MM-dd"), son.ToString("yyyy-MM-dd")));
    }
}
