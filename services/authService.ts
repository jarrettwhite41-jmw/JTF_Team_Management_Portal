import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { PortalAccessRole } from '../types';
import { supabase } from './supabaseClient';

interface PortalAccessRow {
  portal_role: PortalAccessRole;
  is_active: boolean;
  personnel_id?: number | null;
}

interface RoleLookupResult {
  success: boolean;
  role: PortalAccessRole | null;
  personnelId: number | null;
  error?: string;
}

class AuthService {
  async getCurrentUser() {
    const { data } = await supabase.auth.getUser();
    return data.user ?? null;
  }

  async signIn(email: string, password: string): Promise<{ success: boolean; error?: string }> {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { success: false, error: error.message };
    return { success: true };
  }

  async signOut() {
    await supabase.auth.signOut();
  }

  onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void) {
    return supabase.auth.onAuthStateChange(callback);
  }

  async getTeamPortalRole(authUserId: string, email?: string | null): Promise<RoleLookupResult> {
    const direct = await supabase
      .from('portal_user_access')
      .select('portal_role,is_active,personnel_id')
      .eq('portal_name', 'team')
      .eq('auth_user_id', authUserId)
      .maybeSingle<PortalAccessRow>();

    if (direct.error) {
      return { success: false, role: null, personnelId: null, error: direct.error.message };
    }

    if (direct.data?.is_active) {
      return {
        success: true,
        role: direct.data.portal_role,
        personnelId: direct.data.personnel_id ?? null,
      };
    }

    if (!email) {
      return { success: false, role: null, personnelId: null, error: 'No active Team portal access found.' };
    }

    const linkResult = await supabase
      .rpc('link_portal_user_access', { p_portal_name: 'team' })
      .maybeSingle<PortalAccessRow>();

    if (linkResult.error || !linkResult.data?.is_active) {
      return {
        success: false,
        role: null,
        personnelId: null,
        error: linkResult.error?.message || 'No active Team portal access found.',
      };
    }

    return {
      success: true,
      role: linkResult.data.portal_role,
      personnelId: linkResult.data.personnel_id ?? null,
    };
  }
}

export const authService = new AuthService();
