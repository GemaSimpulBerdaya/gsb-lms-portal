"use client";

/**
 * RaportContent — komponen isi raport siswa.
 *
 * Reusable di:
 *  - Modal preview di halaman /admin/grades
 *  - Halaman print /print/raport (full-page, printable)
 *
 * Design: lihat `RaportContent.module.css`. Ukuran tiap `.page` = A4
 * (210mm x 297mm) supaya preview on-screen dan output print konsisten.
 */

import React from "react";
import styles from "./RaportContent.module.css";
import { formatSubjectLabel } from "@/utils/formatters";
import { DEFAULT_REPORT_RUBRIC } from "@/lib/reportDefaults";

export type RaportMeeting = {
  week: number;
  meetingIndex: number;
  scoreConcept: number;
  scoreQuiz: number;
  scoreAttitude: number;
  score: number;
  title: string;
};

export type UasSubjectScore = {
  subject: string;
  label: string;
  title?: string;
  score: number;
  maxScore: number;
  rubricItems?: Array<{
    criterion: string;
    score: number;
    maxScore: number;
  }>;
};

export type RaportStudent = {
  _id: string;
  name: string;
  fase: string;
  region: string;
  parentName: string;
  studentCode?: string;
  profile?: { studentCode: string };
  /**
   * Snapshot fase config untuk siswa ini — sumber kebenaran daftar
   * subject UAS (kognitif/afektif/B.Inggris) yg seharusnya muncul di
   * rapor & filter rekap nilai. Optional untuk backward-compat (legacy
   * payload tanpa field ini).
   */
  faseConfig?: {
    jenjang: string;
    kbmMaxPerComponent: number;
    uasKognitifSubjects: Array<{ subject: string; label: string; maxScore: number }>;
    uasAfektifSubjects: Array<{ subject: string; label: string; maxScore: number }>;
    uasBInggris: { maxScore: number } | null;
  } | null;
  weeklyGrades: Record<
    number,
    {
      scoreConcept: number;
      scoreQuiz: number;
      scoreAttitude: number;
      score: number;
      title: string;
    }
  >;
  /** Raw list per-pertemuan (bisa >1 per minggu). Optional untuk backward-compat. */
  meetings?: RaportMeeting[];
  /** Jadwal pertemuan kelas — dipakai rekap nilai untuk kolom pekan per bulan. */
  kbmDates?: Array<{
    week: number;
    date: string;
    topic?: string;
  }>;
  uasScore: number;
  /** Breakdown UAS per subject — optional untuk backward-compat. */
  penilaian?: {
    uasLiterasi: {
      kognitif: UasSubjectScore[];
      afektif: UasSubjectScore[];
      /** Total kognitif (sum semua subject) — dipakai filter rekap. */
      kognitifTotal?: { siswa: number; max: number };
      /** Total afektif (sum semua subject) — dipakai filter rekap. */
      afektifTotal?: { siswa: number; max: number };
    };
    uasBahasaInggris: UasSubjectScore[];
    /** Total B.Inggris (sum semua subject) — dipakai filter rekap. */
    uasBahasaInggrisTotal?: { siswa: number; max: number };

    /** Persentase total raport (0-100). Diisi aggregator ke `summary.finalScore` juga. */
    persentase?: number;
    totalPoin?: number;
    totalPoinMax?: number;
    predikat?: {
      code: "A" | "B" | "C";
      label: string;
      description: string;
    };
  };
  kehadiran?: {
    hadirPct: number;
    narasi: string;
  };
  attendanceSummary: {
    HADIR: number;
    IZIN: number;
    SAKIT: number;
    ALFA: number;
    ASINKRONUS?: number;
    total: number;
  };
  summary: {
    avgConcept: number;
    avgQuiz: number;
    avgAttitude: number;
    finalScore: number;
    totalKbmConcept?: number;
    totalKbmQuiz?: number;
    totalKbmAttitude?: number;
    totalKbm?: number;
  };
};

interface Props {
  student: RaportStudent;
  semester: string;
  /** Versi bersih untuk halaman print (tanpa background krem besar). */
  clean?: boolean;
}

const AVATAR_COLORS = [
  "#2ecc71",
  "#3498db",
  "#9b59b6",
  "#f1c40f",
  "#e67e22",
  "#b91c1c",
];

// Warna huruf avatar (kontras >= 4.5:1). Default gelap; ungu pakai putih.
const AVATAR_TEXT: Record<string, string> = { "#9b59b6": "#ffffff" };

function pickColor(str: string) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function getPredicate(student: RaportStudent) {
  const fromApi = student.penilaian?.predikat;
  if (fromApi) {
    return {
      letter: fromApi.code,
      label: fromApi.label,
      desc: fromApi.description,
    };
  }
  const pct = student.penilaian?.persentase ?? student.summary.finalScore;
  const sorted = [...DEFAULT_REPORT_RUBRIC.predikat].sort(
    (a, b) => b.minPct - a.minPct
  );
  const matched = sorted.find((tier) => pct >= tier.minPct) ?? sorted[sorted.length - 1];
  return {
    letter: matched.code,
    label: matched.label,
    desc: matched.description,
  };
}

function calculateTotalPoints(s: RaportStudent) {
  // Prefer totals dari API (akurat kalau ada >1 pertemuan per minggu),
  // fallback ke iterasi weeklyGrades kalau field tidak ada.
  const kbmTotal =
    s.summary.totalKbm ??
    Object.values(s.weeklyGrades).reduce(
      (acc, wg) =>
        acc + (wg.scoreConcept || 0) + (wg.scoreQuiz || 0) + (wg.scoreAttitude || 0),
      0
    );
  return kbmTotal + (s.uasScore || 0);
}

const fmtPoin = (n: number | undefined | null) => Math.round(Number(n) || 0);

function UasRubricPage({
  title,
  components,
}: {
  title: string;
  components: UasSubjectScore[];
}) {
  return (
    <div className={styles.page}>
      <div className={styles.sectionHeader}>
        <div className={styles.numberBadge}>06</div>
        <h2 className={styles.greenTitle}>{title}</h2>
      </div>
      {components.length === 0 ? (
        <div className={styles.introBox}>Belum ada data UAS.</div>
      ) : (
        components.map((component) => (
          <div key={component.subject} style={{ marginBottom: "18px" }}>
            <h3 style={{ color: "#065f46", margin: "0 0 8px" }}>
              {formatSubjectLabel(component.label)}
            </h3>
            <table className={styles.table} style={{ fontSize: "12px" }}>
              <thead>
                <tr>
                  <th>Rubrik Penilaian</th>
                  <th style={{ textAlign: "center", width: "25%" }}>Nilai</th>
                </tr>
              </thead>
              <tbody>
                {(component.rubricItems?.length ?? 0) > 0 ? (
                  <>
                    {component.rubricItems!.map((item, index) => (
                      <tr key={`${component.subject}-${index}`}>
                        <td>{item.criterion}</td>
                        <td style={{ textAlign: "center" }}>
                          {fmtPoin(item.score)} / {fmtPoin(item.maxScore)}
                        </td>
                      </tr>
                    ))}
                    <tr style={{ background: "#f0fdf4", fontWeight: 700 }}>
                      <td>Total</td>
                      <td style={{ textAlign: "center" }}>
                        {fmtPoin(component.score)} / {fmtPoin(component.maxScore)}
                      </td>
                    </tr>
                  </>
                ) : (
                  <tr style={{ background: "#f0fdf4", fontWeight: 700 }}>
                    <td>{component.title || "Penilaian ringkas"}</td>
                    <td style={{ textAlign: "center" }}>
                      {fmtPoin(component.score)} / {fmtPoin(component.maxScore)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ))
      )}
    </div>
  );
}

export default function RaportContent({ student, semester, clean = false }: Props) {
  const avatarColor = pickColor(student.name);
  const predicate = getPredicate(student);
  const rawTotalPoints =
    student.penilaian?.totalPoin ?? calculateTotalPoints(student);
  const totalPoints = fmtPoin(rawTotalPoints);
  const kbmConcept = fmtPoin(
    student.summary.totalKbmConcept ??
      student.summary.avgConcept * Object.keys(student.weeklyGrades).length
  );
  const kbmQuiz = fmtPoin(
    student.summary.totalKbmQuiz ??
      student.summary.avgQuiz * Object.keys(student.weeklyGrades).length
  );
  const kbmAttitude = fmtPoin(
    student.summary.totalKbmAttitude ??
      student.summary.avgAttitude * Object.keys(student.weeklyGrades).length
  );
  const weeks = Array.from({ length: 16 }, (_, i) => i + 1);
  const weeklyEntries = Object.keys(student.weeklyGrades).length;
  const asinkronusCount = student.attendanceSummary.ASINKRONUS ?? 0;
  const totalLuring = student.attendanceSummary.total - asinkronusCount;
  const hadirPct =
    student.kehadiran?.hadirPct ??
    (totalLuring > 0
      ? Math.round((student.attendanceSummary.HADIR / totalLuring) * 100)
      : 0);
  const kehadiranNarasi =
    student.kehadiran?.narasi ??
    (hadirPct >= DEFAULT_REPORT_RUBRIC.kehadiran.target
      ? DEFAULT_REPORT_RUBRIC.kehadiran.narasiTinggi
      : DEFAULT_REPORT_RUBRIC.kehadiran.narasiRendah);

  const uasKognitif = student.penilaian?.uasLiterasi?.kognitifTotal;
  const uasAfektif = student.penilaian?.uasLiterasi?.afektifTotal;
  const uasBing = student.penilaian?.uasBahasaInggrisTotal;

  const kbmByWeek = new Map<number, { date: string; topic?: string }>();
  (student.kbmDates || []).forEach((k) => {
    if (!kbmByWeek.has(k.week)) {
      kbmByWeek.set(k.week, { date: k.date, topic: k.topic });
    }
  });
  const fmtDate = (d: string) => {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()}`;
  };

  return (
    <div
      id="raport-content"
      className={clean ? styles.viewportClean : styles.viewport}
    >
      {/* PAGE 1: COVER */}
      <div className={styles.page}>
        <div className={styles.watermark}>GSB</div>
        <span className={styles.sticker} style={{ top: "72px", left: "72px" }}>
          ⭐
        </span>
        <span className={styles.sticker} style={{ top: "72px", right: "72px" }}>
          🚀
        </span>
        <div className={styles.coverPage}>
          <div className={styles.brand}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-gsb.png" alt="Logo GSB" className={styles.brandLogo} />
            <div className={styles.titleBubble}>
              Rapor Siswa
              <br />
              GSB
            </div>
            <div className={styles.yearBadge}>{semester}</div>
            <p className={styles.brandSubtitle}>Laporan Hasil Belajar Siswa</p>
          </div>

          <div className={styles.studentInfoCard}>
            <div className={styles.washiTape}></div>
            <p className={styles.studentName}>{student.name}</p>
            <p className={styles.studentMeta}>
              {student.fase} · {student.region}
            </p>
          </div>

          <div className={styles.coverFooter}>
            Yayasan Gema Simpul Berdaya (GSB)
          </div>
        </div>
      </div>

      {/* PAGE 2: PROFIL SISWA */}
      <div className={styles.page}>
        <div className={styles.sectionHeader}>
          <div className={styles.numberBadge}>01</div>
          <h2 className={styles.greenTitle}>Profil Siswa</h2>
        </div>
        <div className={styles.introBox} style={{ textAlign: "center" }}>
          <div
            className={styles.profileAvatar}
            style={{
              background: avatarColor,
              color: AVATAR_TEXT[avatarColor] || "#1e293b",
            }}
          >
            {student.name.charAt(0)}
          </div>
          <div className={styles.profileGrid}>
            <div className={styles.profileLabel}>Nama Lengkap</div>
            <div className={styles.profileValue}>{student.name}</div>

            <div className={styles.profileLabel}>Orang Tua / Wali</div>
            <div className={styles.profileValue}>
              {student.parentName || "-"}
            </div>

            <div className={styles.profileLabel}>Jenjang / Fase</div>
            <div className={styles.profileValue}>{student.fase}</div>

            <div className={styles.profileLabel}>Lokasi Belajar</div>
            <div className={styles.profileValue}>{student.region}</div>

            <div className={styles.profileLabel}>Status</div>
            <div className={styles.profileValue}>Aktif</div>
          </div>
        </div>
        <div className={styles.blueBubble} style={{ marginTop: "auto" }}>
          <p style={{ fontStyle: "italic", fontSize: "13px" }}>
            &ldquo;Pendidikan adalah senjata paling mematikan di dunia, karena
            dengan pendidikan, Anda dapat mengubah dunia.&rdquo; — Nelson
            Mandela
          </p>
        </div>
      </div>

      {/* PAGE 3: PENGANTAR */}
      <div className={styles.page}>
        <div className={styles.sectionHeader}>
          <div className={styles.numberBadge}>02</div>
          <h2 className={styles.greenTitle}>Pengantar</h2>
        </div>
        <div className={styles.introText}>
          <p>
            Rapor ini merupakan evaluasi sekaligus apresiasi hasil belajar
            siswa GSB selama <strong>{semester}</strong> dengan sistem
            penilaian poin belajar.
          </p>
          <p>
            Pembelajaran dilaksanakan setiap hari Minggu pukul 10.00–12.00,
            dengan metode kelas luring di beberapa lokasi belajar (Sekolah
            Master dan Rumah Belajar) serta kelas daring melalui Zoom Meeting.
            Pada waktu tertentu, kegiatan belajar juga dilakukan secara
            asinkronus sesuai kebutuhan.
          </p>
          <p>
            Angka yang tertulis pada rapor merupakan{" "}
            <strong>akumulasi poin belajar</strong>, yaitu gabungan penilaian
            yang menggambarkan pemahaman siswa terhadap materi, hasil latihan
            untuk menguatkan pemahaman, serta sikap siswa selama mengikuti
            pembelajaran.
          </p>

          <div className={styles.introBox}>
            <p>
              <strong>Poin Konsep (Pemahaman):</strong> Penilaian pemahaman
              siswa terhadap materi pada literasi numerasi, sains, Bahasa
              Indonesia, dan Bahasa Inggris.
            </p>
            <p>
              <strong>Poin Kuis (Latihan Soal):</strong> Poin dari latihan/kuis
              pekanan untuk menguji pemahaman siswa selama KBM.
            </p>
            <p>
              <strong>Poin Sikap (Afektif):</strong> Penilaian sikap siswa
              selama mengikuti pembelajaran, seperti kedisiplinan, partisipasi,
              kerja sama, dan tanggung jawab.
            </p>
          </div>
        </div>
      </div>

      {/* PAGE 4: PENILAIAN */}
      <div className={styles.page}>
        <div className={styles.sectionHeader}>
          <div className={styles.numberBadge}>03</div>
          <h2 className={styles.greenTitle}>Penilaian Belajar</h2>
        </div>
        <div className={styles.highlightBox}>
          <p style={{ fontSize: "18px" }}>
            Total Poin:{" "}
            <strong style={{ color: "#047857" }}>{totalPoints}</strong>
          </p>
          <p style={{ fontSize: "16px", marginTop: 4 }}>
            Predikat:{" "}
            <strong style={{ color: "#b91c1c" }}>
              {predicate.letter} ({predicate.label})
            </strong>
          </p>
          <p
            style={{
              fontStyle: "italic",
              fontSize: "13px",
              marginTop: "10px",
              color: "#1e293b",
            }}
          >
            &ldquo;{predicate.desc}&rdquo;
          </p>
        </div>

        <table className={styles.table}>
          <thead>
            <tr>
              <th>Komponen Penilaian</th>
              <th style={{ textAlign: "center", width: "25%" }}>Poin Siswa</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <strong>Nilai KBM (Kegiatan Belajar Mengajar)</strong>
              </td>
              <td style={{ textAlign: "center" }}></td>
            </tr>
            <tr>
              <td style={{ paddingLeft: "26px" }}>
                • Kognitif · Konsep (Pemahaman)
              </td>
              <td style={{ textAlign: "center" }}>{kbmConcept}</td>
            </tr>
            <tr>
              <td style={{ paddingLeft: "26px" }}>
                • Kognitif · Kuis (Latihan Soal)
              </td>
              <td style={{ textAlign: "center" }}>{kbmQuiz}</td>
            </tr>
            <tr>
              <td style={{ paddingLeft: "26px" }}>• Afektif (Sikap)</td>
              <td style={{ textAlign: "center" }}>{kbmAttitude}</td>
            </tr>
            <tr>
              <td>
                <strong>Nilai Evaluasi Semester</strong>
              </td>
              <td style={{ textAlign: "center" }}></td>
            </tr>
            {uasKognitif || uasAfektif || uasBing ? (
              <>
                <tr>
                  <td style={{ paddingLeft: "26px" }}>
                    • Kognitif · UAS Literasi (Numerasi, Sains, B.Indo)
                  </td>
                  <td style={{ textAlign: "center" }}>
                    {fmtPoin(uasKognitif?.siswa)}
                  </td>
                </tr>
                {student.faseConfig?.uasBInggris ? (
                  <tr>
                    <td style={{ paddingLeft: "26px" }}>
                      • Kognitif · UAS B.Inggris
                    </td>
                    <td style={{ textAlign: "center" }}>
                      {fmtPoin(uasBing?.siswa)}
                    </td>
                  </tr>
                ) : null}
                <tr>
                  <td style={{ paddingLeft: "26px" }}>
                    • Afektif (Sikap) · UAS
                  </td>
                  <td style={{ textAlign: "center" }}>
                    {fmtPoin(uasAfektif?.siswa)}
                  </td>
                </tr>
              </>
            ) : (
              <tr>
                <td style={{ paddingLeft: "26px" }}>
                  • Ujian Akhir Semester (UAS)
                </td>
                <td style={{ textAlign: "center" }}>{fmtPoin(student.uasScore)}</td>
              </tr>
            )}
          </tbody>
        </table>

        <div className={styles.blueBubble}>
          <p>
            <strong>Catatan Perkembangan:</strong>
          </p>
          <p>
            Siswa menunjukkan antusiasme yang baik dalam mengikuti setiap sesi
            pembelajaran.
            {student.summary.finalScore >= 80
              ? " Pertahankan prestasi dan semangat belajarnya!"
              : " Teruslah berlatih agar pemahaman konsep semakin matang."}
          </p>
        </div>
      </div>

      {/* PAGE 5: KEHADIRAN */}
      <div className={styles.page}>
        <div className={styles.sectionHeader}>
          <div className={styles.numberBadge}>04</div>
          <h2 className={styles.greenTitle}>Kehadiran</h2>
        </div>

        <div className={styles.statGrid}>
          <div className={styles.statBox}>
            <p className={styles.statLabel}>Persentase Kehadiran</p>
            <p className={`${styles.statValue} ${styles.statValueBlue}`}>
              {hadirPct}%
            </p>
          </div>
          <div className={styles.statBox}>
            <p className={styles.statLabel}>Total Pertemuan</p>
            <p className={`${styles.statValue} ${styles.statValueSlate}`}>
              {student.attendanceSummary.total}
            </p>
          </div>
        </div>

        <table className={styles.table}>
          <thead>
            <tr>
              <th>Keterangan</th>
              <th style={{ textAlign: "center", width: "30%" }}>Jumlah</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Hadir</td>
              <td style={{ textAlign: "center" }}>
                {student.attendanceSummary.HADIR}
              </td>
            </tr>
            <tr>
              <td>Izin</td>
              <td style={{ textAlign: "center" }}>
                {student.attendanceSummary.IZIN}
              </td>
            </tr>
            <tr>
              <td>Sakit</td>
              <td style={{ textAlign: "center" }}>
                {student.attendanceSummary.SAKIT}
              </td>
            </tr>
            <tr>
              <td>Alfa / Tanpa Keterangan</td>
              <td style={{ textAlign: "center" }}>
                {student.attendanceSummary.ALFA}
              </td>
            </tr>
            {asinkronusCount > 0 && (
              <tr>
                <td>Asinkronus</td>
                <td style={{ textAlign: "center" }}>{asinkronusCount}</td>
              </tr>
            )}
          </tbody>
        </table>

        <div className={styles.blueBubble}>
          <p>
            <strong>Catatan Presensi:</strong>
          </p>
          <p>{kehadiranNarasi}</p>
        </div>

      </div>

      {/* PAGE 6: LAMPIRAN */}
      <div className={styles.page}>
        <div className={styles.sectionHeader}>
          <div className={styles.numberBadge}>05</div>
          <h2 className={styles.greenTitle}>Lampiran: Rincian Penilaian</h2>
        </div>
        <p
          style={{
            fontSize: "13px",
            color: "#1e293b",
            marginBottom: "14px",
          }}
        >
          Rincian poin Kognitif (Konsep &amp; Kuis) dan Afektif (Sikap) untuk
          setiap kelas:
        </p>

        {/* Kalau ada raw meetings (>1 pertemuan/minggu), tampilkan per
         * pertemuan supaya tiap skor konsep/kuis/sikap tetap dalam skala
         * 0–100 (tidak terakumulasi jadi angka aneh di tabel ini).
         * Fallback ke weeklyGrades aggregated kalau field meetings belum
         * disediakan oleh API. */}
        <table className={styles.table} style={{ fontSize: "12px" }}>
          <thead>
            <tr>
              <th style={{ width: "90px" }}>Tanggal</th>
              <th>Mata Pelajaran</th>
              <th style={{ textAlign: "center", width: "88px" }}>
                Kognitif
                <br />
                (Konsep)
              </th>
              <th style={{ textAlign: "center", width: "88px" }}>
                Kognitif
                <br />
                (Kuis)
              </th>
              <th style={{ textAlign: "center", width: "88px" }}>
                Afektif
                <br />
                (Sikap)
              </th>
            </tr>
          </thead>
          <tbody>
            {student.meetings && student.meetings.length > 0 ? (
              student.meetings.map((m) => {
                // Hitung berapa banyak pertemuan di minggu ini untuk
                // decide apakah perlu label "Pertemuan N" di kolom minggu.
                const totalInWeek = student.meetings!.filter(
                  (x) => x.week === m.week
                ).length;
                return (
                  <tr key={`${m.week}-${m.meetingIndex}`}>
                    <td>
                      {kbmByWeek.get(m.week)?.date
                        ? fmtDate(kbmByWeek.get(m.week)!.date)
                        : `Minggu ${m.week}`}
                      {totalInWeek > 1 ? (
                        <>
                          <br />
                          <span
                            style={{
                              fontSize: "10px",
                              color: "#1e293b",
                              fontWeight: 600,
                            }}
                          >
                            Pertemuan {m.meetingIndex}
                          </span>
                        </>
                      ) : null}
                    </td>
                    <td>
                      {kbmByWeek.get(m.week)?.topic ||
                        m.title ||
                        `Pertemuan ke-${m.week}`}
                    </td>
                    <td
                      style={{
                        textAlign: "center",
                        fontWeight: 700,
                        color: "#0369a1",
                      }}
                    >
                      {m.scoreConcept}
                    </td>
                    <td
                      style={{
                        textAlign: "center",
                        fontWeight: 700,
                        color: "#991b1b",
                      }}
                    >
                      {m.scoreQuiz}
                    </td>
                    <td
                      style={{
                        textAlign: "center",
                        fontWeight: 700,
                        color: "#166534",
                      }}
                    >
                      {m.scoreAttitude}
                    </td>
                  </tr>
                );
              })
            ) : (
              weeks.map((w) => {
                const wg = student.weeklyGrades[w];
                if (!wg) return null;
                return (
                  <tr key={w}>
                    <td>
                      {kbmByWeek.get(w)?.date
                        ? fmtDate(kbmByWeek.get(w)!.date)
                        : `Minggu ${w}`}
                    </td>
                    <td>
                      {kbmByWeek.get(w)?.topic ||
                        wg.title ||
                        `Pertemuan ke-${w}`}
                    </td>
                    <td
                      style={{
                        textAlign: "center",
                        fontWeight: 700,
                        color: "#0369a1",
                      }}
                    >
                      {wg.scoreConcept}
                    </td>
                    <td
                      style={{
                        textAlign: "center",
                        fontWeight: 700,
                        color: "#991b1b",
                      }}
                    >
                      {wg.scoreQuiz}
                    </td>
                    <td
                      style={{
                        textAlign: "center",
                        fontWeight: 700,
                        color: "#166534",
                      }}
                    >
                      {wg.scoreAttitude}
                    </td>
                  </tr>
                );
              })
            )}
            {(!student.meetings || student.meetings.length === 0) &&
              weeklyEntries === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    style={{
                      textAlign: "center",
                      padding: "30px",
                      color: "#1e293b",
                    }}
                  >
                    Belum ada data penilaian mingguan.
                  </td>
                </tr>
              )}
          </tbody>
        </table>

        <div className={styles.footerCaption}>
          <p
            style={{
              fontSize: "15px",
              fontWeight: 700,
              color: "#2563eb",
            }}
          >
            &ldquo;Setiap Anak Hebat! Setiap Anak Berbakat!&rdquo; ✨
          </p>
          <p
            style={{
              fontSize: "12px",
              color: "#1e293b",
              marginTop: "4px",
            }}
          >
            Gema Simpul Berdaya — @komunitasgsb
          </p>
        </div>
      </div>

      {student.faseConfig?.uasBInggris && (
        <UasRubricPage
          title="Rubrik UAS Bahasa Inggris"
          components={student.penilaian?.uasBahasaInggris ?? []}
        />
      )}
    </div>
  );
}
