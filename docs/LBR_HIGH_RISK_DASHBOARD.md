# Dashboard Pemantauan Risiko Kehamilan — Lombok Barat

## Status dan ruang lingkup

Implementasi ini mengintegrasikan tiga tampilan operasional ke aplikasi Apps Script
`dashboard_maternal`: Kabupaten, Puskesmas, dan Bidan Desa. Halaman Analisis pada
mockup adalah fase lanjutan. Angka dan nama pada empat mockup tidak digunakan.
Pipeline High-Risk, ANC, cohort, matching, dan scheduler tidak diubah.

Per 2 November 2026, pemeriksaan lokal lulus untuk syntax, definisi KPI, query
read-only, dan pembatasan scope yang diuji dengan mock. Pemeriksaan schema dan
rekonsiliasi BigQuery **belum dijalankan**: checkout ini tidak memiliki `bq`,
ADC, atau konfigurasi `.clasp.json`. Karena itu jumlah episode produksi, status
mapping, kesegaran saat ini, dan perilaku `/exec` belum dinyatakan lolos.

## Arsitektur

- Stack: Google Apps Script V8, HtmlService, BigQuery Advanced Service.
- Dashboard LBR memakai password dan token sesi aplikasi yang sudah ada,
  kemudian memeriksa registry user dan scope terverifikasi di
  `matneo_app_security`. Akun Google pemilik Apps Script dapat berbeda dari
  email login aplikasi; akun Google itu tidak dipakai untuk otorisasi BNBA LBR.
- Semua query klinis baru lewat `queryMatneoObjects_`, allowlist tabel, named
  parameters, batas baris, batas durasi, dan `maximumBytesBilled`.
- Agregat dan BNBA utama membaca
  `matneo_matching.v_high_risk_maternal_bnba_dashboard`. Ringkasan roster bidan
  (termasuk baris nol kasus) membaca
  `matneo_matching.v_high_risk_maternal_bidan_summary`.
- Detail episode mengambil daftar ANC `DIRECT_LINKED` dari
  `t_anc_encounter_all_sources` setelah episode dinyatakan berada dalam scope
  petugas. Kelengkapan K1–K6 mengambil jumlah tanggal terlapor dari
  `v_anc_anchor_with_history`; tanggal, fasilitas, dan sumber tiap K dibaca dari
  encounter yang memiliki `k_visit_reported`. Kode yang ambigu tidak ditebak
  dari urutan tanggal. Penanda dokumentasi 12T tetap berasal dari view episode,
  tetapi setiap kartu juga memperlihatkan hasil terstruktur ANC yang sesuai,
  beserta tanggal, sumber, dan fasilitas. Hasil SiGizi yang tampil mencakup
  TFU, riwayat Td, TTD, laboratorium, USG, tata laksana, dan konseling;
  hasil ePus yang tersedia mencakup TFU, presentasi janin, dan parameter USG.
  Payload klinis dan provenance mentah dibaca hanya di server lalu disaring
  dengan daftar field yang disetujui sebelum respons dikirim ke browser.
  Penanda 12T bukan verifikasi layanan telah dilakukan; bila hasil terstruktur
  tidak ada, tampilan menyatakannya secara eksplisit.
  Bukti faktor risiko terpilih berasal dari `risk_evidence_sample` pada view
  dashboard; nilai terkait dicocokkan dengan ANC memakai
  `source_encounter_key` yang sama. Ketiadaan nilai tidak dianggap sebagai hasil
  normal.
- Daftar dan detail menampilkan HPHT, HPL, serta NIK yang selalu disamarkan
  pada muat awal. Tombol pengungkapan NIK hanya tersedia bila akun memiliki
  `can_view_full_nik`; endpoint memeriksa ulang scope episode, izin BNBA,
  izin NIK lengkap, dan mencatat akses. Alamat hanya dikirim untuk izin
  identitas lengkap. Nomor HP ibu belum mempunyai sumber episode terverifikasi;
  bidangnya ditampilkan sebagai belum tersedia. `no_hp` pada roster adalah
  nomor bidan dan tidak dipakai sebagai kontak ibu. Payload mentah tetap tidak
  dikirim ke browser.
- Pengambilan BNBA memakai pencarian nama dan pagination di server; hanya
  maksimal 50 baris per permintaan.

## Akses

Setiap endpoint LBR memvalidasi token sesi password pada server, lalu mencari
email login tersebut di registry MATNEO 2.0. Domain login, status aktif, peran,
izin detail, dan scope wilayah diperiksa sebelum query pasien. Kegagalan salah
satu pemeriksaan menutup akses. Endpoint V2 lain di repository masih memakai
identitas Google Workspace dan tidak menjadi jalur halaman LBR.

| Peran registry MATNEO 2.0 | Agregat | BNBA |
|---|---|---|
| `admin`, `kabupaten` | Seluruh kabupaten | Hanya bila `can_view_clinical_detail = TRUE` |
| `puskesmas` | `puskesmas_penanggung_jawab` dalam scope terverifikasi, ditambah kasus `04_MULTIPLE_BIDAN` bila Puskesmas kandidat sudah cocok dengan scope yang sama | Episode Puskesmas tersebut; dua bidan aktif dapat ditampilkan bersama tanpa assignment individual |
| `bidan` | Penugasan `BIDAN_DESA` terverifikasi | Hanya episode dengan `bidan_assignment_valid_flag = TRUE` dan tiga nama penugasan yang sama |

Akun `puskesmas` dan `bidan` pada registry MATNEO 2.0 wajib memiliki akun login
lama berperan `matneo_scoped` dengan email yang sama. Endpoint klinis lama
menolak peran login tersebut; menu lama disembunyikan. Peran `reviewer` tidak
memiliki akses halaman ini. Login lama `user` tidak dapat dipasangkan dengan
peran Puskesmas/Bidan baru, agar akses lama tanpa scope tidak menjadi jalan
memutar.

Kontrak scope `PUSKESMAS`: `scope_id` berisi **nama resmi persis** yang ada pada
kolom `puskesmas_penanggung_jawab`; `scope_type = 'PUSKESMAS'`, `is_verified =
TRUE`, `is_active = TRUE`. Kontrak scope `BIDAN_DESA`: `scope_id` adalah JSON
berisi `puskesmas`, `desa`, dan `nama_bidan`, masing-masing harus sama dengan
kolom penanggung jawab definitif pada view. Contoh format tanpa data nyata:

```json
{"puskesmas":"<nama resmi>","desa":"<nama resmi>","nama_bidan":"<nama roster>"}
```

Scope harus diverifikasi terhadap roster sumber sebelum diaktifkan. Kasus
beberapa bidan tidak otomatis masuk daftar salah satu bidan, tetapi dapat masuk
tampilan Puskesmas bila `mapping_qa_status = '04_MULTIPLE_BIDAN'`, pemetaan nama
Puskesmas berhasil, dan Puskesmas kandidat sama dengan scope Puskesmas yang
terverifikasi. Kedua nama bidan aktif ditampilkan dari roster tanpa nomor
telepon atau email. Kasus tanpa bidan, tanpa roster, RSUD tanpa domisili, dan
kandidat desa saja tetap tidak otomatis masuk daftar Puskesmas maupun bidan.
Filter frontend hanya memilih di dalam scope backend. Puskesmas kandidat pada
ringkasan Kabupaten tetap merupakan label sumber, bukan bukti assignment bidan.

Admin aplikasi dapat membuka **Kelola pengguna → Izin MATNEO** untuk akun login
`matneo_scoped`. Dialog ini mengelola registry `matneo_app_security.users` dan
satu scope terverifikasi tanpa menulis SQL manual. Untuk akun baru, buat akun
login dahulu; dialog izin terbuka setelah penyimpanan. Admin memilih peran
Puskesmas atau Bidan Desa, memilih penugasan dari read model, mengonfirmasi
roster sumber, lalu dapat mengatur `can_view_full_nik` dan status aktif.
Backend memeriksa ulang email, role login, domain, pilihan penugasan, duplikasi
registry, dan scope sebelum menulis. Penugasan lama yang berbeda atau lebih dari
satu scope aktif tidak diubah otomatis; perlu telaah admin. Izin NIK lengkap
juga membuka alamat dalam LBR. Kredensial tidak disimpan di repository.

Form lama "Cakupan fasilitas (opsional)" pada akun login bukan scope LBR dan
tidak memberi izin BNBA. Penugasan bidan diambil dari
`v_high_risk_maternal_bidan_summary`, termasuk roster nol kasus; kasus BNBA
tetap dibatasi oleh atribusi bidan valid pada view dashboard. Perubahan UI dan
write path registry ini masih memerlukan uji IAM, schema, dan deployment
development sebelum dipakai untuk akun petugas nyata.

Untuk akun Puskesmas Banyumulek yang telah disetujui, contoh provisioning
terbatas tersedia di `SQL_ProvisionMatneoPuskesmasBanyumulek.sql`. Skrip tersebut
memastikan akun login `matneo_scoped` aktif, memeriksa nama Puskesmas persis
terhadap view produksi, menolak registry duplikat, lalu memasukkan satu user
dan satu scope terverifikasi dalam satu transaksi. Periksa email login dan
`MATNEO_ALLOWED_DOMAINS` sebelum menjalankannya.

### Prasyarat dataset otorisasi

`getLbrDashboardBootstrap` membaca kedua tabel registry sebelum memuat ringkasan.
Jika BigQuery melaporkan `matneo_app_security was not found in location`,
periksa lokasi dataset `matneo_matching` dan pastikan `matneo_app_security`
belum ada di lokasi lain. Setelah lokasi, IAM, dan penanggung jawab akses
disetujui, jalankan `SQL_CreateMatneoSecurityTables.sql` di lokasi yang sama.
Skrip tersebut membuat dataset dan tabel `users` serta `user_scopes`, tanpa
menambahkan akun atau memberi izin BNBA. Akun harus didaftarkan secara terpisah
melalui proses otorisasi yang diaudit; tabel `user_scopes` tetap diperlukan
meskipun belum berisi baris untuk akun Kabupaten.

Untuk uji ringkasan Kabupaten oleh satu admin login lama yang aktif, gunakan
`SQL_ProvisionMatneoKabupatenSummary.sql` setelah mengganti placeholder dengan
email login aplikasi yang disetujui. Skrip tersebut
menolak akun yang tidak ditemukan sebagai satu admin aktif, menolak duplikat
registry, lalu menambahkan peran `kabupaten` dengan seluruh flag detail/BNBA
bernilai `FALSE`. Akses BNBA memerlukan keputusan otorisasi terpisah.

## Indikator

KPI utama memakai grain `pregnancy_episode_id`. Grafik faktor menampilkan dua
hitungan per faktor: episode kehamilan berbeda dengan faktor tersebut, dan ibu
unik berdasarkan NIK 16 digit yang tercatat. Ibu dengan lebih dari satu episode
dihitung sekali per faktor. Episode dengan NIK kosong atau bukan 16 digit tetap
masuk hitungan episode tetapi tidak masuk hitungan ibu unik; NIK tidak dikirim
ke browser. Faktor dapat muncul pada lebih dari satu episode dan seorang ibu
dapat muncul pada lebih dari satu faktor, sehingga angka antar faktor tidak
boleh dijumlahkan untuk memperoleh total ibu.

| Kartu | Kondisi dari view |
|---|---|
| Ibu Hamil Aktif | `monitoring_group = '01_KANDIDAT_AKTIF_SEBELUM_HPL'` |
| Kandidat terindikasi risiko tinggi | Kandidat dan `latest_high_risk_evidence IS TRUE` |
| Lewat HPL, luaran belum tercatat | `monitoring_group` 02, 03, atau 04 |
| ANC belum tercatat 28 hari | Kandidat dan `last_anc_date IS NULL OR last_anc_date < risk_snapshot_date - 28 hari` |
| Perlu verifikasi wilayah/bidan | `bidan_assignment_valid_flag IS NOT TRUE`; denominator seluruh episode dalam filter yang sama |

Pada tampilan Bidan, kartu kelima adalah **Bukti terbaru perlu ditelaah**
(`has_latest_evidence_conflict IS TRUE`), karena daftar bidan sendiri hanya
memuat atribusi valid.

Daftar prioritas dapat tumpang tindih. Faktor risiko dapat lebih dari satu per
episode. Kode faktor hanya diberi label; klasifikasi dan cutoff tetap dari
view. `recorded_anc_dates` adalah **jumlah tanggal ANC**, bukan array tanggal.
Filter faktor risiko dan klik pada baris faktor menggunakan kode dari
`latest_supported_risk_factors`. Ringkasan dan daftar BNBA difilter di server
setelah pembatasan wilayah/izin; daftar faktor tetap menampilkan pilihan dalam
cakupan wilayah dan filter lain agar faktor yang dipilih dapat diganti. Klik
faktor membuka daftar kandidat hanya bila akun berizin melihat BNBA.
Perkiraan usia kehamilan pada daftar dihitung dari HPHT terhadap tanggal
snapshot, dan tidak dinilai ulang terhadap tanggal browser.

Kesegaran memakai `MAX(risk_snapshot_date)` dan waktu penilaian `MAX(assessed_at)`
yang ditampilkan dalam WITA. Ambang konfigurasi saat ini: sampai 1 hari
`TERKINI`, 2–3 hari `PERLU PERHATIAN`, lebih dari 3 hari `TERLAMBAT`.
Ambang ini harus dikonfirmasi dengan SLA operasional sebelum deployment.
Snapshot ditampilkan read-only; tidak ada pemilih tanggal historis atau tren
dari snapshot saat ini.

## Pemeriksaan lokal

Di PowerShell pada folder `app`:

```powershell
node tests/lbr_dashboard_contract_test.js
node tests/matneo_v2_backend_contract_test.js
node tests/high_risk_monitoring_contract_test.js
node tests/puskesmas_grouping_contract_test.js
node tests/clinical_timeline_v3_contract_test.js
git diff --check
```

Tes kontrak memeriksa scope Bidan dan Puskesmas, penolakan desa/fasilitas di
luar izin, pencocokan identitas, penolakan endpoint lama untuk akun terbatas,
SQL read-only, pagination server, dan definisi KPI. Tes tersebut tidak menguji
query pada schema live atau izin BigQuery. Tes timeline lama dinormalkan untuk
line ending Windows tanpa mengubah kode timeline klinis.

## Gate QA pada development deployment

1. Verifikasi schema live dengan `auditLbrDashboardSchema(token)` sebagai
   admin. Pastikan field view termasuk ARRAY faktor risiko dan
   `risk_evidence_sample` sesuai kontrak. Sesuaikan adapter hanya jika hasil
   schema aktual berbeda; jangan mengubah pipeline.
2. Jalankan `auditLbrDashboardMetrics(token)` sebagai admin. Catat hasil nyata
   untuk `cohort_episodes`, `high_risk_episodes`, `dashboard_rows`,
   `dashboard_unique_episodes`, `dashboard_missing_ids`, `mapped_episodes`,
   `unmapped_episodes`, `bidan_summary_episodes`, `zero_case_bidan_rows`, dan
   `snapshot_date`. Keempat flag QA harus `true` setelah siklus refresh selesai.
3. Bandingkan lima KPI tanpa filter dengan query langsung ke view. Uji Puskesmas
   dan Bidan dengan akun serta scope terverifikasi; manipulasi parameter API
   untuk Puskesmas, desa, dan episode lain harus ditolak atau mengembalikan
   kosong tanpa identitas pasien.
4. Uji empty, error, stale, dan mobile; klik kartu dan daftar harus memberi
   jumlah episode yang sama dalam scope/filter yang sama. Periksa Apps Script
   Executions/Cloud Logging tanpa mencetak NIK/nama pasien.
5. Baru setelah pemeriksaan development lulus, pertimbangkan versi Apps Script
   baru dan pengujian `/exec` sesi fresh. Publikasi produksi memerlukan
   persetujuan terpisah.

## Menjalankan secara lokal

Apps Script memerlukan runtime Google untuk `google.script.run`, BigQuery
Advanced Service, `Session`, dan `PropertiesService`; halaman lengkap tidak
dapat dijalankan sebagai server lokal biasa. Pemeriksaan kode lokal menggunakan
perintah di atas. Untuk menguji UI dan BigQuery, sambungkan checkout ini ke
project Apps Script **development** melalui `.clasp.json` lokal (diabaikan Git),
aktifkan BigQuery Advanced Service, dan jalankan Web app development setelah
gate schema dan IAM terpenuhi. Jangan memakai Script ID produksi untuk uji awal.

## Keterbatasan saat ini

- Belum ada hasil schema/angka QA live dan belum ada pengujian Apps Script
  `/exec`; semua klaim saat ini hanya lokal.
- Label **Bidan aktif** mengasumsikan
  `raw_data.list_bidan_desa_dws_hp` adalah roster aktif terkini. Sebelum
  deployment, periksa schema dan definisi sumber secara read-only; bila tabel
  menyimpan riwayat atau baris nonaktif, tambahkan predicate status aktif pada
  CTE `roster_responsibility` sebelum memakai label tersebut di produksi.
- Workflow tindak lanjut klinis, rujukan, WhatsApp, dan audit tindakan tidak
  tersedia; UI hanya menyediakan tombol **Detail** dan daftar verifikasi.
- Admin UI hanya mengelola satu scope aktif per akun. Perubahan penugasan lama
  dan akun dengan beberapa scope aktif memerlukan telaah data sebelum diubah.
- Ringkasan Kabupaten mengelompokkan Puskesmas kandidat dari sumber, sedangkan
  akses petugas wilayah memakai penanggung jawab definitif. Kasus tidak
  terpetakan tetap ada pada ringkasan Kabupaten.
- Riwayat ANC detail dibatasi 100 encounter dan sampel bukti risiko 25 baris.
  Data yang tidak tercatat tidak membuktikan layanan tidak dilakukan.
