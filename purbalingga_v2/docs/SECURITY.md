# Keamanan dan privasi

## Model akses

Setiap fungsi publik memanggil `requireAuthorizedUser_()`. Akses ditolak bila email Workspace kosong, domain tidak diizinkan, akun tidak aktif, role tidak valid, permission kurang, atau role Puskesmas tidak mempunyai scope fasilitas. Scope ditambahkan langsung ke klausa BigQuery backend.

| Role | Cakupan default |
|---|---|
| ADMIN | Kabupaten; izin administratif penuh |
| DINKES | Kabupaten sesuai registry |
| PUSKESMAS | Hanya `facility_scopes` dan, bila ada, `village_scopes` |
| REVIEWER | Scope fasilitas bila ditetapkan; fungsi tulis memerlukan `WRITE_REVIEW` |

Frontend tidak pernah menjadi security boundary. Allowed sort fields, status, faktor, tanggal, panjang teks, page size, dan jumlah ekspor dibatasi server.

## Identitas pasien

- Endpoint agregat tidak memilih NIK, nomor telepon, atau nama.
- BNBA mengembalikan NIK penuh hanya dengan `VIEW_FULL_NIK`; selain itu server mengirim nilai masked.
- Ekspor dibatasi 5.000 baris, memerlukan `EXPORT_BNBA`, mengikuti scope backend, dan diaudit.
- Formula CSV diawali apostrof untuk mencegah spreadsheet formula injection.
- Audit hanya menyimpan hash ID episode; NIK, nomor telepon, kata pencarian, dan catatan klinis tidak dicatat pada log akses.

## Review

Review merupakan event append-only. Status terbaru diambil dari event dengan timestamp terakhir. Tabel review tidak pernah di-join untuk mengubah `v3_integrated_status`, faktor risiko, diagnosis, atau nilai klinis. Catatan dibatasi 3.000 karakter dan audit status disimpan terpisah.

## IAM minimum

- Read: view reporting, view episode, dan `maternal_12t.t_visit_clinical`.
- Write: hanya `t_high_risk_review`, `t_high_risk_review_audit`, `t_dashboard_access_audit`, dan snapshot bila scheduler memakai identitas yang sama.
- Tidak ada izin update/delete pada `t_pregnancy_high_risk_bnba_v3` atau tabel `maternal_12t` untuk runtime Web App.

## Risiko operasional yang wajib diuji

- Ketersediaan identitas pada mode deployment Apps Script.
- Chart.js dari CDN pin versi; bila kebijakan CSP/jaringan melarang CDN, host file library yang sama secara internal.
- Audit streaming insert dapat gagal tanpa menggagalkan read request; kegagalan dicatat ke Cloud Logging. Kebijakan organisasi dapat mengubah ini menjadi fail-closed untuk ekspor/review.
- Cache dipisahkan menggunakan email dan filter. Jangan menaikkan TTL tanpa meninjau perubahan scope pengguna.

