import { buildVerifyDeepLink } from '../services/certificateHallExport';
import {
  drawCollegeLogoMedallion,
  loadPdfDeps,
  loadQrModule,
  loadXlsx,
  prepareBrandingMap,
  type StudentDmcCard,
} from '../services/reportExport';
import type { CollegeBrandingAssets, ExaminationRecord } from '../types/domain';

export interface DispatchStorageState {
  /** key: `${college_id}::${student_id}` or `${college_id}::${year_level}::${roll_no}` -> raw phone */
  phones: Record<string, string>;
  /** key: `${exam_id}::${college_id}::${student_id}` -> ISO timestamp */
  sent_at: Record<string, string>;
}

export const DISPATCH_STORAGE_KEY = 'hed_result_dispatch_v1';

export function readDispatchState(): DispatchStorageState {
  try {
    const raw = window.localStorage.getItem(DISPATCH_STORAGE_KEY);
    if (!raw) return { phones: {}, sent_at: {} };
    const parsed = JSON.parse(raw) as Partial<DispatchStorageState>;
    return {
      phones: parsed.phones && typeof parsed.phones === 'object' ? parsed.phones : {},
      sent_at: parsed.sent_at && typeof parsed.sent_at === 'object' ? parsed.sent_at : {},
    };
  } catch {
    return { phones: {}, sent_at: {} };
  }
}

export function writeDispatchState(state: DispatchStorageState): void {
  try {
    window.localStorage.setItem(DISPATCH_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function phoneKeyForCard(card: StudentDmcCard): string {
  return `${card.college_id}::${card.student_id}`;
}

export function sentKeyForCard(card: StudentDmcCard): string {
  return `${card.exam_id}::${card.college_id}::${card.student_id}`;
}

/**
 * Normalizes Pakistani mobile numbers into digits for WhatsApp (`923XXXXXXXXX`) and SMS (`03XXXXXXXXX`).
 */
export function normalizePakistanPhone(raw: string): { waDigits: string; smsLocal: string; valid: boolean } {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return { waDigits: '', smsLocal: '', valid: false };
  if (digits.startsWith('923') && digits.length === 12) {
    return { waDigits: digits, smsLocal: `0${digits.slice(2)}`, valid: true };
  }
  if (digits.startsWith('00923') && digits.length === 14) {
    const wa = digits.slice(2);
    return { waDigits: wa, smsLocal: `0${wa.slice(2)}`, valid: true };
  }
  if (digits.startsWith('03') && digits.length === 11) {
    return { waDigits: `92${digits.slice(1)}`, smsLocal: digits, valid: true };
  }
  if (digits.startsWith('3') && digits.length === 10) {
    return { waDigits: `92${digits}`, smsLocal: `0${digits}`, valid: true };
  }
  // Fallback for international/other length
  return { waDigits: digits, smsLocal: digits, valid: digits.length >= 10 };
}

export function buildSmsCompactText(card: StudentDmcCard, originUrl?: string): string {
  const partLabel = card.year_level === 2 ? 'Part-II' : 'Part-I';
  const url = buildVerifyDeepLink(card, originUrl);
  return `HED Sargodha Result: ${card.student_name} (Roll ${card.roll_no}, ${partLabel} ${card.class_name}) scored ${card.total_obtained_marks}/${card.total_max_marks} (${card.percentage.toFixed(1)}%) - ${card.overall_status}. Verify: ${url}`;
}

export function buildCollegePortalUrl(params: {
  examId: string;
  collegeId?: string;
  yearLevel?: 1 | 2;
  originUrl?: string;
}): string {
  const origin = params.originUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const qs = new URLSearchParams();
  if (params.examId) qs.set('exam', params.examId);
  if (params.collegeId) qs.set('college', params.collegeId);
  if (params.yearLevel) qs.set('year', String(params.yearLevel));
  return `${origin.replace(/\/+$/, '')}/#/results-lookup?${qs.toString()}`;
}

export async function exportPhoneTemplateExcel(cards: StudentDmcCard[]): Promise<void> {
  const XLSX = await loadXlsx();
  const rows = cards.slice(0, 500).map((c) => ({
    roll_no: c.roll_no,
    year_level: c.year_level,
    class_name: c.class_name,
    student_name: c.student_name,
    father_name: c.father_name,
    guardian_phone: '',
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Guardian_Contacts');
  XLSX.writeFile(wb, 'Guardian_Phone_Import_Template.xlsx');
}

export async function exportSmsGatewayCsv(params: {
  cards: StudentDmcCard[];
  phones: Record<string, string>;
  collegeName: string;
  examTitle: string;
  originUrl?: string;
}): Promise<void> {
  const header = [
    'phone',
    'roll_no',
    'year_level',
    'class_name',
    'student_name',
    'marks_obtained',
    'max_marks',
    'percentage',
    'status',
    'message',
    'verify_url',
  ];

  const escapeCsv = (val: unknown) => {
    const s = String(val ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  const lines = [header.join(',')];
  params.cards.forEach((c) => {
    const rawPhone = params.phones[phoneKeyForCard(c)] || '';
    const norm = normalizePakistanPhone(rawPhone);
    const verifyUrl = buildVerifyDeepLink(c, params.originUrl);
    const message = buildSmsCompactText(c, params.originUrl);
    lines.push(
      [
        norm.smsLocal || rawPhone,
        c.roll_no,
        c.year_level === 2 ? 'Part-II' : 'Part-I',
        c.class_name,
        c.student_name,
        c.total_obtained_marks,
        c.total_max_marks,
        c.percentage.toFixed(2),
        c.overall_status,
        message,
        verifyUrl,
      ]
        .map(escapeCsv)
        .join(',')
    );
  });

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeName = `${params.collegeName}_${params.examTitle}`.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40);
  a.download = `SMS_Gateway_Export_${safeName}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function exportNoticeBoardQrPosterPdf(params: {
  exam: ExaminationRecord;
  collegeId: string;
  collegeName: string;
  paperSize: 'a4' | 'a3';
  splitPartQrs: boolean;
  customNote: string;
  originUrl?: string;
  brandingByCollege?: Record<string, CollegeBrandingAssets>;
}): Promise<void> {
  const [{ jsPDF }, qrMod, brandingMap] = await Promise.all([
    loadPdfDeps(),
    loadQrModule(),
    prepareBrandingMap(
      params.collegeId ? ([{ college_id: params.collegeId }] as StudentDmcCard[]) : [],
      params.brandingByCollege
    ),
  ]);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: params.paperSize,
  });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const scale = params.paperSize === 'a3' ? 1.414 : 1;
  const brand = brandingMap.get(params.collegeId);

  // Outer institutional border
  doc.setFillColor(248, 250, 252);
  doc.rect(0, 0, pageW, pageH, 'F');

  doc.setDrawColor(15, 41, 74);
  doc.setLineWidth(4 * scale);
  doc.rect(18 * scale, 18 * scale, pageW - 36 * scale, pageH - 36 * scale);
  doc.setDrawColor(21, 128, 61);
  doc.setLineWidth(1.5 * scale);
  doc.rect(25 * scale, 25 * scale, pageW - 50 * scale, pageH - 50 * scale);

  // Header band
  doc.setFillColor(15, 41, 74);
  doc.rect(25 * scale, 25 * scale, pageW - 50 * scale, 138 * scale, 'F');
  doc.setFillColor(21, 128, 61);
  doc.rect(25 * scale, 163 * scale, pageW - 50 * scale, 6 * scale, 'F');

  if (brand?.logo) {
    try {
      drawCollegeLogoMedallion(doc, pageW / 2, 67 * scale, 30 * scale, brand.logo);
    } catch {
      // ignore
    }
  }

  const headTextY = brand?.logo ? 116 * scale : 66 * scale;
  doc.setTextColor(134, 239, 172);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5 * scale);
  doc.text('HIGHER EDUCATION DEPARTMENT PUNJAB · DISTRICT SARGODHA', pageW / 2, headTextY, {
    align: 'center',
  });

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18 * scale);
  doc.text(params.collegeName.toUpperCase(), pageW / 2, headTextY + 24 * scale, {
    align: 'center',
    maxWidth: pageW - 90 * scale,
  });

  // Title banner
  doc.setTextColor(15, 41, 74);
  doc.setFontSize(22 * scale);
  doc.setFont('helvetica', 'bold');
  doc.text('CHECK YOUR RESULT ONLINE', pageW / 2, 218 * scale, { align: 'center' });

  doc.setFontSize(13 * scale);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(
    `${params.exam.exam_title} (${params.exam.academic_session})`,
    pageW / 2,
    240 * scale,
    { align: 'center' }
  );

  // QR section
  const qrTopY = 272 * scale;
  if (qrMod) {
    if (params.splitPartQrs) {
      const boxW = 205 * scale;
      const qrSize = 165 * scale;
      const gap = 36 * scale;
      const startX = pageW / 2 - boxW - gap / 2;

      const partItems: Array<{ label: string; sub: string; year: 1 | 2; x: number }> = [
        { label: 'PART-I RESULT', sub: '1st Year / Intermediate Part-I', year: 1, x: startX },
        { label: 'PART-II RESULT', sub: '2nd Year / Intermediate Part-II', year: 2, x: startX + boxW + gap },
      ];

      for (const item of partItems) {
        const url = buildCollegePortalUrl({
          examId: params.exam.exam_id,
          collegeId: params.collegeId,
          yearLevel: item.year,
          originUrl: params.originUrl,
        });
        const dataUrl = await qrMod.toDataURL(url, { width: 500, margin: 1 });

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(1.2 * scale);
        doc.roundedRect(item.x, qrTopY, boxW, 232 * scale, 10 * scale, 10 * scale, 'FD');

        doc.setFillColor(21, 128, 61);
        doc.roundedRect(item.x + 14 * scale, qrTopY + 12 * scale, boxW - 28 * scale, 24 * scale, 4 * scale, 4 * scale, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11 * scale);
        doc.text(item.label, item.x + boxW / 2, qrTopY + 28 * scale, { align: 'center' });

        doc.addImage(dataUrl, 'PNG', item.x + (boxW - qrSize) / 2, qrTopY + 46 * scale, qrSize, qrSize);

        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5 * scale);
        doc.text(item.sub, item.x + boxW / 2, qrTopY + 222 * scale, { align: 'center' });
      }
    } else {
      const mainUrl = buildCollegePortalUrl({
        examId: params.exam.exam_id,
        collegeId: params.collegeId,
        originUrl: params.originUrl,
      });
      const dataUrl = await qrMod.toDataURL(mainUrl, { width: 600, margin: 1 });
      const boxSz = 260 * scale;
      const qrSz = 216 * scale;
      const bx = pageW / 2 - boxSz / 2;

      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(15, 41, 74);
      doc.setLineWidth(1.5 * scale);
      doc.roundedRect(bx, qrTopY, boxSz, boxSz + 18 * scale, 12 * scale, 12 * scale, 'FD');
      doc.addImage(dataUrl, 'PNG', pageW / 2 - qrSz / 2, qrTopY + 14 * scale, qrSz, qrSz);

      doc.setTextColor(21, 128, 61);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5 * scale);
      doc.text('SCAN WITH ANY PHONE CAMERA', pageW / 2, qrTopY + boxSz + 6 * scale, { align: 'center' });
    }
  }

  // Instructions block
  const instY = 556 * scale;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(52 * scale, instY, pageW - 104 * scale, 114 * scale, 8 * scale, 8 * scale, 'FD');

  doc.setTextColor(15, 41, 74);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5 * scale);
  doc.text('HOW TO CHECK YOUR RESULT IN 3 EASY STEPS', 70 * scale, instY + 24 * scale);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10 * scale);
  doc.setTextColor(51, 65, 85);
  doc.text('1. Open your mobile phone camera and scan the QR code above.', 70 * scale, instY + 46 * scale);
  doc.text('2. Select your Part (Part-I or Part-II) and Class (if same roll no exists in both parts).', 70 * scale, instY + 65 * scale);
  doc.text('3. Enter your Roll Number to view and download your verified Detailed Marks Sheet.', 70 * scale, instY + 84 * scale);
  if (params.customNote.trim()) {
    doc.setTextColor(21, 128, 61);
    doc.setFont('helvetica', 'bold');
    doc.text(params.customNote.trim(), 70 * scale, instY + 102 * scale, { maxWidth: pageW - 140 * scale });
  }

  // Direct link line
  const portalUrl = buildCollegePortalUrl({
    examId: params.exam.exam_id,
    collegeId: params.collegeId,
    originUrl: params.originUrl,
  });
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2 * scale);
  doc.text(portalUrl, pageW / 2, 694 * scale, { align: 'center', maxWidth: pageW - 90 * scale });

  // Signatures
  const sigY = pageH - 68 * scale;
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.9 * scale);
  doc.line(70 * scale, sigY, 220 * scale, sigY);
  doc.line(pageW - 220 * scale, sigY, pageW - 70 * scale, sigY);
  doc.setTextColor(15, 41, 74);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5 * scale);
  doc.text('Controller of Examinations', 145 * scale, sigY + 14 * scale, { align: 'center' });
  doc.text('Principal', pageW - 145 * scale, sigY + 14 * scale, { align: 'center' });

  doc.setFontSize(7.5 * scale);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text('Official Notice-Board Display Poster · HED District Sargodha Examination Portal', pageW / 2, pageH - 32 * scale, {
    align: 'center',
  });

  const safeCollege = params.collegeName.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 30);
  doc.save(`QR_Result_Poster_${safeCollege}_${params.paperSize.toUpperCase()}.pdf`);
}
