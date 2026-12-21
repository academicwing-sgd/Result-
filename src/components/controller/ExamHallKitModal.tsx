import { useMemo, useState } from 'react';
import { Building2, FileSpreadsheet, FileText, X } from 'lucide-react';
import type { ExaminationRecord, StudentRecord } from '../../types/domain';
import {
  buildExamHallAllocations,
  exportExamHallSeatingPlanExcel,
  exportExamHallSeatingPlanPdf,
} from '../../services/certificateHallExport';

interface ExamHallKitModalProps {
  open: boolean;
  onClose: () => void;
  collegeName: string;
  students: StudentRecord[];
  examinations: ExaminationRecord[];
  defaultExamId?: string;
  classById: Map<string, string>;
}

export function ExamHallKitModal({
  open,
  onClose,
  collegeName,
  students,
  examinations,
  defaultExamId,
  classById,
}: ExamHallKitModalProps) {
  const [selectedExamId, setSelectedExamId] = useState(defaultExamId || examinations[0]?.exam_id || '');
  const [roomPrefix, setRoomPrefix] = useState('Room');
  const [startRoomNo, setStartRoomNo] = useState(1);
  const [studentsPerRoom, setStudentsPerRoom] = useState(30);
  const [examDateLabel, setExamDateLabel] = useState('');
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeStudents = useMemo(
    () => students.filter((st) => st.is_active !== false),
    [students]
  );

  const resolvedExam = useMemo(
    () =>
      examinations.find((ex) => ex.exam_id === (selectedExamId || defaultExamId)) ||
      examinations[0] ||
      null,
    [examinations, selectedExamId, defaultExamId]
  );

  const rooms = useMemo(
    () =>
      buildExamHallAllocations(
        activeStudents,
        roomPrefix,
        Math.max(1, Number(startRoomNo) || 1),
        Math.max(5, Math.min(200, Number(studentsPerRoom) || 30)),
        classById
      ),
    [activeStudents, roomPrefix, startRoomNo, studentsPerRoom, classById]
  );

  if (!open) return null;

  const buildPayload = () => ({
    collegeName,
    examTitle: resolvedExam?.exam_title || 'College Examination',
    examCode: resolvedExam?.exam_code,
    roomPrefix: roomPrefix.trim() || 'Room',
    startRoomNo: Math.max(1, Number(startRoomNo) || 1),
    studentsPerRoom: Math.max(5, Math.min(200, Number(studentsPerRoom) || 30)),
    students: activeStudents,
    classById,
    examDateLabel: examDateLabel.trim() || undefined,
  });

  const handleExportPdf = async () => {
    if (activeStudents.length === 0) return;
    setError(null);
    setExporting('pdf');
    try {
      await exportExamHallSeatingPlanPdf(buildPayload());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate Seating Plan PDF.');
    } finally {
      setExporting(null);
    }
  };

  const handleExportExcel = async () => {
    if (activeStudents.length === 0) return;
    setError(null);
    setExporting('xlsx');
    try {
      await exportExamHallSeatingPlanExcel(buildPayload());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export Seating Plan Excel.');
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Building2 className="h-5 w-5 text-[#0F294A] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 truncate">
                Exam Hall Seating Plan &amp; Cut-List Kit
              </h3>
              <p className="text-xs text-slate-500 truncate">
                {collegeName} · {activeStudents.length} active student(s) in current filter
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close exam hall kit modal"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="sm:col-span-2">
              <label htmlFor="hall-exam" className="block text-xs font-medium text-slate-700 mb-1">
                Examination
              </label>
              <select
                id="hall-exam"
                value={resolvedExam?.exam_id || ''}
                onChange={(e) => setSelectedExamId(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              >
                {examinations.length === 0 ? (
                  <option value="">College Examination</option>
                ) : (
                  examinations.map((ex) => (
                    <option key={ex.exam_id} value={ex.exam_id}>
                      {ex.exam_title} ({ex.academic_session})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label htmlFor="hall-prefix" className="block text-xs font-medium text-slate-700 mb-1">
                Room Label Prefix
              </label>
              <input
                id="hall-prefix"
                type="text"
                value={roomPrefix}
                onChange={(e) => setRoomPrefix(e.target.value)}
                placeholder="Room or Hall"
                className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              />
            </div>

            <div>
              <label htmlFor="hall-date" className="block text-xs font-medium text-slate-700 mb-1">
                Date (Optional)
              </label>
              <input
                id="hall-date"
                type="text"
                value={examDateLabel}
                onChange={(e) => setExamDateLabel(e.target.value)}
                placeholder="e.g. 24-Dec-2026"
                className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              />
            </div>

            <div>
              <label htmlFor="hall-start" className="block text-xs font-medium text-slate-700 mb-1">
                Starting Room No.
              </label>
              <input
                id="hall-start"
                type="number"
                min={1}
                max={999}
                value={startRoomNo}
                onChange={(e) => setStartRoomNo(Number(e.target.value) || 1)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              />
            </div>

            <div>
              <label htmlFor="hall-cap" className="block text-xs font-medium text-slate-700 mb-1">
                Students per Room
              </label>
              <input
                id="hall-cap"
                type="number"
                min={5}
                max={200}
                value={studentsPerRoom}
                onChange={(e) => setStudentsPerRoom(Number(e.target.value) || 30)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              />
            </div>
          </div>

          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {error}
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">
                Room Allocation Preview ({rooms.length} room{rooms.length === 1 ? '' : 's'})
              </span>
              <span className="text-slate-500">
                Includes seat numbers, answer sheet serial &amp; signature columns
              </span>
            </div>

            {rooms.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                No active students match the current roster filter.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-lg overflow-hidden max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                    <tr className="text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                      <th className="py-2 px-3">Room / Hall</th>
                      <th className="py-2 px-3 text-center">Students</th>
                      <th className="py-2 px-3">Roll Range</th>
                      <th className="py-2 px-3">Classes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rooms.map((rm) => {
                      const rolls = rm.entries.map((e) => e.student.roll_no);
                      const clsList = Array.from(new Set(rm.entries.map((e) => e.className))).join(', ');
                      return (
                        <tr key={rm.roomLabel}>
                          <td className="py-2 px-3 font-semibold text-slate-900">{rm.roomLabel}</td>
                          <td className="py-2 px-3 text-center font-mono tabular-nums text-slate-700">
                            {rm.entries.length}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-700">
                            {rolls[0]} – {rolls[rolls.length - 1]}
                          </td>
                          <td className="py-2 px-3 text-slate-600">{clsList}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500">Generated directly in your browser — no server upload required.</p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={activeStudents.length === 0 || exporting !== null}
              onClick={() => void handleExportExcel()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#15803D] bg-emerald-50 text-xs font-semibold text-[#15803D] hover:bg-emerald-100 disabled:opacity-50"
            >
              <FileSpreadsheet className="h-4 w-4" />
              {exporting === 'xlsx' ? 'Exporting...' : 'Seating Plan Excel'}
            </button>
            <button
              type="button"
              disabled={activeStudents.length === 0 || exporting !== null}
              onClick={() => void handleExportPdf()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
            >
              <FileText className="h-4 w-4" />
              {exporting === 'pdf' ? 'Generating PDF...' : 'Seating Plan & Cut-List PDF'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
