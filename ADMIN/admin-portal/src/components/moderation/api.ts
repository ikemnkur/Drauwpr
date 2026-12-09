import { api } from '../../lib/api'
import type { ActionResult, NotificationPayload, ReportStatus } from '../../types/moderation'

const enc = encodeURIComponent

export const moderationApi = {
  updateReport: (id: number, status: ReportStatus, moderatorNote: string) =>
    api.post<ActionResult>(`/moderation/report/${enc(String(id))}/status`, { status, moderatorNote }),
  banUser: (userId: string, reason: string, durationDays: string, sourceReportId?: number) =>
    api.post<ActionResult>(`/moderation/user/${enc(userId)}/ban`, {
      reason,
      durationDays,
      ...(sourceReportId !== undefined ? { sourceReportId } : {}),
    }),
  unbanUser: (userId: string) => api.post<ActionResult>(`/moderation/user/${enc(userId)}/unban`, {}),
  archiveFeedback: (id: number) => api.post<ActionResult>(`/moderation/feedback/${enc(String(id))}/archive`, {}),
  sendNotification: (payload: NotificationPayload) => api.post<ActionResult>('/moderation/notifications', payload),
  flagAccount: (userId: string, reason: string, description: string) =>
    api.post<ActionResult & { id: string; reason: string }>(`/moderation/account/${enc(userId)}/flag`, { reason, description, notify: true }),
  updateAccount: (userId: string, body: Record<string, string | boolean>) =>
    api.post<ActionResult & { updates: Record<string, unknown> }>(`/moderation/account/${enc(userId)}/update`, body),
}
