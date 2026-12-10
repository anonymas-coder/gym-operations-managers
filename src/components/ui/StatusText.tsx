import { AlertTriangle, CheckCircle2, Clock, XCircle } from 'lucide-react';

export type SemanticTone = 'success' | 'warning' | 'danger' | 'neutral';

interface StatusTextProps {
  label: string;
  tone?: SemanticTone;
}

const TONE_MAP: Record<
  SemanticTone,
  { text: string; Icon: typeof CheckCircle2 }
> = {
  success: {
    text: 'text-emerald-700 dark:text-emerald-400',
    Icon: CheckCircle2,
  },
  warning: {
    text: 'text-amber-700 dark:text-amber-400',
    Icon: Clock,
  },
  danger: {
    text: 'text-red-700 dark:text-red-400',
    Icon: XCircle,
  },
  neutral: {
    text: 'text-slate-600 dark:text-slate-400',
    Icon: AlertTriangle,
  },
};

export function StatusText({ label, tone = 'neutral' }: StatusTextProps) {
  const { text, Icon } = TONE_MAP[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${text}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
