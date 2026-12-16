# FokusTrack v4.7.1 — QA Report

Tanggal: 15 Desember 2026

## Cakupan audit

- Pemeriksaan struktur React 19 + TypeScript + Vite + PWA.
- Pemeriksaan alur state dan localStorage pada `AppContext`.
- Pemeriksaan schema v6, fallback migrasi v5/v4/v3, backup/restore, reset, dan perlindungan schema lebih baru.
- Pemeriksaan recurrence, streak, riwayat habit, hari istirahat, dan batas prioritas harian.
- Pemeriksaan perhitungan anggaran, transaksi, alokasi dan pengembalian tabungan, serta wishlist cooldown.
- Pemeriksaan status konfigurasi Push dan penyesuaian dokumentasi untuk hosting GitHub + Vercel saja.
- Penambahan GitHub Actions sebagai quality gate sebelum build/deployment.

## Perbaikan utama v4.7.1

1. Habit streak dan statistik tidak menghitung tanggal sebelum habit dibuat atau setelah tanggal arsip.
2. Riwayat jadwal habit disimpan per tanggal efektif agar edit jadwal tidak mengubah makna catatan masa lalu.
3. Perhitungan recurrence menggunakan riwayat jadwal yang sudah dinormalisasi dan diurutkan.
4. Pengembalian sebagian alokasi tabungan ditulis sebagai mutasi internal negatif, bukan transaksi income/expense. Saldo tersedia dan target tabungan dihitung dari saldo bersih kontribusi.
5. Status Push tidak lagi percaya pada token lokal sebagai bukti server hidup; status `ready` membutuhkan pemeriksaan registrasi ke server.
6. Schema v6 menerima snapshot v5/v4/v3 dan backup v3-v6; snapshot dari schema lebih baru tidak di-fallback atau ditimpa oleh versi aplikasi lebih lama.
7. Reset menghapus key schema aktif dan key lama setelah pengguna mengonfirmasi tindakan.
8. Keterangan UI dan manifest menyebut pengingat lokal pada deployment standar, bukan mengesankan background Push selalu tersedia.
9. Direct dependencies dipatok ke versi exact; workflow GitHub Actions menjalankan test, syntax check, dan build.

## Hasil yang benar-benar dijalankan

| Pemeriksaan | Hasil | Catatan |
|---|---|---|
| `npm run audit` | Lulus | Termasuk syntax audit, `node --check`, dan unit test |
| Unit test | 37/37 lulus | 0 gagal, 0 dilewati |
| TypeScript/TSX syntax audit | Lulus | 25 file diperiksa untuk parsing |
| JavaScript service worker/server syntax | Lulus | `public/push-handler.js`, `server/index.mjs`, `server/security.mjs`, `server/push-guards.mjs`, `server/scripts/generate-vapid-keys.mjs` |
| `npm install` | Gagal | DNS `EAI_AGAIN` menuju `registry.npmjs.org`; dependency tidak bisa diunduh |
| `npm run build` | Gagal / belum tervalidasi | React/Vite/plugin tidak terpasang akibat gagalnya instalasi; ini bukan build sukses |
| Browser Android fisik | Belum dilakukan | Memerlukan perangkat/browser target |
| GitHub Actions | Belum dijalankan | Source belum terhubung ke repository pengguna |
| Deployment Vercel | Belum dilakukan | Memerlukan repository dan akun Vercel pengguna |

## Kesimpulan QA

Source telah lolos unit test dan pemeriksaan sintaks yang dapat dilakukan tanpa dependency eksternal. **Build produksi, runtime UI di browser, Android PWA, dan deployment nyata belum dapat dinyatakan lulus.** Jangan gunakan label production-ready sampai GitHub Actions menghasilkan build hijau dan deployment Vercel berhasil dimuat serta diuji pada Android.
