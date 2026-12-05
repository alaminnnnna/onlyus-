export interface AuthUser {
  id: string;
  displayName: string;
  publicKeyJwk: string;
}

export interface PartnerInfo {
  id: string;
  displayName: string;
  publicKeyJwk: string;
  approved: boolean;
  confirmed: boolean;
  online: boolean;
}

export interface RoomInfo {
  id: string;
  status: 'pending' | 'active' | 'unpaired';
  role: 'creator' | 'partner';
  approved: boolean;
  confirmed: boolean;
  wrappedRoomKey: string | null;
  keySenderPublicJwk: string | null;
  hasActiveCode: boolean;
  codeExpiresAt: string | null;
  hasPassword?: boolean;
  hasPasskey?: boolean;
  partner: PartnerInfo | null;
}

export interface UserSnapshot {
  user: AuthUser;
  room: RoomInfo | null;
  unreadNotifications: number;
  token?: string;
  verificationPreviewCode?: string;
}

export interface TransferRecord {
  id: string;
  room_id: string;
  sender_id: string;
  sender_name: string;
  transfer_name: string | null;
  caption: string | null;
  status: 'uploading' | 'completed' | 'partial' | 'failed' | 'expired' | 'deleted';
  photo_count: number;
  uploaded_count: number;
  total_size: number;
  allow_download: number;
  allow_zip_download: number;
  viewing_mode: 'normal' | 'temporary' | 'one_time';
  expires_at: string | null;
  created_at: string;
  completed_at: string | null;
  unviewed_count?: number;
}

export interface PhotoRecord {
  id: string;
  transfer_id: string;
  room_id: string;
  sender_id: string;
  sender_name: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  width: number | null;
  height: number | null;
  sort_order: number;
  caption: string | null;
  encryption_metadata: string;
  viewed_by_recipient_at: string | null;
  created_at: string;
  allow_download: number;
  allow_zip_download: number;
  viewing_mode: 'normal' | 'temporary' | 'one_time';
  expires_at: string | null;
  transfer_name: string | null;
  favorite: boolean;
}

export interface ChatMessageRecord {
  id: string;
  room_id: string;
  sender_id: string;
  sender_name: string;
  ciphertext: string;
  iv: string;
  reply_to_photo_id: string | null;
  seen_at?: string | null;
  created_at: string;
  optimisticStatus?: 'sending' | 'sent';
}

export interface NotificationRecord {
  id: string;
  user_id: string;
  transfer_id: string | null;
  notification_type: string;
  message: string;
  read_at: string | null;
  created_at: string;
}

export interface DeviceRecord {
  id: string;
  device_name: string;
  trusted: number;
  last_seen: string;
  created_at: string;
}

export type AppTab = 'home' | 'photos' | 'chat' | 'inbox' | 'settings';
export type ActiveWorkflow = 'none' | 'send' | 'camera';

export interface SelectedPhotoDraft {
  id: string;
  file: File;
  previewUrl: string;
  name: string;
  size: number;
  mimeType: string;
  isHeic: boolean;
  source: 'picker' | 'camera';
  caption?: string;
  liveMotionFrames?: string[];
}
