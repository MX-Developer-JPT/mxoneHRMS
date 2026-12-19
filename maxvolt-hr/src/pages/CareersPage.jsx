import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { base44 } from '@/api/base44Client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ctcToRupees, ctcPreview, ctcTooHigh } from '@/lib/ctc';
import { toast } from 'sonner';
import { Briefcase, MapPin, Clock, Users, Search, ChevronRight, Calendar, CheckCircle2, Upload, Loader2, ArrowLeft, Sparkles, Building2, IndianRupee, GraduationCap, FileText } from 'lucide-react';
import { safeDate } from '@/lib/dateUtils';
import ReactMarkdown from 'react-markdown';

// Job descriptions come out of the AI generator as Markdown (**Job Title:**
// Sr. Executive, etc.) — used raw as a plain-text preview snippet, the
// literal asterisks and headers show up verbatim. Strips the common
// Markdown syntax down to plain words for a clean one/two-line teaser.
function stripMarkdown(text) {
  return String(text || '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/^[-*]\s+/gm, '')
    .replace(/^-{3,}$/gm, '')
    .replace(/\n+/g, ' ')
    .trim();
}

// The AI job description opens with a run of "**Label:** value" lines
// (Job Title, Department, Employment Type, Location, Experience Required,
// Number of Openings, Salary Range, ...) followed by a "---" and the actual
// narrative (responsibilities, requirements). Pulled out into a structured
// grid so those key facts (title, department, CTC, etc.) are immediately
// visible instead of buried as plain text inside a paragraph — the
// remaining narrative still renders as normal Markdown below it.
const JD_FIELD_ICONS = {
  'job title': Briefcase, 'department': Building2, 'employment type': Clock,
  'location': MapPin, 'experience required': Clock, 'number of openings': Users,
  'number of positions': Users, 'salary range': IndianRupee, 'qualification': GraduationCap,
};
function parseJdFields(jd) {
  const lines = String(jd || '').split(/\r?\n/);
  const fields = [];
  const rest = [];
  const fieldRe = /^\*\*(.+?):?\*\*\s*:?\s*(.+)$/;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^-{3,}$/.test(trimmed)) continue; // drop the "---" separator entirely
    const m = trimmed.match(fieldRe);
    if (m && m[2].trim() && m[1].trim().split(' ').length <= 4) {
      fields.push({ label: m[1].trim(), value: m[2].trim() });
    } else {
      rest.push(line);
    }
  }
  return { fields, body: rest.join('\n').trim() };
}

// Job descriptions written through the Manpower Requisition workflow are plain text: section titles in CAPITALS on their own line
// and "•" bullets. Older ones are Markdown. This reads the new format; anything else falls back to the Markdown path.
const PLAIN_HEAD = /^[A-Z0-9 /&()'’.,-]{3,60}$/;
const PLAIN_META = ['JOB TITLE', 'DEPARTMENT', 'POSITION TIER', 'JOB LOCATION', 'EMPLOYMENT TYPE', 'EXPERIENCE REQUIRED', 'COMPENSATION RANGE'];
function parsePlainJd(text) {
  const blocks = String(text || '').split(/\n{2,}/).map(b => b.trim()).filter(Boolean).map(b => {
    const [first, ...rest] = b.split('\n');
    return PLAIN_HEAD.test(first.trim()) && first.trim() === first.trim().toUpperCase() ? { head: first.trim(), lines: rest.map(l => l.trim()).filter(Boolean) } : null;
  });
  if (blocks.filter(Boolean).length < 3 || blocks.some(b => !b)) return null;
  return { meta: blocks.filter(b => PLAIN_META.includes(b.head)), body: blocks.filter(b => !PLAIN_META.includes(b.head)) };
}
const aboutOf = (plain) => plain?.body.find(b => b.head === 'ABOUT THE ROLE')?.lines.join(' ') || '';
const ctcText = (job) => (job.salary_range_min > 0 ? `₹${inr(job.salary_range_min)} – ₹${inr(job.salary_range_max || job.salary_range_min)} per annum` : '');
const arrangementLabel = (a) => ({ on_site: 'On-site', hybrid: 'Hybrid', remote: 'Remote' }[a] || '');
const daysAgo = (iso) => { const d = Date.parse(iso || ''); return Number.isNaN(d) ? null : Math.max(0, Math.floor((Date.now() - d) / 86400000)); };
const closesInDays = (iso) => { if (!iso) return null; const d = Date.parse(String(iso).slice(0, 10) + 'T23:59:59'); return Number.isNaN(d) ? null : Math.ceil((d - Date.now()) / 86400000); };

function PlainJd({ plain }) {
  return (
    <div className="space-y-5">
      {plain.body.map((sec, i) => {
        const bullets = sec.lines.filter(l => l.startsWith('•')); const prose = sec.lines.filter(l => !l.startsWith('•'));
        return (
          <div key={i}>
            <h3 className="text-sm font-bold tracking-wide text-gray-900 border-l-4 border-orange-400 pl-2 mb-2">{sec.head.charAt(0) + sec.head.slice(1).toLowerCase()}</h3>
            {prose.map((l, j) => <p key={j} className="leading-relaxed text-gray-700 mb-2">{l}</p>)}
            {bullets.length > 0 && <ul className="ml-5 list-disc space-y-1 text-gray-700">{bullets.map((l, j) => <li key={j} className="leading-relaxed">{l.replace(/^•\s*/, '')}</li>)}</ul>}
          </div>
        );
      })}
    </div>
  );
}

// ── presentation helpers: one clean look for every job, whatever format its description was written in ──
const nice = (t) => { const x = String(t || '').trim(); return x.length > 3 && x === x.toUpperCase() && /[A-Z]/.test(x) ? titleCase(x) : x; };
const inr = (n) => Number(n).toLocaleString('en-IN');
const tidyExperience = (e) => String(e || '').replace(/\s*,\s*$/, '').trim();
const SECTION_NAMES = ['about the role', 'key responsibilities', 'responsibilities', 'key deliverables', 'required qualifications', 'qualifications', 'technical / functional skills', 'required skills', 'preferred skills', 'key competencies', 'reporting structure', 'additional requirements', 'what we offer', 'about maxvolt energy', 'about us', 'benefits', 'perks'];
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s/(])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/ And /g, ' and ');
/** Plain-text JD (CAPITAL headings, bullet dots) -> Markdown. The opening "About the role" heading is dropped (the card already says it). */
function plainToMarkdown(plain) {
  return plain.body
    .filter(sec => !(sec.head === 'REPORTING STRUCTURE' && sec.lines.every(l => /as directed by the hiring manager/i.test(l))))
    .map((sec, i) => {
      const lines = sec.lines.map(l => (l.startsWith('•') ? `- ${l.replace(/^•\s*/, '')}` : l));
      const spaced = lines.map((l, j) => (!l.startsWith('- ') && lines[j + 1] && !lines[j + 1].startsWith('- ') ? `${l}\n` : l));
      return `${i === 0 && sec.head === 'ABOUT THE ROLE' ? '' : `### ${titleCase(sec.head)}\n\n`}${spaced.join('\n')}`;
    }).join('\n\n');
}
/** Markdown / loosely formatted JD -> clean Markdown: real bullets, real headings, no duplicated "About the role". */
function cleanJdMarkdown(text) {
  const out = [];
  let first = true;
  for (const raw of String(text || '').split(/\r?\n/)) {
    let l = raw.trimEnd();
    const bare = l.replace(/^#{1,6}\s*/, '').replace(/\*\*/g, '').replace(/:$/, '').trim();
    if (SECTION_NAMES.includes(bare.toLowerCase()) && l.length < 60) {
      if (first && bare.toLowerCase() === 'about the role') continue;
      out.push('', `### ${titleCase(bare)}`, ''); first = false; continue;
    }
    if (/^\s*[•–▪●]\s+/.test(l)) l = l.replace(/^\s*[•–▪●]\s+/, '- ');
    if (l.trim()) first = false;
    out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/[‐‑]/g, '-').trim();
}


const jdMarkdownComponents = {
  p:      ({ children }) => <p className="my-2.5 leading-relaxed text-gray-700">{children}</p>,
  ul:     ({ children }) => <ul className="my-2.5 ml-5 list-disc space-y-1 text-gray-700">{children}</ul>,
  ol:     ({ children }) => <ol className="my-2.5 ml-5 list-decimal space-y-1 text-gray-700">{children}</ol>,
  li:     ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-gray-900">{children}</strong>,
  h1:     ({ children }) => <h3 className="text-base font-bold text-gray-900 mt-5 mb-2 first:mt-0">{children}</h3>,
  h2:     ({ children }) => <h3 className="text-base font-bold text-gray-900 mt-5 mb-2 first:mt-0">{children}</h3>,
  h3:     ({ children }) => <h4 className="text-sm font-bold text-gray-900 border-l-4 border-orange-400 pl-2 mt-6 mb-2 first:mt-0">{children}</h4>,
  hr:     () => <hr className="my-5 border-gray-200" />,
  a:      ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-orange-600 hover:underline">{children}</a>,
};

const EMPTY_FORM = {
  full_name: '', email: '', phone: '', current_city: '',
  experience_years: '', current_company: '', current_designation: '',
  highest_qualification: '', current_ctc: '', expected_ctc: '',
  notice_period: '', linkedin_url: '', key_skills: '',
  available_from: '', source: 'careers_portal', cover_letter: '',
};

function Header({ onBack }) {
  return (
    <div className="bg-white/95 backdrop-blur border-b sticky top-0 z-10">
      <div className="max-w-5xl mx-auto px-4 py-4 flex items-center gap-4">
        {onBack && (
          <button onClick={onBack} className="p-2 -ml-2 hover:bg-gray-100 rounded-lg transition-colors">
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
        )}
        <img src="/favicon.svg?v=7" alt="Maxvolt Energy" className="h-10 object-contain" />
        <div>
          <h1 className="text-lg font-bold text-gray-900 leading-tight">Careers at Maxvolt Energy</h1>
          <p className="text-gray-500 text-xs">Build the future of energy with us</p>
        </div>
      </div>
    </div>
  );
}

// Warm gradient hero banner — sits above the job list only, giving the
// portal a recognizable "company careers page" identity instead of opening
// straight into a plain list.
function Hero() {
  return (
    <div className="bg-gradient-to-br from-orange-500 via-orange-500 to-amber-600 text-white">
      <div className="max-w-5xl mx-auto px-4 py-12 sm:py-16">
        <div className="inline-flex items-center gap-1.5 bg-white/15 text-white text-xs font-medium px-3 py-1 rounded-full mb-4">
          <Sparkles className="w-3.5 h-3.5" /> We're hiring
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">Join Maxvolt Energy Industries</h1>
        <p className="text-orange-50 mt-3 max-w-xl text-base leading-relaxed">
          Power the future of energy with a team that's building it. Explore open roles across the organization.
        </p>
      </div>
    </div>
  );
}

function JobListPage({ jobs, loading, onSelect }) {
  const [search, setSearch] = useState('');
  const [filterDept, setFilterDept] = useState('all');
  const [filterLoc, setFilterLoc] = useState('all');
  const [filterType, setFilterType] = useState('all');
  const depts = [...new Set(jobs.map(j => j.department).filter(Boolean))];
  const locs = [...new Set(jobs.map(j => j.location).filter(Boolean))];
  const types = [...new Set(jobs.map(j => j.employment_type).filter(Boolean))];

  const filtered = jobs.filter(j => {
    const q = search.toLowerCase();
    const matchSearch = !q || [j.position_title, j.department, j.location, ...(j.required_skills || [])].filter(Boolean).join(' ').toLowerCase().includes(q);
    const matchDept = filterDept === 'all' || j.department === filterDept;
    const matchLoc = filterLoc === 'all' || j.location === filterLoc;
    const matchType = filterType === 'all' || j.employment_type === filterType;
    return matchSearch && matchDept && matchLoc && matchType;
  }).sort((a, b) => String(b.published_date || '').localeCompare(String(a.published_date || '')));

  const empTypeLabel = t => ({ full_time: 'Full Time', part_time: 'Part Time', contract: 'Contract', intern: 'Internship' }[t] || t);

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Open Positions</h2>
        <p className="text-gray-500 text-sm mt-1">Find your next opportunity at Maxvolt Energy Industries Limited</p>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <Input className="pl-9" placeholder="Search positions..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="flex gap-2 flex-wrap">
          <select aria-label="Department" className="h-9 rounded-md border bg-white px-2 text-sm" value={filterDept} onChange={e => setFilterDept(e.target.value)}><option value="all">All departments</option>{depts.map(d => <option key={d} value={d}>{d}</option>)}</select>
          <select aria-label="Location" className="h-9 rounded-md border bg-white px-2 text-sm" value={filterLoc} onChange={e => setFilterLoc(e.target.value)}><option value="all">All locations</option>{locs.map(d => <option key={d} value={d}>{d}</option>)}</select>
          <select aria-label="Job type" className="h-9 rounded-md border bg-white px-2 text-sm" value={filterType} onChange={e => setFilterType(e.target.value)}><option value="all">All job types</option>{types.map(d => <option key={d} value={d}>{empTypeLabel(d)}</option>)}</select>
          {(filterDept !== 'all' || filterLoc !== 'all' || filterType !== 'all' || search) && <Button size="sm" variant="ghost" onClick={() => { setFilterDept('all'); setFilterLoc('all'); setFilterType('all'); setSearch(''); }}>Clear</Button>}
        </div>
      </div>

      <p className="text-sm text-gray-500">{filtered.length} open position{filtered.length !== 1 ? 's' : ''}</p>

      {loading ? (
        <div className="text-center py-20 text-gray-400"><Loader2 className="w-8 h-8 animate-spin mx-auto mb-3" />Loading openings...</div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-20">
          <Briefcase className="w-12 h-12 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-500 font-medium">No open positions found</p>
          <p className="text-gray-400 text-sm">Check back soon for new opportunities</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map(job => {
            const rawJd = job.ai_job_description || job.job_description || '';
            const plain = parsePlainJd(rawJd);
            const { fields: jdFields, body: jdBody } = plain ? { fields: [], body: aboutOf(plain) } : parseJdFields(rawJd);
            const salaryField = ctcText(job) ? { value: ctcText(job) } : (plain ? null : jdFields.find(f => /salary/i.test(f.label)));
            const posted = daysAgo(job.published_date); const closing = closesInDays(job.application_deadline);
            return (
            <Card key={job.id} className="group hover:shadow-lg hover:border-orange-200 transition-all cursor-pointer border-gray-200" onClick={() => onSelect(job.id)}>
              <CardContent className="p-6">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <h2 className="text-lg font-bold text-gray-900 group-hover:text-orange-600 transition-colors">{job.position_title}</h2>
                      {job.employment_type && <Badge className="bg-orange-100 text-orange-700 border-0">{empTypeLabel(job.employment_type)}</Badge>}
                      {arrangementLabel(job.work_arrangement) && <Badge variant="outline">{arrangementLabel(job.work_arrangement)}</Badge>}
                      {posted !== null && posted <= 7 && <Badge className="bg-green-100 text-green-700 border-0">New</Badge>}
                      {closing !== null && closing >= 0 && closing <= 7 && <Badge className="bg-red-100 text-red-700 border-0">Closing in {closing === 0 ? 'today' : `${closing} day${closing > 1 ? 's' : ''}`}</Badge>}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-gray-500 mb-3">
                      {job.department && <span className="flex items-center gap-1"><Building2 className="w-3.5 h-3.5" />{job.department}</span>}
                      {job.location && <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{job.location}</span>}
                      {tidyExperience(job.experience_required) && <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{tidyExperience(job.experience_required)}</span>}
                      {job.number_of_positions && <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" />{job.number_of_positions} position(s)</span>}
                      {salaryField && <span className="flex items-center gap-1 font-medium text-gray-700"><IndianRupee className="w-3.5 h-3.5" />{salaryField.value}</span>}
                    </div>
                    {jdBody && (
                      <p className="text-sm text-gray-600 line-clamp-2">{stripMarkdown(jdBody).slice(0, 220)}</p>
                    )}
                    {job.required_skills?.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-3">
                        {job.required_skills.slice(0, 5).map((s, i) => <Badge key={i} variant="outline" className="text-xs">{s}</Badge>)}
                        {job.required_skills.length > 5 && <Badge variant="outline" className="text-xs">+{job.required_skills.length - 5} more</Badge>}
                      </div>
                    )}
                    {job.application_deadline && (
                      <p className="text-xs text-red-500 mt-2 flex items-center gap-1">
                        <Calendar className="w-3 h-3" /> Apply by: {safeDate(job.application_deadline, 'dd MMM yyyy')}
                      </p>
                    )}
                  </div>
                  <div className="flex-shrink-0">
                    <Button className="bg-primary hover:bg-primary/90 gap-1">
                      View & Apply <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function JobDetailPage({ jobId, onBack }) {
  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [resumeFile, setResumeFile] = useState(null);
  const [aiConsent, setAiConsent] = useState(false);
  const [reading, setReading] = useState(false);
  const [cvNote, setCvNote] = useState(null);          // { ok, filled, warning, error }
  const [autoFilled, setAutoFilled] = useState({});    // what the CV filled in, so a later CV never overwrites what the applicant typed
  const [form, setForm] = useState(EMPTY_FORM);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // The CV is read the moment it is chosen and fills the form. Only empty fields — or ones an earlier CV filled and the applicant has not touched — are written.
  const QUAL = { '10th': '10th', '12th': '12th', diploma: 'Diploma', bachelors: "Bachelor's degree", masters: "Master's degree", phd: 'PhD', other: 'Other' };
  const readCv = async (file) => {
    setResumeFile(file || null); setCvNote(null);
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { setCvNote({ ok: false, error: 'That file is larger than 8 MB. Please upload a smaller PDF or DOCX.' }); return; }
    setReading(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const res = await fetch('/api/careers/read-cv', { method: 'POST', body: fd });
      const d = await res.json().catch(() => ({}));
      if (!d.success) { setCvNote({ ok: false, error: d.error || 'This CV could not be read. Please fill the form by hand.' }); return; }
      const next = { ...form }; const marks = { ...autoFilled }; let filled = 0;
      for (const [k, v] of Object.entries(d.fields || {})) {
        let val = String(v ?? '').trim();
        if (k === 'highest_qualification') val = QUAL[val] || val;
        if (!val || !(k in form)) continue;
        if (form[k] === '' || form[k] === autoFilled[k]) { next[k] = val; marks[k] = val; filled++; }
      }
      setForm(next); setAutoFilled(marks);
      setCvNote({ ok: true, filled, warning: d.warning || '' });
    } catch {
      setCvNote({ ok: false, error: 'This CV could not be read right now. You can fill the form by hand.' });
    } finally { setReading(false); }
  };
  const af = (k) => (autoFilled[k] && autoFilled[k] === form[k] ? 'bg-amber-50 border-amber-300' : '');

  useEffect(() => {
    (async () => {
      try {
        const res = await base44.functions.invoke('getPublishedJob', { jobId });
        setJob(res.data?.job || null);
      } catch (e) { setJob(null); }
      setLoading(false);
    })();
  }, [jobId]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!resumeFile) { toast.error('Please upload your CV'); return; }
    if (!form.full_name || !form.email || !form.phone) {
      toast.error('Name, email and phone are required');
      return;
    }
    if (ctcTooHigh(form.current_ctc) || ctcTooHigh(form.expected_ctc)) {
      toast.error('Please check your CTC — it looks too high. Enter it in lakhs per annum, for example 6.5');
      return;
    }
    setSubmitting(true);
    try {
      let resume_url = '';
      if (resumeFile) {
        const { file_url } = await base44.integrations.Core.UploadFile({ file: resumeFile });
        resume_url = file_url;
      }

      const submitRes = await base44.functions.invoke('submitJobApplication', {
        jobId,
        jobTitle: job?.position_title,
        jobDepartment: job?.department,
        currentCandidatesCount: job?.candidates_count || 0,
        candidateData: {
          ...form,
          experience_years: parseFloat(form.experience_years) || 0,
          current_ctc: ctcToRupees(form.current_ctc),
          expected_ctc: ctcToRupees(form.expected_ctc),
          notice_period: parseInt(form.notice_period) || 0,
          key_skills: form.key_skills ? form.key_skills.split(',').map(s => s.trim()).filter(Boolean) : [],
          resume_url,
          ai_consent: aiConsent,
        },
      });

      // submitJobApplication returns success:false (not an HTTP error) for a
      // detected duplicate — must be checked explicitly, since invoke()
      // resolves normally for any 200 response regardless of `success`.
      if (submitRes.data?.duplicate) {
        toast.error(submitRes.data.error || "You've already applied for this position.");
        setSubmitting(false);
        return;
      }
      if (submitRes.data?.success === false) {
        toast.error(submitRes.data.error || 'Failed to submit application');
        setSubmitting(false);
        return;
      }

      if (resume_url && submitRes.data?.candidate_id) {
        base44.functions.invoke('parseResume', {
          candidate_id: submitRes.data.candidate_id, resume_url, auto_triggered: true, ai_consent: aiConsent
        }).catch(() => {});
      }

      setSubmitted(true);
      toast.success('Application submitted successfully!');
    } catch (err) {
      toast.error('Failed to submit: ' + err.message);
    }
    setSubmitting(false);
  };

  if (loading) return (
    <div className="max-w-3xl mx-auto px-4 py-20 text-center text-gray-400">
      <Loader2 className="w-8 h-8 animate-spin mx-auto mb-3" />Loading job details...
    </div>
  );

  if (!job) return (
    <div className="max-w-3xl mx-auto px-4 py-20 text-center">
      <Briefcase className="w-14 h-14 text-gray-300 mx-auto mb-4" />
      <h2 className="text-xl font-semibold text-gray-700 mb-2">Job Not Found</h2>
      <p className="text-gray-500 mb-6">This position may no longer be available.</p>
      <Button onClick={onBack} className="bg-primary hover:bg-primary/90">View All Openings</Button>
    </div>
  );

  if (submitted) return (
    <div className="max-w-lg mx-auto px-4 py-20 text-center">
      <CheckCircle2 className="w-16 h-16 text-green-500 mx-auto mb-4" />
      <h2 className="text-2xl font-bold text-gray-900 mb-2">Application Received!</h2>
      <p className="text-gray-500 mb-2">Thank you for applying for <strong>{job.position_title}</strong>.</p>
      <p className="text-gray-400 text-sm mb-6">Our HR team will review your application and get in touch with you shortly.</p>
      <Button onClick={onBack} variant="outline">View Other Openings</Button>
    </div>
  );

  const jd = job.ai_job_description || job.job_description || '';
  const plainJd = parsePlainJd(jd);
  const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/career/${job.id}` : '';
  const copyLink = () => { try { navigator.clipboard.writeText(shareUrl); toast.success('Job link copied'); } catch { toast.error('Could not copy the link'); } };
  const { body: legacyBody } = plainJd ? { body: '' } : parseJdFields(jd);
  const bodyMd = plainJd ? plainToMarkdown(plainJd) : cleanJdMarkdown(legacyBody);
  const about = plainJd ? aboutOf(plainJd) : stripMarkdown(legacyBody);
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'JobPosting', title: job.position_title, description: about.slice(0, 4000) || job.position_title,
    datePosted: job.published_date ? String(job.published_date).slice(0, 10) : undefined, validThrough: job.application_deadline ? String(job.application_deadline).slice(0, 10) : undefined,
    employmentType: ({ full_time: 'FULL_TIME', part_time: 'PART_TIME', contract: 'CONTRACTOR', intern: 'INTERN', internship: 'INTERN' })[job.employment_type] || undefined,
    hiringOrganization: { '@type': 'Organization', name: 'MaxVolt Energy Industries Limited', sameAs: 'https://maxvoltenergy.com' },
    jobLocation: job.location ? { '@type': 'Place', address: { '@type': 'PostalAddress', addressLocality: job.location, addressCountry: 'IN' } } : undefined,
    jobLocationType: job.work_arrangement === 'remote' ? 'TELECOMMUTE' : undefined, skills: (job.required_skills || []).join(', ') || undefined,
    baseSalary: job.salary_range_min > 0 ? { '@type': 'MonetaryAmount', currency: 'INR', value: { '@type': 'QuantitativeValue', minValue: job.salary_range_min, maxValue: job.salary_range_max || job.salary_range_min, unitText: 'YEAR' } } : undefined,
  };
  try { document.title = `${job.position_title} — Careers at Maxvolt Energy`; } catch { /* ignore */ }
  const empLabel = { full_time: 'Full-time', part_time: 'Part-time', contract: 'Contract', intern: 'Internship' }[job.employment_type] || job.employment_type;
  const details = [
    ['Position', job.position_title, Briefcase], ['Department', nice(job.department), Building2], ['Location', [job.location, arrangementLabel(job.work_arrangement)].filter(Boolean).join(' · '), MapPin],
    ['Employment type', empLabel, Clock], ['Experience required', tidyExperience(job.experience_required), Clock], ['Number of positions', job.number_of_positions, Users],
    ['Salary range', ctcText(job), IndianRupee], ['Reports to', nice(job.reports_to_designation), Users],
  ].filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
      {/* Job header */}
      <Card>
        <CardContent className="p-6 space-y-4">
          <div className="flex flex-wrap items-start gap-3 justify-between">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold text-gray-900">{job.position_title}</h1>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-500 mt-2">
                {job.department && <span className="flex items-center gap-1"><Building2 className="w-3.5 h-3.5" />{nice(job.department)}</span>}
                {job.location && <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{job.location}</span>}
                {tidyExperience(job.experience_required) && <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{tidyExperience(job.experience_required)}</span>}
                {job.number_of_positions && <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" />{job.number_of_positions} {Number(job.number_of_positions) === 1 ? 'opening' : 'openings'}</span>}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {empLabel && <Badge className="bg-orange-100 text-orange-700 border-0 text-sm">{empLabel}</Badge>}
              {arrangementLabel(job.work_arrangement) && <Badge variant="outline" className="text-sm">{arrangementLabel(job.work_arrangement)}</Badge>}
            </div>
          </div>
          {ctcText(job) && <p className="text-sm font-semibold text-gray-800 flex items-center gap-1"><IndianRupee className="w-4 h-4" />{ctcText(job)}</p>}
          {job.required_skills?.length > 0 && (
            <div className="flex flex-wrap gap-1.5">{job.required_skills.map((s, i) => <Badge key={i} variant="outline" className="text-xs">{s}</Badge>)}</div>
          )}
          {job.application_deadline && (
            <p className="text-sm text-red-500 flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> Apply by {safeDate(job.application_deadline, 'dd MMMM yyyy')}</p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <a href="#apply"><Button size="sm" className="bg-primary hover:bg-primary/90" type="button">Apply now</Button></a>
            <Button size="sm" variant="outline" onClick={copyLink} type="button">Copy link</Button>
            <a className="inline-flex" href={`https://wa.me/?text=${encodeURIComponent(`${job.position_title} at Maxvolt Energy — ${shareUrl}`)}`} target="_blank" rel="noopener noreferrer"><Button size="sm" variant="outline" type="button">Share on WhatsApp</Button></a>
            <a className="inline-flex" href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`} target="_blank" rel="noopener noreferrer"><Button size="sm" variant="outline" type="button">Share on LinkedIn</Button></a>
          </div>
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
        </CardContent>
      </Card>

      {/* Role details — the same labelled grid for every job, built from the job record */}
      {details.length > 0 && (
        <Card>
          <CardContent className="p-6">
            <h2 className="text-lg font-bold text-gray-900 mb-4">Role Details</h2>
            <div className="grid sm:grid-cols-2 gap-x-6 gap-y-4">
              {details.map(([label, value, Icon]) => (
                <div key={label} className="flex items-start gap-3">
                  <div className="p-2 bg-orange-50 rounded-lg shrink-0"><Icon className="w-4 h-4 text-orange-600" /></div>
                  <div className="min-w-0">
                    <p className="text-xs text-gray-500">{label}</p>
                    <p className="text-sm font-semibold text-gray-900 break-words">{value}</p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Job description */}
      {bodyMd && (
        <Card>
          <CardContent className="p-6">
            <h2 className="text-lg font-bold text-gray-900 mb-2">About This Role</h2>
            <div className="max-w-none"><ReactMarkdown components={jdMarkdownComponents}>{bodyMd}</ReactMarkdown></div>
          </CardContent>
        </Card>
      )}

      {/* Application Form */}
      <Card id="apply">
        <CardContent className="p-6">
          <h2 className="text-lg font-bold text-gray-900 mb-6">Apply for This Position</h2>
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* CV first: reading it fills the rest of the form */}
            <div className="rounded-xl border-2 border-dashed border-orange-300 bg-orange-50/40 p-4">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">Step 1 · Upload your CV *</p>
              <label className="flex items-center gap-3 cursor-pointer rounded-lg bg-white border px-4 py-3 text-sm text-gray-700 hover:bg-gray-50">
                {reading ? <Loader2 className="w-5 h-5 animate-spin text-orange-500" /> : resumeFile ? <FileText className="w-5 h-5 text-orange-500" /> : <Upload className="w-5 h-5 text-gray-400" />}
                <span className="flex-1 truncate">{reading ? 'Reading your CV…' : resumeFile ? resumeFile.name : 'Choose your CV (PDF or DOCX, up to 8 MB)'}</span>
                {resumeFile && !reading && <span className="text-xs text-orange-600">Change</span>}
                <input type="file" className="hidden" accept=".pdf,.docx,.doc,.txt,.rtf" onChange={e => { const input = e.target; readCv(input.files[0]).finally(() => { input.value = ''; }); }} />
              </label>
              {cvNote?.ok && (
                <p className="flex items-start gap-1.5 text-sm text-green-700 mt-2"><Sparkles className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{cvNote.filled > 0 ? `We read your CV and filled ${cvNote.filled} field${cvNote.filled === 1 ? '' : 's'} below (shaded). Please check each one and correct anything that is wrong.` : 'We read your CV, but your form already had everything it said. Please check the details below.'}{cvNote.warning ? ` ${cvNote.warning}` : ''}</span></p>
              )}
              {cvNote && !cvNote.ok && <p className="text-sm text-amber-700 mt-2">{cvNote.error}</p>}
              {resumeFile && (
                <label className="flex items-start gap-2 mt-3 text-xs text-gray-500 cursor-pointer">
                  <input type="checkbox" checked={aiConsent} onChange={e => setAiConsent(e.target.checked)} className="mt-0.5 rounded" />
                  <span>Optional: I consent to my resume being processed by <strong>Groq</strong>, a third-party AI service, to assess my application in more depth (skills, experience, education and a written summary for our hiring team). Reading your CV to fill this form does not use any AI service, and leaving this unchecked does not affect your application.</span>
                </label>
              )}
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div><Label className="text-xs font-semibold">Full Name *</Label><Input className={`mt-1 ${af('full_name')}`} value={form.full_name} onChange={e => set('full_name', e.target.value)} required /></div>
              <div><Label className="text-xs font-semibold">Email *</Label><Input className={`mt-1 ${af('email')}`} type="email" value={form.email} onChange={e => set('email', e.target.value)} required /></div>
              <div><Label className="text-xs font-semibold">Phone *</Label><Input className={`mt-1 ${af('phone')}`} value={form.phone} onChange={e => set('phone', e.target.value)} required /></div>
              <div><Label className="text-xs font-semibold">Current City</Label><Input className={`mt-1 ${af('current_city')}`} value={form.current_city} onChange={e => set('current_city', e.target.value)} /></div>
              <div><Label className="text-xs font-semibold">Experience (years)</Label><Input className={`mt-1 ${af('experience_years')}`} type="number" min="0" value={form.experience_years} onChange={e => set('experience_years', e.target.value)} /></div>
              <div><Label className="text-xs font-semibold">Highest Qualification</Label><Input className={`mt-1 ${af('highest_qualification')}`} value={form.highest_qualification} onChange={e => set('highest_qualification', e.target.value)} /></div>
              <div><Label className="text-xs font-semibold">Current Company</Label><Input className={`mt-1 ${af('current_company')}`} value={form.current_company} onChange={e => set('current_company', e.target.value)} /></div>
              <div><Label className="text-xs font-semibold">Current Designation</Label><Input className={`mt-1 ${af('current_designation')}`} value={form.current_designation} onChange={e => set('current_designation', e.target.value)} /></div>
              <div><Label className="text-xs font-semibold">Current CTC (lakhs per annum)</Label><Input className={`mt-1 ${af('current_ctc')}`} type="number" inputMode="decimal" min="0" step="any" placeholder="e.g. 6 or 6.5" value={form.current_ctc} onChange={e => set('current_ctc', e.target.value)} />
                <p className={`text-xs mt-1 ${ctcTooHigh(form.current_ctc) ? 'text-red-600' : 'text-gray-500'}`}>{ctcPreview(form.current_ctc) || 'Yearly salary in lakhs — 6 means ₹6,00,000'}</p></div>
              <div><Label className="text-xs font-semibold">Expected CTC (lakhs per annum)</Label><Input className={`mt-1 ${af('expected_ctc')}`} type="number" inputMode="decimal" min="0" step="any" placeholder="e.g. 8 or 8.5" value={form.expected_ctc} onChange={e => set('expected_ctc', e.target.value)} />
                <p className={`text-xs mt-1 ${ctcTooHigh(form.expected_ctc) ? 'text-red-600' : 'text-gray-500'}`}>{ctcPreview(form.expected_ctc) || 'Yearly salary in lakhs — 8 means ₹8,00,000'}</p></div>
              <div><Label className="text-xs font-semibold">Notice Period (days)</Label><Input className={`mt-1 ${af('notice_period')}`} type="number" min="0" value={form.notice_period} onChange={e => set('notice_period', e.target.value)} /></div>
              <div><Label className="text-xs font-semibold">Available From</Label><Input className={`mt-1 ${af('available_from')}`} type="date" value={form.available_from} onChange={e => set('available_from', e.target.value)} /></div>
            </div>

            <div><Label className="text-xs font-semibold">Key Skills (comma-separated)</Label><Input className={`mt-1 ${af('key_skills')}`} value={form.key_skills} onChange={e => set('key_skills', e.target.value)} placeholder="e.g. Python, Project Management, Electrical" /></div>
            <div><Label className="text-xs font-semibold">LinkedIn Profile URL</Label><Input className={`mt-1 ${af('linkedin_url')}`} type="url" value={form.linkedin_url} onChange={e => set('linkedin_url', e.target.value)} /></div>
            <div>
              <Label className="text-xs font-semibold">How did you hear about us?</Label>
              <Select value={form.source} onValueChange={v => set('source', v)}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="careers_portal">Careers Portal</SelectItem>
                  <SelectItem value="linkedin">LinkedIn</SelectItem>
                  <SelectItem value="naukri">Naukri</SelectItem>
                  <SelectItem value="indeed">Indeed</SelectItem>
                  <SelectItem value="referral">Employee Referral</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-semibold">Cover Letter / Why do you want to join?</Label>
              <Textarea className="mt-1" rows={4} value={form.cover_letter} onChange={e => set('cover_letter', e.target.value)} placeholder="Tell us why you're a great fit for this role..." />
            </div>
            <div className="flex gap-3 pt-2">
              <Button type="submit" disabled={submitting} className="flex-1 bg-primary hover:bg-primary/90">
                {submitting ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Submitting...</> : 'Submit Application'}
              </Button>
              <Button type="button" variant="outline" onClick={onBack}>Back to Jobs</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export default function CareersPage() {
  const { jobId } = useParams();
  const navigate = useNavigate();
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        // Public endpoint (no auth) — this page is browsed by external
        // candidates with no HRMS login at all. base44.entities.JobRequisition
        // .list(...) used to be called here instead, which hits the generic
        // entities route that requires a valid JWT and 401s for anyone
        // without one — silently swallowed below, so every external visitor
        // just saw "No open positions found" while it kept working for
        // whoever happened to test it already logged into the HRMS in the
        // same browser. The published/not-expired/not-closed filtering also
        // now happens server-side (getPublishedJobs, functions.js) rather
        // than after the fact here.
        const res = await base44.functions.invoke('getPublishedJobs', {});
        const data = res.data || res;
        setJobs(data?.success ? (data.jobs || []) : []);
      } catch (e) { console.error(e); }
      setLoading(false);
    })();
  }, []);

  const handleSelectJob = (id) => navigate(`/careers/${id}`);
  const handleBack = () => navigate('/careers');

  return (
    <div className="min-h-screen bg-gray-50">
      <Header onBack={jobId ? handleBack : null} />
      {jobId
        ? <JobDetailPage jobId={jobId} onBack={handleBack} />
        : <>
            <Hero />
            <JobListPage jobs={jobs} loading={loading} onSelect={handleSelectJob} />
          </>
      }
      <div className="border-t bg-white py-4 text-center text-xs text-gray-400 mt-10">
        © {new Date().getFullYear()} Maxvolt Energy Industries Limited · All rights reserved
      </div>
    </div>
  );
}
