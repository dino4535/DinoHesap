using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;

namespace DinoAktarim
{
    public class Musteri { public string CODE, REGISTEREDNAME, TAXNUMBER, LICENSENUMBER; }
    public class Kod { public string CODE, DESCRIPTION; }
    public class Odeme { public decimal AMOUNT; public Kod PAYMENTFORM; }
    public class Detay { public Kod PRODUCT; public decimal QUANTITY, NETAMOUNT, GROSSAMOUNT, PRICE; }

    /// <summary>Hesap kapatmada verilen ödeme tipi ve tutarı.</summary>
    public class Dagilim { public string type; public decimal amount; }

    public class DosyaFatura
    {
        public string CODE, LEGALNUMBER, STATUS, SALESTYPE;
        public DateTime ISSUEDATE, DUEDATE;
        public int CREDITDAYS;
        public decimal NETAMOUNT, TAXAMOUNT, TOTAL_DISCOUNT;
        /// <summary>Kalan borç; dosyada yoksa null.</summary>
        public decimal? OUTSTANDINGAMOUNT;
        public Musteri CUSTOMER;
        public Kod POSITION;
        /// <summary>Hesap kapatmada değiştirilmişse son ödeme tipleri; dosyada yoktur, web sunucusu ekler.</summary>
        public List<Dagilim> DAGILIM;
        public List<Odeme> PAYMENTS = new List<Odeme>();
        public List<Detay> DETAILS = new List<Detay>();
    }

    public class DosyaTahsilat
    {
        public string CODE, INVOICE_CODE;
        public Kod POSITION;
        public DateTime ISSUEDATE;
        public decimal AMOUNT;
        public Kod PAYMENTFORM;
        public List<Dagilim> DAGILIM;
        public Musteri CUSTOMER;
    }

    public class SatisDosyasi
    {
        public List<DosyaFatura> INVOICES = new List<DosyaFatura>();
        public List<DosyaTahsilat> COLLECTIONS = new List<DosyaTahsilat>();

        public static SatisDosyasi Oku(string yol) => Coz(File.ReadAllText(yol));

        public static SatisDosyasi Coz(string json)
        {
            SatisDosyasi d;
            try
            {
                d = JsonConvert.DeserializeObject<SatisDosyasi>(json,
                    new JsonSerializerSettings { FloatParseHandling = FloatParseHandling.Decimal });
            }
            catch (JsonException ex) { throw new InvalidDataException("Dosya geçerli bir satış JSON'u değil: " + ex.Message, ex); }
            if (d == null) throw new InvalidDataException("Dosya boş.");
            d.INVOICES = d.INVOICES ?? new List<DosyaFatura>();
            d.COLLECTIONS = d.COLLECTIONS ?? new List<DosyaTahsilat>();
            if (d.INVOICES.Count + d.COLLECTIONS.Count == 0)
                throw new InvalidDataException("Dosyada fatura veya tahsilat bulunamadı.");
            return d;
        }
    }
}
