import { describe, expect, it } from "bun:test";
import {
  isHolidayMeeting,
  meetingRequiresAttendance,
  meetingRequiresGrades,
  normalizeMeetingTypeValue,
} from "./schedule";

describe("schedule meeting type helpers", () => {
  it("treats KBM and legacy meetings as requiring grades and attendance", () => {
    expect(meetingRequiresGrades({ meetingType: "KBM", requiresGrades: true })).toBe(true);
    expect(meetingRequiresGrades({ meetingType: "KBM" })).toBe(true);
    expect(meetingRequiresGrades({})).toBe(true);
    expect(meetingRequiresGrades(undefined)).toBe(true);
    expect(meetingRequiresAttendance({ meetingType: "KBM" })).toBe(true);
    expect(isHolidayMeeting({ meetingType: "KBM" })).toBe(false);
  });

  it("treats OTHER meetings as requiring attendance but not grades", () => {
    expect(meetingRequiresGrades({ meetingType: "OTHER", requiresGrades: false })).toBe(false);
    expect(meetingRequiresGrades({ meetingType: "OTHER" })).toBe(false);
    expect(meetingRequiresAttendance({ meetingType: "OTHER" })).toBe(true);
    expect(isHolidayMeeting({ meetingType: "OTHER" })).toBe(false);
  });

  it("treats LIBUR meetings as requiring neither grades nor attendance", () => {
    expect(isHolidayMeeting({ meetingType: "LIBUR" })).toBe(true);
    expect(isHolidayMeeting({ meetingType: "libur" })).toBe(true);
    expect(meetingRequiresGrades({ meetingType: "LIBUR", requiresGrades: true })).toBe(false);
    expect(meetingRequiresAttendance({ meetingType: "LIBUR" })).toBe(false);
    expect(normalizeMeetingTypeValue("libur")).toBe("LIBUR");
    expect(normalizeMeetingTypeValue("KBM")).toBe("KBM");
    expect(normalizeMeetingTypeValue("OTHER")).toBe("OTHER");
  });
});
