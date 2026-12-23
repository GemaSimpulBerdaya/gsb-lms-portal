/**
 * Template PDF rapor GSB — sumber tunggal untuk preview, unduhan individual,
 * dan arsip rapor kolektif.
 *
 * Struktur:
 *  - Cover
 *  - Profil Siswa
 *  - Pengantar
 *  - Penilaian Belajar (total poin di-highlight sekali, di atas tabel)
 *  - Kehadiran
 *  - Lampiran: Rincian Penilaian
 *  - Narasi & Rekomendasi
 *  - Lampiran 1–6
 *
 * Data masuk sebagai `ReportPayload` (lihat `./reportTypes.ts`).
 * Styling ada di `./reportStyles.ts` memakai StyleSheet `@react-pdf/renderer`.
 *
 * Skala font: prosa 13, body 12, tabel 11.5, caption/footer 10. Tanpa teks
 * abu-abu (tidak inklusif).
 */

import React from "react";
import {
  Document,
  Page,
  Text,
  View,
  Image,
  Link,
  Svg,
  Path,
} from "@react-pdf/renderer";
import type { KbmDate, Meeting, ReportPayload, UasComponent } from "./reportTypes";
import { COLOR, styles } from "./reportStyles";
import { isGoogleDriveUrl, isImageFileUrl } from "@/lib/portfolioMedia";
import { formatSubjectLabel } from "@/utils/formatters";

const LOGO_PATH = `${process.cwd()}/public/logo-gsb.png`;
const BRAND = "Yayasan Gema Simpul Berdaya (GSB)";

// ── Helpers ────────────────────────────────────────────────────────────────

const pad2 = (n: number) => String(n).padStart(2, "0");

/** dd/mm/yyyy — dipakai konsisten di semua tabel lampiran. */
const fmtDateShort = (d: string | Date | null | undefined): string => {
  if (!d) return "—";
  try {
    const date = typeof d === "string" ? new Date(d) : d;
    if (isNaN(date.getTime())) return String(d);
    return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
  } catch {
    return String(d);
  }
};

/** Kunci tanggal stabil agar jadwal dan laporan KBM bisa dipasangkan per hari. */
const dateKey = (d: string | Date | null | undefined): string => {
  if (!d) return "";
  try {
    const date = typeof d === "string" ? new Date(d) : d;
    if (isNaN(date.getTime())) return "";

    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((item) => item.type === type)?.value || "";

    return `${part("year")}-${part("month")}-${part("day")}`;
  } catch {
    return "";
  }
};

/** Poin tanpa artefak float: 92.5 tetap "92.5", 2683 tetap "2683". */
const fmtPoin = (n: number) => String(Math.round(n * 100) / 100);

const BULAN = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

/** "Depok, 12 April 2009"; kosong bila tidak ada data. */
const fmtTanggalLahir = (
  place: string,
  d: string | Date | null | undefined,
): string => {
  let date: Date | null = null;
  if (d) {
    const parsed = typeof d === "string" ? new Date(d) : d;
    if (!isNaN(parsed.getTime())) date = parsed;
  }
  return [place, date ? `${date.getDate()} ${BULAN[date.getMonth()]} ${date.getFullYear()}` : ""]
    .filter(Boolean)
    .join(", ") || "—";
};

// Pasangan [background, warna huruf] dengan kontras ≥ 4.5:1.
// (Putih di atas kuning/hijau hanya 1.7–2.1:1 — tidak dipakai.)
const AVATAR_COLORS: Array<[string, string]> = [
  ["#2ECC71", COLOR.text],
  ["#3498DB", COLOR.text],
  ["#9B59B6", "#FFFFFF"],
  ["#F1C40F", COLOR.text],
  ["#E67E22", COLOR.text],
  ["#B91C1C", "#FFFFFF"],
];

const pickAvatar = (name: string): [string, string] => {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = name.charCodeAt(index) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
};

const STATUS_LABEL: Record<string, string> = {
  HADIR: "Hadir",
  IZIN: "Izin",
  SAKIT: "Sakit",
  ALFA: "Alfa",
  ASINKRONUS: "Asinkronus",
};

// ── Komponen-komponen halaman ──────────────────────────────────────────────

function GridBackground() {
  return (
    <View style={styles.gridLayer}>
      {Array.from({ length: 33 }, (_, index) => (
        <View
          key={`grid-v-${index}`}
          style={[styles.gridVertical, { left: index * 18.75 }]}
        />
      ))}
      {Array.from({ length: 46 }, (_, index) => (
        <View
          key={`grid-h-${index}`}
          style={[styles.gridHorizontal, { top: index * 18.75 }]}
        />
      ))}
    </View>
  );
}

function SectionHeader({ number, title }: { number?: string; title: string }) {
  return (
    <View style={styles.sectionHeader}>
      {number ? (
        <View style={styles.numberBadge}>
          <Text style={styles.numberBadgeText}>{number}</Text>
        </View>
      ) : null}
      <Text style={styles.sectionTitle}>{title}</Text>
    </View>
  );
}

function CoverStickers() {
  return (
    <View style={styles.coverStickerRow}>
      <View style={styles.stickerStar}>
        <Svg width={27} height={27} viewBox="0 0 24 24">
          <Path
            fill="#FACC15"
            d="m12 2.2 3.02 6.12 6.76.98-4.89 4.77 1.16 6.73L12 17.62 5.95 20.8l1.16-6.73L2.22 9.3l6.76-.98L12 2.2Z"
          />
        </Svg>
      </View>
      <View style={styles.stickerRocket}>
        <Svg width={30} height={30} viewBox="0 0 24 24">
          <Path fill="#F97316" d="M8.2 14.7 4.4 18.5l1.1-4.8 3.2-3.2 2.8 1.4-3.3 2.8Z" />
          <Path fill="#EA580C" d="M9 13.8C10.5 7.2 14.8 3 21 3c0 6.2-4.2 10.5-10.8 12L9 13.8Z" />
          <Path fill="#FFF7ED" d="M15.1 7.1a1.8 1.8 0 1 1 2.55 2.55 1.8 1.8 0 0 1-2.55-2.55Z" />
          <Path fill="#FACC15" d="M7.2 16.8c-1.6.4-3 1.8-3.8 3.8 2-.8 3.4-2.2 3.8-3.8Z" />
        </Svg>
      </View>
    </View>
  );
}

function CoverPage({ data }: { data: ReportPayload }) {
  const faseLabel = data.fase || "—";

  return (
    <Page size="A4" style={[styles.page, styles.coverPage]}>
      <GridBackground />
      <Text style={styles.watermark}>GSB</Text>
      <View style={styles.coverInner}>
        <CoverStickers />
        <View style={styles.coverBrand}>
          {/* eslint-disable-next-line jsx-a11y/alt-text */}
          <Image src={LOGO_PATH} style={styles.coverLogo} />
          <Text style={styles.coverTitle}>Rapor Siswa{"\n"}GSB</Text>
          {data.semester ? (
            <Text style={styles.coverSemester}>{data.semester}</Text>
          ) : null}
          <Text style={styles.coverSubtitle}>Laporan Hasil Belajar Siswa</Text>
        </View>

        <View style={styles.coverStudentCard}>
          <View style={styles.washiTape} />
          <Text
            style={
              data.name.length > 28
                ? [styles.coverName, { fontSize: 24 }]
                : data.name.length > 22
                  ? [styles.coverName, { fontSize: 28 }]
                  : styles.coverName
            }
          >
            {data.name}
          </Text>
          <Text style={styles.coverFase}>{faseLabel} · {data.region || "—"}</Text>
        </View>
        <Text style={styles.coverFooter}>{BRAND}</Text>
      </View>
    </Page>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <View style={styles.rowProfile}>
      <Text style={styles.rowProfileLabel}>{label}</Text>
      <Text style={styles.rowProfileValue}>{value}</Text>
    </View>
  );
}

function ProfilePage({ data }: { data: ReportPayload }) {
  const pr = data.profile;
  const [avatarBg, avatarText] = pickAvatar(data.name);

  return (
    <Page size="A4" style={styles.page}>
      <GridBackground />
      <SectionHeader number="01" title="Profil Siswa" />

      <View style={styles.profileCard}>
        <View style={[styles.profileAvatar, { backgroundColor: avatarBg }]}>
          <Text style={[styles.profileAvatarText, { color: avatarText }]}>
            {data.name.charAt(0).toUpperCase()}
          </Text>
        </View>
        <View style={styles.profileRows}>
          <Row label="Nama Lengkap" value={data.name} />
          <Row label="Orang Tua / Wali" value={data.parentName || "—"} />
          <Row label="Jenjang / Fase" value={data.fase || "—"} />
          <Row label="Lokasi Belajar" value={data.region || "—"} />
          <Row label="Jenis Kelamin" value={pr.gender || "—"} />
          <Row label="Tempat, Tanggal Lahir" value={fmtTanggalLahir(pr.birthPlace, pr.birthDate)} />
          <Row label="Asal Sekolah" value={pr.schoolOrigin || "—"} />
          {pr.phone ? <Row label="Nomor WhatsApp" value={pr.phone} /> : null}
          {pr.address ? <Row label="Alamat" value={pr.address} /> : null}
          <Row label="Status" value="Aktif" />
        </View>
      </View>

      <View style={[styles.blueBubble, { marginTop: "auto" }]}>
        <Text style={[styles.italic, { fontSize: 12 }]}>
          &ldquo;Pendidikan adalah senjata paling mematikan di dunia, karena dengan pendidikan,
          Anda dapat mengubah dunia.&rdquo; — Nelson Mandela
        </Text>
      </View>
    </Page>
  );
}

function PengantarPage({ data }: { data: ReportPayload }) {
  return (
    <Page size="A4" style={styles.page}>
      <GridBackground />
      <SectionHeader number="02" title="Pengantar" />
      <View style={{ flex: 1, justifyContent: "center" }}>
        <Text style={[styles.prose, { marginBottom: 10 }]}>
        Rapor ini merupakan evaluasi sekaligus apresiasi hasil belajar siswa GSB selama{" "}
        <Text style={styles.bold}>{data.semester || "satu semester"}</Text> dengan sistem
        penilaian poin belajar.
      </Text>
      <Text style={[styles.prose, { marginBottom: 10 }]}>
        Pembelajaran dilaksanakan setiap hari Minggu pukul 10.00–12.00, dengan metode
        kelas luring di beberapa lokasi belajar (Sekolah Master dan Rumah Belajar) serta
        kelas daring melalui Zoom Meeting. Pada waktu tertentu, kegiatan belajar juga
        dilakukan secara asinkronus sesuai kebutuhan.
      </Text>
      <Text style={[styles.prose, { marginBottom: 10 }]}>
        Angka yang tertulis pada rapor merupakan{" "}
        <Text style={styles.bold}>akumulasi poin belajar</Text>, yaitu gabungan penilaian
        yang menggambarkan pemahaman siswa terhadap materi, hasil latihan untuk menguatkan
        pemahaman, serta sikap siswa selama mengikuti pembelajaran.
      </Text>

      <View style={styles.box}>
        <Text style={[styles.prose, { marginBottom: 8 }]}>
          <Text style={styles.bold}>Poin Konsep (Pemahaman): </Text>
          Penilaian pemahaman siswa terhadap materi pada literasi numerasi, sains, Bahasa
          Indonesia, dan Bahasa Inggris.
        </Text>
        <Text style={[styles.prose, { marginBottom: 8 }]}>
          <Text style={styles.bold}>Poin Kuis (Latihan Soal): </Text>
          Poin dari latihan/kuis pekanan untuk menguji pemahaman siswa selama KBM.
        </Text>
        <Text style={styles.prose}>
          <Text style={styles.bold}>Poin Sikap (Afektif): </Text>
          Penilaian sikap siswa selama mengikuti pembelajaran, seperti kedisiplinan,
          partisipasi, kerja sama, dan tanggung jawab.
        </Text>
      </View>
      </View>
    </Page>
  );
}

function PenilaianPage({ data }: { data: ReportPayload }) {
  const p = data.penilaian;
  const hasBing = p.uasBahasaInggris.length > 0;

  return (
    <Page size="A4" style={styles.page}>
      <GridBackground />
      <SectionHeader number="03" title="Penilaian Belajar" />

      {/* Total poin di-highlight sekali di sini — tidak diulang di tabel. */}
      <View style={styles.predikatBox}>
        <View style={styles.predikatRow}>
          <View>
            <Text style={styles.predikatLabel}>TOTAL POIN</Text>
            <Text style={styles.totalValue}>{fmtPoin(p.totalPoin)}</Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text style={styles.predikatLabel}>Predikat</Text>
            <Text style={styles.predikatValue}>
              {p.predikat.code} ({p.predikat.label})
            </Text>
          </View>
        </View>
        <Text style={[styles.italic, styles.predikatText]}>
          &ldquo;{p.predikat.description}&rdquo;
        </Text>
      </View>

      <View style={styles.table}>
        <View style={[styles.tr, styles.thead]}>
          <Text style={[styles.th, { flex: 3 }]}>Komponen Penilaian</Text>
          <Text style={[styles.th, { flex: 1, textAlign: "center" }]}>Poin Siswa</Text>
        </View>
        <ScoreSectionRow label="Nilai KBM (Kegiatan Belajar Mengajar)" />
        <ScoreRow label="Kognitif · Konsep (Pemahaman)" score={p.kbm.konsep.siswa} />
        <ScoreRow label="Kognitif · Kuis (Latihan Soal)" score={p.kbm.kuis.siswa} />
        <ScoreRow label="Afektif (Sikap)" score={p.kbm.sikap.siswa} />
        <ScoreSectionRow label="Nilai Evaluasi Semester" />
        <ScoreRow
          label="Kognitif · UAS Literasi (Numerasi, Sains, B.Indo)"
          score={p.uasLiterasi.kognitifTotal.siswa}
        />
        {hasBing ? (
          <ScoreRow
            label="Kognitif · UAS B.Inggris"
            score={p.uasBahasaInggrisTotal.siswa}
          />
        ) : null}
        <ScoreRow
          label="Afektif (Sikap) · UAS"
          score={p.uasLiterasi.afektifTotal.siswa}
        />
      </View>

      <View style={styles.blueBubble}>
        <Text style={[styles.bold, { marginBottom: 6 }]}>Catatan Perkembangan:</Text>
        <Text style={styles.prose}>
          Siswa menunjukkan antusiasme yang baik dalam mengikuti setiap sesi pembelajaran.{" "}
          {p.persentase >= 80
            ? "Pertahankan prestasi dan semangat belajarnya!"
            : "Teruslah berlatih agar pemahaman konsep semakin matang."}
        </Text>
      </View>
    </Page>
  );
}

function ScoreSectionRow({ label }: { label: string }) {
  return (
    <View style={styles.tr}>
      <Text style={[styles.td, styles.bold, { flex: 3 }]}>{label}</Text>
      <Text style={[styles.td, { flex: 1 }]} />
    </View>
  );
}

function ScoreRow({ label, score }: { label: string; score: number }) {
  return (
    <View style={styles.tr}>
      <Text style={[styles.td, { flex: 3, paddingLeft: 19.5 }]}>{label}</Text>
      <Text style={[styles.td, { flex: 1, textAlign: "center" }]}>{fmtPoin(score)}</Text>
    </View>
  );
}

function NarrativePage({ data }: { data: ReportPayload }) {
  const p = data.penilaian;
  return (
    <Page size="A4" style={styles.page}>
      <GridBackground />
      <SectionHeader title="Narasi & Rekomendasi" />
      <Text style={styles.prose}>
        <Text style={styles.bold}>Halo {data.name}, </Text>
        total poin belajarmu di semester ini mencapai{" "}
        <Text style={styles.bold}>{fmtPoin(p.totalPoin)} poin</Text> dari maksimal{" "}
        {fmtPoin(p.totalPoinMax)} poin.
      </Text>
      <Text style={[styles.prose, { marginTop: 12 }]}>
        <Text style={styles.bold}>Secara kognitif, </Text>
        {p.narasi.kognitif}
      </Text>
      <Text style={[styles.prose, { marginTop: 12 }]}>
        <Text style={styles.bold}>Secara sikap, </Text>
        {p.narasi.sikap}
      </Text>

      <Text style={[styles.h3, { marginTop: 20 }]}>Rekomendasi</Text>
      <View style={styles.box} wrap={false}>
        <Text style={[styles.bold, { fontSize: 13.5, marginBottom: 5 }]}>Untuk Siswa</Text>
        <Text style={styles.prose}>{p.narasi.rekomendasiSiswa}</Text>
      </View>
      <View style={styles.box} wrap={false}>
        <Text style={[styles.bold, { fontSize: 13.5, marginBottom: 5 }]}>Untuk Orang Tua</Text>
        <Text style={styles.prose}>{p.narasi.rekomendasiOrtu}</Text>
      </View>
      <PageFooter name={data.name} page="Narasi" />
    </Page>
  );
}

function KehadiranPage({ data }: { data: ReportPayload }) {
  const s = data.attendanceSummary;
  return (
    <Page size="A4" style={styles.page}>
      <GridBackground />
      <SectionHeader number="04" title="Kehadiran" />

      <View style={styles.statGrid}>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>Persentase Kehadiran</Text>
          <Text style={[styles.statValue, { color: COLOR.blue }]}>
            {data.kehadiran.hadirPct}%
          </Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>Total Pertemuan</Text>
          <Text style={[styles.statValue, { color: COLOR.green }]}>{s.total}</Text>
        </View>
      </View>

      <View style={styles.table}>
        <View style={[styles.tr, styles.thead]}>
          <Text style={[styles.th, { flex: 3 }]}>Keterangan</Text>
          <Text style={[styles.th, { flex: 1, textAlign: "center" }]}>Jumlah</Text>
        </View>
        <AttendanceRow label="Hadir" count={s.HADIR} />
        <AttendanceRow label="Izin" count={s.IZIN} />
        <AttendanceRow label="Sakit" count={s.SAKIT} />
        <AttendanceRow label="Alfa / Tanpa Keterangan" count={s.ALFA} />
        {s.ASINKRONUS > 0 ? (
          <AttendanceRow label="Asinkronus" count={s.ASINKRONUS} />
        ) : null}
      </View>

      <View style={[styles.blueBubble, { marginTop: "auto" }]}>
        <Text style={[styles.bold, { marginBottom: 6 }]}>Catatan Presensi:</Text>
        <Text style={styles.prose}>{data.kehadiran.narasi}</Text>
      </View>
    </Page>
  );
}

function AttendanceRow({ label, count }: { label: string; count: number }) {
  return (
    <View style={styles.tr}>
      <Text style={[styles.td, { flex: 3 }]}>{label}</Text>
      <Text style={[styles.td, { flex: 1, textAlign: "center" }]}>{count}</Text>
    </View>
  );
}

function RincianPenilaianPage({ data }: { data: ReportPayload }) {
  const rows: Meeting[] = data.meetings.length > 0
    ? data.meetings
    : data.weeklyGrades.map((grade) => ({ ...grade, meetingIndex: 1 }));

  const scheduleByWeek = new Map<number, KbmDate[]>();
  for (const k of data.kbmDates || []) {
    const list = scheduleByWeek.get(k.week) || [];
    list.push(k);
    scheduleByWeek.set(k.week, list);
  }
  const scheduleFor = (row: Meeting): KbmDate | undefined => {
    const list = scheduleByWeek.get(row.week) || [];
    return list[row.meetingIndex - 1] || list[0];
  };

  return (
    <Page size="A4" style={styles.page}>
      <GridBackground />
      <SectionHeader number="05" title="Lampiran: Rincian Penilaian" />
      <Text style={[styles.prose, { marginBottom: 8 }]}>
        Rincian poin Kognitif (Konsep &amp; Kuis) dan Afektif (Sikap) untuk setiap kelas:
      </Text>

      <View style={styles.table}>
        <View style={[styles.tr, styles.thead]}>
          <Text style={[styles.th, { width: 78 }]}>Tanggal</Text>
          <Text style={[styles.th, { flex: 1 }]}>Mata Pelajaran</Text>
          <Text style={[styles.th, { width: 78, textAlign: "center" }]}>
            {"Kognitif\n(Konsep)"}
          </Text>
          <Text style={[styles.th, { width: 78, textAlign: "center" }]}>
            {"Kognitif\n(Kuis)"}
          </Text>
          <Text style={[styles.th, { width: 78, textAlign: "center" }]}>
            {"Afektif\n(Sikap)"}
          </Text>
        </View>
        {rows.length === 0 ? (
          <View style={styles.tr}>
            <Text style={[styles.td, { flex: 1, textAlign: "center", padding: 22.5 }]}>
              Belum ada data penilaian mingguan.
            </Text>
          </View>
        ) : (
          rows.map((row, index) => {
            const schedule = scheduleFor(row);
            const meetingsInWeek = rows.filter((item) => item.week === row.week).length;
            return (
              <View
                key={`${row.week}-${row.meetingIndex}-${index}`}
                style={[styles.tr, { alignItems: "center" }]}
                wrap={false}
              >
                <View style={[styles.td, { width: 78 }]}>
                  <Text>{schedule ? fmtDateShort(schedule.date) : `Pekan ${row.week}`}</Text>
                  {meetingsInWeek > 1 ? (
                    <Text style={{ fontSize: 10, fontFamily: "Helvetica-Bold" }}>
                      Pertemuan {row.meetingIndex}
                    </Text>
                  ) : null}
                </View>
                <Text style={[styles.td, { flex: 1 }]}>
                  {schedule?.topic || row.title || `Pertemuan ke-${row.week}`}
                </Text>
                <Text style={[styles.td, styles.bold, { width: 78, textAlign: "center", color: COLOR.concept }]}>
                  {fmtPoin(row.scoreConcept)}
                </Text>
                <Text style={[styles.td, styles.bold, { width: 78, textAlign: "center", color: COLOR.quiz }]}>
                  {fmtPoin(row.scoreQuiz)}
                </Text>
                <Text style={[styles.td, styles.bold, { width: 78, textAlign: "center", color: COLOR.attitude }]}>
                  {fmtPoin(row.scoreAttitude)}
                </Text>
              </View>
            );
          })
        )}
      </View>

      <View style={styles.footerCaption}>
        <Text style={[styles.bold, { fontSize: 12, color: COLOR.blue }]}>
          &ldquo;Setiap Anak Hebat! Setiap Anak Berbakat!&rdquo;
        </Text>
        <Text style={{ fontSize: 10.5, marginTop: 4 }}>
          Gema Simpul Berdaya — @komunitasgsb
        </Text>
      </View>
    </Page>
  );
}

// Lampiran 1: Materi & Dokumentasi
function Lampiran1Page({ data }: { data: ReportPayload }) {
  const reportDocsByDate = new Map<
    string,
    { date: string | Date; titles: Set<string>; links: string[] }
  >();

  for (const doc of data.documentations || []) {
    if (!doc.photoUrl) continue;
    const key = dateKey(doc.date);
    if (!key) continue;

    const current = reportDocsByDate.get(key) || {
      date: doc.date,
      titles: new Set<string>(),
      links: [],
    };
    current.titles.add(doc.title.replace(/\s+\(\d+\/\d+\)$/, ""));
    if (!current.links.includes(doc.photoUrl)) current.links.push(doc.photoUrl);
    reportDocsByDate.set(key, current);
  }

  const scheduledDateKeys = new Set<string>();
  const rows = (data.kbmDates || []).map((kbm, index) => {
    const key = dateKey(kbm.date);
    if (key) scheduledDateKeys.add(key);
    const reportDocs = reportDocsByDate.get(key);
    const documentationLinks = [
      ...(kbm.documentationLink ? [kbm.documentationLink] : []),
      ...(reportDocs?.links || []),
    ].filter((link, linkIndex, allLinks) => allLinks.indexOf(link) === linkIndex);

    return {
      key: `schedule-${key || index}-${index}`,
      date: kbm.date,
      topic: kbm.topic || (reportDocs ? Array.from(reportDocs.titles).join(", ") : ""),
      materialLink: kbm.materialLink,
      documentationLinks,
    };
  });

  for (const [key, docs] of reportDocsByDate) {
    if (scheduledDateKeys.has(key)) continue;
    rows.push({
      key: `report-${key}`,
      date: docs.date,
      topic: Array.from(docs.titles).join(", "),
      materialLink: undefined,
      documentationLinks: docs.links,
    });
  }

  rows.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  return (
    <Page size="A4" style={styles.page}>
      <GridBackground />
      <Text style={styles.sectionTitle}>Lampiran 1 · Materi &amp; Dokumentasi</Text>
      <View style={styles.hr} />

      <View style={styles.table}>
        <View style={[styles.tr, styles.thead]}>
          <Text style={[styles.th, { width: 100 }]}>Tanggal Kelas</Text>
          <Text style={[styles.th, { flex: 1 }]}>Mata Pelajaran</Text>
          <Text style={[styles.th, { width: 90 }]}>Link Materi</Text>
          <Text style={[styles.th, { width: 118 }]}>Link Dokumentasi</Text>
        </View>
        {rows.length === 0 ? (
          <View style={styles.tr}>
            <Text style={[styles.td, { flex: 5 }]}>Belum ada data KBM.</Text>
          </View>
        ) : (
          rows.map((d) => (
            <View key={d.key} style={[styles.tr, { alignItems: "center" }]} wrap={false}>
              <Text style={[styles.td, { width: 100 }]}>{fmtDateShort(d.date)}</Text>
              <Text style={[styles.td, { flex: 1 }]}>{d.topic || "—"}</Text>
              <Text style={[styles.td, { width: 90 }]}>
                {d.materialLink ? <Link src={d.materialLink}>klik disini</Link> : "—"}
              </Text>
              <View style={[styles.td, { width: 118 }]}>
                {d.documentationLinks.length === 0 ? (
                  <Text>—</Text>
                ) : d.documentationLinks.length === 1 ? (
                  <Link src={d.documentationLinks[0]}>klik disini</Link>
                ) : (
                  <Text>
                    dokumen{" "}
                    {d.documentationLinks.map((link, index) => (
                      <Text key={`${link}-${index}`}>
                        {index > 0 ? " · " : ""}
                        <Link src={link}>{index + 1}</Link>
                      </Text>
                    ))}
                  </Text>
                )}
              </View>
            </View>
          ))
        )}
      </View>
      <PageFooter name={data.name} page="Lampiran 1" />
    </Page>
  );
}

// Lampiran 2: Kehadiran per tanggal
function Lampiran2Page({ data }: { data: ReportPayload }) {
  const rows = data.attendanceDays;
  return (
    <Page size="A4" style={styles.page}>
      <GridBackground />
      <Text style={styles.sectionTitle}>Lampiran 2 · Kehadiran</Text>
      <View style={styles.hr} />

      <View style={styles.table}>
        <View style={[styles.tr, styles.thead]}>
          <Text style={[styles.th, { flex: 1 }]}>Tanggal Kelas</Text>
          <Text style={[styles.th, { flex: 1 }]}>Kehadiran</Text>
        </View>
        {rows.length === 0 ? (
          <View style={styles.tr}>
            <Text style={[styles.td, { flex: 2 }]}>Belum ada data kehadiran.</Text>
          </View>
        ) : (
          rows.map((d, i) => (
            <View key={i} style={styles.tr}>
              <Text style={[styles.td, { flex: 1 }]}>{fmtDateShort(d.date)}</Text>
              <Text style={[styles.td, { flex: 1 }]}>
                {STATUS_LABEL[d.status?.toUpperCase?.()] || d.status}
              </Text>
            </View>
          ))
        )}
      </View>
      <Text style={[styles.prose, { marginTop: 6 }]}>
        Catatan: rincian poin tiap kelas ada di halaman Lampiran: Rincian Penilaian;
        rubrik UAS ada di Lampiran 3–5.
      </Text>
      <PageFooter name={data.name} page="Lampiran 2" />
    </Page>
  );
}

// Lampiran 3-5: Rubrik UAS
function RubrikUasPage({
  data,
  title,
  components,
  pageTag,
}: {
  data: ReportPayload;
  title: string;
  components: UasComponent[];
  pageTag: string;
}) {
  // Catatan penilai ditampilkan hanya untuk komponen tanpa rincian rubrik
  // (mis. UAS Bahasa Inggris), biar halamannya tidak kosong.
  const note =
    components.find((c) => c.rubricItems.length === 0 && c.notes)?.notes;

  return (
    <Page size="A4" style={styles.page}>
      <GridBackground />
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.hr} />
      {components.length === 0 ? (
        <Text style={styles.prose}>Belum ada data UAS untuk kategori ini.</Text>
      ) : (
        components.map((c, i) => (
          <View key={i} style={styles.rubricBlock} wrap={false}>
            <View style={styles.rubricHead}>
              <Text style={styles.h3}>{formatSubjectLabel(c.label)}</Text>
              {c.rubricItems.length > 0 ? (
                <Text style={styles.rubricTotal}>
                  Total: <Text style={styles.bold}>{fmtPoin(c.score)} / {fmtPoin(c.maxScore)} poin</Text>
                </Text>
              ) : null}
            </View>
            {c.rubricItems.length === 0 ? (
              <View style={styles.totalBox}>
                <Text style={[styles.bold, { fontSize: 13, marginBottom: 4 }]}>
                  {c.title || formatSubjectLabel(c.label)}
                </Text>
                <Text style={[styles.bold, { fontSize: 28, color: COLOR.green }]}>
                  {fmtPoin(c.score)} / {fmtPoin(c.maxScore)} poin
                </Text>
              </View>
            ) : (
              <View style={[styles.table, styles.rubricTable]}>
                <View style={[styles.tr, styles.thead]}>
                  <Text style={[styles.rubricTh, { flex: 1 }]}>Rubrik Penilaian</Text>
                  <Text style={[styles.rubricTh, { width: 80, textAlign: "right" }]}>Nilai</Text>
                </View>
                {c.rubricItems.map((r, j) => (
                  <View key={j} style={[styles.tr, { alignItems: "center" }]}>
                    <Text style={[styles.rubricTd, { flex: 1 }]}>{r.criterion}</Text>
                    <Text style={[styles.rubricTd, styles.bold, { width: 80, textAlign: "right" }]}>
                      {fmtPoin(r.score)} / {fmtPoin(r.maxScore)}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        ))
      )}
      {note ? (
        <View style={styles.blueBubble}>
          <Text style={[styles.bold, { marginBottom: 4 }]}>Catatan Penilai:</Text>
          <Text style={styles.prose}>{note}</Text>
        </View>
      ) : null}
      <PageFooter name={data.name} page={pageTag} />
    </Page>
  );
}

function PageFooter({ name, page }: { name: string; page: string }) {
  return (
    <View style={styles.pageFooter} fixed>
      <Text>Rapor GSB · {name}</Text>
      <Text>{page}</Text>
    </View>
  );
}

// ── Dokumen utama ──────────────────────────────────────────────────────────

// Lampiran 6: Karya Siswa
function Lampiran6Page({ data }: { data: ReportPayload }) {
  const karya = data.portfolio || [];
  // Karya yang punya halaman PDF untuk di-embed langsung ke halaman Lampiran 6
  const embeddedPdfItems = karya.filter(
    (p) => typeof p.embeddedPdfPages === "number" && p.embeddedPdfPages > 0
  );
  // Karya foto / link-only (atau PDF yang gagal di-embed sehingga fallback ke kartu)
  const cardItems = karya.filter(
    (p) => !(typeof p.embeddedPdfPages === "number" && p.embeddedPdfPages > 0)
  );

  const Card = ({
    src,
    href,
    title,
    sub,
    isPdf,
    isVideo,
  }: {
    src: string | null;
    href: string;
    title: string;
    sub?: string;
    isPdf?: boolean;
    isVideo?: boolean;
  }) => {
    const isDrive = isGoogleDriveUrl(href);
    return (
      <View
        style={{
          // 2 kartu per baris (49% + gap 8pt): siswa umumnya punya 1–2 karya.
          width: "49%",
          border: `1px solid ${COLOR.border}`,
          borderRadius: 4,
          overflow: "hidden",
          marginBottom: 8,
        }}
      >
        <View
          style={{
            // Kotak persegi + contain: `cover` memotong ~40% foto portrait/landscape.
            aspectRatio: 1,
            backgroundColor: src ? "#f5f5f5" : isPdf ? "#FEF2F2" : "#F0FDF4",
            alignItems: "center",
            justifyContent: "center",
            padding: src ? 0 : 12,
          }}
        >
          {src ? (
            // eslint-disable-next-line jsx-a11y/alt-text
            <Image src={src} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          ) : (
            <View style={{ alignItems: "center" }}>
              <Text
                style={{
                  fontSize: 12,
                  fontFamily: "Helvetica-Bold",
                  color: isPdf ? "#991B1B" : COLOR.green,
                  marginBottom: 4,
                }}
              >
                {isPdf
                  ? "DOKUMEN PDF"
                  : isVideo
                    ? "VIDEO GOOGLE DRIVE"
                    : isDrive
                      ? "GOOGLE DRIVE"
                      : "LINK EKSTERNAL"}
              </Text>
              <Text style={{ fontSize: 10, color: COLOR.text, textAlign: "center" }}>
                {isVideo
                  ? "Klik tautan di bawah untuk menonton video"
                  : "Klik tautan di bawah untuk membuka karya"}
              </Text>
            </View>
          )}
        </View>
        <View style={{ padding: 6 }}>
          <Text style={{ fontSize: 11, fontFamily: "Helvetica-Bold", marginBottom: 2 }}>
            {title}
          </Text>
          {sub ? (
            <Text style={{ fontSize: 10, marginBottom: 3 }}>{sub}</Text>
          ) : null}
          <Link src={href} style={{ fontSize: 10, color: isPdf ? "#991B1B" : COLOR.green }}>
            {isPdf
              ? "Buka PDF ->"
              : isVideo
                ? "Tonton Video ->"
                : isDrive
                  ? "Buka Google Drive ->"
                  : "Buka link ->"}
          </Link>
        </View>
      </View>
    );
  };

  // Susun slot 1 halaman A4 per halaman PDF yang akan di-embed langsung oleh pdf-lib.
  // Kalau tidak ada kartu foto/link, halaman PDF pertama langsung menempati halaman utama Lampiran 6
  // tepat di bawah header "Lampiran 6 · Karya Siswa" & judul karya.
  const embeddedSlots: Array<{
    key: string;
    title: string;
    sub: string;
    href: string;
    isPdf: boolean;
    pageNum: number;
    totalPages: number;
    withMainHeader: boolean;
  }> = [];

  for (const p of embeddedPdfItems) {
    const count = p.embeddedPdfPages || 0;
    const href = p.isPdf ? p.fileUrl : p.externalLink || p.fileUrl;
    const sub = [p.week ? `Pekan ${p.week}` : "", p.date ? fmtDateShort(p.date) : ""]
      .filter(Boolean)
      .join(" · ");
    for (let i = 0; i < count; i += 1) {
      embeddedSlots.push({
        key: `${p._id}-slot-${i}`,
        title: p.title,
        sub,
        href,
        isPdf: Boolean(p.isPdf),
        pageNum: i + 1,
        totalPages: count,
        withMainHeader: cardItems.length === 0 && embeddedSlots.length === 0,
      });
    }
  }

  return (
    <>
      {cardItems.length > 0 || embeddedSlots.length === 0 ? (
        <Page size="A4" style={styles.page}>
          <GridBackground />
          <Text style={styles.sectionTitle}>Lampiran 6 · Karya Siswa</Text>
          <View style={styles.hr} />
          <Text style={[styles.prose, { marginBottom: 4 }]}>
            Kumpulan karya individu siswa sepanjang semester.
          </Text>

          {cardItems.length === 0 ? (
            <Text style={[styles.td, { paddingVertical: 8 }]}>Belum ada karya siswa.</Text>
          ) : (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {cardItems.map((p) => {
                const src = p.thumbnailUrl || (isImageFileUrl(p.fileUrl) ? p.fileUrl : null);
                const href = p.isPdf ? p.fileUrl : p.externalLink || p.fileUrl;
                const sub = [p.week ? `Pekan ${p.week}` : "", p.date ? fmtDateShort(p.date) : ""]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <Card
                    key={p._id}
                    src={src}
                    href={href}
                    title={p.title}
                    sub={sub}
                    isPdf={p.isPdf}
                    isVideo={p.isVideo}
                  />
                );
              })}
            </View>
          )}

          <PageFooter name={data.name} page="Lampiran 6" />
        </Page>
      ) : null}

      {embeddedSlots.map((slot) => {
        const isDrive = isGoogleDriveUrl(slot.href);
        const pageLabel =
          slot.totalPages > 1 ? `Halaman ${slot.pageNum}/${slot.totalPages}` : "";
        const metaLine = [slot.sub, pageLabel].filter(Boolean).join(" · ");
        return (
          <Page key={slot.key} size="A4" style={styles.page} wrap={false}>
            <GridBackground />
            {slot.withMainHeader ? (
              <>
                <Text style={styles.sectionTitle}>Lampiran 6 · Karya Siswa</Text>
                <View style={styles.hr} />
                <Text style={[styles.prose, { marginBottom: 8 }]}>
                  Kumpulan karya individu siswa sepanjang semester.
                </Text>
              </>
            ) : null}
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "baseline",
                paddingBottom: 6,
                borderBottomWidth: 0.75,
                borderBottomColor: COLOR.border,
              }}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={{ fontSize: 13, fontFamily: "Helvetica-Bold", color: COLOR.text }}>
                  {slot.title}
                </Text>
                {metaLine ? (
                  <Text style={{ fontSize: 10, color: COLOR.text }}>{metaLine}</Text>
                ) : null}
              </View>
              <Link
                src={slot.href}
                style={{ fontSize: 10, color: slot.isPdf ? "#991B1B" : COLOR.green }}
              >
                {slot.isPdf ? "Buka PDF ->" : isDrive ? "Buka Google Drive ->" : "Buka link ->"}
              </Link>
            </View>
            {/* Area kosong di bawah judul diisi langsung oleh halaman PDF lewat pdf-lib embedPage */}
            <PageFooter name={data.name} page="Lampiran 6" />
          </Page>
        );
      })}
    </>
  );
}

export function ReportDocument({ data }: { data: ReportPayload }) {
  const hasBing =
    data.penilaian.uasBahasaInggris.length > 0 ||
    (data.faseConfig?.uasBInggris != null);

  return (
    <Document
      title={`Rapor GSB — ${data.name}`}
      author={BRAND}
      subject="Laporan Hasil Belajar Siswa"
    >
      <CoverPage data={data} />
      <ProfilePage data={data} />
      <PengantarPage data={data} />
      <PenilaianPage data={data} />
      <KehadiranPage data={data} />
      <RincianPenilaianPage data={data} />
      <NarrativePage data={data} />
      <Lampiran1Page data={data} />
      <Lampiran2Page data={data} />
      <RubrikUasPage
        data={data}
        title="Lampiran 3 · Rubrik Kognitif UAS Literasi"
        components={data.penilaian.uasLiterasi.kognitif}
        pageTag="Lampiran 3"
      />
      <RubrikUasPage
        data={data}
        title="Lampiran 4 · Rubrik Afektif UAS Literasi"
        components={data.penilaian.uasLiterasi.afektif}
        pageTag="Lampiran 4"
      />
      {hasBing ? (
        <RubrikUasPage
          data={data}
          title="Lampiran 5 · Rubrik UAS Bahasa Inggris"
          components={data.penilaian.uasBahasaInggris}
          pageTag="Lampiran 5"
        />
      ) : null}
      {data.portfolio && data.portfolio.length > 0 ? (
        <Lampiran6Page data={data} />
      ) : null}
    </Document>
  );
}

export default ReportDocument;
