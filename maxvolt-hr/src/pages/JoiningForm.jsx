import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, AlertCircle, CheckCircle2, Upload, FileText, X } from 'lucide-react';

// Opened from the e-mail that follows an offer letter. No login: the link itself is the key.
//   enrollment → the candidate's details and documents;  prejoining → what the reporting manager arranges before day one.
const shown = (f, a) => !f.showIf || String(a[f.showIf.field] ?? '') === f.showIf.equals;
const isEmpty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);

function FileField({ field, value, onChange, error }) {
  const ref = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const multiple = field.type === 'files';
  const list = multiple ? (value || []) : (value ? [value] : []);
  const upload = async (files) => {
    setErr(''); setBusy(true);
    try {
      const out = [];
      for (const file of Array.from(files).slice(0, multiple ? 6 - list.length : 1)) {
        if (file.size > 10 * 1024 * 1024) { setErr(`${file.name} is larger than 10 MB.`); continue; }
        const fd = new FormData(); fd.append('file', file);
        const r = await fetch('/api/upload', { method: 'POST', body: fd });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.file_url) throw new Error(d.error || 'Upload failed');
        out.push({ url: d.file_url, name: file.name });
      }
      if (out.length) onChange(multiple ? [...list, ...out] : out[0]);
    } catch (e) { setErr(e.message || 'Upload failed, please try again.'); }
    setBusy(false); if (ref.current) ref.current.value = '';
  };
  return (
    <div>
      <input ref={ref} type="file" className="hidden" accept="image/*,.pdf" multiple={multiple} onChange={(e) => e.target.files?.length && upload(e.target.files)} />
      {list.map((f, i) => (
        <div key={i} className="flex items-center gap-2 rounded-lg border bg-green-50 border-green-200 px-3 py-2 text-sm mb-1.5">
          <FileText className="w-4 h-4 text-green-700 shrink-0" /><span className="truncate flex-1">{f.name}</span>
          <button type="button" aria-label="Remove file" onClick={() => onChange(multiple ? list.filter((_, j) => j !== i) : null)}><X className="w-4 h-4 text-gray-500" /></button>
        </div>
      ))}
      {(multiple ? list.length < 6 : !list.length) && (
        <button type="button" disabled={busy} onClick={() => ref.current?.click()} className={`w-full flex items-center justify-center gap-2 rounded-lg border-2 border-dashed px-3 py-3 text-sm font-medium ${error || err ? 'border-red-300 text-red-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}{busy ? 'Uploading…' : multiple ? 'Upload photos or PDFs' : 'Take a photo or upload a file'}
        </button>
      )}
      {err && <div className="text-xs text-red-600 mt-1">{err}</div>}
    </div>
  );
}

function Field({ f, value, onChange, error, locked }) {
  const base = 'w-full';
  if (f.type === 'yesno') {
    return (
      <div className="flex gap-2">
        {['Yes', 'No'].map((o) => (
          <button key={o} type="button" onClick={() => onChange(o)} className={`flex-1 rounded-lg border px-4 py-3 text-sm font-semibold transition ${value === o ? (o === 'Yes' ? 'bg-amber-600 border-amber-600 text-white' : 'bg-gray-700 border-gray-700 text-white') : 'bg-white text-gray-700 hover:bg-gray-50'}`}>{o}</button>
        ))}
      </div>
    );
  }
  if (f.type === 'select') {
    return (
      <div className="flex flex-wrap gap-2">
        {f.options.map((o) => (
          <button key={o} type="button" onClick={() => onChange(o)} className={`rounded-lg border px-4 py-2.5 text-sm font-medium transition ${value === o ? 'bg-amber-600 border-amber-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>{o}</button>
        ))}
      </div>
    );
  }
  if (f.type === 'file' || f.type === 'files') return <FileField field={f} value={value} onChange={onChange} error={error} />;
  if (f.type === 'longtext') return <textarea rows={3} value={value || ''} onChange={(e) => onChange(e.target.value)} className={`${base} rounded-lg border px-3 py-2 text-sm ${error ? 'border-red-400' : ''}`} />;
  const props = f.type === 'date' ? { type: 'date' } : f.type === 'phone' ? { type: 'tel', inputMode: 'tel' } : f.type === 'number' || f.type === 'aadhaar' || f.type === 'pincode' ? { inputMode: 'numeric' } : f.type === 'pan' || f.type === 'ifsc' ? { autoCapitalize: 'characters' } : {};
  return <Input {...props} value={value || ''} disabled={locked} placeholder={f.placeholder || ''} onChange={(e) => onChange(f.type === 'pan' || f.type === 'ifsc' ? e.target.value.toUpperCase() : e.target.value)} className={error ? 'border-red-400' : ''} />;
}

export default function JoiningForm() {
  const { token } = useParams();
  const [info, setInfo] = useState(null);
  const [problem, setProblem] = useState('');
  const [answers, setAnswers] = useState({});
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [saved, setSaved] = useState('');
  const timer = useRef(null);
  const loaded = useRef(false);

  useEffect(() => {
    fetch(`/api/joining-forms/${encodeURIComponent(token)}`).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return setProblem(d.error || 'This link is not valid.');
      setInfo(d);
      if (d.status === 'submitted') return setDone(true);
      const start = { ...(d.prefill ? Object.fromEntries(d.definition.flatMap((s) => s.fields).filter((f) => f.prefill && d.prefill[f.prefill]).map((f) => [f.key, d.prefill[f.prefill]])) : {}), ...(d.answers || {}) };
      if (d.kind === 'prejoining' && !start.candidate_name) start.candidate_name = d.candidate_name;
      setAnswers(start); loaded.current = true;
    }).catch(() => setProblem('Could not open the form. Please check your internet connection and try again.'));
  }, [token]);

  // save what has been typed so far, so the link can be closed and opened again later
  useEffect(() => {
    if (!loaded.current || done) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      fetch(`/api/joining-forms/${encodeURIComponent(token)}/draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers }) })
        .then((r) => r.ok && setSaved('Saved')).catch(() => {});
    }, 1500);
    return () => clearTimeout(timer.current);
  }, [answers, token, done]);

  const sections = useMemo(() => (info?.definition || []).map((s) => ({ ...s, fields: s.fields.filter((f) => shown(f, answers)) })).filter((s) => s.fields.length), [info, answers]);
  const requiredLeft = sections.flatMap((s) => s.fields).filter((f) => f.required && isEmpty(answers[f.key])).length;
  const set = (k, v) => { setAnswers((a) => ({ ...a, [k]: v })); setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e)); setSaved(''); };

  const submit = async () => {
    setBusy(true); setErrors({});
    try {
      const r = await fetch(`/api/joining-forms/${encodeURIComponent(token)}/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers }) });
      const d = await r.json().catch(() => ({}));
      if (r.ok) return setDone(true);
      if (d.errors) { setErrors(d.errors); const first = document.querySelector('[data-bad="1"]'); first?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      setSaved(d.error || 'Could not submit. Please try again.');
    } catch { setSaved('Could not submit. Please check your internet connection and try again.'); }
    setBusy(false);
  };

  const isEnroll = info?.kind === 'enrollment';
  return (
    <div className="min-h-screen bg-amber-50/40 py-6 px-3">
      <div className="max-w-xl mx-auto">
        <div className="text-center mb-5">
          <div className="text-xs tracking-wide uppercase text-amber-800 font-semibold">Maxvolt Energy Industries Limited</div>
          <h1 className="text-2xl font-bold text-gray-900 mt-1">{info?.label || 'Joining form'}</h1>
        </div>

        {!info && !problem && <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-amber-700" /></div>}
        {problem && !info && <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex gap-2"><AlertCircle className="w-5 h-5 shrink-0" /><div>{problem}</div></div>}

        {info && done && (
          <div className="rounded-xl border bg-white p-8 text-center shadow-sm">
            <CheckCircle2 className="w-12 h-12 text-green-600 mx-auto" />
            <h2 className="text-lg font-semibold mt-3">Thank you{isEnroll ? `, ${String(info.candidate_name || '').split(' ')[0]}` : ''}!</h2>
            <p className="text-sm text-gray-600 mt-1">{isEnroll ? 'Your enrollment details are with HR. We look forward to welcoming you.' : `The arrangements for ${info.candidate_name} have been shared with IT and the Front Desk.`}</p>
          </div>
        )}

        {info && !done && (
          <div className="space-y-4">
            <div className="rounded-xl border bg-white p-4 text-sm shadow-sm">
              <div className="font-semibold text-gray-900">{info.candidate_name}</div>
              <div className="text-gray-600">{[info.designation, info.department].filter(Boolean).join(' · ')}</div>
              {info.joining_date && <div className="text-gray-600">Joining on {new Date(info.joining_date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</div>}
              {!isEnroll && <div className="text-xs text-gray-500 mt-1">Filling as {info.recipient_name || 'reporting manager'}</div>}
              <div className="text-xs text-gray-500 mt-1">{isEnroll ? 'Fields marked * are required. Your answers are saved as you type — you can close this page and come back.' : 'Fields marked * are required. Tap Yes or No — most questions need nothing else.'}</div>
            </div>

            {sections.map((s) => (
              <div key={s.section} className="rounded-xl border bg-white p-4 shadow-sm space-y-4">
                <div><h2 className="font-semibold text-gray-900">{s.section}</h2>{s.note && <p className="text-xs text-gray-500">{s.note}</p>}</div>
                {s.fields.map((f) => (
                  <div key={f.key} data-bad={errors[f.key] ? '1' : '0'}>
                    <label className="block text-sm font-medium text-gray-800 mb-1.5">{f.label}{f.required && <span className="text-red-600"> *</span>}</label>
                    <Field f={f} value={answers[f.key]} onChange={(v) => set(f.key, v)} error={errors[f.key]} locked={f.locked} />
                    {errors[f.key] && <div className="text-xs text-red-600 mt-1">{errors[f.key]}</div>}
                  </div>
                ))}
              </div>
            ))}

            <div className="sticky bottom-0 bg-amber-50/90 backdrop-blur py-3">
              {saved && <div className="text-xs text-center text-gray-500 mb-1">{saved}</div>}
              <Button className="w-full h-12 text-base" onClick={submit} disabled={busy}>{busy && <Loader2 className="w-4 h-4 animate-spin mr-2" />}Submit{requiredLeft ? ` (${requiredLeft} required left)` : ''}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
