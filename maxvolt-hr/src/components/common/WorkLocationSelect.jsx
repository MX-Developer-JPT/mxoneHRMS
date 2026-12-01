import React, { useState } from 'react';
import { Input } from '@/components/ui/input';

const REMOTE = '__remote__';
const SELECT = 'h-9 w-full rounded-md border bg-white px-2 text-sm';

// Office / work location: one of the company offices, or "Remote location" with the place typed in.
// onChange(name, isRemote). A saved value that is not an office is shown as a remote location.
export default function WorkLocationSelect({ value = '', remote = false, offices = [], onChange, empty = 'Select…' }) {
  const [picked, setPicked] = useState(false);
  const names = [...new Set(offices.filter(Boolean))];
  const isRemote = picked || remote || (!!value && names.length > 0 && !names.includes(value));
  const choose = (v) => {
    setPicked(v === REMOTE);
    onChange(v === REMOTE ? '' : v, v === REMOTE);
  };
  return (
    <div className="space-y-1.5">
      <select aria-label="Office / location" className={SELECT} value={isRemote ? REMOTE : value} onChange={(e) => choose(e.target.value)}>
        <option value="">{empty}</option>
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
        <option value={REMOTE}>Remote location</option>
      </select>
      {isRemote && (
        <Input aria-label="Remote location name" autoFocus={picked} maxLength={100} placeholder="Type the location name"
          value={value} onChange={(e) => onChange(e.target.value, true)} />
      )}
    </div>
  );
}
