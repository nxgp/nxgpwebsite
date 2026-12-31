
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "audit_log": {
                  Row: {
                    "action": string,"actor_id": string,"actor_type": string,"after": Json | null,"at": string,"auth_uid": string | null,"before": Json | null,"db_role": string,"id": string,"metadata": NonNullable<Json>,"org_id": string | null,"source": string,"subject_id": string | null,"subject_type": string | null,"tx_id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id": string,"actor_type": string,"after"?: Json | null,"at"?: string,"auth_uid"?: string | null,"before"?: Json | null,"db_role": string,"id"?: string,"metadata"?: NonNullable<Json>,"org_id"?: string | null,"source": string,"subject_id"?: string | null,"subject_type"?: string | null,"tx_id"?: number
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string,"actor_type"?: string,"after"?: Json | null,"at"?: string,"auth_uid"?: string | null,"before"?: Json | null,"db_role"?: string,"id"?: string,"metadata"?: NonNullable<Json>,"org_id"?: string | null,"source"?: string,"subject_id"?: string | null,"subject_type"?: string | null,"tx_id"?: number
                  }
                  Relationships: [
                    
                  ]
                },"domain_events": {
                  Row: {
                    "actor_id": string,"actor_type": string,"attempts": number,"available_at": string,"id": string,"last_attempt_at": string | null,"last_error": string | null,"occurred_at": string,"org_id": string | null,"payload": NonNullable<Json>,"published_at": string | null,"status": Database["public"]['Enums']["event_status"],"subject_id": string,"subject_type": string,"tx_id": number,"type": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"actor_type": string,"attempts"?: number,"available_at"?: string,"id"?: string,"last_attempt_at"?: string | null,"last_error"?: string | null,"occurred_at"?: string,"org_id"?: string | null,"payload"?: NonNullable<Json>,"published_at"?: string | null,"status"?: Database["public"]['Enums']["event_status"],"subject_id": string,"subject_type": string,"tx_id"?: number,"type": string,"version"?: number
                  }
                  Update: {
                    "actor_id"?: string,"actor_type"?: string,"attempts"?: number,"available_at"?: string,"id"?: string,"last_attempt_at"?: string | null,"last_error"?: string | null,"occurred_at"?: string,"org_id"?: string | null,"payload"?: NonNullable<Json>,"published_at"?: string | null,"status"?: Database["public"]['Enums']["event_status"],"subject_id"?: string,"subject_type"?: string,"tx_id"?: number,"type"?: string,"version"?: number
                  }
                  Relationships: [
                    
                  ]
                },"memberships": {
                  Row: {
                    "created_at": string,"id": string,"org_id": string,"role": Database["public"]['Enums']["membership_role"],"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"org_id": string,"role": Database["public"]['Enums']["membership_role"],"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"org_id"?: string,"role"?: Database["public"]['Enums']["membership_role"],"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "memberships_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memberships_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"organizations": {
                  Row: {
                    "created_at": string,"id": string,"kind": Database["public"]['Enums']["org_kind"],"name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"kind": Database["public"]['Enums']["org_kind"],"name": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["org_kind"],"name"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_account_types": {
                  Row: {
                    "account_type": Database["public"]['Enums']["account_type"],"created_at": string,"id": string,"source": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_type": Database["public"]['Enums']["account_type"],"created_at"?: string,"id"?: string,"source": string,"user_id": string
                  }
                  Update: {
                    "account_type"?: Database["public"]['Enums']["account_type"],"created_at"?: string,"id"?: string,"source"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_account_types_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"users": {
                  Row: {
                    "auth_user_id": string | null,"created_at": string,"email": string,"id": string,"name": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_user_id"?: string | null,"created_at"?: string,"email": string,"id"?: string,"name"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "auth_user_id"?: string | null,"created_at"?: string,"email"?: string,"id"?: string,"name"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "complete_sign_up":
{ Args: { "p_account_type": Database["public"]['Enums']["account_type"],"p_name"?: string }; Returns: {
              "auth_user_id": string | null,
"created_at": string,
"email": string,
"id": string,
"name": string | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "users"
        isOneToOne: true
        isSetofReturn: false
      } },
"create_organization":
{ Args: { "p_kind"?: Database["public"]['Enums']["org_kind"],"p_name": string }; Returns: {
              "created_at": string,
"id": string,
"kind": Database["public"]['Enums']["org_kind"],
"name": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "organizations"
        isOneToOne: true
        isSetofReturn: false
      } },
"job_claim":
{ Args: { "p_limit"?: number,"p_max_attempts"?: number,"p_visibility_seconds"?: number }; Returns: {
              "attempt": number,"completed_steps": Json,"crashed": boolean,"event": Json,"job_id": string,"msg_id": number,"payload": Json,"type": string
            }[]
                           },
"job_complete_step":
{ Args: { "p_job_id": string,"p_output"?: Json,"p_step": string }; Returns: undefined
                           },
"job_enqueue":
{ Args: { "p_delay_seconds"?: number,"p_payload"?: Json,"p_type": string }; Returns: string
                           },
"job_fail":
{ Args: { "p_error": string,"p_give_up"?: boolean,"p_msg_id": number,"p_reason"?: string,"p_retry_in_seconds": number }; Returns: string
                           },
"job_relay_outbox":
{ Args: { "p_limit"?: number }; Returns: number
                           },
"job_succeed":
{ Args: { "p_msg_id": number }; Returns: undefined
                           },
"rename_organization":
{ Args: { "p_name": string,"p_org": string }; Returns: {
              "created_at": string,
"id": string,
"kind": Database["public"]['Enums']["org_kind"],
"name": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "organizations"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_my_name":
{ Args: { "p_name": string }; Returns: {
              "auth_user_id": string | null,
"created_at": string,
"email": string,
"id": string,
"name": string | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "users"
        isOneToOne: true
        isSetofReturn: false
      } },
"write_audit_entry":
{ Args: { "p_action": string,"p_actor_id"?: string,"p_actor_type"?: string,"p_metadata"?: Json,"p_org_id"?: string,"p_subject_id"?: string,"p_subject_type"?: string }; Returns: string
                           }
          }
          Enums: {
            "account_type": "developer"|"client"|"publisher"|"staff","event_status": "pending"|"processing"|"published"|"dead","membership_role": "owner"|"approver"|"member"|"finance","org_kind": "buyer"|"publisher"|"studio"|"nxgp"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "account_type": ["developer", "client", "publisher", "staff"],"event_status": ["pending", "processing", "published", "dead"],"membership_role": ["owner", "approver", "member", "finance"],"org_kind": ["buyer", "publisher", "studio", "nxgp"]
          }
        }
} as const
