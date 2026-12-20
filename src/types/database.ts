export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type CalendarCategory = 'work' | 'boxing' | 'other';
export type OvertimeEntryType = 'earned' | 'used';
export type OvertimeStatus = 'pending' | 'approved' | 'rejected';
export type OrganizationRole = 'owner' | 'manager' | 'employee';
export type NotificationType = 'medication' | 'overtime_check';

export interface Database {
  public: {
    Tables: {
      api_rate_limits: {
        Row: {
          user_id: string;
          endpoint: string;
          window_start: string;
          request_count: number;
        };
        Insert: {
          user_id: string;
          endpoint: string;
          window_start: string;
          request_count?: number;
        };
        Update: {
          user_id?: string;
          endpoint?: string;
          window_start?: string;
          request_count?: number;
        };
        Relationships: [];
      };
      organizations: {
        Row: {
          id: string;
          name: string;
          slug: string;
          created_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          created_by: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          slug?: string;
          created_by?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      memberships: {
        Row: {
          id: string;
          organization_id: string;
          user_id: string;
          role: OrganizationRole;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          user_id: string;
          role?: OrganizationRole;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          user_id?: string;
          role?: OrganizationRole;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'memberships_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      organization_invites: {
        Row: {
          id: string;
          organization_id: string;
          invite_code: string;
          invited_email: string | null;
          role: 'manager' | 'employee';
          created_by: string;
          used_by: string | null;
          used_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          invite_code: string;
          invited_email?: string | null;
          role?: 'manager' | 'employee';
          created_by: string;
          used_by?: string | null;
          used_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          invite_code?: string;
          invited_email?: string | null;
          role?: 'manager' | 'employee';
          created_by?: string;
          used_by?: string | null;
          used_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'organization_invites_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      user_settings: {
        Row: {
          user_id: string;
          timezone: string;
          overtime_reminder_enabled: boolean;
          overtime_reminder_delay_minutes: number;
          show_medications?: boolean;
          ical_token?: string | null;
          created_at: string;
        };
        Insert: {
          user_id: string;
          timezone?: string;
          overtime_reminder_enabled?: boolean;
          overtime_reminder_delay_minutes?: number;
          show_medications?: boolean;
          ical_token?: string | null;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          timezone?: string;
          overtime_reminder_enabled?: boolean;
          overtime_reminder_delay_minutes?: number;
          show_medications?: boolean;
          ical_token?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          organization_id: string | null;
          actor_id: string;
          action: string;
          entity_type: string;
          entity_id: string | null;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id?: string | null;
          actor_id: string;
          action: string;
          entity_type: string;
          entity_id?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string | null;
          actor_id?: string;
          action?: string;
          entity_type?: string;
          entity_id?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      calendars: {
        Row: {
          id: string;
          user_id: string;
          organization_id?: string | null;
          name: string;
          category: CalendarCategory;
          color: string;
          is_visible: boolean;
          deleted_at?: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          organization_id?: string | null;
          name: string;
          category?: CalendarCategory;
          color?: string;
          is_visible?: boolean;
          deleted_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          organization_id?: string | null;
          name?: string;
          category?: CalendarCategory;
          color?: string;
          is_visible?: boolean;
          deleted_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      events: {
        Row: {
          id: string;
          user_id: string;
          organization_id?: string | null;
          calendar_id: string;
          title: string;
          notes: string | null;
          start_time: string;
          end_time: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          organization_id?: string | null;
          calendar_id: string;
          title: string;
          notes?: string | null;
          start_time: string;
          end_time: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          organization_id?: string | null;
          calendar_id?: string;
          title?: string;
          notes?: string | null;
          start_time?: string;
          end_time?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'events_calendar_id_fkey';
            columns: ['calendar_id'];
            isOneToOne: false;
            referencedRelation: 'calendars';
            referencedColumns: ['id'];
          },
        ];
      };
      overtime_entries: {
        Row: {
          id: string;
          user_id: string;
          organization_id?: string | null;
          event_id: string | null;
          entry_date: string;
          entry_type: OvertimeEntryType;
          minutes: number;
          multiplier?: number;
          notes: string | null;
          status?: OvertimeStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          organization_id?: string | null;
          event_id?: string | null;
          entry_date: string;
          entry_type: OvertimeEntryType;
          minutes: number;
          multiplier?: number;
          notes?: string | null;
          status?: OvertimeStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          organization_id?: string | null;
          event_id?: string | null;
          entry_date?: string;
          entry_type?: OvertimeEntryType;
          minutes?: number;
          multiplier?: number;
          notes?: string | null;
          status?: OvertimeStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'overtime_entries_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
        ];
      };
      medications: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          dosage: string | null;
          schedule_times: string[];
          notes: string | null;
          active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          dosage?: string | null;
          schedule_times: string[];
          notes?: string | null;
          active?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          dosage?: string | null;
          schedule_times?: string[];
          notes?: string | null;
          active?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      medication_logs: {
        Row: {
          id: string;
          user_id: string;
          medication_id: string;
          log_date: string;
          scheduled_time: string;
          taken: boolean;
          taken_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          medication_id: string;
          log_date: string;
          scheduled_time: string;
          taken?: boolean;
          taken_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          medication_id?: string;
          log_date?: string;
          scheduled_time?: string;
          taken?: boolean;
          taken_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'medication_logs_medication_id_fkey';
            columns: ['medication_id'];
            isOneToOne: false;
            referencedRelation: 'medications';
            referencedColumns: ['id'];
          },
        ];
      };
      push_subscriptions: {
        Row: {
          id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          endpoint?: string;
          p256dh?: string;
          auth?: string;
          user_agent?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      notification_logs: {
        Row: {
          id: string;
          user_id: string;
          notification_type: NotificationType;
          reference_id: string;
          target_date: string;
          target_time: string;
          sent_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          notification_type: NotificationType;
          reference_id: string;
          target_date: string;
          target_time: string;
          sent_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          notification_type?: NotificationType;
          reference_id?: string;
          target_date?: string;
          target_time?: string;
          sent_at?: string;
        };
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      is_org_member: {
        Args: { org_id: string };
        Returns: boolean;
      };
      is_org_manager: {
        Args: { org_id: string };
        Returns: boolean;
      };
      create_organization: {
        Args: { org_name: string; org_slug: string };
        Returns: Database['public']['Tables']['organizations']['Row'];
      };
      join_organization_by_code: {
        Args: { p_code: string };
        Returns: Database['public']['Tables']['organizations']['Row'];
      };
      check_rate_limit: {
        Args: {
          p_endpoint: string;
          p_max_requests?: number;
          p_window_seconds?: number;
        };
        Returns: boolean;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
}
