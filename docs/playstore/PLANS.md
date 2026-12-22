# Paket Spenva

**Versi sumber: 0.3.8+23**

<!-- GENERATED from assets/config/subscription_plans.json; do not edit manually. -->

| Paket | Bulanan | Tahunan | Voice | Scan | AI | PDF/bulan | Automatic backup |
|---|---:|---:|---:|---:|---:|---|---|
| Free | Rp 0 | — | 10 | 5 | 5 | 1 | Tidak |
| Plus | Rp 15.000 | Rp 149.000 | 100 | 100 | 50 | Tanpa batas | Ya |
| Pro | Rp 39.000 | Rp 349.000 | 500 | 500 | 200 | Tanpa batas | Ya |
| Max | Rp 89.000 | Rp 799.000 | 1500 | 1500 | 500 | Tanpa batas | Ya |

Harga ini konfigurasi katalog; harga transaksi mengikuti Google Play. Kuota Voice/Scan/AI bulanan terpisah, annual tetap refill bulanan. Teks/transaksi/learning/laporan dasar tanpa batas. Produk dan provider belum diaktifkan hanya karena katalog tersedia.

Produk monthly/yearly, aturan ledger dan batas aktivasi: [SUBSCRIPTION](SUBSCRIPTION.md).

### Base Plan Pro Bulanan (22 Desember 2026)

Product ID `finchat_pro_monthly` tetap sama; Base Plan `monthly-auto` (auto-renewing) menggantikan `monthly` (prepaid, inactive). Lima produk lain tetap menggunakan `monthly` atau `yearly` sesuai periode. Harga dan kuota tetap. Deploy backend kandidat setelah CI lulus sebelum menguji AAB versi 23.
