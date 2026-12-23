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

  async signInWithGoogle(): Promise<{ success: boolean; error?: string }> {
    const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: redirectTo ? { redirectTo } : undefined,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  }

  async signOut() {
    await supabase.auth.signOut();
  }

  async updatePassword(newPassword: string): Promise<{ success: boolean; error?: string }> {
    const password = newPassword.trim();
    if (!password || password.length < 8) {
      return { success: false, error: 'Password must be at least 8 characters.' };
    }

    const { error } = await supabase.auth.updateUser({ password });
    if (error) return { success: false, error: error.message };

    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (accessToken) {
      await supabase.functions.invoke('complete-portal-password-change', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      await supabase.auth.refreshSession();
    }
    return { success: true };
  }

  async requestPasswordReset(email: string): Promise<{ success: boolean; error?: string }> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return { success: false, error: 'Enter your email address.' };

    const portalUrl = typeof window !== 'undefined' ? window.location.origin : undefined;
    const { data, error } = await supabase.functions.invoke('request-portal-password-reset', {
      body: { email: normalized, portalName: 'team', portalUrl },
    });
    if (error) return { success: false, error: error.message };
    if (data && typeof data === 'object' && 'error' in data && data.error) {
      return { success: false, error: String(data.error) };
    }
    return { success: true };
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

    const emailLookup = await supabase
      .from('portal_user_access')
      .select('portal_role,is_active,personnel_id')
      .eq('portal_name', 'team')
      .eq('login_email', email.trim().toLowerCase())
      .maybeSingle<PortalAccessRow>();

    if (emailLookup.error) {
      return { success: false, role: null, personnelId: null, error: emailLookup.error.message };
    }

    if (!emailLookup.data || !emailLookup.data.is_active) {
      return { success: false, role: null, personnelId: null, error: 'No active Team portal access found.' };
    }

    await supabase
      .from('portal_user_access')
      .update({ auth_user_id: authUserId })
      .eq('portal_name', 'team')
      .eq('login_email', email.trim().toLowerCase());

    return {
      success: true,
      role: emailLookup.data.portal_role,
      personnelId: emailLookup.data.personnel_id ?? null,
    };
  }
}

export const authService = new AuthService();
