# Deployment FokusTrack v4.7.1 — GitHub + Vercel

Deployment standar hanya memakai GitHub sebagai source repository dan Vercel untuk build/hosting. Tidak diperlukan database cloud, companion Node server, atau layanan scheduler tambahan.

## 1. Siapkan GitHub repository

1. Buat repository baru di GitHub.
2. Ekstrak ZIP dan unggah **isi folder proyek** ke root repository (pastikan `package.json`, `index.html`, `src/`, `public/`, dan `vite.config.ts` berada di root).
3. Commit `.github/workflows/quality.yml` agar pemeriksaan otomatis aktif.
4. Jangan commit `.env`, `server/.env`, VAPID private key, API token, atau file data pribadi.

## 2. Hubungkan ke Vercel

1. Di Vercel, pilih **Add New → Project**.
2. Import repository GitHub tadi.
3. Konfigurasi:
   - Framework Preset: **Vite**
   - Root Directory: `.`
   - Install Command: `npm install --no-audit --no-fund`
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - Node.js: **22.x**
4. Environment Variables: **tidak ada yang wajib** untuk mode standar.
5. Tekan Deploy. Setelah terhubung, commit berikutnya pada branch produksi akan membuat deployment baru.

Jangan set `VITE_PUSH_API_URL` atau `VITE_WEB_PUSH_PUBLIC_KEY` pada deployment standar. Dengan keduanya tidak disetel, aplikasi menggunakan localStorage dan pengingat lokal.

## 3. Dependency dan reproducibility

Versi direct dependency dipatok ke versi exact di `package.json`. Arsip ini tidak menyertakan `package-lock.json` karena npm registry tidak dapat diakses saat paket disiapkan (`EAI_AGAIN`). Setelah dependency dapat dipasang, buat dan commit lockfile dari runner/lingkungan yang memiliki akses registry agar dependency transitif juga terkunci. Vercel tetap dapat melakukan instalasi dari `package.json`, tetapi deployment dengan lockfile lebih reproducible.

## 4. Quality gate GitHub

Workflow `.github/workflows/quality.yml` menjalankan:

```bash
npm install --no-audit --no-fund
npm test
npm run audit:syntax
node --check public/push-handler.js
node --check server/index.mjs
node --check server/security.mjs
node --check server/push-guards.mjs
node --check server/scripts/generate-vapid-keys.mjs
npm run build
```

Workflow berjalan pada push ke `main`/`master`, pull request, atau pemicu manual. Pastikan job **QA / build** hijau sebelum menjadikan perubahan sebagai rilis. Vercel tetap menjalankan build-nya sendiri saat deployment.

## 5. PWA dan notifikasi

HTTPS yang disediakan Vercel diperlukan untuk Service Worker dan permission notifikasi. Pada deployment standar:

- Alarm/activity reminders dan habit reminders berjalan saat aplikasi aktif.
- Browser harus diberi izin notifikasi.
- Android dapat membatasi notifikasi akibat battery optimization, mode hemat daya, atau tab yang disuspensi.
- Tidak ada jaminan alarm berjalan tepat waktu ketika PWA ditutup paksa.
- Push saat PWA ditutup tidak diaktifkan pada mode standar.

Alasannya teknis: companion `server/index.mjs` memakai proses Node yang terus hidup, timer, dan file lokal persisten; itu bukan target static hosting Vercel. Vercel Functions berjalan berdasarkan invocation, sementara Vercel Hobby Cron hanya dapat berjalan sekali sehari dengan ketepatan per jam (±59 menit). Ini tidak cocok sebagai scheduler reminder per aktivitas. Sumber: [Vercel Functions](https://vercel.com/docs/functions), [Cron Usage & Pricing](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing).

Folder `server/` dipertahankan untuk kompatibilitas source/tes dan penggunaan opsional di masa mendatang, tetapi **tidak dijalankan** oleh deployment GitHub + Vercel standar.

## 6. Data dan upgrade

- Data inti tetap di `localStorage` origin/browser pengguna.
- Deploy domain baru tidak otomatis memindahkan data. Ekspor JSON dari origin lama dan restore di origin baru.
- Schema v6 memigrasikan data yang valid dari key v5/v4/v3; key lama tidak dihapus saat migrasi.
- Backup restore mendukung schema v3/v4/v5/v6.
- Unduh backup sebelum rilis besar atau membersihkan data situs.

## 7. Validasi sebelum produksi

- Pastikan GitHub Actions job **QA / build** sukses.
- Pastikan deployment Vercel berstatus **Ready** dan halaman utama dapat dimuat melalui HTTPS.
- Instal PWA dari browser Android, tutup dan buka ulang, lalu cek Dashboard, Rutin, Focus, Kalender, Finance, backup, dan restore pada salinan data uji.
- Jalankan tes alarm dengan izin notifikasi diaktifkan.
- Verifikasi data tetap ada setelah refresh dan sesudah versi baru dideploy.

Pengujian Android fisik belum dilakukan selama pembuatan paket ini. Jangan menganggapnya sudah lulus sebelum langkah tersebut dilakukan pada perangkat target.
