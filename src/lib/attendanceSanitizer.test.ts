import { describe, expect, it } from "bun:test";
import { sanitizeStudentAttendances } from "./attendanceSanitizer";

describe("sanitizeStudentAttendances", () => {
  const schedule = {
    _id: "sched-ssp-b",
    kbmDates: [
      { week: 1, date: "2026-08-09T00:00:00.000Z" },
      { week: 2, date: "2026-09-06T00:00:00.000Z" },
    ],
  };

  it("drops leftover ALFA attendance from another schedule (Sabrina/Shifa/Mutiara case)", () => {
    const result = sanitizeStudentAttendances(
      [
        { week: 1, date: "2026-08-09T00:00:00.000Z", status: "HADIR", scheduleId: "sched-ssp-b" },
        { week: 1, date: "2026-08-23T00:00:00.000Z", status: "ALFA", scheduleId: "sched-onl-b" },
      ],
      schedule
    );
    expect(result).toHaveLength(1);
    expect(result[0].status).toBe("HADIR");
    expect(result[0].date).toBe("2026-08-09T00:00:00.000Z");
  });

  it("drops lone leftover ALFA from old schedule even without a new-schedule W1 record", () => {
    const result = sanitizeStudentAttendances(
      [
        { week: 1, date: "2026-08-23T00:00:00.000Z", status: "ALFA", scheduleId: "sched-onl-c" },
        { week: 2, date: "2026-09-06T00:00:00.000Z", status: "HADIR", scheduleId: "sched-ssp-b" },
      ],
      schedule
    );
    expect(result).toHaveLength(1);
    expect(result[0].week).toBe(2);
  });

  it("preserves real HADIR from old schedule when student transferred mid-semester without overlap", () => {
    const result = sanitizeStudentAttendances(
      [
        { week: 1, date: "2026-08-09T00:00:00.000Z", status: "HADIR", scheduleId: "sched-old" },
        { week: 2, date: "2026-09-06T00:00:00.000Z", status: "HADIR", scheduleId: "sched-ssp-b" },
      ],
      schedule
    );
    expect(result).toHaveLength(2);
  });

  it("drops stale ASINKRONUS duplicate on old date when official schedule date exists", () => {
    const result = sanitizeStudentAttendances(
      [
        { week: 2, date: "2026-08-23T00:00:00.000Z", status: "ASINKRONUS", scheduleId: "sched-ssp-b" },
        { week: 2, date: "2026-09-06T00:00:00.000Z", status: "HADIR", scheduleId: "sched-ssp-b" },
      ],
      schedule
    );
    expect(result).toHaveLength(1);
    expect(result[0].status).toBe("HADIR");
    expect(result[0].date).toBe("2026-09-06T00:00:00.000Z");
  });

  it("keeps distinct real HADIR meetings sharing week 1 (FASE PELITA Orientasi + KBM) sorted by date", () => {
    const pelitaSched = {
      _id: "sched-pelita",
      kbmDates: [{ week: 1, date: "2026-09-06T00:00:00.000Z" }],
    };
    const result = sanitizeStudentAttendances(
      [
        { week: 1, date: "2026-09-06T00:00:00.000Z", status: "HADIR", scheduleId: "sched-pelita" },
        { week: 1, date: "2026-08-16T00:00:00.000Z", status: "HADIR", scheduleId: "sched-pelita" },
      ],
      pelitaSched
    );
    expect(result).toHaveLength(2);
    expect(result[0].date).toBe("2026-08-16T00:00:00.000Z");
    expect(result[1].date).toBe("2026-09-06T00:00:00.000Z");
  });
});
