import { NextResponse } from "next/server";
import type { Types } from "mongoose";
import connectDB from "@/lib/mongodb";
import { withAdmin } from "@/lib/apiAuth";
import Student, { PORTAL_STUDENT_FILTER } from "@/models/Student";
import { Attendance } from "@/models/Attendance";
import { NilaiOffline } from "@/models/NilaiOffline";
import { Schedule } from "@/models/Schedule";
import { Settings } from "@/models/Settings";
import { DEFAULT_FASE_CONFIG, type FaseConfig } from "@/lib/reportDefaults";
import { escapeRegex } from "@/lib/regex";
import { getCurrentSemester } from "@/utils/formatters";
import {
  analyzeReportAnomalies,
  type HealthCheckAttendanceInput,
  type HealthCheckGradeInput,
  type HealthCheckScheduleInput,
  type HealthCheckStudentInput,
} from "@/lib/reportHealthCheck";

export const GET = withAdmin(async (request) => {
  try {
    const { searchParams } = new URL(request.url);
    const semester = searchParams.get("semester") || getCurrentSemester();
    const region = searchParams.get("region");
    const faseFilter = searchParams.get("fase") ?? searchParams.get("level");

    await connectDB();

    const studentFilter: Record<string, unknown> = {
      ...PORTAL_STUDENT_FILTER,
      fase: { $not: /^SNBT$/i },
    };
    if (region && region !== "ALL") {
      studentFilter.region = {
        $regex: new RegExp(`^${escapeRegex(region.trim())}$`, "i"),
      };
    }
    if (faseFilter && faseFilter !== "ALL") {
      studentFilter.fase = {
        $regex: new RegExp(`^${escapeRegex(faseFilter.trim())}$`, "i"),
      };
    }

    const students = await Student.find(studentFilter)
      .select("_id studentCode name region fase")
      .sort({ name: 1 })
      .lean<Array<HealthCheckStudentInput & { _id: Types.ObjectId }>>();

    const studentIds = students.map((s) => s._id);

    const [attendances, grades, schedules, faseConfigDoc] = await Promise.all([
      Attendance.find({ studentId: { $in: studentIds }, semester })
        .select("studentId scheduleId week date status notes")
        .lean<HealthCheckAttendanceInput[]>(),
      NilaiOffline.find({ studentId: { $in: studentIds }, semester })
        .select("studentId type week subject score scoreConcept scoreQuiz scoreAttitude")
        .lean<HealthCheckGradeInput[]>(),
      Schedule.find({ semester })
        .select("_id region fase kbmDates")
        .lean<HealthCheckScheduleInput[]>(),
      Settings.findOne({ key: "faseConfig" }).lean<{ value: Record<string, FaseConfig> }>(),
    ]);

    const faseConfig = faseConfigDoc?.value ?? DEFAULT_FASE_CONFIG;

    const summary = analyzeReportAnomalies({
      semester,
      students,
      attendances,
      grades,
      schedules,
      faseConfig,
    });

    return NextResponse.json({ data: summary });
  } catch (err) {
    console.error("GET /api/admin/grades/health-check error:", err);
    return NextResponse.json(
      { error: "Gagal memeriksa anomali data rapor" },
      { status: 500 }
    );
  }
});
