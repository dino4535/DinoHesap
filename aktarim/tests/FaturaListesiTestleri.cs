using System;
using System.IO;
using System.Linq;
using DinoAktarim;
using Xunit;

/// <summary>Fatura Eşleştirme'nin okuduğu fatura listesi, Netsis şemasındaki geçici LocalDB veritabanında.</summary>
public class FaturaListesiTestleri : IDisposable
{
    const string Srv = @"Server=(localdb)\MSSQLLocalDB;Integrated Security=true;Pooling=false;Connect Timeout=30;";
    readonly string _db = "DinoTest_" + Guid.NewGuid().ToString("N");
    void Sql(string s, string db = null) { using (var c = new System.Data.SqlClient.SqlConnection(Srv + "Database=" + (db ?? _db))) { c.Open(); new System.Data.SqlClient.SqlCommand(s, c).ExecuteNonQuery(); } }
    void Fatura(int sube, string yon, string no, string cari, string tarih, string tutar = "10.5", string gib = "NULL") =>
        Sql($"INSERT TBLFATUIRS(SUBE_KODU,ISLETME_KODU,FTIRSIP,FATIRS_NO,CARI_KODU,TARIH,TIPI,GENELTOPLAM,GIB_FATIRS_NO) VALUES({sube},1,'{yon}','{no}','{cari}','{tarih}',4,{tutar},{gib})");
    SqlOturum Ac() => new SqlOturum(new Ayarlar(), new SubeAyari { Sube = -1 }, Srv + "Database=" + _db);

    public FaturaListesiTestleri()
    {
        Gunluk.Kapali = true; Sql($"CREATE DATABASE {_db} COLLATE Turkish_CI_AS", "master"); Sql(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "netsis-sema.sql")));
        Sql("INSERT TBLCASABIT(SUBE_KODU,ISLETME_KODU,CARI_KOD,CARI_ISIM,VERGI_NUMARASI) VALUES(0,1,'A',N'ŞİRKET','1111111111'),(0,1,'B',N'KİŞİ',' '); INSERT TBLCASABITEK(CARI_KOD,TCKIMLIKNO) VALUES('A','33333333333'),('B','22222222222')");
    }
    public void Dispose() => Sql($"ALTER DATABASE {_db} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE {_db}", "master");

    [Fact]
    public void Butun_subelerin_istenen_yondeki_faturalari_son_gun_tam_okunur()
    {
        Fatura(4, "1", "D36202600000001", "A", "20261210"); Fatura(2, "1", "D11202600000002", "B", "20261212 23:59", "NULL"); Fatura(0, "1", "D11202600000003", "YOK", "20261213"); Fatura(0, "1", "D11202600000004", "YOK", "20261209 23:59");
        Fatura(6, "2", "GIB202600000001", "B", "20261211", "7", "'GIB2026000000001'"); Fatura(6, "3", "IRS202600000001", "B", "20261211");
        using (var o = Ac())
        {
            var l = o.FaturaListesi("1", new DateTime(2026, 12, 10), new DateTime(2026, 12, 12)).OrderBy(x => x.Tarih).ToList();
            Assert.Equal(new[] { (4, "D36202600000001", "A", "ŞİRKET", "1111111111", "2026-12-10", 4, 10.5m), (2, "D11202600000002", "B", "KİŞİ", "22222222222", "2026-12-12", 4, 0m) }, l.Select(x => (x.Sube, x.No, x.CariKod, x.CariAd, x.VergiNo, x.Tarih, x.Tipi, x.Tutar)));
            var g = Assert.Single(o.FaturaListesi("2", new DateTime(2026, 12, 10), new DateTime(2026, 12, 12))); Assert.Equal(("2", "GIB2026000000001", 6), (g.Yon, g.GibNo, g.Sube));
        }
    }
    [Fact]
    public void Numarayla_arama_tarihe_bakmaz_yone_bakar_500den_cok_numara_bolunur()
    {
        Fatura(4, "1", "D36202600000001", "A", "20260105"); Fatura(4, "2", "D36202600000001", "B", "20260106"); Fatura(4, "1", "D36202600001200", "YOK", "20260107");
        using (var o = Ac())
        {
            var l = o.FaturaBul("1", Enumerable.Range(1, 1200).Select(i => $"D362026{i:00000000}")).OrderBy(x => x.No).ToList();
            Assert.Equal(new[] { ("D36202600000001", "A"), ("D36202600001200", "YOK") }, l.Select(x => (x.No, x.CariKod))); Assert.Equal("", l[1].CariAd);
            Assert.Empty(o.FaturaBul("1", Array.Empty<string>()));
            Fatura(3, "2", "012026280107065", "A", "20260301", "5", "'0012026280107065'"); Fatura(3, "1", "BASKA", "A", "20260301", "5", "'0012026280107065'");
            Assert.Equal("012026280107065", Assert.Single(o.FaturaBul("2", new[] { "0012026280107065" })).No); Assert.Empty(o.FaturaBul("1", new[] { "0012026280107065" }));
        }
    }
}
