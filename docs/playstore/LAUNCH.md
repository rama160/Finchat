# Persiapan publikasi Play

**Versi sumber: 0.3.8+23**

AAB dapat lulus teknis sementara aplikasi belum siap publikasi. Daftar di bawah adalah **9 blocker profile repository**, bukan daftar seluruh kebijakan Google. Nilai saat ini dibaca oleh tooling/play/check_bundle.py dari publication-profile.json dan environment build.

| No | Key blocker | Yang harus dilengkapi/verifikasi |
|---|---|---|
|1|publisher|Nama penerbit publik yang sebenarnya|
|2|support_email|Email dukungan aktif|
|3|privacy_url|Halaman HTTPS kebijakan privasi publik|
|4|deletion_url|Halaman HTTPS permintaan penghapusan tanpa aplikasi|
|5|play_console_account|Akun Console dan verifikasi yang diperlukan|
|6|app_signing_oauth_verified|OAuth com.finchat.finchat dengan SHA-1 App Signing diuji dari distribusi Play|
|7|data_safety_reviewed|Deklarasi sesuai perilaku final/data provider ditinjau|
|8|store_screenshots_reviewed|Empat screenshot actual app/listing diperiksa pemilik|
|9|closed_test_completed_if_required|Closed testing sesuai persyaratan akun selesai atau tidak diwajibkan secara terverifikasi|

Identitas/contact/URLs dapat diisi dari GitHub variables SPENVA_PUBLISHER, SPENVA_SUPPORT_EMAIL, SPENVA_PRIVACY_URL dan SPENVA_DELETION_URL; profile booleans berubah hanya setelah bukti tersedia. write_profile.py menggabungkan override ke report build. Jangan mengisi true atau identitas rekaan agar validator hijau.

Generate halaman privasi/penghapusan dari aset current memakai `python3 tooling/play/render_legal.py --profile=docs/playstore/publication-profile.json --output=build/legal`; publisher/contact wajib nyata. Review teks dan respons support sebelum hosting. Template docs/privacy/index.html bukan halaman produksi yang sudah aktif.

Jika SPENVA_BILLING_ENDPOINT diaktifkan, gate tambahan berlaku: play_products_verified, billing_server_verified, reporting_verified; paid_ai_confirmed untuk personal AI atau education_privacy_verified untuk opsi edukasi unpaid. Enam produk monthly/yearly berasal dari katalog JSON. Audit tidak men-deploy backend/paid services.

AAB Play wajib permanent upload key, targetAPI36/minAPI24, signed, manifest/ELF/bundle/universal-APK16KB lulus. Upload key dipertahankan; App Signing certificate untuk OAuth diambil dari Console. Jangan upload APK pilot sebagai AAB atau menganggap APK berfungsi berarti Play-distributed OAuth sudah teruji.

Acceptance sebelum publish: update existing install, Google/Drive, camera/gallery/file/denied permissions, microphone, keyboard/font besar, report/PDF, invalid/legacy restore, logout/Back, deletion cloud-failure, Play license purchase/pending/renew/cancel/grace/expiry/refund/restore lintas perangkat bila billing aktif; pre-launch report dan akses reviewer. [DATA_SAFETY](DATA_SAFETY.md), [SUBSCRIPTION](SUBSCRIPTION.md), [VALIDATION](VALIDATION.md).

## Aktivasi hadiah dan diskon

- Deploy Worker `spenva-play-billing` dari SHA yang lulus tes; pertahankan QUOTA, FEEDBACK, GOOGLE_CLIENT_ID dan ADMIN_TOKEN. Tidak perlu database/Worker baru. Admin shell di `https://spenva-play-billing.finchat-ai-gateway.workers.dev/admin/promotions`; gunakan token admin yang sudah ada, jangan kirim token ke GitHub/chat. Uji grant dan revoke akun Google nyata sebelum review.
- Di Play Console → Monetize with Play → Products → Subscriptions, buat/aktifkan enam product/base plan yang sama dengan katalog (monthly/yearly), lalu Add offer pada base plan, eligibility Developer determined, set fase harga/durasi dan Indonesia. Masukkan product ID serta offer ID persis ke admin; harga final dan perpanjangan tampil dari Play. Rilis tidak memakai checkout eksternal.
- Publisher API service account dan secret PLAY_SERVICE_ACCOUNT_EMAIL/PLAY_SERVICE_ACCOUNT_PRIVATE_KEY wajib sebelum pembelian berbayar; uji akun license tester, restore, cancel, expiry dan diskon nyata. Jangan mengaktifkan AI pribadi tanpa provider yang diizinkan/biaya disetujui. Review Data safety, public privacy/terms dan akses reviewer setelah deployment.
- Production access sudah diberikan (18 Desember 2026, screenshot pemilik). Build AAB baru dan bukti runtime tetap diperlukan; jangan gunakan AAB lama atau mengisi boolean kesiapan tanpa verifikasi.
- Kebijakan: https://support.google.com/googleplay/android-developer/answer/140504 dan https://support.google.com/googleplay/android-developer/answer/9858738
