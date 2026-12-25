import { drawInstitutionalCrest, loadPdfDeps } from './reportExport';

const PORTAL_FOOTER = 'Developed & Maintained by Focal Person District.SGD, Academic Wing HED.';

export interface ManualStep {
  number: string;
  title: string;
  menuPath: string;
  summary: string;
  actions: string[];
  tip?: string;
}

export interface ManualFaq {
  question: string;
  answer: string;
}

export const CONTROLLER_GUIDE_STEPS: ManualStep[] = [
  {
    number: '01',
    title: 'Sign In & Upload College Logo / Signatures',
    menuPath: 'Dashboard → College Profile',
    summary:
      'Complete first-time sign-in and optionally customize official DMCs, Gazettes, and Certificates for your college.',
    actions: [
      'Sign in with the College Controller account issued by the District office and update your password if prompted.',
      'Open DMC Official Logo & Electronic Signatures inside College Profile on the Dashboard.',
      'Upload your square College Official Logo, Controller of Examinations signature, and Principal signature & stamp.',
      'White paper backgrounds on signature photos are cleaned automatically; colored stamps remain intact.',
    ],
    tip: 'If you skip uploading images, PDFs cleanly use the default HED Sargodha crest and blank signature lines.',
  },
  {
    number: '02',
    title: 'Add & Manage Faculty Accounts',
    menuPath: 'Teachers & Assignments',
    summary: 'Register every teacher who will enter subject marks for your college.',
    actions: [
      'Open Teachers & Assignments from the left menu (or Teachers on the mobile bottom bar).',
      'Add teachers individually or use bulk import to create multiple accounts together.',
      'Keep teacher names, emails, phone numbers, and designations accurate and accounts Active.',
    ],
  },
  {
    number: '03',
    title: 'Assign Teachers to Classes & Subjects',
    menuPath: 'Subjects & Assignments',
    summary: 'Map each teacher to the exact class, subject, and academic session they teach.',
    actions: [
      'Open Subjects & Assignments.',
      'Create an assignment linking Teacher + Class + Subject + Academic Session (plus Section if applicable).',
      'Confirm every subject enabled in the active District examination has an assigned teacher.',
    ],
    tip: 'A teacher only sees mark sheets for Class + Subject pairs that match both your assignment and the active exam.',
  },
  {
    number: '04',
    title: 'Enroll or Import Students',
    menuPath: 'Students & Import',
    summary: 'Prepare the complete student roster before teachers start entering marks.',
    actions: [
      'Open Students & Import (or Students on the mobile bottom bar).',
      'Add students individually or bulk-import via Excel/CSV with Roll No., Student Name, Father Name, Class, and enrolled subjects.',
      'Double-check roll numbers and enrolled subject lists to prevent missing students on award lists.',
    ],
  },
  {
    number: '05',
    title: 'Monitor, Verify & Approve Teacher Marks',
    menuPath: 'Result Monitoring',
    summary: 'Review submitted subject award sheets from every teacher before consolidation.',
    actions: [
      'Open Result Monitoring (or Monitor on mobile) and select the active Examination.',
      'Review Pending Review sheets — check student counts, absentees, and marks carefully.',
      'Click Approve on verified sheets (or tick multiple sheets and click Approve Selected).',
      'Click Return with clear remarks if a teacher must fix errors; use Reopen if an approved sheet needs a late correction.',
    ],
    tip: 'College consolidation totals recalculate automatically every time you approve a subject sheet.',
  },
  {
    number: '06',
    title: 'Print DMCs, Gazettes & Submit to District Focal Person',
    menuPath: 'Consolidation & Submit',
    summary: 'Verify completeness, print official documents, and submit your final college package.',
    actions: [
      'Open Consolidation & Submit and check for any amber Submission Requirement notice (resolve pending sheets first).',
      'Preview or download Student DMCs, College Result Gazette, or Merit Certificates — your logo and signatures embed automatically.',
      'Click Start District Submission and complete the 4-step wizard: Review Report → Preview Final PDF → Confirm Declaration → Submit to District Focal Person.',
    ],
  },
  {
    number: '07',
    title: 'Track Submission Receipt & District Feedback',
    menuPath: 'Consolidation & Submit → Status Card',
    summary: 'Save your official receipt reference and respond promptly if the District returns the package.',
    actions: [
      'Note the Official Submission Reference Number displayed on your receipt card after submission.',
      'When status shows DISTRICT_ACCEPTED or APPROVED, your college submission is finalized.',
      'If status shows DISTRICT_RETURNED, read the remarks, reopen the affected subject in Result Monitoring, re-approve after correction, and re-submit (saved as v2, v3, etc.).',
    ],
  },
];

export const TEACHER_GUIDE_STEPS: ManualStep[] = [
  {
    number: '01',
    title: 'Sign In & Check Your Profile',
    menuPath: 'Dashboard → Profile',
    summary: 'Access your assigned subject sheets safely from any phone or computer.',
    actions: [
      'Log in using the username and password issued by your College Controller.',
      'Change your temporary password if prompted on first sign-in.',
      'Verify your name, designation, and college details under Profile.',
    ],
  },
  {
    number: '02',
    title: 'Open Your Assigned Mark Sheet',
    menuPath: 'Marks Entry',
    summary: 'Select the active examination and the Class + Subject assigned to you.',
    actions: [
      'Open Marks Entry from the menu.',
      'Choose the active Examination and click the Class + Subject card you need to enter.',
      'If a subject is missing, ask your College Controller to confirm both the assignment and active examination.',
    ],
  },
  {
    number: '03',
    title: 'Enter Marks, Absentees, or Upload Excel',
    menuPath: 'Marks Entry → Mark Sheet',
    summary: 'Record accurate marks directly on screen or upload the prepared Excel template.',
    actions: [
      'Enter numeric marks within the displayed Max Marks limit (or select PASS / FAIL for Pass-Fail subjects).',
      'Toggle Absent for absent candidates so marks are not counted as zero-entry mistakes.',
      'For large classes, download the Marks Template Excel file, fill it offline, and upload it back to populate all rows automatically.',
    ],
    tip: 'Always double-check total appeared, absent, passed, and failed counts shown at the top of the sheet.',
  },
  {
    number: '04',
    title: 'Save Draft & Download Award List PDF',
    menuPath: 'Marks Entry → Save Draft',
    summary: 'Keep work saved safely while completing or reviewing entries.',
    actions: [
      'Click Save Draft periodically so entered marks are preserved before final submission.',
      'Download or print the Award List PDF to cross-check against your physical marking register.',
    ],
  },
  {
    number: '05',
    title: 'Submit Final Sheet to Controller',
    menuPath: 'Marks Entry → Submit',
    summary: 'Lock your completed marks and forward them to the College Controller for verification.',
    actions: [
      'Once every student has valid marks or Absent selected, click Submit.',
      'Submitting locks the sheet against accidental edits and notifies your College Controller.',
    ],
  },
  {
    number: '06',
    title: 'Handle Returned Sheets & Track History',
    menuPath: 'Submission History',
    summary: 'Review past submissions and quickly fix any sheet returned with remarks.',
    actions: [
      'Open Submission History (or History on mobile) to inspect status for every submitted sheet.',
      'If a sheet shows Returned, read the Controller remarks carefully, update the corrected marks in Marks Entry, and click Submit again.',
    ],
  },
];

export const CONTROLLER_FAQS: ManualFaq[] = [
  {
    question: 'Why does a teacher not see their subject in Marks Entry?',
    answer:
      'Confirm two items: (1) the teacher has an active assignment in Subjects & Assignments for that exact Class + Subject, and (2) the District examination is ACTIVE with that same Class + Subject enabled.',
  },
  {
    question: 'Why is the Start District Submission button disabled?',
    answer:
      'Check the amber Submission Requirement box on Consolidation & Submit. Every required subject sheet must be submitted by teachers and approved by the College Controller first.',
  },
  {
    question: 'Can I replace our college logo or Principal signature later?',
    answer:
      'Yes. Open College Profile on the Dashboard and click Replace or Remove. Future PDF downloads (DMCs, single-college Gazettes, and Certificates) update automatically.',
  },
  {
    question: 'How do I fix a mark after already approving a teacher sheet?',
    answer:
      'Open Result Monitoring, find the approved sheet, click Reopen with a short reason, let the teacher correct and re-submit, then approve it again.',
  },
];

export type ManualAudience = 'CONTROLLER' | 'TEACHER' | 'BOTH';

export async function exportPortalUserManualPdf(audience: ManualAudience): Promise<void> {
  const { jsPDF } = await loadPdfDeps();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 38;
  const contentW = pageWidth - marginX * 2;
  const issueDate = new Date().toLocaleDateString('en-PK');

  const drawHeader = (title: string, subtitle: string) => {
    doc.setFillColor(15, 41, 74);
    doc.rect(0, 0, pageWidth, 84, 'F');
    doc.setFillColor(197, 155, 39);
    doc.rect(0, 84, pageWidth, 2.5, 'F');
    doc.setFillColor(21, 128, 61);
    doc.rect(0, 86.5, pageWidth, 3.5, 'F');

    drawInstitutionalCrest(doc, 60, 42, 23);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(253, 224, 71);
    doc.text('GOVERNMENT OF THE PUNJAB · HIGHER EDUCATION DEPARTMENT', 96, 26);

    doc.setFontSize(13.5);
    doc.setTextColor(255, 255, 255);
    doc.text(title, 96, 46);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(203, 213, 225);
    doc.text(`${subtitle}  ·  Issued: ${issueDate}`, 96, 63);
  };

  let cursorY = 112;

  const ensureSpace = (needed: number) => {
    if (cursorY + needed > pageHeight - 54) {
      doc.addPage();
      cursorY = 48;
    }
  };

  const renderSectionHeading = (label: string, accent: [number, number, number]) => {
    ensureSpace(34);
    doc.setFillColor(...accent);
    doc.rect(marginX, cursorY, 4, 15, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(15, 41, 74);
    doc.text(label, marginX + 12, cursorY + 12);
    cursorY += 26;
  };

  const renderSteps = (steps: ManualStep[], accent: [number, number, number]) => {
    steps.forEach((step) => {
      const actionLinesList = step.actions.map((act) =>
        doc.splitTextToSize(`• ${act}`, contentW - 44)
      );
      const summaryLines = doc.splitTextToSize(step.summary, contentW - 44);
      const tipLines = step.tip ? doc.splitTextToSize(`Tip: ${step.tip}`, contentW - 52) : [];

      const estHeight =
        34 +
        summaryLines.length * 10.5 +
        actionLinesList.reduce((acc, lines) => acc + lines.length * 10.2 + 2, 0) +
        (tipLines.length > 0 ? tipLines.length * 9.5 + 14 : 0) +
        14;

      ensureSpace(estHeight);

      // Step container box
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.6);
      doc.roundedRect(marginX, cursorY, contentW, estHeight - 6, 4, 4, 'FD');

      // Number badge
      doc.setFillColor(...accent);
      doc.roundedRect(marginX + 10, cursorY + 10, 24, 18, 3, 3, 'F');
      doc.setFont('courier', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(255, 255, 255);
      doc.text(step.number, marginX + 22, cursorY + 22.5, { align: 'center' });

      // Title & menu path
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(step.title, marginX + 42, cursorY + 20);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(step.menuPath, pageWidth - marginX - 12, cursorY + 20, { align: 'right' });

      let y = cursorY + 34;
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.2);
      doc.setTextColor(71, 85, 105);
      doc.text(summaryLines, marginX + 14, y);
      y += summaryLines.length * 10.5 + 4;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(30, 41, 59);
      actionLinesList.forEach((lines) => {
        doc.text(lines, marginX + 18, y);
        y += lines.length * 10.2 + 2;
      });

      if (tipLines.length > 0) {
        doc.setFillColor(240, 253, 244);
        doc.setDrawColor(187, 247, 208);
        doc.roundedRect(marginX + 14, y + 2, contentW - 28, tipLines.length * 9.5 + 8, 2.5, 2.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(21, 101, 52);
        doc.text(tipLines, marginX + 20, y + 11.5);
      }

      cursorY += estHeight + 2;
    });
  };

  if (audience === 'TEACHER') {
    drawHeader(
      'Teacher Operating Guide — Marks Entry',
      'HED Academic Wing, District Sargodha · Portal Quick Reference Manual'
    );
    renderSectionHeading('Teacher Step-by-Step Marks Entry & Submission Guide', [15, 41, 74]);
    renderSteps(TEACHER_GUIDE_STEPS, [2, 132, 199]);
  } else if (audience === 'CONTROLLER') {
    drawHeader(
      'College Controller Operating Manual',
      'HED Academic Wing, District Sargodha · Setup, Verification & District Submission'
    );
    renderSectionHeading('College Controller Step-by-Step Guide', [15, 41, 74]);
    renderSteps(CONTROLLER_GUIDE_STEPS, [15, 41, 74]);
    cursorY += 8;
    renderSectionHeading('Quick Troubleshooting & Frequently Asked Questions', [21, 128, 61]);
    CONTROLLER_FAQS.forEach((faq) => {
      const qLines = doc.splitTextToSize(`Q: ${faq.question}`, contentW - 24);
      const aLines = doc.splitTextToSize(faq.answer, contentW - 24);
      const h = qLines.length * 10 + aLines.length * 10 + 18;
      ensureSpace(h + 4);
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(marginX, cursorY, contentW, h, 3, 3, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.4);
      doc.setTextColor(15, 41, 74);
      doc.text(qLines, marginX + 12, cursorY + 13);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text(aLines, marginX + 12, cursorY + 13 + qLines.length * 10 + 2);
      cursorY += h + 6;
    });
  } else {
    drawHeader(
      'Controller & Teacher Operating Manual',
      'HED Academic Wing, District Sargodha · Complete Portal Quick Reference'
    );
    renderSectionHeading('Part A: College Controller Step-by-Step Guide', [15, 41, 74]);
    renderSteps(CONTROLLER_GUIDE_STEPS, [15, 41, 74]);

    cursorY += 8;
    renderSectionHeading('Quick Troubleshooting for College Controllers', [21, 128, 61]);
    CONTROLLER_FAQS.forEach((faq) => {
      const qLines = doc.splitTextToSize(`Q: ${faq.question}`, contentW - 24);
      const aLines = doc.splitTextToSize(faq.answer, contentW - 24);
      const h = qLines.length * 10 + aLines.length * 10 + 16;
      ensureSpace(h + 4);
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(marginX, cursorY, contentW, h, 3, 3, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.4);
      doc.setTextColor(15, 41, 74);
      doc.text(qLines, marginX + 12, cursorY + 12);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text(aLines, marginX + 12, cursorY + 12 + qLines.length * 10 + 2);
      cursorY += h + 6;
    });

    doc.addPage();
    cursorY = 48;
    renderSectionHeading('Part B: Teacher Step-by-Step Marks Entry Guide', [2, 132, 199]);
    renderSteps(TEACHER_GUIDE_STEPS, [2, 132, 199]);
  }

  // Footer across all pages
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(marginX, pageHeight - 36, pageWidth - marginX, pageHeight - 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(PORTAL_FOOTER, marginX, pageHeight - 22);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - marginX, pageHeight - 22, { align: 'right' });
  }

  const fileName =
    audience === 'TEACHER'
      ? 'HED_Sargodha_Teacher_Guide.pdf'
      : audience === 'CONTROLLER'
        ? 'HED_Sargodha_Controller_Guide.pdf'
        : 'HED_Sargodha_Controller_and_Teacher_Manual.pdf';
  doc.save(fileName);
}
