import { isPhotoId } from './catalog-validation';
import { hashToken } from './security';

type AdminAction = 'sign_in' | 'sign_out' | 'draft_saved' | 'photo_saved' | 'photo_unpublished' |
  'photo_deleted' | 'photo_deletion_pending' | 'lead_selected' | 'lead_cleared' |
  'payment_check_queued' | 'order_export_requested' | 'email_retry_queued' | 'email_warning_dismissed';

export function logAdminAction(action: AdminAction, administrator: string, id?: string) {
  console.info(JSON.stringify({
    event: 'admin_action', action, actor: hashToken('admin-audit:' + administrator),
    time: new Date().toISOString(), ...(id && isPhotoId(id) && { id }),
  }));
}
