import { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Report = { report_id: string; target_type: 'knowledge_post' | 'community_question' | 'community_answer'; target_id: string; reason: string; created_at: string; content_title: string | null; content_body: string | null; content_status: string | null };
type Audit = { id: string; target_type: string; target_id: string; action: string; note: string | null; created_at: string };
type Pending = { target_type: 'question' | 'answer'; target_id: string; title: string; content: string; created_at: string };

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') return error.message;
  return 'Request failed.';
}

export function CommunityReports({ client }: { client: SupabaseClient }) {
  const [reports, setReports] = useState<Report[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    const [reportResult, auditResult, pendingResult] = await Promise.allSettled([
      client.rpc('admin_list_content_reports'),
      client.rpc('admin_list_community_moderation_audit'),
      client.rpc('admin_list_community_pending'),
    ]);
    const failures: string[] = [];

    if (reportResult.status === 'fulfilled' && !reportResult.value.error) setReports((reportResult.value.data ?? []) as Report[]);
    else failures.push(`Reports: ${errorMessage(reportResult.status === 'rejected' ? reportResult.reason : reportResult.value.error)}`);

    if (auditResult.status === 'fulfilled' && !auditResult.value.error) setAudit((auditResult.value.data ?? []) as Audit[]);
    else failures.push(`Moderation audit: ${errorMessage(auditResult.status === 'rejected' ? auditResult.reason : auditResult.value.error)}`);

    if (pendingResult.status === 'fulfilled' && !pendingResult.value.error) setPending((pendingResult.value.data ?? []) as Pending[]);
    else failures.push(`Pending submissions: ${errorMessage(pendingResult.status === 'rejected' ? pendingResult.reason : pendingResult.value.error)}`);

    if (failures.length > 0) setMessage(failures.join(' · '));
  }, [client]);

  useEffect(() => { void load(); }, [load]);

  const moderate = async (row: Pending, action: 'approve' | 'reject') => {
    setBusy(row.target_id);
    setMessage('');
    const { error } = await client.rpc('admin_moderate_community', {
      p_target_type: row.target_type,
      p_target_id: row.target_id,
      p_action: action,
      p_note: null,
    });
    if (error) setMessage(error.message);
    else { setMessage(`Community ${row.target_type} ${action === 'approve' ? 'approved' : 'rejected'}.`); await load(); }
    setBusy('');
  };

  const resolve = async (row: Report, action: string) => {
    setBusy(row.report_id);
    setMessage('');
    const { error } = await client.rpc('admin_resolve_content_report', { p_report_id: row.report_id, p_action: action, p_note: null });
    if (error) setMessage(error.message);
    else { setMessage('Report reviewed.'); await load(); }
    setBusy('');
  };

  return <div className="wrap">
    <div className="welcome"><div><small>COMMUNITY CARE</small><h1>Community moderation</h1><p>New questions and answers stay private until an administrator approves them.</p></div></div>
    {message && <p className="notice">{message}</p>}
    <section className="queue">
      <div className="queuehead"><div><small>PENDING COMMUNITY SUBMISSIONS</small><h2>{pending.length} to review</h2></div><button className="change" onClick={() => void load()}>Refresh</button></div>
      {pending.map(row => <article className="submission" key={`${row.target_type}-${row.target_id}`}>
        <div className="subheading"><span className="pill">{row.target_type}</span><span className="date">{new Date(row.created_at).toLocaleString()}</span></div>
        <h3>{row.title}</h3><p>{row.content}</p>
        <div className="review"><button disabled={Boolean(busy)} className="approve" onClick={() => void moderate(row, 'approve')}>Approve and publish</button><button disabled={Boolean(busy)} className="reject" onClick={() => void moderate(row, 'reject')}>Reject</button></div>
      </article>)}
      {pending.length === 0 && <p>No pending Community submissions.</p>}
    </section>
    <section className="queue">
      <div className="queuehead"><div><small>OPEN REPORTS</small><h2>{reports.length} to review</h2></div></div>
      {reports.map(row => <article className="submission" key={row.report_id}>
        <div className="subheading"><span className="pill">{row.target_type.replaceAll('_', ' ')}</span><span className="date">{new Date(row.created_at).toLocaleString()}</span></div>
        <h3>{row.content_title ?? 'Content unavailable'}</h3><p>{row.content_body ?? 'The reported content is no longer available.'}</p>
        <div className="byline">Status: {row.content_status ?? 'deleted'} · Reason: {row.reason}</div>
        <div className="review"><button disabled={Boolean(busy)} className="change" onClick={() => void resolve(row, 'dismiss_report')}>Dismiss report</button>
          {row.target_type === 'community_question' && <button disabled={Boolean(busy)} className="reject" onClick={() => void resolve(row, 'hide_question')}>Hide question</button>}
          {row.target_type === 'community_answer' && <button disabled={Boolean(busy)} className="reject" onClick={() => void resolve(row, 'hide_answer')}>Hide answer</button>}
          {row.target_type === 'knowledge_post' && row.content_status === 'approved' && <button disabled={Boolean(busy)} className="reject" onClick={() => void resolve(row, 'hide_post')}>Remove from public feed</button>}
        </div>
      </article>)}
      {reports.length === 0 && <p>No open reports.</p>}
    </section>
    <section className="queue"><div className="queuehead"><div><small>MODERATION HISTORY</small><h2>Recent actions</h2></div></div>
      {audit.slice(0, 50).map(item => <article className="submission" key={item.id}><div className="subheading"><span className="pill">{item.action.replaceAll('_', ' ')}</span><span className="date">{new Date(item.created_at).toLocaleString()}</span></div><div className="byline">{item.target_type.replaceAll('_', ' ')} · {item.target_id}</div>{item.note && <p>{item.note}</p>}</article>)}
      {audit.length === 0 && <p>No moderation actions recorded.</p>}
    </section>
  </div>;
}
