using System;
using System.Collections.Generic;
using System.Data;
using System.Data.SqlClient;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace DinoAktarim
{
    /// <summary>
    /// Belgeleri NetOpenX kullanmadan doğrudan Netsis tablolarına yazar. Alan değerleri eski DinoProgram'dan
    /// çıkarılmıştır; bilinçli farklar docs/sql-kayit.md içindedir. Her belge tek transaction'dır.
    /// </summary>
    public sealed partial class SqlOturum : INetsisOturum
    {
        const string Kullanici = "DINOSOFT";
        /// <summary>Bu uygulamanın belgelerini masaüstü programınınkinden (DINOAKTARIM) ayırır; geri alma yalnızca bu işareti taşıyanı siler.</summary>
        const string UygulamaKimligi = "DINOHESAP";
        static readonly DateTime BosTarih = new DateTime(1900, 1, 1);

        /// <summary>Netsis sürümüne göre bulunmayabilen, yokluğu kaydı bozmayan kolonlar.</summary>
        static readonly HashSet<string> SurumeBagli = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "TBLMUHMAS.YIL_KODU", "TBLMUHMAS.MASACIK3", "TBLMUHFIS.YIL_KODU", "TBLMUHFISEK.MUHYIL_KODU", "TBLMUHFISEK.KAYITTARIHI", "TBLCAHAR.BAGLANTI_NO",
            "TBLFATUIRS.EXTERNALAPPID", "TBLFATUIRS.EXTERNALREFID", "TBLFATUIRS.VADEBAZT", "TBLFATUIRS.HIZMET_FAT", "TBLFATUIRS.EXFIILITARIH", "TBLSTHAR.STHAR_TESTAR",
            "TBLKASA.ZAMAN", "TBLKASA.GECERLI", "TBLMUPLAN.HS_BLKZ", "TBLMUPLAN.KAYITYAPANKUL", "TBLMUPLAN.KAYITTARIHI", "TBLCASABIT.KAYITYAPANKUL", "TBLCASABIT.KAYITTARIHI"
        };
        public static readonly string[] YazilanTablolar = { "TBLFATUIRS", "TBLFATUEK", "TBLSTHAR", "TBLKALEMDETAY", "TBLEFATURA", "TBLCAHAR", "TBLKASA",
            "TBLMUHMAS", "TBLMUHFIS", "TBLMUHFISEK", "TBLMUPLAN", "TBLMUPLANEK", "TBLCASABIT", "TBLCASABITEK" };

        sealed class Kolon { public string Tip; public int Uzunluk; }

        readonly SqlConnection _c; readonly Ayarlar _a; readonly SubeAyari _s;
        readonly Dictionary<string, Dictionary<string, Kolon>> _sema = new Dictionary<string, Dictionary<string, Kolon>>(StringComparer.OrdinalIgnoreCase);
        SqlTransaction _t; DateTime _sonAnahtar;
        // Gönderilmeyi bekleyen INSERT'ler: her biri tek satırdır, hata satır numarasından tablo bulunur.
        readonly StringBuilder _sb = new StringBuilder(); readonly List<SqlParameter> _sp = new List<SqlParameter>(); readonly List<string> _satir = new List<string>();
        readonly Dictionary<string, bool> _mukellef = new Dictionary<string, bool>(); readonly Dictionary<string, string> _hesap = new Dictionary<string, string>(); readonly Dictionary<string, string> _kasaHesabi = new Dictionary<string, string>();
        readonly Dictionary<string, (int n, double ms, double enUzun)> _sure = new Dictionary<string, (int, double, double)>(); readonly Stopwatch _omur = Stopwatch.StartNew();
        bool _latin; bool? _aySiraIndeksi; readonly Dictionary<string, (long id, int sira)> _aySira = new Dictionary<string, (long, int)>();
        /// <summary>Aynı komutta en son eklenen TBLSTHAR satırının kimliği.</summary>
        static readonly object SonKimlik = new object();

        public SqlOturum(Ayarlar a, string sirket, SubeAyari sube) : this(a, sube, BaglantiMetni(a, sirket)) { }

        /// <summary>Testler için: hazır bağlantı metniyle açar.</summary>
        public SqlOturum(Ayarlar a, SubeAyari sube, string baglanti)
        {
            _a = a; _s = sube.Kopya().BosHesaplariDoldur(); _c = new SqlConnection(baglanti);
            try { _c.Open(); }
            catch (SqlException ex)
            {
                var ad = _c.Database; _c.Dispose(); if (ex.Number == 4060) throw new AktarimHatasi($"{ad} veritabanı bu SQL sunucusunda yok ya da kullanıcının erişim yetkisi yok.", ex);
                throw new AktarimHatasi("SQL Server'a bağlanılamadı: " + ex.Message, ex);
            }
            // Netsis, Latin1 veritabanında Türkçe harfleri 1254 baytlarıyla saklar (İ → Ý). Okurken ve yazarken çevrilir.
            _latin = Metin("SELECT COLLATIONPROPERTY(CONVERT(sysname, DATABASEPROPERTYEX(DB_NAME(),'Collation')),'CodePage')") == "1252";
        }

        public static string BaglantiMetni(Ayarlar a, string sirket)
        {
            if (string.IsNullOrWhiteSpace(a.SqlSunucu)) throw new AktarimHatasi("Ayarlar'da SQL sunucusu boş.");
            // Paket boyu tek ağ paketine (1500 bayt) sığar. Varsayılan 8000 iken 2-5 KB'lık her istek ağda yarım saniye bekliyordu (30.12.2026 ölçümü).
            return new SqlConnectionStringBuilder { DataSource = a.SqlSunucu, InitialCatalog = sirket, UserID = a.VtKullanici, Password = a.VtSifre,
                ConnectTimeout = 10, Pooling = false, PacketSize = 1400, ApplicationName = "DinoAktarim" }.ConnectionString;
        }

        public bool MukerreriKendiDenetler => true;
        public bool YeniCariDenenir => true;
        public bool TahsilatDenenir => true;
        int KasaSubesi => _s.KasaSubesi ?? _s.Sube;

        // ---- SQL yardımcıları

        SqlCommand Komut(string sql, params object[] p)
        {
            var k = new SqlCommand(sql, _c, _t) { CommandTimeout = 60 };
            for (var i = 0; i < p.Length; i++) k.Parameters.Add(Parametre("@" + i, p[i] is string s ? Yaz(s) : p[i], arama: true));
            return k;
        }

        static SqlParameter Parametre(string ad, object x, bool arama)
        {
            // Aramada varchar: Netsis kolonları varchar olduğu için nvarchar parametre indeksleri devre dışı bırakır.
            if (x is string s) return new SqlParameter(ad, arama ? SqlDbType.VarChar : SqlDbType.NVarChar) { Value = s, Size = s.Length <= 100 ? 100 : 4000 };
            // Uzunluk sabit tutulur; değişirse SQL Server her komutu yeniden derler.
            if (x is decimal) return new SqlParameter(ad, SqlDbType.Decimal) { Precision = 28, Scale = 8, Value = x };
            if (x is DateTime) return new SqlParameter(ad, SqlDbType.DateTime) { Value = x };
            return new SqlParameter(ad, x ?? DBNull.Value);
        }

        string Metin(string sql, params object[] p)
        {
            using (var k = Komut(sql, p)) { var x = Olc(sql, () => k.ExecuteScalar()); return x == null || x is DBNull ? null : Oku(Convert.ToString(x).Trim()); }
        }
        int Sayi(string sql, params object[] p) { using (var k = Komut(sql, p)) return Convert.ToInt32(Olc(sql, () => k.ExecuteScalar())); }

        static readonly Encoding B1252 = Encoding.GetEncoding(1252), B1254 = Encoding.GetEncoding(1254);
        string Yaz(string x) => _latin && x != null ? B1252.GetString(B1254.GetBytes(x)) : x;
        string Oku(string x) => _latin && x != null ? B1254.GetString(B1252.GetBytes(x)) : x;

        T Olc<T>(string sql, Func<T> is_)
        {
            var w = Stopwatch.StartNew();
            try { return is_(); }
            finally
            {
                var ms = w.Elapsed.TotalMilliseconds; var ad = sql.StartsWith("#") ? sql.Substring(1) : "okuma " + (Regex.Match(sql, @"\bFROM\s+(\w+)").Groups[1].Value is var t && t != "" ? t : "diğer");
                _sure.TryGetValue(ad, out var v); _sure[ad] = (v.n + 1, v.ms + ms, Math.Max(v.enUzun, ms));
            }
        }

        IEnumerable<object[]> Satirlar(string sql, params object[] p)
        {
            var l = new List<object[]>();
            using (var k = Komut(sql, p)) using (var r = Olc(sql, () => k.ExecuteReader()))
                while (r.Read()) { var o = new object[r.FieldCount]; r.GetValues(o); for (var i = 0; i < o.Length; i++) if (o[i] is string m) o[i] = Oku(m); l.Add(o); }
            return l;
        }

        IEnumerable<object[]> Parcali(string sql, IEnumerable<string> degerler)
        {
            var l = degerler.Distinct().ToList();
            for (var i = 0; i < l.Count; i += 500)
            {
                var p = l.Skip(i).Take(500).Cast<object>().ToArray();
                foreach (var r in Satirlar(string.Format(sql, string.Join(",", p.Select((_, n) => "@" + n))), p)) yield return r;
            }
        }

        Dictionary<string, Kolon> Sema(string tablo)
        {
            if (_sema.TryGetValue(tablo, out var d)) return d;
            d = Satirlar("SELECT COLUMN_NAME, DATA_TYPE, ISNULL(CHARACTER_MAXIMUM_LENGTH,-1) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA='dbo' AND TABLE_NAME=@0", tablo)
                .ToDictionary(r => (string)r[0], r => new Kolon { Tip = (string)r[1], Uzunluk = Convert.ToInt32(r[2]) }, StringComparer.OrdinalIgnoreCase);
            if (d.Count == 0) throw new AktarimHatasi($"{tablo} tablosu bulunamadı ya da görme yetkisi yok.");
            return _sema[tablo] = d;
        }

        void Ekle(string tablo, params (string ad, object deger)[] alanlar)
        {
            var sema = Sema(tablo); var yaz = new List<(string ad, object deger)>();
            foreach (var (ad, deger) in alanlar)
            {
                if (deger == null) continue;
                if (!sema.TryGetValue(ad, out var k))
                {
                    if (SurumeBagli.Contains(tablo + "." + ad)) continue;
                    throw new AktarimHatasi($"Bu veritabanında {tablo}.{ad} kolonu yok.");
                }
                if (deger is string s && k.Uzunluk > 0 && s.TrimEnd().Length > k.Uzunluk)
                    throw new AktarimHatasi($"\"{s}\" çok uzun: {tablo}.{ad} en fazla {k.Uzunluk} karakter.");
                yaz.Add((ad, deger));
            }
            string Deger(object x)
            {
                if (x == SonKimlik) return "@kimlik";
                if (x is int n && (n == 0 || n == 1)) return n.ToString();
                if (x is string m && (m == "" || m == " " || m.Length == 1 && char.IsLetterOrDigit(m[0]) && m[0] < 128)) return "'" + m + "'";
                var ad = "@p" + _sp.Count; _sp.Add(Parametre(ad, x is string y ? Yaz(y) : x, arama: false)); return ad;
            }
            _sb.Append($"INSERT INTO dbo.{tablo} ({string.Join(",", yaz.Select(x => "[" + x.ad + "]"))}) VALUES ({string.Join(",", yaz.Select(x => Deger(x.deger)))});\n"); _satir.Add(tablo);
        }

        void SatirEkle(string sql) { _sb.Append(sql).Append('\n'); _satir.Add(null); }

        /// <summary>Biriken INSERT'leri tek seferde sunucuya yollar.</summary>
        void Gonder(string ad)
        {
            if (_satir.Count == 0) return;
            using (var k = new SqlCommand(_sb.ToString(), _c, _t) { CommandTimeout = 120 })
            {
                k.Parameters.AddRange(_sp.ToArray()); var tablolar = _satir.ToList(); Bosalt();
                try { Olc("#" + ad, () => k.ExecuteNonQuery()); }
                catch (SqlException ex)
                {
                    var t = string.IsNullOrEmpty(ex.Procedure) ? tablolar.ElementAtOrDefault(ex.LineNumber - 1) : ex.Procedure + " tetikleyicisi";
                    throw new AktarimHatasi($"{t ?? ad} yazılamadı: {ex.Message}", ex);
                }
            }
        }
        void Bosalt() { _sb.Clear(); _sp.Clear(); _satir.Clear(); }

        /// <summary>Metni kolona sığacak kadar keser; yalnızca ad ve açıklama alanlarında kullanılır.</summary>
        string Sigdir(string tablo, string kolon, string x) => Sema(tablo).TryGetValue(kolon, out var k) && k.Uzunluk > 0 ? Kurallar.Kes(x, k.Uzunluk) : x;

        /// <summary>Belgeyi bütün olarak yazar: hata olursa ya da kaydet=false ise hiçbir satır kalmaz.</summary>
        void Butun(bool kaydet, Action is_)
        {
            if (_c.State != ConnectionState.Open) _c.Open();
            using (var t = _c.BeginTransaction(IsolationLevel.ReadCommitted))
            {
                _t = t; Bosalt();
                try
                {
                    // İki bilgisayar aynı anda aktarım yaparsa numaralar çakışmasın.
                    if (Sayi("SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 30000; DECLARE @r int; EXEC @r = sp_getapplock @Resource='DinoAktarim', @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=30000; SELECT @r") < 0)
                        throw new AktarimHatasi("Başka bir bilgisayarda aktarım sürüyor, sıra beklenemedi.");
                    is_(); Gonder("diğer kayıtlar");
                    Olc(kaydet ? "#onaylama" : "#geri alma", () => { if (kaydet) t.Commit(); else t.Rollback(); return 0; });
                }
                finally { _t = null; }
            }
        }

        // ---- okuma

        public Dictionary<string, StokBilgi> Stoklar(IEnumerable<string> kodlar)
        {
            var d = new Dictionary<string, StokBilgi>(StringComparer.OrdinalIgnoreCase);
            foreach (var r in Parcali("SELECT STOK_KODU, CONVERT(decimal(18,4), ISNULL(SATIS_FIAT4,0)) FROM TBLSTSABIT WHERE STOK_KODU IN ({0})", kodlar))
            { var k = ((string)r[0]).Trim(); d[k] = new StokBilgi { Kod = k, PerakendeFiyat = (decimal)r[1] }; }
            return d;
        }
        public HashSet<string> Cariler(IEnumerable<string> kodlar) => new HashSet<string>(
            Parcali("SELECT CARI_KOD FROM TBLCASABIT WHERE CARI_KOD IN ({0})", kodlar).Select(r => ((string)r[0]).Trim()), StringComparer.OrdinalIgnoreCase);
        public HashSet<string> Faturalar(IEnumerable<string> nolar) => new HashSet<string>(
            Parcali("SELECT FATIRS_NO, CARI_KODU FROM TBLFATUIRS WHERE FTIRSIP='1' AND FATIRS_NO IN ({0})", nolar).Select(r => ((string)r[0]).Trim() + "|" + ((string)r[1]).Trim()), StringComparer.OrdinalIgnoreCase);
        const string FaturaAlanlari = "SELECT A.SUBE_KODU, A.FTIRSIP, A.FATIRS_NO, ISNULL(A.GIB_FATIRS_NO,''), A.CARI_KODU, ISNULL(C.CARI_ISIM,''), CASE WHEN LTRIM(RTRIM(ISNULL(C.VERGI_NUMARASI,'')))<>'' THEN C.VERGI_NUMARASI ELSE ISNULL(E.TCKIMLIKNO,'') END, A.TARIH, ISNULL(A.TIPI,0), CONVERT(decimal(18,2), ISNULL(A.GENELTOPLAM,0)) " +
            "FROM TBLFATUIRS A WITH (NOLOCK) LEFT JOIN TBLCASABIT C WITH (NOLOCK) ON C.CARI_KOD=A.CARI_KODU LEFT JOIN TBLCASABITEK E WITH (NOLOCK) ON E.CARI_KOD=A.CARI_KODU ";
        static NetsisFaturasi FaturaOku(object[] r) => new NetsisFaturasi { Sube = Convert.ToInt32(r[0]), Yon = ((string)r[1]).Trim(), No = ((string)r[2]).Trim(), GibNo = ((string)r[3]).Trim(), CariKod = ((string)r[4]).Trim(), CariAd = ((string)r[5]).Trim(),
            VergiNo = ((string)r[6]).Trim(), Tarih = Convert.ToDateTime(r[7]).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), Tipi = Convert.ToInt32(r[8]), Tutar = (decimal)r[9] };
        /// <summary>Bütün şubelerin faturaları, yalnızca okunur. yon: 1 satış, 2 alış.</summary>
        public List<NetsisFaturasi> FaturaListesi(string yon, DateTime ilk, DateTime son) => Satirlar(FaturaAlanlari + "WHERE A.FTIRSIP=@0 AND A.TARIH>=@1 AND A.TARIH<@2", yon, ilk.Date, son.Date.AddDays(1)).Select(FaturaOku).ToList();
        /// <summary>Verilen numaralar, tarihi ne olursa olsun. Alışta 16 haneli resmî numara GIB_FATIRS_NO'da da aranır; satışta orada GİB'in değil programın numarası durur.</summary>
        public List<NetsisFaturasi> FaturaBul(string yon, IEnumerable<string> nolar) => Parcali(FaturaAlanlari + "WHERE A.FTIRSIP='" + (yon == "2" ? "2" : "1") + "' AND (A.FATIRS_NO IN ({0})" + (yon == "2" ? " OR A.GIB_FATIRS_NO IN ({0})" : "") + ")", nolar).Select(FaturaOku).ToList();
        public List<KasaHareketi> KasaFisleri(IEnumerable<string> nolar) => Parcali("SELECT ISNULL(FISNO,''), ISNULL(KOD,''), TARIH, CONVERT(decimal(18,4), ISNULL(TUTAR,0)) FROM TBLKASA WHERE IO='G' AND FISNO IN ({0})", nolar)
            .Select(r => new KasaHareketi { FisNo = ((string)r[0]).Trim(), CariKod = ((string)r[1]).Trim(), Tarih = Convert.ToDateTime(r[2]), Tutar = (decimal)r[3] }).ToList();
        public List<KasaHareketi> KasaTahsilatlari(string kasa, DateTime ilk, DateTime son) =>
            Satirlar("SELECT ISNULL(FISNO,''), ISNULL(KOD,''), TARIH, CONVERT(decimal(18,4), ISNULL(TUTAR,0)) FROM TBLKASA WHERE IO='G' AND TIP='C' AND KSMAS_KOD=@0 AND TARIH>=@1 AND TARIH<@2", kasa, ilk.Date, son.Date.AddDays(1))
            .Select(r => new KasaHareketi { FisNo = ((string)r[0]).Trim(), CariKod = ((string)r[1]).Trim(), Tarih = Convert.ToDateTime(r[2]), Tutar = (decimal)r[3] }).ToList();

        // ---- cari

        public void CariAc(YeniCari c) => Butun(true, () => CariYaz(c));

        void CariYaz(YeniCari c)
        {
            var simdi = DateTime.Now;
            var onek = c.HesapOneki;
            var hesap = Kurallar.SonrakiHesap(onek, Metin("SELECT MAX(HESAP_KODU) FROM TBLMUPLAN WITH (UPDLOCK, HOLDLOCK) WHERE HS_GRKOD='12' AND HESAP_KODU LIKE @0", onek + "%"));
            Ekle("TBLMUPLAN", ("SUBE_KODU", c.Sube), ("ISLETME_KODU", 1), ("HESAP_KODU", hesap), ("AGM", "M"), ("HS_ADI", Sigdir("TBLMUPLAN", "HS_ADI", c.Ad)), ("HS_YD_ADI", "1"),
                ("HS_GRKOD", "12"), ("CALIS_TIP", "A"), ("CALIS_BAG", "E"), ("DOVIZLIMI", "H"), ("DOVIZ_TIPI", 0), ("HESAPLAMATURU", "K"), ("DOVIZKONTROL", "H"), ("UPDATE_KODU", "X"),
                ("ONAYTIPI", "A"), ("ONAYNUM", 0), ("HS_BLKZ", "A"), ("KAYITYAPANKUL", Kullanici), ("KAYITTARIHI", simdi));
            Ekle("TBLMUPLANEK", Kull(("KOD", hesap), ("KAYITTARIHI", simdi), ("KAYITYAPANKUL", Kullanici)));
            Ekle("TBLCASABIT", ("SUBE_KODU", c.Sube), ("ISLETME_KODU", 1), ("CARI_KOD", c.Kod), ("ULKE_KODU", "TR"), ("CARI_ISIM", Sigdir("TBLCASABIT", "CARI_ISIM", c.Ad)), ("CARI_TIP", "A"),
                ("RAPOR_KODU5", c.RaporKodu5), ("VERGI_NUMARASI", c.VergiNo), ("DETAY_KODU", 0), ("NAKLIYE_KATSAYISI", 0), ("RISK_SINIRI", 0), ("TEMINATI", 0), ("CARISK", 0), ("CCRISK", 0),
                ("SARISK", 0), ("SCRISK", 0), ("CM_BORCT", 0), ("CM_ALACT", 0), ("KOSULKODU", " "), ("ISKONTO_ORANI", 0), ("VADE_GUNU", 0), ("LISTE_FIATI", 0), ("ACIK3", c.RuhsatNo), ("M_KOD", hesap),
                ("DOVIZ_TIPI", 0), ("DOVIZ_TURU", 0), ("HESAPTUTMASEKLI", "Y"), ("DOVIZLIMI", "H"), ("UPDATE_KODU", "X"), ("PLASIYER_KODU", c.Plasiyer), ("LOKALDEPO", 0), ("F_YEDEK1", 0), ("ODEMETIPI", 0),
                ("ONAYTIPI", "A"), ("ONAYNUM", 0), ("MUSTERIBAZIKDV", "H"), ("AGIRLIK_ISK", 0), ("KAYITYAPANKUL", Kullanici), ("KAYITTARIHI", simdi));
            Ekle("TBLCASABITEK", Kull(("CARI_KOD", c.Kod), ("KAYITTARIHI", simdi), ("KAYITYAPANKUL", Kullanici), ("SALES_VOLUME", 0), ("PRIM", 0), ("I_YEDEK1", c.Sube),
                ("TCKIMLIKNO", c.VergiNo?.Length == 11 ? c.VergiNo : null)));
            Gonder("cari kartı");
        }
        static (string, object)[] Kull(params (string, object)[] a) => a.Concat(Enumerable.Range(1, 8).Select(i => ("KULL" + i + "N", (object)0))).ToArray();

        // ---- muhasebe

        sealed class FisSatiri { public string Hesap, HesapAdi, Ba, Aciklama; public decimal Tutar; }

        string HesapAdi(string hesap, string ne, bool sakla = true)
        {
            if (string.IsNullOrEmpty(hesap)) throw new AktarimHatasi($"{ne} için muhasebe hesabı tanımlı değil.");
            if (_hesap.TryGetValue(hesap, out var ad)) return ad;
            var r = Satirlar("SELECT ISNULL(HS_ADI,'') FROM TBLMUPLAN WHERE HESAP_KODU=@0", hesap).FirstOrDefault() ?? throw new AktarimHatasi($"{ne} muhasebe hesabı hesap planında yok: {hesap}");
            ad = ((string)r[0]).Trim();
            // Müşteri hesapları saklanmaz: denemede açılan hesap geri alınır, aynı kod başka cariye verilebilir.
            if (sakla) _hesap[hesap] = ad;
            return ad;
        }

        /// <summary>Fiş numarası: 0000 + şube + sıra, toplam 15 karakter.</summary>
        string YeniFisNo(int sube, int ay)
        {
            var onek = "0000" + sube; var hane = 15 - onek.Length;
            var son = Metin($"SELECT MAX(MAS_FISNO) FROM TBLMUHMAS WITH (UPDLOCK, HOLDLOCK) WHERE AY_KODU=@0 AND SUBE_KODU=@1 AND MAS_FISNO LIKE @2 AND LEN(MAS_FISNO)=15", ay, sube, onek + "%");
            if (son == null) return onek + "1".PadLeft(hane, '0');
            if (!long.TryParse(son.Substring(onek.Length), out var n)) throw new AktarimHatasi($"Son muhasebe fiş numarası beklenen biçimde değil: {son}");
            return onek + (n + 1).ToString().PadLeft(hane, '0');
        }

        string FisYaz(int sube, DateTime tarih, string baslik, string fisTipi, string belgeTipi, string belgeNo, string anahtar, string hareket, bool entegreYontemi, string isaret, List<FisSatiri> satirlar)
        {
            var borc = satirlar.Where(x => x.Ba == "1").Sum(x => x.Tutar); var alacak = satirlar.Where(x => x.Ba == "2").Sum(x => x.Tutar);
            if (borc != alacak || borc <= 0) throw new AktarimHatasi($"Muhasebe fişi dengesiz: borç {borc:N2}, alacak {alacak:N2}");
            var simdi = DateTime.Now; var no = YeniFisNo(sube, tarih.Month);
            Ekle("TBLMUHMAS", ("AY_KODU", tarih.Month), ("MAS_FISNO", no), ("MASACIK1", baslik), ("MASACIK2", UygulamaKimligi), ("RES_YEVM_NO", 0), ("FISTIP", fisTipi), ("VERSIYON", "5.0@0"), ("SUBE_KODU", sube), ("YEDEK8", 0),
                ("KAYITYAPANKUL", Kullanici), ("KAYITTARIHI", simdi), ("MASACIK3", " "), ("YEDEK2", isaret), ("YIL_KODU", tarih.Year));
            var aySira = AySira(sube, tarih);
            var i = 0;
            foreach (var s in satirlar)
            {
                i++;
                Ekle("TBLMUHFIS", ("AY_KODU", tarih.Month), ("FISNO", no), ("SIRA", i), ("HES_KOD", s.Hesap), ("TARIH", tarih), ("BA", s.Ba), ("ACIKLAMA", Sigdir("TBLMUHFIS", "ACIKLAMA", s.Aciklama)),
                    ("TUTAR", s.Tutar), ("MIKTAR", 0), ("REF_KOD", " "), ("ACIKLAMA2", " "), ("DOVIZTIP", 0), ("DOVIZTUT", 0), ("FIRMADOVTIP", 0), ("FIRMADOVTUT", 0), ("UPDATEKODU", " "), ("EVRAKTARIHI", tarih),
                    ("HESAPISMI", Sigdir("TBLMUHFIS", "HESAPISMI", s.HesapAdi ?? HesapAdi(s.Hesap, "Fiş satırı", sakla: false))), ("YONTEM", entegreYontemi ? "E" : null), ("ENTEGREFKEY", anahtar), ("YEDEK1", " "), ("YEDEK3", 0), ("YEDEK4", 0),
                    ("YEDEK5", 0), ("YEDEK6", 0), ("YEDEK7", 0), ("YEDEK8", " "), ("YEDEK9", " "), ("YEDEK10", 0), ("YEDEK11", BosTarih), ("PROJE_KODU", _s.Proje), ("SUBE_KODU", sube), ("SUBELI", "H"), ("HARKONTROL", 0),
                    ("KAYITYAPANKUL", Kullanici), ("KAYITTARIHI", simdi), ("DUZELTMEYAPANKUL", " "), ("BFORMCARIKODU", " "), ("BFORMBELGENO", " "), ("ISLEMSIRANO", 1), ("KAYITSEKLI", "D"), ("MGECDK", hareket),
                    ("KULL_ID", 21), ("ISLEMTIPI", " "), ("YEDEK2", isaret), ("YIL_KODU", tarih.Year));
                Ekle("TBLMUHFISEK", ("SUBE_KODU", sube), ("MUHAY_KODU", tarih.Month), ("MUHFISNO", no), ("MUHSIRA", i), ("KAYITYAPANKUL", Kullanici), ("KAYITTARIHI", simdi), ("AYSIRA", aySira + i), ("BELGE_TIPI", belgeTipi),
                    ("BELGE_NO", belgeNo), ("TARIH", tarih), ("ISLEM_TIPI", 1), ("S_YEDEK2", isaret), ("MUHYIL_KODU", tarih.Year));
            }
            Gonder("muhasebe fişi");
            return no;
        }

        /// <summary>
        /// TBLMUHFISEK'te o ayın son sırası. Tablo büyüktür; kimlik kolonunda indeks varsa ilk okumadan sonra yalnızca yeni satırlara bakılır.
        /// </summary>
        int AySira(int sube, DateTime t)
        {
            var kosul = $"SUBE_KODU={sube} AND MUHAY_KODU={t.Month}" + (Sema("TBLMUHFISEK").ContainsKey("MUHYIL_KODU") ? $" AND (MUHYIL_KODU={t.Year} OR MUHYIL_KODU IS NULL)" : ""); // yılı boş yazılmış fişler de sayılır
            if (_aySiraIndeksi == null)
                _aySiraIndeksi = Sema("TBLMUHFISEK").ContainsKey("INCKEY_NO") && Sayi("SELECT COUNT(*) FROM sys.index_columns IC JOIN sys.columns C ON C.object_id=IC.object_id AND C.column_id=IC.column_id WHERE IC.object_id=OBJECT_ID('dbo.TBLMUHFISEK') AND IC.key_ordinal=1 AND C.name='INCKEY_NO'") > 0;
            if (_aySiraIndeksi == false) return Sayi($"SELECT ISNULL(MAX(AYSIRA),0) FROM TBLMUHFISEK WHERE {kosul}");
            var var_ = _aySira.TryGetValue(kosul, out var v);
            // 2000 satırlık pay: numarası küçük olup daha geç onaylanan kayıtlar kaçmasın.
            var r = Satirlar($"SELECT ISNULL(MAX(CASE WHEN {kosul} THEN AYSIRA END),0), ISNULL(MAX(INCKEY_NO),0) FROM TBLMUHFISEK" + (var_ ? $" WHERE INCKEY_NO>{Math.Max(0, v.id - 2000)}" : "")).First();
            var son = Math.Max(var_ ? v.sira : 0, Convert.ToInt32(r[0])); _aySira[kosul] = (Math.Max(v.id, Convert.ToInt64(r[1])), son); return son;
        }

        static string Isaret(DateTime t, int sube) => t.ToString("ddMMyy") + sube.ToString("D2");

        // ---- fatura

        public FaturaSonucu FaturaIsle(NetsisFatura f, bool kaydet)
        {
            var r = new FaturaSonucu { Toplam = f.BeklenenToplam, Kdv = f.BeklenenKdv };
            Butun(kaydet, () =>
            {
                if (Sayi("SELECT COUNT(*) FROM TBLFATUIRS WHERE FTIRSIP='1' AND FATIRS_NO=@0 AND CARI_KODU=@1", f.No, f.CariKod) > 0) throw new ZatenKayitliHatasi("Netsis'te kayıtlı");
                if (f.YeniCari != null) CariYaz(f.YeniCari);
                FaturaYaz(f, r);
                if (f.NakitTahsilat > 0)
                {
                    TahsilatIsle(new NetsisTahsilat { FisNo = f.No, KasaKodu = _s.Kasa, CariKod = f.CariKod, CariAd = f.CariAd, FaturaNo = f.YasalNo, Plasiyer = f.Plasiyer, Proje = f.Proje, Tarih = f.Tarih, Tutar = f.NakitTahsilat,
                        Aciklama = Kurallar.Kes($"{f.YasalNo} NOLU FT NTAH.", 50) });
                    r.Notlar.Add($"Nakit {f.NakitTahsilat:N2} kasaya yazıl{(kaydet ? "dı" : "acak")}");
                }
            });
            if (kaydet) r.KayitliNo = f.No;
            return r;
        }

        void FaturaYaz(NetsisFatura f, FaturaSonucu r)
        {
            var simdi = DateTime.Now; var t = f.Tarih.Date; var sube = _s.Sube; var isaret = Isaret(t, sube); var anahtar = "011" + f.No + f.CariKod;
            var efatura = Mukellef(f.VergiNo);
            // E-fatura dahil her belgede dosyadaki resmî fatura numarası kullanılır.
            var gib = f.YasalNo;
            var kart = Satirlar("SELECT ISNULL(M_KOD,''), ISNULL(CARI_ISIM,'') FROM TBLCASABIT WHERE CARI_KOD=@0", f.CariKod).FirstOrDefault() ?? throw new AktarimHatasi($"Cari {f.CariKod} Netsis'te yok.");
            var musteri = ((string)kart[0]).Trim(); var ad = ((string)kart[1]).Trim(); var musteriAdi = HesapAdi(musteri, "Cari " + f.CariKod, sakla: false);
            var net = f.BeklenenToplam - f.BeklenenKdv; var brut = net + f.IskontoTutari;
            var kdvDahilBrut = f.Kalemler.Sum(k => Math.Round(k.Miktar * k.Fiyat, 2));

            // İskonto resmî faturada (UBL) belge düzeyindedir ve KDV dahil brüt tutar üzerinden hesaplanır; Netsis'te genel iskonto 1'dir.
            var kdvliBrut = f.BeklenenToplam + f.IskontoTutari; var iskontoOrani = kdvliBrut > 0 ? Math.Round(f.IskontoTutari * 100 / kdvliBrut, 8) : 0;
            Ekle("TBLFATUIRS", ("SUBE_KODU", sube), ("FTIRSIP", "1"), ("FATIRS_NO", f.No), ("CARI_KODU", f.CariKod), ("TARIH", t), ("TIPI", f.Kapali ? 1 : 2), ("BRUTTUTAR", brut), ("SAT_ISKT", 0), ("MFAZ_ISKT", 0),
                ("GEN_ISK1T", f.IskontoTutari), ("GEN_ISK2T", 0), ("GEN_ISK3T", 0), ("GEN_ISK1O", iskontoOrani), ("GEN_ISK2O", 0), ("GEN_ISK3O", 0), ("KDV", f.BeklenenKdv), ("FAT_ALTM1", 0),
                ("FAT_ALTM2", 0), ("ACIKLAMA", "SATIS"), ("ODEMEGUNU", f.VadeGun), ("ODEMETARIHI", f.Vade), ("KDV_DAHILMI", "E"), ("FATKALEM_ADEDI", f.Kalemler.Count), ("SIPARIS_TEST", t), ("TOPLAM_MIK", 0), ("TOPDEPO", 0),
                ("SIRANO", 0), ("KDV_DAHIL_BRUT_TOP", kdvDahilBrut), ("KDV_TENZIL", 0), ("MALFAZLASIKDVSI", 0), ("GENELTOPLAM", f.BeklenenToplam), ("YUVARLAMA", 0), ("PLA_KODU", f.Plasiyer), ("DOVIZTIP", 0), ("DOVIZTUT", 0),
                ("KS_KODU", f.KasaKodu), ("BAG_TUTAR", 0), ("F_YEDEK3", 0), ("F_YEDEK4", 0), ("F_YEDEK5", 0), ("C_YEDEK6", "X"), ("B_YEDEK7", 0), ("I_YEDEK8", 0), ("L_YEDEK9", 0), ("D_YEDEK10", t), ("PROJE_KODU", _s.Proje),
                ("FIYATTARIHI", t), ("KOSULTARIHI", t), ("GENISK1TIP", 0), ("GENISK2TIP", 0), ("GENISK3TIP", 0), ("EXPORTTYPE", 0), ("EXGUMTARIH", t), ("KAYITYAPANKUL", Kullanici), ("KAYITTARIHI", simdi), ("GELSUBE_KODU", 0),
                ("GITSUBE_KODU", 0), ("ONAYTIPI", "A"), ("ONAYNUM", 0), ("ISLETME_KODU", 1), ("BRMALIYET", 0), ("KOSVADEGUNU", 0), ("GIB_FATIRS_NO", gib), ("S_YEDEK2", isaret),
                ("ODEKOD", f.OdemeKodu), ("VADEBAZT", t), ("HIZMET_FAT", "H"), ("EXFIILITARIH", new DateTime(1899, 12, 30)), ("EXTERNALAPPID", UygulamaKimligi), ("EXTERNALREFID", f.DisRef));

            if (efatura)
                Ekle("TBLEFATURA", ("SUBE_KODU", sube), ("GIB_FATIRS_NO", gib), ("FTIRSIP", "1"), ("FATIRS_NO", f.No), ("CARI_KODU", f.CariKod), ("TARIH", t), ("XMLVERI", ""), ("DURUM", 2),
                    ("KAYITYAPANKUL", Kullanici), ("KAYITTARIHI", simdi), ("YEDEK12", isaret), ("YEDEK9", _s.XsltYolu));

            Gonder("fatura başlığı");
            var sira = 0; var grup = 0;
            foreach (var k in f.Kalemler)
            {
                // Satırlar 8, 4, 2, 1'lik gruplarla gider: az gidiş geliş, SQL Server'da az sayıda farklı komut.
                if (grup == 0) { var kalan = f.Kalemler.Count - sira; grup = kalan >= 8 ? 8 : kalan >= 4 ? 4 : kalan >= 2 ? 2 : 1; if (efatura) SatirEkle("DECLARE @kimlik int;"); }
                sira++;
                // Net fiyat iskonto düşülmüş yazılır; satır iskontosu alanı boş kalır.
                Ekle("TBLSTHAR", ("STOK_KODU", k.StokKodu), ("FISNO", f.No), ("STHAR_GCMIK", k.Miktar), ("STHAR_GCMIK2", k.PerakendeFiyat), ("CEVRIM", 0), ("STHAR_GCKOD", "C"), ("STHAR_TARIH", t),
                    ("STHAR_NF", Kurallar.NetFiyat(k, f.KdvOrani)), ("STHAR_BF", k.Fiyat), ("STHAR_IAF", 0), ("STHAR_KDV", f.KdvOrani), ("DEPO_KODU", f.Depo), ("STHAR_ACIKLAMA", f.CariKod), ("STHAR_SATISK", 0),
                    ("STHAR_MALFISK", 0), ("STHAR_FTIRSIP", "1"), ("STHAR_SATISK2", 0), ("LISTE_FIAT", 1), ("STHAR_HTUR", f.Kapali ? "I" : "J"), ("STHAR_DOVTIP", 0), ("PROMASYON_KODU", 0), ("STHAR_DOVFIAT", 0),
                    ("STHAR_ODEGUN", f.VadeGun), ("STRA_SATISK3", 0), ("STRA_SATISK4", 0), ("STRA_SATISK5", 0), ("STRA_SATISK6", 0), ("STHAR_BGTIP", "F"), ("STHAR_CARIKOD", f.CariKod), ("PLASIYER_KODU", f.Plasiyer),
                    ("REDMIK", 0), ("REDNEDEN", 0), ("SIRA", sira), ("STRA_SIPKONT", 0), ("FIRMA_DOVTIP", 0), ("FIRMA_DOVTUT", 0), ("FIRMA_DOVMAL", 0), ("ECZA_FAT_TIP", 0), ("OLCUBR", 1), ("VADE_TARIHI", f.Vade),
                    ("BAGLANTI_NO", 0), ("SUBE_KODU", sube), ("F_YEDEK5", 0), ("L_YEDEK9", 0), ("D_YEDEK10", t), ("PROJE_KODU", _s.Proje), ("FIYATTARIHI", t), ("KOSULTARIHI", t), ("SATISK1TIP", 0), ("SATISK2TIP", 0),
                    ("SATISK3TIP", 0), ("SATISK4TIP", 0), ("SATISK5TIP", 0), ("SATISK6TIP", 0), ("EXPORTTYPE", 0), ("EXPORTMIK", 0), ("ONAYTIPI", "A"), ("ONAYNUM", 0), ("KKMALF", 0), ("STRA_IRSKONT", 0), ("OTVFIYAT", 0),
                    ("S_YEDEK2", isaret), ("STHAR_TESTAR", t));
                if (efatura)
                {
                    SatirEkle("SET @kimlik=CONVERT(int,SCOPE_IDENTITY()); IF @kimlik IS NULL RAISERROR('Stok hareketinin numarası alınamadı',16,1);");
                    // 806: tütün mamullerinde özel matrah kodu
                    Ekle("TBLKALEMDETAY", ("SUBE_KODU", sube), ("TABLOTIPI", 1), ("REFINCKEYNO", SonKimlik), ("I_YEDEK1", 806), ("KAYITYAPANKUL", Kullanici), ("KAYITTARIHI", simdi), ("S_YEDEK2", isaret));
                }
                if (--grup == 0) Gonder(efatura ? "stok satırları (e-fatura)" : "stok satırları");
            }

            Ekle("TBLFATUEK", ("SUBE_KODU", sube), ("FKOD", "1"), ("FATIRSNO", f.No), ("CKOD", f.CariKod), ("F_YEDEK5", 0), ("F_YEDEK6", 0), ("F_YEDEK7", 0), ("F_YEDEK8", 0), ("I_YEDEK9", 0), ("I_YEDEK10", 0), ("G_YEDEK11", 0),
                ("PROFILEID", 0), ("S_YEDEK2", isaret));

            CariHareket(sube, f.CariKod, t, f.Vade, f.No, "FATURAMIZ", f.BeklenenToplam, 0, "B", f.VadeGun, f.Plasiyer, anahtar, isaret);

            // Müşteri hesabı, kasa ve gelir hesapları
            Gonder("fatura eki ve cari");
            HesaplariDenetle(); var (genelKdv, ozelKdv) = Kurallar.KdvAyir(f.BeklenenToplam, f.BeklenenKdv, f.KdvOrani);
            var fis = new List<FisSatiri>
            {
                new FisSatiri { Hesap = _s.SatisHesabi, HesapAdi = HesapAdi(_s.SatisHesabi, "Satış"), Ba = "2", Tutar = brut, Aciklama = Kurallar.Kes(ad, 23) + ".FT.MIZ NO:" + f.No },
                new FisSatiri { Hesap = _s.OzelMatrahHesabi, HesapAdi = HesapAdi(_s.OzelMatrahHesabi, "Özel matrah"), Ba = "2", Tutar = ozelKdv, Aciklama = Kurallar.Kes(ad, 15) + ".FT.MIZ NO:" + f.No + " KDVSI" },
                new FisSatiri { Hesap = _s.KdvHesabi, HesapAdi = HesapAdi(_s.KdvHesabi, "Hesaplanan KDV"), Ba = "2", Tutar = genelKdv, Aciklama = Kurallar.Kes(ad, 15) + ".FT.MIZ NO:" + f.No + " KDVSI" }
            };
            // Satış iskonto öncesi tutardan yazılır, iskonto kendi hesabında borçta durur. KDV perakende fiyattan geldiği için iskontodan etkilenmez.
            if (f.IskontoTutari > 0)
            {
                if (string.IsNullOrWhiteSpace(_s.IskontoHesabi)) throw new AktarimHatasi(Kurallar.IskontoHesabiYok);
                fis.Add(new FisSatiri { Hesap = _s.IskontoHesabi, HesapAdi = HesapAdi(_s.IskontoHesabi, "İskonto"), Ba = "1", Tutar = f.IskontoTutari, Aciklama = Kurallar.Kes(ad, 15) + ".FT.MIZ NO:" + f.No + " ISK." });
            }
            FisSatiri Musteri(string ba) => new FisSatiri { Hesap = musteri, HesapAdi = musteriAdi, Ba = ba, Tutar = f.BeklenenToplam, Aciklama = f.CariKod + " " + f.No };
            if (f.Kapali)
            {
                fis.Add(Musteri("2")); fis.Add(Musteri("1"));
                fis.Add(new FisSatiri { Hesap = KasaHesabi(f.KasaKodu), Ba = "1", Tutar = f.BeklenenToplam, Aciklama = f.CariKod + " " + f.No });
            }
            else fis.Add(Musteri("1"));
            var fisNo = FisYaz(sube, t, "MUSTERI BORC MAHSUBU", "M", "Fatura", f.No, anahtar, "CB", true, isaret, fis);

            if (f.Kapali)
            {
                CariHareket(sube, f.CariKod, t, f.Vade, f.No, "FATURAMIZ", 0, f.BeklenenToplam, "D", 0, f.Plasiyer, anahtar, isaret);
                KasaYaz(f.KasaKodu, t, f.No, "F", f.CariAd, f.BeklenenToplam, f.CariKod, f.Plasiyer, anahtar, isaret, "E");
            }
            r.Notlar.Add($"Fiş {fisNo}"); if (efatura) r.Notlar.Add("E-fatura");
        }

        string KasaHesabi(string kasa)
        {
            if (_kasaHesabi.TryGetValue(kasa, out var h)) return h;
            h = Metin("SELECT MUH_KOD FROM TBLKASAMAS WHERE KSMAS_KOD=@0", kasa); HesapAdi(h, $"Kasa {kasa}"); return _kasaHesabi[kasa] = h;
        }

        /// <summary>E-fatura mükellefleri. Liste büyüktür; aktarılacak bütün vergi numaraları baştan topluca sorulur.</summary>
        public void Hazirla(IEnumerable<NetsisFatura> faturalar)
        {
            var l = faturalar.Select(f => f.VergiNo ?? "").Where(v => v != "" && !_mukellef.ContainsKey(v)).Distinct().ToList(); if (l.Count == 0) return;
            var var_ = new HashSet<string>(Parcali("SELECT DISTINCT EFATVERGI FROM EFATCARIEKR WHERE EFATVERGI IN ({0})", l).Select(r => ((string)r[0]).Trim()));
            foreach (var v in l) _mukellef[v] = var_.Contains(v);
        }
        bool Mukellef(string v) { v = v ?? ""; if (v == "") return false; if (!_mukellef.ContainsKey(v)) Hazirla(new[] { new NetsisFatura { VergiNo = v } }); return _mukellef[v]; }

        void CariHareket(int sube, string cari, DateTime t, DateTime vade, string belge, string aciklama, decimal borc, decimal alacak, string tur, int odemeGunu, string plasiyer, string anahtar, string isaret) =>
            Ekle("TBLCAHAR", ("SUBE_KODU", sube), ("CARI_KOD", cari), ("TARIH", t), ("VADE_TARIHI", vade), ("BELGE_NO", belge), ("ACIKLAMA", Sigdir("TBLCAHAR", "ACIKLAMA", aciklama)), ("HKA", "A"), ("BORC", borc), ("ALACAK", alacak),
                ("DOVIZ_TURU", 0), ("DOVIZ_TUTAR", 0), ("RAPOR_KODU", " "), ("F9SC", " "), ("HAREKET_TURU", tur), ("MIKTAR", 0), ("KAPATILMIS_TUTAR", 0), ("ODEME_GUNU", odemeGunu), ("FIRMA_DOVIZ_TIPI", 0), ("FIRMA_DOVIZ_TUTARI", 0),
                ("PLASIYER_KODU", plasiyer), ("ENT_REF_KEY", anahtar), ("RAPOR_KODU2", " "), ("DUZELTMETARIHI", DateTime.Now), ("PROJE_KODU", _s.Proje), ("ONAYTIPI", "A"), ("ONAYNUM", 0), ("BAGLANTI_NO", 0), ("S_YEDEK2", isaret));

        void KasaYaz(string kasa, DateTime t, string fisNo, string tip, string aciklama, decimal tutar, string cari, string plasiyer, string anahtar, string isaret, string gecerli, string yon = "G")
        {
            var simdi = DateTime.Now;
            object zaman = null;
            if (Sema("TBLKASA").TryGetValue("ZAMAN", out var z)) zaman = z.Tip.Contains("date") ? (object)simdi : z.Uzunluk >= 8 ? simdi.ToString("HH:mm:ss") : z.Uzunluk >= 5 ? simdi.ToString("HH:mm") : null;
            Ekle("TBLKASA", ("KSMAS_KOD", kasa), ("TARIH", t), ("FISNO", fisNo), ("IO", yon), ("TIP", tip), ("ACIKLAMA", Sigdir("TBLKASA", "ACIKLAMA", aciklama)), ("TUTAR", tutar), ("CARI_MUH", "C"), ("KOD", cari), ("DOVIZTUT", 0), ("KUR", 0),
                ("PLASIYER_KODU", plasiyer), ("KULL_ID", 17), ("SUBE_KODU", KasaSubesi), ("PROJE_KODU", _s.Proje), ("KAYITYAPANKUL", Kullanici), ("KAYITTARIHI", simdi), ("ONAYTIPI", "A"), ("ONAYNUM", 0), ("KAYNAK", "0"),
                ("ENTEGREFKEY", anahtar), ("KRTSOZMASINCKEYNO", 0), ("TAKSIT", 0), ("GECERLI", gecerli), ("YEDEK2", isaret), ("ZAMAN", zaman));
        }

        // ---- tahsilat

        /// <summary>Saniyeye dayanan Netsis anahtarı; aynı cari için kullanılmışsa sonraki saniyeye geçer (başka oturum aynı saniyede yazmış olabilir).</summary>
        string YeniKasaAnahtari(string on, string isaret, string cari)
        {
            var an = DateTime.Now; if (an <= _sonAnahtar.AddSeconds(1)) an = _sonAnahtar.AddSeconds(1);
            string anahtar; while (Sayi("SELECT COUNT(*) FROM TBLCAHAR WHERE CARI_KOD=@0 AND ENT_REF_KEY=@1", cari, anahtar = $"{on}{isaret}{an.Hour}:{an.Minute}:{an.Second}{cari}") > 0) an = an.AddSeconds(1);
            _sonAnahtar = an; return anahtar;
        }

        public void TahsilatYaz(NetsisTahsilat t, bool kaydet) => Butun(kaydet, () => TahsilatIsle(t));

        void TahsilatIsle(NetsisTahsilat t)
        {
            // Kasaya bakılmaz: kasa ayarı sonradan değişse de aynı fiş ikinci kez yazılmamalı.
            if (Sayi("SELECT COUNT(*) FROM TBLKASA WHERE FISNO=@0 AND KOD=@1 AND IO='G' AND TARIH>=@2 AND TARIH<@3", t.FisNo, t.CariKod, t.Tarih.Date, t.Tarih.Date.AddDays(1)) > 0) throw new ZatenKayitliHatasi("Kasada kayıtlı");
            var gun = t.Tarih.Date; var isaret = Isaret(gun, _s.Sube);
            // Anahtar kasa, cari ve fiş satırlarını bağlar. Eski programda aynı saniyedeki tahsilatlar aynı anahtarı alabiliyordu.
            var anahtar = YeniKasaAnahtari("06CG", isaret, t.CariKod);
            var musteri = Metin("SELECT M_KOD FROM TBLCASABIT WHERE CARI_KOD=@0", t.CariKod); HesapAdi(musteri, "Cari " + t.CariKod, sakla: false);
            KasaYaz(t.KasaKodu, gun, t.FisNo, "C", $"{t.FaturaNo} {t.CariAd} NTAH.".TrimStart(), t.Tutar, t.CariKod, t.Plasiyer, anahtar, isaret, "H");
            CariHareket(KasaSubesi, t.CariKod, gun, gun, t.FisNo, t.Aciklama, 0, t.Tutar, "D", 0, t.Plasiyer, anahtar, isaret);
            FisYaz(KasaSubesi, gun, "KASA TAHSILATLARI", "T", "Kasa", t.FisNo, anahtar, "KB", false, isaret, new List<FisSatiri>
            {
                new FisSatiri { Hesap = musteri, Ba = "2", Tutar = t.Tutar, Aciklama = Kurallar.Kes(t.CariAd, 50) },
                new FisSatiri { Hesap = KasaHesabi(t.KasaKodu), Ba = "1", Tutar = t.Tutar, Aciklama = "GUNLUK KASA TAHSILATLARI " }
            });
        }

        public HashSet<string> KasaCikislari(IEnumerable<string> nolar) => new HashSet<string>(
            Parcali("SELECT ISNULL(FISNO,''), ISNULL(KOD,'') FROM TBLKASA WHERE IO='C' AND TIP='C' AND FISNO IN ({0})", nolar).Select(r => ((string)r[0]).Trim() + "|" + ((string)r[1]).Trim()), StringComparer.OrdinalIgnoreCase);

        public void KasaCikisYaz(NetsisTahsilat t, bool kaydet) => Butun(kaydet, () => KasaCikisIsle(t));

        /// <summary>
        /// Kasadan cariye çıkış. IO, TIP, GECERLI ve fiş tipi (E: tediye) Netsis şema açıklamalarındandır; 06CC anahtarı ile KA hareket kodu
        /// tahsilattaki 06CG ve KB kalıbından çıkarılmıştır, KasaCikisDogrula ile Netsis'in kendi kaydına karşı denetlenir.
        /// </summary>
        void KasaCikisIsle(NetsisTahsilat t)
        {
            if (KasaCikislari(new[] { t.FisNo }).Contains(t.FisNo + "|" + t.CariKod)) throw new ZatenKayitliHatasi("Kasada kayıtlı");
            var gun = t.Tarih.Date; var isaret = Isaret(gun, _s.Sube);
            var anahtar = YeniKasaAnahtari("06CC", isaret, t.CariKod);
            var personel = Metin("SELECT M_KOD FROM TBLCASABIT WHERE CARI_KOD=@0", t.CariKod); HesapAdi(personel, "Cari " + t.CariKod, sakla: false);
            KasaYaz(t.KasaKodu, gun, t.FisNo, "C", t.Aciklama, t.Tutar, t.CariKod, t.Plasiyer, anahtar, isaret, "H", "C");
            CariHareket(KasaSubesi, t.CariKod, gun, gun, t.FisNo, t.Aciklama, t.Tutar, 0, "D", 0, t.Plasiyer, anahtar, isaret);
            FisYaz(KasaSubesi, gun, "KASA ODEMELERI", "E", "Kasa", t.FisNo, anahtar, "KA", false, isaret, new List<FisSatiri>
            {
                new FisSatiri { Hesap = personel, Ba = "1", Tutar = t.Tutar, Aciklama = Kurallar.Kes(t.CariAd, 50) },
                new FisSatiri { Hesap = KasaHesabi(t.KasaKodu), Ba = "2", Tutar = t.Tutar, Aciklama = t.Aciklama }
            });
        }

        // ---- silme

        List<string> KasaAnahtarlari(string fisNo, string cari) => Satirlar("SELECT DISTINCT K.ENTEGREFKEY FROM TBLKASA K WHERE K.TIP='C' AND K.FISNO=@0 AND K.KOD=@1 AND K.KAYITYAPANKUL=@2 AND (K.ENTEGREFKEY LIKE '06CG%' OR K.ENTEGREFKEY LIKE '06CC%')" +
            " AND EXISTS (SELECT 1 FROM TBLMUHFIS F JOIN TBLMUHMAS M ON M.SUBE_KODU=F.SUBE_KODU AND M.AY_KODU=F.AY_KODU AND M.MAS_FISNO=F.FISNO" + YilEsit("M", "F") + " WHERE F.ENTEGREFKEY=K.ENTEGREFKEY AND M.MASACIK2=@3)", fisNo, cari, Kullanici, UygulamaKimligi).Select(r => ((string)r[0]).Trim()).Distinct().ToList();

        /// <summary>Netsis'teki belgeyi bu uygulama mı yazdı? Tur: fatura; diğerleri kasa hareketidir.</summary>
        public bool Bizim(string tur, string no, string cari) => tur == "fatura" ? BizimFatura(no, cari) : KasaAnahtarlari(no, cari).Count > 0;

        /// <summary>Bu programın yazdığı kasa hareketinin anahtarı; yoksa null. Başka programın kaydını döndürmez.</summary>
        public string KasaAnahtari(string fisNo, string cari)
        {
            var l = KasaAnahtarlari(fisNo, cari); if (l.Count > 1) throw new AktarimHatasi($"{fisNo} fişi kasada birden fazla. Netsis ekranından silin."); return l.FirstOrDefault();
        }
        /// <summary>Fatura bu programın işaretini taşıyor mu? Eski program da aynı kullanıcı adıyla yazdığı için ayrıca bakılır.</summary>
        public bool BizimFatura(string no, string cari) => Sema("TBLFATUIRS").ContainsKey("EXTERNALAPPID")
            ? Sayi("SELECT COUNT(*) FROM TBLFATUIRS WHERE FTIRSIP='1' AND FATIRS_NO=@0 AND CARI_KODU=@1 AND EXTERNALAPPID=@2", no, cari, UygulamaKimligi) > 0
            : Sayi("SELECT COUNT(*) FROM TBLMUHFIS F JOIN TBLMUHMAS M ON M.SUBE_KODU=F.SUBE_KODU AND M.AY_KODU=F.AY_KODU AND M.MAS_FISNO=F.FISNO" + YilEsit("M", "F") + " WHERE F.ENTEGREFKEY=@0 AND M.MASACIK2=@1", "011" + no + cari, UygulamaKimligi) > 0;

        string YilEsit(string a, string b) => Sema("TBLMUHFIS").ContainsKey("YIL_KODU") && Sema("TBLMUHMAS").ContainsKey("YIL_KODU") ? $" AND {a}.YIL_KODU={b}.YIL_KODU" : "";

        /// <summary>Bu programın yazdığı belgeler. Eski programın ve Netsis'in kayıtları listelenmez.</summary>
        public List<YazilanBelge> Yazilanlar(DateTime ilk, DateTime son)
        {
            var fisIsareti = "EXISTS (SELECT 1 FROM TBLMUHFIS F JOIN TBLMUHMAS M ON M.SUBE_KODU=F.SUBE_KODU AND M.AY_KODU=F.AY_KODU AND M.MAS_FISNO=F.FISNO" + YilEsit("M", "F") + " WHERE F.ENTEGREFKEY={0} AND M.MASACIK2=@0)";
            var fat = Sema("TBLFATUIRS").ContainsKey("EXTERNALAPPID") ? "B.EXTERNALAPPID=@0" : string.Format(fisIsareti, "'011'+B.FATIRS_NO+B.CARI_KODU");
            const string Ad = "(SELECT CARI_ISIM FROM TBLCASABIT C WHERE C.CARI_KOD={0})";
            var p = new object[] { UygulamaKimligi, ilk.Date, son.Date.AddDays(1), Kullanici };
            var l = Satirlar($"SELECT FATIRS_NO, CARI_KODU, {string.Format(Ad, "B.CARI_KODU")}, SUBE_KODU, TARIH, KAYITTARIHI, CONVERT(decimal(18,2),GENELTOPLAM), CASE WHEN EXISTS(SELECT 1 FROM TBLEFATURA E WHERE E.FTIRSIP='1' AND E.FATIRS_NO=B.FATIRS_NO AND E.CARI_KODU=B.CARI_KODU) THEN 1 ELSE 0 END " +
                $"FROM TBLFATUIRS B WHERE FTIRSIP='1' AND KAYITYAPANKUL=@3 AND KAYITTARIHI>=@1 AND KAYITTARIHI<@2 AND {fat}", p)
                .Select(r => Belge(r, true, null)).ToList();
            // GECERLI='H' bu programa özgüdür; eski program tahsilatta boş bırakır.
            l.AddRange(Satirlar($"SELECT FISNO, KOD, {string.Format(Ad, "B.KOD")}, SUBE_KODU, TARIH, KAYITTARIHI, CONVERT(decimal(18,2),TUTAR), 0, ENTEGREFKEY FROM TBLKASA B WHERE IO='G' AND TIP='C' AND KAYITYAPANKUL=@3 AND KAYITTARIHI>=@1 AND KAYITTARIHI<@2 AND ENTEGREFKEY LIKE '06CG%'" +
                $" AND ({(Sema("TBLKASA").ContainsKey("GECERLI") ? "B.GECERLI='H' OR " : "")}{string.Format(fisIsareti, "B.ENTEGREFKEY")})", p).Select(r => Belge(r, false, ((string)r[8]).Trim())));
            return l.OrderByDescending(x => x.Kayit).ToList();
        }

        static YazilanBelge Belge(object[] r, bool fatura, string anahtar)
        {
            string M(object x) => x is DBNull ? "" : Convert.ToString(x).Trim();
            return new YazilanBelge { Fatura = fatura, No = M(r[0]), CariKod = M(r[1]), CariAd = M(r[2]), Sube = Convert.ToInt32(r[3]), Tarih = Convert.ToDateTime(r[4]), Kayit = Convert.ToDateTime(r[5]), Tutar = Convert.ToDecimal(r[6]), Efatura = Convert.ToInt32(r[7]) == 1, Anahtar = anahtar ?? "011" + M(r[0]) + M(r[1]) };
        }

        /// <summary>
        /// Belgeyi yazıldığı bütün tablolardan birlikte siler. Resmî deftere girmiş, e-fatura olarak gönderilmiş ya da Netsis'te
        /// değiştirilmiş belgeye dokunmaz. Silinen satırlar önce yedek'e verilir; yedek alınamazsa silinmez.
        /// </summary>
        public void Sil(YazilanBelge b, bool kaydet, Action<Dictionary<string, DataTable>> yedek) => Butun(kaydet, () =>
        {
            // Faturayla birlikte yazılan nakit tahsilat da onunla silinir. TBLKASA'da belgeye göre dizin yok, bu yüzden bir kez okunur.
            var kasada = true;
            if (b.Fatura)
            {
                var l = Satirlar("SELECT ENTEGREFKEY FROM TBLKASA WHERE ENTEGREFKEY=@3 OR (IO='G' AND TIP='C' AND FISNO=@0 AND KOD=@1 AND KAYITYAPANKUL=@2 AND ENTEGREFKEY LIKE '06CG%')", b.No, b.CariKod, Kullanici, b.Anahtar)
                    .Select(r => ((string)r[0]).Trim()).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                kasada = l.RemoveAll(x => string.Equals(x, b.Anahtar.Trim(), StringComparison.OrdinalIgnoreCase)) > 0;
                foreach (var x in l) SilIsle(new YazilanBelge { No = b.No, CariKod = b.CariKod, Anahtar = x }, true, kaydet, yedek);
            }
            SilIsle(b, kasada, kaydet, yedek);
        });

        void SilIsle(YazilanBelge b, bool kasada, bool kaydet, Action<Dictionary<string, DataTable>> yedek)
        {
            var kosul = new List<(string tablo, string kosul)>(); var p = new object[] { b.Anahtar, b.No, b.CariKod };
            bool Var(string t, string k) => Sema(t).ContainsKey(k);
            if (b.Fatura)
            {
                const string F = "FTIRSIP='1' AND FATIRS_NO=@1 AND CARI_KODU=@2";
                var u = Satirlar("SELECT ISNULL(KAYITYAPANKUL,''), ISNULL(DUZELTMEYAPANKUL,''), SUBE_KODU FROM TBLFATUIRS WITH (UPDLOCK) WHERE " + F, p).ToList();
                if (u.Count == 0) throw new AktarimHatasi("Fatura artık Netsis'te yok.");
                if (((string)u[0][0]).Trim() != Kullanici || ((string)u[0][1]).Trim() != "") throw new AktarimHatasi("Fatura Netsis'te değiştirilmiş. Netsis ekranından silin.");
                // Netsis'in stok hareketi dizini şubeyle başlar; şube verilmezse her sorgu bütün tabloyu tarar.
                var S = $"SUBE_KODU={Convert.ToInt32(u[0][2])} AND STHAR_FTIRSIP='1' AND FISNO=@1 AND STHAR_ACIKLAMA=@2";
                kosul.Add(("TBLKALEMDETAY", $"TABLOTIPI=1 AND KAYITYAPANKUL='{Kullanici}' AND REFINCKEYNO IN (SELECT INCKEYNO FROM TBLSTHAR WHERE {S})")); kosul.Add(("TBLSTHAR", S)); kosul.Add(("TBLEFATURA", F)); kosul.Add(("TBLFATUEK", "FKOD='1' AND FATIRSNO=@1 AND CKOD=@2")); kosul.Add(("TBLFATUIRS", F));
            }
            else if (Sayi("SELECT COUNT(*) FROM TBLKASA WITH (UPDLOCK) WHERE ENTEGREFKEY=@0 AND FISNO=@1 AND KOD=@2", p) != 1) throw new AktarimHatasi("Tahsilat artık Netsis'te yok ya da değiştirilmiş.");

            var yil = Var("TBLMUHFIS", "YIL_KODU") && Var("TBLMUHMAS", "YIL_KODU"); var yilEk = Var("TBLMUHFISEK", "MUHYIL_KODU");
            var fis = Satirlar($"SELECT DISTINCT SUBE_KODU, AY_KODU, FISNO, {(yil ? "YIL_KODU" : "0")} FROM TBLMUHFIS WITH (UPDLOCK) WHERE ENTEGREFKEY=@0", p).ToList();
            if (fis.Count != 1) throw new AktarimHatasi(fis.Count == 0 ? "Muhasebe fişi bulunamadı, Netsis'te silinmiş olabilir. Netsis ekranından silin." : "Belge birden fazla muhasebe fişine bağlı. Netsis ekranından silin.");
            // Değerler veritabanından okunan sayılar ve tırnaklanmış fiş numarasıdır.
            string sube = Convert.ToInt32(fis[0][0]).ToString(), ay = Convert.ToInt32(fis[0][1]).ToString(), no = "'" + ((string)fis[0][2]).Trim().Replace("'", "''") + "'", y = Convert.ToInt32(fis[0][3]).ToString();
            string satir = $"SUBE_KODU={sube} AND AY_KODU={ay} AND FISNO={no}" + (yil ? " AND YIL_KODU=" + y : ""), mas = $"SUBE_KODU={sube} AND AY_KODU={ay} AND MAS_FISNO={no}" + (yil ? " AND YIL_KODU=" + y : "");
            if (kasada) kosul.Add(("TBLKASA", "ENTEGREFKEY=@0"));
            kosul.Add(("TBLCAHAR", "ENT_REF_KEY=@0"));
            kosul.Add(("TBLMUHFISEK", $"SUBE_KODU={sube} AND MUHAY_KODU={ay} AND MUHFISNO={no}" + (yil && yilEk ? " AND MUHYIL_KODU=" + y : ""))); kosul.Add(("TBLMUHFIS", satir)); kosul.Add(("TBLMUHMAS", mas));

            // Bütün satırlar tek istekte okunur: yavaş bağlantıda her ayrı sorgu belge başına bir gidiş geliş demektir. Denetimler de bu satırlardan yapılır.
            var kopya = new Dictionary<string, DataTable>();
            using (var c = Komut(string.Join(";\n", kosul.Select(x => $"SELECT * FROM {x.tablo} WHERE {x.kosul}")), p)) using (var a = new SqlDataAdapter(c)) using (var hepsi = new DataSet())
            {
                Olc("#yedek okuma", () => a.Fill(hepsi)); if (hepsi.Tables.Count != kosul.Count) throw new AktarimHatasi("Belgenin satırları okunamadı.");
                for (var i = 0; i < kosul.Count; i++) if (hepsi.Tables[i].Rows.Count > 0) { hepsi.Tables[i].TableName = "#" + i; var d = hepsi.Tables[i].Copy(); d.TableName = kosul[i].tablo; kopya[d.TableName] = d; }
            }
            bool Dolu(string t, string k) => kopya.TryGetValue(t, out var d) && d.Columns.Contains(k) && d.Rows.Cast<DataRow>().Any(r => (Convert.ToString(r[k], CultureInfo.InvariantCulture) ?? "").Trim() != "");
            bool Sayili(string t, string k) => kopya.TryGetValue(t, out var d) && d.Columns.Contains(k) && d.Rows.Cast<DataRow>().Any(r => !(r[k] is DBNull) && (!decimal.TryParse(Convert.ToString(r[k], CultureInfo.InvariantCulture), NumberStyles.Any, CultureInfo.InvariantCulture, out var n) || n != 0));
            if (Dolu("TBLEFATURA", "ZARFID") || Dolu("TBLEFATURA", "UUID")) throw new AktarimHatasi("E-fatura gönderilmiş ya da işleme alınmış. Silinemez.");
            if (Dolu("TBLKASA", "DUZELTMEYAPANKUL")) throw new AktarimHatasi("Kasa kaydı Netsis'te değiştirilmiş. Netsis ekranından silin.");
            if (!kopya.TryGetValue("TBLMUHFIS", out var fisi) || fisi.Rows.Cast<DataRow>().Any(r => !string.Equals(Convert.ToString(r["ENTEGREFKEY"]).Trim(), Yaz(b.Anahtar).Trim(), StringComparison.OrdinalIgnoreCase)))
                throw new AktarimHatasi("Muhasebe fişine başka satırlar eklenmiş. Netsis ekranından silin.");
            if (Sayili("TBLMUHMAS", "RES_YEVM_NO") || Sayili("TBLMUHFIS", "EDEFTER_SIRA")) throw new AktarimHatasi("Fiş resmî deftere işlenmiş. Silinemez, ters kayıt gerekir.");
            if (b.Fatura && !kopya.ContainsKey("TBLSTHAR")) throw new AktarimHatasi("Faturanın stok satırları bulunamadı. Netsis ekranından silin.");
            if (kaydet) yedek(kopya);
            // Silme de tek istektir; her tablonun silinen satır sayısı sırayla döner.
            var silinecek = kosul.Where(x => kopya.ContainsKey(x.tablo)).ToList(); var silinen = new List<int>();
            try
            {
                using (var c = Komut(string.Join(";\n", silinecek.Select(x => $"DELETE FROM {x.tablo} WHERE {x.kosul}; SELECT @@ROWCOUNT")), p))
                    Olc("#silme", () => { using (var r = c.ExecuteReader()) do if (r.Read()) silinen.Add(r.GetInt32(0)); while (r.NextResult()); return 0; });
            }
            catch (SqlException ex) { throw new AktarimHatasi($"{silinecek[Math.Min(silinen.Count, silinecek.Count - 1)].tablo} silinemedi: {ex.Message}", ex); }
            if (silinen.Count != silinecek.Count) throw new AktarimHatasi("Silme tamamlanamadı.");
            // Yedeklenen satırların hepsi silindiyse yeniden aranmaz.
            for (var i = 0; i < silinecek.Count; i++)
            {
                var (t, k) = silinecek[i];
                if (silinen[i] != kopya[t].Rows.Count && t != "TBLKALEMDETAY" && Sayi($"SELECT COUNT(*) FROM {t} WHERE {k}", p) != 0) throw new AktarimHatasi($"{t} kaydı silinmedi.");
            }
        }

        // ---- denetim ve karşılaştırma (yalnızca okur)

        /// <summary>Şubenin üç hesabı tanımlı ve hesap planında var mı?</summary>
        void HesaplariDenetle()
        {
            if (_s.EksikHesap() is string e) throw new AktarimHatasi($"Şube {_s.Sube} için {e} Yönetim > Depolar bölümünde tanımlayın.");
            HesapAdi(_s.SatisHesabi, "Satış"); HesapAdi(_s.KdvHesabi, "Hesaplanan KDV"); HesapAdi(_s.OzelMatrahHesabi, "Özel matrah");
            if (!string.IsNullOrWhiteSpace(_s.IskontoHesabi)) HesapAdi(_s.IskontoHesabi, "İskonto");
        }

        public Dictionary<string, string> HesapAdlari(IEnumerable<string> kodlar) => Parcali("SELECT HESAP_KODU, ISNULL(HS_ADI,'') FROM TBLMUPLAN WHERE HESAP_KODU IN ({0})", kodlar).ToDictionary(r => ((string)r[0]).Trim(), r => ((string)r[1]).Trim(), StringComparer.OrdinalIgnoreCase);

        /// <summary>Netsis'te plasiyer kartı olmayan kodlar.</summary>
        public List<string> TanimsizPlasiyerler(IEnumerable<string> kodlar)
        {
            var l = kodlar.Where(k => !string.IsNullOrWhiteSpace(k)).Distinct(StringComparer.OrdinalIgnoreCase).ToList(); if (l.Count == 0 || Sayi("SELECT COUNT(*) WHERE OBJECT_ID('TBLCARIPLASIYER') IS NOT NULL") == 0) return new List<string>();
            var var_ = new HashSet<string>(Parcali("SELECT PLASIYER_KODU FROM TBLCARIPLASIYER WHERE PLASIYER_KODU IN ({0})", l).Select(r => ((string)r[0]).Trim()), StringComparer.OrdinalIgnoreCase); return l.Where(k => !var_.Contains(k)).OrderBy(k => k).ToList();
        }

        /// <summary>Netsis'teki ödeme planları: kod → açıklama.</summary>
        public Dictionary<string, string> OdemeKodlari() => Sayi("SELECT COUNT(*) WHERE OBJECT_ID('TBLCAODEMAS') IS NOT NULL") == 0 ? new Dictionary<string, string>() :
            Satirlar("SELECT ODEKOD, ISNULL(ACIKLAMA,'') FROM TBLCAODEMAS ORDER BY ODEKOD").GroupBy(r => ((string)r[0]).Trim(), StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => ((string)g.First()[1]).Trim(), StringComparer.OrdinalIgnoreCase);

        /// <summary>Netsis'teki kasa kartları.</summary>
        /// <summary>Ekrandan yazılan veritabanı: gerçek adı, Netsis'e ait olup olmadığı, kullanıcının yazma yetkisi. Hiçbir şey yazmaz.</summary>
        public (string ad, int kasaSayisi, DateTime? sonFatura, List<string> eksikYetki) Tanit()
        {
            var ad = Metin("SELECT DB_NAME()"); var yok = new[] { "TBLFATUIRS", "TBLSTHAR", "TBLCAHAR", "TBLKASA", "TBLKASAMAS", "TBLMUHMAS", "TBLCASABIT" }.Where(t => Sayi("SELECT COUNT(*) FROM sys.objects WHERE name=@0 AND type='U'", t) == 0).ToList();
            if (yok.Count > 0) throw new AktarimHatasi($"{ad} veritabanında Netsis tabloları yok ya da görünmüyor: {string.Join(", ", yok)}");
            var eksik = YazilanTablolar.Where(t => Sayi("SELECT ISNULL(HAS_PERMS_BY_NAME(@0,'OBJECT','INSERT') & HAS_PERMS_BY_NAME(@0,'OBJECT','DELETE'),0)", "dbo." + t) == 0).ToList();
            var son = Satirlar("SELECT MAX(TARIH) FROM TBLFATUIRS").First()[0]; return (ad, Sayi("SELECT COUNT(*) FROM TBLKASAMAS"), son as DateTime?, eksik);
        }

        /// <summary>Kullanıcının açabildiği Netsis veritabanları; yalnızca öneri içindir.</summary>
        public List<string> Veritabanlari() => Satirlar("SELECT name FROM sys.databases WHERE state=0 AND database_id>4 AND HAS_DBACCESS(name)=1 AND OBJECT_ID(QUOTENAME(name)+'.dbo.TBLFATUIRS') IS NOT NULL ORDER BY name").Select(r => (string)r[0]).ToList();

        public List<KasaAyari> Kasalar() => Satirlar("SELECT KSMAS_KOD, ISNULL(KSMAS_NAME,''), SUBE_KODU FROM TBLKASAMAS ORDER BY KSMAS_KOD")
            .Select(r => new KasaAyari { Kod = ((string)r[0]).Trim(), Ad = ((string)r[1]).Trim(), Sube = r[2] is DBNull ? (int?)null : Convert.ToInt32(r[2]) }).ToList();

        /// <summary>Elle girilen şube ve kasa Netsis'te tanımlı mı? Tanımsızsa hata verir; kuşkulu durumda uyarı metni döner.</summary>
        public string HedefDenetle()
        {
            KasaHesabi(_s.Kasa); HesaplariDenetle();
            var odeme = _a.OdemeKodlari.Values.Where(k => !string.IsNullOrWhiteSpace(k)).Select(k => k.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (odeme.Count > 0) { var tanimli = OdemeKodlari(); var yok = odeme.Where(k => !tanimli.ContainsKey(k)).ToList(); if (yok.Count > 0) throw new AktarimHatasi($"Ödeme kodu Netsis'te tanımlı değil: {string.Join(", ", yok)}. Yönetim > Ödeme kodları bölümünü düzeltin."); }
            if (Sayi("SELECT COUNT(*) WHERE OBJECT_ID('TBLSUBELER') IS NOT NULL") > 0)
                foreach (var s in new[] { _s.Sube, KasaSubesi }.Distinct())
                    if (Sayi("SELECT COUNT(*) FROM TBLSUBELER WHERE SUBE_KODU=@0", s) == 0) throw new AktarimHatasi($"Şube {s} Netsis'te tanımlı değil.");
            var kart = Satirlar("SELECT SUBE_KODU FROM TBLKASAMAS WHERE KSMAS_KOD=@0", _s.Kasa).Where(r => !(r[0] is DBNull)).Select(r => Convert.ToInt32(r[0])).ToList();
            return kart.Count > 0 && !kart.Contains(KasaSubesi) ? $"{_s.Kasa} kasası Netsis'te şube {kart[0]} olarak tanımlı, siz {KasaSubesi} girdiniz." : null;
        }


        /// <summary>Kayıt için gereken tablo, yetki ve hesaplardan eksik olanlar.</summary>
        public List<string> Denetle(out List<string> bilgi)
        {
            var e = new List<string>(); bilgi = new List<string>();
            foreach (var t in YazilanTablolar)
            {
                try { Sema(t); } catch (AktarimHatasi ex) { e.Add(ex.Message); continue; }
                if (Sayi("SELECT ISNULL(HAS_PERMS_BY_NAME(@0,'OBJECT','INSERT'),0)", "dbo." + t) == 0) e.Add($"{t} tablosuna yazma yetkisi yok");
            }
            if (Sayi("SELECT COUNT(*) WHERE OBJECT_ID('EFATCARIEKR') IS NOT NULL") == 0) e.Add("EFATCARIEKR (e-fatura mükellef listesi) bulunamadı");
            void Dene(Action a) { try { a(); } catch (Exception ex) when (ex is AktarimHatasi || ex is SqlException) { e.Add(ex.Message); } }
            Dene(() => HesapAdi(_s.SatisHesabi, "Satış")); Dene(() => HesapAdi(_s.KdvHesabi, "Hesaplanan KDV")); Dene(() => HesapAdi(_s.OzelMatrahHesabi, "Özel matrah")); if (!string.IsNullOrWhiteSpace(_s.IskontoHesabi)) Dene(() => HesapAdi(_s.IskontoHesabi, "İskonto")); Dene(() => KasaHesabi(_s.Kasa));
            foreach (var s in SurumeBagli.OrderBy(x => x)) { var p = s.Split('.'); if (_sema.TryGetValue(p[0], out var k) && !k.ContainsKey(p[1])) bilgi.Add($"{s} bu sürümde yok, yazılmayacak"); }
            var tetik = Satirlar("SELECT OBJECT_NAME(parent_id), name FROM sys.triggers WHERE is_disabled=0 AND parent_id IN (OBJECT_ID('TBLSTHAR'),OBJECT_ID('TBLCAHAR'),OBJECT_ID('TBLKASA'),OBJECT_ID('TBLFATUIRS'))").ToList();
            bilgi.Add(tetik.Any(x => (string)x[0] == "TBLSTHAR") ? "Stok bakiyesi tetikleyicisi var" : "TBLSTHAR üzerinde tetikleyici görünmüyor: stok bakiyesi (TBLSTOKPH) güncellenmeyebilir ya da görme yetkisi yok");
            foreach (var x in tetik) bilgi.Add($"Tetikleyici: {x[0]}.{x[1]}");
            return e;
        }

        static readonly HashSet<string> BelgeKolonlari = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "FATIRS_NO", "FATIRSNO", "FISNO", "BELGE_NO", "BELGENO", "ENTEGREFKEY", "ENT_REF_KEY", "BFORMBELGENO" };

        /// <summary>
        /// Netsis'in kendi kaydettiği belge ile bu programın kaydettiğini karşılaştırır: hangi tabloda satır eksik,
        /// hangi alan bizde boş. Belge numarası geçen bütün tablolara bakar.
        /// </summary>
        public List<string> Karsilastir(string netsisNo, string bizimNo)
        {
            var sonuc = new List<string>();
            var tablolar = Satirlar("SELECT c.TABLE_NAME, c.COLUMN_NAME, ISNULL(c.CHARACTER_MAXIMUM_LENGTH,0) FROM INFORMATION_SCHEMA.COLUMNS c JOIN INFORMATION_SCHEMA.TABLES t ON t.TABLE_NAME=c.TABLE_NAME AND t.TABLE_SCHEMA=c.TABLE_SCHEMA AND t.TABLE_TYPE='BASE TABLE' WHERE c.TABLE_SCHEMA='dbo' AND c.DATA_TYPE IN ('varchar','char','nvarchar')")
                .Where(x => BelgeKolonlari.Contains((string)x[1])).GroupBy(x => (string)x[0]).OrderBy(x => x.Key).ToList();
            foreach (var t in tablolar)
            {
                // Anahtar kolonlarında numara gömülüdür (011 + no + cari); diğerlerinde tam eşleşir.
                var kosul = string.Join(" OR ", t.Select(x => ((string)x[1]).StartsWith("ENT", StringComparison.OrdinalIgnoreCase) ? $"[{x[1]}] LIKE @1" : $"[{x[1]}]=@0"));
                DataTable Oku(string no)
                {
                    using (var k = Komut($"SELECT TOP (200) * FROM dbo.[{t.Key}] WITH (NOLOCK) WHERE {kosul}", no, "0__" + no + "%")) using (var a = new SqlDataAdapter(k)) { var d = new DataTable(); a.Fill(d); return d; }
                }
                DataTable n, b;
                try { n = Oku(netsisNo); b = Oku(bizimNo); } catch (SqlException ex) { sonuc.Add($"{t.Key}: okunamadı ({ex.Message})"); continue; }
                if (n.Rows.Count == 0 && b.Rows.Count == 0) continue;
                if (n.Rows.Count == 0 || b.Rows.Count == 0) { sonuc.Add($"{t.Key}: Netsis {n.Rows.Count} satır, bizde {b.Rows.Count} satır  <<< TABLO FARKI"); continue; }
                sonuc.Add($"{t.Key}: Netsis {n.Rows.Count}, bizde {b.Rows.Count} satır");
                foreach (DataColumn c in n.Columns)
                {
                    string Ozet(DataTable d) { var v = d.Rows.Cast<DataRow>().Select(x => Goster(x[c.ColumnName])).Distinct().Take(4).ToList(); return string.Join(" / ", v); }
                    var x1 = Ozet(n); var x2 = Ozet(b); if (x1 == x2) continue;
                    if (x2 == "" ) sonuc.Add($"    {c.ColumnName}: Netsis [{x1}], BİZDE BOŞ");
                    else if (x1 == "") sonuc.Add($"    {c.ColumnName}: Netsis'te boş, bizde [{x2}]");
                    else if (!(n.Rows[0][c.ColumnName] is DateTime) && !(b.Rows[0][c.ColumnName] is DateTime)) sonuc.Add($"    {c.ColumnName}: Netsis [{x1}], bizde [{x2}]");
                }
            }
            return sonuc;
        }

        string Goster(object x) => x is DBNull ? "" : x is byte[] b ? $"({b.Length} bayt)" : x is DateTime d ? d.ToString("dd.MM.yyyy") : Kurallar.Kes(Oku(Convert.ToString(x).Trim()), 60);

        public void Dispose()
        {
            _c.Dispose(); var toplam = _sure.Values.Sum(x => x.ms); if (toplam < 100) return;
            Gunluk.Sure($"SQL süreleri: toplam {toplam / 1000:N1} sn, oturum {_omur.Elapsed.TotalSeconds:N1} sn; " + string.Join("; ", _sure.OrderByDescending(x => x.Value.ms).Take(12).Select(x => $"{x.Key} {x.Value.n}x ort {x.Value.ms / x.Value.n:N0} ms, en uzun {x.Value.enUzun:N0} ms")));
        }
    }
}
