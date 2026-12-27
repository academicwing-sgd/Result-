import type { CollegeBrandingAssets, StudentRecord } from '../types/domain';
import {
  buildDmcReferenceCode,
  computeDivisionLabel,
  computeSubjectGrade,
  drawCollegeLogoMedallion,
  drawCornerBrackets,
  drawInstitutionalCrest,
  fitImageDimensions,
  loadPdfDeps,
  loadQrModule,
  loadXlsx,
  marksToWords,
  prepareBrandingMap,
  type StudentDmcCard,
} from './reportExport';

const PORTAL_FOOTER = 'Developed & Maintained by Focal Person District.SGD, Academic Wing HED.';

export interface RankedMeritEntry {
  rank: number;
  classRank: number;
  card: StudentDmcCard;
  division: string;
}

export function buildMeritRankings(cards: StudentDmcCard[], options: { passedOnly?: boolean } = {}): RankedMeritEntry[] {
  const pool = options.passedOnly ? cards.filter((c) => c.overall_status === 'PASS') : [...cards];

  const sortFn = (a: StudentDmcCard, b: StudentDmcCard) => {
    const aPass = a.overall_status === 'PASS' ? 1 : 0;
    const bPass = b.overall_status === 'PASS' ? 1 : 0;
    if (bPass !== aPass) return bPass - aPass;
    if (b.percentage !== a.percentage) return b.percentage - a.percentage;
    if (b.total_obtained_marks !== a.total_obtained_marks) {
      return b.total_obtained_marks - a.total_obtained_marks;
    }
    return a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true });
  };

  const overallSorted = [...pool].sort(sortFn);

  // Competition ranking (1, 1, 3) for ties on percentage & obtained marks
  const overallRankMap = new Map<string, number>();
  let lastScoreKey = '';
  let lastRank = 0;
  overallSorted.forEach((card, i) => {
    const scoreKey = `${card.overall_status === 'PASS' ? 1 : 0}|${card.percentage.toFixed(2)}|${card.total_obtained_marks}`;
    const rank = scoreKey === lastScoreKey ? lastRank : i + 1;
    overallRankMap.set(card.key, rank);
    lastScoreKey = scoreKey;
    lastRank = rank;
  });

  // Per-class competition ranking
  const byClass = new Map<string, StudentDmcCard[]>();
  overallSorted.forEach((card) => {
    const clsKey = `${card.class_name}__${card.year_level}`;
    const arr = byClass.get(clsKey);
    if (arr) arr.push(card);
    else byClass.set(clsKey, [card]);
  });

  const classRankMap = new Map<string, number>();
  for (const list of byClass.values()) {
    list.sort(sortFn);
    let clsLastKey = '';
    let clsLastRank = 0;
    list.forEach((card, i) => {
      const scoreKey = `${card.overall_status === 'PASS' ? 1 : 0}|${card.percentage.toFixed(2)}|${card.total_obtained_marks}`;
      const rank = scoreKey === clsLastKey ? clsLastRank : i + 1;
      classRankMap.set(card.key, rank);
      clsLastKey = scoreKey;
      clsLastRank = rank;
    });
  }

  return overallSorted.map((card) => ({
    rank: overallRankMap.get(card.key) || 1,
    classRank: classRankMap.get(card.key) || 1,
    card,
    division: computeDivisionLabel(card.percentage, card.overall_status),
  }));
}

export function buildVerifyDeepLink(card: StudentDmcCard, originUrl?: string): string {
  const origin = originUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const ref = buildDmcReferenceCode(card);
  if (!origin) {
    return `HED-SGD|${ref}|${card.roll_no}|${card.total_obtained_marks}/${card.total_max_marks}|${card.overall_status}`;
  }
  const params = new URLSearchParams({
    exam: card.exam_id,
    college: card.college_id,
    roll: card.roll_no,
    year: String(card.year_level === 2 ? 2 : 1),
    class: card.class_id,
  });
  return `${origin.replace(/\/+$/, '')}/#/results-lookup?${params.toString()}`;
}

export function buildStudentResultShareText(
  card: StudentDmcCard,
  verifyUrl?: string
): string {
  const division = computeDivisionLabel(card.percentage, card.overall_status);
  const lines = [
    `*Official Examination Result — HED District Sargodha*`,
    `Exam: ${card.exam_title}${card.academic_session ? ` (${card.academic_session})` : ''}`,
    `College: ${card.college_name}`,
    `Student: ${card.student_name} (S/O, D/O ${card.father_name || '—'})`,
    `Roll No: ${card.roll_no} | Class: ${card.class_name}`,
    `Marks: ${card.total_obtained_marks} / ${card.total_max_marks} (${card.percentage.toFixed(2)}%)`,
    `Grade: ${card.grade}${division !== '—' ? ` | ${division}` : ''} | Result: *${card.overall_status}*`,
    `Ref: ${buildDmcReferenceCode(card)}`,
  ];
  if (verifyUrl && verifyUrl.startsWith('http')) {
    lines.push(`Verify Online: ${verifyUrl}`);
  }
  return lines.join('\n');
}

export async function exportStudentMarksheetExcel(card: StudentDmcCard): Promise<void> {
  const XLSX = await loadXlsx();
  const ref = buildDmcReferenceCode(card);
  const division = computeDivisionLabel(card.percentage, card.overall_status);
  const rows: Array<Array<string | number>> = [
    ['HIGHER EDUCATION DEPARTMENT PUNJAB · DISTRICT SARGODHA'],
    ['OFFICIAL STUDENT DETAILED MARKS SHEET'],
    [],
    ['Certificate Reference', ref, 'Examination', card.exam_title],
    ['Roll Number', card.roll_no, 'Class / Level', `${card.class_name} (${card.year_level === 2 ? 'HSSC-II' : 'HSSC-I'})`],
    ['Student Name', card.student_name, "Father's Name", card.father_name || '—'],
    ['College', card.college_name, 'Academic Session', card.academic_session || '—'],
    ...(card.registration_no ? [['Registration No.', card.registration_no, 'Status', card.verified_label || 'Verified']] : []),
    [],
    ['Sr.', 'Subject Code', 'Subject Name', 'Max Marks', 'Pass Marks', 'Obtained', 'Percentage %', 'Grade', 'Status'],
    ...card.subjects.map((sub, i) => {
      const subMax = Number(sub.max_marks || 0);
      const subObt = sub.is_absent ? null : Number(sub.marks_obtained ?? 0);
      const pct = !sub.is_absent && subMax > 0 && subObt !== null ? Number(((subObt / subMax) * 100).toFixed(1)) : 0;
      return [
        i + 1,
        sub.subject_code || '—',
        sub.subject_name,
        subMax,
        Number(sub.pass_marks || 0),
        sub.is_absent ? 'ABSENT' : sub.marks_obtained ?? '—',
        sub.is_absent || subMax <= 0 ? '—' : pct,
        computeSubjectGrade(pct, sub.computed_status),
        sub.computed_status,
      ];
    }),
    [],
    ['TOTAL MARKS', `${card.total_obtained_marks} / ${card.total_max_marks}`, 'PERCENTAGE', `${card.percentage.toFixed(2)}%`],
    ['GRADE', card.grade, 'DIVISION', division],
    ['OVERALL RESULT', card.overall_status, 'MARKS IN WORDS', marksToWords(card.total_obtained_marks)],
    [],
    [PORTAL_FOOTER],
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 18 },
    { wch: 24 },
    { wch: 28 },
    { wch: 16 },
    { wch: 12 },
    { wch: 12 },
    { wch: 14 },
    { wch: 10 },
    { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Student_Marksheet');
  const safeRoll = card.roll_no.replace(/[^a-zA-Z0-9_-]+/g, '_');
  XLSX.writeFile(wb, `HED_Sargodha_Marksheet_${safeRoll}.xlsx`);
}

function getOrdinalLabel(rank: number): string {
  const j = rank % 10;
  const k = rank % 100;
  if (j === 1 && k !== 11) return `${rank}st`;
  if (j === 2 && k !== 12) return `${rank}nd`;
  if (j === 3 && k !== 13) return `${rank}rd`;
  return `${rank}th`;
}

export interface CertificatePdfOptions {
  issuedDate?: string;
  originUrl?: string;
  batchLabel?: string;
  certificateKind?: 'MERIT' | 'ACHIEVEMENT';
  rankMap?: Map<string, { rank: number; scopeLabel: string }>;
  brandingByCollege?: Record<string, CollegeBrandingAssets>;
}

/**
 * Generates formal landscape A4 Certificates of Merit / Distinction / Achievement
 * with triple engraved border, college logo or vector crest, QR deep-link verification, and
 * strictly two signature lines: Controller of Examinations & Principal.
 */
export async function exportPositionCertificatesPdf(
  cards: StudentDmcCard[],
  options: CertificatePdfOptions = {}
): Promise<void> {
  if (cards.length === 0) return;
  const [{ jsPDF }, qrMod] = await Promise.all([loadPdfDeps(), loadQrModule()]);
  const preparedBrandingMap = await prepareBrandingMap(cards, options.brandingByCollege);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const issuedDate = options.issuedDate || new Date().toLocaleDateString('en-PK');
  const isAchievement = options.certificateKind === 'ACHIEVEMENT';

  for (let idx = 0; idx < cards.length; idx++) {
    const card = cards[idx];
    const collegeBranding = preparedBrandingMap.get(card.college_id);
    if (idx > 0) doc.addPage();

    const certRef = buildDmcReferenceCode(card);
    const rankInfo = options.rankMap?.get(card.key);
    const division = computeDivisionLabel(card.percentage, card.overall_status);
    const statusText =
      rankInfo
        ? `${getOrdinalLabel(rankInfo.rank)} POSITION`
        : card.grade === 'A+'
          ? 'DISTINCTION (A+)'
          : card.grade === 'A'
            ? 'FIRST DIVISION WITH MERIT'
            : division !== '—'
              ? division.toUpperCase()
              : card.overall_status;

    // Triple engraved ceremonial border
    doc.setDrawColor(15, 41, 74);
    doc.setLineWidth(3);
    doc.rect(20, 20, pageWidth - 40, pageHeight - 40);

    doc.setDrawColor(180, 138, 44);
    doc.setLineWidth(1.4);
    doc.rect(27, 27, pageWidth - 54, pageHeight - 54);

    doc.setDrawColor(21, 128, 61);
    doc.setLineWidth(0.7);
    doc.rect(32, 32, pageWidth - 64, pageHeight - 64);

    drawCornerBrackets(doc, 38, 38, pageWidth - 76, pageHeight - 76, 20);

    // Subtle ceremonial corner accent triangles
    doc.setFillColor(15, 41, 74);
    doc.triangle(20, 20, 56, 20, 20, 56, 'F');
    doc.triangle(pageWidth - 20, 20, pageWidth - 56, 20, pageWidth - 20, 56, 'F');
    doc.triangle(20, pageHeight - 20, 56, pageHeight - 20, 20, pageHeight - 56, 'F');
    doc.triangle(pageWidth - 20, pageHeight - 20, pageWidth - 56, pageHeight - 20, pageWidth - 20, pageHeight - 56, 'F');

    // Faint diagonal security watermark
    try {
      const GStateCtor = (doc as unknown as { GState?: new (opts: { opacity: number }) => unknown }).GState;
      const setGState = (doc as unknown as { setGState?: (s: unknown) => void }).setGState;
      if (GStateCtor && setGState) {
        doc.saveGraphicsState();
        setGState.call(doc, new GStateCtor({ opacity: 0.045 }));
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(58);
        doc.setTextColor(15, 41, 74);
        doc.text('HED SARGODHA', pageWidth / 2, pageHeight / 2 + 24, { align: 'center', angle: 24 });
        doc.restoreGraphicsState();
      }
    } catch {
      // Decorative watermark safely skipped
    }

    // Top crest & department headings
    const certLogoDrawn = collegeBranding?.logo
      ? drawCollegeLogoMedallion(doc, pageWidth / 2, 86, 27, collegeBranding.logo)
      : false;
    if (!certLogoDrawn) {
      drawInstitutionalCrest(doc, pageWidth / 2, 86, 27);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(180, 138, 44);
    doc.text('GOVERNMENT OF THE PUNJAB', pageWidth / 2, 132, { align: 'center' });

    doc.setFontSize(13.5);
    doc.setTextColor(15, 41, 74);
    doc.text('HIGHER EDUCATION DEPARTMENT · DISTRICT SARGODHA', pageWidth / 2, 150, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(71, 85, 105);
    doc.text('ACADEMIC WING · EXAMINATION & RESULT MANAGEMENT CELL', pageWidth / 2, 165, { align: 'center' });

    // Ornamental divider line
    doc.setDrawColor(197, 155, 39);
    doc.setLineWidth(1);
    doc.line(pageWidth / 2 - 170, 178, pageWidth / 2 + 170, 178);

    // Certificate Title
    doc.setFont('times', 'bold');
    doc.setFontSize(26);
    doc.setTextColor(15, 41, 74);
    doc.text(
      rankInfo
        ? 'CERTIFICATE OF MERIT & DISTINCTION'
        : isAchievement
          ? 'CERTIFICATE OF ACADEMIC ACHIEVEMENT'
          : 'CERTIFICATE OF EXCELLENCE',
      pageWidth / 2,
      210,
      { align: 'center' }
    );

    // Ribbon Badge for Rank / Distinction
    const badgeW = 210;
    const badgeX = (pageWidth - badgeW) / 2;
    doc.setFillColor(21, 128, 61);
    doc.roundedRect(badgeX, 224, badgeW, 24, 12, 12, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(255, 255, 255);
    doc.text(statusText, pageWidth / 2, 239.5, { align: 'center' });

    // Formal Citation Body
    doc.setFont('times', 'italic');
    doc.setFontSize(13);
    doc.setTextColor(51, 65, 85);
    doc.text('This is to proudly certify that', pageWidth / 2, 276, { align: 'center' });

    doc.setFont('times', 'bold');
    doc.setFontSize(24);
    doc.setTextColor(15, 41, 74);
    doc.text(card.student_name.toUpperCase(), pageWidth / 2, 306, { align: 'center' });

    // Name underline
    const nameLineW = Math.min(430, Math.max(220, doc.getTextWidth(card.student_name.toUpperCase()) + 40));
    doc.setDrawColor(197, 155, 39);
    doc.setLineWidth(0.9);
    doc.line((pageWidth - nameLineW) / 2, 313, (pageWidth + nameLineW) / 2, 313);

    doc.setFont('times', 'normal');
    doc.setFontSize(12);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `Son / Daughter of ${(card.father_name || '—').toUpperCase()}   ·   Roll No: ${card.roll_no}${card.registration_no ? `   ·   Reg: ${card.registration_no}` : ''}`,
      pageWidth / 2,
      334,
      { align: 'center' }
    );

    const scopeText = rankInfo ? ` securing ${getOrdinalLabel(rankInfo.rank)} position (${rankInfo.scopeLabel})` : '';
    const citation = `of ${card.college_name} has successfully qualified ${card.class_name} (${card.year_level === 2 ? 'HSSC-II' : 'HSSC-I'}) in ${card.exam_title}${card.academic_session ? ` (${card.academic_session})` : ''}${scopeText}, obtaining ${card.total_obtained_marks} marks out of ${card.total_max_marks} (${card.percentage.toFixed(2)}%, Grade ${card.grade}).`;
    const citationLines = doc.splitTextToSize(citation, pageWidth - 170);
    doc.setFont('times', 'normal');
    doc.setFontSize(12.2);
    doc.setTextColor(30, 41, 59);
    doc.text(citationLines, pageWidth / 2, 362, { align: 'center', lineHeightFactor: 1.45 });

    // Highlighted Achievement Strip
    const pillY = 408;
    const pillW = 470;
    const pillX = (pageWidth - pillW) / 2;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.7);
    doc.roundedRect(pillX, pillY, pillW, 42, 4, 4, 'FD');

    const stats = [
      { label: 'TOTAL MARKS', val: `${card.total_obtained_marks} / ${card.total_max_marks}` },
      { label: 'PERCENTAGE', val: `${card.percentage.toFixed(2)}%` },
      { label: 'GRADE', val: card.grade },
      { label: 'RESULT', val: card.overall_status },
    ];
    const sw = pillW / stats.length;
    stats.forEach((st, i) => {
      const sx = pillX + i * sw;
      if (i > 0) {
        doc.setDrawColor(226, 232, 240);
        doc.line(sx, pillY + 8, sx, pillY + 34);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(st.label, sx + sw / 2, pillY + 16, { align: 'center' });
      doc.setFontSize(11);
      doc.setTextColor(i === 3 && card.overall_status === 'PASS' ? 21 : 15, i === 3 && card.overall_status === 'PASS' ? 128 : 41, i === 3 && card.overall_status === 'PASS' ? 61 : 74);
      doc.text(st.val, sx + sw / 2, pillY + 33, { align: 'center' });
    });

    // Bottom Left: Scannable QR Code
    const qrBoxX = 64;
    const qrBoxY = pageHeight - 122;
    const qrSize = 54;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(qrBoxX, qrBoxY, qrSize + 8, qrSize + 13, 3, 3, 'FD');

    const verifyUrl = buildVerifyDeepLink(card, options.originUrl);
    if (qrMod && typeof qrMod.toDataURL === 'function') {
      try {
        const dataUrl = await qrMod.toDataURL(verifyUrl, {
          width: 160,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: '#0F294A', light: '#FFFFFF' },
        });
        doc.addImage(dataUrl, 'PNG', qrBoxX + 4, qrBoxY + 3, qrSize, qrSize);
      } catch {
        // Fallback label handled below
      }
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.5);
    doc.setTextColor(15, 41, 74);
    doc.text('SCAN TO VERIFY', qrBoxX + (qrSize + 8) / 2, qrBoxY + qrSize + 9.5, { align: 'center' });

    // Strictly Two Signature Lines: Controller of Examinations & Principal
    const sigY = pageHeight - 86;
    const leftSigCenter = pageWidth * 0.36;
    const rightSigCenter = pageWidth * 0.72;
    [
      {
        cx: leftSigCenter,
        title: 'Controller of Examinations',
        sub: 'College Examination Cell',
        image: collegeBranding?.ctrlSig || null,
      },
      {
        cx: rightSigCenter,
        title: 'Principal Signature & Stamp',
        sub: 'Official Seal Required',
        image: collegeBranding?.prinSig || null,
      },
    ].forEach((sig) => {
      if (sig.image) {
        try {
          const fit = fitImageDimensions(sig.image, 136, 38);
          doc.addImage(
            sig.image.dataUrl,
            sig.image.format,
            sig.cx - fit.w / 2,
            sigY - 3 - fit.h,
            fit.w,
            fit.h,
            undefined,
            'FAST'
          );
        } catch {
          // Leave blank signature line if rendering fails
        }
      }
      doc.setDrawColor(71, 85, 105);
      doc.setLineWidth(0.8);
      doc.line(sig.cx - 88, sigY, sig.cx + 88, sigY);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(15, 23, 42);
      doc.text(sig.title, sig.cx, sigY + 12, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(100, 116, 139);
      doc.text(sig.sub, sig.cx, sigY + 21, { align: 'center' });
    });

    // Bottom Reference Footer
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(PORTAL_FOOTER, 64, pageHeight - 38);
    doc.setFont('courier', 'normal');
    doc.setFontSize(6.5);
    doc.text(`Ref: ${certRef}  ·  Issued: ${issuedDate}`, pageWidth - 64, pageHeight - 38, {
      align: 'right',
    });
  }

  const fileLabel =
    cards.length === 1
      ? `HED_Sargodha_Certificate_${cards[0].roll_no.replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`
      : `HED_Sargodha_Merit_Certificates_${(options.batchLabel || 'Top_Positions').replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`;
  doc.save(fileLabel);
}

export async function exportMeritListExcel(
  cards: StudentDmcCard[],
  options: {
    title?: string;
    examTitle?: string;
    scopeName?: string;
    topLimit?: number;
    passedOnly?: boolean;
  } = {}
): Promise<void> {
  if (cards.length === 0) return;
  const XLSX = await loadXlsx();
  const ranked = buildMeritRankings(cards, { passedOnly: options.passedOnly ?? false });
  const limited =
    options.topLimit && options.topLimit > 0 ? ranked.slice(0, options.topLimit) : ranked;

  const wb = XLSX.utils.book_new();

  // Summary Tab
  const passCount = cards.filter((c) => c.overall_status === 'PASS').length;
  const failCount = cards.filter((c) => c.overall_status !== 'PASS').length;
  const topScore = ranked[0]?.card;
  const summaryRows: Array<Array<string | number>> = [
    ['HIGHER EDUCATION DEPARTMENT PUNJAB · DISTRICT SARGODHA'],
    [options.title || 'OFFICIAL MERIT LIST & POSITION HOLDERS'],
    [],
    ['Examination', options.examTitle || cards[0].exam_title],
    ['Scope / College', options.scopeName || cards[0].college_name],
    ['Total Candidates', cards.length],
    ['Passed Candidates', passCount],
    ['Compartment / Fail / Absent', failCount],
    ['Pass Percentage', `${cards.length > 0 ? ((passCount / cards.length) * 100).toFixed(2) : '0.00'}%`],
    [
      'Highest Scorer',
      topScore
        ? `${topScore.student_name} (Roll ${topScore.roll_no}) — ${topScore.total_obtained_marks}/${topScore.total_max_marks} (${topScore.percentage.toFixed(2)}%)`
        : '—',
    ],
    [],
    [PORTAL_FOOTER],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 28 }, { wch: 52 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  // Overall Merit List Tab
  const meritHeader = [
    'Overall Rank',
    'Class Rank',
    'Roll No',
    'Student Name',
    "Father's Name",
    'College',
    'Class',
    'Year',
    'Marks Obtained',
    'Total Max',
    'Percentage %',
    'Grade',
    'Division',
    'Result Status',
    'Reference Code',
  ];
  const meritRows = limited.map((entry) => [
    entry.rank,
    entry.classRank,
    entry.card.roll_no,
    entry.card.student_name,
    entry.card.father_name || '—',
    entry.card.college_name,
    entry.card.class_name,
    entry.card.year_level === 2 ? 'HSSC-II' : 'HSSC-I',
    entry.card.total_obtained_marks,
    entry.card.total_max_marks,
    Number(entry.card.percentage.toFixed(2)),
    entry.card.grade,
    entry.division,
    entry.card.overall_status,
    buildDmcReferenceCode(entry.card),
  ]);
  const wsMerit = XLSX.utils.aoa_to_sheet([meritHeader, ...meritRows, [], [PORTAL_FOOTER]]);
  wsMerit['!cols'] = meritHeader.map((h) => ({ wch: Math.max(12, Math.min(28, h.length + 6)) }));
  XLSX.utils.book_append_sheet(wb, wsMerit, 'Merit_List');

  // Class-wise Top 10 Tab
  const classGrouped = new Map<string, RankedMeritEntry[]>();
  ranked.forEach((entry) => {
    const key = `${entry.card.class_name} (${entry.card.year_level === 2 ? 'HSSC-II' : 'HSSC-I'})`;
    const list = classGrouped.get(key);
    if (list) list.push(entry);
    else classGrouped.set(key, [entry]);
  });

  const classTopRows: Array<Array<string | number>> = [
    ['Class', 'Class Rank', 'Roll No', 'Student Name', "Father's Name", 'College', 'Obtained', 'Max', 'Percentage %', 'Grade', 'Result'],
  ];
  for (const [clsName, list] of classGrouped.entries()) {
    list
      .sort((a, b) => a.classRank - b.classRank)
      .slice(0, 10)
      .forEach((entry) => {
        classTopRows.push([
          clsName,
          entry.classRank,
          entry.card.roll_no,
          entry.card.student_name,
          entry.card.father_name || '—',
          entry.card.college_name,
          entry.card.total_obtained_marks,
          entry.card.total_max_marks,
          Number(entry.card.percentage.toFixed(2)),
          entry.card.grade,
          entry.card.overall_status,
        ]);
      });
  }
  const wsClassTop = XLSX.utils.aoa_to_sheet([...classTopRows, [], [PORTAL_FOOTER]]);
  wsClassTop['!cols'] = [
    { wch: 24 },
    { wch: 11 },
    { wch: 12 },
    { wch: 24 },
    { wch: 22 },
    { wch: 28 },
    { wch: 11 },
    { wch: 9 },
    { wch: 13 },
    { wch: 8 },
    { wch: 13 },
  ];
  XLSX.utils.book_append_sheet(wb, wsClassTop, 'Class_Top_10');

  const safeName = (options.scopeName || options.examTitle || 'Merit_List').replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  XLSX.writeFile(wb, `HED_Sargodha_Merit_List_${safeName}.xlsx`);
}

export interface ExamHallRoomAllocation {
  roomLabel: string;
  seatNo: number;
  student: StudentRecord;
  className: string;
}

export interface ExamHallPlanPayload {
  collegeName: string;
  examTitle: string;
  examCode?: string;
  roomPrefix: string;
  startRoomNo: number;
  studentsPerRoom: number;
  students: StudentRecord[];
  classById: Map<string, string>;
  examDateLabel?: string;
}

export function buildExamHallAllocations(
  students: StudentRecord[],
  roomPrefix: string,
  startRoomNo: number,
  studentsPerRoom: number,
  classById: Map<string, string>
): Array<{ roomLabel: string; entries: ExamHallRoomAllocation[] }> {
  const safeCap = Math.max(5, Math.min(200, Math.floor(studentsPerRoom || 30)));
  const sorted = [...students].sort((a, b) => {
    const clsA = a.class_name || classById.get(a.class_id) || '';
    const clsB = b.class_name || classById.get(b.class_id) || '';
    const cmp = clsA.localeCompare(clsB);
    if (cmp !== 0) return cmp;
    return a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true });
  });

  const rooms: Array<{ roomLabel: string; entries: ExamHallRoomAllocation[] }> = [];
  for (let i = 0; i < sorted.length; i += safeCap) {
    const roomNo = startRoomNo + Math.floor(i / safeCap);
    const roomLabel = `${roomPrefix.trim() || 'Room'} ${roomNo}`;
    const slice = sorted.slice(i, i + safeCap);
    rooms.push({
      roomLabel,
      entries: slice.map((student, idx) => ({
        roomLabel,
        seatNo: idx + 1,
        student,
        className: student.class_name || classById.get(student.class_id) || 'Class',
      })),
    });
  }
  return rooms;
}

export async function exportExamHallSeatingPlanPdf(
  payload: ExamHallPlanPayload
): Promise<void> {
  if (payload.students.length === 0) return;
  const { jsPDF, autoTable } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 34;

  const rooms = buildExamHallAllocations(
    payload.students,
    payload.roomPrefix,
    payload.startRoomNo,
    payload.studentsPerRoom,
    payload.classById
  );

  const drawPageHeader = (subtitle: string) => {
    doc.setFillColor(15, 41, 74);
    doc.rect(marginX, 24, pageWidth - marginX * 2, 54, 'F');
    doc.setFillColor(21, 128, 61);
    doc.rect(marginX, 78, pageWidth - marginX * 2, 3, 'F');
    drawInstitutionalCrest(doc, marginX + 28, 51, 16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(253, 224, 71);
    doc.text('HED PUNJAB · DISTRICT SARGODHA', pageWidth / 2 + 12, 41, { align: 'center' });
    doc.setFontSize(12);
    doc.setTextColor(255, 255, 255);
    doc.text(subtitle, pageWidth / 2 + 12, 57, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(226, 232, 240);
    doc.text(`${payload.collegeName}  ·  ${payload.examTitle}`, pageWidth / 2 + 12, 70, {
      align: 'center',
    });
  };

  // Page 1: Master Room Allocation Summary
  drawPageHeader('EXAM HALL SEATING PLAN & INVIGILATOR SUMMARY');
  autoTable(doc, {
    startY: 96,
    head: [['Room / Hall', 'Students', 'Roll Range', 'Classes Covered', 'Invigilator Signature']],
    body: rooms.map((rm) => {
      const rolls = rm.entries.map((e) => e.student.roll_no);
      const clsSet = Array.from(new Set(rm.entries.map((e) => e.className))).join(', ');
      return [
        rm.roomLabel,
        String(rm.entries.length),
        rolls.length > 0 ? `${rolls[0]} – ${rolls[rolls.length - 1]}` : '—',
        clsSet,
        '',
      ];
    }),
    foot: [
      [
        `TOTAL (${rooms.length} Rooms)`,
        String(payload.students.length),
        '',
        '',
        '',
      ],
    ],
    styles: { fontSize: 8.5, cellPadding: 6, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 41, 74], textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 41, 74], fontStyle: 'bold' },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 88 },
      1: { halign: 'center', cellWidth: 56 },
      2: { font: 'courier', cellWidth: 96 },
      4: { cellWidth: 110 },
    },
    theme: 'grid',
    margin: { left: marginX, right: marginX, bottom: 80 },
  });

  // Per-room Cut-List & Attendance Sheet pages
  rooms.forEach((rm) => {
    doc.addPage();
    drawPageHeader(`${rm.roomLabel.toUpperCase()} — SEATING & ATTENDANCE CUT-LIST`);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 41, 74);
    doc.text(
      `Total Allotted: ${rm.entries.length}    ·    Date: ${payload.examDateLabel || '__________________'}    ·    Paper / Subject: __________________________`,
      marginX,
      97
    );

    autoTable(doc, {
      startY: 108,
      head: [['Seat', 'Roll No', 'Student Name', "Father's Name", 'Class', 'Sheet Sr. No.', 'Candidate Sign.']],
      body: rm.entries.map((entry) => [
        String(entry.seatNo),
        entry.student.roll_no,
        entry.student.student_name,
        entry.student.father_name || '—',
        entry.className,
        '',
        '',
      ]),
      styles: { fontSize: 7.8, cellPadding: { top: 4.5, right: 4, bottom: 4.5, left: 4 }, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 41, 74], textColor: 255, fontStyle: 'bold', fontSize: 7.5 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { halign: 'center', cellWidth: 30, fontStyle: 'bold' },
        1: { font: 'courier', fontStyle: 'bold', cellWidth: 52 },
        4: { cellWidth: 72 },
        5: { cellWidth: 70 },
        6: { cellWidth: 82 },
      },
      theme: 'grid',
      margin: { left: marginX, right: marginX, bottom: 82 },
    });

    const afterY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 500) + 16;
    const footerBoxY = Math.min(Math.max(afterY, pageHeight - 76), pageHeight - 76);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    doc.text(
      'Present: _______     Absent: _______     Invigilator Name & Sign: _________________________     Superintendent Sign: ___________________',
      marginX,
      footerBoxY
    );
  });

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageHeight - 36, pageWidth - marginX, pageHeight - 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(PORTAL_FOOTER, marginX, pageHeight - 23);
    doc.text(`Page ${p} of ${pageCount}`, pageWidth - marginX, pageHeight - 23, { align: 'right' });
  }

  const safeExam = (payload.examCode || payload.examTitle || 'Exam').replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`HED_Sargodha_Seating_Plan_${safeExam}.pdf`);
}

export async function exportExamHallSeatingPlanExcel(
  payload: ExamHallPlanPayload
): Promise<void> {
  if (payload.students.length === 0) return;
  const XLSX = await loadXlsx();
  const rooms = buildExamHallAllocations(
    payload.students,
    payload.roomPrefix,
    payload.startRoomNo,
    payload.studentsPerRoom,
    payload.classById
  );

  const wb = XLSX.utils.book_new();
  const summaryRows: Array<Array<string | number>> = [
    ['HIGHER EDUCATION DEPARTMENT PUNJAB · DISTRICT SARGODHA'],
    ['EXAM HALL SEATING PLAN SUMMARY'],
    [],
    ['College', payload.collegeName],
    ['Examination', payload.examTitle],
    ['Total Rooms', rooms.length],
    ['Total Students', payload.students.length],
    ['Students per Room', payload.studentsPerRoom],
    [],
    ['Room / Hall', 'Allocated Students', 'First Roll No', 'Last Roll No', 'Classes Covered'],
    ...rooms.map((rm) => [
      rm.roomLabel,
      rm.entries.length,
      rm.entries[0]?.student.roll_no || '—',
      rm.entries[rm.entries.length - 1]?.student.roll_no || '—',
      Array.from(new Set(rm.entries.map((e) => e.className))).join(', '),
    ]),
    [],
    [PORTAL_FOOTER],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 22 }, { wch: 18 }, { wch: 16 }, { wch: 16 }, { wch: 36 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Room_Summary');

  const allHeader = ['Room / Hall', 'Seat No', 'Roll No', 'Registration No', 'Student Name', "Father's Name", 'Class', 'Section', 'Answer Sheet Sr. No.', 'Attendance (P/A)'];
  const allRows: Array<Array<string | number>> = [];
  rooms.forEach((rm) => {
    rm.entries.forEach((entry) => {
      allRows.push([
        rm.roomLabel,
        entry.seatNo,
        entry.student.roll_no,
        entry.student.registration_no || '',
        entry.student.student_name,
        entry.student.father_name || '',
        entry.className,
        entry.student.section_name || '',
        '',
        '',
      ]);
    });
  });
  const wsAll = XLSX.utils.aoa_to_sheet([allHeader, ...allRows, [], [PORTAL_FOOTER]]);
  wsAll['!cols'] = allHeader.map((h) => ({ wch: Math.max(12, Math.min(26, h.length + 6)) }));
  XLSX.utils.book_append_sheet(wb, wsAll, 'All_Seating_Cutlist');

  const safeExam = (payload.examCode || payload.examTitle || 'Exam').replace(/[^a-zA-Z0-9_-]+/g, '_');
  XLSX.writeFile(wb, `HED_Sargodha_Seating_Plan_${safeExam}.xlsx`);
}
