import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, payload: unknown) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return json(405, { error: 'Method not allowed.' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !serviceRoleKey) {
    return json(500, { error: 'Missing Supabase environment configuration.' });
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return json(401, { error: 'Missing authorization header.' });
  }

  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) {
    return json(401, { error: 'Missing bearer token.' });
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey);
  const {
    data: { user },
    error: callerError,
  } = await serviceClient.auth.getUser(jwt);

  if (callerError || !user) {
    return json(401, { error: 'Caller is not authenticated.' });
  }

  const existingAppMeta = (user.app_metadata ?? {}) as Record<string, unknown>;
  const { error: updateError } = await serviceClient.auth.admin.updateUserById(user.id, {
    app_metadata: {
      ...existingAppMeta,
      must_change_password: false,
      password_changed_at: new Date().toISOString(),
    },
  });

  if (updateError) {
    return json(500, { error: 'Unable to clear password-change requirement.' });
  }

  return json(200, { ok: true });
});
