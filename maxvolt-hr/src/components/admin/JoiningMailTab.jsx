import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

const call = async (name, params = {}) => {
  const res = await base44.functions.invoke(name, params);
  const d = res?.data || res;
  if (d && d.success === false) throw new Error(d.error || 'Request failed');
  return d;
};

const LISTS = [
  { key: 'it_emails', people: 'it_people', title: 'Who in IT receives the arrangements e-mail', placeholder: 'it-team@maxvoltenergy.com',
    note: (names) => `Everyone in the IT department${names ? ` (${names})` : ' (none found — add an address below)'} gets it, in the app and by e-mail.` },
  { key: 'front_desk_emails', people: 'front_desk_people', title: 'Who at the Front Desk receives the arrangements e-mail', placeholder: 'frontdesk@maxvoltenergy.com',
    note: (names) => `Everyone with the Front Desk Admin role${names ? ` (${names})` : ' (none found — add an address below)'} gets it by e-mail, with the visiting card, phone, number and hotel answers only.` },
];
const asText = (config, key) => (config?.[key] || []).join(', ');

// Admin Panel → Joining Mails: extra mailboxes for the Pre-Joining Arrangements e-mail. A list changes only when an admin saves it.
export default function JoiningMailTab() {
  const [data, setData] = useState(null);
  const [text, setText] = useState({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    call('jf_config_get')
      .then((d) => { setData(d); setText(Object.fromEntries(LISTS.map((l) => [l.key, asText(d.config, l.key)]))); })
      .catch((e) => setError(e.message));
  }, []);

  const save = async (key) => {
    setBusy(key);
    try {
      const d = await call('jf_config_save', { [key]: text[key] });    // only this list is sent; the other stays as saved
      setData((x) => ({ ...x, config: d.config })); setText((t) => ({ ...t, [key]: asText(d.config, key) })); toast.success('Saved');
    } catch (e) { toast.error(e.message); }
    setBusy('');
  };

  if (error) return <div className="p-4 text-sm text-red-700">{error}</div>;
  if (!data) return <div className="py-10 flex justify-center"><Loader2 className="animate-spin" /></div>;

  return (
    <div className="space-y-4 max-w-3xl">
      {LISTS.map((l) => (
        <div key={l.key} className="rounded-xl border bg-white p-4 space-y-2">
          <div className="font-semibold">{l.title}</div>
          <p className="text-xs text-gray-500">{l.note((data[l.people] || []).map((u) => u.name || u.email).join(', '))} Add any other mailbox here, separated by commas (up to 10).</p>
          <div className="flex gap-2">
            <Input value={text[l.key]} onChange={(e) => setText((t) => ({ ...t, [l.key]: e.target.value }))} placeholder={l.placeholder} />
            <Button onClick={() => save(l.key)} disabled={!!busy || text[l.key] === asText(data.config, l.key)}>{busy === l.key ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save'}</Button>
          </div>
          <p className="text-xs text-gray-500">Saved: {asText(data.config, l.key) || 'no extra address'}</p>
        </div>
      ))}
    </div>
  );
}
