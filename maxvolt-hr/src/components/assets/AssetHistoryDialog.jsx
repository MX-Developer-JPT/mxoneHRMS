import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Loader2 } from 'lucide-react';
import { fmtDate } from '@/lib/assetDates';
import { statusText } from '@/lib/assetRegister';
import AssetActivityLog from '@/components/assets/AssetActivityLog';

/** Everything on record for one asset: purchase details, handover letters, repairs and the full change history. */
export default function AssetHistoryDialog({ asset, holderName, maintenance, letters, onClose }) {
  const [logs, setLogs] = useState(null);
  useEffect(() => {
    if (!asset) return;
    setLogs(null);
    base44.entities.AssetActivityLog.filter({ asset_id: asset.id }, '-created_date', 500).then(setLogs).catch(() => setLogs([]));
  }, [asset]);
  if (!asset) return null;
  const repairs = maintenance.filter((m) => m.asset_id === asset.id);
  const mine = letters.filter((l) => (l.asset_ids || []).includes(asset.id));
  const facts = [
    ['Status', statusText(asset.status)], ['Condition', asset.condition], ['With', holderName], ['Serial number', asset.serial_number],
    ['IMEI', [asset.specs?.imei_1, asset.specs?.imei_2].filter(Boolean).join(', ')], ['Vendor', asset.vendor_name], ['Invoice', asset.invoice_number],
    ['Purchased', asset.purchase_date && fmtDate(asset.purchase_date)], ['Cost', Number(asset.purchase_cost) ? `₹${Number(asset.purchase_cost).toLocaleString('en-IN')}` : ''],
    ['Warranty till', asset.warranty_expiry && fmtDate(asset.warranty_expiry)], ['Last returned', asset.returned_date && fmtDate(asset.returned_date)],
  ].filter(([, v]) => v);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{asset.asset_id} — {asset.asset_name}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm">
          {facts.map(([k, v]) => <div key={k} className="rounded-md bg-muted p-2"><p className="text-[11px] text-muted-foreground">{k}</p><p className="font-medium break-words capitalize">{v}</p></div>)}
        </div>
        {mine.length > 0 && (
          <div>
            <p className="text-sm font-semibold mb-1">Handover letters</p>
            {mine.map((l) => (
              <div key={l.id} className="text-xs border rounded-md p-2 mb-1">
                <span className="font-mono">{l.ref_no}</span> · {l.employee_name} · {fmtDate(l.issue_date)}{' '}
                <Badge variant="outline" className="text-[10px]">{l.status === 'cancelled' ? 'Cancelled' : l.status === 'superseded' ? 'Superseded' : l.acknowledged_at ? 'Acknowledged' : 'Awaiting signature'}</Badge>
              </div>
            ))}
          </div>
        )}
        {repairs.length > 0 && (
          <div>
            <p className="text-sm font-semibold mb-1">Maintenance</p>
            {repairs.map((m) => (
              <p key={m.id} className="text-xs border rounded-md p-2 mb-1 capitalize">
                {fmtDate(m.service_date)} · {m.maintenance_type} · {statusText(m.status)}{m.vendor_name ? ` · ${m.vendor_name}` : ''}{Number(m.cost) ? ` · ₹${Number(m.cost).toLocaleString('en-IN')}` : ''}{m.description ? ` — ${m.description}` : ''}
              </p>
            ))}
          </div>
        )}
        {logs === null ? <Loader2 className="w-6 h-6 mx-auto animate-spin" /> : <AssetActivityLog logs={logs} />}
      </DialogContent>
    </Dialog>
  );
}
