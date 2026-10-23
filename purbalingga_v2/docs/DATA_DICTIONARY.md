# Kamus metrik

Semua metrik memakai unit analisis **episode kehamilan unik** dari `v_high_risk_dashboard_episode_v1`, kecuali dinyatakan lain. Filter global dan scope pengguna diterapkan sebelum agregasi.

| Metrik | Numerator | Denominator | Interpretasi |
|---|---|---|---|
| Total episode | `COUNT(*)` | — | Episode pada scope/filter |
| Episode dengan evidence risiko | `COUNTIF(v3_combined_specific_evidence)` | Total episode | Evidence skrining atau diagnosis spesifik tercatat; bukan diagnosis pasti |
| Persentase evidence risiko | numerator di atas | Total episode | Proporsi episode dalam scope |
| Evidence skrining terbaru | `COUNTIF(latest_high_risk_evidence)` | Total episode | Evidence terbaru yang tersedia; bukan pasti masih aktif |
| Diagnosis spesifik tercatat | `COUNTIF(v3_has_specific_diagnosis)` | Total episode | Diagnosis tercatat dapat bersifat historis/tanpa tanggal individual |
| Review diperlukan | `COUNTIF(v3_review_required_final)` | Total episode | Computed flag V3, terpisah dari status workflow petugas |
| Riwayat sinyal kritis | `COUNTIF(ever_critical_screening_signal)` | Total episode | Pernah tercatat; bukan kegawatdaruratan aktif |
| Tanpa ANC tertaut | `COUNTIF(v3_no_linked_anc_data_gap)` | Total episode | Kesenjangan linkage ANC |
| Koding mencurigakan | `COUNTIF(v3_has_suspect_coding)` | Total episode | Termasuk ABDOMINAL PREGNANCY yang harus diverifikasi |
| Konfirmasi luaran | monitoring group 02 atau 03 | Total episode | Melewati HPL tanpa luaran tercatat; tidak membuktikan masih hamil |
| Faktor risiko | `COUNT(DISTINCT pregnancy_episode_id)` per factor | Total episode atau episode assessable bila dinyatakan | Faktor tumpang tindih; jangan dijumlahkan |
| Proporsi fasilitas | episode dengan evidence risiko | Semua episode di fasilitas pada filter | Ditampilkan bersama denominator |

## Monitoring group

- `01_POTENTIAL_ONGOING`: belum ada luaran dan HPL belum lewat; label UI **Berpotensi masih hamil**.
- `02_RECENTLY_PAST_HPL`: 1–42 hari melewati HPL tanpa luaran.
- `03_LONG_OVERDUE_OUTCOME_MISSING`: >42 hari melewati HPL tanpa luaran.
- `04_HISTORICAL_OUTCOME`: luaran tercatat dan tidak masuk scorecard aktif.
- `05_DATING_DATA_INCOMPLETE`: HPHT/HPL tidak tersedia.

Tanggal posisi menggunakan Asia/Jakarta. `published_at` adalah timestamp publikasi pipeline, sedangkan `dashboard_as_of_date` adalah tanggal klasifikasi pemantauan.

## Grain reporting

- `v_hr_dashboard_kpi_v1`: satu baris per episode.
- `v_hr_dashboard_facility_v1`: satu baris per fasilitas.
- `v_hr_dashboard_village_v1`: satu baris per fasilitas dan desa.
- `v_hr_dashboard_risk_factors_v1`: satu baris per episode dan faktor.
- `v_hr_dashboard_review_v1`: satu baris per episode dan alasan review.
- `v_hr_dashboard_bnba_v1`: satu baris per episode.
- Timeline ANC: satu baris per `visit_record_key` dengan `is_auto_linked=TRUE` dan `linked_episode_key=pregnancy_episode_id`.

