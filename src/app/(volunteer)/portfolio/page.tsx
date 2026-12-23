"use client";

import { useEffect, useMemo, useRef, useState, useCallback, type ChangeEvent } from "react";
import Link from "next/link";
import styles from "./portfolio.module.css";
import { getErrorMessage } from "@/lib/errors";
import { compressDataUrl, dataUrlToFile } from "@/utils/image";
import { uploadFiles } from "@/lib/uploadthing";
import {
  getGoogleDriveThumbnailUrl,
  getPortfolioExternalLink,
  getPortfolioPdfs,
  getPortfolioPhotos,
  isGoogleDriveUrl,
  isValidHttpUrl,
  normalizeExternalLinkInput,
} from "@/lib/portfolioMedia";
import { getCurrentSemester, formatSemester } from "@/utils/formatters";
import { useSemesterLabels } from "@/hooks/useSemesterLabels";
import { useDialog } from "@/components/ui/DialogProvider";
import AdminPagination from "@/components/admin/ui/AdminPagination";
import Spinner from "@/components/ui/Spinner/Spinner";
import VolunteerFilterPanel from "@/components/volunteer/VolunteerFilterPanel/VolunteerFilterPanel";
import ToastNotification from "@/components/toast/Toast";
import CameraModal from "../reporting/_components/CameraModal";

type ScheduleLite = {
  _id: string;
  region: string;
  fase: string;
  semester: string;
  activeWeek: number;
};

type StudentLite = {
  _id: string;
  name: string;
  region: string;
  fase: string;
};

type PortfolioItem = {
  _id: string;
  studentId:
    | { _id: string; name: string; region?: string; fase?: string }
    | string;
  scheduleId: string;
  semester: string;
  region: string;
  fase: string;
  title: string;
  description?: string;
  fileUrl: string;
  fileUrls?: string[];
  pdfUrls?: string[];
  externalLink?: string;
  thumbnailUrl?: string;
  mimeHint?: string;
  storageType: string;
  week?: number;
  date?: string;
  createdAt: string;
};

type Toast = { type: "success" | "error"; text: string } | null;

const studentIdOf = (item: PortfolioItem): string => {
  if (typeof item.studentId === "string") return item.studentId;
  return item.studentId?._id || "";
};

export default function VolunteerPortfolioPage() {
  const { showConfirm } = useDialog();
  const semesterLabels = useSemesterLabels();
  const [schedules, setSchedules] = useState<ScheduleLite[]>([]);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>("");
  const [semester, setSemester] = useState(() => {
    return getCurrentSemester();
  });
  const [students, setStudents] = useState<StudentLite[]>([]);
  const [items, setItems] = useState<PortfolioItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  // Modal states
  const [uploadFor, setUploadFor] = useState<StudentLite | null>(null);
  const [detailFor, setDetailFor] = useState<StudentLite | null>(null);

  const showToast = useCallback((type: "success" | "error", text: string) => {
    setToast({ type, text });
  }, []);

  const fetchSchedules = useCallback(async () => {
    try {
      const res = await fetch("/api/volunteer/schedule");
      if (!res.ok) return;
      const data = await res.json();
      const list: ScheduleLite[] = data.schedules || [];
      setSchedules(list);
      const inSem = list.filter((s) => s.semester === semester);
      if (inSem.length > 0) {
        setSelectedScheduleId((prev) => prev || inSem[0]._id);
      } else {
        setSelectedScheduleId("");
      }
    } catch (err) {
      console.error("Gagal memuat jadwal", err);
    }
  }, [semester]);

  // --- Fetch schedules milik relawan ---
  useEffect(() => {
    let active = true;
    const fetchActiveSemester = async () => {
      try {
        const res = await fetch("/api/settings/public", { cache: "no-store" });
        const data = res.ok ? await res.json() : {};
        if (active && data.activeSemester) {
          setSemester(data.activeSemester);
          localStorage.setItem("activeSemester", data.activeSemester);
        }
      } catch (err) {
        console.error("Gagal memuat semester aktif", err);
      }
    };

    fetchActiveSemester();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchSchedules();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchSchedules]);

  const fetchStudents = useCallback(async () => {
    if (!selectedScheduleId) {
      setStudents([]);
      return;
    }
    const sched = schedules.find((s) => s._id === selectedScheduleId);
    if (!sched) return;
    try {
      const url = `/api/volunteer/students?region=${encodeURIComponent(
        sched.region
      )}&fase=${encodeURIComponent(sched.fase)}`;
      const res = await fetch(url);
      if (!res.ok) return;
      const data = await res.json();
      setStudents(data.students || []);
    } catch (err) {
      console.error("Gagal memuat siswa", err);
    }
  }, [selectedScheduleId, schedules]);

  // --- Sync siswa untuk jadwal terpilih ---
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchStudents();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchStudents]);

  // --- Persist semester ---
  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("activeSemester", semester);
    }
  }, [semester]);

  // --- Fetch portfolio untuk schedule terpilih ---
  const refreshItems = useCallback(async () => {
    if (!selectedScheduleId) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("scheduleId", selectedScheduleId);
      params.set("semester", semester);
      const res = await fetch(`/api/volunteer/portfolio?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal memuat portofolio");
      setItems(data.portfolio || []);
    } catch (err: unknown) {
      showToast("error", getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [selectedScheduleId, semester, showToast]);

  useEffect(() => {
    const timer = setTimeout(() => {
      refreshItems();
    }, 0);
    return () => clearTimeout(timer);
  }, [refreshItems]);

  // --- Group portfolio per siswa ---
  const portfolioByStudent = useMemo(() => {
    const map: Record<string, { karya: number; items: PortfolioItem[] }> = {};
    for (const it of items) {
      const sid = studentIdOf(it);
      if (!map[sid]) map[sid] = { karya: 0, items: [] };
      map[sid].karya += 1;
      map[sid].items.push(it);
    }
    return map;
  }, [items]);

  const handleDelete = async (id: string) => {
    const isConfirmed = await showConfirm("Hapus karya siswa ini?", "Hapus Karya");
    if (!isConfirmed) return;
    try {
      const res = await fetch(`/api/volunteer/portfolio/${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menghapus");
      showToast("success", "Karya dihapus");
      setItems((prev) => prev.filter((it) => it._id !== id));
    } catch (err: unknown) {
      showToast("error", getErrorMessage(err));
    }
  };

  const selectedSchedule = schedules.find((s) => s._id === selectedScheduleId);
  const totalPages = Math.max(1, Math.ceil(students.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedStudents = students.slice((safePage - 1) * pageSize, safePage * pageSize);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedScheduleId]);

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div className={styles.headerContent}>
          <h1 className={styles.title}>Karya Siswa</h1>
          <p className={styles.subtitle}>
            Unggah dan kelola hasil karya siswa dari setiap pertemuan KBM.
          </p>
        </div>
      </div>

      <div className={styles.banner}>
        <span style={{ fontSize: 18 }}>💡</span>
        <div>
          <strong>Untuk dokumentasi KBM (foto kelas)</strong>, gunakan menu{" "}
          <Link href="/reporting" className={styles.bannerLink}>
            Dokumentasi KBM
          </Link>
          . Foto yang di-upload di sana otomatis muncul di rapor seluruh siswa kelas tersebut.
        </div>
      </div>

      <VolunteerFilterPanel title="Filter Karya Siswa">
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            value={selectedScheduleId}
            onChange={(e) => setSelectedScheduleId(e.target.value)}
          >
            <option value="">— Pilih Jadwal —</option>
            {schedules.filter((s) => s.semester === semester).map((s) => (
              <option key={s._id} value={s._id}>
                {s.region} — {s.fase} ({formatSemester(s.semester, semesterLabels)})
              </option>
            ))}
          </select>

          <div className={styles.statsBox}>
            <div className={styles.statItem}>
              <span className={styles.statLabel}>Total Karya</span>
              <span className={styles.statValue}>{items.length}</span>
            </div>
            <div className={styles.statDivider} />
            <div className={styles.statItem}>
              <span className={styles.statLabel}>Siswa</span>
              <span className={styles.statValue}>{students.length}</span>
            </div>
          </div>
        </div>
      </VolunteerFilterPanel>

      {!selectedScheduleId ? (
        <div className={styles.empty}>
          Pilih jadwal mengajar dulu di toolbar di atas.
        </div>
      ) : students.length === 0 ? (
        <div className={styles.empty}>Belum ada siswa di jadwal ini.</div>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th style={{ width: 50 }}>#</th>
                <th>Nama Siswa</th>
                <th style={{ width: 120, textAlign: "center" }}>Karya</th>
                <th style={{ width: 240, textAlign: "right" }}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={4} className={styles.tableLoading}>
                    <div className={styles.loading}>
                      <Spinner />
                      <p>Memuat...</p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedStudents.map((s, i) => {
                  const stat = portfolioByStudent[s._id] || { karya: 0, items: [] };
                  return (
                    <tr key={s._id}>
                      <td className={styles.tdMuted}>{(safePage - 1) * pageSize + i + 1}</td>
                      <td>
                        <div className={styles.studentName}>{s.name}</div>
                        <div className={styles.studentMeta}>
                          {s.region} · {s.fase}
                        </div>
                      </td>
                      <td style={{ textAlign: "center" }}>
                        <CountPill count={stat.karya} />
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          className={styles.btnGhost}
                          onClick={() => setDetailFor(s)}
                          disabled={stat.items.length === 0}
                        >
                          Lihat ({stat.items.length})
                        </button>
                        <button
                          className={styles.btnUpload}
                          onClick={() => setUploadFor(s)}
                        >
                          + Upload
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          <AdminPagination
            page={safePage}
            totalItems={students.length}
            itemsPerPage={pageSize}
            onPageChange={setCurrentPage}
          />
        </div>
      )}

      {/* MODAL: Upload */}
      {uploadFor && selectedSchedule && (
        <PortfolioFormModal
          schedule={selectedSchedule}
          student={uploadFor}
          onClose={() => setUploadFor(null)}
          onSaved={() => {
            setUploadFor(null);
            refreshItems();
            showToast("success", "Karya tersimpan");
          }}
          onError={(msg) => showToast("error", msg)}
        />
      )}

      {/* MODAL: Detail per siswa */}
      {detailFor && (
        <StudentPortfolioModal
          student={detailFor}
          items={portfolioByStudent[detailFor._id]?.items || []}
          onClose={() => setDetailFor(null)}
          onDelete={async (id) => {
            await handleDelete(id);
            const remaining = (portfolioByStudent[detailFor._id]?.items || []).filter(
              (it) => it._id !== id
            );
            if (remaining.length === 0) setDetailFor(null);
          }}
          onAddNew={() => {
            setDetailFor(null);
            setUploadFor(detailFor);
          }}
        />
      )}

      {toast && (
        <ToastNotification message={toast.text} type={toast.type} onClose={() => setToast(null)} />
      )}
    </div>
  );
}

// ------------------------------------------------------------
// Count pill
// ------------------------------------------------------------
function CountPill({ count }: { count: number }) {
  if (count === 0) {
    return <span className={styles.countZero}>—</span>;
  }
  return <span className={`${styles.countPill} ${styles.countKarya}`}>{count}</span>;
}

// ------------------------------------------------------------
// Modal: detail karya per siswa
// ------------------------------------------------------------
function StudentPortfolioModal({
  student,
  items,
  onClose,
  onDelete,
  onAddNew,
}: {
  student: StudentLite;
  items: PortfolioItem[];
  onClose: () => void;
  onDelete: (id: string) => void;
  onAddNew: () => void;
}) {
  const [photoViewer, setPhotoViewer] = useState<{
    photos: string[];
    index: number;
    title: string;
  } | null>(null);
  const [failedDriveThumbs, setFailedDriveThumbs] = useState<Record<string, boolean>>({});
  const totalPhotos = items.reduce(
    (total, item) => total + getPortfolioPhotos(item).length,
    0
  );
  const totalPdfs = items.reduce(
    (total, item) => total + getPortfolioPdfs(item).length,
    0
  );
  const totalLinks = items.reduce(
    (total, item) => total + (getPortfolioExternalLink(item) ? 1 : 0),
    0
  );

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        className={styles.modal}
        style={{ maxWidth: 720 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHead}>
          <div>
            <h2 className={styles.modalTitle}>{student.name}</h2>
            <p className={styles.modalDesc}>
              {student.region} · {student.fase} · {items.length} karya
              {totalPhotos > 0 ? ` · ${totalPhotos} foto` : ""}
              {totalPdfs > 0 ? ` · ${totalPdfs} PDF` : ""}
              {totalLinks > 0 ? ` · ${totalLinks} link` : ""}
            </p>
          </div>
          <button className={styles.modalSubmit} style={{ flex: "0 0 auto" }} onClick={onAddNew}>
            + Tambah
          </button>
        </div>

        {items.length === 0 ? (
          <div className={styles.empty}>Belum ada karya untuk siswa ini.</div>
        ) : (
          <div className={styles.detailGrid}>
            {items.map((it) => {
              const itemPhotos = getPortfolioPhotos(it);
              const itemPdfs = getPortfolioPdfs(it);
              const externalLink = getPortfolioExternalLink(it);
              const previewSrc = itemPhotos[0] || "";
              const driveThumb =
                !previewSrc && externalLink && !failedDriveThumbs[it._id]
                  ? getGoogleDriveThumbnailUrl(externalLink, 600)
                  : null;
              const isDrive = isGoogleDriveUrl(externalLink);
              return (
                <div key={it._id} className={styles.detailCard}>
                  {previewSrc ? (
                    <button
                      type="button"
                      className={styles.detailThumb}
                      onClick={() => setPhotoViewer({ photos: itemPhotos, index: 0, title: it.title })}
                      aria-label={`Perbesar foto ${it.title}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={previewSrc} alt={it.title} />
                    </button>
                  ) : driveThumb && externalLink ? (
                    <a
                      href={externalLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.detailThumb}
                      aria-label={`Buka ${it.title}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={driveThumb}
                        alt={it.title}
                        onError={() =>
                          setFailedDriveThumbs((prev) => ({ ...prev, [it._id]: true }))
                        }
                      />
                    </a>
                  ) : itemPdfs.length > 0 ? (
                    <a
                      href={itemPdfs[0]}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${styles.detailThumb} ${styles.detailThumbPdf}`}
                      aria-label={`Buka PDF ${it.title}`}
                    >
                      <span className={styles.detailThumbLinkIcon}>📄</span>
                      <span className={styles.detailThumbLinkLabel}>
                        Dokumen PDF{itemPdfs.length > 1 ? ` (${itemPdfs.length})` : ""}
                      </span>
                    </a>
                  ) : externalLink ? (
                    <a
                      href={externalLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${styles.detailThumb} ${styles.detailThumbLink}`}
                      aria-label={`Buka link ${it.title}`}
                    >
                      <span className={styles.detailThumbLinkIcon}>🔗</span>
                      <span className={styles.detailThumbLinkLabel}>
                        {isDrive ? "Google Drive" : "Link Eksternal"}
                      </span>
                    </a>
                  ) : (
                    <div className={styles.detailThumb}>
                      <span>Tanpa preview</span>
                    </div>
                  )}
                  <div className={styles.detailBody}>
                    <div className={styles.badgeRow}>
                      <span className={`${styles.badge} ${styles.badgeKarya}`}>Karya</span>
                      {it.week && (
                        <span className={`${styles.badge} ${styles.badgeMeta}`}>
                          Pekan {it.week}
                        </span>
                      )}
                      {itemPhotos.length > 1 && (
                        <span className={`${styles.badge} ${styles.badgeMeta}`}>
                          {itemPhotos.length} foto
                        </span>
                      )}
                      {itemPdfs.length > 0 && (
                        <span className={`${styles.badge} ${styles.badgePdf}`}>
                          {itemPdfs.length > 1 ? `${itemPdfs.length} PDF` : "PDF"}
                        </span>
                      )}
                      {externalLink && (
                        <span className={`${styles.badge} ${styles.badgeLink}`}>
                          {isDrive ? "Google Drive" : "Link"}
                        </span>
                      )}
                    </div>
                    <div className={styles.cardTitle}>{it.title}</div>
                    {it.description && (
                      <div className={styles.studentMeta} style={{ marginTop: 4 }}>
                        {it.description}
                      </div>
                    )}
                    <div className={styles.cardActions} style={{ padding: "10px 0 0" }}>
                      {itemPhotos.length > 0 && (
                        <button
                          type="button"
                          className={styles.linkBtn}
                          onClick={() => setPhotoViewer({ photos: itemPhotos, index: 0, title: it.title })}
                        >
                          Lihat Foto
                        </button>
                      )}
                      {itemPdfs.map((pdfUrl, pdfIdx) => (
                        <a
                          key={pdfUrl}
                          href={pdfUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.linkBtnPdf}
                        >
                          {itemPdfs.length > 1 ? `PDF ${pdfIdx + 1} ↗` : "Buka PDF ↗"}
                        </a>
                      ))}
                      {externalLink && (
                        <a
                          href={externalLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.linkBtnDrive}
                        >
                          {isDrive ? "Buka Drive ↗" : "Buka Link ↗"}
                        </a>
                      )}
                      <button
                        className={styles.deleteBtn}
                        onClick={() => onDelete(it._id)}
                        aria-label="Hapus"
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                        </svg>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className={styles.modalActions} style={{ marginTop: 16 }}>
          <button type="button" className={styles.modalCancel} onClick={onClose}>
            Tutup
          </button>
        </div>

        {photoViewer && (
          <div className={styles.photoViewerOverlay} onClick={() => setPhotoViewer(null)}>
            <div className={styles.photoViewer} onClick={(event) => event.stopPropagation()}>
              <button type="button" className={styles.photoViewerClose} onClick={() => setPhotoViewer(null)} aria-label="Tutup foto">×</button>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoViewer.photos[photoViewer.index]} alt={`${photoViewer.title} foto ${photoViewer.index + 1}`} />
              {photoViewer.photos.length > 1 && (
                <>
                  <button type="button" className={`${styles.photoViewerNav} ${styles.photoViewerPrev}`} onClick={() => setPhotoViewer((current) => current && ({ ...current, index: (current.index - 1 + current.photos.length) % current.photos.length }))} aria-label="Foto sebelumnya">‹</button>
                  <button type="button" className={`${styles.photoViewerNav} ${styles.photoViewerNext}`} onClick={() => setPhotoViewer((current) => current && ({ ...current, index: (current.index + 1) % current.photos.length }))} aria-label="Foto berikutnya">›</button>
                  <span className={styles.photoViewerCounter}>{photoViewer.index + 1} / {photoViewer.photos.length}</span>
                  <div className={styles.photoViewerDots}>
                    {photoViewer.photos.map((_, index) => (
                      <button key={index} type="button" className={`${styles.photoViewerDot} ${index === photoViewer.index ? styles.photoViewerDotActive : ""}`} onClick={() => setPhotoViewer((current) => current && ({ ...current, index }))} aria-label={`Tampilkan foto ${index + 1}`} />
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Modal: upload form (siswa di-pre-fill)
// ------------------------------------------------------------
function PortfolioFormModal({
  schedule,
  student,
  onClose,
  onSaved,
  onError,
}: {
  schedule: ScheduleLite;
  student: StudentLite;
  onClose: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const semesterLabels = useSemesterLabels();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [externalLink, setExternalLink] = useState("");
  const [week, setWeek] = useState<string>(String(schedule.activeWeek || ""));
  const [date, setDate] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const setCompressedPhoto = async (dataUrl: string) => {
    const compressed = await compressDataUrl(dataUrl);
    setPhotos((current) => current.length < 4 ? [...current, compressed] : current);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    if (photos.length + files.length > 4) {
      onError("Maksimal 4 foto per karya.");
      return;
    }
    if (files.some((file) => !file.type.startsWith("image/"))) {
      onError("File harus berupa foto.");
      return;
    }
    if (files.some((file) => file.size > 8 * 1024 * 1024)) {
      onError("Ukuran foto maksimal 8MB.");
      return;
    }
    Promise.all(files.map((file) => new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    }).then(compressDataUrl)))
      .then((nextPhotos) => setPhotos((current) => [...current, ...nextPhotos].slice(0, 4)))
      .catch(() => onError("Foto gagal dibaca."));
  };

  const handlePdfChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    if (pdfFiles.length + files.length > 2) {
      onError("Maksimal 2 file PDF per karya.");
      return;
    }
    if (files.some((file) => file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf"))) {
      onError("File harus berformat PDF.");
      return;
    }
    if (files.some((file) => file.size > 8 * 1024 * 1024)) {
      onError("Ukuran file PDF maksimal 8MB.");
      return;
    }
    setPdfFiles((current) => [...current, ...files].slice(0, 2));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedLink = normalizeExternalLinkInput(externalLink);
    if (!title.trim()) {
      onError("Judul karya wajib diisi.");
      return;
    }
    if (photos.length === 0 && pdfFiles.length === 0 && !normalizedLink) {
      onError("Unggah minimal 1 foto/PDF atau isi link Google Drive.");
      return;
    }
    if (normalizedLink && !isValidHttpUrl(normalizedLink)) {
      onError("Link Google Drive harus berupa URL http:// atau https:// yang valid.");
      return;
    }
    setSubmitting(true);
    try {
      let fileUrls: string[] = [];
      if (photos.length > 0) {
        const files = photos.map((photo, index) =>
          dataUrlToFile(photo, `karya-${student._id}-${Date.now()}-${index + 1}.jpg`)
        );
        const uploaded = await uploadFiles("portfolioFile", { files });
        fileUrls = uploaded.map((file) => file.ufsUrl).filter(Boolean);
        if (fileUrls.length !== files.length) throw new Error("Foto gagal di-upload.");
      }

      let pdfUrls: string[] = [];
      if (pdfFiles.length > 0) {
        const uploadedPdfs = await uploadFiles("portfolioFile", { files: pdfFiles });
        pdfUrls = uploadedPdfs.map((file) => file.ufsUrl).filter(Boolean);
        if (pdfUrls.length !== pdfFiles.length) throw new Error("File PDF gagal di-upload.");
      }

      const hasPhotos = fileUrls.length > 0;
      const hasPdfs = pdfUrls.length > 0;
      const hasUploaded = hasPhotos || hasPdfs;
      const body: Record<string, unknown> = {
        studentId: student._id,
        scheduleId: schedule._id,
        title: title.trim(),
        description: description.trim() || undefined,
        fileUrl: fileUrls[0] || pdfUrls[0] || normalizedLink,
        fileUrls,
        pdfUrls,
        externalLink: normalizedLink || undefined,
        thumbnailUrl: hasPhotos ? fileUrls[0] : undefined,
        mimeHint: hasPhotos ? "image/jpeg" : hasPdfs ? "application/pdf" : undefined,
        storageType: hasUploaded ? "UPLOADTHING" : "EXTERNAL_LINK",
      };
      if (week) body.week = Number(week);
      if (date) body.date = date;

      const res = await fetch("/api/volunteer/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan");
      onSaved();
    } catch (err: unknown) {
      onError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {cameraOpen && (
        <CameraModal
          label="KAMERA KARYA SISWA"
          onCapture={(dataUrl) => void setCompressedPhoto(dataUrl)}
          onClose={() => setCameraOpen(false)}
        />
      )}
      <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <h2 className={styles.modalTitle}>Tambah Karya Siswa</h2>
        <p className={styles.modalDesc}>
          <strong>{student.name}</strong> · {schedule.region} — {schedule.fase} ·{" "}
          {formatSemester(schedule.semester, semesterLabels)}
        </p>

        <form onSubmit={handleSubmit}>
          <div className={styles.field}>
            <label className={styles.label}>Judul Karya</label>
            <input
              className={styles.modalInput}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="contoh: Lukisan jari pertemuan ke-3"
              required
            />
          </div>

          <div className={styles.field}>
            <label className={styles.label}>
              Link Google Drive <span className={styles.labelOptional}>(Opsional)</span>
            </label>
            <input
              type="text"
              inputMode="url"
              className={styles.modalInput}
              value={externalLink}
              onChange={(e) => setExternalLink(e.target.value)}
              placeholder="https://drive.google.com/..."
            />
            <span className={styles.photoHint}>
              Tempel link file Google Drive / Google Slides (set akses ke Publik agar gambar/halaman tampil otomatis di rapor).
            </span>
          </div>

          <div className={styles.field}>
            <label className={styles.label}>
              File PDF Karya <span className={styles.labelOptional}>(Opsional)</span>
            </label>
            <input
              ref={pdfInputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              onChange={handlePdfChange}
            />
            {pdfFiles.length > 0 && (
              <div className={styles.pdfList}>
                {pdfFiles.map((file, index) => (
                  <div className={styles.pdfChip} key={`${file.name}-${index}`}>
                    <span className={styles.pdfChipName}>📄 {file.name}</span>
                    <button
                      type="button"
                      className={styles.pdfChipRemove}
                      onClick={() =>
                        setPdfFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))
                      }
                      aria-label={`Hapus PDF ${file.name}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            {pdfFiles.length < 2 && (
              <button
                type="button"
                className={styles.pdfUploadBtn}
                onClick={() => pdfInputRef.current?.click()}
              >
                <span>📄</span> Pilih File PDF (seluruh halaman otomatis ikut tampil di rapor)
              </button>
            )}
            <span className={styles.photoHint}>
              {pdfFiles.length}/2 file PDF · maks. 8MB per file.
            </span>
          </div>

          <div className={styles.field}>
            <label className={styles.label}>
              Foto Karya <span className={styles.labelOptional}>(Opsional)</span>
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={handleFileChange}
            />
            {photos.length > 0 && (
              <div className={styles.photoPreviewGrid}>
                {photos.map((photo, index) => (
                  <div className={styles.photoPreview} key={index}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photo} alt={`Preview karya siswa ${index + 1}`} />
                    <button type="button" onClick={() => setPhotos((current) => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Hapus foto ${index + 1}`}>×</button>
                  </div>
                ))}
              </div>
            )}
            {photos.length < 4 && (
              <div className={styles.photoSourceGrid}>
                <button type="button" onClick={() => setCameraOpen(true)}>
                  <span className={styles.photoSourceIcon}>📷</span>
                  Kamera
                </button>
                <button type="button" onClick={() => fileInputRef.current?.click()}>
                  <span className={styles.photoSourceIcon}>🖼️</span>
                  Galeri
                </button>
              </div>
            )}
            <span className={styles.photoHint}>
              {photos.length}/4 foto · maks. 8MB/foto. Minimal isi foto, file PDF, atau link Google Drive.
            </span>
          </div>

          <div className={styles.fieldRow}>
            <div className={styles.field}>
              <label className={styles.label}>Pekan Ke-</label>
              <input
                type="number"
                min={1}
                className={styles.modalInput}
                value={week}
                onChange={(e) => setWeek(e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Tanggal</label>
              <input
                type="date"
                className={styles.modalInput}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>

          <div className={styles.field}>
            <label className={styles.label}>Catatan</label>
            <textarea
              className={`${styles.modalInput} ${styles.modalTextarea}`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="contoh: hasil eksplorasi finger painting tema laut"
            />
          </div>

          <div className={styles.modalActions}>
            <button type="button" className={styles.modalCancel} onClick={onClose}>
              Batal
            </button>
            <button type="submit" className={styles.modalSubmit} disabled={submitting}>
              {submitting ? "Menyimpan..." : "Simpan Karya"}
            </button>
          </div>
        </form>
      </div>
      </div>
    </>
  );
}
