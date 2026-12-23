using System;
using System.Collections.Generic;
using System.Linq;
using DinoAktarim;
using Xunit;

public class SirketTestleri
{
    [Fact]
    public void Veritabani_adi_elle_yazilabilir_liste_verilirse_daralir()
    {
        Assert.True(Program.Izinli("", "DINO2027")); Assert.True(Program.Izinli("TEST2026, DINO2026", "dino2026")); Assert.False(Program.Izinli("TEST2026", "DINO2026"));
        Assert.All(new[] { "", null, "a;b", "DINO2026;Password=x", "x y" }, ad => Assert.False(Program.Izinli("", ad)));
    }
    [Fact]
    public void Canli_sirkete_yazma_sunucu_onayi_olmadan_kapali()
    {
        Assert.False(AktarimIsi.YazmaAcik("DINO2027", "")); Assert.True(AktarimIsi.YazmaAcik("DINO2027", "DINO2026,dino2027")); Assert.True(AktarimIsi.YazmaAcik("test2026", ""));
    }
}

public class DuzeltmeTestleri
{
    static DosyaFatura F(string tur, (string kod, decimal t)[] odeme, params (string tip, decimal t)[] dagilim) => new DosyaFatura
    {
        STATUS = "I", SALESTYPE = tur, NETAMOUNT = 100, OUTSTANDINGAMOUNT = 0, PAYMENTS = odeme.Select(o => new Odeme { AMOUNT = o.t, PAYMENTFORM = new Kod { CODE = o.kod } }).ToList(),
        DAGILIM = dagilim.Select(d => new Dagilim { type = d.tip, amount = d.t }).ToList()
    };
    static (bool kapali, decimal kasa, OdemeTipi tip) S(DosyaFatura f) { Duzeltme.Uygula(f); return (Kurallar.KapaliMi(f), Duzeltme.KasayaGiren(f), Kurallar.OdemeTipiBul(f)); }
    static readonly (string, decimal)[] Yok = new (string, decimal)[0];

    [Fact]
    public void Fatura_yeni_odeme_tipine_gore_yazilir()
    {
        Assert.Equal((true, 100, OdemeTipi.Nakit), S(F("HHSATIS", new[] { ("CASH", 100m) })));
        Assert.Equal((true, 100, OdemeTipi.Nakit), S(F("HHSATIS", new[] { ("HAVALE", 100m) }, ("NAKIT", 100))));
        Assert.Equal((true, 100, OdemeTipi.Nakit), S(F("VADELISATIS", Yok, ("NAKIT", 100))));
        Assert.Equal((false, 0, OdemeTipi.Vadeli), S(F("HHSATIS", new[] { ("CASH", 100m) }, ("VADELI", 100))));
        Assert.Equal((false, 0, OdemeTipi.Havale), S(F("HHSATIS", new[] { ("CASH", 100m) }, ("HAVALE", 100))));
        Assert.Equal((false, 0, OdemeTipi.Havale), S(F("HHSATIS", new[] { ("CASH", 100m) }, ("BANKCARD", 100))));
        Assert.Equal((false, 40, OdemeTipi.NakitVeHavale), S(F("HHSATIS", new[] { ("HAVALE", 100m) }, ("HAVALE", 60), ("NAKIT", 40))));
        Assert.Equal((false, 40, OdemeTipi.Vadeli), S(F("VADELISATIS", Yok, ("VADELI", 60), ("NAKIT", 40))));
    }
    [Fact]
    public void Vadeli_satistaki_kismi_nakit_iki_kez_sayilmaz()
    {
        Assert.Equal((true, 100, OdemeTipi.Nakit), S(F("VADELISATIS", new[] { ("CASH", 8m) }, ("NAKIT", 100)))); Assert.Equal((false, 8, OdemeTipi.Vadeli), S(F("VADELISATIS", new[] { ("CASH", 8m) })));
    }
    [Fact]
    public void Iptal_fatura_kasaya_girmez() { var f = F("HHSATIS", new[] { ("CASH", 100m) }); f.STATUS = "X"; Assert.Equal(0, Duzeltme.KasayaGiren(f)); }

    [Theory]
    [InlineData("VADETAHHAV", "NAKIT", 100, 100)]
    [InlineData("VADETAHBANK", "NAKIT", 100, 100)]
    [InlineData("VADETAH", "VADETAHHAV", 100, 0)]
    [InlineData("VADETAH", "VADETAH", 100, 100)]
    [InlineData("VADETAHHAV", null, 0, 0)]
    public void Tahsilat(string dosyada, string yeni, int tutar, int kasa)
    {
        var t = new DosyaTahsilat { AMOUNT = 100, PAYMENTFORM = new Kod { CODE = dosyada }, DAGILIM = yeni == null ? null : new List<Dagilim> { new Dagilim { type = yeni, amount = tutar } } }; Duzeltme.Uygula(t); Assert.Equal(kasa, Duzeltme.KasayaGiren(t));
    }
    [Fact]
    public void Tahsilatin_yalnizca_nakde_cevrilen_kismi_yazilir()
    {
        var t = new DosyaTahsilat { AMOUNT = 100, PAYMENTFORM = new Kod { CODE = "VADETAHHAV" }, DAGILIM = new List<Dagilim> { new Dagilim { type = "VADETAHHAV", amount = 70 }, new Dagilim { type = "NAKIT", amount = 30 } } }; Duzeltme.Uygula(t); Assert.Equal(30, Duzeltme.KasayaGiren(t));
    }
}

public class KontrolServisiTestleri
{
    static readonly Musteri M = new Musteri { CODE = "C", REGISTEREDNAME = "A", TAXNUMBER = "1" };
    static DosyaFatura F(string no, string poz, string odeme) => new DosyaFatura
    {
        CODE = no, LEGALNUMBER = no, STATUS = "I", SALESTYPE = odeme == null ? "VADELISATIS" : "HHSATIS", ISSUEDATE = new DateTime(2026, 12, 21), DUEDATE = new DateTime(2026, 12, 23), NETAMOUNT = 1000, TAXAMOUNT = 183.33m, POSITION = new Kod { CODE = poz }, CUSTOMER = M,
        PAYMENTS = odeme == null ? new List<Odeme>() : new List<Odeme> { new Odeme { AMOUNT = 1000, PAYMENTFORM = new Kod { CODE = odeme } } }, DETAILS = new List<Detay> { new Detay { PRODUCT = new Kod { CODE = "S" }, QUANTITY = 10, PRICE = 100 } }
    };
    static DemoOturum Netsis() { Gunluk.Kapali = true; var n = new DemoOturum(); n.StokTablosu["S"] = new StokBilgi { Kod = "S", PerakendeFiyat = 110 }; n.CariTablosu.Add("C"); n.CariTablosu.Add("P1"); return n; }
    static EkKayit E(string tip, decimal t, string cari) => new EkKayit { Id = tip + t, Tip = tip, Tutar = t, CariKod = cari, CariAd = "AD" };
    static PozisyonSonucu Kontrol(DemoOturum n, decimal? torba, params EkKayit[] ek) => KontrolServisi.Calistir(new KontrolIstegi
    {
        Sirket = "TEST2026", Tarih = new DateTime(2026, 12, 21), Sube = new SubeAyari { Sube = 2, Kasa = "K" }, Dosya = new SatisDosyasi { INVOICES = new List<DosyaFatura> { F("D242026000000001", "P", "CASH"), F("D242026000000002", "P", null), F("D242026000000003", "Q", "CASH") }, COLLECTIONS = new List<DosyaTahsilat>() },
        Pozisyonlar = new List<PozisyonIstegi> { new PozisyonIstegi { Kod = "P", Torba = torba, Ekler = ek.ToList() } }
    }, n, new Ayarlar()).Pozisyonlar.Single();

    [Fact]
    public void Torba_kasaya_yazilacakla_karsilastirilir()
    {
        var r = Kontrol(Netsis(), 1000); Assert.True(r.TorbaTutuyor); Assert.Equal(1000, r.KasayaYazilacak); Assert.Equal(2, r.Satirlar.Count); Assert.Equal(2, r.Durumlar["Hazir"]);
        r = Kontrol(Netsis(), 900); Assert.False(r.TorbaTutuyor); Assert.Contains("fark var", r.Sorunlar.Single()); Assert.True(Kontrol(Netsis(), null).TorbaTutuyor);
    }
    [Fact]
    public void Duzeltmeler_kasaya_dogru_yonde_girer()
    {
        var r = Kontrol(Netsis(), 1050, E("GELMEYEN_HAVALE_NAKIT", 50, "C"), E("ACIK", 30, "P1"), E("FAZLA", -5, "P1"), E("DIGER", 7, null));
        Assert.True(r.TorbaTutuyor); Assert.Equal(1050, r.KasayaYazilacak); Assert.Equal(1025, r.KasaNet); Assert.Equal(1, r.Durumlar["Haric"]); Assert.All(r.Satirlar.Where(x => x.BelgeNo != null), x => Assert.InRange(x.BelgeNo.Length, 1, 15));
    }
    [Fact]
    public void Netsiste_olmayan_cari_hata_verir()
    {
        var r = Kontrol(Netsis(), 1050, E("GELMEYEN_HAVALE_NAKIT", 50, "YOK"), E("ACIK", 30, "YOK2")); Assert.Equal(2, r.Durumlar["Hata"]); Assert.All(r.Satirlar.Where(x => x.Durum == "Hata"), x => Assert.Equal("Cari Netsis'te yok", x.Mesaj));
    }
    [Fact]
    public void Daha_once_yazilan_duzeltme_taninir()
    {
        var n = Netsis(); var e = E("GELMEYEN_HAVALE_NAKIT", 50, "C"); var tarih = new DateTime(2026, 12, 21); n.KasaTablosu.Add(new KasaHareketi { FisNo = KontrolServisi.FisNo(e, tarih), CariKod = "C", Tarih = tarih, Tutar = 50 });
        Assert.Equal("Aktarilmis", Kontrol(n, 1050, e).Satirlar.Single(x => x.Tur == "duzeltme").Durum);
    }
}
