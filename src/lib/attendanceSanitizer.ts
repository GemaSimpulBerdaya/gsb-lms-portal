import { toWibDateKey } from "@/lib/scheduleSync";

export interface SanitizeAttendanceInput {
  week: number;
  date: Date | string;
  status: string;
  scheduleId?: { toString(): string } | string | null;
}

export interface SanitizeScheduleInput {
  _id: { toString(): string } | string;
  kbmDates?: Array<{ week: number; date: Date | string }>;
}

/**
 * Saring & rapikan daftar absensi satu siswa sebelum masuk agregasi rapor:
 *
 * 1. Cross-schedule guard (kasus siswa pindah lokasi/fase seperti Sabrina, Shifa, Mutiara):
 *    Jika record memiliki `scheduleId` yang berbeda dari jadwal kelas aktif siswa,
 *    record dibuang bila statusnya `ALFA` atau siswa sudah punya record di pekan yang
 *    sama pada jadwal aktifnya. Record `HADIR/IZIN/SAKIT` yang unik tetap dipertahankan.
 *
 * 2. Stale reschedule placeholder guard:
 *    Jika dalam satu `week` ada lebih dari 1 record dan salah satunya cocok dengan
 *    tanggal jadwal aktif, buang record tanggal lama yang hanya berstatus `ASINKRONUS`
 *    (sisa sebelum jadwal digeser). Pertemuan nyata berbeda tanggal di schedule yang sama
 *    (mis. Orientasi + KBM) tetap dipertahankan.
 *
 * 3. Urutkan kronologis berdasarkan `date` naik lalu `week` naik.
 */
export function sanitizeStudentAttendances<T extends SanitizeAttendanceInput>(
  attendances: T[],
  currentSchedule?: SanitizeScheduleInput | null
): T[] {
  if (!attendances || attendances.length === 0) return [];

  const currentScheduleId = currentSchedule ? String(currentSchedule._id) : null;

  // 1. Filter sisa record dari schedule lain (siswa pindahan)
  let filtered = attendances;
  if (currentScheduleId) {
    const weeksOnCurrentSchedule = new Set<number>();
    for (const a of attendances) {
      if (a.scheduleId && String(a.scheduleId) === currentScheduleId) {
        weeksOnCurrentSchedule.add(a.week);
      }
    }

    filtered = attendances.filter((a) => {
      if (!a.scheduleId) return true;
      const attSchedId = String(a.scheduleId);
      if (attSchedId === currentScheduleId) return true;
      const statusUpper = (a.status || "").toUpperCase();
      if (statusUpper === "ALFA") return false;
      if (weeksOnCurrentSchedule.has(a.week)) return false;
      return true;
    });
  }

  // 2. Bersihkan placeholder ASINKRONUS lama jika ada duplikat pekan dengan tanggal jadwal resmi
  const schedDateByWeek = new Map<number, string>();
  for (const kd of currentSchedule?.kbmDates ?? []) {
    schedDateByWeek.set(kd.week, toWibDateKey(kd.date));
  }

  const byWeek = new Map<number, T[]>();
  for (const a of filtered) {
    const list = byWeek.get(a.week) ?? [];
    list.push(a);
    byWeek.set(a.week, list);
  }

  const cleaned: T[] = [];
  for (const [week, list] of byWeek.entries()) {
    if (list.length <= 1) {
      cleaned.push(...list);
      continue;
    }

    const expectedDate = schedDateByWeek.get(week);
    const hasExactDateMatch = expectedDate
      ? list.some((a) => toWibDateKey(a.date) === expectedDate)
      : false;

    if (!expectedDate || !hasExactDateMatch) {
      cleaned.push(...list);
      continue;
    }

    for (const a of list) {
      const matchesDate = toWibDateKey(a.date) === expectedDate;
      if (matchesDate) {
        cleaned.push(a);
        continue;
      }
      const statusUpper = (a.status || "").toUpperCase();
      const fromOtherSchedule =
        currentScheduleId && a.scheduleId && String(a.scheduleId) !== currentScheduleId;
      // Buang sisa ASINKRONUS sebelum reschedule atau record dari schedule lain
      if (statusUpper === "ASINKRONUS" || fromOtherSchedule) {
        continue;
      }
      cleaned.push(a);
    }
  }

  // 3. Urutkan kronologis berdasarkan tanggal lalu pekan
  return cleaned.sort((a, b) => {
    const ta = new Date(a.date).getTime();
    const tb = new Date(b.date).getTime();
    if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return ta - tb;
    return (a.week || 0) - (b.week || 0);
  });
}
