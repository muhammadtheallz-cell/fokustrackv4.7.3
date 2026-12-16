# FokusTrack v4.7.1 — Daily Discipline & Smart Finance

FokusTrack adalah Progressive Web App (PWA) mobile-first untuk mengelola rutinitas, prioritas harian, aktivitas, sesi fokus, pengingat lokal, dan keuangan pribadi.

## Perubahan v4.7.1

- Memperbaiki statistik habit agar tidak menghitung hari sebelum kebiasaan dibuat.
- Menyimpan riwayat perubahan jadwal habit agar perubahan hari aktif tidak mengubah statistik masa lalu.
- Menambahkan pengembalian sebagian alokasi tabungan ke saldo tersedia. Pengembalian dicatat sebagai mutasi internal, bukan transaksi pemasukan/pengeluaran.
- Memperbaiki status awal Push: token lokal saja tidak lagi dianggap bukti subscription/server aktif.
- Memperbarui penyimpanan menjadi schema v6 dengan migrasi dari v5/v4/v3 dan dukungan restore backup lama.
- Menambahkan quality gate GitHub Actions untuk unit test, syntax audit, pemeriksaan skrip, dan production build.
- Menyiapkan panduan deploy yang hanya menggunakan GitHub dan Vercel.

Lihat [V4.7.1_CHANGELOG.md](./V4.7.1_CHANGELOG.md), [V4.7.1_UPGRADE_GUIDE.md](./V4.7.1_UPGRADE_GUIDE.md), dan [DEPLOYMENT_V4.7.1.md](./DEPLOYMENT_V4.7.1.md).

## Arsitektur

- **Frontend PWA:** React 19, TypeScript, Vite, dan Workbox; di-deploy sebagai aplikasi statis HTTPS di Vercel.
- **Penyimpanan aplikasi:** `localStorage` schema v6 pada browser/perangkat. Data inti tidak otomatis disinkronkan lintas perangkat.
- **Focus timer:** preset dan durasi custom 1 menit sampai 12 jam; waktu tersisa dihitung dari deadline absolut dan dipulihkan setelah refresh.
- **Pengingat lokal:** berjalan saat aplikasi aktif. Pengingat tidak dijamin berjalan ketika PWA ditutup paksa.
- **Backend eksternal:** tidak diperlukan untuk mode GitHub + Vercel standar. Folder `server/` adalah companion Push Server opsional/legacy dan tidak dipakai oleh deployment standar.

## Fitur utama

- Dashboard hari ini, kegiatan kalender, alarm lokal, Focus Timer, streak, Habit Tracker, Daily Planner, Weekly Review, dan Finance.
- Habit Tracker memiliki jadwal mingguan, riwayat log, streak per habit, istirahat netral, statistik, arsip, serta riwayat perubahan recurrence.
- Daily Planner membatasi tiga prioritas utama per hari, dengan tingkat kepentingan, estimasi durasi, template, dan quick action fokus.
- Finance mendukung klasifikasi pengeluaran, anggaran, grafik, edit/hapus/filter transaksi, target tabungan, mutasi alokasi, dan wishlist dengan jeda 72 jam.
- Backup/restore JSON untuk perpindahan atau pemulihan data.

## Menjalankan secara lokal

Prasyarat: Node.js 22.x dan npm.

```bash
npm install
npm run dev
```

## QA lokal dan GitHub Actions

```bash
npm test
npm run audit:syntax
npm run build
```

Workflow `.github/workflows/quality.yml` menjalankan perintah di atas serta pemeriksaan sintaks JavaScript server dan service worker pada setiap push ke `main`/`master` dan setiap pull request. Build akan berstatus gagal bila TypeScript atau Vite gagal.

## Deploy — GitHub + Vercel saja

1. Buat repository GitHub dan unggah seluruh isi folder proyek ke root repository.
2. Pastikan file `.env`, token, dan private key tidak ikut di-commit. `.gitignore` telah mengabaikan file rahasia.
3. Hubungkan repository GitHub ke Vercel.
4. Pilih Framework Preset **Vite**, Root Directory `.`, Install Command `npm install`, Build Command `npm run build`, Output Directory `dist`.
5. Gunakan Node.js 22.x untuk build.
6. Tidak perlu Environment Variables untuk mode standar. Biarkan `VITE_PUSH_API_URL` dan `VITE_WEB_PUSH_PUBLIC_KEY` tidak disetel.
7. Deploy melalui HTTPS. Vercel akan membuat deployment dari commit GitHub berikutnya.

Pengujian GitHub Actions dan build Vercel hanya dapat berstatus lulus setelah dependency berhasil diunduh pada environment mereka. Lihat [panduan deployment](./DEPLOYMENT_V4.7.1.md).

## Pengingat dan batas platform

Dalam deployment standar ini, notifikasi lokal membutuhkan izin browser dan aplikasi yang tetap berjalan/aktif. Browser atau sistem operasi dapat menunda notifikasi karena pengelolaan baterai. Background Web Push tidak diaktifkan karena memerlukan server dan job scheduler yang selalu tersedia. Pada Vercel Hobby, Cron dibatasi sekali sehari dengan ketepatan waktu per jam; itu tidak cocok untuk alarm personal per kegiatan. Karena itu, aplikasi tidak menyatakan bahwa alarm akan tepat waktu ketika PWA ditutup.

FokusTrack tidak memblokir TikTok/aplikasi lain atau membaca screen time sistem operasi.

## Data dan privasi

- Data utama tetap lokal di browser, tidak dikirim otomatis ke server eksternal.
- Backup terikat pada file yang diunduh pengguna. Simpan salinannya di tempat aman di luar browser.
- Loader memeriksa key schema v6, lalu fallback ke v5, v4, dan v3 jika diperlukan. Key lama tidak dihapus saat migrasi.
- Restore menerima backup schema v3, v4, v5, dan v6.
- Transaksi lama tanpa klasifikasi tetap berstatus **Belum diklasifikasi**.
- Pengembalian alokasi tabungan menambahkan catatan negatif pada ledger internal sehingga saldo tersedia bertambah tanpa transaksi pemasukan baru.
- Reset data menghapus key data versi saat ini dan key migrasi setelah tindakan dikonfirmasi pengguna.
- `localStorage` bukan database transaksional. Hindari mengedit data yang sama dari beberapa tab secara bersamaan.

## Batas kapasitas

- Kegiatan: 10.000 record.
- Transaksi: 50.000 record.
- Sesi fokus: 50.000 record.
- Habit: 500; log habit: 100.000.
- Daily priorities: 50.000.
- Target dan kontribusi tabungan: masing-masing 500 dan 50.000.
- Wishlist: 5.000.
- Backup JSON: maksimum 10 MB.

## Status QA source v4.7.1

- `npm test`: **37/37 lulus**.
- `npm run audit:syntax`: **25 file TypeScript/TSX lolos parsing**.
- `node --check` untuk service worker, server legacy, guard, dan security scripts: **lulus**.
- `npm install`: **gagal di environment pengerjaan** karena DNS `EAI_AGAIN` saat mengakses `registry.npmjs.org`; tidak ada `package-lock.json` yang bisa dibuat secara valid di sini. Versi direct dependency sudah dipatok exact di `package.json`, tetapi dependency transitif tetap akan di-resolve npm saat instalasi.
- `npm run build`: **sudah dicoba dan gagal** karena paket React/Vite dan plugin belum terpasang. Ini bukan hasil build sukses; GitHub Actions disertakan agar build penuh dijalankan di runner yang dapat mengakses npm registry setelah source masuk ke repository.
- Pengujian browser Android fisik: **belum dilakukan**.

Jangan promosikan deployment sebagai production-verified sebelum workflow GitHub dan build Vercel menunjukkan sukses.
