import React from 'react';

export type StatusTone = 'success' | 'warning' | 'info' | 'danger' | 'neutral';

interface StatusBadgeProps {
  label: string;
  tone?: StatusTone;
  className?: string;
}

const TONE_CLASSES: Record<StatusTone, string> = {
  success: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  warning: 'bg-amber-100 text-amber-800 border-amber-200',
  info: 'bg-blue-100 text-blue-800 border-blue-200',
  danger: 'bg-rose-100 text-rose-800 border-rose-200',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
};

export function inferStatusTone(status: string): StatusTone {
  const s = (status || '').trim().toLowerCase();
  if (['active', 'in progress', 'in-progress', 'open', 'confirmed', 'approved', 'processed', 'paid', 'paid in full', 'enrolled', 'signed', 'won', 'converted'].includes(s)) {
    return 'success';
  }
  if (['upcoming', 'scheduled', 'next up', 'next-up', 'quoted', 'contract sent', 'pitch sent', 'contacted'].includes(s)) {
    return 'info';
  }
  if (['pending', 'hold', 'requested', 'inquiry', 'new', 'follow-up needed', 'under discussion', 'deposit received'].includes(s)) {
    return 'warning';
  }
  if (['cancelled', 'canceled', 'rejected', 'inactive', 'overdue', 'expired', 'closed'].includes(s)) {
    return 'danger';
  }
  return 'neutral';
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ label, tone, className = '' }) => {
  const resolved = tone ?? inferStatusTone(label);
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${TONE_CLASSES[resolved]} ${className}`}
    >
      {label}
    </span>
  );
};
