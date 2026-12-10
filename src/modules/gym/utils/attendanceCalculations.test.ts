import test from 'node:test';
import assert from 'node:assert/strict';
import type { AttendanceRecord, GymMemberRecord } from '../../../core/types/database';
import {
  buildAbsentMembersCsv,
  buildAttendanceCsv,
  buildHourlyDistributionData,
  buildTrendChartData,
  calculateSessionMinutes,
  computeAbsentMembers,
  computeDailyAttendanceMetrics,
  computeMemberAttendanceRankings,
  formatDurationFromMinutes,
  formatTimeAmPm,
} from './attendanceCalculations';

test('formatTimeAmPm formats valid ISO strings and handles invalid or missing timestamps', () => {
  assert.equal(formatTimeAmPm(null), '—');
  assert.equal(formatTimeAmPm(undefined), '—');
  assert.equal(formatTimeAmPm('invalid-date'), '—');

  const formatted = formatTimeAmPm('2026-12-09T08:30:00Z');
  assert.match(formatted, /\d{1,2}:\d{2}\s*(AM|PM)/i);
});

test('calculateSessionMinutes and formatDurationFromMinutes compute accurate session lengths', () => {
  assert.equal(calculateSessionMinutes('2026-12-09T08:00:00Z', '2026-12-09T09:30:00Z'), 90);
  assert.equal(calculateSessionMinutes('invalid', '2026-12-09T09:30:00Z'), 0);
  assert.equal(calculateSessionMinutes('2026-12-09T10:00:00Z', '2026-12-09T09:00:00Z'), 0);

  const mockNow = new Date('2026-12-09T09:45:00Z');
  assert.equal(calculateSessionMinutes('2026-12-09T09:00:00Z', null, mockNow), 45);

  assert.equal(formatDurationFromMinutes(null), '—');
  assert.equal(formatDurationFromMinutes(undefined), '—');
  assert.equal(formatDurationFromMinutes(-5), '—');
  assert.equal(formatDurationFromMinutes(0), '< 1 min');
  assert.equal(formatDurationFromMinutes(1), '1 min');
  assert.equal(formatDurationFromMinutes(45), '45 mins');
  assert.equal(formatDurationFromMinutes(60), '1 hr');
  assert.equal(formatDurationFromMinutes(120), '2 hrs');
  assert.equal(formatDurationFromMinutes(75), '1 hr 15 mins');
});

test('computeDailyAttendanceMetrics calculates today totals, active floor count, averages, and peak hour', () => {
  const records: AttendanceRecord[] = [
    // Today completed 60 mins
    {
      id: 'att-1',
      organization_id: 'org-1',
      member_id: 'mem-1',
      attendance_date: '2026-12-09',
      check_in_time: '2026-12-09T08:00:00Z',
      check_out_time: '2026-12-09T09:00:00Z',
      notes: null,
      created_at: '2026-12-09T08:00:00Z',
      created_by: null,
    },
    // Today completed 120 mins (same peak hour 08:xx)
    {
      id: 'att-2',
      organization_id: 'org-1',
      member_id: 'mem-2',
      attendance_date: '2026-12-09',
      check_in_time: '2026-12-09T08:15:00Z',
      check_out_time: '2026-12-09T10:15:00Z',
      notes: null,
      created_at: '2026-12-09T08:15:00Z',
      created_by: null,
    },
    // Today still active on floor
    {
      id: 'att-3',
      organization_id: 'org-1',
      member_id: 'mem-3',
      attendance_date: '2026-12-09',
      check_in_time: '2026-12-09T11:00:00Z',
      check_out_time: null,
      notes: null,
      created_at: '2026-12-09T11:00:00Z',
      created_by: null,
    },
    // Yesterday record (should be ignored for today's metrics)
    {
      id: 'att-4',
      organization_id: 'org-1',
      member_id: 'mem-1',
      attendance_date: '2026-12-08',
      check_in_time: '2026-12-08T08:00:00Z',
      check_out_time: '2026-12-08T09:00:00Z',
      notes: null,
      created_at: '2026-12-08T08:00:00Z',
      created_by: null,
    },
  ];

  const metrics = computeDailyAttendanceMetrics(records, '2026-12-09');

  assert.equal(metrics.totalCheckInsToday, 3);
  assert.equal(metrics.currentlyCheckedIn, 1);
  assert.equal(metrics.completedVisitsToday, 2);
  assert.equal(metrics.avgDurationMinutesToday, 90); // (60 + 120) / 2
  assert.ok(metrics.peakHourLabel);
});

test('buildTrendChartData and buildHourlyDistributionData construct valid chart series', () => {
  const records: AttendanceRecord[] = [
    {
      id: 'att-1',
      organization_id: 'org-1',
      member_id: 'mem-1',
      attendance_date: '2026-12-09',
      check_in_time: '2026-12-09T08:00:00Z',
      check_out_time: null,
      notes: null,
      created_at: '2026-12-09T08:00:00Z',
      created_by: null,
    },
    {
      id: 'att-2',
      organization_id: 'org-1',
      member_id: 'mem-2',
      attendance_date: '2026-12-09',
      check_in_time: '2026-12-09T09:00:00Z',
      check_out_time: null,
      notes: null,
      created_at: '2026-12-09T09:00:00Z',
      created_by: null,
    },
    {
      id: 'att-3',
      organization_id: 'org-1',
      member_id: 'mem-1',
      attendance_date: '2026-12-08',
      check_in_time: '2026-12-08T10:00:00Z',
      check_out_time: null,
      notes: null,
      created_at: '2026-12-08T10:00:00Z',
      created_by: null,
    },
  ];

  const trend = buildTrendChartData(records, 7, '2026-12-09');
  assert.equal(trend.length, 7);
  const todayPoint = trend.find((p) => p.isoDate === '2026-12-09');
  assert.equal(todayPoint?.visits, 2);
  const yestPoint = trend.find((p) => p.isoDate === '2026-12-08');
  assert.equal(yestPoint?.visits, 1);

  const hourly = buildHourlyDistributionData(records, '2026-12-09');
  assert.equal(hourly.length, 18); // 5 AM to 10 PM
  const totalHourlyCheckIns = hourly.reduce((sum, p) => sum + (Number(p.checkIns) || 0), 0);
  assert.equal(totalHourlyCheckIns, 2);
});

test('computeMemberAttendanceRankings aggregates visit counts and durations sorted descending', () => {
  const members = new Map<string, GymMemberRecord>([
    [
      'mem-1',
      {
        id: 'mem-1',
        organization_id: 'org-1',
        member_code: 'MEM-1001',
        full_name: 'Alpha Member',
        phone: '+92 300 1111111',
        email: 'alpha@gym.pk',
        status: 'active',
        joining_date: '2026-11-01',
        created_at: '2026-11-01T00:00:00Z',
        updated_at: '2026-11-01T00:00:00Z',
      } as GymMemberRecord,
    ],
    [
      'mem-2',
      {
        id: 'mem-2',
        organization_id: 'org-1',
        member_code: 'MEM-1002',
        full_name: 'Beta Member',
        phone: '+92 300 2222222',
        email: 'beta@gym.pk',
        status: 'active',
        joining_date: '2026-11-05',
        created_at: '2026-11-05T00:00:00Z',
        updated_at: '2026-11-05T00:00:00Z',
      } as GymMemberRecord,
    ],
  ]);

  const records: AttendanceRecord[] = [
    {
      id: 'att-1',
      organization_id: 'org-1',
      member_id: 'mem-1',
      attendance_date: '2026-12-08',
      check_in_time: '2026-12-08T08:00:00Z',
      check_out_time: '2026-12-08T09:00:00Z',
      notes: null,
      created_at: '2026-12-08T08:00:00Z',
      created_by: null,
    },
    {
      id: 'att-2',
      organization_id: 'org-1',
      member_id: 'mem-1',
      attendance_date: '2026-12-09',
      check_in_time: '2026-12-09T08:00:00Z',
      check_out_time: '2026-12-09T09:00:00Z',
      notes: null,
      created_at: '2026-12-09T08:00:00Z',
      created_by: null,
    },
    {
      id: 'att-3',
      organization_id: 'org-1',
      member_id: 'mem-2',
      attendance_date: '2026-12-09',
      check_in_time: '2026-12-09T10:00:00Z',
      check_out_time: '2026-12-09T11:00:00Z',
      notes: null,
      created_at: '2026-12-09T10:00:00Z',
      created_by: null,
    },
  ];

  const rankings = computeMemberAttendanceRankings(records, members);
  assert.equal(rankings.length, 2);
  assert.equal(rankings[0].memberId, 'mem-1');
  assert.equal(rankings[0].rank, 1);
  assert.equal(rankings[0].totalVisits, 2);
  assert.equal(rankings[0].totalDurationMinutes, 120);
  assert.equal(rankings[0].avgDurationMinutes, 60);

  assert.equal(rankings[1].memberId, 'mem-2');
  assert.equal(rankings[1].rank, 2);
  assert.equal(rankings[1].totalVisits, 1);
});

test('computeAbsentMembers detects members with no visits in window and sorts by days absent', () => {
  const activeMembers: GymMemberRecord[] = [
    {
      id: 'mem-present',
      organization_id: 'org-1',
      member_code: 'MEM-1001',
      full_name: 'Present Member',
      phone: '+92 300 1111111',
      status: 'active',
      joining_date: '2026-11-01',
      created_at: '2026-11-01T00:00:00Z',
      updated_at: '2026-11-01T00:00:00Z',
    } as GymMemberRecord,
    {
      id: 'mem-absent-1',
      organization_id: 'org-1',
      member_code: 'MEM-1002',
      full_name: 'Recently Absent',
      phone: '+92 300 2222222',
      status: 'active',
      joining_date: '2026-11-01',
      created_at: '2026-11-01T00:00:00Z',
      updated_at: '2026-11-01T00:00:00Z',
    } as GymMemberRecord,
    {
      id: 'mem-never-visited',
      organization_id: 'org-1',
      member_code: 'MEM-1003',
      full_name: 'Never Visited Member',
      phone: '+92 300 3333333',
      status: 'active',
      joining_date: '2026-11-15',
      created_at: '2026-11-15T00:00:00Z',
      updated_at: '2026-11-15T00:00:00Z',
    } as GymMemberRecord,
    {
      id: 'mem-inactive',
      organization_id: 'org-1',
      member_code: 'MEM-1004',
      full_name: 'Inactive Member',
      phone: '+92 300 4444444',
      status: 'inactive',
      joining_date: '2026-10-01',
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    } as GymMemberRecord,
  ];

  const historicalAttendance: AttendanceRecord[] = [
    {
      id: 'att-1',
      organization_id: 'org-1',
      member_id: 'mem-present',
      attendance_date: '2026-12-08',
      check_in_time: '2026-12-08T08:00:00Z',
      check_out_time: '2026-12-08T09:00:00Z',
      notes: null,
      created_at: '2026-12-08T08:00:00Z',
      created_by: null,
    },
    {
      id: 'att-2',
      organization_id: 'org-1',
      member_id: 'mem-absent-1',
      attendance_date: '2026-11-25',
      check_in_time: '2026-11-25T08:00:00Z',
      check_out_time: '2026-11-25T09:00:00Z',
      notes: null,
      created_at: '2026-11-25T08:00:00Z',
      created_by: null,
    },
  ];

  // Window: last 7 days (2026-12-02 to 2026-12-09)
  const absent = computeAbsentMembers(
    activeMembers,
    historicalAttendance,
    '2026-12-02',
    '2026-12-09',
    '2026-12-09'
  );

  assert.equal(absent.length, 2);
  const ids = absent.map((a) => a.member.id);
  assert.ok(ids.includes('mem-absent-1'));
  assert.ok(ids.includes('mem-never-visited'));
  assert.ok(!ids.includes('mem-present'));
  assert.ok(!ids.includes('mem-inactive'));
});

test('buildAttendanceCsv and buildAbsentMembersCsv produce formatted CSVs', () => {
  const attCsv = buildAttendanceCsv([
    {
      id: 'att-1',
      organization_id: 'org-1',
      member_id: 'mem-1',
      attendance_date: '2026-12-09',
      check_in_time: '2026-12-09T08:30:00Z',
      check_out_time: '2026-12-09T09:30:00Z',
      check_in_method: 'qr',
      is_override: true,
      override_reason: 'Owner guest pass',
      notes: 'Came with friend',
      created_at: '2026-12-09T08:30:00Z',
      created_by: null,
      memberName: 'John "The Rock" Doe',
      memberCode: 'MEM-1001',
      memberPhone: '+92 300 1234567',
      photoUrl: null,
      photoSignedUrl: null,
      durationFormatted: '1 hr',
      durationMinutes: 60,
      isActiveSession: false,
    },
  ]);

  assert.match(attCsv, /^Date,Member Name,/);
  assert.match(attCsv, /"John ""The Rock"" Doe"/);
  assert.match(attCsv, /Owner guest pass/);
  assert.match(attCsv, /qr/);

  const absentCsv = buildAbsentMembersCsv([
    {
      member: {
        id: 'mem-1',
        organization_id: 'org-1',
        member_code: 'MEM-1001',
        full_name: 'Jane Doe',
        phone: '+92 300 7654321',
        email: 'jane@example.com',
        joining_date: '2026-10-01',
        status: 'active',
        created_at: '2026-10-01T00:00:00Z',
        updated_at: '2026-10-01T00:00:00Z',
      } as GymMemberRecord,
      photoSignedUrl: null,
      lastVisitDate: '2026-11-20',
      daysAbsent: 19,
      membershipStatusLabel: 'Active Account',
    },
  ]);

  assert.match(absentCsv, /^Member Name,Member ID,/);
  assert.match(absentCsv, /Jane Doe,MEM-1001/);
  assert.match(absentCsv, /2026-11-20,19/);
});
