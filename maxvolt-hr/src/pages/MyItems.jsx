import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Loader2, Shirt } from 'lucide-react';

const fmt = (s) => { const d = new Date(String(s || '').slice(0, 10) + 'T00:00:00'); return isNaN(d) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };
export default function MyItems() {
  const [rows, setRows] = useState(null);
  useEffect(() => { base44.functions.invoke('di_mine', {}).then((r) => setRows((r?.data || r).records || [])).catch(() => setRows([])); }, []);
  return (
    <div className="p-4 md:p-6 max-w-2xl mx-auto space-y-4">
      <div><h1 className="text-2xl font-bold">My Items</h1><p className="text-sm text-gray-500">Jackets, T-shirts, raincoats and other items you have received from the front desk.</p></div>
      {!rows ? <div className="py-10 flex justify-center"><Loader2 className="animate-spin" /></div> : rows.length === 0 ? <p className="text-gray-500 text-sm">Nothing received yet.</p> : (
        <div className="grid gap-2">{rows.map((r) => (
          <div key={r.id} className="rounded-xl border bg-white p-3 flex items-center gap-3"><Shirt className="w-5 h-5 text-amber-700" />
            <div className="flex-1"><b>{r.item_name}</b>{r.size ? ` · size ${r.size}` : ''}{r.quantity > 1 ? ` · × ${r.quantity}` : ''}<div className="text-xs text-gray-500">Given on {fmt(r.issued_date)}{r.issued_by_name ? ` by ${r.issued_by_name}` : ''}</div></div>
          </div>))}</div>
      )}
    </div>
  );
}
