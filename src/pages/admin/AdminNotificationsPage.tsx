import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bell, BellRing, Info, RefreshCw, Send, Smartphone } from 'lucide-react';
import { PageHeader } from '../../components/shared/PageHeader';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useLunara } from '../../providers/LunaraProvider';
import { adminService } from '../../services/adminService';
import type { AdminUserPushStatus, NotificationCategory } from '../../types/lunara';

const CATEGORIES: Array<{ id: NotificationCategory; label: string }> = [
  { id: 'general', label: 'General message' },
  { id: 'encouragement', label: 'Gentle encouragement' },
  { id: 'affirmation', label: 'Affirmation' },
  { id: 'reminder', label: 'Gentle check-in note' },
  { id: 'announcement', label: 'Workspace announcement' },
  { id: 'update', label: 'Feature update' },
];

const SENDER_PRESETS = ['Admin', 'Lunara', 'Lunara Team'];

const STARTER_TEMPLATES = [
  {
    label: 'Warm check-in',
    category: 'encouragement' as NotificationCategory,
    title: 'Checking in gently',
    message:
      'No pressure at all—whenever you have a quiet minute this week, Lunara is here whenever you feel like checking in.',
  },
  {
    label: 'Message for you',
    category: 'general' as NotificationCategory,
    title: 'A message for you',
    message: 'Your latest update is ready.',
  },
];

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatPushPreviewTitle(senderName: string, title: string): string {
  const cleanSender = senderName.trim() || 'Admin';
  const cleanTitle = title.trim() || 'Notification title preview';
  if (cleanTitle.toLowerCase().startsWith(`${cleanSender.toLowerCase()}:`)) {
    return cleanTitle;
  }
  return `${cleanSender}: ${cleanTitle}`;
}

export const AdminNotificationsPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const {
    dataMode,
    adminUsers,
    notifications,
    sendNotification,
    sendAdminDirectPush,
    showToast,
  } = useLunara();

  const initialUserId = searchParams.get('userId') || 'all';
  const [targetUserId, setTargetUserId] = useState<string>(initialUserId);
  const [category, setCategory] = useState<NotificationCategory>('general');
  const [senderName, setSenderName] = useState('Admin');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [sendDevicePush, setSendDevicePush] = useState(true);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => createRequestId());

  const [pushStatusLoading, setPushStatusLoading] = useState(false);
  const [pushStatusRefreshSeq, setPushStatusRefreshSeq] = useState(0);
  const [recipientPushStatus, setRecipientPushStatus] = useState<AdminUserPushStatus | null>(null);
  const [recipientPushError, setRecipientPushError] = useState<string | null>(null);

  const targetUser = useMemo(
    () => (targetUserId === 'all' ? null : adminUsers.find((u) => u.id === targetUserId) || null),
    [adminUsers, targetUserId]
  );

  // Rotate idempotency key whenever recipient or message content changes before confirmation
  const resetIdempotencyKey = () => {
    setIdempotencyKey(createRequestId());
  };

  useEffect(() => {
    if (dataMode !== 'authenticated' || !targetUser) {
      setRecipientPushStatus(null);
      setRecipientPushError(null);
      setPushStatusLoading(false);
      return;
    }

    let active = true;
    setPushStatusLoading(true);
    setRecipientPushError(null);

    void adminService.getUserPushStatus(targetUser.id).then((result) => {
      if (!active) return;
      if (result.ok) {
        setRecipientPushStatus(result.data);
      } else {
        setRecipientPushStatus(null);
        setRecipientPushError(result.error.message);
      }
      setPushStatusLoading(false);
    });

    return () => {
      active = false;
    };
  }, [dataMode, targetUser, pushStatusRefreshSeq]);

  const canReview = Boolean(
    title.trim() && message.trim() && (targetUser === null || senderName.trim())
  );

  const handleReviewSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canReview || sending) return;
    setConfirmOpen(true);
  };

  const handleConfirmSend = async () => {
    if (!canReview || sending) return;
    setSending(true);

    try {
      if (targetUser) {
        const result = await sendAdminDirectPush({
          targetUserId: targetUser.id,
          senderName: senderName.trim() || 'Admin',
          title: title.trim(),
          message: message.trim(),
          category,
          idempotencyKey,
          sendPush: sendDevicePush,
        });

        setConfirmOpen(false);
        if (result.deduplicated) {
          showToast(
            `This message was already sent to ${targetUser.name} (${result.status}).`,
            'blue'
          );
        } else if (!sendDevicePush) {
          showToast(`Saved to ${targetUser.name}'s in-app Inbox.`, 'lavender');
        } else if (result.status === 'accepted') {
          showToast(
            `Push accepted for ${targetUser.name} (${result.acceptedCount} device${result.acceptedCount === 1 ? '' : 's'}) and saved to Inbox.`,
            'lavender'
          );
        } else if (result.status === 'partial') {
          showToast(
            `Push accepted on ${result.acceptedCount} device(s), ${result.failedCount} failed${result.expiredCount > 0 ? ` (${result.expiredCount} expired)` : ''}. Saved to Inbox.`,
            'amber'
          );
        } else if (result.status === 'skipped_no_subscription') {
          showToast(
            dataMode === 'authenticated'
              ? `Saved to ${targetUser.name}'s Inbox (no active device push subscription found).`
              : `Saved prototype message for ${targetUser.name} locally.`,
            'blue'
          );
        } else {
          showToast(
            `Saved to ${targetUser.name}'s Inbox, but push delivery failed for registered devices.`,
            'amber'
          );
        }

        setTitle('');
        setMessage('');
        setIdempotencyKey(createRequestId());
        setPushStatusRefreshSeq((n) => n + 1);
        return;
      }

      // Broadcast to all accounts (existing behavior preserved)
      await sendNotification({
        title: title.trim(),
        message: message.trim(),
        category,
        targetUserId: undefined,
        targetUserLabel: 'All Lunara users',
      });
      setConfirmOpen(false);
      showToast('Notification saved for Lunara users.', 'lavender');
      setTitle('');
      setMessage('');
      setIdempotencyKey(createRequestId());
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Could not send the notification.',
        'amber'
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration · Communication"
        title="Ping user & send notifications"
        description="Send direct device push notifications to a selected member or calm workspace updates to your community."
      />

      <div className="rounded-[16px] bg-[var(--surface-amber)]/75 px-4 py-3 flex items-start gap-2.5 text-xs text-[var(--amber-strong)]">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          Direct admin push messages are authorized server-side and remain independent of users&apos; daily morning or affirmation reminder switches (only device notification permission applies).
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleReviewSubmit}
          className="lg:col-span-7 rounded-[20px] bg-[var(--surface-main)] border border-[var(--border-subtle)] p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
              Compose message
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {STARTER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => {
                    setCategory(tpl.category);
                    setTitle(tpl.title);
                    setMessage(tpl.message);
                    resetIdempotencyKey();
                  }}
                  className="min-h-[30px] px-2.5 rounded-[9px] bg-[var(--surface-lavender)] text-xs font-medium text-[var(--lavender-strong)] cursor-pointer hover:opacity-85"
                >
                  Use: {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="notif-target"
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
              >
                Recipient
              </label>
              <select
                id="notif-target"
                value={targetUserId}
                onChange={(e) => {
                  setTargetUserId(e.target.value);
                  resetIdempotencyKey();
                }}
                className="w-full min-h-[42px] rounded-[11px] bg-[var(--surface-secondary)] border border-[var(--border-subtle)] px-3 text-sm text-[var(--text-primary)]"
              >
                <option value="all">
                  {dataMode === 'authenticated' ? 'All Lunara accounts (in-app)' : 'All prototype users'}
                </option>
                {adminUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.role})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="notif-category"
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
              >
                Category
              </label>
              <select
                id="notif-category"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value as NotificationCategory);
                  resetIdempotencyKey();
                }}
                className="w-full min-h-[42px] rounded-[11px] bg-[var(--surface-secondary)] border border-[var(--border-subtle)] px-3 text-sm text-[var(--text-primary)]"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {targetUser && (
            <div className="space-y-4">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="notif-sender"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Sender display name (visible to recipient)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {SENDER_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setSenderName(preset);
                          resetIdempotencyKey();
                        }}
                        className={`px-2 py-0.5 rounded-[7px] text-[11px] font-medium cursor-pointer transition-colors ${
                          senderName.trim() === preset
                            ? 'bg-[var(--surface-lavender)] text-[var(--lavender-strong)]'
                            : 'bg-[var(--surface-secondary)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="notif-sender"
                  type="text"
                  required
                  maxLength={60}
                  value={senderName}
                  onChange={(e) => {
                    setSenderName(e.target.value);
                    resetIdempotencyKey();
                  }}
                  placeholder="e.g., Admin or Lunara Team"
                  className="w-full min-h-[42px] rounded-[11px] bg-[var(--surface-secondary)] border border-[var(--border-subtle)] px-3.5 text-sm text-[var(--text-primary)]"
                />
              </div>

              {/* Recipient device push availability status */}
              <div className="rounded-[14px] bg-[var(--surface-secondary)] border border-[var(--border-subtle)] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
                    <Smartphone className="w-4 h-4 text-[var(--lavender-strong)]" />
                    <span>
                      {dataMode !== 'authenticated'
                        ? 'Preview mode: local Inbox delivery only'
                        : pushStatusLoading
                          ? 'Checking recipient device push availability...'
                          : recipientPushError
                            ? recipientPushError
                            : recipientPushStatus?.hasActiveSubscription
                              ? `Device push ready · ${recipientPushStatus.activeDeviceCount} active device${
                                  recipientPushStatus.activeDeviceCount === 1 ? '' : 's'
                                }`
                              : 'No active device push subscription · will save to in-app Inbox'}
                    </span>
                  </div>

                  {dataMode === 'authenticated' && (
                    <button
                      type="button"
                      onClick={() => setPushStatusRefreshSeq((n) => n + 1)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Refresh</span>
                    </button>
                  )}
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={sendDevicePush}
                    onChange={(e) => {
                      setSendDevicePush(e.target.checked);
                      resetIdempotencyKey();
                    }}
                    className="w-4 h-4 rounded accent-[#795D96] dark:accent-[#B18ACD]"
                  />
                  <span>Deliver as device push notification (in addition to in-app Inbox)</span>
                </label>
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="notif-title"
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
            >
              Title
            </label>
            <input
              id="notif-title"
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                resetIdempotencyKey();
              }}
              placeholder="e.g., A message for you"
              className="w-full min-h-[42px] rounded-[11px] bg-[var(--surface-secondary)] border border-[var(--border-subtle)] px-3.5 text-sm text-[var(--text-primary)]"
            />
          </div>

          <div>
            <label
              htmlFor="notif-message"
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
            >
              Message body (keep tone gentle and non-demanding)
            </label>
            <textarea
              id="notif-message"
              required
              rows={4}
              maxLength={500}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                resetIdempotencyKey();
              }}
              placeholder="Write a warm, respectful note..."
              className="w-full rounded-[13px] bg-[var(--surface-secondary)] border border-[var(--border-subtle)] p-3.5 text-sm text-[var(--text-primary)] leading-relaxed"
            />
          </div>

          <Button
            type="submit"
            variant="primary"
            size="md"
            disabled={!canReview || sending}
            loading={sending}
            leftIcon={<Send className="w-4 h-4" />}
          >
            {targetUser ? `Review & send to ${targetUser.name}` : 'Review workspace notification'}
          </Button>
        </form>

        {/* Live Preview + Recent Sent */}
        <aside className="lg:col-span-5 space-y-5">
          {targetUser && sendDevicePush && (
            <div className="rounded-[20px] bg-[var(--surface-blue)]/75 p-5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--blue-strong)]">
                <BellRing className="w-3.5 h-3.5" />
                <span>Device push preview</span>
              </div>
              <div className="rounded-[16px] bg-[var(--surface-main)] p-4 shadow-xs space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                  <span>Lunara · Sender: {senderName.trim() || 'Admin'}</span>
                  <span>now</span>
                </div>
                <div className="font-medium text-sm text-[var(--text-primary)]">
                  {formatPushPreviewTitle(senderName, title)}
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {message.trim() || 'Your calm message will appear here cleanly on the user’s device.'}
                </p>
              </div>
            </div>
          )}

          <div className="rounded-[20px] bg-[var(--surface-lavender)] p-5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--lavender-strong)]">
              <Bell className="w-3.5 h-3.5" />
              <span>User inbox preview</span>
            </div>
            <div className="rounded-[16px] bg-[var(--surface-main)] p-4 shadow-xs space-y-1.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                From {targetUser ? senderName.trim() || 'Admin' : 'Lunara Admin'} ·{' '}
                {CATEGORIES.find((c) => c.id === category)?.label} · Target:{' '}
                {targetUser ? targetUser.name : 'All users'}
              </div>
              <div className="font-display text-lg font-medium text-[var(--text-primary)]">
                {title.trim() || 'Notification title preview'}
              </div>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                {message.trim() || 'Your calm message will appear here cleanly without urgency.'}
              </p>
            </div>
          </div>

          <div className="rounded-[20px] bg-[var(--surface-main)] border border-[var(--border-subtle)] p-5 space-y-3">
            <h3 className="font-display text-lg font-medium text-[var(--text-primary)]">
              Recent sent history ({notifications.length})
            </h3>
            <div className="divide-y divide-[var(--border-subtle)] max-h-[280px] overflow-y-auto">
              {notifications.slice(0, 6).map((n) => (
                <div key={n.id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--text-primary)] truncate">{n.title}</span>
                    <span className="text-[11px] text-[var(--text-muted)] capitalize shrink-0">
                      {n.category}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] line-clamp-2 mt-0.5">
                    {n.message}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={targetUser ? `Send message to ${targetUser.name}?` : 'Send notification to all users?'}
        description={
          targetUser
            ? `Sender "${senderName.trim() || 'Admin'}" · Title "${title.trim()}". ${
                sendDevicePush
                  ? recipientPushStatus?.hasActiveSubscription
                    ? `Will deliver to ${recipientPushStatus.activeDeviceCount} active device(s) and save to their Inbox.`
                    : 'Will save to their Inbox and attempt device push if an active subscription is registered.'
                  : 'Will save to their in-app Inbox only.'
              }`
            : `Title "${title.trim()}" will be saved to all Lunara users' in-app Inbox.`
        }
        confirmLabel={sending ? 'Sending...' : 'Confirm & send'}
        confirmDisabled={sending}
        onConfirm={() => void handleConfirmSend()}
        onCancel={() => {
          if (!sending) setConfirmOpen(false);
        }}
      />
    </div>
  );
};
