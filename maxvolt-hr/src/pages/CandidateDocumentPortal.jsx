import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import {
  CheckCircle2, Loader2, FileText, AlertCircle, Upload, Clock, XCircle, ShieldCheck, RotateCcw,
} from 'lucide-react';
import { DOCUMENT_ACCEPT, DOCUMENT_TYPES_TEXT, MAX_UPLOAD_MB, tooLarge } from '@/lib/documentFiles';

// every item takes several files; the list for this candidate (intern or regular) comes from the server
const FALLBACK_TYPES = [
  { key: 'aadhaar_card', label: 'Aadhaar Card', hint: 'Upload both sides: two photos (front and back), or one PDF with both.' },
  { key: 'pan_card', label: 'PAN Card', hint: 'Upload a clear photo of your PAN card.' },
];
const MAX_FILES = 20;
const filesOf = (d) => (d?.files?.length ? d.files : d?.file_url ? [{ file_url: d.file_url, filename: d.filename }] : []);

const STATUS_CONFIG = {
  pending:               { label: 'Pending',              color: 'bg-gray-100 text-gray-600',    icon: Clock },
  submitted:             { label: 'Submitted — Awaiting Review', color: 'bg-blue-100 text-blue-700', icon: FileText },
  verified:              { label: 'Verified',              color: 'bg-green-100 text-green-700',  icon: ShieldCheck },
  rejected:              { label: 'Requires Resubmission', color: 'bg-red-100 text-red-700',       icon: XCircle },
};

export default function CandidateDocumentPortal() {
  const { token } = useParams();
  const [loading, setLoading] = useState(true);
  const [candidate, setCandidate] = useState(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [uploading, setUploading] = useState({});
  const [pending, setPending] = useState({}); // newly selected/uploaded files, not yet submitted
  const [expectedDoj, setExpectedDoj] = useState('');
  const [failed, setFailed] = useState({});   // shown under the item: a pop-up message is easy to miss on a phone
  const [hasOtherOffer, setHasOtherOffer] = useState(false);
  const [otherOffer, setOtherOffer] = useState({ company_name: '', offered_ctc: '', joining_date: '' });

  useEffect(() => {
    if (!token) { setError('Invalid link.'); setLoading(false); return; }
    base44.functions.invoke('getCandidateDocPortal', { token }).then(res => {
      if (res.data?.success) {
        setCandidate(res.data.candidate);
        setExpectedDoj(res.data.candidate.expected_doj || '');
        setHasOtherOffer(!!res.data.candidate.has_other_offer);
        setOtherOffer(res.data.candidate.other_offer_details || { company_name: '', offered_ctc: '', joining_date: '' });
      } else {
        setError(res.data?.error || 'Link not found or invalid.');
      }
      setLoading(false);
    }).catch(() => { setError('Failed to load. Please try again.'); setLoading(false); });
  }, [token]);

  const handleFileSelect = async (docKey, fileList) => {
    let files = Array.from(fileList || []);
    if (!files.length) return;
    const d = candidate?.documents?.[docKey];
    const room = MAX_FILES - (pending[docKey]?.files?.length || 0) - (d?.status === 'rejected' ? 0 : filesOf(d).length);
    if (files.length > room) { toast.error(`At most ${MAX_FILES} files for one item.`); files = files.slice(0, Math.max(0, room)); }
    setUploading(u => ({ ...u, [docKey]: true }));
    setFailed(f => ({ ...f, [docKey]: '' }));
    let done = 0;
    const problem = (m) => { toast.error(m); setFailed(f => ({ ...f, [docKey]: m })); };
    // each file is kept as soon as it is up, so one failure does not lose the others
    for (const file of files) {
      if (tooLarge(file)) { problem(`${file.name} is larger than ${MAX_UPLOAD_MB} MB.`); continue; }
      try {
        const { file_url } = await base44.integrations.Core.UploadFile({ file });
        setPending(p => ({ ...p, [docKey]: { files: [...(p[docKey]?.files || []), { file_url, filename: file.name }] } }));
        done += 1;
      } catch (e) {
        problem(`${file.name} could not be uploaded: ${e.message}`);
      }
    }
    if (done) toast.success(`${done} file${done > 1 ? 's' : ''} added. Press "Submit Documents" to send.`);
    setUploading(u => ({ ...u, [docKey]: false }));
  };
  const removeFile = (docKey, url) => setPending(p => {
    const files = (p[docKey]?.files || []).filter(f => f.file_url !== url);
    const next = { ...p, [docKey]: { files } };
    if (!files.length) delete next[docKey];
    return next;
  });

  const handleSubmit = async () => {
    const someNewUpload = Object.keys(pending).length > 0;
    if (!someNewUpload && !expectedDoj) {
      toast.error('Please upload at least one document or confirm your expected date of joining.');
      return;
    }
    if (!expectedDoj) { toast.error('Please provide your expected/confirmed date of joining.'); return; }
    if (hasOtherOffer && (!otherOffer.company_name || !otherOffer.offered_ctc)) {
      toast.error('Please provide the other offer\'s company name and CTC.'); return;
    }
    setSubmitting(true);
    try {
      const res = await base44.functions.invoke('submitCandidateDocuments', {
        token,
        documents: pending,
        expected_doj: expectedDoj,
        has_other_offer: hasOtherOffer,
        other_offer_details: hasOtherOffer ? otherOffer : null,
      });
      if (res.data?.success) {
        setSubmitted(true);
      } else {
        toast.error(res.data?.error || 'Submission failed.');
      }
    } catch (e) {
      toast.error('Error: ' + e.message);
    }
    setSubmitting(false);
  };

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <Loader2 className="w-8 h-8 animate-spin text-orange-500" />
    </div>
  );

  if (error) return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-lg p-8 text-center">
        <AlertCircle className="w-12 h-12 text-red-400 mx-auto mb-4" />
        <h2 className="text-xl font-bold text-gray-800 mb-2">Link Not Valid</h2>
        <p className="text-gray-500">{error}</p>
      </div>
    </div>
  );

  if (submitted) return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <div className="max-w-lg w-full bg-white rounded-2xl shadow-lg p-8 text-center">
        <CheckCircle2 className="w-16 h-16 text-green-500 mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-gray-800 mb-2">Documents Submitted!</h2>
        <p className="text-gray-600">
          Thank you. Our HR team will review your documents shortly.
        </p>
      </div>
    </div>
  );

  const docs = candidate?.documents || {};
  const DOC_TYPES = candidate?.doc_types?.length ? candidate.doc_types : FALLBACK_TYPES;

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-white border-b shadow-sm">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center gap-4">
          <img src="/favicon.svg?v=7" alt="Maxvolt Energy" className="h-10 object-contain" />
          <div>
            <h1 className="text-lg font-bold text-gray-900">Maxvolt Energy Industries Limited</h1>
            <p className="text-xs text-gray-500">Document Submission Portal</p>
          </div>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
        <div className="bg-white rounded-2xl shadow-sm border p-6">
          <h2 className="text-xl font-bold text-gray-900 mb-1">Dear {candidate?.full_name},</h2>
          <p className="text-sm text-gray-500">
            Before we can proceed with your offer for <strong>{candidate?.position_applied || 'the role'}</strong>, please submit the documents below.
          </p>
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <strong>You can upload more than one file under each item</strong> — for example a separate PDF for each month, and the front and back of your Aadhaar card. {DOCUMENT_TYPES_TEXT} are accepted. Add all your files, then press <strong>Submit Documents</strong>.
          </p>
        </div>

        {DOC_TYPES.map(t => {
          const d = docs[t.key] || {};
          const sc = t.optional && (!d.status || d.status === 'pending') ? { ...STATUS_CONFIG.pending, label: 'Optional' } : STATUS_CONFIG[d.status] || STATUS_CONFIG.pending;
          const StatusIcon = sc.icon;
          const canUpload = d.status !== 'verified';
          const newFiles = pending[t.key]?.files || [];
          const sentBefore = d.status === 'rejected' ? [] : filesOf(d);
          return (
            <div key={t.key} className="bg-white rounded-2xl shadow-sm border p-6">
              <div className="flex items-center justify-between gap-3 mb-1">
                <h3 className="font-semibold text-gray-900">{t.label} <span className={`ml-1 text-xs font-normal ${t.optional ? 'text-gray-500' : 'text-red-600'}`}>{t.optional ? '(optional)' : '*'}</span></h3>
                <span className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full ${sc.color}`}>
                  <StatusIcon className="w-3.5 h-3.5" /> {sc.label}
                </span>
              </div>
              <p className="text-xs text-gray-500 mb-3">{t.hint}</p>
              {d.status === 'rejected' && d.rejection_reason && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700 mb-3 flex items-start gap-2">
                  <RotateCcw className="w-4 h-4 mt-0.5 flex-shrink-0" />
                  <span><strong>Resubmission needed:</strong> {d.rejection_reason}</span>
                </div>
              )}
              {sentBefore.length > 0 && (
                <p className="text-xs text-gray-500 mb-2 break-words">Already submitted ({sentBefore.length}): {sentBefore.map(f => f.filename || 'file').join(', ')}</p>
              )}
              {newFiles.length > 0 && (
                <ul className="text-xs text-green-700 mb-2 space-y-1">
                  {newFiles.map(f => (
                    <li key={f.file_url} className="flex items-center gap-2">
                      <span className="min-w-0 break-all">✓ {f.filename} (not yet submitted)</span>
                      <button type="button" aria-label={`Remove ${f.filename}`} onClick={() => removeFile(t.key, f.file_url)} className="text-red-600 underline flex-shrink-0">Remove</button>
                    </li>
                  ))}
                </ul>
              )}
              {failed[t.key] && <p role="alert" className="text-xs text-red-600 mb-2 break-words">{failed[t.key]}</p>}
              {canUpload && (
                <label className="cursor-pointer inline-block">
                  <input
                    type="file" className="hidden" multiple accept={DOCUMENT_ACCEPT} disabled={uploading[t.key]}
                    onChange={e => { const picked = Array.from(e.target.files || []); e.target.value = ''; handleFileSelect(t.key, picked); }}
                  />
                  <Button type="button" variant="outline" size="sm" disabled={uploading[t.key]} asChild>
                    <span>
                      {uploading[t.key] ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Upload className="w-4 h-4 mr-1.5" />}
                      {newFiles.length || sentBefore.length ? 'Add more files' : d.status === 'rejected' ? 'Resubmit files' : 'Upload files'}
                    </span>
                  </Button>
                </label>
              )}
            </div>
          );
        })}

        <div className="bg-white rounded-2xl shadow-sm border p-6 space-y-4">
          <div>
            <Label className="text-sm font-medium">Expected / Confirmed Date of Joining *</Label>
            <Input type="date" value={expectedDoj} onChange={e => setExpectedDoj(e.target.value)} className="mt-1" required />
          </div>

          <div>
            <Label className="text-sm font-medium mb-2 block">Are you currently holding any other offer?</Label>
            <div className="flex gap-3">
              <Button type="button" variant={hasOtherOffer ? 'default' : 'outline'} size="sm" onClick={() => setHasOtherOffer(true)}>Yes</Button>
              <Button type="button" variant={!hasOtherOffer ? 'default' : 'outline'} size="sm" onClick={() => setHasOtherOffer(false)}>No</Button>
            </div>
          </div>

          {hasOtherOffer && (
            <div className="grid sm:grid-cols-3 gap-3 bg-amber-50 border border-amber-200 rounded-lg p-4">
              <div>
                <Label className="text-xs">Company Name *</Label>
                <Input value={otherOffer.company_name} onChange={e => setOtherOffer(o => ({ ...o, company_name: e.target.value }))} className="mt-1" />
              </div>
              <div>
                <Label className="text-xs">Offered CTC (₹) *</Label>
                <Input type="number" value={otherOffer.offered_ctc} onChange={e => setOtherOffer(o => ({ ...o, offered_ctc: e.target.value }))} className="mt-1" />
              </div>
              <div>
                <Label className="text-xs">Joining Date</Label>
                <Input type="date" value={otherOffer.joining_date} onChange={e => setOtherOffer(o => ({ ...o, joining_date: e.target.value }))} className="mt-1" />
              </div>
            </div>
          )}

          <Button onClick={handleSubmit} disabled={submitting || Object.values(uploading).some(Boolean)} className="w-full bg-primary hover:bg-primary/90 text-primary-foreground py-3 text-base font-semibold">
            {submitting ? <><Loader2 className="w-5 h-5 mr-2 animate-spin" /> Submitting...</> : 'Submit Documents'}
          </Button>
        </div>
      </div>

      <footer className="text-center py-6 text-xs text-gray-400 border-t mt-8">
        Maxvolt Energy Industries Limited · E-82 Bulandshahr Road Industrial Area, Ghaziabad, UP – 201009
      </footer>
    </div>
  );
}
