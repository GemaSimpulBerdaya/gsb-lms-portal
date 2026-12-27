/**
 * Agregator rapor — fungsi murni yang menggabungkan data siswa/nilai/
 * presensi/jadwal/settings menjadi payload rapor siap cetak
 * (`ReportPayload[]`).
 *
 * Dipakai oleh:
 *  - `GET /api/admin/grades` — return list raport.
 *  - `GET /api/admin/grades/pdf` — render PDF untuk 1 siswa.
 *
 * Tidak ada dependency ke Next.js supaya mudah diuji dan dipakai ulang.
 */

import Student, { IStudent, PORTAL_STUDENT_FILTER } from "@/models/Student";
import { NilaiOffline } from "@/models/NilaiOffline";
import { Attendance } from "@/models/Attendance";
import { Schedule } from "@/models/Schedule";
import { Settings } from "@/models/Settings";
import StudentPortfolio, { IStudentPortfolio } from "@/models/StudentPortfolio";
import { getPortfolioExternalLink, getPortfolioPdfs, getPortfolioPhotos } from "@/lib/portfolioMedia";
import { isHolidayMeeting } from "@/lib/schedule";
import { sanitizeStudentAttendances } from "@/lib/attendanceSanitizer";
import { Report } from "@/models/Report";
import { MateriAjar } from "@/models/MateriAjar";
import type { Types } from "mongoose";
import { escapeRegex } from "@/lib/regex";
import {
  DEFAULT_FASE_CONFIG,
  DEFAULT_REPORT_RUBRIC,
  derivePredikat,
  type FaseConfig,
  type ReportRubric,
  type UasComponent as FaseComponent,
} from "@/lib/reportDefaults";
import type {
  ReportPayload,
  UasComponent,
  WeeklyGrade,
  Meeting,
  AttendanceDay,
  PortfolioItem,
  DocumentationItem,
} from "@/lib/pdf/reportTypes";

/**
 * Local interfaces for lean() results
 */
interface INilaiOffline {
  _id: Types.ObjectId | string;
  studentId: Types.ObjectId | string;
  type: "TUGAS" | "UAS";
  week?: number | null;
  score: number;
  scoreConcept?: number;
  scoreQuiz?: number;
  scoreAttitude?: number;
  title?: string;
  subject?: string | null;

  maxScore?: number | null;
  rubricItems?: Array<{ criterion: string; score: number; maxScore: number }>;
  notes?: string;
  semester: string;
}

interface IAttendance {
  _id: Types.ObjectId | string;
  studentId: Types.ObjectId | string;
  scheduleId?: Types.ObjectId | string;
  week: number;
  semester: string;
  date: Date;
  status: "HADIR" | "IZIN" | "SAKIT" | "ALFA" | "ASINKRONUS";
  notes?: string;
}

interface ISchedule {
  _id: Types.ObjectId | string;
  region: string;
  fase: string;
  semester: string;
  kbmDates: Array<{
    week: number;
    date: Date;
    meetingType?: string;
    topic?: string;
    materialLink?: string;
    documentationLink?: string;
  }>;
}

interface IReport {
  _id: Types.ObjectId | string;
  region?: string;
  fase?: string;
  title: string;
  description: string;
  date: Date;
  photoUrl?: string;
  photoUrls?: string[];
  location?: string;
  semester?: string;
}

interface IMateriAjar {
  fase?: string;
  subject?: string;
  month?: number | null;
  fileUrl: string;
  semester: string;
}

export type AggregateFilter = {
  semester: string;
  region?: string | null;
  fase?: string | null;
  /** Backward-compat query lama dari endpoint/admin UI. */
  level?: string | null;
  /** Batasi ke satu siswa (dipakai endpoint PDF). */
  studentId?: string | null;
};

export async function aggregateReports(
  filter: AggregateFilter
): Promise<ReportPayload[]> {
  const { semester, region, studentId } = filter;
  const faseFilter = filter.fase ?? filter.level;

  // Rubric & fase config
  const [faseConfigDoc, reportRubricDoc] = await Promise.all([
    Settings.findOne({ key: "faseConfig" }).lean<{ value: Record<string, FaseConfig> }>(),
    Settings.findOne({ key: "reportRubric" }).lean<{ value: ReportRubric }>(),
  ]);
  const faseConfig: Record<string, FaseConfig> =
    faseConfigDoc?.value ?? DEFAULT_FASE_CONFIG;
  const reportRubric: ReportRubric =
    reportRubricDoc?.value ?? DEFAULT_REPORT_RUBRIC;

  // Filter siswa
  const studentFilter: Record<string, unknown> = { ...PORTAL_STUDENT_FILTER };
  if (studentId) {
    studentFilter._id = studentId;
  } else {
    if (region && region !== "ALL") {
      studentFilter.region = { $regex: new RegExp(`^${escapeRegex(region.trim())}$`, "i") };
    }
    if (faseFilter && faseFilter !== "ALL") {
      studentFilter.fase = { $regex: new RegExp(`^${escapeRegex(faseFilter.trim())}$`, "i") };
    }
  }

  const students = await Student.find(studentFilter).sort({ name: 1 }).lean<IStudent[]>();
  const studentIds = students.map((s) => s._id);

  const [grades, attendance, schedules, portfolio, reports, materiAjar] = await Promise.all([
    NilaiOffline.find({ studentId: { $in: studentIds }, semester }).lean<INilaiOffline[]>(),
    Attendance.find({ studentId: { $in: studentIds }, semester }).lean<IAttendance[]>(),
    Schedule.find({ semester }).lean<ISchedule[]>(),
    StudentPortfolio.find({ studentId: { $in: studentIds }, semester })
      .sort({ week: 1, date: 1, createdAt: 1 })
      .lean<IStudentPortfolio[]>(),
    // Dokumentasi KBM (foto kelas) — scope per region+fase+semester.
    // Filter di JS karena field optional & casing bisa beda di legacy data.
    Report.find({ semester }).sort({ date: 1, createdAt: 1 }).lean<IReport[]>(),
    MateriAjar.find({ semester }).lean<IMateriAjar[]>(),
  ]);

  const scheduleMap = new Map<string, ISchedule>();
  for (const s of schedules) {
    scheduleMap.set(
      `${(s.region || "").toLowerCase()}|${(s.fase || "").toLowerCase()}`,
      s
    );
  }

  // Lookup link materi dari MateriAjar (file PPT/PDF per fase+bulan+topik).
  // `kbmDates[].materialLink` di jadwal sering kosong — derive dari materi_ajar
  // supaya kolom "Link Materi" rapor keisi tanpa isi data manual per jadwal.
  // ponytail: dimensi learningLocation di-skip (cocokkan fase+bulan+topik saja);
  // tambah kalau dua lokasi pakai label topik yang sama tapi file berbeda.
  const normTopic = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const materiList = materiAjar
    .map((m) => ({
      fase: (m.fase || "").trim().toLowerCase(),
      month: m.month ?? 0,
      subject: normTopic(m.subject || ""),
      fileUrl: m.fileUrl,
    }))
    .filter((m) => m.fase && m.subject && m.fileUrl);

  const findMaterialFile = (
    fase: string,
    month: number,
    topic: string
  ): string | undefined => {
    const f = (fase || "").trim().toLowerCase();
    const t = normTopic(topic || "");
    if (!f || !month || !t) return undefined;
    for (const m of materiList) {
      if (m.fase !== f || m.month !== month) continue;
      if (t.startsWith(m.subject) || m.subject.startsWith(t)) return m.fileUrl;
    }
    return undefined;
  };

  const findFaseConfig = (faseStr: string): FaseConfig | null => {
    if (!faseStr) return null;
    const target = faseStr.trim().toUpperCase();
    const direct = faseConfig[target];
    if (direct) return direct;
    const found = Object.entries(faseConfig).find(
      ([k]) => k.trim().toUpperCase() === target
    );
    return found?.[1] ?? null;
  };

  return students.map((student): ReportPayload => {
    const schedKey = `${(student.region || "").toLowerCase()}|${(student.fase || "").toLowerCase()}`;
    const sched = scheduleMap.get(schedKey);

    const studentGrades = grades.filter(
      (g) => g.studentId.toString() === student._id.toString()
    );
    const studentAttendance = sanitizeStudentAttendances(
      attendance.filter((a) => a.studentId.toString() === student._id.toString()),
      sched
    );

    const studentPortfolio: PortfolioItem[] = portfolio
      .filter((p) => p.studentId.toString() === student._id.toString())
      .flatMap<PortfolioItem>((p) => {
        const photos = getPortfolioPhotos(p);
        const pdfs = getPortfolioPdfs(p);
        const externalLink = getPortfolioExternalLink(p) || undefined;
        const baseMeta = {
          title: p.title,
          description: p.description || undefined,
          externalLink,
          week: typeof p.week === "number" ? p.week : undefined,
          date: p.date instanceof Date ? p.date : undefined,
        };

        if (photos.length > 0) {
          return photos.map((photoUrl, index) => ({
            _id: `${String(p._id)}-${index}`,
            ...baseMeta,
            fileUrl: externalLink || pdfs[0] || photoUrl,
            fileUrls: photos,
            pdfUrls: index === 0 ? pdfs : [],
            thumbnailUrl: photoUrl,
            isPdf: false,
          }));
        }

        if (pdfs.length > 0) {
          return pdfs.map((pdfUrl, index) => ({
            _id: `${String(p._id)}-pdf-${index}`,
            ...baseMeta,
            title: pdfs.length > 1 ? `${p.title} (PDF ${index + 1})` : p.title,
            fileUrl: pdfUrl,
            fileUrls: [],
            pdfUrls: [pdfUrl],
            thumbnailUrl: undefined,
            isPdf: true,
          }));
        }

        const href = externalLink || p.fileUrl;
        if (!href) return [];
        return [
          {
            _id: `${String(p._id)}-0`,
            ...baseMeta,
            fileUrl: href,
            fileUrls: [],
            pdfUrls: [],
            thumbnailUrl: undefined,
            isPdf: false,
          },
        ];
      });

    // Dokumentasi KBM untuk kelas siswa ini (region+fase match, case-insensitive).
    // Setiap report bisa punya 1+ foto — kita "explode" jadi 1 entri per foto
    // supaya semua foto kepakai di lampiran rapor.
    const studentRegion = (student.region || "").trim().toLowerCase();
    const studentFase = (student.fase || "").trim().toLowerCase();
    const studentDocs: DocumentationItem[] = (reports)
      .filter((r) => {
        if (!r.region || !r.fase) return false;
        return (
          r.region.trim().toLowerCase() === studentRegion &&
          r.fase.trim().toLowerCase() === studentFase
        );
      })
      .flatMap((r) => {
        // Kompatibel: photoUrls (array) primary, photoUrl (legacy) fallback.
        // Report tanpa foto: skip dari lampiran rapor (gak banyak guna di sana).
        const photos: string[] = Array.isArray(r.photoUrls) && r.photoUrls.length > 0
          ? r.photoUrls.filter(Boolean) as string[]
          : (r.photoUrl ? [r.photoUrl] : []);
        if (photos.length === 0) return [];
        return photos.map((photo, idx) => ({
          _id: photos.length > 1 ? `${String(r._id)}_${idx}` : String(r._id),
          title: photos.length > 1 ? `${r.title} (${idx + 1}/${photos.length})` : r.title,
          description: r.description || undefined,
          date: r.date,
          photoUrl: photo,
          location: r.location || undefined,
        }));
      });

    const fase = findFaseConfig(student.fase || "");

    const subjectBucket = new Map<
      string,
      { bucket: "KOGNITIF" | "AFEKTIF"; label: string; maxScoreCfg: number }
    >();
    if (fase) {
      fase.uasKognitif.forEach((c: FaseComponent) =>
        subjectBucket.set(c.subject, {
          bucket: "KOGNITIF",
          label: c.label,
          maxScoreCfg: c.maxScore,
        })
      );
      fase.uasAfektif.forEach((c: FaseComponent) =>
        subjectBucket.set(c.subject, {
          bucket: "AFEKTIF",
          label: c.label,
          maxScoreCfg: c.maxScore,
        })
      );
    }

    const holidayWeeks = new Set(
      (sched?.kbmDates || []).filter(isHolidayMeeting).map((k) => k.week)
    );
    const asinkronusWeeks = new Set(
      studentAttendance
        .filter((a) => a.status === "ASINKRONUS" && typeof a.week === "number")
        .map((a) => a.week)
    );

    const weeklyGradesMap: Record<number, WeeklyGrade> = {};
    const weeklyCountMap: Record<number, number> = {};
    // Raw list semua pertemuan TUGAS tanpa merge — dipakai di lampiran rapor
    // supaya tiap pertemuan tampil sebagai baris terpisah (lebih jelas
    // ketimbang menjumlahkan konsep/kuis/sikap dua pertemuan jadi satu angka).
    const meetings: Meeting[] = [];
    let tugasCount = 0;

    const uasLiterasiKognitif: UasComponent[] = [];
    const uasLiterasiAfektif: UasComponent[] = [];
    const uasBahasaInggris: UasComponent[] = [];

    for (const g of studentGrades) {
      const titleUpper = (g.title || "").toUpperCase();
      if (g.type === "TUGAS" && g.week) {
        const isAllZero =
          (g.scoreConcept || 0) === 0 &&
          (g.scoreQuiz || 0) === 0 &&
          (g.scoreAttitude || 0) === 0 &&
          (g.score || 0) === 0;
        // Nilai 0/0/0 pada pekan Libur atau siswa berstatus ASINKRONUS
        // tidak ikut menjadi pembagi rata-rata / Capaian (%). Jika ada
        // skor > 0 (mis. tugas asinkronus dikumpulkan), tetap dihitung.
        if (isAllZero && (holidayWeeks.has(g.week) || asinkronusWeeks.has(g.week))) {
          continue;
        }
        const meetingIndex = (weeklyCountMap[g.week] || 0) + 1;
        const meeting: Meeting = {
          week: g.week,
          scoreConcept: g.scoreConcept || 0,
          scoreQuiz: g.scoreQuiz || 0,
          scoreAttitude: g.scoreAttitude || 0,
          score: g.score || 0,
          title: g.title || `KBM #${g.week}`,
          meetingIndex,
        };
        meetings.push(meeting);

        // Akumulasi juga ke weeklyGradesMap (by week) — dipakai untuk
        // attendance day lookup & shape legacy `weeklyGrades` di API.
        // Dengan ini total poin tetap akurat kalau di minggu yang sama
        // ada lebih dari satu pertemuan.
        const existing = weeklyGradesMap[g.week];
        if (existing) {
          existing.scoreConcept += meeting.scoreConcept;
          existing.scoreQuiz += meeting.scoreQuiz;
          existing.scoreAttitude += meeting.scoreAttitude;
          existing.score += meeting.score;
          if (g.title && !existing.title.includes(g.title)) {
            existing.title = `${existing.title} + ${g.title}`;
          }
        } else {
          weeklyGradesMap[g.week] = { ...meeting };
        }
        weeklyCountMap[g.week] = meetingIndex;
        tugasCount += 1;
      } else if (g.type === "UAS") {
        const subject = g.subject || "LAIN";
        const cfg = subjectBucket.get(subject);
        const comp: UasComponent = {
          subject,
          label: cfg?.label || subject,
          title: g.title || "",
          score: g.score,
          maxScore: g.maxScore || cfg?.maxScoreCfg || 100,
          rubricItems: Array.isArray(g.rubricItems)
            ? g.rubricItems.map((r) => ({
                criterion: r.criterion,
                score: Number(r.score) || 0,
                maxScore: Number(r.maxScore) || 0,
              }))
            : [],
          notes: g.notes,
        };
        if (cfg?.bucket === "KOGNITIF") uasLiterasiKognitif.push(comp);
        else if (cfg?.bucket === "AFEKTIF") uasLiterasiAfektif.push(comp);
        else if (subject === "BING" || /BAHASA.?INGGRIS|ENGLISH/i.test(g.title || "")) {
          uasBahasaInggris.push(comp);
        } else if (titleUpper !== "UAS") {
          uasLiterasiKognitif.push(comp);
        }
      }
    }

    const weeklyGrades: WeeklyGrade[] = Object.values(weeklyGradesMap).sort(
      (a, b) => a.week - b.week
    );

    const attendanceSummary = {
      HADIR: studentAttendance.filter((a) => a.status === "HADIR").length,
      IZIN: studentAttendance.filter((a) => a.status === "IZIN").length,
      SAKIT: studentAttendance.filter((a) => a.status === "SAKIT").length,
      ALFA: studentAttendance.filter((a) => a.status === "ALFA").length,
      ASINKRONUS: studentAttendance.filter((a) => a.status === "ASINKRONUS").length,
      total: studentAttendance.length,
    };
    const totalLuring = attendanceSummary.total - attendanceSummary.ASINKRONUS;
    const hadirPct =
      totalLuring > 0 ? Math.round((attendanceSummary.HADIR / totalLuring) * 100) : 0;

    const attendanceDays: AttendanceDay[] = studentAttendance.map((a) => {
      const wk = a.week;
      const wg = wk ? weeklyGradesMap[wk] : null;
      return {
        week: wk,
        date: a.date instanceof Date ? a.date.toISOString() : String(a.date),
        status: a.status,
        notes: a.notes || undefined,
        scoreConcept: wg?.scoreConcept,
        scoreQuiz: wg?.scoreQuiz,
        scoreAttitude: wg?.scoreAttitude,
      };
    });

    const totalKbmConcept = Math.round(
      weeklyGrades.reduce((a, t) => a + t.scoreConcept, 0)
    );
    const totalKbmQuiz = Math.round(
      weeklyGrades.reduce((a, t) => a + t.scoreQuiz, 0)
    );
    const totalKbmAttitude = Math.round(
      weeklyGrades.reduce((a, t) => a + t.scoreAttitude, 0)
    );
    const totalKbm = totalKbmConcept + totalKbmQuiz + totalKbmAttitude;

    const sumScore = (arr: UasComponent[]) =>
      Math.round(arr.reduce((acc, c) => acc + c.score, 0));
    const sumMax = (arr: UasComponent[]) =>
      Math.round(arr.reduce((acc, c) => acc + c.maxScore, 0));

    const kognitifSiswa = sumScore(uasLiterasiKognitif);
    const kognitifMax = sumMax(uasLiterasiKognitif);
    const afektifSiswa = sumScore(uasLiterasiAfektif);
    const afektifMax = sumMax(uasLiterasiAfektif);
    const bingSiswa = sumScore(uasBahasaInggris);
    const bingMax = sumMax(uasBahasaInggris);

    const pertemuanCount = tugasCount;
    const kbmMaxPerComponent = fase?.kbmMaxPerComponent ?? 1400;
    // Total max KBM = jumlah pertemuan × 3 komponen × 100 poin.
    // Kalau belum ada TUGAS sama sekali, fallback ke `kbmMaxPerComponent × 3`
    // dari faseConfig supaya persentase tidak 0/0.
    const totalKbmMax =
      pertemuanCount > 0 ? pertemuanCount * 100 * 3 : kbmMaxPerComponent * 3;
    const totalUasMax = kognitifMax + afektifMax + bingMax;
    const totalPoinMax = totalKbmMax + totalUasMax;
    const totalPoin = totalKbm + kognitifSiswa + afektifSiswa + bingSiswa;
    const pct = totalPoinMax > 0 ? Math.round((totalPoin / totalPoinMax) * 100) : 0;

    const predikat = derivePredikat(pct, reportRubric);
    const narasi = reportRubric.narasi[predikat.code];
    const kehadiranNarasi =
      hadirPct >= reportRubric.kehadiran.target
        ? reportRubric.kehadiran.narasiTinggi
        : reportRubric.kehadiran.narasiRendah;

    const kbmDates = (sched?.kbmDates || []).map((k) => {
      if (k.materialLink) return k;
      const date = k.date instanceof Date ? k.date : new Date(k.date);
      const month = !Number.isNaN(date.getTime()) ? date.getMonth() + 1 : 0;
      const derived = month
        ? findMaterialFile(student.fase || "", month, k.topic || "")
        : undefined;
      return derived ? { ...k, materialLink: derived } : k;
    });

    return {
      _id: String(student._id),
      name: student.name,
      fase: student.fase,
      region: student.region,
      parentName: student.parentName || "",
      profile: {
        gender: student.gender || "",
        birthPlace: student.birthPlace || "",
        birthDate: student.birthDate || null,
        schoolOrigin: student.schoolOrigin || "",
        phone: student.phone || "",
        address: student.address || "",
        studentCode: student.studentCode || "",
        pic: student.pic || "",
      },
      faseConfig: fase
        ? {
            jenjang: fase.jenjang,
            kbmMaxPerComponent: fase.kbmMaxPerComponent,
            uasKognitifSubjects: fase.uasKognitif,
            uasAfektifSubjects: fase.uasAfektif,
            uasBInggris: fase.uasBInggris,
          }
        : null,
      penilaian: {
        kbm: {
          konsep: { siswa: totalKbmConcept, max: totalKbmMax / 3 },
          kuis: { siswa: totalKbmQuiz, max: totalKbmMax / 3 },
          sikap: { siswa: totalKbmAttitude, max: totalKbmMax / 3 },
        },
        uasLiterasi: {
          kognitif: uasLiterasiKognitif,
          afektif: uasLiterasiAfektif,
          kognitifTotal: { siswa: kognitifSiswa, max: kognitifMax },
          afektifTotal: { siswa: afektifSiswa, max: afektifMax },
        },
        uasBahasaInggris,
        uasBahasaInggrisTotal: { siswa: bingSiswa, max: bingMax },
        totalPoin,
        totalPoinMax,
        persentase: pct,
        predikat: {
          code: predikat.code,
          label: predikat.label,
          description: predikat.description,
        },
        narasi: {
          kognitif: narasi.kognitif,
          sikap: narasi.sikap,
          rekomendasiSiswa: narasi.rekomendasiSiswa,
          rekomendasiOrtu: narasi.rekomendasiOrtu,
        },

      },
      weeklyGrades,
      meetings: meetings.sort(
        (a, b) => a.week - b.week || a.meetingIndex - b.meetingIndex
      ),
      kbmDates,
      portfolio: studentPortfolio,
      documentations: studentDocs,
      attendanceSummary,
      attendanceDays,
      kehadiran: {
        totalLuring,
        hadirPct,
        target: reportRubric.kehadiran.target,
        narasi: kehadiranNarasi,
      },
      semester,
    };
  });
}
