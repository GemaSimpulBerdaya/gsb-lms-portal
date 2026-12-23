import { NextResponse } from "next/server";
import { Types } from "mongoose";
import connectDB from "@/lib/mongodb";
import { withVolunteer } from "@/lib/apiAuth";
import StudentPortfolio from "@/models/StudentPortfolio";
import { Schedule } from "@/models/Schedule";
import { getActiveSemester } from "@/lib/semester";
import { isValidHttpUrl, normalizeExternalLinkInput } from "@/lib/portfolioMedia";

const VALID_STORAGE = ["EXTERNAL_LINK", "CLOUDINARY", "S3", "UPLOADTHING"] as const;


/**
 * GET /api/volunteer/portfolio
 *   ?studentId=...    filter satu siswa
 *   ?scheduleId=...     filter satu jadwal
 *   ?semester=...       default: semua semester milik relawan
 *   ?type=KARYA|DOKUMENTASI
 *   ?week=N
 *
 * Response: { total, portfolio: [...] } — populate `studentId` (name).
 */
export const GET = withVolunteer(async (request, session) => {
  const { searchParams } = request.nextUrl;
  const studentId = searchParams.get("studentId");
  const scheduleId = searchParams.get("scheduleId");
  const semester = searchParams.get("semester");
  const week = searchParams.get("week");

  const filter: Record<string, unknown> = { teamAccountId: session.id };
  if (studentId) filter.studentId = studentId;
  if (scheduleId) filter.scheduleId = scheduleId;
  if (semester) filter.semester = semester;
  if (week) {
    const w = parseInt(week, 10);
    if (Number.isFinite(w) && w > 0) filter.week = w;
  }

  await connectDB();
  const items = await StudentPortfolio.find(filter)
    .populate("studentId", "name region fase")
    .sort({ date: -1, createdAt: -1 })
    .lean();

  // Alias level = fase di doc + category = fase di studentId untuk
  // backward-compat dengan FE lama. Schema canonical pakai `fase`.
  type StudentLite = { _id: unknown; name?: string; region?: string; fase?: string };
  const itemsWithAlias = items.map((it) => {
    const cast = it as { fase?: string; studentId?: StudentLite | string };
    const anak = cast.studentId;
    if (anak && typeof anak === "object" && anak.fase !== undefined) {
      (anak as StudentLite & { category?: string }).category = anak.fase;
    }
    return { ...it, level: cast.fase };
  });

  return NextResponse.json({ total: itemsWithAlias.length, portfolio: itemsWithAlias });
});

/**
 * POST /api/volunteer/portfolio
 * Body: {
 *   studentId, scheduleId, type, title, fileUrl,
 *   description?, week?, date?, thumbnailUrl?, mimeHint?,
 *   storageType?         // default EXTERNAL_LINK
 * }
 *
 * Server otomatis ambil semester/region/level dari Schedule milik relawan.
 * Hanya semester aktif yang bisa di-write.
 */
export const POST = withVolunteer(async (request, session) => {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Body tidak valid" }, { status: 400 });
  }

  const {
    studentId,
    scheduleId,
    title,
    fileUrl,
    fileUrls,
    pdfUrls,
    externalLink: rawExternalLink,
    description,
    week,
    date,
    thumbnailUrl,
    mimeHint,
    storageType: rawStorage,
  } = body as Record<string, unknown>;

  // --- Validasi field wajib ---
  if (!studentId || typeof studentId !== "string" || !Types.ObjectId.isValid(studentId)) {
    return NextResponse.json({ error: "studentId tidak valid" }, { status: 400 });
  }
  if (!scheduleId || typeof scheduleId !== "string" || !Types.ObjectId.isValid(scheduleId)) {
    return NextResponse.json({ error: "scheduleId tidak valid" }, { status: 400 });
  }
  if (typeof title !== "string" || !title.trim()) {
    return NextResponse.json({ error: "title wajib diisi" }, { status: 400 });
  }
  const normalizedFileUrls = Array.isArray(fileUrls)
    ? fileUrls.filter(isValidHttpUrl).map((url) => url.trim())
    : [];
  if (Array.isArray(fileUrls) && normalizedFileUrls.length !== fileUrls.length) {
    return NextResponse.json({ error: "Semua fileUrls harus berupa URL http/https" }, { status: 400 });
  }
  if (normalizedFileUrls.length > 4) {
    return NextResponse.json({ error: "Maksimal 4 foto per karya" }, { status: 400 });
  }

  const normalizedPdfUrls = Array.isArray(pdfUrls)
    ? pdfUrls.filter(isValidHttpUrl).map((url) => url.trim())
    : [];
  if (Array.isArray(pdfUrls) && normalizedPdfUrls.length !== pdfUrls.length) {
    return NextResponse.json({ error: "Semua pdfUrls harus berupa URL http/https" }, { status: 400 });
  }
  if (normalizedPdfUrls.length > 2) {
    return NextResponse.json({ error: "Maksimal 2 file PDF per karya" }, { status: 400 });
  }

  let normalizedExternalLink: string | undefined;
  if (rawExternalLink !== undefined && rawExternalLink !== null && String(rawExternalLink).trim() !== "") {
    if (typeof rawExternalLink !== "string") {
      return NextResponse.json({ error: "Link Google Drive tidak valid" }, { status: 400 });
    }
    const candidate = normalizeExternalLinkInput(rawExternalLink);
    if (!isValidHttpUrl(candidate)) {
      return NextResponse.json(
        { error: "Link Google Drive harus berupa URL http/https yang valid" },
        { status: 400 }
      );
    }
    normalizedExternalLink = candidate;
  }

  const normalizedRawFileUrl =
    typeof fileUrl === "string" && fileUrl.trim()
      ? normalizeExternalLinkInput(fileUrl)
      : undefined;
  const primaryFileUrl =
    normalizedFileUrls[0] ||
    normalizedPdfUrls[0] ||
    normalizedExternalLink ||
    normalizedRawFileUrl;
  if (!isValidHttpUrl(primaryFileUrl)) {
    return NextResponse.json(
      { error: "Minimal unggah foto/PDF karya atau isi link Google Drive yang valid" },
      { status: 400 }
    );
  }

  const hasUploadedMedia = normalizedFileUrls.length > 0 || normalizedPdfUrls.length > 0;
  const storageType = (typeof rawStorage === "string" && rawStorage.trim()
    ? rawStorage.trim().toUpperCase()
    : hasUploadedMedia
      ? "UPLOADTHING"
      : "EXTERNAL_LINK") as (typeof VALID_STORAGE)[number];
  if (!VALID_STORAGE.includes(storageType)) {
    return NextResponse.json(
      { error: `storageType tidak valid. Pilihan: ${VALID_STORAGE.join(", ")}` },
      { status: 400 }
    );
  }

  if (thumbnailUrl !== undefined && thumbnailUrl !== "" && !isValidHttpUrl(thumbnailUrl)) {
    return NextResponse.json({ error: "thumbnailUrl tidak valid" }, { status: 400 });
  }

  await connectDB();

  // Ambil schedule untuk derivasi region/level/semester — sekaligus pastikan
  // schedule itu memang milik relawan ini (cegah cross-volunteer write).
  const schedule = await Schedule.findOne({
    _id: scheduleId,
    teamAccountId: session.id,
  });
  if (!schedule) {
    return NextResponse.json(
      { error: "Schedule tidak ditemukan atau bukan milik Anda" },
      { status: 404 }
    );
  }

  const activeSemester = await getActiveSemester();
  if (schedule.semester !== activeSemester) {
    return NextResponse.json(
      { error: "Tidak dapat menambahkan portofolio untuk semester non-aktif" },
      { status: 403 }
    );
  }

  // Parse week & date opsional
  let parsedWeek: number | undefined;
  if (week !== undefined && week !== null && week !== "") {
    const w = Number(week);
    if (!Number.isFinite(w) || w < 1) {
      return NextResponse.json({ error: "week tidak valid" }, { status: 400 });
    }
    parsedWeek = Math.floor(w);
  }
  let parsedDate: Date | undefined;
  if (date !== undefined && date !== null && date !== "") {
    const d = new Date(date as string);
    if (Number.isNaN(d.getTime())) {
      return NextResponse.json({ error: "date tidak valid" }, { status: 400 });
    }
    parsedDate = d;
  }

  const savedFileUrls =
    normalizedFileUrls.length > 0
      ? normalizedFileUrls
      : normalizedPdfUrls.length > 0 || storageType === "EXTERNAL_LINK"
        ? []
        : [primaryFileUrl.trim()];
  const savedPdfUrls = normalizedPdfUrls;
  const savedExternalLink =
    normalizedExternalLink || (storageType === "EXTERNAL_LINK" ? primaryFileUrl.trim() : undefined);

  const item = await StudentPortfolio.create({
    studentId,
    scheduleId,
    teamAccountId: session.id,
    semester: schedule.semester,
    region: schedule.region,
    fase: schedule.fase,
    title: title.trim(),
    description: typeof description === "string" ? description.trim() : undefined,
    storageType,
    fileUrl: primaryFileUrl.trim(),
    fileUrls: savedFileUrls,
    pdfUrls: savedPdfUrls,
    externalLink: savedExternalLink,
    thumbnailUrl:
      typeof thumbnailUrl === "string" && thumbnailUrl.trim()
        ? thumbnailUrl.trim()
        : undefined,
    mimeHint:
      typeof mimeHint === "string" && mimeHint.trim()
        ? mimeHint.trim()
        : savedFileUrls.length === 0 && savedPdfUrls.length > 0
          ? "application/pdf"
          : undefined,
    week: parsedWeek,
    date: parsedDate,
  });

  // Next dev mempertahankan model Mongoose lama saat schema berubah lewat HMR.
  // Tulis field baru lewat collection agar multi-foto, pdfUrls, & externalLink langsung tersimpan
  // tanpa menunggu restart dev server; pada proses baru ini idempotent.
  const patchFields: Record<string, unknown> = {
    fileUrls: savedFileUrls,
    pdfUrls: savedPdfUrls,
  };
  if (savedExternalLink) patchFields.externalLink = savedExternalLink;
  await StudentPortfolio.collection.updateOne(
    { _id: item._id },
    { $set: patchFields }
  );

  return NextResponse.json(
    {
      message: "Portofolio tersimpan",
      item: {
        ...item.toObject(),
        fileUrls: savedFileUrls,
        pdfUrls: savedPdfUrls,
        ...(savedExternalLink ? { externalLink: savedExternalLink } : {}),
      },
    },
    { status: 201 }
  );
});
