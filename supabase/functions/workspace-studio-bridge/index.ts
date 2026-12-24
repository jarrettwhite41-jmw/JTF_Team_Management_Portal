import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-workspace-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type BridgeAction =
  | 'get_upcoming_shows_snapshot'
  | 'get_class_rosters_snapshot'
  | 'get_crm_pipeline_snapshot'
  | 'intake_student_lead'
  | 'intake_rental_lead';

const json = (status: number, payload: unknown) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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
  const workspaceSecret = Deno.env.get('WORKSPACE_STUDIO_SECRET');

  if (!supabaseUrl || !serviceRoleKey) {
    return json(500, { error: 'Missing Supabase server configuration.' });
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey);

  // Authenticate via either x-workspace-token (Apps Script / Workspace Studio) or Team admin/manager JWT
  const headerToken = (req.headers.get('x-workspace-token') || '').trim();
  const authHeader = req.headers.get('Authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();

  let source = 'workspace_studio';
  let actorEmail: string | null = null;

  if (workspaceSecret && headerToken && headerToken === workspaceSecret) {
    source = 'workspace_studio';
  } else if (jwt) {
    const { data: userData, error: userErr } = await serviceClient.auth.getUser(jwt);
    if (userErr || !userData.user) {
      return json(401, { error: 'Invalid or expired authorization token.' });
    }
    const { data: access } = await serviceClient
      .from('portal_user_access')
      .select('portal_role, is_active')
      .eq('portal_name', 'team')
      .eq('auth_user_id', userData.user.id)
      .maybeSingle();

    if (!access?.is_active || !['admin', 'manager'].includes(String(access.portal_role || ''))) {
      return json(403, { error: 'Only Team admins/managers or Workspace Studio tokens are authorized.' });
    }
    source = 'team_portal';
    actorEmail = userData.user.email ?? null;
  } else {
    return json(401, { error: 'Missing x-workspace-token or authorized Bearer token.' });
  }

  let body: { action?: BridgeAction; payload?: Record<string, unknown> };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'Invalid JSON payload.' });
  }

  const action = body.action;
  const payload = (body.payload && typeof body.payload === 'object' ? body.payload : {}) as Record<string, unknown>;

  const logAction = async (status: 'success' | 'error' | 'skipped', summary: string, metadata: Record<string, unknown> = {}) => {
    await serviceClient.from('agent_action_logs').insert({
      source,
      action: String(action || 'unknown'),
      status,
      actor_email: actorEmail,
      summary,
      metadata,
    });
  };

  try {
    if (action === 'get_upcoming_shows_snapshot') {
      const limit = Math.min(Math.max(Number(payload.limit) || 25, 1), 100);
      const today = todayIsoDate();

      const { data: shows, error: showsErr } = await serviceClient
        .from('show_information')
        .select('show_id, show_date, show_time, venue, status, program_category, director_id, guest_director_personnel_id, show_types(show_type_name)')
        .gte('show_date', today)
        .order('show_date', { ascending: true })
        .order('show_time', { ascending: true })
        .limit(limit);

      if (showsErr) throw showsErr;

      const showIds = (shows ?? []).map((s: any) => Number(s.show_id)).filter(Number.isFinite);
      const directorIds = Array.from(
        new Set((shows ?? []).map((s: any) => Number(s.director_id)).filter((id) => Number.isFinite(id) && id > 0))
      );
      const guestDirectorPersonnelIds = Array.from(
        new Set((shows ?? []).map((s: any) => Number(s.guest_director_personnel_id)).filter((id) => Number.isFinite(id) && id > 0))
      );

      const [perfRes, crewRes, setlistRes, directorsRes, guestPersonnelRes] = await Promise.all([
        showIds.length > 0
          ? serviceClient
              .from('show_performances')
              .select('show_id, personnel_id, personnel(first_name, last_name)')
              .in('show_id', showIds)
          : Promise.resolve({ data: [], error: null }),
        showIds.length > 0
          ? serviceClient
              .from('crew_duties')
              .select('show_id, personnel_id, personnel(first_name, last_name), crew_duty_types(duty_name)')
              .in('show_id', showIds)
          : Promise.resolve({ data: [], error: null }),
        showIds.length > 0
          ? serviceClient
              .from('show_game_notes')
              .select('show_id, visibility_scope')
              .in('show_id', showIds)
              .in('visibility_scope', ['setlist', 'setlist_draft'])
          : Promise.resolve({ data: [], error: null }),
        directorIds.length > 0
          ? serviceClient
              .from('directors')
              .select('director_id, personnel(first_name, last_name)')
              .in('director_id', directorIds)
          : Promise.resolve({ data: [], error: null }),
        guestDirectorPersonnelIds.length > 0
          ? serviceClient
              .from('personnel')
              .select('personnel_id, first_name, last_name')
              .in('personnel_id', guestDirectorPersonnelIds)
          : Promise.resolve({ data: [], error: null }),
      ]);

      const directorNameByDirectorId = new Map<number, string>();
      (directorsRes.data ?? []).forEach((r: any) => {
        const p = Array.isArray(r.personnel) ? r.personnel[0] : r.personnel;
        const name = p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() : '';
        if (name) directorNameByDirectorId.set(Number(r.director_id), name);
      });

      const guestNameByPersonnelId = new Map<number, string>();
      (guestPersonnelRes.data ?? []).forEach((p: any) => {
        const name = `${p.first_name || ''} ${p.last_name || ''}`.trim();
        if (name) guestNameByPersonnelId.set(Number(p.personnel_id), name);
      });

      const castNamesByShow = new Map<number, string[]>();
      (perfRes.data ?? []).forEach((r: any) => {
        const id = Number(r.show_id);
        const p = Array.isArray(r.personnel) ? r.personnel[0] : r.personnel;
        const name = p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() : '';
        if (!castNamesByShow.has(id)) castNamesByShow.set(id, []);
        if (name && !castNamesByShow.get(id)!.includes(name)) {
          castNamesByShow.get(id)!.push(name);
        }
      });

      const crewNamesByShow = new Map<number, string[]>();
      (crewRes.data ?? []).forEach((r: any) => {
        const id = Number(r.show_id);
        const p = Array.isArray(r.personnel) ? r.personnel[0] : r.personnel;
        const dt = Array.isArray(r.crew_duty_types) ? r.crew_duty_types[0] : r.crew_duty_types;
        const name = p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() : '';
        const duty = dt?.duty_name ? String(dt.duty_name).trim() : '';
        const label = name ? (duty ? `${name} (${duty})` : name) : '';
        if (!crewNamesByShow.has(id)) crewNamesByShow.set(id, []);
        if (label && !crewNamesByShow.get(id)!.includes(label)) {
          crewNamesByShow.get(id)!.push(label);
        }
      });

      const hasReleasedByShow = new Set<number>();
      const hasDraftByShow = new Set<number>();
      (setlistRes.data ?? []).forEach((r: any) => {
        const id = Number(r.show_id);
        if (r.visibility_scope === 'setlist') hasReleasedByShow.add(id);
        if (r.visibility_scope === 'setlist_draft') hasDraftByShow.add(id);
      });

      const rows = (shows ?? []).map((s: any) => {
        const id = Number(s.show_id);
        const typeObj = Array.isArray(s.show_types) ? s.show_types[0] : s.show_types;
        const setlistStatus = hasReleasedByShow.has(id)
          ? 'Released'
          : hasDraftByShow.has(id)
            ? 'Draft'
            : 'None';
        const castNames = (castNamesByShow.get(id) ?? []).sort((a, b) => a.localeCompare(b));
        const crewNames = (crewNamesByShow.get(id) ?? []).sort((a, b) => a.localeCompare(b));
        const directorName =
          (s.director_id ? directorNameByDirectorId.get(Number(s.director_id)) : null) ||
          (s.guest_director_personnel_id ? guestNameByPersonnelId.get(Number(s.guest_director_personnel_id)) : null) ||
          'Unassigned';
        return {
          show_id: id,
          show_date: s.show_date,
          show_time: s.show_time,
          venue: s.venue,
          show_type: typeObj?.show_type_name ?? null,
          status: s.status,
          program_category: s.program_category,
          director: directorName,
          cast_count: castNames.length,
          cast_names: castNames.join(', '),
          crew_count: crewNames.length,
          crew_names: crewNames.join(', '),
          setlist_status: setlistStatus,
        };
      });

      await logAction('success', `Returned ${rows.length} upcoming shows.`, { count: rows.length });
      return json(200, { ok: true, count: rows.length, rows });
    }

    if (action === 'get_class_rosters_snapshot') {
      const { data: offerings, error: offErr } = await serviceClient
        .from('class_offerings')
        .select('offering_id, start_date, end_date, status, max_students, class_levels(level_name), teachers(personnel_id, personnel(first_name, last_name)), rooms(room_name)')
        .in('status', ['Upcoming', 'Active', 'In Progress', 'Open'])
        .order('start_date', { ascending: true })
        .limit(50);

      if (offErr) throw offErr;

      const offeringIds = (offerings ?? []).map((o: any) => Number(o.offering_id)).filter(Number.isFinite);
      const { data: enrollments } = offeringIds.length > 0
        ? await serviceClient
            .from('student_enrollments')
            .select('offering_id, student_info(welcome_package_signed, personnel(first_name, last_name))')
            .in('offering_id', offeringIds)
        : { data: [] };

      const studentNamesByOff = new Map<number, string[]>();
      const pendingStudentNamesByOff = new Map<number, string[]>();
      const enrolledCountByOff = new Map<number, number>();
      const pendingPacketsByOff = new Map<number, number>();
      (enrollments ?? []).forEach((e: any) => {
        const oid = Number(e.offering_id);
        enrolledCountByOff.set(oid, (enrolledCountByOff.get(oid) ?? 0) + 1);
        const sInfo = Array.isArray(e.student_info) ? e.student_info[0] : e.student_info;
        const p = sInfo
          ? (Array.isArray(sInfo.personnel) ? sInfo.personnel[0] : sInfo.personnel)
          : null;
        const name = p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() : '';
        if (!studentNamesByOff.has(oid)) studentNamesByOff.set(oid, []);
        if (name && !studentNamesByOff.get(oid)!.includes(name)) {
          studentNamesByOff.get(oid)!.push(name);
        }
        if (!sInfo?.welcome_package_signed) {
          pendingPacketsByOff.set(oid, (pendingPacketsByOff.get(oid) ?? 0) + 1);
          if (!pendingStudentNamesByOff.has(oid)) pendingStudentNamesByOff.set(oid, []);
          if (name && !pendingStudentNamesByOff.get(oid)!.includes(name)) {
            pendingStudentNamesByOff.get(oid)!.push(name);
          }
        }
      });

      const rows = (offerings ?? []).map((o: any) => {
        const oid = Number(o.offering_id);
        const lvl = Array.isArray(o.class_levels) ? o.class_levels[0] : o.class_levels;
        const teacherObj = Array.isArray(o.teachers) ? o.teachers[0] : o.teachers;
        const inst = teacherObj
          ? (Array.isArray(teacherObj.personnel) ? teacherObj.personnel[0] : teacherObj.personnel)
          : null;
        const roomObj = Array.isArray(o.rooms) ? o.rooms[0] : o.rooms;
        const instructor = inst ? `${inst.first_name || ''} ${inst.last_name || ''}`.trim() : 'TBD';
        const studentNames = (studentNamesByOff.get(oid) ?? []).sort((a, b) => a.localeCompare(b));
        const pendingNames = (pendingStudentNamesByOff.get(oid) ?? []).sort((a, b) => a.localeCompare(b));
        return {
          offering_id: oid,
          level_name: lvl?.level_name ?? `Offering #${oid}`,
          instructor,
          start_date: o.start_date,
          end_date: o.end_date,
          meeting_days: '',
          meeting_time: '',
          room: roomObj?.room_name ?? '',
          status: o.status,
          enrolled_count: enrolledCountByOff.get(oid) ?? 0,
          max_students: o.max_students,
          student_names: studentNames.join(', '),
          pending_welcome_packets: pendingPacketsByOff.get(oid) ?? 0,
          pending_packet_students: pendingNames.join(', '),
        };
      });

      await logAction('success', `Returned ${rows.length} class offerings.`, { count: rows.length });
      return json(200, { ok: true, count: rows.length, rows });
    }

    if (action === 'get_crm_pipeline_snapshot') {
      const [rentalsRes, leadsRes] = await Promise.all([
        serviceClient
          .from('venue_rentals')
          .select('rental_id, organization_name, contact_name, contact_email, event_type, preferred_date, status, quoted_fee, agreed_fee, next_action, follow_up_date, lead_owner')
          .not('status', 'in', '("Completed","Cancelled","Lost")')
          .order('follow_up_date', { ascending: true })
          .limit(50),
        serviceClient
          .from('student_interest_leads')
          .select('lead_id, student_name, email, phone, target_cycle, status, follow_up_date, lead_source, lead_owner')
          .not('status', 'in', '("Enrolled","Closed","Lost")')
          .order('follow_up_date', { ascending: true })
          .limit(50),
      ]);

      if (rentalsRes.error) throw rentalsRes.error;
      if (leadsRes.error) throw leadsRes.error;

      await logAction('success', 'Returned CRM pipeline snapshot.', {
        rentals: rentalsRes.data?.length ?? 0,
        student_leads: leadsRes.data?.length ?? 0,
      });

      return json(200, {
        ok: true,
        rentals: rentalsRes.data ?? [],
        student_leads: leadsRes.data ?? [],
      });
    }

    if (action === 'intake_student_lead') {
      const studentName = String(payload.studentName || '').trim();
      const email = String(payload.email || '').trim().toLowerCase();
      if (!studentName) {
        return json(400, { error: 'studentName is required.' });
      }

      if (email) {
        const { data: existing } = await serviceClient
          .from('student_interest_leads')
          .select('lead_id, status')
          .ilike('email', email)
          .limit(1)
          .maybeSingle();

        if (existing) {
          await logAction('skipped', `Duplicate student lead skipped for ${email}.`, { existing_lead_id: existing.lead_id });
          return json(200, { ok: true, skipped: true, reason: 'Lead already exists.', lead_id: existing.lead_id });
        }
      }

      const { data: inserted, error: insErr } = await serviceClient
        .from('student_interest_leads')
        .insert({
          student_name: studentName,
          email: email || null,
          phone: payload.phone ? String(payload.phone).trim() : null,
          target_cycle: payload.targetCycle ? String(payload.targetCycle).trim() : null,
          preferred_days: payload.preferredDays ? String(payload.preferredDays).trim() : null,
          preferred_time: payload.preferredTime ? String(payload.preferredTime).trim() : null,
          notes: payload.notes ? String(payload.notes).trim() : null,
          lead_source: payload.leadSource ? String(payload.leadSource).trim() : 'Workspace Studio',
          status: 'New',
        })
        .select('lead_id')
        .single();

      if (insErr) throw insErr;

      await logAction('success', `Created student lead #${inserted.lead_id} (${studentName}).`, { lead_id: inserted.lead_id });
      return json(200, { ok: true, lead_id: inserted.lead_id });
    }

    if (action === 'intake_rental_lead') {
      const contactName = String(payload.contactName || '').trim();
      const contactEmail = String(payload.contactEmail || '').trim().toLowerCase();
      const eventType = String(payload.eventType || 'Private Event').trim();
      if (!contactName || !contactEmail) {
        return json(400, { error: 'contactName and contactEmail are required.' });
      }

      const nowIso = new Date().toISOString();
      const { data: inserted, error: insErr } = await serviceClient
        .from('venue_rentals')
        .insert({
          organization_name: payload.organizationName ? String(payload.organizationName).trim() : null,
          contact_name: contactName,
          contact_email: contactEmail,
          contact_phone: payload.contactPhone ? String(payload.contactPhone).trim() : null,
          event_type: eventType,
          preferred_date: payload.preferredDate ? String(payload.preferredDate).trim() : null,
          guest_count: payload.guestCount ? Number(payload.guestCount) : null,
          notes: payload.notes ? String(payload.notes).trim() : null,
          lead_source: payload.leadSource ? String(payload.leadSource).trim() : 'Workspace Studio',
          event_start: nowIso,
          event_end: nowIso,
          rental_rate: 0,
          deposit_amount: 0,
          deposit_paid: false,
          insurance_cert_on_file: false,
          status: 'Inquiry',
          created_at: nowIso,
          updated_at: nowIso,
        })
        .select('rental_id')
        .single();

      if (insErr) throw insErr;

      await logAction('success', `Created rental inquiry #${inserted.rental_id} (${contactName}).`, { rental_id: inserted.rental_id });
      return json(200, { ok: true, rental_id: inserted.rental_id });
    }

    await logAction('error', `Unsupported action: ${String(action)}`);
    return json(400, { error: 'Unsupported action.' });
  } catch (err: any) {
    const message = err?.message || 'Workspace Studio bridge error.';
    await logAction('error', message);
    return json(500, { error: message });
  }
});
