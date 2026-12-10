import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  description?: string;
  metadata?: string[];
  actions?: ReactNode;
}

export function PageHeader({
  title,
  description,
  metadata,
  actions,
}: PageHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
      <div className="min-w-0">
        {metadata && metadata.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1.5">
            {metadata.map((item, idx) => (
              <span key={item} className="inline-flex items-center gap-2">
                {idx > 0 ? <span aria-hidden="true">·</span> : null}
                <span>{item}</span>
              </span>
            ))}
          </div>
        ) : null}
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 font-display text-balance">
          {title}
        </h2>
        {description ? (
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
            {description}
          </p>
        ) : null}
      </div>

      {actions ? (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
