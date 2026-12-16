import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type PortalName = 'team' | 'instructor' | 'director' | 'cast' | 'student' | 'crew' | 'hub';

const PORTAL_NAMES = new Set<PortalName>(['team', 'instructor', 'director', 'cast', 'student', 'crew', 'hub']);
const RESET_COOLDOWN_MS = 2 * 60 * 1000;
const PASSWORD_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';

const GENERIC_SUCCESS_MESSAGE =
  'If an active account exists for that email, a temporary password has been sent.';

const json = (status: number, payload: unknown) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });

const isValidEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

function generateTemporaryPassword(length = 14): string {
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += PASSWORD_CHARSET[bytes[i] % PASSWORD_CHARSET.length];
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return json(405, { error: 'Method not allowed.' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const gasUrl = Deno.env.get('GAS_PASSWORD_RESET_URL');
  const gasSecret = Deno.env.get('GAS_PASSWORD_RESET_SECRET');

  if (!supabaseUrl || !serviceRoleKey) {
    return json(500, { error: 'Missing Supabase environment configuration.' });
  }

  if (!gasUrl || !gasSecret) {
    return json(500, {
      error: 'Password reset email service is not configured yet (GAS_PASSWORD_RESET_URL / GAS_PASSWORD_RESET_SECRET).',
    });
  }

  let body: { email?: string; portalName?: string; portalUrl?: string };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'Invalid JSON payload.' });
  }

  const email = String(body.email || '').trim().toLowerCase();
  const portalName = String(body.portalName || '').trim().toLowerCase() as PortalName;
  const portalUrl = typeof body.portalUrl === 'string' && /^https?:\/\//i.test(body.portalUrl)
    ? body.portalUrl
    : '';

  if (!email || !isValidEmail(email)) {
    return json(400, { error: 'Enter a valid email address.' });
  }

  if (!PORTAL_NAMES.has(portalName)) {
    return json(400, { error: 'Invalid portalName.' });
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey);

  let accessQuery = serviceClient
    .from('portal_user_access')
    .select('auth_user_id, portal_name')
    .eq('is_active', true)
    .ilike('login_email', email)
    .not('auth_user_id', 'is', null);

  if (portalName === 'cast') {
    accessQuery = accessQuery.in('portal_name', ['cast', 'crew']);
  } else if (portalName !== 'hub') {
    accessQuery = accessQuery.eq('portal_name', portalName);
  }

  const { data: accessRows, error: accessError } = await accessQuery.limit(5);
  if (accessError) {
    return json(500, { error: 'Unable to verify portal access.' });
  }

  const authUserId = accessRows?.find((row) => row.auth_user_id)?.auth_user_id as string | undefined;
  if (!authUserId) {
    return json(200, { ok: true, message: GENERIC_SUCCESS_MESSAGE });
  }

  const { data: userLookup, error: userLookupError } = await serviceClient.auth.admin.getUserById(authUserId);
  if (userLookupError || !userLookup.user) {
    return json(200, { ok: true, message: GENERIC_SUCCESS_MESSAGE });
  }

  const existingAppMeta = (userLookup.user.app_metadata ?? {}) as Record<string, unknown>;
  const lastResetRaw = typeof existingAppMeta.last_temp_password_reset_at === 'string'
    ? Date.parse(existingAppMeta.last_temp_password_reset_at)
    : NaN;

  if (Number.isFinite(lastResetRaw) && Date.now() - lastResetRaw < RESET_COOLDOWN_MS) {
    return json(200, { ok: true, message: GENERIC_SUCCESS_MESSAGE });
  }

  const tempPassword = generateTemporaryPassword(14);
  const nowIso = new Date().toISOString();

  const { error: updateError } = await serviceClient.auth.admin.updateUserById(authUserId, {
    password: tempPassword,
    app_metadata: {
      ...existingAppMeta,
      must_change_password: true,
      last_temp_password_reset_at: nowIso,
    },
  });

  if (updateError) {
    return json(500, { error: 'Unable to set temporary password.' });
  }

  try {
    const gasResponse = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      body: JSON.stringify({
        action: 'send_temp_password',
        secret: gasSecret,
        toEmail: email,
        temporaryPassword: tempPassword,
        portalName,
        portalUrl,
      }),
    });

    if (!gasResponse.ok) {
      return json(502, { error: 'Unable to send temporary password email.' });
    }

    const gasText = await gasResponse.text();
    try {
      const parsed = JSON.parse(gasText) as { success?: boolean; error?: string };
      if (parsed && parsed.success === false) {
        return json(502, { error: parsed.error || 'Email script rejected the request.' });
      }
    } catch {
      // Non-JSON 200 response from Apps Script is treated as delivered.
    }
  } catch {
    return json(502, { error: 'Failed to reach email delivery service.' });
  }

  return json(200, { ok: true, message: GENERIC_SUCCESS_MESSAGE });
});
