import { meetingRequiresGrades } from "@/lib/schedule";
import { toWibDateKey } from "@/lib/scheduleSync";
import type { FaseConfig } from "@/lib/reportDefaults";
import { formatSubjectLabel } from "@/utils/formatters";

export type AnomalyType =
  | "DUPLICATE_ATTENDANCE_WEEK"
  | "MISMATCHED_ATTENDANCE_DATE"
  | "MISSING_UAS"
  | "HADIR_ZERO_GRADE"
  | "ABSENT_WITH_GRADE"
  | "ZERO_GRADE_NON_KBM";

export type AnomalySeverity = "HIGH" | "MEDIUM" | "LOW";

export interface HealthCheckAnomaly {
  id: string;
  type: AnomalyType;
  severity: AnomalySeverity;
  studentId: string;
  studentCode: string;
  studentName: string;
  region: string;
  fase: string;
  week?: number;
  subject?: string;
  detail: string;
}

export interface HealthCheckSummary {
  semester: string;
  checkedStudents: number;
  totalAnomalies: number;
  bySeverity: Record<AnomalySeverity, number>;
  byType: Record<AnomalyType, number>;
  anomalies: HealthCheckAnomaly[];
}

export interface HealthCheckStudentInput {
  _id: { toString(): string } | string;
  studentCode?: string;
  name: string;
  region?: string;
  fase?: string;
}

export interface HealthCheckAttendanceInput {
  studentId: { toString(): string } | string;
  scheduleId?: { toString(): string } | string | null;
  week: number;
  date: Date | string;
  status: string;
  notes?: string;
}

export interface HealthCheckGradeInput {
  studentId: { toString(): string } | string;
  type: "TUGAS" | "UAS";
  week?: number | null;
  subject?: string | null;
  score?: number;
  scoreConcept?: number;
  scoreQuiz?: number;
  scoreAttitude?: number;
}

export interface HealthCheckScheduleInput {
  _id: { toString(): string } | string;
  region?: string;
  fase?: string;
  kbmDates?: Array<{
    week: number;
    date: Date | string;
    meetingType?: string;
    requiresGrades?: boolean;
    topic?: string;
  }>;
}

const SEVERITY_RANK: Record<AnomalySeverity, number> = {
  HIGH: 0,
  MEDIUM: 1,
  LOW: 2,
};

function fmtDateId(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function findFaseConfig(
  faseConfig: Record<string, FaseConfig>,
  faseStr?: string
): FaseConfig | null {
  if (!faseStr) return null;
  const target = faseStr.trim().toUpperCase();
  if (faseConfig[target]) return faseConfig[target];
  const entry = Object.entries(faseConfig).find(
    ([k]) => k.trim().toUpperCase() === target
  );
  return entry?.[1] ?? null;
}

/**
 * Analisis anomali data rapor untuk satu semester (pure function — mudah diuji).
 */
export function analyzeReportAnomalies(params: {
  semester: string;
  students: HealthCheckStudentInput[];
  attendances: HealthCheckAttendanceInput[];
  grades: HealthCheckGradeInput[];
  schedules: HealthCheckScheduleInput[];
  faseConfig: Record<string, FaseConfig>;
}): HealthCheckSummary {
  const { semester, students, attendances, grades, schedules, faseConfig } = params;

  const schedMap = new Map<string, HealthCheckScheduleInput>();
  for (const sc of schedules) {
    const key = `${(sc.region || "").trim().toLowerCase()}|${(sc.fase || "").trim().toLowerCase()}`;
    schedMap.set(key, sc);
  }

  const attByStudent = new Map<string, HealthCheckAttendanceInput[]>();
  for (const a of attendances) {
    const sid = String(a.studentId);
    const list = attByStudent.get(sid) ?? [];
    list.push(a);
    attByStudent.set(sid, list);
  }

  const gradesByStudent = new Map<string, HealthCheckGradeInput[]>();
  for (const g of grades) {
    const sid = String(g.studentId);
    const list = gradesByStudent.get(sid) ?? [];
    list.push(g);
    gradesByStudent.set(sid, list);
  }

  const anomalies: HealthCheckAnomaly[] = [];

  for (const s of students) {
    const sid = String(s._id);
    const region = s.region || "";
    const fase = s.fase || "";
    const studentCode = s.studentCode || "-";
    const sched = schedMap.get(`${region.trim().toLowerCase()}|${fase.trim().toLowerCase()}`);

    const kbmByWeek = new Map<
      number,
      { dateKey: string; meetingType?: string; requiresGrades?: boolean; topic?: string }
    >();
    for (const kd of sched?.kbmDates ?? []) {
      kbmByWeek.set(kd.week, {
        dateKey: toWibDateKey(kd.date),
        meetingType: kd.meetingType,
        requiresGrades: kd.requiresGrades,
        topic: kd.topic,
      });
    }

    const sAtts = attByStudent.get(sid) ?? [];
    const sGrades = gradesByStudent.get(sid) ?? [];

    // 1 & 2. Cek duplikat absensi per pekan & tanggal tidak sesuai jadwal
    const attByWeek = new Map<number, HealthCheckAttendanceInput[]>();
    for (const a of sAtts) {
      const list = attByWeek.get(a.week) ?? [];
      list.push(a);
      attByWeek.set(a.week, list);
    }

    for (const [week, list] of attByWeek.entries()) {
      const expected = kbmByWeek.get(week);
      if (list.length > 1) {
        const summary = [...list]
          .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
          .map((a) => `${fmtDateId(toWibDateKey(a.date))} (${a.status})`)
          .join(" & ");
        anomalies.push({
          id: `${sid}:dup-att:w${week}`,
          type: "DUPLICATE_ATTENDANCE_WEEK",
          severity: "HIGH",
          studentId: sid,
          studentCode,
          studentName: s.name,
          region,
          fase,
          week,
          detail: `Pekan ${week} punya ${list.length} presensi: ${summary}${expected ? ` (jadwal: ${fmtDateId(expected.dateKey)})` : ""}`,
        });
      } else if (list.length === 1 && expected) {
        const a = list[0];
        const actualKey = toWibDateKey(a.date);
        const differentSchedule =
          sched && a.scheduleId && String(a.scheduleId) !== String(sched._id);
        if (actualKey !== expected.dateKey || differentSchedule) {
          anomalies.push({
            id: `${sid}:mismatch-att:w${week}`,
            type: "MISMATCHED_ATTENDANCE_DATE",
            severity: "HIGH",
            studentId: sid,
            studentCode,
            studentName: s.name,
            region,
            fase,
            week,
            detail: `Pekan ${week} tercatat ${fmtDateId(actualKey)} (${a.status}${a.notes ? ` · ${a.notes}` : ""}), sedangkan jadwal kelas ${fmtDateId(expected.dateKey)}`,
          });
        }
      }
    }

    // 3. Cek kelengkapan mapel UAS sesuai faseConfig
    const fc = findFaseConfig(faseConfig, fase);
    if (fc) {
      const expectedSubjects: Array<{ subject: string; label: string }> = [
        ...(fc.uasKognitif ?? []).map((c) => ({ subject: c.subject, label: c.label || c.subject })),
        ...(fc.uasAfektif ?? []).map((c) => ({ subject: c.subject, label: c.label || c.subject })),
        ...(fc.uasBInggris ? [{ subject: "BING", label: "B.Inggris" }] : []),
      ];
      const uasSubjects = new Set(
        sGrades
          .filter((g) => g.type === "UAS" && g.subject)
          .map((g) => String(g.subject).trim().toUpperCase())
      );
      const missing = expectedSubjects.filter(
        (es) => !uasSubjects.has(es.subject.trim().toUpperCase())
      );
      if (missing.length > 0) {
        const labels = missing.map((m) => formatSubjectLabel(m.label)).join(", ");
        anomalies.push({
          id: `${sid}:missing-uas`,
          type: "MISSING_UAS",
          severity: "HIGH",
          studentId: sid,
          studentCode,
          studentName: s.name,
          region,
          fase,
          subject: missing.map((m) => m.subject).join(","),
          detail: `Kurang ${missing.length}/${expectedSubjects.length} mapel UAS: ${labels}`,
        });
      }
    }

    // 4, 5, 6. Cek konsistensi nilai TUGAS vs jadwal & presensi
    for (const g of sGrades) {
      if (g.type !== "TUGAS" || typeof g.week !== "number") continue;
      const kd = kbmByWeek.get(g.week);
      const sum3 =
        (g.scoreConcept || 0) + (g.scoreQuiz || 0) + (g.scoreAttitude || 0);
      const total = Math.max(sum3, g.score || 0);
      const requiresGrades = kd ? meetingRequiresGrades(kd) : true;

      if (!requiresGrades && total === 0) {
        anomalies.push({
          id: `${sid}:zero-nonkbm:w${g.week}`,
          type: "ZERO_GRADE_NON_KBM",
          severity: "MEDIUM",
          studentId: sid,
          studentCode,
          studentName: s.name,
          region,
          fase,
          week: g.week,
          detail: `Ada nilai KBM 0/0/0 di Pekan ${g.week} yang bertipe ${kd?.meetingType || "non-KBM"}${kd?.topic ? ` (${kd.topic})` : ""}`,
        });
        continue;
      }

      if (!requiresGrades) continue;

      const weekAtts = attByWeek.get(g.week) ?? [];
      // Jika ada >1 absensi di pekan yang sama (mis. FASE PELITA W1), pilih yang cocok dengan tanggal jadwal
      const matchedAtt =
        (kd ? weekAtts.find((a) => toWibDateKey(a.date) === kd.dateKey) : undefined) ??
        weekAtts[0];
      if (!matchedAtt) continue;

      const status = (matchedAtt.status || "").toUpperCase();
      if (status === "HADIR" && total === 0) {
        anomalies.push({
          id: `${sid}:hadir-zero:w${g.week}`,
          type: "HADIR_ZERO_GRADE",
          severity: "MEDIUM",
          studentId: sid,
          studentCode,
          studentName: s.name,
          region,
          fase,
          week: g.week,
          detail: `Pekan ${g.week} berstatus HADIR tapi nilai Konsep/Kuis/Sikap = 0/0/0`,
        });
      } else if (["ALFA", "IZIN", "SAKIT"].includes(status) && total > 0) {
        anomalies.push({
          id: `${sid}:absent-grade:w${g.week}`,
          type: "ABSENT_WITH_GRADE",
          severity: "LOW",
          studentId: sid,
          studentCode,
          studentName: s.name,
          region,
          fase,
          week: g.week,
          detail: `Pekan ${g.week} berstatus ${status} tapi memiliki nilai KBM ${Math.round(total)} poin (${g.scoreConcept || 0}/${g.scoreQuiz || 0}/${g.scoreAttitude || 0})`,
        });
      }
    }
  }

  anomalies.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const regDiff = a.region.localeCompare(b.region, "id-ID");
    if (regDiff !== 0) return regDiff;
    const faseDiff = a.fase.localeCompare(b.fase, "id-ID");
    if (faseDiff !== 0) return faseDiff;
    const nameDiff = a.studentName.localeCompare(b.studentName, "id-ID");
    if (nameDiff !== 0) return nameDiff;
    return (a.week ?? 0) - (b.week ?? 0);
  });

  const bySeverity: Record<AnomalySeverity, number> = { HIGH: 0, MEDIUM: 0, LOW: 0 };
  const byType: Record<AnomalyType, number> = {
    DUPLICATE_ATTENDANCE_WEEK: 0,
    MISMATCHED_ATTENDANCE_DATE: 0,
    MISSING_UAS: 0,
    HADIR_ZERO_GRADE: 0,
    ABSENT_WITH_GRADE: 0,
    ZERO_GRADE_NON_KBM: 0,
  };

  for (const a of anomalies) {
    bySeverity[a.severity] += 1;
    byType[a.type] += 1;
  }

  return {
    semester,
    checkedStudents: students.length,
    totalAnomalies: anomalies.length,
    bySeverity,
    byType,
    anomalies,
  };
}
