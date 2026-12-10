import type { ReactNode } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import { useTheme } from '../../core/contexts/ThemeContext';
import { Card, CardContent, CardHeader } from './Card';
import { EmptyState, ErrorState, LoadingState } from './StateViews';

export interface ChartDataPoint {
  label: string;
  [key: string]: string | number;
}

interface ChartCardProps {
  title: string;
  description?: string;
  data: ChartDataPoint[];
  dataKey?: string;
  chartType?: 'area' | 'bar';
  accentColor?: string;
  isLoading?: boolean;
  error?: string | null;
  emptyTitle?: string;
  emptyDescription?: string;
  action?: ReactNode;
}

export function ChartCard({
  title,
  description,
  data,
  dataKey = 'value',
  chartType = 'area',
  accentColor = '#059669',
  isLoading = false,
  error = null,
  emptyTitle = 'No analytics records yet',
  emptyDescription = 'Live metrics will plot here once operational records are persisted in Supabase.',
  action,
}: ChartCardProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const gridStroke = isDark ? '#1e293b' : '#e2e8f0';
  const tickFill = isDark ? '#94a3b8' : '#64748b';
  const gradientId = `chartFill-${dataKey}-${chartType}`;

  return (
    <Card className="flex flex-col">
      <CardHeader title={title} description={description} action={action} />

      <CardContent className="flex-1">
        {isLoading ? (
          <LoadingState rows={5} />
        ) : error ? (
          <ErrorState message={error} />
        ) : data.length === 0 ? (
          <EmptyState
            icon={<BarChart3 className="h-5 w-5" aria-hidden="true" />}
            title={emptyTitle}
            description={emptyDescription}
          />
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {chartType === 'bar' ? (
                <BarChart
                  data={data}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke={gridStroke}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: tickFill, fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: tickFill, fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                    width={48}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#0f172a' : '#ffffff',
                      borderColor: isDark ? '#334155' : '#e2e8f0',
                      borderRadius: '0.5rem',
                      fontSize: '0.75rem',
                      color: isDark ? '#f8fafc' : '#0f172a',
                    }}
                  />
                  <Bar
                    dataKey={dataKey}
                    fill={accentColor}
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              ) : (
                <AreaChart
                  data={data}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={accentColor} stopOpacity={0.22} />
                      <stop offset="95%" stopColor={accentColor} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke={gridStroke}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: tickFill, fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: tickFill, fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                    width={48}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#0f172a' : '#ffffff',
                      borderColor: isDark ? '#334155' : '#e2e8f0',
                      borderRadius: '0.5rem',
                      fontSize: '0.75rem',
                      color: isDark ? '#f8fafc' : '#0f172a',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey={dataKey}
                    stroke={accentColor}
                    strokeWidth={2}
                    fill={`url(#${gradientId})`}
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
