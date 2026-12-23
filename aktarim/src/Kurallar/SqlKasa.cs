using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json;

namespace DinoAktarim
{
    /// <summary>Bir kasanın seçilen günlerdeki hareketi. Tarihler yyyy-MM-dd.</summary>
    public class KasaDurumu
    {
        public string KasaAdi;
        /// <summary>İlk günün başındaki bakiye.</summary>
        public decimal Onceki;
        public List<KasaGunu> Gunler = new List<KasaGunu>();
        /// <summary>Yönü giriş ya da çıkış olmayan, bu yüzden bakiyeye katılmayan kayıt sayısı.</summary>
        public int DigerHareket;
        /// <summary>Kasa kartındaki son devir; bakiyeye eklenmez, yalnızca bildirilir. Boşsa da cevapta null olarak yer alır.</summary>
        [JsonProperty(NullValueHandling = NullValueHandling.Include)] public string DevirTarihi;
        public decimal DevirTutari;
    }
    public class KasaGunu { public string Tarih; public decimal Giris, Cikis; }

    public sealed partial class SqlOturum
    {
        /// <summary>
        /// Kasanın ilk günden önceki bakiyesi ile ilk–son arasındaki günlük giriş ve çıkışları. Yalnızca okur.
        /// GECERLI süzülmez: onay değil, kaydın kapalı faturadan geldiğini (E) gösterir. ONAYTIPI da süzülmez, değerlerinin bakiyeye etkisi belgelerde yok.
        /// </summary>
        public KasaDurumu KasaHareketleri(string kasa, DateTime ilk, DateTime son)
        {
            var sema = Sema("TBLKASAMAS"); string Varsa(string kolon, string ifade) => sema.ContainsKey(kolon) ? ifade : "NULL";
            var kart = Satirlar($"SELECT KSMAS_KOD, ISNULL(KSMAS_NAME,''), {Varsa("KSSONDEV_D", "KSSONDEV_D")}, {Varsa("KSSONDEV_T", "CONVERT(decimal(28,8),KSSONDEV_T)")} FROM TBLKASAMAS WHERE KSMAS_KOD=@0", kasa.Trim()).FirstOrDefault()
                ?? throw new AktarimHatasi($"{kasa.Trim()} kasası Netsis'te tanımlı değil.");
            var d = new KasaDurumu { KasaAdi = ((string)kart[1]).Trim(), DevirTutari = Kurus(kart[3]), DevirTarihi = kart[2] is DateTime t && t > BosTarih ? Gun(t) : null };
            // Tek sorgu: önceki bakiye ile günler aynı andan okunur, arada yazılan kayıt iki kez sayılmaz ya da düşmez.
            const string gun = "CASE WHEN TARIH>=@1 THEN CONVERT(date,TARIH) END";
            foreach (var r in Satirlar($"SELECT {gun}, SUM(CASE WHEN YON='G' THEN TUTAR ELSE 0 END), SUM(CASE WHEN YON='C' THEN TUTAR ELSE 0 END), SUM(CASE WHEN YON IN ('G','C') THEN 1 ELSE 0 END), COUNT(*)" +
                " FROM (SELECT TARIH, UPPER(LTRIM(RTRIM(IO))) YON, CONVERT(decimal(28,8),ISNULL(TUTAR,0)) TUTAR FROM TBLKASA WHERE KSMAS_KOD=@0 AND TARIH<@2) K" +
                $" GROUP BY {gun} ORDER BY 1", ((string)kart[0]).Trim(), ilk.Date, son.Date.AddDays(1)))
            {
                var yonlu = Convert.ToInt32(r[3]); d.DigerHareket += Convert.ToInt32(r[4]) - yonlu;
                if (r[0] is DBNull) d.Onceki = Kurus((decimal)r[1] - (decimal)r[2]);
                else if (yonlu > 0) d.Gunler.Add(new KasaGunu { Tarih = Gun((DateTime)r[0]), Giris = Kurus(r[1]), Cikis = Kurus(r[2]) });
            }
            return d;
        }
        static decimal Kurus(object x) => x is decimal t ? Math.Round(t, 2, MidpointRounding.AwayFromZero) : 0;
        static string Gun(DateTime t) => t.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }
}
