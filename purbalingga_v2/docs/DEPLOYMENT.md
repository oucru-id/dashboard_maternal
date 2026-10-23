# Deployment

## 1. Prasyarat

- Project Google Cloud: `stellar-orb-451904-d9`.
- BigQuery API aktif.
- Project Apps Script ditautkan ke standard Google Cloud project yang benar.
- Deployer mempunyai BigQuery Job User, Data Viewer untuk reporting/read models, dan Data Editor hanya untuk tabel review/audit/snapshot.
- Akses Web App dibatasi ke domain organisasi; jangan aktifkan akses anonim.

## 2. Audit schema sebelum membuat view

Jalankan `sql/schema_audit.sql`. Hasil harus kosong. Untuk inspeksi manual, jalankan metadata berikut dan cocokkan dengan field yang dipakai di `sql/` dan `apps_script/`:

```sql
SELECT table_name, column_name, data_type
FROM `stellar-orb-451904-d9.maternal_high_risk.INFORMATION_SCHEMA.COLUMNS`
WHERE table_name IN ('v_high_risk_dashboard_episode_v1','t_pregnancy_high_risk_bnba_v3')
ORDER BY table_name, ordinal_position;

SELECT column_name, data_type
FROM `stellar-orb-451904-d9.maternal_12t.INFORMATION_SCHEMA.COLUMNS`
WHERE table_name IN ('t_visit_clinical','t_episode_summary')
ORDER BY table_name, ordinal_position;
```

Perubahan nama/tipe harus diselesaikan sebelum menjalankan DDL. Jangan mengubah High-Risk V3 untuk menyesuaikan dashboard.

## 3. BigQuery

Jalankan berurutan:

1. `sql/reporting_views.sql`
2. `sql/setup_tables.sql`
3. `sql/qa_dashboard.sql`
4. `sql/daily_snapshot.sql` setelah refresh V3 berhasil

Jadwalkan hanya bagian `MERGE` snapshot sesudah pipeline V3. Snapshot memakai `CURRENT_DATE('Asia/Jakarta')` dan aman diulang pada hari yang sama.

## 4. Provision pengguna

Masukkan akun dengan proses administratif yang diaudit. Role valid: `ADMIN`, `DINKES`, `PUSKESMAS`, `REVIEWER`. Akun `PUSKESMAS` tanpa `facility_scopes` akan ditolak. Permissions yang dikenali:

- `VIEW_FULL_NIK`
- `EXPORT_BNBA`
- `WRITE_REVIEW`

Jangan menjadikan pengguna sebagai admin hanya karena registry kosong. Jangan menaruh email pengguna atau scope dalam source code.

## 5. Script Properties

Atur pada Project Settings:

| Properti | Nilai |
|---|---|
| `MATNEO_PROJECT_ID` | `stellar-orb-451904-d9` |
| `MATNEO_DATASET_ID` | `maternal_high_risk` |
| `MATNEO_CLINICAL_DATASET_ID` | `maternal_12t` |
| `MATNEO_ALLOWED_DOMAINS` | domain organisasi, dipisahkan koma |
| `MATNEO_BQ_LOCATION` | lokasi dataset, misalnya `asia-southeast2`; kosongkan hanya bila resolusi job sudah tervalidasi |

Tidak ada service-account key, token, atau password di repository.

## 6. Apps Script

1. Buat project Apps Script dan salin semua file dari `apps_script/` dengan nama yang sama.
2. Aktifkan Advanced Google Service **BigQuery API v2**.
3. Pastikan manifest memakai V8 dan scope pada `appsscript.json`.
4. Deploy sebagai Web App, **execute as deployer**, hanya untuk domain organisasi.
5. Model ini memakai kredensial deployer untuk BigQuery tetapi selalu memverifikasi email aktif, registry user, izin, dan scope fasilitas pada setiap endpoint. Uji bahwa `Session.getActiveUser().getEmail()` tidak kosong. Jika kebijakan organisasi menuntut IAM per pengguna, ubah deployment menjadi execute-as-user dan provision IAM minimum per pengguna.

## 7. Acceptance test

- Uji semua role, akun nonaktif, domain tak dikenal, identitas kosong, serta Puskesmas tanpa scope.
- Rekonsiliasi total dan lima monitoring group dengan query sumber saat deployment.
- Baseline 23 Oktober 2026 adalah pembanding historis, bukan konstanta kegagalan.
- Uji filter, drill-down chart, sorting, pagination, ekspor, masking NIK, detail ANC, review, dan audit.
- Pastikan akun Puskesmas tidak dapat mengambil episode fasilitas lain dengan memanipulasi payload browser.
- Pastikan `VERIFIED` tidak mengubah evidence V3 dan riwayat review tetap ada.
- Periksa Apps Script Executions/Cloud Logging tanpa menyalin NIK atau nomor telepon.
