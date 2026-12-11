import type {
  AffirmationCategory,
  AffirmationItem,
  MoodId,
  NotificationCategory,
  ThemeMode,
  UserProfile,
  UserRole,
  WisdomEntry,
  WisdomTopic,
} from './lunara';

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          display_name: string;
          avatar_url: string | null;
          preferred_check_in_time: UserProfile['preferredCheckInTime'];
          daily_reminder_enabled: boolean;
          reminder_time: string;
          show_greeting_prompts: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          display_name?: string;
          avatar_url?: string | null;
          preferred_check_in_time?: UserProfile['preferredCheckInTime'];
          daily_reminder_enabled?: boolean;
          reminder_time?: string;
          show_greeting_prompts?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          display_name?: string;
          avatar_url?: string | null;
          preferred_check_in_time?: UserProfile['preferredCheckInTime'];
          daily_reminder_enabled?: boolean;
          reminder_time?: string;
          show_greeting_prompts?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      affirmations: {
        Row: {
          id: string;
          text: string;
          category: AffirmationCategory;
          status: AffirmationItem['status'];
          created_by: string;
          scheduled_date: string | null;
          priority: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          text: string;
          category: AffirmationCategory;
          status?: AffirmationItem['status'];
          created_by: string;
          scheduled_date?: string | null;
          priority?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          text?: string;
          category?: AffirmationCategory;
          status?: AffirmationItem['status'];
          created_by?: string;
          scheduled_date?: string | null;
          priority?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_roles: {
        Row: {
          id: string;
          user_id: string;
          role: UserRole;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          role?: UserRole;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          role?: UserRole;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      check_ins: {
        Row: {
          id: string;
          user_id: string;
          check_in_date: string;
          mood: MoodId | null;
          happiness: number | null;
          energy: number | null;
          stress: number | null;
          likes: string[];
          dislikes: string[];
          activities: string[];
          custom_activities: string[];
          proud_of: string;
          needs: string[];
          tomorrow_intention: string;
          notes: string;
          custom_values: Record<string, string | number>;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          check_in_date: string;
          mood?: MoodId | null;
          happiness?: number | null;
          energy?: number | null;
          stress?: number | null;
          likes?: string[];
          dislikes?: string[];
          activities?: string[];
          custom_activities?: string[];
          proud_of?: string;
          needs?: string[];
          tomorrow_intention?: string;
          notes?: string;
          custom_values?: Record<string, string | number>;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          check_in_date?: string;
          mood?: MoodId | null;
          happiness?: number | null;
          energy?: number | null;
          stress?: number | null;
          likes?: string[];
          dislikes?: string[];
          activities?: string[];
          custom_activities?: string[];
          proud_of?: string;
          needs?: string[];
          tomorrow_intention?: string;
          notes?: string;
          custom_values?: Record<string, string | number>;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      journal_entries: {
        Row: {
          id: string;
          user_id: string;
          entry_date: string;
          title: string;
          content: string;
          tags: string[];
          is_favorite: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          entry_date: string;
          title?: string;
          content?: string;
          tags?: string[];
          is_favorite?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          entry_date?: string;
          title?: string;
          content?: string;
          tags?: string[];
          is_favorite?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      saved_wisdom: {
        Row: {
          id: string;
          user_id: string;
          wisdom_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          wisdom_id: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          wisdom_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      wisdom_content: {
        Row: {
          id: string;
          title: string;
          scripture: WisdomEntry['scripture'];
          chapter: number;
          verse: string;
          sanskrit: string;
          transliteration: string;
          meaning: string;
          learning: string;
          reflection_prompt: string;
          takeaway: string;
          topic: WisdomTopic;
          source_note: string;
          status: WisdomEntry['status'];
          is_featured: boolean;
          is_daily: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          scripture?: WisdomEntry['scripture'];
          chapter: number;
          verse: string;
          sanskrit: string;
          transliteration?: string;
          meaning: string;
          learning?: string;
          reflection_prompt: string;
          takeaway: string;
          topic: WisdomTopic;
          source_note?: string;
          status?: WisdomEntry['status'];
          is_featured?: boolean;
          is_daily?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          title?: string;
          scripture?: WisdomEntry['scripture'];
          chapter?: number;
          verse?: string;
          sanskrit?: string;
          transliteration?: string;
          meaning?: string;
          learning?: string;
          reflection_prompt?: string;
          takeaway?: string;
          topic?: WisdomTopic;
          source_note?: string;
          status?: WisdomEntry['status'];
          is_featured?: boolean;
          is_daily?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          actor_user_id: string;
          actor_role: 'admin';
          action: string;
          target_user_id: string | null;
          resource_type: string;
          resource_id: string | null;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          actor_user_id: string;
          actor_role: 'admin';
          action: string;
          target_user_id?: string | null;
          resource_type: string;
          resource_id?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          actor_user_id?: string;
          actor_role?: 'admin';
          action?: string;
          target_user_id?: string | null;
          resource_type?: string;
          resource_id?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      user_preferences: {
        Row: {
          user_id: string;
          theme_mode: ThemeMode;
          favorite_affirmation_ids: string[];
          notify_affirmations: boolean;
          notify_daily_wisdom: boolean;
          notify_gentle_reminders: boolean;
          notify_admin_messages: boolean;
          notify_announcements: boolean;
          push_morning_enabled: boolean;
          push_affirmation_enabled: boolean;
          push_morning_time: string;
          push_affirmation_time: string;
          timezone: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          theme_mode?: ThemeMode;
          favorite_affirmation_ids?: string[];
          notify_affirmations?: boolean;
          notify_daily_wisdom?: boolean;
          notify_gentle_reminders?: boolean;
          notify_admin_messages?: boolean;
          notify_announcements?: boolean;
          push_morning_enabled?: boolean;
          push_affirmation_enabled?: boolean;
          push_morning_time?: string;
          push_affirmation_time?: string;
          timezone?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          theme_mode?: ThemeMode;
          favorite_affirmation_ids?: string[];
          notify_affirmations?: boolean;
          notify_daily_wisdom?: boolean;
          notify_gentle_reminders?: boolean;
          notify_admin_messages?: boolean;
          notify_announcements?: boolean;
          push_morning_enabled?: boolean;
          push_affirmation_enabled?: boolean;
          push_morning_time?: string;
          push_affirmation_time?: string;
          timezone?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          permission_state: 'granted' | 'denied' | 'default';
          status: 'active' | 'expired' | 'revoked' | 'invalid';
          device_label: string;
          is_pwa: boolean;
          user_agent_summary: string;
          rotation_token_hash: string | null;
          last_seen_at: string;
          last_delivered_at: string | null;
          last_error_status: number | null;
          last_error_message: string | null;
          failed_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          permission_state?: 'granted' | 'denied' | 'default';
          status?: 'active' | 'expired' | 'revoked' | 'invalid';
          device_label?: string;
          is_pwa?: boolean;
          user_agent_summary?: string;
          rotation_token_hash?: string | null;
          last_seen_at?: string;
          last_delivered_at?: string | null;
          last_error_status?: number | null;
          last_error_message?: string | null;
          failed_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          endpoint?: string;
          p256dh?: string;
          auth?: string;
          permission_state?: 'granted' | 'denied' | 'default';
          status?: 'active' | 'expired' | 'revoked' | 'invalid';
          device_label?: string;
          is_pwa?: boolean;
          user_agent_summary?: string;
          rotation_token_hash?: string | null;
          last_seen_at?: string;
          last_delivered_at?: string | null;
          last_error_status?: number | null;
          last_error_message?: string | null;
          failed_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      push_dispatches: {
        Row: {
          id: string;
          idempotency_key: string;
          kind: 'morning_message' | 'daily_affirmation' | 'admin_message';
          target_user_id: string;
          actor_user_id: string | null;
          sender_name: string;
          title: string;
          body: string;
          target_url: string;
          local_date: string | null;
          content_key: string | null;
          notification_id: string | null;
          status:
            | 'queued'
            | 'attempted'
            | 'accepted'
            | 'partial'
            | 'failed'
            | 'skipped_no_subscription'
            | 'skipped_disabled';
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          idempotency_key: string;
          kind: 'morning_message' | 'daily_affirmation' | 'admin_message';
          target_user_id: string;
          actor_user_id?: string | null;
          sender_name: string;
          title: string;
          body: string;
          target_url?: string;
          local_date?: string | null;
          content_key?: string | null;
          notification_id?: string | null;
          status?:
            | 'queued'
            | 'attempted'
            | 'accepted'
            | 'partial'
            | 'failed'
            | 'skipped_no_subscription'
            | 'skipped_disabled';
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          idempotency_key?: string;
          kind?: 'morning_message' | 'daily_affirmation' | 'admin_message';
          target_user_id?: string;
          actor_user_id?: string | null;
          sender_name?: string;
          title?: string;
          body?: string;
          target_url?: string;
          local_date?: string | null;
          content_key?: string | null;
          notification_id?: string | null;
          status?:
            | 'queued'
            | 'attempted'
            | 'accepted'
            | 'partial'
            | 'failed'
            | 'skipped_no_subscription'
            | 'skipped_disabled';
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      push_delivery_attempts: {
        Row: {
          id: string;
          dispatch_id: string;
          subscription_id: string | null;
          user_id: string;
          attempt_number: number;
          status:
            | 'queued'
            | 'attempted'
            | 'accepted_by_push_service'
            | 'failed_retryable'
            | 'failed_permanent'
            | 'subscription_expired';
          http_status: number | null;
          error_code: string | null;
          error_message: string | null;
          attempted_at: string;
          accepted_at: string | null;
        };
        Insert: {
          id?: string;
          dispatch_id: string;
          subscription_id?: string | null;
          user_id: string;
          attempt_number?: number;
          status:
            | 'queued'
            | 'attempted'
            | 'accepted_by_push_service'
            | 'failed_retryable'
            | 'failed_permanent'
            | 'subscription_expired';
          http_status?: number | null;
          error_code?: string | null;
          error_message?: string | null;
          attempted_at?: string;
          accepted_at?: string | null;
        };
        Update: {
          id?: string;
          dispatch_id?: string;
          subscription_id?: string | null;
          user_id?: string;
          attempt_number?: number;
          status?:
            | 'queued'
            | 'attempted'
            | 'accepted_by_push_service'
            | 'failed_retryable'
            | 'failed_permanent'
            | 'subscription_expired';
          http_status?: number | null;
          error_code?: string | null;
          error_message?: string | null;
          attempted_at?: string;
          accepted_at?: string | null;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          message: string;
          category: NotificationCategory;
          is_read: boolean;
          sender: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          message: string;
          category?: NotificationCategory;
          is_read?: boolean;
          sender?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          message?: string;
          category?: NotificationCategory;
          is_read?: boolean;
          sender?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      is_admin: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      admin_get_user_records_audited: {
        Args: {
          p_target_user_id: string;
        };
        Returns: Json;
      };
      admin_prepare_user_export_audited: {
        Args: {
          p_target_user_id: string;
          p_format: 'json' | 'csv' | 'html';
          p_categories: Array<
            | 'profile'
            | 'checkIns'
            | 'metrics'
            | 'likesDislikes'
            | 'journals'
            | 'activitySummary'
            | 'calendarSummary'
          >;
          p_start_date?: string | null;
          p_end_date?: string | null;
          p_confirm_journals?: boolean;
        };
        Returns: Json;
      };
      register_push_subscription: {
        Args: {
          p_endpoint: string;
          p_p256dh: string;
          p_auth: string;
          p_device_label?: string;
          p_is_pwa?: boolean;
          p_user_agent_summary?: string;
          p_timezone?: string | null;
        };
        Returns: Json;
      };
      rotate_push_subscription: {
        Args: {
          p_old_endpoint: string;
          p_new_endpoint: string;
          p_new_p256dh: string;
          p_new_auth: string;
          p_rotation_token: string;
        };
        Returns: Json;
      };
      admin_get_user_push_status: {
        Args: {
          p_target_user_id: string;
        };
        Returns: Json;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
