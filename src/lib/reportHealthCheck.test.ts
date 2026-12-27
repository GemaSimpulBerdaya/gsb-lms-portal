import { describe, expect, it } from "bun:test";
import { analyzeReportAnomalies } from "./reportHealthCheck";
import { DEFAULT_FASE_CONFIG } from "./reportDefaults";

describe("analyzeReportAnomalies", () => {
  const baseSchedule = {
    _id: "sched-dpk-d",
    region: "Offline Depok",
    fase: "FASE D",
    kbmDates: [
      { week: 1, date: "2026-08-16T00:00:00.000Z", meetingType: "OTHER", topic: "Orientasi" },
      { week: 2, date: "2026-09-06T00:00:00.000Z", meetingType: "KBM", topic: "Numerasi" },
      { week: 3, date: "2026-09-13T00:00:00.000Z", meetingType: "LIBUR", topic: "Libur" },
    ],
  };

  it("detects duplicate attendance, mismatched date, missing UAS, hadir-zero, absent-with-grade, and zero-non-kbm", () => {
    const fc = DEFAULT_FASE_CONFIG["FASE D"];
    const allExpected = [
      ...fc.uasKognitif.map((c) => c.subject),
      ...fc.uasAfektif.map((c) => c.subject),
      ...(fc.uasBInggris ? ["BING"] : []),
    ];

    const summary = analyzeReportAnomalies({
      semester: "2026-2",
      students: [
        { _id: "s1", studentCode: "S-DPK-001", name: "Ani", region: "Offline Depok", fase: "FASE D" },
        { _id: "s2", studentCode: "S-DPK-002", name: "Budi", region: "Offline Depok", fase: "FASE D" },
      ],
      schedules: [baseSchedule],
      faseConfig: DEFAULT_FASE_CONFIG,
      attendances: [
        // s1: duplicate W1 + HADIR W2
        { studentId: "s1", scheduleId: "sched-dpk-d", week: 1, date: "2026-08-16T00:00:00.000Z", status: "HADIR" },
        { studentId: "s1", scheduleId: "sched-onl-d", week: 1, date: "2026-08-23T00:00:00.000Z", status: "ALFA" },
        { studentId: "s1", scheduleId: "sched-dpk-d", week: 2, date: "2026-09-06T00:00:00.000Z", status: "HADIR" },
        // s2: mismatched single W1 + ALFA W2
        { studentId: "s2", scheduleId: "sched-onl-d", week: 1, date: "2026-08-23T00:00:00.000Z", status: "ALFA" },
        { studentId: "s2", scheduleId: "sched-dpk-d", week: 2, date: "2026-09-06T00:00:00.000Z", status: "ALFA" },
      ],
      grades: [
        // s1: HADIR W2 with 0/0/0 + zero on LIBUR W3 + missing BING
        { studentId: "s1", type: "TUGAS", week: 2, score: 0, scoreConcept: 0, scoreQuiz: 0, scoreAttitude: 0 },
        { studentId: "s1", type: "TUGAS", week: 3, score: 0, scoreConcept: 0, scoreQuiz: 0, scoreAttitude: 0 },
        ...allExpected
          .filter((sub) => sub !== "BING")
          .map((subject) => ({ studentId: "s1", type: "UAS" as const, subject, score: 50 })),
        // s2: ALFA W2 with score 240 + complete UAS
        { studentId: "s2", type: "TUGAS", week: 2, score: 240, scoreConcept: 80, scoreQuiz: 80, scoreAttitude: 80 },
        ...allExpected.map((subject) => ({ studentId: "s2", type: "UAS" as const, subject, score: 50 })),
      ],
    });

    expect(summary.byType.DUPLICATE_ATTENDANCE_WEEK).toBe(1);
    expect(summary.byType.MISMATCHED_ATTENDANCE_DATE).toBe(1);
    expect(summary.byType.MISSING_UAS).toBe(1);
    expect(summary.byType.HADIR_ZERO_GRADE).toBe(1);
    expect(summary.byType.ABSENT_WITH_GRADE).toBe(1);
    expect(summary.byType.ZERO_GRADE_NON_KBM).toBe(1);
    expect(summary.totalAnomalies).toBe(6);
  });

  it("matches the schedule-date attendance when checking HADIR_ZERO_GRADE on duplicate week (FASE PELITA W1)", () => {
    const fc = DEFAULT_FASE_CONFIG["FASE PELITA"];
    const allExpected = [
      ...fc.uasKognitif.map((c) => c.subject),
      ...fc.uasAfektif.map((c) => c.subject),
    ];

    const summary = analyzeReportAnomalies({
      semester: "2026-2",
      students: [
        { _id: "p1", studentCode: "S-DPK-108", name: "Abdillah", region: "Offline Depok", fase: "FASE PELITA" },
      ],
      schedules: [
        {
          _id: "sched-pelita",
          region: "Offline Depok",
          fase: "FASE PELITA",
          kbmDates: [{ week: 1, date: "2026-09-06T00:00:00.000Z", meetingType: "KBM" }],
        },
      ],
      faseConfig: DEFAULT_FASE_CONFIG,
      attendances: [
        // Orientasi 16 Agt HADIR + KBM 6 Sep ALFA -> should NOT trigger HADIR_ZERO_GRADE!
        { studentId: "p1", scheduleId: "sched-pelita", week: 1, date: "2026-08-16T00:00:00.000Z", status: "HADIR" },
        { studentId: "p1", scheduleId: "sched-pelita", week: 1, date: "2026-09-06T00:00:00.000Z", status: "ALFA" },
      ],
      grades: [
        { studentId: "p1", type: "TUGAS", week: 1, score: 0, scoreConcept: 0, scoreQuiz: 0, scoreAttitude: 0 },
        ...allExpected.map((subject) => ({ studentId: "p1", type: "UAS" as const, subject, score: 50 })),
      ],
    });

    expect(summary.byType.HADIR_ZERO_GRADE).toBe(0);
    expect(summary.byType.DUPLICATE_ATTENDANCE_WEEK).toBe(1);
  });
});
