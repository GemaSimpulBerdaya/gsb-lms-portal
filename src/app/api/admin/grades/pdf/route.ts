/**
 * Endpoint generator PDF rapor untuk 1 siswa.
 *
 * Usage: GET /api/admin/grades/pdf?studentId=...&semester=...
 *
 * Mereuse `aggregateReports` dari `/api/admin/grades` agar shape data sama
 * persis. Perbedaan: endpoint ini stream PDF, bukan JSON.
 */

import { NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import { withAdmin } from "@/lib/apiAuth";
import { aggregateReports } from "@/lib/reportAggregator";
import { renderReportPdfBuffer } from "@/lib/pdf/renderReportPdf";
import { getSemesterDisplayLabel } from "@/lib/semesterLabel";

// React-PDF perlu Node runtime (bukan edge) karena pakai Buffer/stream native.
export const runtime = "nodejs";
// Jangan pernah dicache — output bergantung data live.
export const dynamic = "force-dynamic";

function safeFilename(name: string) {
  return name.replace(/[^a-zA-Z0-9_\-]+/g, "_").slice(0, 80) || "rapor";
}

export const GET = withAdmin(async (request) => {
  const { searchParams } = request.nextUrl;
  const semester = searchParams.get("semester");
  const studentId = searchParams.get("studentId");

  if (!semester || !studentId) {
    return NextResponse.json(
      { error: "Query 'semester' dan 'studentId' wajib diisi" },
      { status: 400 }
    );
  }

  await connectDB();

  try {
    const data = await aggregateReports({ semester, studentId });
    if (data.length === 0) {
      return NextResponse.json({ error: "Siswa tidak ditemukan" }, { status: 404 });
    }

    const payload = data[0];
    const semesterLabel = await getSemesterDisplayLabel(semester);
    const displayPayload = { ...payload, semester: semesterLabel };
    const pdfBuffer = await renderReportPdfBuffer(displayPayload);

    const filename = `rapor_${safeFilename(payload.name)}_${safeFilename(semesterLabel)}.pdf`;
    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("ADMIN GRADES PDF ERROR:", error);
    return NextResponse.json(
      { error: "Gagal generate PDF rapor" },
      { status: 500 }
    );
  }
});
