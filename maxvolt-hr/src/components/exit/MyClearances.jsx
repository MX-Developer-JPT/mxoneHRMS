import React from 'react';
import { safeDate } from '@/lib/dateUtils';
import ClearanceCase from './ClearanceCase';
import { CheckCircle2 } from 'lucide-react';

const Person = ({ c, onChanged }) => (
  <div className="rounded-xl border bg-gray-50 p-3 space-y-3">
    <div>
      <p className="font-semibold">{c.name} {c.code && <span className="text-xs font-normal text-gray-500">({c.code})</span>}</p>
      <p className="text-xs text-gray-600">{[c.designation, c.department].filter(Boolean).join(' · ')}{c.last_working_date ? ` · last working day ${safeDate(c.last_working_date, 'dd MMM yyyy')}` : ''}</p>
    </div>
    <ClearanceCase data={c} onChanged={onChanged} />
  </div>
);

// The clearance owner's whole job on one screen: everyone waiting for them, soonest last working day first.
export default function MyClearances({ cases, onChanged }) {
  if (!cases) return <p className="text-sm text-gray-500 py-8 text-center">Loading…</p>;
  const todo = cases.filter((c) => c.todo), done = cases.filter((c) => !c.todo);
  return (
    <div className="space-y-4 max-w-2xl">
      {!todo.length && <p className="text-sm text-gray-500 bg-white border rounded-lg py-8 text-center flex flex-col items-center gap-2"><CheckCircle2 className="w-7 h-7 text-green-600" />Nobody is waiting for your clearance.</p>}
      {todo.map((c) => <Person key={c.exit_id} c={c} onChanged={onChanged} />)}
      {done.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm text-gray-600">Already cleared by you ({done.length})</summary>
          <div className="space-y-4 mt-3">{done.map((c) => <Person key={c.exit_id} c={c} onChanged={onChanged} />)}</div>
        </details>
      )}
    </div>
  );
}
