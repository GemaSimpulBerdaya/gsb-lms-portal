import { describe, expect, it } from "bun:test";
import { parseUtcDateOnly, planScheduleDiff, toWibDateKey, wibDayRange } from "./scheduleSync";

describe("scheduleSync date helpers", () => {
  it("normalizes YYYY-MM-DD and WIB-midnight dates to UTC midnight of the same calendar day", () => {
    expect(parseUtcDateOnly("2026-08-23")?.toISOString()).toBe("2026-08-23T00:00:00.000Z");
    expect(parseUtcDateOnly("2026-08-22T17:00:00.000Z")?.toISOString()).toBe("2026-08-23T00:00:00.000Z");
    expect(parseUtcDateOnly("invalid")).toBeNull();
  });

  it("computes WIB day range covering both UTC midnight and WIB midnight timestamps", () => {
    const { start, end } = wibDayRange("2026-08-09");
    const utcMidnight = new Date("2026-08-09T00:00:00.000Z");
    const wibMidnight = new Date("2026-08-08T17:00:00.000Z");
    const nextWibMidnight = new Date("2026-08-09T17:00:00.000Z");

    expect(utcMidnight >= start && utcMidnight <= end).toBe(true);
    expect(wibMidnight >= start && wibMidnight <= end).toBe(true);
    expect(nextWibMidnight >= start && nextWibMidnight <= end).toBe(false);
    expect(toWibDateKey(utcMidnight)).toBe("2026-08-09");
    expect(toWibDateKey(wibMidnight)).toBe("2026-08-09");
  });
});

describe("planScheduleDiff", () => {
  it("tracks in-place reschedule without week change", () => {
    const oldMeetings = [
      { week: 1, date: "2026-08-16T00:00:00.000Z" },
      { week: 2, date: "2026-08-23T00:00:00.000Z" },
      { week: 3, date: "2026-09-13T00:00:00.000Z" },
    ];
    const newMeetings = [
      { week: 1, date: "2026-08-16T00:00:00.000Z" },
      { week: 2, date: "2026-09-06T00:00:00.000Z" },
      { week: 3, date: "2026-09-13T00:00:00.000Z" },
    ];

    const diff = planScheduleDiff(oldMeetings, newMeetings);
    expect(diff.removed).toEqual([]);
    expect(diff.moves).toEqual([
      { oldWeek: 2, oldDateKey: "2026-08-23", newWeek: 2, newDateKey: "2026-09-06" },
    ]);
  });

  it("tracks reschedule that crosses another meeting and renumbers weeks", () => {
    const oldMeetings = [
      { week: 1, date: "2026-08-16T00:00:00.000Z" },
      { week: 2, date: "2026-08-23T00:00:00.000Z" },
      { week: 3, date: "2026-09-06T00:00:00.000Z" },
    ];
    // Old W2 (23 Agt) rescheduled to 13 Sep -> after sort, 6 Sep becomes W2 and 13 Sep becomes W3
    const newMeetings = [
      { week: 1, date: "2026-08-16T00:00:00.000Z" },
      { week: 2, date: "2026-09-06T00:00:00.000Z" },
      { week: 3, date: "2026-09-13T00:00:00.000Z" },
    ];

    const diff = planScheduleDiff(oldMeetings, newMeetings);
    expect(diff.removed).toEqual([]);
    expect(diff.moves).toEqual([
      { oldWeek: 3, oldDateKey: "2026-09-06", newWeek: 2, newDateKey: "2026-09-06" },
      { oldWeek: 2, oldDateKey: "2026-08-23", newWeek: 3, newDateKey: "2026-09-13" },
    ]);
  });

  it("flags removed meeting when admin deletes a date like FASE PELITA Orientasi", () => {
    const oldMeetings = [
      { week: 1, date: "2026-08-16T00:00:00.000Z" },
      { week: 2, date: "2026-09-06T00:00:00.000Z" },
      { week: 3, date: "2026-09-13T00:00:00.000Z" },
    ];
    const newMeetings = [
      { week: 1, date: "2026-09-06T00:00:00.000Z" },
      { week: 2, date: "2026-09-13T00:00:00.000Z" },
    ];

    const diff = planScheduleDiff(oldMeetings, newMeetings);
    expect(diff.removed).toEqual([{ oldWeek: 1, oldDateKey: "2026-08-16" }]);
    expect(diff.moves).toEqual([
      { oldWeek: 2, oldDateKey: "2026-09-06", newWeek: 1, newDateKey: "2026-09-06" },
      { oldWeek: 3, oldDateKey: "2026-09-13", newWeek: 2, newDateKey: "2026-09-13" },
    ]);
  });

  it("shifts subsequent weeks when a new meeting is inserted in the middle", () => {
    const oldMeetings = [
      { week: 1, date: "2026-08-16T00:00:00.000Z" },
      { week: 2, date: "2026-09-06T00:00:00.000Z" },
    ];
    const newMeetings = [
      { week: 1, date: "2026-08-16T00:00:00.000Z" },
      { week: 2, date: "2026-08-23T00:00:00.000Z" },
      { week: 3, date: "2026-09-06T00:00:00.000Z" },
    ];

    const diff = planScheduleDiff(oldMeetings, newMeetings);
    expect(diff.removed).toEqual([]);
    expect(diff.moves).toEqual([
      { oldWeek: 2, oldDateKey: "2026-09-06", newWeek: 3, newDateKey: "2026-09-06" },
    ]);
  });
});
