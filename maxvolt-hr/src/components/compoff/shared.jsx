// Shared Comp Off presentation: day colours, status badges and the call helper used by every comp off screen.
import React from 'react';
import { base44 } from '@/api/base44Client';
import { Badge } from '@/components/ui/badge';
import { safeDate, safeTime } from '@/lib/dateUtils';

export const call = async (name, params = {}) => {
  const res = await base44.functions.invoke(name, params);
  const d = res?.data || res;
  if (!d?.success) throw new Error(d?.error || 'The request could not be completed');
  return d;
};

export const dayText = (n) => `${n} day${Number(n) === 1 ? '' : 's'}`;
export const hoursText = (mins) => (mins > 0 ? `${Math.floor(mins / 60)}h ${String(Math.round(mins % 60)).padStart(2, '0')}m` : '—');
export const dateText = (d) => safeDate(d, 'EEE, d MMM yyyy');
export const timeText = (t) => (t ? safeTime(t) : '—');

export const STATE = {
  working:           { label: 'Working day',          cell: 'bg-card border-border',                                                                     dot: 'bg-card border border-border' },
  week_off:          { label: 'Weekly off',           cell: 'bg-slate-100 border-slate-200 dark:bg-slate-800/60 dark:border-slate-700',                 dot: 'bg-slate-300' },
  holiday:           { label: 'Public holiday',       cell: 'bg-purple-100 border-purple-200 dark:bg-purple-950/50 dark:border-purple-800',             dot: 'bg-purple-400' },
  eligible:          { label: 'Eligible to claim',    cell: 'bg-emerald-100 border-emerald-500 dark:bg-emerald-950/60 dark:border-emerald-600',          dot: 'bg-emerald-500' },
  awaiting_checkout: { label: 'Check-out missing',    cell: 'bg-orange-50 border-orange-400 border-dashed dark:bg-orange-950/40',                       dot: 'bg-orange-400' },
  in_progress:       { label: 'Working today',        cell: 'bg-teal-50 border-teal-400 border-dashed dark:bg-teal-950/40',                             dot: 'bg-teal-400' },
  pending:           { label: 'Pending approval',     cell: 'bg-amber-100 border-amber-400 dark:bg-amber-950/50 dark:border-amber-700',                 dot: 'bg-amber-400' },
  approved:          { label: 'Approved',             cell: 'bg-blue-100 border-blue-400 dark:bg-blue-950/50 dark:border-blue-700',                     dot: 'bg-blue-500' },
  rejected:          { label: 'Rejected',             cell: 'bg-red-100 border-red-300 dark:bg-red-950/50 dark:border-red-800',                         dot: 'bg-red-400' },
  expired:           { label: 'Claim period expired', cell: 'bg-gray-200 border-gray-300 text-gray-500 line-through dark:bg-gray-800 dark:border-gray-700', dot: 'bg-gray-500' },
};

/** The colour a calendar day takes: its claim state, otherwise the kind of day. */
export const dayStyle = (d) => (d.state === 'off' ? (d.non_working === 'holiday' ? 'holiday' : 'week_off') : d.state);

const BADGE = {
  pending: 'bg-amber-100 text-amber-800', approved: 'bg-green-100 text-green-800', rejected: 'bg-red-100 text-red-800', cancelled: 'bg-gray-100 text-gray-600',
  partially_approved: 'bg-blue-100 text-blue-800', partially_decided: 'bg-amber-100 text-amber-800', redeemed: 'bg-blue-100 text-blue-800',
};
export const StatusBadge = ({ status }) => (
  <Badge className={`border-0 whitespace-nowrap ${BADGE[status] || 'bg-gray-100 text-gray-600'}`}>{String(status || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}</Badge>
);
