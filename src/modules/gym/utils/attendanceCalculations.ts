import type {
  AttendanceRecord,
  GymMemberRecord,
} from '../../../core/types/database';
import type { ChartDataPoint } from '../../../components/ui/ChartCard';
import {
  diffDaysBetweenIsoDates,
  getTodayIsoDate,
} from './membershipCalculations';

export interface AttendanceItemWithMember extends AttendanceRecord {
  memberName: string;
  memberCode: string | null;
  memberPhone: string;
  photoUrl: string | null;
  photoSignedUrl: string | null;
  durationFormatted: string;
  durationMinutes: number | null;
  isActiveSession: boolean;
}

export interface AttendanceDailyMetrics {
  totalCheckInsToday: number;
  currentlyCheckedIn: number;
  completedVisitsToday: number;
  avgDurationMinutesToday: number | null;
  peakHourLabel: string | null;
}

export interface MemberAttendanceSummary {
  rank?: number;
  memberId: string;
  memberName: string;
  memberCode: string | null;
  memberPhone: string;
  totalVisits: number;
  totalDurationMinutes: number;
  avgDurationMinutes: number | null;
  lastVisitDate: string | null;
  lastCheckInTime: string | null;
}

export interface AbsentMemberItem {
  member: GymMemberRecord;
  photoSignedUrl: string | null;
  lastVisitDate: string | null;
  daysAbsent: number;
  membershipStatusLabel: string;
}

export function formatTimeAmPm(isoDateTime: string | null | undefined): string {
  if (!isoDateTime) return '—';
  const date = new Date(isoDateTime);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function calculateSessionMinutes(
  checkInIso: string,
  checkOutIso: string | null | undefined,
  now = new Date()
): number {
  const inTime = new Date(checkInIso).getTime();
  if (Number.isNaN(inTime)) return 0;
  const outTime = checkOutIso ? new Date(checkOutIso).getTime() : now.getTime();
  if (Number.isNaN(outTime) || outTime < inTime) return 0;
  return Math.round((outTime - inTime) / 60000);
}

export function formatDurationFromMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || minutes < 0) {
    return '—';
  }
  if (minutes < 1) {
    return '< 1 min';
  }
  const hrs = Math.floor(minutes / 60);
  const remainingMins = minutes % 60;
  if (hrs === 0) {
    return `${remainingMins} min${remainingMins === 1 ? '' : 's'}`;
  }
  if (remainingMins === 0) {
    return `${hrs} hr${hrs === 1 ? '' : 's'}`;
  }
  return `${hrs} hr${hrs === 1 ? '' : 's'} ${remainingMins} min${remainingMins === 1 ? '' : 's'}`;
}

export function computeDailyAttendanceMetrics(
  records: AttendanceRecord[],
  todayIso = getTodayIsoDate(),
  now = new Date()
): AttendanceDailyMetrics {
  const todayRecords = records.filter(
    (r) => (r.attendance_date || r.check_in_time.slice(0, 10)) === todayIso
  );

  const totalCheckInsToday = todayRecords.length;
  let currentlyCheckedIn = 0;
  let completedVisitsToday = 0;
  let totalCompletedMinutes = 0;

  const hourlyCounts = new Map<number, number>();

  for (const record of todayRecords) {
    if (!record.check_out_time) {
      currentlyCheckedIn += 1;
    } else {
      completedVisitsToday += 1;
      const mins = calculateSessionMinutes(record.check_in_time, record.check_out_time, now);
      totalCompletedMinutes += mins;
    }

    const checkInDate = new Date(record.check_in_time);
    if (!Number.isNaN(checkInDate.getTime())) {
      const hour = checkInDate.getHours();
      hourlyCounts.set(hour, (hourlyCounts.get(hour) ?? 0) + 1);
    }
  }

  const avgDurationMinutesToday =
    completedVisitsToday > 0
      ? Math.round(totalCompletedMinutes / completedVisitsToday)
      : null;

  let peakHour = -1;
  let maxCount = 0;
  for (const [hour, count] of hourlyCounts.entries()) {
    if (count > maxCount) {
      maxCount = count;
      peakHour = hour;
    }
  }

  let peakHourLabel: string | null = null;
  if (peakHour >= 0 && maxCount > 0) {
    const d = new Date();
    d.setHours(peakHour, 0, 0, 0);
    peakHourLabel = d.toLocaleTimeString('en-US', { hour: 'numeric', hour12: true });
  }

  return {
    totalCheckInsToday,
    currentlyCheckedIn,
    completedVisitsToday,
    avgDurationMinutesToday,
    peakHourLabel,
  };
}

export function buildTrendChartData(
  records: AttendanceRecord[],
  daysCount = 7,
  referenceDateIso = getTodayIsoDate()
): ChartDataPoint[] {
  const points: ChartDataPoint[] = [];
  const countsByDate = new Map<string, number>();

  for (const r of records) {
    const d = r.attendance_date || r.check_in_time.slice(0, 10);
    countsByDate.set(d, (countsByDate.get(d) ?? 0) + 1);
  }

  // Iterate backwards from referenceDateIso
  const refParts = referenceDateIso.split('-').map(Number);
  const refTime = Date.UTC(refParts[0], refParts[1] - 1, refParts[2]);

  for (let i = daysCount - 1; i >= 0; i--) {
    const targetTime = refTime - i * 86_400_000;
    const targetDate = new Date(targetTime);
    const yyyy = targetDate.getUTCFullYear();
    const mm = String(targetDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(targetDate.getUTCDate()).padStart(2, '0');
    const iso = `${yyyy}-${mm}-${dd}`;

    const shortLabel = targetDate.toLocaleDateString('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
    });

    points.push({
      label: shortLabel,
      visits: countsByDate.get(iso) ?? 0,
      isoDate: iso,
    });
  }

  return points;
}

export function buildHourlyDistributionData(
  records: AttendanceRecord[],
  targetDateIso = getTodayIsoDate()
): ChartDataPoint[] {
  const hourly = new Array(24).fill(0);

  for (const r of records) {
    const d = r.attendance_date || r.check_in_time.slice(0, 10);
    if (d === targetDateIso) {
      const dt = new Date(r.check_in_time);
      if (!Number.isNaN(dt.getTime())) {
        hourly[dt.getHours()] += 1;
      }
    }
  }

  const result: ChartDataPoint[] = [];
  // Standard gym operation window e.g. 05:00 to 22:00 or all 24
  for (let h = 5; h <= 22; h++) {
    const temp = new Date();
    temp.setHours(h, 0, 0, 0);
    const label = temp.toLocaleTimeString('en-US', { hour: 'numeric', hour12: true });
    result.push({
      label,
      checkIns: hourly[h] ?? 0,
    });
  }

  return result;
}

export function computeMemberAttendanceRankings(
  records: AttendanceRecord[],
  membersLookup: Map<string, GymMemberRecord>
): MemberAttendanceSummary[] {
  const grouped = new Map<string, AttendanceRecord[]>();

  for (const r of records) {
    const list = grouped.get(r.member_id) ?? [];
    list.push(r);
    grouped.set(r.member_id, list);
  }

  const summaries: MemberAttendanceSummary[] = [];

  for (const [memberId, memberRecords] of grouped.entries()) {
    const member = membersLookup.get(memberId);
    let totalMins = 0;
    let completedCount = 0;

    let latestCheckIn: string | null = null;
    let latestDate: string | null = null;

    for (const r of memberRecords) {
      if (!latestCheckIn || r.check_in_time > latestCheckIn) {
        latestCheckIn = r.check_in_time;
        latestDate = r.attendance_date || r.check_in_time.slice(0, 10);
      }
      if (r.check_out_time) {
        completedCount += 1;
        totalMins += calculateSessionMinutes(r.check_in_time, r.check_out_time);
      }
    }

    summaries.push({
      memberId,
      memberName: member?.full_name ?? 'Archived Member',
      memberCode: member?.member_code ?? null,
      memberPhone: member?.phone ?? '',
      totalVisits: memberRecords.length,
      totalDurationMinutes: totalMins,
      avgDurationMinutes: completedCount > 0 ? Math.round(totalMins / completedCount) : null,
      lastVisitDate: latestDate,
      lastCheckInTime: latestCheckIn,
    });
  }

  // Sort by highest visits first
  summaries.sort((a, b) => b.totalVisits - a.totalVisits);

  summaries.forEach((s, idx) => {
    s.rank = idx + 1;
  });

  return summaries;
}

export function computeAbsentMembers(
  activeMembers: GymMemberRecord[],
  allHistoricalAttendance: AttendanceRecord[],
  dateFromIso: string,
  dateToIso: string,
  todayIso = getTodayIsoDate(),
  signedUrlsLookup: Record<string, string> = {}
): AbsentMemberItem[] {
  // Members who visited during the window [dateFromIso, dateToIso]
  const visitedMemberIdsInWindow = new Set<string>();

  // Member latest historical visit date
  const latestVisitDateByMember = new Map<string, string>();

  for (const r of allHistoricalAttendance) {
    const rDate = r.attendance_date || r.check_in_time.slice(0, 10);
    if (rDate >= dateFromIso && rDate <= dateToIso) {
      visitedMemberIdsInWindow.add(r.member_id);
    }

    const currentLatest = latestVisitDateByMember.get(r.member_id);
    if (!currentLatest || rDate > currentLatest) {
      latestVisitDateByMember.set(r.member_id, rDate);
    }
  }

  const absentList: AbsentMemberItem[] = [];

  for (const member of activeMembers) {
    if (member.deleted_at || member.status !== 'active') {
      continue;
    }

    if (!visitedMemberIdsInWindow.has(member.id)) {
      const lastVisit = latestVisitDateByMember.get(member.id) ?? null;
      // If never visited, baseline against their joining date
      const benchmarkDate = lastVisit ?? member.joining_date;
      const daysAbsent = Math.max(0, diffDaysBetweenIsoDates(benchmarkDate, todayIso));

      absentList.push({
        member,
        photoSignedUrl: member.photo_url ? signedUrlsLookup[member.photo_url] ?? null : null,
        lastVisitDate: lastVisit,
        daysAbsent,
        membershipStatusLabel: 'Active Account',
      });
    }
  }

  // Sort by longest absent first
  absentList.sort((a, b) => b.daysAbsent - a.daysAbsent);

  return absentList;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildAttendanceCsv(rows: AttendanceItemWithMember[]): string {
  const headers = [
    'Date',
    'Member Name',
    'Member ID',
    'Phone',
    'Check In Time',
    'Check Out Time',
    'Duration',
    'Method',
    'Status',
    'Override Reason',
    'Notes',
  ];

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) =>
      [
        r.attendance_date,
        r.memberName,
        r.memberCode || '',
        r.memberPhone,
        formatTimeAmPm(r.check_in_time),
        r.check_out_time ? formatTimeAmPm(r.check_out_time) : 'Active On Floor',
        r.durationFormatted,
        r.check_in_method || 'manual',
        r.check_out_time ? 'Completed' : 'Currently In',
        r.override_reason || '',
        r.notes || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];

  return lines.join('\r\n');
}

export function buildAbsentMembersCsv(items: AbsentMemberItem[]): string {
  const headers = [
    'Member Name',
    'Member ID',
    'Phone',
    'Email',
    'Joining Date',
    'Last Visit Date',
    'Days Since Last Visit / Joining',
  ];

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...items.map((i) =>
      [
        i.member.full_name,
        i.member.member_code || '',
        i.member.phone,
        i.member.email || '',
        i.member.joining_date,
        i.lastVisitDate || 'Never Visited',
        i.daysAbsent,
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];

  return lines.join('\r\n');
}
