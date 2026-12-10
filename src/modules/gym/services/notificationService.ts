import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult, okResult } from '../../../core/services/baseRepository';
import type {
  MembershipBalanceRecord,
  NotificationRecord,
  NotificationType,
  OrganizationSettingRecord,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import { validateUuid } from '../../../core/validation/validators';
import {
  categorizeExpiryAlerts,
  getTodayIsoDate,
} from '../utils/membershipCalculations';
import { normalizeOrganizationSettings } from '../utils/settingsCalculations';
import { mapGymDatabaseError } from './errorMapper';

export interface NotificationItem extends NotificationRecord {
  relatedMemberName?: string | null;
}

export function buildAutomatedReminderNotifications(input: {
  organizationId: string;
  balances: MembershipBalanceRecord[];
  activeMembers: Array<{ id: string; full_name: string }>;
  existingNotifications: Array<
    Pick<NotificationRecord, 'notification_type' | 'related_member_id' | 'title' | 'created_at' | 'is_read'>
  >;
  settingsRows?: Array<Pick<OrganizationSettingRecord, 'setting_key' | 'setting_value'>>;
  todayIso?: string;
}): Array<{
  organization_id: string;
  notification_type: NotificationType;
  title: string;
  message: string;
  related_member_id: string | null;
  is_read: boolean;
}> {
  const todayIso = input.todayIso ?? getTodayIsoDate();
  const memberById = new Map<string, string>();
  for (const m of input.activeMembers) {
    memberById.set(m.id, m.full_name);
  }

  const validBalances = input.balances.filter((b) => memberById.has(b.member_id));
  const settings = normalizeOrganizationSettings(input.settingsRows ?? []);
  const { primaryDays, secondaryDays } = settings.expiryReminderPeriods;

  const alerts = categorizeExpiryAlerts(
    validBalances.map((b) => ({
      id: b.membership_id,
      member_id: b.member_id,
      plan_name_snapshot: b.plan_name_snapshot,
      start_date: b.start_date,
      expiry_date: b.expiry_date,
      status: b.status,
      renewed_from_membership_id: b.renewed_from_membership_id ?? null,
    })),
    { primaryDays, secondaryDays },
    todayIso
  );

  const hasExistingReminder = (
    type: NotificationType,
    memberId: string,
    title: string,
    expiryDate?: string
  ): boolean =>
    input.existingNotifications.some(
      (n) =>
        n.notification_type === type &&
        n.related_member_id === memberId &&
        n.title === title &&
        (!n.is_read ||
          n.created_at.slice(0, 10) === todayIso ||
          (expiryDate ? n.created_at.slice(0, 10) >= expiryDate : false))
    );

  const newNotifications: Array<{
    organization_id: string;
    notification_type: NotificationType;
    title: string;
    message: string;
    related_member_id: string | null;
    is_read: boolean;
  }> = [];

  for (const item of alerts.expiringPrimary) {
    const memName = memberById.get(item.membership.member_id) || 'Member';
    const title = `Membership Expiring Within ${primaryDays} Days`;
    const whenText =
      item.daysRemaining === 0
        ? 'today'
        : `in ${item.daysRemaining} day${item.daysRemaining === 1 ? '' : 's'}`;
    const message = `${memName}'s "${item.membership.plan_name_snapshot}" membership expires ${whenText} (${item.membership.expiry_date}).`;

    if (!hasExistingReminder('membership_expiry', item.membership.member_id, title)) {
      newNotifications.push({
        organization_id: input.organizationId,
        notification_type: 'membership_expiry',
        title,
        message,
        related_member_id: item.membership.member_id,
        is_read: false,
      });
    }
  }

  for (const item of alerts.expiringSecondary) {
    const memName = memberById.get(item.membership.member_id) || 'Member';
    const title = `Membership Expiring Within ${secondaryDays} Days`;
    const message = `${memName}'s "${item.membership.plan_name_snapshot}" membership expires in ${item.daysRemaining} days (${item.membership.expiry_date}).`;

    if (!hasExistingReminder('membership_expiry', item.membership.member_id, title)) {
      newNotifications.push({
        organization_id: input.organizationId,
        notification_type: 'membership_expiry',
        title,
        message,
        related_member_id: item.membership.member_id,
        is_read: false,
      });
    }
  }

  for (const item of alerts.expired) {
    const memName = memberById.get(item.membership.member_id) || 'Member';
    const title = 'Membership Expired';
    const message = `${memName}'s membership plan (${item.membership.plan_name_snapshot}) expired on ${item.membership.expiry_date}.`;

    if (
      !hasExistingReminder(
        'membership_expiry',
        item.membership.member_id,
        title,
        item.membership.expiry_date
      )
    ) {
      newNotifications.push({
        organization_id: input.organizationId,
        notification_type: 'membership_expiry',
        title,
        message,
        related_member_id: item.membership.member_id,
        is_read: false,
      });
    }
  }

  // Fee due reminders (aggregate per non-deleted member across non-cancelled balances)
  const outstandingByMember = new Map<string, { totalDue: number; planNames: string[] }>();
  for (const b of validBalances) {
    if (b.status === 'cancelled') continue;
    const due = Number(b.remaining_balance || 0);
    if (due <= 0) continue;
    const entry = outstandingByMember.get(b.member_id) ?? { totalDue: 0, planNames: [] };
    entry.totalDue += due;
    if (b.plan_name_snapshot && !entry.planNames.includes(b.plan_name_snapshot)) {
      entry.planNames.push(b.plan_name_snapshot);
    }
    outstandingByMember.set(b.member_id, entry);
  }

  for (const [memberId, dueInfo] of outstandingByMember.entries()) {
    const memName = memberById.get(memberId) || 'Member';
    const title = 'Fee Due Balance';
    const roundedDue = Number(dueInfo.totalDue.toFixed(2));
    const message = `${memName} has an outstanding balance of ${roundedDue} remaining on ${dueInfo.planNames.join(', ') || 'their membership'}.`;

    if (!hasExistingReminder('payment_due', memberId, title)) {
      newNotifications.push({
        organization_id: input.organizationId,
        notification_type: 'payment_due',
        title,
        message,
        related_member_id: memberId,
        is_read: false,
      });
    }
  }

  return newNotifications;
}

export function createNotificationService(
  resolveClient: () => SupabaseClient | null = getSupabaseClient
) {
  function requireClient(
    organizationId: string
  ): { client: SupabaseClient } | { error: ServiceResult<never> } {
    const orgCheck = validateUuid(organizationId);
    if (!orgCheck.valid) {
      return {
        error: errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.'),
      };
    }
    const client = resolveClient();
    if (!client) {
      return {
        error: errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase client is not configured. Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.'
        ),
      };
    }
    return { client };
  }

  return {
    async listNotifications(
      organizationId: string,
      filter?: { unreadOnly?: boolean; type?: NotificationType | 'all'; limit?: number }
    ): Promise<ServiceResult<NotificationItem[]>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      let query = client
        .from('notifications')
        .select('*, gym_members(full_name)')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: false });

      if (filter?.unreadOnly) {
        query = query.eq('is_read', false);
      }

      if (filter?.type && filter.type !== 'all') {
        query = query.eq('notification_type', filter.type);
      }

      if (filter?.limit && filter.limit > 0) {
        query = query.limit(filter.limit);
      }

      const { data, error } = await query;

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to fetch notifications.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const raw = (data ?? []) as Array<
        NotificationRecord & { gym_members?: { full_name: string } | null }
      >;
      const items: NotificationItem[] = raw.map((n) => ({
        ...n,
        relatedMemberName: n.gym_members?.full_name || null,
      }));

      return okResult(items);
    },

    async markAsRead(
      organizationId: string,
      notificationId: string
    ): Promise<ServiceResult<void>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const { error } = await client
        .from('notifications')
        .update({ is_read: true })
        .eq('id', notificationId)
        .eq('organization_id', organizationId);

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to mark notification as read.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(undefined);
    },

    async markAllAsRead(organizationId: string): Promise<ServiceResult<void>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const { error } = await client
        .from('notifications')
        .update({ is_read: true })
        .eq('organization_id', organizationId)
        .eq('is_read', false);

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to mark all notifications as read.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(undefined);
    },

    async generateAutomatedReminders(organizationId: string): Promise<ServiceResult<number>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const [balancesRes, membersRes, existingNotifsRes, settingsRes] = await Promise.all([
        client.from('membership_balances').select('*').eq('organization_id', organizationId),
        client
          .from('gym_members')
          .select('id, full_name')
          .eq('organization_id', organizationId)
          .is('deleted_at', null),
        client
          .from('notifications')
          .select('notification_type, related_member_id, title, created_at, is_read')
          .eq('organization_id', organizationId),
        client
          .from('organization_settings')
          .select('setting_key, setting_value')
          .eq('organization_id', organizationId),
      ]);

      const queryError =
        balancesRes.error ||
        membersRes.error ||
        existingNotifsRes.error ||
        settingsRes.error;

      if (queryError) {
        const mapped = mapGymDatabaseError(queryError, 'Failed to scan reminder records.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const newNotifications = buildAutomatedReminderNotifications({
        organizationId,
        balances: (balancesRes.data ?? []) as MembershipBalanceRecord[],
        activeMembers: (membersRes.data ?? []) as Array<{ id: string; full_name: string }>,
        existingNotifications: (existingNotifsRes.data ?? []) as Array<
          Pick<
            NotificationRecord,
            'notification_type' | 'related_member_id' | 'title' | 'created_at' | 'is_read'
          >
        >,
        settingsRows: (settingsRes.data ?? []) as Array<
          Pick<OrganizationSettingRecord, 'setting_key' | 'setting_value'>
        >,
      });

      if (newNotifications.length === 0) {
        return okResult(0);
      }

      const { error: insertError } = await client.from('notifications').insert(newNotifications);
      if (insertError) {
        const mapped = mapGymDatabaseError(insertError, 'Failed to generate automated reminders.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(newNotifications.length);
    },
  };
}

export const notificationService = createNotificationService();
