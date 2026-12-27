import { NextResponse } from "next/server";
import mongoose from "mongoose";
import connectDB from "@/lib/mongodb";
import { withVolunteer } from "@/lib/apiAuth";
import { Schedule } from "@/models/Schedule";
import { computeActiveWeek } from "@/lib/schedule";
import {
  parseUtcDateOnly,
  syncScheduleMeetingsData,
  ScheduleSyncError,
} from "@/lib/scheduleSync";

/**
 * PATCH /api/volunteer/schedule/reschedule
 *
 * Geser tanggal satu pertemuan (KBM week). Hanya update record itu —
 * pertemuan setelahnya tidak ikut bergeser. Dipakai untuk handle
 * pertemuan yang dipindah karena relawan sakit / libur dadakan.
 *
 * Body:
 *   {
 *     scheduleId: string,
 *     week: number,
 *     newDate: string (ISO yyyy-mm-dd),
 *     reason?: string
 *   }
 *
 * Audit:
 *   - originalDate diset kalau belum pernah ada (preserve tanggal
 *     awal pertama kali generate, biar bisa di-trace)
 *   - rescheduleReason & rescheduledAt selalu ditimpa
 *   - Attendance & NilaiOffline yang terkait otomatis disinkronkan
 */
export const PATCH = withVolunteer(async (request, session) => {
  try {
    const body = await request.json();
    const { scheduleId, week, newDate, reason } = body;

    if (!scheduleId || typeof week !== "number" || !newDate) {
      return NextResponse.json(
        { error: "scheduleId, week, dan newDate wajib diisi" },
        { status: 400 }
      );
    }

    const parsed = parseUtcDateOnly(newDate);
    if (!parsed) {
      return NextResponse.json(
        { error: "Format tanggal tidak valid" },
        { status: 400 }
      );
    }

    await connectDB();

    const schedule = await Schedule.findOne({
      _id: scheduleId,
      teamAccountId: session.id,
    });

    if (!schedule) {
      return NextResponse.json({ error: "Jadwal tidak ditemukan" }, { status: 404 });
    }

    const oldMeetings = schedule.kbmDates.map((k) => ({
      week: k.week,
      date: new Date(k.date),
    }));

    const target = schedule.kbmDates.find((k) => k.week === week);
    if (!target) {
      return NextResponse.json(
        { error: `Pertemuan pekan ${week} tidak ditemukan` },
        { status: 404 }
      );
    }

    // Preserve originalDate kalau belum ada (first reschedule)
    if (!target.originalDate) {
      target.originalDate = target.date;
    }
    target.date = parsed;
    target.rescheduleReason =
      typeof reason === "string" ? reason.trim() : "";
    target.rescheduledAt = new Date();

    // Re-sort kbmDates by date supaya order tetap kronologis,
    // re-assign week 1..N kalau urutan berubah karena geser.
    schedule.kbmDates.sort(
      (a, b) =>
        new Date(a.date).getTime() - new Date(b.date).getTime()
    );
    schedule.kbmDates.forEach((k, i) => {
      k.week = i + 1;
    });

    const newMeetings = schedule.kbmDates.map((k) => ({
      week: k.week,
      date: new Date(k.date),
    }));

    schedule.activeWeek = computeActiveWeek(schedule.kbmDates);

    let syncResult = { movedAttendance: 0, dedupedAttendance: 0, movedGrades: 0 };
    const dbSession = await mongoose.startSession();
    try {
      await dbSession.withTransaction(async () => {
        await schedule.save({ session: dbSession });
        syncResult = await syncScheduleMeetingsData({
          scheduleId: schedule._id,
          region: schedule.region,
          fase: schedule.fase,
          semester: schedule.semester,
          oldMeetings,
          newMeetings,
          session: dbSession,
        });
      });
    } finally {
      await dbSession.endSession();
    }

    return NextResponse.json({ schedule: schedule.toObject(), sync: syncResult });
  } catch (err) {
    if (err instanceof ScheduleSyncError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("PATCH /schedule/reschedule error:", err);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 }
    );
  }
});
