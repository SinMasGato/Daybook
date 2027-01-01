export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type CalendarCategory = 'work' | 'boxing' | 'other';
export type ShiftType = 'regular' | 'split' | 'night';
export type OvertimeEntryType = 'earned' | 'used';
export type OvertimeCompensationMode = 'time_off' | 'paid';
export type LeaveHolidayEntryType =
  | 'vacation'
  | 'worked_holiday'
  | 'compensated_holiday'
  | 'sick_leave'
  | 'justified_absence';
export type OvertimeStatus = 'pending' | 'approved' | 'rejected';
export type ShiftSwapStatus = 'pending_peer' | 'pending_approval' | 'approved' | 'rejected' | 'cancelled';
export type TimeClockStatus = 'clocked_in' | 'clocked_out' | 'adjusted' | 'voided';
export type OrganizationRole = 'owner' | 'manager' | 'employee' | 'advisor';
export type OrganizationMode = 'company' | 'coworker_group';
export type MembershipStatus = 'active' | 'inactive';
export type PersonalNoteCategory = 'appointment' | 'symptom' | 'reminder' | 'note';
export type PersonalNoteTag =
  | 'general'
  | 'incident'
  | 'verbal_agreement'
  | 'health'
  | 'schedule_change';
export type NotificationType =
  | 'medication'
  | 'overtime_check'
  | 'shift_upcoming'
  | 'shift_upcoming_1h'
  | 'personal_event'
  | 'personal_note'
  | 'payroll_cutoff';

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
      annual_leave_balances: {
        Row: {
          id: string;
          user_id: string;
          year: number;
          annual_allowance_days: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          year: number;
          annual_allowance_days?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          year?: number;
          annual_allowance_days?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      leave_and_holiday_entries: {
        Row: {
          id: string;
          user_id: string;
          entry_date: string;
          entry_type: LeaveHolidayEntryType;
          days: number;
          label: string | null;
          absence_hours: number | null;
          range_group_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          entry_date: string;
          entry_type: LeaveHolidayEntryType;
          days?: number;
          label?: string | null;
          absence_hours?: number | null;
          range_group_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          entry_date?: string;
          entry_type?: LeaveHolidayEntryType;
          days?: number;
          label?: string | null;
          absence_hours?: number | null;
          range_group_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          full_name: string;
          email: string | null;
          phone: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          full_name: string;
          email?: string | null;
          phone?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          full_name?: string;
          email?: string | null;
          phone?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      organizations: {
        Row: {
          id: string;
          name: string;
          slug: string;
          created_by: string;
          mode?: OrganizationMode;
          min_rest_hours?: number;
          clock_grace_minutes?: number;
          overtime_alert_threshold_minutes?: number;
          require_manager_2fa?: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          created_by: string;
          mode?: OrganizationMode;
          min_rest_hours?: number;
          clock_grace_minutes?: number;
          overtime_alert_threshold_minutes?: number;
          require_manager_2fa?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          slug?: string;
          created_by?: string;
          mode?: OrganizationMode;
          min_rest_hours?: number;
          clock_grace_minutes?: number;
          overtime_alert_threshold_minutes?: number;
          require_manager_2fa?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      departments: {
        Row: {
          id: string;
          organization_id: string;
          name: string;
          color: string;
          sort_order: number;
          manager_id?: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          name: string;
          color?: string;
          sort_order?: number;
          manager_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          name?: string;
          color?: string;
          sort_order?: number;
          manager_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'departments_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'departments_manager_id_fkey';
            columns: ['manager_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      employee_schedule_tokens: {
        Row: {
          id: string;
          organization_id: string;
          employee_id: string;
          token_hash: string;
          created_by: string;
          expires_at: string | null;
          revoked_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          employee_id: string;
          token_hash: string;
          created_by: string;
          expires_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          employee_id?: string;
          token_hash?: string;
          created_by?: string;
          expires_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      employees: {
        Row: {
          id: string;
          organization_id: string;
          department_id: string | null;
          user_id: string | null;
          legacy_calendar_id: string | null;
          full_name: string;
          color: string;
          is_active: boolean;
          external_provider: 'square' | null;
          external_id: string | null;
          external_synced_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          department_id?: string | null;
          user_id?: string | null;
          legacy_calendar_id?: string | null;
          full_name: string;
          color?: string;
          is_active?: boolean;
          external_provider?: 'square' | null;
          external_id?: string | null;
          external_synced_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          department_id?: string | null;
          user_id?: string | null;
          legacy_calendar_id?: string | null;
          full_name?: string;
          color?: string;
          is_active?: boolean;
          external_provider?: 'square' | null;
          external_id?: string | null;
          external_synced_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'employees_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'employees_department_id_fkey';
            columns: ['department_id'];
            isOneToOne: false;
            referencedRelation: 'departments';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'employees_legacy_calendar_id_fkey';
            columns: ['legacy_calendar_id'];
            isOneToOne: true;
            referencedRelation: 'calendars';
            referencedColumns: ['id'];
          },
        ];
      };
      memberships: {
        Row: {
          id: string;
          organization_id: string;
          user_id: string;
          role: OrganizationRole;
          department_id?: string | null;
          job_title?: string | null;
          weekly_contract_hours?: number;
          status?: MembershipStatus;
          deactivated_at?: string | null;
          deactivated_by?: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          user_id: string;
          role?: OrganizationRole;
          department_id?: string | null;
          job_title?: string | null;
          weekly_contract_hours?: number;
          status?: MembershipStatus;
          deactivated_at?: string | null;
          deactivated_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          user_id?: string;
          role?: OrganizationRole;
          department_id?: string | null;
          job_title?: string | null;
          weekly_contract_hours?: number;
          status?: MembershipStatus;
          deactivated_at?: string | null;
          deactivated_by?: string | null;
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
      organization_invitations: {
        Row: {
          id: string;
          organization_id: string;
          code: string;
          invited_name: string;
          invited_email: string | null;
          role: OrganizationRole;
          department_id: string | null;
          job_title: string | null;
          weekly_contract_hours: number;
          expires_at: string;
          used_at: string | null;
          used_by: string | null;
          revoked_at: string | null;
          created_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          code: string;
          invited_name: string;
          invited_email?: string | null;
          role?: OrganizationRole;
          department_id?: string | null;
          job_title?: string | null;
          weekly_contract_hours?: number;
          expires_at?: string;
          used_at?: string | null;
          used_by?: string | null;
          revoked_at?: string | null;
          created_by: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          code?: string;
          invited_name?: string;
          invited_email?: string | null;
          role?: OrganizationRole;
          department_id?: string | null;
          job_title?: string | null;
          weekly_contract_hours?: number;
          expires_at?: string;
          used_at?: string | null;
          used_by?: string | null;
          revoked_at?: string | null;
          created_by?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'organization_invitations_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'organization_invitations_department_id_fkey';
            columns: ['department_id'];
            isOneToOne: false;
            referencedRelation: 'departments';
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
          shift_reminder_1h_enabled?: boolean;
          shift_reminder_30m_enabled?: boolean;
          push_discrete_mode?: boolean;
          show_medications?: boolean;
          roster_name?: string | null;
          payroll_cutoff_day?: number;
          overtime_hourly_rate_cents?: number | null;
          ical_token?: string | null;
          created_at: string;
        };
        Insert: {
          user_id: string;
          timezone?: string;
          overtime_reminder_enabled?: boolean;
          overtime_reminder_delay_minutes?: number;
          shift_reminder_1h_enabled?: boolean;
          shift_reminder_30m_enabled?: boolean;
          push_discrete_mode?: boolean;
          show_medications?: boolean;
          roster_name?: string | null;
          payroll_cutoff_day?: number;
          overtime_hourly_rate_cents?: number | null;
          ical_token?: string | null;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          timezone?: string;
          overtime_reminder_enabled?: boolean;
          overtime_reminder_delay_minutes?: number;
          shift_reminder_1h_enabled?: boolean;
          shift_reminder_30m_enabled?: boolean;
          push_discrete_mode?: boolean;
          show_medications?: boolean;
          roster_name?: string | null;
          payroll_cutoff_day?: number;
          overtime_hourly_rate_cents?: number | null;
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
          target_type?: string | null;
          target_id?: string | null;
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
          target_type?: string | null;
          target_id?: string | null;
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
          target_type?: string | null;
          target_id?: string | null;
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
          employee_id?: string | null;
          department_id?: string | null;
          shift_type?: ShiftType;
          split_group_id?: string | null;
          external_shift_id?: string | null;
          title: string;
          notes: string | null;
          start_time: string;
          end_time: string;
          break_minutes?: number;
          created_at: string;
          updated_at?: string | null;
          updated_by?: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          organization_id?: string | null;
          calendar_id: string;
          employee_id?: string | null;
          department_id?: string | null;
          shift_type?: ShiftType;
          split_group_id?: string | null;
          external_shift_id?: string | null;
          title: string;
          notes?: string | null;
          start_time: string;
          end_time: string;
          break_minutes?: number;
          created_at?: string;
          updated_at?: string | null;
          updated_by?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          organization_id?: string | null;
          calendar_id?: string;
          employee_id?: string | null;
          department_id?: string | null;
          shift_type?: ShiftType;
          split_group_id?: string | null;
          external_shift_id?: string | null;
          title?: string;
          notes?: string | null;
          start_time?: string;
          end_time?: string;
          break_minutes?: number;
          created_at?: string;
          updated_at?: string | null;
          updated_by?: string | null;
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
          employee_id?: string | null;
          event_id: string | null;
          entry_date: string;
          entry_type: OvertimeEntryType;
          compensation_mode?: OvertimeCompensationMode;
          minutes: number;
          multiplier?: number;
          notes: string | null;
          status?: OvertimeStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
          void_reason?: string | null;
          payroll_verified?: boolean;
          payroll_verified_at?: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          organization_id?: string | null;
          employee_id?: string | null;
          event_id?: string | null;
          entry_date: string;
          entry_type: OvertimeEntryType;
          compensation_mode?: OvertimeCompensationMode;
          minutes: number;
          multiplier?: number;
          notes?: string | null;
          status?: OvertimeStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
          void_reason?: string | null;
          payroll_verified?: boolean;
          payroll_verified_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          organization_id?: string | null;
          employee_id?: string | null;
          event_id?: string | null;
          entry_date?: string;
          entry_type?: OvertimeEntryType;
          compensation_mode?: OvertimeCompensationMode;
          minutes?: number;
          multiplier?: number;
          notes?: string | null;
          status?: OvertimeStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
          void_reason?: string | null;
          payroll_verified?: boolean;
          payroll_verified_at?: string | null;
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
      organization_integrations: {
        Row: {
          id: string;
          organization_id: string;
          provider: 'square';
          merchant_id: string;
          location_ids: string[];
          access_token_enc: string;
          refresh_token_enc: string | null;
          token_expires_at: string | null;
          scopes: string[];
          webhook_subscription_id: string | null;
          connected_by: string | null;
          last_sync_at: string | null;
          last_error: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          provider: 'square';
          merchant_id: string;
          location_ids?: string[];
          access_token_enc: string;
          refresh_token_enc?: string | null;
          token_expires_at?: string | null;
          scopes?: string[];
          webhook_subscription_id?: string | null;
          connected_by?: string | null;
          last_sync_at?: string | null;
          last_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          provider?: 'square';
          merchant_id?: string;
          location_ids?: string[];
          access_token_enc?: string;
          refresh_token_enc?: string | null;
          token_expires_at?: string | null;
          scopes?: string[];
          webhook_subscription_id?: string | null;
          connected_by?: string | null;
          last_sync_at?: string | null;
          last_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'organization_integrations_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      square_webhook_events: {
        Row: {
          event_id: string;
          merchant_id: string;
          event_type: string;
          status: 'processing' | 'processed' | 'failed' | 'ignored';
          payload_hash: string;
          error_message: string | null;
          received_at: string;
          processed_at: string | null;
        };
        Insert: {
          event_id: string;
          merchant_id: string;
          event_type: string;
          status?: 'processing' | 'processed' | 'failed' | 'ignored';
          payload_hash: string;
          error_message?: string | null;
          received_at?: string;
          processed_at?: string | null;
        };
        Update: {
          event_id?: string;
          merchant_id?: string;
          event_type?: string;
          status?: 'processing' | 'processed' | 'failed' | 'ignored';
          payload_hash?: string;
          error_message?: string | null;
          received_at?: string;
          processed_at?: string | null;
        };
        Relationships: [];
      };
      time_clock_entries: {
        Row: {
          id: string;
          organization_id: string | null;
          user_id: string | null;
          employee_id: string | null;
          shift_id: string | null;
          clock_in: string;
          clock_out: string | null;
          planned_start: string | null;
          planned_end: string | null;
          worked_minutes: number | null;
          overtime_generated_minutes: number;
          generated_overtime_id: string | null;
          status: TimeClockStatus;
          notes: string | null;
          external_provider?: 'square' | null;
          external_id?: string | null;
          external_synced_at?: string | null;
          voided_at?: string | null;
          break_started_at?: string | null;
          break_minutes_accumulated?: number;
          adjusted_at?: string | null;
          adjusted_by?: string | null;
          adjustment_reason?: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id?: string | null;
          user_id?: string | null;
          employee_id?: string | null;
          shift_id?: string | null;
          clock_in?: string;
          clock_out?: string | null;
          planned_start?: string | null;
          planned_end?: string | null;
          worked_minutes?: number | null;
          overtime_generated_minutes?: number;
          generated_overtime_id?: string | null;
          status?: TimeClockStatus;
          notes?: string | null;
          external_provider?: 'square' | null;
          external_id?: string | null;
          external_synced_at?: string | null;
          voided_at?: string | null;
          break_started_at?: string | null;
          break_minutes_accumulated?: number;
          adjusted_at?: string | null;
          adjusted_by?: string | null;
          adjustment_reason?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string | null;
          user_id?: string | null;
          employee_id?: string | null;
          shift_id?: string | null;
          clock_in?: string;
          clock_out?: string | null;
          planned_start?: string | null;
          planned_end?: string | null;
          worked_minutes?: number | null;
          overtime_generated_minutes?: number;
          generated_overtime_id?: string | null;
          status?: TimeClockStatus;
          notes?: string | null;
          external_provider?: 'square' | null;
          external_id?: string | null;
          external_synced_at?: string | null;
          voided_at?: string | null;
          break_started_at?: string | null;
          break_minutes_accumulated?: number;
          adjusted_at?: string | null;
          adjusted_by?: string | null;
          adjustment_reason?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'time_clock_entries_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'time_clock_entries_employee_id_fkey';
            columns: ['employee_id'];
            isOneToOne: false;
            referencedRelation: 'employees';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'time_clock_entries_shift_id_fkey';
            columns: ['shift_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'time_clock_entries_generated_overtime_id_fkey';
            columns: ['generated_overtime_id'];
            isOneToOne: false;
            referencedRelation: 'overtime_entries';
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
          days_of_week?: number[] | null;
          is_prn?: boolean;
          stock_remaining?: number | null;
          low_stock_threshold?: number | null;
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
          days_of_week?: number[] | null;
          is_prn?: boolean;
          stock_remaining?: number | null;
          low_stock_threshold?: number | null;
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
          days_of_week?: number[] | null;
          is_prn?: boolean;
          stock_remaining?: number | null;
          low_stock_threshold?: number | null;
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
      personal_notes: {
        Row: {
          id: string;
          user_id: string;
          note_date: string;
          category: PersonalNoteCategory;
          note_tag: PersonalNoteTag;
          title: string;
          content: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          note_date: string;
          category: PersonalNoteCategory;
          note_tag?: PersonalNoteTag;
          title: string;
          content?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          note_date?: string;
          category?: PersonalNoteCategory;
          note_tag?: PersonalNoteTag;
          title?: string;
          content?: string | null;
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
      shift_templates: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          start_time: string;
          end_time: string;
          color: string;
          sort_order: number;
          break_minutes?: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          start_time: string;
          end_time: string;
          color?: string;
          sort_order?: number;
          break_minutes?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          start_time?: string;
          end_time?: string;
          color?: string;
          sort_order?: number;
          break_minutes?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      shift_swap_requests: {
        Row: {
          id: string;
          organization_id: string;
          requester_user_id: string;
          requester_event_id: string;
          target_user_id: string;
          target_event_id: string | null;
          status: ShiftSwapStatus;
          note: string | null;
          peer_responded_at: string | null;
          manager_reviewed_by: string | null;
          manager_reviewed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          requester_user_id: string;
          requester_event_id: string;
          target_user_id: string;
          target_event_id?: string | null;
          status?: ShiftSwapStatus;
          note?: string | null;
          peer_responded_at?: string | null;
          manager_reviewed_by?: string | null;
          manager_reviewed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          requester_user_id?: string;
          requester_event_id?: string;
          target_user_id?: string;
          target_event_id?: string | null;
          status?: ShiftSwapStatus;
          note?: string | null;
          peer_responded_at?: string | null;
          manager_reviewed_by?: string | null;
          manager_reviewed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      organization_members: {
        Row: Database['public']['Tables']['memberships']['Row'];
        Relationships: Database['public']['Tables']['memberships']['Relationships'];
      };
    };
    Functions: {
      check_admin_rate_limit: {
        Args: {
          p_user_id: string;
          p_endpoint: string;
          p_max_requests?: number;
          p_window_seconds?: number;
        };
        Returns: boolean;
      };
      respond_shift_swap: {
        Args: { p_swap_id: string; p_accept: boolean };
        Returns: Database['public']['Tables']['shift_swap_requests']['Row'];
      };
      resolve_shift_swap_approval: {
        Args: { p_swap_id: string; p_approve: boolean };
        Returns: Database['public']['Tables']['shift_swap_requests']['Row'];
      };
      is_org_member: {
        Args: { org_id: string };
        Returns: boolean;
      };
      is_org_owner: {
        Args: { org_id: string };
        Returns: boolean;
      };
      is_org_advisor: {
        Args: { org_id: string };
        Returns: boolean;
      };
      is_org_manager: {
        Args: { org_id: string };
        Returns: boolean;
      };
      can_manage_department: {
        Args: { org_id: string; target_department_id: string | null };
        Returns: boolean;
      };
      can_manage_member_target: {
        Args: { org_id: string; target_user_id: string };
        Returns: boolean;
      };
      is_coworker_group: {
        Args: { org_id: string };
        Returns: boolean;
      };
      create_organization: {
        Args: { org_name: string; org_slug: string; org_mode?: OrganizationMode };
        Returns: Database['public']['Tables']['organizations']['Row'];
      };
      join_organization_by_code: {
        Args: { p_code: string };
        Returns: Database['public']['Tables']['organizations']['Row'];
      };
      redeem_organization_invitation: {
        Args: { p_code: string };
        Returns: Database['public']['Tables']['organizations']['Row'];
      };
      deactivate_organization_member: {
        Args: { p_membership_id: string; p_reason?: string | null };
        Returns: Database['public']['Tables']['memberships']['Row'];
      };
      void_overtime_entry: {
        Args: { p_entry_id: string; p_reason: string };
        Returns: Database['public']['Tables']['overtime_entries']['Row'];
      };
      clock_in_shift: {
        Args: {
          p_organization_id?: string | null;
          p_shift_id?: string | null;
          p_notes?: string | null;
          p_recorded_at?: string | null;
        };
        Returns: Database['public']['Tables']['time_clock_entries']['Row'];
      };
      clock_out_shift: {
        Args: {
          p_entry_id?: string | null;
          p_notes?: string | null;
          p_recorded_at?: string | null;
        };
        Returns: Database['public']['Tables']['time_clock_entries']['Row'];
      };
      start_time_clock_break: {
        Args: {
          p_entry_id?: string | null;
        };
        Returns: Database['public']['Tables']['time_clock_entries']['Row'];
      };
      end_time_clock_break: {
        Args: {
          p_entry_id?: string | null;
        };
        Returns: Database['public']['Tables']['time_clock_entries']['Row'];
      };
      adjust_forgotten_time_clock_entry: {
        Args: {
          p_entry_id: string;
          p_clock_out: string;
          p_reason: string;
          p_break_minutes?: number | null;
        };
        Returns: Database['public']['Tables']['time_clock_entries']['Row'];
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
