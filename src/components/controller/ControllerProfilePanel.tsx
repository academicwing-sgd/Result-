import { useEffect, useState } from 'react';
import {
  Building2,
  ClipboardCheck,
  FileSpreadsheet,
  GraduationCap,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { CollegeProfileResponse } from '../../types/domain';
import { CollegeBrandingCard } from './CollegeBrandingCard';
import { CollegeResultAccessCodeCard } from './CollegeResultAccessCodeCard';
import { CollegeWhatsappNumberCard } from './CollegeWhatsappNumberCard';

interface ControllerProfilePanelProps {
  onNavigate: (navId: string) => void;
}

export function ControllerProfilePanel({ onNavigate }: ControllerProfilePanelProps) {
  const [profile, setProfile] = useState<CollegeProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiClient
      .getControllerProfile()
      .then((data) => {
        if (active) {
          setProfile(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load college profile.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
        Loading College Controller workspace...
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-sm text-red-800">
        {error || 'College profile could not be loaded.'}
      </div>
    );
  }

  const { college, controller, stats, active_academic_session } = profile;

  const statCards = [
    {
      label: 'Active Teachers',
      value: stats.active_teachers,
      sub: `${stats.total_teachers} registered`,
      icon: <Users className="h-4 w-4" />,
      nav: 'controller-teachers',
    },
    {
      label: 'Subject Assignments',
      value: stats.active_assignments,
      sub: 'Add, edit & assign subjects',
      icon: <UserCheck className="h-4 w-4" />,
      nav: 'controller-subjects',
    },
    {
      label: 'Enrolled Students',
      value: stats.active_students,
      sub: 'College roster total',
      icon: <GraduationCap className="h-4 w-4" />,
      nav: 'students',
    },
    {
      label: 'Pending Result Reviews',
      value: stats.pending_teacher_reviews,
      sub: `${stats.active_examinations} active exam(s)`,
      icon: <ClipboardCheck className="h-4 w-4" />,
      nav: 'controller-monitoring',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-[#15803D]">College Controller Portal</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{college.college_code}</span>
              <span aria-hidden="true">·</span>
              <span>Session {active_academic_session}</span>
            </div>
            <h2 className="mt-1.5 text-xl sm:text-2xl font-semibold text-slate-900">
              {college.college_name}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Tehsil {college.tehsil || 'Sargodha'}, District {college.district} · Higher Education Department Punjab
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('controller-teachers')}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] transition-colors whitespace-nowrap"
            >
              Teachers &amp; Assignments
            </button>
            <button
              type="button"
              onClick={() => onNavigate('controller-subjects')}
              className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              Subjects &amp; Assignments
            </button>
            <button
              type="button"
              onClick={() => onNavigate('students')}
              className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              Students &amp; Import
            </button>
            <button
              type="button"
              onClick={() => onNavigate('controller-consolidation')}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] transition-colors whitespace-nowrap"
            >
              Consolidate &amp; Submit
            </button>
            <button
              type="button"
              onClick={() => onNavigate('result-dispatch')}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              Send Results via WhatsApp
            </button>
          </div>
        </div>
      </section>

      {/* KPI Metrics */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => onNavigate(card.nav)}
            className="bg-white border border-slate-200 rounded-xl p-5 text-left hover:border-slate-300 transition-colors"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>{card.label}</span>
              <span className="text-[#0F294A]">{card.icon}</span>
            </div>
            <p className="mt-3 text-2xl font-semibold text-slate-900 tabular-nums font-mono">{card.value}</p>
            <p className="mt-1 text-xs text-slate-500">{card.sub}</p>
          </button>
        ))}
      </section>

      {/* College Profile & Controller Information */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[#0F294A]" />
              College Profile
            </h3>
            <span
              className={`px-2 py-0.5 text-xs font-medium border rounded ${
                college.is_active
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
            >
              {college.is_active ? 'Active' : 'Inactive'}
            </span>
          </div>

          <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-sm">
            <div>
              <dt className="text-xs font-medium text-slate-500">College Name</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{college.college_name}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">College Code</dt>
              <dd className="mt-0.5 font-mono text-slate-900">{college.college_code}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Tehsil &amp; District</dt>
              <dd className="mt-0.5 text-slate-800 flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-slate-400" />
                {college.tehsil || 'Sargodha'}, District {college.district}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Category / Sector</dt>
              <dd className="mt-0.5 text-slate-800">
                {college.gender_type} · {college.sector || 'PUBLIC'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Principal</dt>
              <dd className="mt-0.5 text-slate-800">{college.principal_name || 'Not specified'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Official Contact</dt>
              <dd className="mt-0.5 text-slate-800 flex items-center gap-1.5 font-mono text-xs">
                <Phone className="h-3.5 w-3.5 text-slate-400" />
                {college.contact_phone || '—'} {college.email ? `· ${college.email}` : ''}
              </dd>
            </div>
          </dl>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#15803D]" />
              Controller Information
            </h3>
            <span className="text-xs text-slate-500 font-mono">{controller.username}</span>
          </div>

          <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-sm">
            <div>
              <dt className="text-xs font-medium text-slate-500">Controller Name</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{controller.full_name}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Account Username</dt>
              <dd className="mt-0.5 font-mono text-slate-900">{controller.username}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Email Address</dt>
              <dd className="mt-0.5 text-slate-800">{controller.email || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Contact Phone</dt>
              <dd className="mt-0.5 font-mono text-slate-800">{controller.phone || '—'}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs font-medium text-slate-500">Last Authenticated Sign-In</dt>
              <dd className="mt-0.5 font-mono text-xs text-slate-700">
                {controller.last_login_at
                  ? new Date(controller.last_login_at).toLocaleString('en-PK')
                  : 'Current active session'}
              </dd>
            </div>
          </dl>

          <div className="mt-5 pt-4 border-t border-slate-200 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigate('controller-monitoring')}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              Monitor Teacher Results
            </button>
            <button
              type="button"
              onClick={() => onNavigate('controller-consolidation')}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Consolidation &amp; District Submission
            </button>
          </div>
        </div>
      </section>

      {/* Mandatory College Result Access Code for Public DMC Privacy */}
      <CollegeResultAccessCodeCard
        collegeId={college.college_id}
        collegeName={college.college_name}
      />

      {/* Official College Personal WhatsApp Number for Manual Result Sharing */}
      <CollegeWhatsappNumberCard
        collegeId={college.college_id}
        collegeName={college.college_name}
        onOpenBulkSender={() => onNavigate('result-dispatch')}
      />

      {/* DMC Official Logo & Electronic Signatures */}
      <CollegeBrandingCard collegeId={college.college_id} collegeName={college.college_name} />
    </div>
  );
}
