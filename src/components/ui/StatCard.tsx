import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { Card } from './Card';

export interface StatCardProps {
  label: string;
  value: string;
  contextText: string;
  trend?: 'up' | 'down' | 'neutral';
  icon?: ReactNode;
}

export function StatCard({
  label,
  value,
  contextText,
  trend = 'neutral',
  icon,
}: StatCardProps) {
  const trendColor =
    trend === 'up'
      ? 'text-emerald-700 dark:text-emerald-400'
      : trend === 'down'
        ? 'text-red-700 dark:text-red-400'
        : 'text-slate-500 dark:text-slate-400';

  const TrendIcon =
    trend === 'up' ? ArrowUpRight : trend === 'down' ? ArrowDownRight : Minus;

  return (
    <Card className="p-5 flex flex-col justify-between gap-3 transition-colors duration-150 hover:border-slate-300 dark:hover:border-slate-700">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-slate-500 dark:text-slate-400 truncate">
          {label}
        </span>
        {icon ? (
          <span
            className="h-8 w-8 rounded-lg bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0"
            aria-hidden="true"
          >
            {icon}
          </span>
        ) : null}
      </div>

      <div>
        <div className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums font-display">
          {value}
        </div>
        <div className={`mt-2 flex items-center gap-1 text-xs ${trendColor}`}>
          <TrendIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{contextText}</span>
        </div>
      </div>
    </Card>
  );
}
