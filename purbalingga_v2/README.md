# MATNEO Purbalingga

Google Apps Script Web App untuk pemantauan evidence kehamilan risiko tinggi di Kabupaten Purbalingga. BigQuery tetap menjadi sumber kebenaran; aplikasi tidak menghitung ulang status risiko episode dan tidak mengubah pipeline High-Risk V3.

## Yang tersedia

- Lima halaman: Ringkasan Eksekutif, Wilayah & Fasilitas, Profil Risiko Klinis, Review & Kualitas Data, serta BNBA & Detail Kehamilan.
- Filter dan agregasi besar dijalankan di BigQuery dengan named parameters.
- Scope Puskesmas ditegakkan pada backend, bukan berdasarkan filter browser.
- BNBA memakai pagination server-side, NIK berbasis izin, detail episode, dan linimasa ANC lengkap dari `t_visit_clinical`.
- Workflow review dan audit trail terpisah dari evidence klinis V3.
- Snapshot agregat harian yang idempotent; tidak ada backfill historis palsu.
- UI responsif berbahasa Indonesia, loading/empty/error state, serta drill-down grafik.

## Struktur

```text
sql/           reporting view, tabel operasional, snapshot, QA
apps_script/   backend Apps Script dan frontend HTML Service
tests/         tes kontrak lokal
docs/          deployment, keamanan, dan kamus data
```

## Mulai

1. Tinjau [panduan deployment](docs/DEPLOYMENT.md).
2. Jalankan `sql/reporting_views.sql`, lalu `sql/setup_tables.sql` menggunakan identitas deployment yang sesuai.
3. Konfigurasikan Script Properties dan salin isi `apps_script/` ke project Apps Script.
4. Provision pengguna secara terkontrol di `maternal_high_risk.app_users`.
5. Deploy hanya untuk domain organisasi, lalu jalankan acceptance test.

Tes lokal:

```powershell
npm test
```

## Batas validasi saat implementasi

CLI BigQuery tersedia, tetapi kredensial lokal `gcloud` tidak aktif. Karena itu schema live, SQL reporting, baseline, dan deployment Web App belum dieksekusi dari workstation ini. Kode dibangun terhadap SQL High-Risk V3 resmi di repository `oucru-id/dashboard_maternal`; `sql/qa_dashboard.sql` dan langkah audit schema di dokumentasi wajib dijalankan sebelum produksi.

