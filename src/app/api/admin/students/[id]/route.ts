import { NextResponse } from "next/server";
import mongoose from "mongoose";
import connectDB from "@/lib/mongodb";
import Student from "@/models/Student";
import { Attendance } from "@/models/Attendance";
import { Schedule } from "@/models/Schedule";
import { Settings } from "@/models/Settings";
import { withAdmin } from "@/lib/apiAuth";
import { escapeRegex } from "@/lib/regex";
import { toWibDateKey } from "@/lib/scheduleSync";
import { canonicalStudentFaseUpdate, getConfiguredStudentFases } from "@/lib/studentFase";
import { getCurrentSemester } from "@/utils/formatters";


const ALLOWED_FIELDS = [
  "name",
  "region",
  "fase",
  "parentName",
  "studentCode",
  "pic",
  "program",
  "gender",
  "birthPlace",
  "birthDate",
  "schoolOrigin",
  "phone",
  "parentPhone",
  "address",
  "profil",
] as const;

type AllowedField = typeof ALLOWED_FIELDS[number];

function pickAllowed(body: Record<string, unknown>) {
  const out: Partial<Record<AllowedField, unknown>> = {};
  for (const f of ALLOWED_FIELDS) {
    if (body[f] !== undefined) out[f] = body[f];
  }
  return out;
}

export const PUT = withAdmin<{ params: Promise<{ id: string }> }>(
  async (request, _session, { params }) => {
    try {
      const { id } = await params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return NextResponse.json({ error: "ID anak didik tidak valid" }, { status: 400 });
      }
      const body = await request.json();
      const payload = pickAllowed(body);
      const cleanupOldScheduleAttendance = body.cleanupOldScheduleAttendance === true;

      await connectDB();

      const existing = await Student.findById(id)
        .select({ region: 1, fase: 1 })
        .lean<{ region?: string; fase?: string }>();
      if (!existing) {
        return NextResponse.json({ error: "Data siswa tidak ditemukan" }, { status: 404 });
      }

      if (payload.fase !== undefined) {
        const configuredFases = await getConfiguredStudentFases();
        const fase = canonicalStudentFaseUpdate(payload.fase, configuredFases, existing.fase);
        if (!fase) {
          return NextResponse.json(
            { error: `Fase tidak valid. Pilihan: ${configuredFases.join(", ")}` },
            { status: 400 },
          );
        }
        payload.fase = fase;
      }

      const updated = await Student.findByIdAndUpdate(
        id,
        { $set: payload },
        { new: true, runValidators: true }
      );

      if (!updated) {
        return NextResponse.json({ error: "Data anak didik tidak ditemukan" }, { status: 404 });
      }

      let cleanedOldAttendanceCount = 0;
      const oldRegion = (existing.region || "").trim();
      const oldFase = (existing.fase || "").trim();
      const newRegion = (updated.region || "").trim();
      const newFase = (updated.fase || "").trim();
      const movedClass =
        oldRegion.toLowerCase() !== newRegion.toLowerCase() ||
        oldFase.toLowerCase() !== newFase.toLowerCase();

      if (movedClass && cleanupOldScheduleAttendance && oldRegion && oldFase) {
        const activeSemDoc = await Settings.findOne({ key: "activeSemester" }).lean<{
          value?: string;
        }>();
        const activeSemester =
          typeof activeSemDoc?.value === "string" && activeSemDoc.value.trim()
            ? activeSemDoc.value.trim()
            : getCurrentSemester();

        const [oldSched, newSched] = await Promise.all([
          Schedule.findOne({
            region: { $regex: new RegExp(`^${escapeRegex(oldRegion)}$`, "i") },
            fase: { $regex: new RegExp(`^${escapeRegex(oldFase)}$`, "i") },
            semester: activeSemester,
          })
            .select("_id kbmDates")
            .lean<{ _id: mongoose.Types.ObjectId; kbmDates?: { date: Date }[] }>(),
          Schedule.findOne({
            region: { $regex: new RegExp(`^${escapeRegex(newRegion)}$`, "i") },
            fase: { $regex: new RegExp(`^${escapeRegex(newFase)}$`, "i") },
            semester: activeSemester,
          })
            .select("_id kbmDates")
            .lean<{ _id: mongoose.Types.ObjectId; kbmDates?: { date: Date }[] }>(),
        ]);

        if (oldSched) {
          const newDates = new Set(
            (newSched?.kbmDates ?? []).map((k) => toWibDateKey(k.date))
          );
          const oldOnlyDates = new Set(
            (oldSched.kbmDates ?? [])
              .map((k) => toWibDateKey(k.date))
              .filter((d) => !newDates.has(d))
          );

          const alfaDocs = await Attendance.find({
            studentId: updated._id,
            semester: activeSemester,
            status: "ALFA",
          })
            .select("_id scheduleId date")
            .lean<Array<{ _id: mongoose.Types.ObjectId; scheduleId?: mongoose.Types.ObjectId; date: Date }>>();

          const idsToDelete = alfaDocs
            .filter((a) => {
              if (a.scheduleId) return String(a.scheduleId) === String(oldSched._id);
              return oldOnlyDates.has(toWibDateKey(a.date));
            })
            .map((a) => a._id);

          if (idsToDelete.length > 0) {
            const delRes = await Attendance.deleteMany({ _id: { $in: idsToDelete } });
            cleanedOldAttendanceCount = delRes.deletedCount ?? 0;
          }
        }
      }

      return NextResponse.json({
        message: "Data anak didik berhasil diperbarui",
        student: updated,
        cleanedOldAttendanceCount,
      });
    } catch (error) {
      console.error("Update Student Error:", error);
      return NextResponse.json({ error: "Gagal memperbarui data" }, { status: 500 });
    }
  }
);

export const DELETE = withAdmin<{ params: Promise<{ id: string }> }>(
  async (_request, _session, { params }) => {
    try {
      const { id } = await params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return NextResponse.json({ error: "ID anak didik tidak valid" }, { status: 400 });
      }

      await connectDB();

      const deleted = await Student.findByIdAndDelete(id);

      if (!deleted) {
        return NextResponse.json({ error: "Data anak didik tidak ditemukan" }, { status: 404 });
      }

      return NextResponse.json({ message: "Data anak didik berhasil dihapus" });
    } catch (error) {
      console.error("Delete Student Error:", error);
      return NextResponse.json({ error: "Gagal menghapus data anak didik" }, { status: 500 });
    }
  }
);
