using System;
using System.Collections.Generic;
using System.Data;
using System.Data.SqlClient;
using System.Linq;
using System.Text.RegularExpressions;

namespace DinoAktarim
{
    /// <summary>
    /// Bizim kaydımızı Netsis'in kendi yazdığı benzer belgelerle karşılaştırır. Belgemiz yazılır, okunur ve geri alınır; veritabanında iz kalmaz.
    /// </summary>
    public sealed partial class SqlOturum
    {
        const int OrnekSayisi = 30;
        // Belgeden belgeye değişmesi doğal olan ya da kişisel bilgi taşıyan kolonlar: rapora değerleri yazılmaz.
        static readonly Regex Degisken = new Regex("TARIH|TUTAR|ACIKLAMA|ACIK\\d|MASACIK|ISIM|UNVAN|^KOD$|CARI_KOD|CARIKOD|CKOD|HES_KOD|PLASIYER|PLA_KODU|KAYITYAPANKUL|DUZELTME|GUID|INC_?KEY|SIRA$|^BORC$|^ALACAK$|BAKIYE|AY_KODU|YIL_KODU|KULL_ID|ZAMAN|YEDEK2$|EXTERNAL|EVRAK|STOK_KODU|MIKTAR|GCMIK|STHAR_NF|STHAR_BF|_ISK|KDV$|TOPLAM|BRUT|XML|VKN|VERGI|SHA|UUID|ODEMEGUNU|ODEME_GUNU|ODEGUN|DOVTUT", RegexOptions.IgnoreCase);
        static readonly Regex Bicimli = new Regex("ENTEGREFKEY|ENT_REF_KEY|FISNO|BELGE_NO|FATIRS_?NO", RegexOptions.IgnoreCase);

        public List<string> TahsilatDogrula(NetsisTahsilat t) => KasaDogrula(t, "G", "tahsilat", () => TahsilatIsle(t));
        public List<string> KasaCikisDogrula(NetsisTahsilat t) => KasaDogrula(t, "C", "kasa çıkışı", () => KasaCikisIsle(t));

        List<string> KasaDogrula(NetsisTahsilat t, string yon, string ad, Action yaz)
        {
            var l = Satirlar($"SELECT TOP ({OrnekSayisi}) ENTEGREFKEY FROM TBLKASA WHERE IO='{yon}' AND TIP='C' AND CARI_MUH='C' AND KSMAS_KOD=@0 AND ISNULL(KAYITYAPANKUL,'') NOT LIKE 'DINOSOF%' AND ISNULL(ENTEGREFKEY,'')<>'' ORDER BY SIRA DESC", t.KasaKodu).Select(r => ((string)r[0]).Trim()).ToList(); var kaynak = $"{t.KasaKodu} kasasındaki";
            if (l.Count < 3) { l = Satirlar($"SELECT TOP ({OrnekSayisi}) ENTEGREFKEY FROM TBLKASA WHERE IO='{yon}' AND TIP='C' AND CARI_MUH='C' AND ISNULL(KAYITYAPANKUL,'') NOT LIKE 'DINOSOF%' AND ISNULL(ENTEGREFKEY,'')<>'' ORDER BY SIRA DESC").Select(r => ((string)r[0]).Trim()).ToList(); kaynak = "bütün kasalardaki"; }
            if (l.Count == 0) return new List<string> { $"Karşılaştırma yapılamadı: bu şirkette Netsis ekranından girilmiş cariye {ad} bulunamadı. Netsis'te bir tane girip yeniden deneyin." };
            return Dogrula($"Netsis'in {kaynak} son {l.Distinct().Count()} cari {ad} kaydı", l.Distinct().ToList(), null, () => { yaz(); return Satirlar("SELECT ENTEGREFKEY FROM TBLKASA WHERE IO=@3 AND FISNO=@0 AND KOD=@1 AND TIP='C' AND KAYITYAPANKUL=@2", t.FisNo, t.CariKod, Kullanici, yon).Select(r => ((string)r[0]).Trim()).ToList(); }, null);
        }

        public List<string> FaturaDogrula(NetsisFatura f)
        {
            var l = Satirlar($"SELECT TOP ({OrnekSayisi}) FATIRS_NO, CARI_KODU FROM TBLFATUIRS WHERE FTIRSIP='1' AND TIPI=@0 AND ISNULL(KAYITYAPANKUL,'')<>@1 ORDER BY TARIH DESC", f.Kapali ? 1 : 2, Kullanici).Select(r => (no: ((string)r[0]).Trim(), cari: ((string)r[1]).Trim())).ToList();
            if (l.Count == 0) return new List<string> { "Karşılaştırma yapılamadı: bu şirkette Netsis ekranından girilmiş benzer satış faturası bulunamadı." };
            var anahtar = l.SelectMany(x => Satirlar("SELECT ENT_REF_KEY FROM TBLCAHAR WHERE CARI_KOD=@0 AND BELGE_NO=@1 AND ISNULL(ENT_REF_KEY,'')<>''", x.cari, x.no)).Select(r => ((string)r[0]).Trim()).Distinct().ToList();
            return Dogrula($"Netsis'in son {l.Count} {(f.Kapali ? "kapalı" : "açık")} satış faturası", anahtar, l.Select(x => x.no).Distinct().ToList(), () =>
            {
                if (f.YeniCari != null) CariYaz(f.YeniCari);
                FaturaYaz(f, new FaturaSonucu()); Gonder("doğrulama"); return new List<string> { "011" + f.No + f.CariKod };
            }, new List<string> { f.No });
        }

        List<string> Dogrula(string baslik, List<string> netsisAnahtar, List<string> netsisNo, Func<List<string>> yaz, List<string> bizimNo)
        {
            var n = BelgeSatirlari(netsisAnahtar, netsisNo); var b = new Dictionary<string, DataTable>();
            Butun(false, () => { var k = yaz(); Gonder("doğrulama"); b = BelgeSatirlari(k, bizimNo); });
            var rapor = new List<string>(); var fark = 0;
            foreach (var t in n.Keys.Union(b.Keys).OrderBy(x => x))
            {
                n.TryGetValue(t, out var nt); b.TryGetValue(t, out var bt); int ns = nt?.Rows.Count ?? 0, bs = bt?.Rows.Count ?? 0; if (ns == 0 && bs == 0) continue;
                if (bs == 0) { fark++; rapor.Add($"{t}: Netsis yazıyor ({ns} satır), BİZ YAZMIYORUZ"); continue; }
                if (ns == 0) { rapor.Add($"{t}: biz yazıyoruz ({bs} satır), Netsis örneklerinde yok"); fark++; continue; }
                // Borç ve alacak satırları farklı değer taşır; ayrı karşılaştırılır.
                var gruplar = nt.Columns.Contains("BA") ? new[] { ("borç satırı", "BA='1'"), ("alacak satırı", "BA='2'") } : new[] { ("", "") }; var satirlar = new List<string>();
                foreach (var (ad, suzgec) in gruplar)
                {
                    var nr = nt.Select(suzgec); var br = bt.Select(suzgec); if (nr.Length == 0 || br.Length == 0) { if (nr.Length != br.Length) satirlar.Add($"    {ad}: Netsis {nr.Length}, bizde {br.Length} satır"); continue; }
                    foreach (DataColumn c in nt.Columns)
                    {
                        List<string> D(DataRow[] r) => r.Select(x => { var v = Goster(x[c.ColumnName]); return Bicimli.IsMatch(c.ColumnName) ? Bicim(v) : v; }).Distinct().ToList();
                        var nv = D(nr); var bv = D(br); var on = ad == "" ? "    " : $"    {ad}, "; var degisir = Degisken.IsMatch(c.ColumnName);
                        if (nv.All(x => x != "") && bv.Any(x => x == "")) satirlar.Add($"{on}{c.ColumnName}: Netsis hep dolduruyor{(degisir ? "" : $" [{string.Join(" / ", nv.Take(3))}]")}, BİZDE BOŞ");
                        else if (degisir) continue;
                        else if (nv.Count <= 4 && bv.Any(x => !nv.Contains(x) && !(x == "" && nv.Contains("0")) && !(x == "0" && nv.Contains("")))) satirlar.Add($"{on}{c.ColumnName}: Netsis [{string.Join(" / ", nv.Select(x => x == "" ? "boş" : x))}], bizde [{string.Join(" / ", bv.Select(x => x == "" ? "boş" : x))}]");
                    }
                }
                rapor.Add($"{t}: Netsis örneği {ns}, bizde {bs} satır" + (satirlar.Count == 0 ? ", fark yok" : "")); rapor.AddRange(satirlar); fark += satirlar.Count;
            }
            rapor.Insert(0, fark == 0 ? "Kaydımız Netsis'in kendi kayıtlarıyla uyuşuyor." : $"{fark} fark bulundu. Hepsi hata değildir; raporu inceleyin."); rapor.Insert(1, baslik + " ile karşılaştırıldı. Belgemiz yazılıp geri alındı, kayıt kalmadı."); rapor.Insert(2, "");
            return rapor;
        }

        /// <summary>FISNO gibi alanlarda değer değil kalıp karşılaştırılır: 06CG21122604 → 99AA99999999</summary>
        static string Bicim(string x) => Regex.Replace(Regex.Replace(x.Length > 6 ? x.Substring(0, 6) : x, "[0-9]", "9"), "\\p{L}", "A");

        Dictionary<string, DataTable> BelgeSatirlari(List<string> anahtar, List<string> no)
        {
            var d = new Dictionary<string, DataTable>(StringComparer.OrdinalIgnoreCase);
            void Oku(string t, string sql, List<string> p)
            {
                if (p == null || p.Count == 0) return;
                try { using (var k = Komut(sql.Replace("{0}", string.Join(",", p.Select((_, i) => "@" + i))), p.Cast<object>().ToArray())) using (var a = new SqlDataAdapter(k)) { var x = new DataTable(t); a.Fill(x); if (x.Rows.Count > 0) d[t] = x; } }
                catch (SqlException ex) when (_t == null) { Gunluk.Hata("Doğrulama " + t, ex); }
            }
            foreach (var r in Satirlar("SELECT c.TABLE_NAME, c.COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS c JOIN INFORMATION_SCHEMA.TABLES t ON t.TABLE_NAME=c.TABLE_NAME AND t.TABLE_SCHEMA=c.TABLE_SCHEMA AND t.TABLE_TYPE='BASE TABLE' WHERE c.TABLE_SCHEMA='dbo' AND c.COLUMN_NAME IN ('ENTEGREFKEY','ENT_REF_KEY')"))
                Oku((string)r[0], $"SELECT * FROM dbo.[{r[0]}] WHERE [{r[1]}] IN ({{0}})", anahtar);
            var yil = YilEsit("X", "F"); var yilEk = Sema("TBLMUHFIS").ContainsKey("YIL_KODU") && Sema("TBLMUHFISEK").ContainsKey("MUHYIL_KODU") ? " AND (X.MUHYIL_KODU=F.YIL_KODU OR X.MUHYIL_KODU IS NULL)" : "";
            Oku("TBLMUHMAS", $"SELECT X.* FROM TBLMUHMAS X WHERE EXISTS (SELECT 1 FROM TBLMUHFIS F WHERE F.ENTEGREFKEY IN ({{0}}) AND F.SUBE_KODU=X.SUBE_KODU AND F.AY_KODU=X.AY_KODU AND F.FISNO=X.MAS_FISNO{yil})", anahtar);
            Oku("TBLMUHFISEK", $"SELECT X.* FROM TBLMUHFISEK X WHERE EXISTS (SELECT 1 FROM TBLMUHFIS F WHERE F.ENTEGREFKEY IN ({{0}}) AND F.SUBE_KODU=X.SUBE_KODU AND F.AY_KODU=X.MUHAY_KODU AND F.FISNO=X.MUHFISNO AND F.SIRA=X.MUHSIRA{yilEk})", anahtar);
            Oku("TBLFATUIRS", "SELECT * FROM TBLFATUIRS WHERE FTIRSIP='1' AND FATIRS_NO IN ({0})", no); Oku("TBLFATUEK", "SELECT * FROM TBLFATUEK WHERE FKOD='1' AND FATIRSNO IN ({0})", no);
            Oku("TBLSTHAR", "SELECT * FROM TBLSTHAR WHERE STHAR_GCKOD='C' AND STHAR_BGTIP='F' AND STHAR_FTIRSIP='1' AND FISNO IN ({0})", no);
            return d;
        }
    }
}
