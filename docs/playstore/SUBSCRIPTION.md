# Langganan dan kuota

**Versi sumber: 0.3.8+23**

Katalog, harga, produk dan kuota hanya berasal dari [subscription_plans.json](../../assets/config/subscription_plans.json). [PLANS](PLANS.md) adalah tabel generated; bukan salinan angka manual. Nama publik Free/Plus/Pro/Max; enum internal basic/unlimited tetap kompatibel. Google Play ProductDetails menentukan harga yang benar-benar dibayar pengguna.

Katalog, pembelian dan server telah diuji pada Internal Testing versi 0.3.8+23 (22–23 Desember 2026); publikasi Production belum dilakukan. Digital subscriptions hanya Google Play Billing; tidak ada QRIS/GoPay/external checkout. Enam produk bulanan/tahunan ada di JSON; perubahan paket ditawarkan setelah paket sebelumnya berakhir, tanpa klaim prorata. Annual mengisi kuota bulanan, bukan seluruh jatah setahun sekaligus.

## Entitlement dan operasi

Server memverifikasi Google ID token, fixed application ID, subscriptionsv2, purchase token, account hash, product/base plan, start/expiry/state. Client status purchased tidak memberi paket. ACTIVE/CANCELED/GRACE_PERIOD berlaku sampai expiry; expired/paused/on-hold/pending tidak memberi premium. Paket dan ledger dapat dipulihkan melalui akun sama setelah reinstall.

Voice dihitung per sesi sukses, bukan per transaksi. OCR dihitung per gambar berhasil dibaca; cancellation setelah OCR berhasil tetap memakai satu kredit. Kamera/galeri/attach/file berbagi Scan; tidak ada dukungan struk PDF multipage. AI gagal direfund oleh server. Free PDF satu export sukses/bulan; cancel file picker tidak dihitung, share sukses berarti sistem menerima PDF, bukan penerima membaca. Teks/parser/kategori/learning/transaksi dan laporan dasar tidak dibatasi. Jawaban lokal tidak mengambil kuota AI.

Paid memberikan PDF tanpa batas, automatic backup dan comparison premium. Pro/Max memperoleh format analisis dan concurrency prioritas, bukan jaminan latency/provider. Feedback priority memerlukan operator nyata, tidak mengandung SLA otomatis.

## Ledger dan koneksi

Play metered features memerlukan akun Google dan koneksi verifikasi. Ledger DO per account di luar SQLite/backup; logout/reinstall/deletion lokal/restore tidak meresetnya. Reserve atomik dan settle idempotent. Reservation ditinggal saat crash tetap dihitung hingga periode berakhir. Free memakai bulan kalender UTC; paid memakai monthly window dari startTime, termasuk annual; tanggal31/leap day diklem. Perubahan tier membawa penggunaan yang masih aktif.

Pencatatan teks dan laporan lokal tetap berjalan saat layanan server tidak tersedia. Pada build Play yang endpoint-nya belum aktif, Voice/Scan/PDF/AI belum dapat diverifikasi; aplikasi harus memberi pesan yang sesuai. Pilot sideload mempertahankan perilaku sebelum gate Play. Voice/OCR/PDF client gates bukan perlindungan terhadap modifikasi/root; AI dibatasi server.

## AI dan privasi

Personal AI default ditutup dengan PAID_AI_CONFIRMED=false. UNPAID_EDUCATION_ENABLED=false; bila secara eksplisit diaktifkan, hanya fixed topic tanpa raw question/financial data. Provider/project harus sesuai ketentuan pemrosesan; tidak ada aktivasi biaya otomatis. Consent18+ sebelum cloud. Data/retensi ada pada [DATA_SAFETY](DATA_SAFETY.md) dan aset privacy current.

Feedback tersimpan30 hari, dengan Q/A hanya jika checkbox dipilih. Ledger pseudonim sampai akhir periode ditambah30 hari, tanpa isi transaksi/pertanyaan. Monitoring per account mencatat attempted AI, resource usage, local/cloud completions, timeout/error/rate limit; bukan dashboard conversion/churn yang sudah selesai. Account deletion tidak membatalkan Play subscription.

## Aktivasi

Server sumber di server/play-billing sudah di-deploy untuk pengujian versi 0.3.8+23; DO/KV, Google OAuth audience, Publisher service account/API, product/base plans dan endpoint telah digunakan dalam acceptance utama Play license billing. Tidak ada RTDN; entitlement diverifikasi on-demand. Uji pending/ack, renew/cancel/grace/expiry/refund, account mismatch, restore/device switch, quota paralel, refund failure, retention/deletion dan plugin HP. [LAUNCH](LAUNCH.md) memuat gate publikasi; [VALIDATION](VALIDATION.md) memuat hasil CI nyata.

## Hadiah dan diskon akun (Production)

Admin membuka `/admin/promotions` pada Worker billing dengan ADMIN_TOKEN. Grant email Gmail/Workspace yang otoritatif dan terverifikasi Google, lalu bind ke hash Google subject pada akses pertama; email dari body aplikasi tidak dipercaya. Hadiah Plus/Pro/Max dapat sementara atau sampai dicabut, mulai sekarang/pertama verifikasi/tanggal tertentu. Tidak ada tagihan atau checkout; kuota paket normal tetap berlaku. Paid entitlement yang masih aktif didahulukan. Diskon adalah kelayakan atas product ID dan offer ID developer-determined yang dibuat/diaktifkan di Play Console. Harga, fase dan token dipilih dari ProductDetails Play, bukan nominal buatan backend; cek kelayakan ulang saat checkout. Tidak membatalkan langganan aktif. Hapus grant melalui admin atau penghapusan akun terverifikasi. Tidak mengubah Alpha/personal AI. Lihat LAUNCH untuk aktivasi.

### Base Plan Pro Bulanan (22 Desember 2026)

Product ID `finchat_pro_monthly` tetap sama; Base Plan `monthly-auto` (auto-renewing) menggantikan `monthly` (prepaid, inactive). Lima produk lain tetap menggunakan `monthly` atau `yearly` sesuai periode. Harga dan kuota tetap. Backend kandidat telah di-deploy setelah CI lulus. Max tahunan juga sudah memakai yearly auto-renewing, dengan monthly lama inactive. Seluruh enam produk lulus pengujian siklus utama.

## Roadmap pembaruan berikutnya — kode promo (direncanakan 23 Desember 2026)

**Status: backlog, belum diimplementasikan.** Dicatat atas permintaan pemilik. Versi aktif tetap 0.3.8+23; kandidat berikutnya 0.3.9+24 hanya setelah pekerjaan implementasi disetujui dan dilakukan. Ini bukan bagian dari AAB saat ini dan bukan izin untuk mempublikasikan Production.

### Tujuan dan pengalaman pengguna

- Pengguna Google terverifikasi dapat mengetik kode kampanye (contoh `1212`) pada halaman Paket Spenva dan menekan Gunakan. Backend mengembalikan kelayakan dan daftar produk/offer yang cocok; tampilkan harga fase dari Play, harga normal/perpanjangan, durasi diskon dan tombol pembelian yang sesuai. Misalnya diskon 50% satu periode pertama pada Plus Bulanan: Rp7.500, lalu Rp15.000/bulan jika harga Play memang demikian. Tampilkan pesan jelas untuk kode salah, tidak aktif, kedaluwarsa, kuota kampanye habis, akun tidak eligible atau offer belum tersedia. Jangan membuka premium hanya karena kode berhasil diklaim.
- Pertahankan hadiah premium per email, penawaran diskon per email, katalog enam produk, kuota, harga normal, login, ledger, data lokal, backup, restore, signing dan application ID. Langganan berbayar aktif tetap dihormati; jangan menumpuk promo atau memulai langganan paralel. Tetapkan dan tampilkan aturan prioritas bila grant email dan kode kampanye sama-sama eligible sebelum implementasi.
- Seluruh checkout produk digital melalui Google Play Billing. Kode Spenva adalah alias kampanye untuk offer developer-determined di Google Play, bukan Google Play redemption code, bukan alat pembayaran dan bukan diskon nominal yang dapat ditentukan client. Tidak ada QRIS, checkout eksternal atau pemotongan harga oleh Worker.

### Pengelolaan admin

Tambahkan menu Kode Promo pada dashboard /admin/promotions dengan nama kampanye, kode yang dinormalisasi dan unik, status aktif/nonaktif, tanggal/jam mulai dan akhir (zona waktu jelas, simpan UTC), paket yang berlaku (satu atau beberapa dari enam Product ID), mapping Base Plan ID/Offer ID per produk, label persentase diskon, durasi fase, batas total penukaran (misalnya 100) dan batas per akun (misalnya 1), serta edit/nonaktifkan dan laporan penukaran. Bedakan batas klaim dari jumlah pembelian yang telah terverifikasi. Contoh kampanye: 1212, NEWYEAR, WELCOME; angka diskon hanyalah deskripsi, wajib cocok dengan fase harga Play. Kode berikutnya dibuat dari dashboard tanpa AAB baru selama implementasi mendukung konfigurasi tersebut dan offer yang diperlukan telah dibuat/diaktifkan di Play Console. Jangan menghapus promo berbasis email atau mengganggu hadiah yang sudah diberikan.

### Rancangan backend dan keamanan

- Perluas Worker billing dan penyimpanan yang sesuai dengan batas atomisitas Durable Object; autentikasi admin dengan ADMIN_TOKEN, pengguna dengan Google ID token terverifikasi dan hash subject. Kode dan product/offer mapping diperiksa server; tidak mempercayai email, harga, tier atau counter dari client. Cegah brute-force dengan rate limit, pembocoran token/kredensial, replay dan penukaran paralel melebihi batas. Definisikan penyimpanan dan retensi minimal yang selaras dengan penghapusan akun serta privacy/data safety.
- Reservasi kelayakan atomik, idempotent, punya masa kedaluwarsa; cek ulang eligibility sebelum checkout. Konsumsi kuota pembelian pada verifikasi transaksi sukses yang benar (product/base plan/offer/account, token unik); tentukan penanganan pending, gagal, batal, timeout, refund, renewal dan rekonsiliasi agar tidak menghitung ganda. Batas kampanye yang ditetapkan aplikasi berlaku untuk alur resmi Spenva; jangan mengklaim developer-determined offer tidak dapat disalahgunakan oleh client yang dimodifikasi. Google Play tetap otoritas harga dan subscription entitlement.
- Mapping resmi tetap: finchat_pro_monthly -> monthly-auto; produk bulanan lain -> monthly; semua tahunan -> yearly. Jangan menghidupkan kembali plan prepaid lama atau plan monthly lama Max Tahunan. Tidak ada pengaktifan AI berbayar atau infrastruktur berbayar tanpa izin.

### Acceptance dan urutan pekerjaan

1. Finalisasi spesifikasi dan UI preview, aturan prioritas promo, batas klaim/pembelian dan kebijakan kegagalan. Buat offer Google Play yang relevan hanya setelah izin; harga dan fase diambil dari Play ProductDetails.
2. Implementasi Flutter, Worker, dashboard, tes keamanan/atomisitas/idempotensi, tes kode valid/salah/kedaluwarsa/nonaktif/limit/akun berbeda, pencocokan offer token, harga fase pertama dan renewal, cancel/refund/pending, serta tidak adanya akses gratis tanpa transaksi terverifikasi.
3. Uji regresi keenam langganan, grant/revoke hadiah dan diskon per email, restore, logout/login, kuota dan data lokal. Update dokumentasi sesuai implementasi (termasuk privasi jika diperlukan), versi pubspec dan generated metadata melalui generator, CI Flutter/backend/Play profile, signed AAB/16 KB. Tetap main tanpa branch baru atau force-push.
4. Deploy Worker dengan binding/secret/DO yang ada tetap utuh setelah CI lulus, upload AAB baru ke Internal Testing dan uji transaksi kartu License Tester, tanpa uang asli. Uji pengguna eligible/non-eligible, fase diskon, renewal normal, pembatalan/expiry dan pemulihan. Jangan klaim Production siap dari CI saja.

### Baseline pengujian saat rencana dicatat

Pemilik mengonfirmasi pada 23 Desember 2026 bahwa Max Tahunan sudah dapat dibeli, diperpanjang dan dibatalkan setelah perbaikan konfigurasi Google Play; seluruh enam produk telah lulus siklus langganan di Internal Testing. Hadiah premium berdasarkan email dan pemulihan langganan juga telah diuji. Worker yang mendukung AAB versi 23 sudah aktif untuk pengujian, bukan bukti publikasi Production. Pada 23 Desember 2026 seluruh 11 skenario utama diskon berbasis email kemudian lulus pada 0.3.8+23: promo-50 Plus Bulanan Rp7.500 periode pertama, Rp15.000 renewal, aktivasi, cancel/expiry dan isolasi akun. Lihat VALIDATION untuk bukti dan batas hasil. Cleanup grant/offer uji belum dikonfirmasi. Kode promo kampanye tetap backlog. Keamanan akun reviewer dan gate publikasi tetap pekerjaan terpisah; rekening pencairan ditunda. Rencana kode promo tidak mengubah hasil pengujian atau konfigurasi saat ini.

## Uji AI edukasi gratis — 24 Desember 2026

Status: aktivasi konfigurasi Internal Testing, belum acceptance perangkat atau izin rilis Production. Pemilik mengonfirmasi proyek Finchat AI Free Tier dan memasang secret GEMINI_API_KEY di Worker billing. Deployment aktif 100% `d1a0972b-1a4d-4c1b-a308-80472b92bbdd`, version `97425aaa-da41-4de6-983c-ad535db9d983`. Hanya UNPAID_EDUCATION_ENABLED diubah menjadi true; PAID_AI_CONFIRMED tetap false. Binding lainnya, runtime dan script etag dibandingkan dengan versi sebelum perubahan dan tetap sama. Default wrangler.jsonc tetap false agar deployment berikutnya tidak otomatis membuka AI tanpa keputusan operator. Jangan menganggap keberadaan secret sebagai bukti validitas key.

Model pengujian pertama tetap gemini-2.5-flash-lite (screenshot pemilik: 10 RPM, 250K TPM, 20 RPD per proyek); tidak ada perubahan source/versi AAB atau aktivasi billing Google. Uji di aplikasi versi 23 dengan Google login dan persetujuan usia18+/cloud: "Apa itu dana darurat?" serta "Apa itu anggaran?". "Apa itu menabung?" dijawab oleh aturan lokal sebelum provider, bukan bukti AI live. Uji juga pertanyaan total lokal serta pertanyaan analisis pribadi yang tidak dapat dijawab lokal; jalur gratis hanya mengirim fixed topic, tidak boleh mengirim pesan mentah/transaksi/identitas kepada provider. Periksa kuota sebelum/sesudah, refund kegagalan, reporting, dan penggunaan AI Studio. Acceptance nyata memerlukan akun Google pengguna; status masih belum dikonfirmasi. Plan Cloudflare account tidak terbaca melalui akses audit; tidak ada perubahan plan/infrastruktur berbayar.

Backlog upgrade: evaluasi Gemma 4 26B (`gemma-4-26b-a4b-it`, screenshot 30 RPM/16K TPM/14.4K RPD) atau Gemini 3.1 Flash-Lite (15 RPM/250K TPM/500 RPD). Sesuaikan generation config dan validasi countTokens/model, error/refund/rate limit dengan pengujian sebelum deployment. Jangan mengklaim 14.4K RPD sebagai kapasitas pengguna terjamin; batas token dan penggunaan seluruh proyek berlaku. Tetap Free Tier, fixed topics, tanpa fallback berbayar. Untuk rilis publik, sesuaikan kartu paket agar AI pribadi tidak dipasarkan sebagai manfaat aktif; label edukasi hanya setelah acceptance, review kebijakan privasi/data safety/usia dan wilayah distribusi, serta lengkapi identitas/kontak penerbit. Personal AI, peningkatan fitur dan kode promo kampanye tetap backlog terpisah.
## Fallback multi-model AI edukasi — 24 Desember 2026

Perubahan backend saja, tetap AAB 0.3.8+23. Urutan allowlist Free Tier: Gemma 4 26B, Gemma 4 31B, Gemini 3.1 Flash-Lite, Gemini 2.5 Flash-Lite, Gemini 3 Flash Preview. Hanya fixed education topic yang boleh masuk jalur ini; provider yang sama dan secret yang sama, tanpa tools, model paid atau prompt pribadi. Model-specific thinking configuration, max 768 output tokens, countTokens <=4096, 7.5s per model dan 38s deadline di dalam capacity lease 45s. Kegagalan sementara/429/404/no answer memicu fallback, cooldown lokal per isolate 30/60/120 detik; safety block, oversized input dan 401 berhenti tanpa fallback. Quota reserve/settle/refund yang sudah ada tetap sekali per permintaan, bukan per model. Paid path tidak disentuh. Project harus tetap Free Tier; kuota aktual menurut provider dan tidak dijamin. CI AAB tidak dipicu khusus perubahan server; uji live dengan akun tester tetap wajib. Bug pencocokan spasi sebelum tanda tanya pada client dicatat untuk upgrade AAB mendatang; gunakan kalimat "Apa itu dana darurat?" atau "Apa itu anggaran?" tanpa spasi sebelum tanda tanya untuk versi ini.

## Perapian jawaban AI edukasi — 24 Desember 2026

Tester berhasil menerima jawaban AI dana darurat setelah fallback aktif; model yang menjawab tidak diketahui dari screenshot. QA visual menemukan Markdown mentah dan bahasa formal yang panjang. Perbaikan hanya di backend jalur edukasi: instruksi bahasa Indonesia sehari-hari, 2–3 paragraf pendek, sekitar 60–100 kata, ilustrasi sederhana jika relevan, tanpa Markdown; normalisasi respons plain text menghapus penanda penekanan/judul dan merapikan bullet serta baris kosong. Tidak ada perubahan model, kuota, entitlement, secret, data pribadi, Flutter atau AAB. Uji format lokal dan fallback simulasi lulus; konfirmasi gaya jawaban melalui tester tetap diperlukan.

## Acceptance perangkat paket Free — 24 Desember 2026

Pemilik melaporkan uji langsung AAB 0.3.8+23: jawaban edukasi AI berhasil setelah fallback; gaya bahasa manusiawi berhasil setelah perapian; kuota AI berkurang sesuai pemakaian; pertanyaan total pengeluaran dijawab tanpa pengurangan kuota AI; pertanyaan strategi berdasarkan seluruh transaksi menampilkan pembatasan AI pribadi sesuai desain (screenshot pemilik). Enam pemeriksaan dasar Free lulus berdasarkan laporan pemilik. Fallback antar-model dan refund telah diuji simulasi, belum dibuktikan dengan kegagalan terkontrol di perangkat. Model yang benar-benar menjawab belum diketahui. Validasi edukasi paket Plus/Pro/Max, batas kuota dan refund live masih terbuka. Jangan mengaktifkan PAID_AI_CONFIRMED; tidak ada persetujuan biaya atau AAB baru. Langkah berikut: uji dengan gift Premium melalui admin yang sudah ada, tanpa pembelian baru; jangan menjanjikan analisis pribadi sebagai manfaat aktif. Acceptance ini bukan persetujuan rilis Production.
