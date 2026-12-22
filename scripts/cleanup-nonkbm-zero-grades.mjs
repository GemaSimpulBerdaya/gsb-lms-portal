#!/usr/bin/env node
/**
 * Bersihkan record nilai Minggu Cerdas (`type: "TUGAS"`) yang bernilai 0/0/0
 * pada pertemuan non-KBM (`requiresGrades: false`, seperti UAS, SOS UAS, Libur,
 * Orientasi) yang menurunkan rata-rata / persentase rapor siswa.
 *
 * Default berjalan dalam mode DRY-RUN (tidak menghapus apa pun).
 *
 * Penggunaan:
 *   node scripts/cleanup-nonkbm-zero-grades.mjs [--prod] [--scope=non-kbm|uas|asinkronus] [--semester=2026-2] [--apply]
 */

import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";

function parseEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const line of fs.readFileSync(filePath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const args = process.argv.slice(2);
const useProd = args.includes("--prod");
const apply = args.includes("--apply");
const scopeArg = args.find((a) => a.startsWith("--scope="))?.split("=")[1] || "non-kbm";
const semesterArg = args.find((a) => a.startsWith("--semester="))?.split("=")[1];

if (!["non-kbm", "uas", "asinkronus"].includes(scopeArg)) {
  console.error("Invalid --scope. Gunakan --scope=non-kbm, --scope=uas, atau --scope=asinkronus");
  process.exit(1);
}

const env = parseEnvFile(path.resolve(process.cwd(), ".env.local"));
const uri = useProd ? env.MONGODB_PRODUCTION_URI : env.MONGODB_LMS_URI;
if (!uri) {
  console.error(`Env ${useProd ? "MONGODB_PRODUCTION_URI" : "MONGODB_LMS_URI"} tidak ditemukan di .env.local`);
  process.exit(1);
}

function isNonGradedMeeting(meeting) {
  if (!meeting) return false;
  if (typeof meeting.requiresGrades === "boolean") return !meeting.requiresGrades;
  return Boolean(meeting.meetingType && String(meeting.meetingType).trim().toUpperCase() !== "KBM");
}

function isUasOnlyMeeting(meeting) {
  if (!isNonGradedMeeting(meeting)) return false;
  const topic = String(meeting.topic || "");
  return /\buas\b/i.test(topic) && !/\bsos\b/i.test(topic);
}

async function main() {
  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 10000 }).asPromise();
  const db = conn.db;

  const activeSemDoc = await db.collection("settings").findOne({ key: "activeSemester" });
  const semester = semesterArg || activeSemDoc?.value || "2026-2";

  const schedules = await db.collection("schedules").find({ semester }).toArray();
  const schedByKey = new Map();
  for (const s of schedules) {
    const key = `${(s.region || "").trim().toLowerCase()}|${(s.fase || "").trim().toLowerCase()}`;
    const byWeek = new Map();
    for (const k of s.kbmDates || []) {
      byWeek.set(k.week, k);
    }
    schedByKey.set(key, byWeek);
  }

  const students = await db.collection("students").find({}).project({ name: 1, region: 1, fase: 1 }).toArray();
  const studentMap = new Map(students.map((s) => [String(s._id), s]));

  const asinkKeys = new Set();
  if (scopeArg === "asinkronus") {
    const asinkDocs = await db
      .collection("attendances")
      .find({ semester, status: "ASINKRONUS" })
      .project({ studentId: 1, week: 1 })
      .toArray();
    for (const a of asinkDocs) {
      asinkKeys.add(`${String(a.studentId)}|${a.week}`);
    }
  }

  const grades = await db.collection("offline_grades").find({ semester, type: "TUGAS" }).toArray();
  const targets = [];
  const breakdown = new Map();

  for (const g of grades) {
    const isAllZero =
      (g.score || 0) === 0 &&
      (g.scoreConcept || 0) === 0 &&
      (g.scoreQuiz || 0) === 0 &&
      (g.scoreAttitude || 0) === 0;
    if (!isAllZero) continue;

    const student = studentMap.get(String(g.studentId));
    if (!student) continue;
    const key = `${(student.region || "").trim().toLowerCase()}|${(student.fase || "").trim().toLowerCase()}`;
    const meeting = schedByKey.get(key)?.get(g.week);
    const matched =
      scopeArg === "uas"
        ? isUasOnlyMeeting(meeting)
        : scopeArg === "asinkronus"
          ? asinkKeys.has(`${String(g.studentId)}|${g.week}`)
          : isNonGradedMeeting(meeting);
    if (!matched) continue;

    targets.push(g);
    const bKey = `W${String(g.week).padStart(2, "0")} | ${student.region} | ${student.fase} | ${meeting?.topic || meeting?.meetingType || "-"}`;
    breakdown.set(bKey, (breakdown.get(bKey) || 0) + 1);
  }

  console.log(`DB: ${db.databaseName} | Semester: ${semester} | Scope: ${scopeArg} | Mode: ${apply ? "APPLY" : "DRY-RUN"}`);
  console.log(`Matched 0/0/0 TUGAS records: ${targets.length}`);
  for (const [label, count] of Array.from(breakdown.entries()).sort()) {
    console.log(`  - ${label}: ${count}`);
  }

  if (apply && targets.length > 0) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupPath = `/tmp/gsb-zero-grades-backup-${db.databaseName}-${scopeArg}-${stamp}.json`;
    fs.writeFileSync(backupPath, JSON.stringify(targets, null, 2), "utf8");
    console.log(`Backup saved to: ${backupPath}`);

    const ids = targets.map((t) => t._id);
    const res = await db.collection("offline_grades").deleteMany({ _id: { $in: ids } });
    console.log(`Deleted ${res.deletedCount} records.`);
  } else if (!apply) {
    console.log("Dry-run selesai. Tambahkan --apply untuk benar-benar menghapus.");
  }

  await conn.close();
}

main().catch((err) => {
  console.error("Cleanup error:", err);
  process.exit(1);
});
