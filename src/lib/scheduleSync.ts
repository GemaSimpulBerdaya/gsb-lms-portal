import mongoose, { type ClientSession, type Types } from "mongoose";
import Student from "@/models/Student";
import { Attendance } from "@/models/Attendance";
import { NilaiOffline } from "@/models/NilaiOffline";
import { escapeRegex } from "@/lib/regex";

export interface ScheduleMeetingRef {
  week: number;
  date: Date | string;
}

export interface ScheduleMeetingMove {
  oldWeek: number;
  oldDateKey: string;
  newWeek: number;
  newDateKey: string;
}

export interface ScheduleRemovedMeeting {
  oldWeek: number;
  oldDateKey: string;
}

export interface ScheduleDiffPlan {
  moves: ScheduleMeetingMove[];
  removed: ScheduleRemovedMeeting[];
}

export class ScheduleSyncError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.name = "ScheduleSyncError";
    this.status = status;
  }
}

const WEEK_OFFSET = 10000;

/** Format Date/ISO string ke YYYY-MM-DD dalam zona waktu Asia/Jakarta (WIB). */
export function toWibDateKey(date: Date | string): string {
  const d = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * Parse tanggal input (`YYYY-MM-DD`, ISO string, atau Date) menjadi
 * UTC midnight (`YYYY-MM-DDT00:00:00.000Z`) agar konsisten antara Schedule
 * dan Attendance di server UTC maupun lokal WIB.
 */
export function parseUtcDateOnly(raw: Date | string): Date | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const d = new Date(`${trimmed}T00:00:00.000Z`);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  const parsed = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  const key = toWibDateKey(parsed);
  const utc = new Date(`${key}T00:00:00.000Z`);
  return Number.isNaN(utc.getTime()) ? null : utc;
}

/**
 * Rentang UTC untuk satu hari kalender WIB (`YYYY-MM-DD 00:00:00+07:00` s/d `23:59:59.999+07:00`).
 * Mencakup baik penyimpanan UTC midnight (`T00:00:00.000Z`) maupun WIB midnight (`T17:00:00.000Z` hari sebelumnya).
 */
export function wibDayRange(dateKey: string): { start: Date; end: Date } {
  return {
    start: new Date(`${dateKey}T00:00:00.000+07:00`),
    end: new Date(`${dateKey}T23:59:59.999+07:00`),
  };
}

function formatDateIdShort(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return dateKey;
  return d.toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * Hitung perpindahan `(oldWeek, oldDateKey) -> (newWeek, newDateKey)` dan
 * pertemuan yang benar-benar dihapus antara kbmDates lama dan baru.
 *
 * Urutan pencocokan:
 * 1. Exact `dateKey` match (pertemuan tidak ganti tanggal, mungkin geser `week`).
 * 2. Sisa yang unmatched dicocokkan berdasarkan `week` yang sama (edit tanggal in-place).
 * 3. Sisa setelahnya dipasangkan urut kronologis hingga `min(old, new)`.
 * 4. Sisa `old` yang tidak punya pasangan dianggap `removed`.
 */
export function planScheduleDiff(
  oldMeetings: ScheduleMeetingRef[],
  newMeetings: ScheduleMeetingRef[]
): ScheduleDiffPlan {
  const normOld = oldMeetings
    .filter((m) => m && typeof m.week === "number" && m.date)
    .map((m, idx) => ({ idx, week: m.week, dateKey: toWibDateKey(m.date) }));
  const normNew = newMeetings
    .filter((m) => m && typeof m.week === "number" && m.date)
    .map((m, idx) => ({ idx, week: m.week, dateKey: toWibDateKey(m.date) }));

  const matchedOld = new Set<number>();
  const matchedNew = new Set<number>();
  const pairs: ScheduleMeetingMove[] = [];

  // 1. Exact dateKey match
  for (const o of normOld) {
    const match = normNew.find(
      (n) => !matchedNew.has(n.idx) && n.dateKey === o.dateKey
    );
    if (match) {
      matchedOld.add(o.idx);
      matchedNew.add(match.idx);
      pairs.push({
        oldWeek: o.week,
        oldDateKey: o.dateKey,
        newWeek: match.week,
        newDateKey: match.dateKey,
      });
    }
  }

  const remOld1 = normOld.filter((o) => !matchedOld.has(o.idx));
  const remNew1 = normNew.filter((n) => !matchedNew.has(n.idx));

  // 2. Match remaining by same week number (in-place date edit)
  for (const o of remOld1) {
    const match = remNew1.find(
      (n) => !matchedNew.has(n.idx) && n.week === o.week
    );
    if (match) {
      matchedOld.add(o.idx);
      matchedNew.add(match.idx);
      pairs.push({
        oldWeek: o.week,
        oldDateKey: o.dateKey,
        newWeek: match.week,
        newDateKey: match.dateKey,
      });
    }
  }

  // 3. Pair remaining chronologically (e.g. reschedule crossed another meeting)
  const remOld2 = normOld
    .filter((o) => !matchedOld.has(o.idx))
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.week - b.week);
  const remNew2 = normNew
    .filter((n) => !matchedNew.has(n.idx))
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.week - b.week);

  const pairCount = Math.min(remOld2.length, remNew2.length);
  for (let i = 0; i < pairCount; i++) {
    const o = remOld2[i];
    const n = remNew2[i];
    matchedOld.add(o.idx);
    matchedNew.add(n.idx);
    pairs.push({
      oldWeek: o.week,
      oldDateKey: o.dateKey,
      newWeek: n.week,
      newDateKey: n.dateKey,
    });
  }

  const removed: ScheduleRemovedMeeting[] = remOld2.slice(pairCount).map((o) => ({
    oldWeek: o.week,
    oldDateKey: o.dateKey,
  }));

  const moves = pairs.filter(
    (p) => p.oldWeek !== p.newWeek || p.oldDateKey !== p.newDateKey
  );

  return { moves, removed };
}

export interface SyncScheduleMeetingsParams {
  scheduleId: string | Types.ObjectId;
  region: string;
  fase: string;
  semester: string;
  oldMeetings: ScheduleMeetingRef[];
  newMeetings: ScheduleMeetingRef[];
  allowRemoveWithData?: boolean;
  session?: ClientSession;
}

export interface SyncScheduleMeetingsResult {
  movedAttendance: number;
  dedupedAttendance: number;
  movedGrades: number;
}

/**
 * Sinkronkan data `Attendance` dan `NilaiOffline (TUGAS)` saat jadwal diubah
 * atau di-reschedule:
 *  - Blokir (HTTP 409) jika pertemuan yang dihapus sudah punya presensi/nilai.
 *  - Pindahkan `Attendance.date` + `Attendance.week` ke tanggal/pekan baru
 *    secara aman (two-phase offset agar tidak bentrok unique index).
 *  - Jika di tanggal/pekan tujuan sudah ada presensi untuk siswa yang sama,
 *    record tanggal lama dihapus supaya tidak meninggalkan data ganda.
 *  - Geser `NilaiOffline.week` (TUGAS) jika urutan pekan berubah.
 */
export async function syncScheduleMeetingsData(
  params: SyncScheduleMeetingsParams
): Promise<SyncScheduleMeetingsResult> {
  const {
    scheduleId,
    region,
    fase,
    semester,
    oldMeetings,
    newMeetings,
    allowRemoveWithData = false,
    session,
  } = params;

  const diff = planScheduleDiff(oldMeetings, newMeetings);
  if (diff.removed.length === 0 && diff.moves.length === 0) {
    return { movedAttendance: 0, dedupedAttendance: 0, movedGrades: 0 };
  }

  const scheduleObjId = new mongoose.Types.ObjectId(String(scheduleId));
  const students = await Student.find({
    region: { $regex: new RegExp(`^${escapeRegex(region.trim())}$`, "i") },
    fase: { $regex: new RegExp(`^${escapeRegex(fase.trim())}$`, "i") },
  })
    .select("_id")
    .session(session ?? null)
    .lean<{ _id: Types.ObjectId }[]>();
  const studentIds = students.map((s) => s._id);

  const attendanceScope = {
    semester,
    $or: [
      { scheduleId: scheduleObjId },
      ...(studentIds.length > 0
        ? [{ scheduleId: { $exists: false }, studentId: { $in: studentIds } }]
        : []),
    ],
  };

  const gradeScope = {
    semester,
    type: "TUGAS" as const,
    $or: [
      { scheduleId: scheduleObjId },
      ...(studentIds.length > 0
        ? [
            { scheduleId: null, studentId: { $in: studentIds } },
            { scheduleId: { $exists: false }, studentId: { $in: studentIds } },
          ]
        : []),
    ],
  };

  // 1. Guard: cegah penghapusan pertemuan yang sudah punya presensi/nilai
  if (diff.removed.length > 0 && !allowRemoveWithData) {
    const blockedLabels: string[] = [];
    for (const r of diff.removed) {
      const range = wibDayRange(r.oldDateKey);
      const [attCount, gradeCount] = await Promise.all([
        Attendance.countDocuments({
          ...attendanceScope,
          week: r.oldWeek,
          date: { $gte: range.start, $lte: range.end },
        }).session(session ?? null),
        NilaiOffline.countDocuments({
          ...gradeScope,
          week: r.oldWeek,
        }).session(session ?? null),
      ]);
      if (attCount > 0 || gradeCount > 0) {
        const parts: string[] = [];
        if (attCount > 0) parts.push(`${attCount} presensi`);
        if (gradeCount > 0) parts.push(`${gradeCount} nilai`);
        blockedLabels.push(
          `Pekan ${r.oldWeek} (${formatDateIdShort(r.oldDateKey)}: ${parts.join(", ")})`
        );
      }
    }

    if (blockedLabels.length > 0) {
      throw new ScheduleSyncError(
        `Pertemuan tidak bisa dihapus karena sudah memiliki data: ${blockedLabels.join("; ")}. Ubah tipe pertemuan menjadi Libur atau geser tanggalnya jika ingin menjadwal ulang.`,
        409
      );
    }
  }

  if (diff.moves.length === 0) {
    return { movedAttendance: 0, dedupedAttendance: 0, movedGrades: 0 };
  }

  // 2. Kumpulkan dokumen Attendance yang terdampak sebelum diubah
  const allAttDocs = await Attendance.find(attendanceScope)
    .select("_id studentId week date scheduleId")
    .session(session ?? null)
    .lean<
      Array<{
        _id: Types.ObjectId;
        studentId: Types.ObjectId;
        week: number;
        date: Date;
        scheduleId?: Types.ObjectId;
      }>
    >();

  // Identifikasi dokumen yang akan dipindahkan dan dokumen yang tetap di tempat
  const attMovePlans: Array<{
    docId: Types.ObjectId;
    studentId: string;
    newWeek: number;
    newDate: Date;
    newDateKey: string;
  }> = [];
  const movingAttIdSet = new Set<string>();

  for (const m of diff.moves) {
    const newDate = parseUtcDateOnly(m.newDateKey);
    if (!newDate) continue;
    for (const doc of allAttDocs) {
      if (movingAttIdSet.has(String(doc._id))) continue;
      if (doc.week === m.oldWeek && toWibDateKey(doc.date) === m.oldDateKey) {
        movingAttIdSet.add(String(doc._id));
        attMovePlans.push({
          docId: doc._id,
          studentId: String(doc.studentId),
          newWeek: m.newWeek,
          newDate,
          newDateKey: m.newDateKey,
        });
      }
    }
  }

  // Cek tabrakan terhadap dokumen yang tidak ikut pindah (mis. tanggal tujuan sudah terisi)
  const occupiedAttKeys = new Set<string>();
  for (const doc of allAttDocs) {
    if (movingAttIdSet.has(String(doc._id))) continue;
    occupiedAttKeys.add(`${String(doc.studentId)}|${doc.week}|${toWibDateKey(doc.date)}`);
  }

  const attIdsToDelete: Types.ObjectId[] = [];
  const attSafeMoves: typeof attMovePlans = [];
  const claimedTargetKeys = new Set<string>(occupiedAttKeys);

  for (const plan of attMovePlans) {
    const targetKey = `${plan.studentId}|${plan.newWeek}|${plan.newDateKey}`;
    if (claimedTargetKeys.has(targetKey)) {
      attIdsToDelete.push(plan.docId);
    } else {
      claimedTargetKeys.add(targetKey);
      attSafeMoves.push(plan);
    }
  }

  if (attIdsToDelete.length > 0) {
    await Attendance.deleteMany(
      { _id: { $in: attIdsToDelete } },
      session ? { session } : undefined
    );
  }

  if (attSafeMoves.length > 0) {
    // Phase 1: geser week sementara +WEEK_OFFSET agar tidak bentrok unique index
    await Attendance.bulkWrite(
      attSafeMoves.map((p) => ({
        updateOne: {
          filter: { _id: p.docId },
          update: { $set: { week: p.newWeek + WEEK_OFFSET } },
        },
      })),
      session ? { session } : undefined
    );
    // Phase 2: set week final, date final (UTC midnight), dan scheduleId
    await Attendance.bulkWrite(
      attSafeMoves.map((p) => ({
        updateOne: {
          filter: { _id: p.docId },
          update: {
            $set: {
              week: p.newWeek,
              date: p.newDate,
              scheduleId: scheduleObjId,
            },
          },
        },
      })),
      session ? { session } : undefined
    );
  }

  // 3. Sinkronkan NilaiOffline (TUGAS) jika ada perpindahan nomor week
  const weekOnlyMoves = diff.moves.filter((m) => m.oldWeek !== m.newWeek);
  let movedGrades = 0;

  if (weekOnlyMoves.length > 0) {
    const weekMap = new Map<number, number>();
    for (const m of weekOnlyMoves) {
      weekMap.set(m.oldWeek, m.newWeek);
    }

    const allGrades = await NilaiOffline.find(gradeScope)
      .select("_id studentId week")
      .session(session ?? null)
      .lean<Array<{ _id: Types.ObjectId; studentId: Types.ObjectId; week?: number | null }>>();

    const movingGradeIds = new Set<string>();
    const gradeMovePlans: Array<{ docId: Types.ObjectId; studentId: string; newWeek: number }> = [];

    for (const g of allGrades) {
      if (typeof g.week !== "number") continue;
      const nextWeek = weekMap.get(g.week);
      if (nextWeek !== undefined) {
        movingGradeIds.add(String(g._id));
        gradeMovePlans.push({
          docId: g._id,
          studentId: String(g.studentId),
          newWeek: nextWeek,
        });
      }
    }

    const occupiedGradeKeys = new Set<string>();
    for (const g of allGrades) {
      if (movingGradeIds.has(String(g._id)) || typeof g.week !== "number") continue;
      occupiedGradeKeys.add(`${String(g.studentId)}|${g.week}`);
    }

    const safeGradeMoves = gradeMovePlans.filter((p) => {
      const k = `${p.studentId}|${p.newWeek}`;
      if (occupiedGradeKeys.has(k)) return false;
      occupiedGradeKeys.add(k);
      return true;
    });

    if (safeGradeMoves.length > 0) {
      await NilaiOffline.bulkWrite(
        safeGradeMoves.map((p) => ({
          updateOne: {
            filter: { _id: p.docId },
            update: { $set: { week: p.newWeek + WEEK_OFFSET } },
          },
        })),
        session ? { session } : undefined
      );
      await NilaiOffline.bulkWrite(
        safeGradeMoves.map((p) => ({
          updateOne: {
            filter: { _id: p.docId },
            update: {
              $set: {
                week: p.newWeek,
                scheduleId: scheduleObjId,
              },
            },
          },
        })),
        session ? { session } : undefined
      );
      movedGrades = safeGradeMoves.length;
    }
  }

  return {
    movedAttendance: attSafeMoves.length,
    dedupedAttendance: attIdsToDelete.length,
    movedGrades,
  };
}
