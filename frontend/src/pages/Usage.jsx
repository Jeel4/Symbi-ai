// =============================================================================
// Usage.jsx — What the user has used and has left
// =============================================================================
// Shows: free sessions used today, extra sessions from an admin, tokens used
// per session, and a form to ask the admins for more.
// Admins (emails in the backend's ADMIN_EMAILS setting) also see the open
// requests and every user's usage, and can grant extra sessions.
import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import '../design-system.css';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000';

function Spinner() {
  return <span style={{ display:'inline-block',width:14,height:14,border:'2px solid rgba(255,255,255,0.2)',borderTopColor:'var(--accent)',borderRadius:'50%',animation:'spin 0.7s linear infinite' }} />;
}

// "5h 12m", "42m", "under a minute"
function formatWait(seconds) {
  if (seconds < 60) return 'under a minute';
  const h = Math.floor(seconds / 3600);
  const m = Math.ceil((seconds % 3600) / 60);
  if (h === 0) return `${m}m`;
  return m === 60 ? `${h + 1}h` : `${h}h ${m}m`;
}

function formatDate(ts) {
  return ts ? new Date(ts * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
}

// A horizontal bar: `used` out of `total`. Turns red when full.
function Bar({ used, total, label }) {
  const pct  = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const full = used >= total;
  return (
    <div role="progressbar" aria-valuenow={used} aria-valuemin={0} aria-valuemax={total} aria-label={label}
      style={{ height: 8, borderRadius: 99, background: 'var(--bg-elevated)', overflow: 'hidden' }}>
      <div style={{
        width: `${pct}%`, height: '100%', borderRadius: 99,
        background: full ? 'var(--error)' : 'var(--accent)',
        transition: 'width 0.4s ease',
      }} />
    </div>
  );
}

export default function Usage({ user, setUser, history }) {
  const [usage,     setUsage]     = useState(null);
  const [admin,     setAdmin]     = useState(null);
  const [loading,   setLoading]   = useState(true);
  const [msg,       setMsg]       = useState({ text: '', type: '' });
  const [reqText,   setReqText]   = useState('');
  const [sending,   setSending]   = useState(false);
  const [grantUser, setGrantUser] = useState('');
  const [grantNum,  setGrantNum]  = useState(2);
  const [busy,      setBusy]      = useState(false);
  const navigate = useNavigate();
  const token    = user?.token;

  const api = useCallback(async (path, options = {}) => {
    const res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    if (res.status === 401) { setUser(null); navigate('/'); return null; }
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  }, [token, setUser, navigate]);

  const load = useCallback(async () => {
    try {
      const u = await api('/api/usage');
      if (!u) return;
      if (!u.ok) { setMsg({ text: 'Failed to load usage', type: 'error' }); return; }
      setUsage(u.data);
      if (u.data.is_admin) {
        const a = await api('/api/admin/overview');
        if (a?.ok) setAdmin(a.data);
      }
    } catch (e) {
      setMsg({ text: 'Failed to load usage', type: 'error' });
    } finally { setLoading(false); }
  }, [api]);

  useEffect(() => {
    if (!token) { navigate('/'); return; }
    load();
  }, [token, load, navigate]);

  const sendRequest = async (e) => {
    e.preventDefault();
    if (!reqText.trim()) return;
    setSending(true); setMsg({ text: '', type: '' });
    try {
      const r = await api('/api/usage/request', { method: 'POST', body: JSON.stringify({ message: reqText.trim() }) });
      if (!r) return;
      if (r.ok) { setReqText(''); setMsg({ text: 'Request sent. An admin will review it.', type: 'success' }); await load(); }
      else setMsg({ text: r.data.error || 'Could not send the request.', type: 'error' });
    } finally { setSending(false); }
  };

  const grant = async (username, sessions, requestId) => {
    const n = Number(sessions);
    if (!username.trim() || !Number.isInteger(n) || n < 1) {
      setMsg({ text: 'Enter a username and a whole number of sessions.', type: 'error' }); return;
    }
    setBusy(true); setMsg({ text: '', type: '' });
    try {
      const r = await api('/api/admin/grant', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), sessions: n, ...(requestId ? { request_id: requestId } : {}) }),
      });
      if (!r) return;
      if (r.ok) { setGrantUser(''); setMsg({ text: `Granted ${n} session${n !== 1 ? 's' : ''} to ${r.data.username}.`, type: 'success' }); await load(); }
      else setMsg({ text: r.data.error || 'Could not grant sessions.', type: 'error' });
    } finally { setBusy(false); }
  };

  const dismiss = async (requestId) => {
    setBusy(true); setMsg({ text: '', type: '' });
    try {
      const r = await api(`/api/admin/requests/${requestId}/dismiss`, { method: 'POST' });
      if (!r) return;
      if (r.ok) { setMsg({ text: 'Request dismissed.', type: 'success' }); await load(); }
      else setMsg({ text: r.data.error || 'Could not dismiss the request.', type: 'error' });
    } finally { setBusy(false); }
  };

  const cap = usage?.session_token_cap || 0;

  return (
    <>
      <style>{`
        @keyframes spin { to { transform:rotate(360deg); } }
        .usage-shell { display:flex; height:100vh; overflow:hidden; position:relative; z-index:1; }
        .usage-main { flex:1; overflow-y:auto; padding:36px 40px; }
        @media(max-width:600px){ .usage-main { padding:20px 16px; } }
        .usage-inner { max-width:820px; }
        .u-card { background:var(--bg-surface); border:1px solid var(--border-subtle); border-radius:var(--radius-lg); padding:24px; margin-bottom:16px; }
        .u-title { font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:0.08em; color:var(--text-tertiary); margin-bottom:16px; }
        .u-big { font-family:var(--font-mono); font-size:22px; font-weight:500; color:var(--accent); }
        .u-text { font-size:13px; color:var(--text-secondary); line-height:1.7; }
        .u-muted { font-size:12px; color:var(--text-tertiary); }
        .u-row { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:8px; }
        .u-actions { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-top:12px; }
        .u-msg { border-radius:var(--radius-md); padding:10px 14px; font-size:13px; margin-bottom:16px; }
        .u-msg.success { background:var(--success-dim); border:1px solid rgba(61,214,140,0.2); color:var(--success); }
        .u-msg.error { background:var(--error-dim); border:1px solid rgba(248,113,113,0.2); color:var(--error); }
        .u-table { width:100%; border-collapse:collapse; font-size:12px; }
        .u-table th { text-align:left; font-weight:600; color:var(--text-tertiary); padding:6px 8px; border-bottom:1px solid var(--border-default); white-space:nowrap; }
        .u-table td { padding:7px 8px; border-bottom:1px solid var(--border-subtle); color:var(--text-secondary); vertical-align:top; }
        .u-table td.num, .u-table th.num { text-align:right; font-family:var(--font-mono); }
        .u-num-input { width:64px; }
        .u-topbar { display:none; gap:8px; margin-bottom:16px; }
        @media(max-width:768px){ .u-topbar { display:flex; } }
      `}</style>

      <div className="usage-shell">
        <Sidebar user={user} setUser={setUser} history={history} />

        <div className="usage-main">
          <div className="usage-inner">
            <div className="u-topbar">
              <button className="s-btn-ghost" style={{ padding:'5px 10px',fontSize:12 }} onClick={() => navigate('/hint')}>← Questions</button>
            </div>

            <h1 style={{ fontSize:20,fontWeight:600,color:'var(--text-primary)',letterSpacing:'-0.02em',marginBottom:4 }}>Usage</h1>
            <p style={{ fontSize:13,color:'var(--text-tertiary)',marginBottom:28 }}>Your free allowance and what you have used.</p>

            {msg.text && <div className={`u-msg ${msg.type}`}>{msg.text}</div>}

            {loading ? (
              <div style={{ display:'flex',alignItems:'center',gap:10,color:'var(--text-tertiary)',fontSize:13 }}><Spinner /> Loading…</div>
            ) : usage && (
              <>
                {/* Sessions */}
                <div className="u-card">
                  <p className="u-title">Sessions</p>
                  <div className="u-row">
                    <span className="u-text">Free sessions used in the last {usage.free_window_hours} hours</span>
                    <span className="u-big">{usage.free_used} / {usage.free_sessions}</span>
                  </div>
                  <Bar used={usage.free_used} total={usage.free_sessions} label="Free sessions used" />
                  <p className="u-muted" style={{ marginTop:10 }}>
                    {usage.free_left > 0
                      ? `${usage.free_left} free session${usage.free_left !== 1 ? 's' : ''} left. A session is one question with its hints and answer. Each one comes back ${usage.free_window_hours} hours after you start it.`
                      : `Your next free session is ready in ${formatWait(usage.next_free_in_seconds)}.`}
                  </p>
                  {usage.extra_sessions > 0 && (
                    <p className="u-text" style={{ marginTop:10 }}>
                      Plus <strong style={{ color:'var(--text-primary)' }}>{usage.extra_sessions}</strong> extra session{usage.extra_sessions !== 1 ? 's' : ''} granted by an admin.
                    </p>
                  )}
                  {usage.capacity?.known && usage.capacity.requests_left < 4 && (
                    <p className="u-text" style={{ marginTop:10,color:'var(--error)' }}>
                      The shared AI allowance is nearly used up right now, so new sessions are paused for everyone for a while.
                    </p>
                  )}
                </div>

                {/* Ask for more */}
                {usage.sessions_left === 0 && (
                  <div className="u-card">
                    <p className="u-title">Need more?</p>
                    {usage.open_request ? (
                      <p className="u-text">
                        Your request was sent on {formatDate(usage.open_request.created_at)}. An admin will review it.
                      </p>
                    ) : (
                      <form onSubmit={sendRequest}>
                        <p className="u-text" style={{ marginBottom:10 }}>
                          You have used your free sessions. Tell the admins why you need more, and they can grant extra sessions.
                        </p>
                        <textarea className="s-textarea" rows={3} maxLength={500} value={reqText}
                          onChange={e => setReqText(e.target.value)}
                          placeholder="For example: I'm preparing for an exam this week…" />
                        <div className="u-actions">
                          <button type="submit" className="s-btn-primary" style={{ padding:'7px 16px',fontSize:13 }}
                            disabled={sending || !reqText.trim()}>
                            {sending ? <Spinner /> : 'Send request'}
                          </button>
                          <span className="u-muted">{reqText.length}/500</span>
                        </div>
                      </form>
                    )}
                  </div>
                )}

                {/* Tokens per session */}
                <div className="u-card">
                  <p className="u-title">Tokens per session</p>
                  <p className="u-muted" style={{ marginBottom:14 }}>
                    Each session can use up to {cap.toLocaleString()} tokens, counting your question, your code and the replies.
                  </p>
                  {usage.recent_sessions.length === 0 && <p className="u-text">No sessions yet.</p>}
                  {usage.recent_sessions.map(s => (
                    <div key={s.session_id} style={{ marginBottom:14 }}>
                      <div className="u-row" style={{ marginBottom:6 }}>
                        <span className="u-text" style={{ overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',minWidth:0 }}>
                          {s.question}{s.source === 'granted' ? ' · extra' : ''}
                        </span>
                        <span className="u-muted" style={{ fontFamily:'var(--font-mono)',flexShrink:0 }}>
                          {s.tokens_used.toLocaleString()} / {cap.toLocaleString()}
                        </span>
                      </div>
                      <Bar used={s.tokens_used} total={cap} label={`Tokens used in: ${s.question}`} />
                    </div>
                  ))}
                </div>

                {/* Admin */}
                {usage.is_admin && admin && (
                  <>
                    <div className="u-card">
                      <p className="u-title">Admin · Requests for more sessions</p>
                      {admin.requests.length === 0 && <p className="u-text">No open requests.</p>}
                      {admin.requests.map(r => (
                        <div key={r.id} style={{ borderBottom:'1px solid var(--border-subtle)',padding:'10px 0' }}>
                          <p className="u-text">
                            <strong style={{ color:'var(--text-primary)' }}>{r.username}</strong>
                            <span className="u-muted"> · {r.email} · {formatDate(r.created_at)}</span>
                          </p>
                          <p className="u-text" style={{ whiteSpace:'pre-wrap',wordBreak:'break-word' }}>{r.message}</p>
                          <div className="u-actions">
                            <input className="s-input u-num-input" type="number" min={1} max={admin.max_grant}
                              defaultValue={2} id={`grant-${r.id}`} aria-label={`Sessions to grant to ${r.username}`} />
                            <button className="s-btn-primary" style={{ padding:'6px 14px',fontSize:13 }} disabled={busy}
                              onClick={() => grant(r.username, document.getElementById(`grant-${r.id}`).value, r.id)}>
                              Grant
                            </button>
                            <button className="s-btn-ghost" disabled={busy} onClick={() => dismiss(r.id)}>Dismiss</button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="u-card">
                      <p className="u-title">Admin · Grant sessions to a user</p>
                      <div className="u-actions" style={{ marginTop:0 }}>
                        <input className="s-input" style={{ maxWidth:220 }} value={grantUser}
                          onChange={e => setGrantUser(e.target.value)} placeholder="Username" aria-label="Username" />
                        <input className="s-input u-num-input" type="number" min={1} max={admin.max_grant} value={grantNum}
                          onChange={e => setGrantNum(e.target.value)} aria-label="Sessions to grant" />
                        <button className="s-btn-primary" style={{ padding:'6px 14px',fontSize:13 }}
                          disabled={busy || !grantUser.trim()} onClick={() => grant(grantUser, grantNum)}>
                          Grant
                        </button>
                      </div>
                      {admin.capacity?.known && (
                        <p className="u-muted" style={{ marginTop:12 }}>
                          Shared AI allowance right now: about {admin.capacity.requests_left} of {admin.capacity.requests_limit} requests left
                          (roughly {Math.floor(admin.capacity.requests_left / 4)} full sessions).
                        </p>
                      )}
                    </div>

                    <div className="u-card">
                      <p className="u-title">Admin · All users</p>
                      <div style={{ overflowX:'auto' }}>
                        <table className="u-table">
                          <thead>
                            <tr>
                              <th>User</th><th>Email</th>
                              <th className="num">Sessions</th><th className="num">Tokens</th>
                              <th className="num">Free left</th><th className="num">Extra</th>
                            </tr>
                          </thead>
                          <tbody>
                            {admin.users.map(u => (
                              <tr key={u.username}>
                                <td style={{ color:'var(--text-primary)' }}>{u.username}</td>
                                <td>{u.email}</td>
                                <td className="num">{u.total_sessions}</td>
                                <td className="num">{u.total_tokens.toLocaleString()}</td>
                                <td className="num">{u.free_left}</td>
                                <td className="num">{u.extra_sessions}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
