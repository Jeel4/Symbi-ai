// =============================================================================
// Sidebar.jsx — Shared sidebar
// Used by every signed-in page. Shows navigation, the user's past sessions
// (a history list, like a chat app's), and the account row.
// =============================================================================
import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import Logo from './Logo';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000';

const NAV_ITEMS = [
  { label: 'Ask a question', icon: '◈', path: '/hint' },
  { label: 'My stats',       icon: '◻', path: '/metrics' },
  { label: 'Usage',          icon: '◔', path: '/usage' },
  { label: 'Profile',        icon: '○', path: '/profile' },
];

// Props:
//   user, setUser       — auth
//   history             — { version, activeSessionId, openSession, newQuestion }
//                         from App.jsx. `version` changes whenever a hint is
//                         saved, which reloads the list.
export default function Sidebar({ user, setUser, history }) {
  const [sessions, setSessions] = useState([]);
  const navigate = useNavigate();
  const location = useLocation();
  const version  = history?.version;

  useEffect(() => {
    if (!user?.token) return;
    let cancelled = false;
    fetch(`${API_URL}/api/sessions`, { headers: { 'Authorization': `Bearer ${user.token}` } })
      .then(r => (r.ok ? r.json() : null))
      .then(data => { if (!cancelled && data?.sessions) setSessions(data.sessions); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [user?.token, version]);

  const hoverOn  = e => { e.currentTarget.style.background = 'var(--bg-elevated)'; e.currentTarget.style.color = 'var(--text-primary)'; };
  const hoverOff = e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-secondary)'; };

  return (
    <aside className="shared-sidebar" style={{
      width: 240, flexShrink: 0,
      borderRight: '1px solid var(--border-subtle)',
      display: 'flex', flexDirection: 'column',
      background: 'var(--bg-base)', height: '100vh',
    }}>
      <style>{`@media (max-width: 768px) { .shared-sidebar { display: none !important; } }`}</style>

      {/* Logo */}
      <div style={{ padding: '20px 20px 16px', borderBottom: '1px solid var(--border-subtle)' }}>
        <Logo size="md" />
      </div>

      {/* Nav */}
      <nav style={{ padding: '12px 10px 4px' }}>
        {NAV_ITEMS.map(item => {
          const active = location.pathname === item.path;
          return (
            <div key={item.path} onClick={() => navigate(item.path)}
              style={{
                display: 'flex', alignItems: 'center', gap: 9,
                padding: '7px 10px', borderRadius: 'var(--radius-sm)',
                fontSize: 13, marginBottom: 2, cursor: 'pointer',
                transition: 'all var(--transition-fast)',
                color:      active ? 'var(--accent)'       : 'var(--text-secondary)',
                background: active ? 'var(--accent-muted)' : 'transparent',
                border:     active ? '1px solid rgba(232,197,71,0.15)' : '1px solid transparent',
              }}
              onMouseEnter={e => { if (!active) hoverOn(e); }}
              onMouseLeave={e => { if (!active) hoverOff(e); }}
            >
              <span style={{ width: 18, textAlign: 'center', fontSize: 14 }}>{item.icon}</span>
              {item.label}
            </div>
          );
        })}
      </nav>

      {/* History: past sessions, newest first */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 12px 6px 20px' }}>
          <p style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--text-tertiary)', margin: 0 }}>
            History
          </p>
          <button className="s-btn-ghost" style={{ padding: '2px 8px', fontSize: 11 }}
            onClick={() => history?.newQuestion?.(navigate)}>
            + New
          </button>
        </div>
        <div style={{ overflowY: 'auto', flex: 1, padding: '0 10px 8px' }}>
          {sessions.length === 0 && (
            <p style={{ fontSize: 12, color: 'var(--text-tertiary)', padding: '6px 10px', lineHeight: 1.5 }}>
              Your past questions will appear here.
            </p>
          )}
          {sessions.map(s => {
            const active = s.session_id === history?.activeSessionId && location.pathname === '/hint';
            return (
              <div key={s.session_id}
                onClick={() => history?.openSession?.(s.session_id, navigate)}
                title={s.question}
                style={{
                  padding: '7px 10px', borderRadius: 'var(--radius-sm)',
                  cursor: 'pointer', marginBottom: 2,
                  transition: 'background var(--transition-fast)',
                  background: active ? 'var(--bg-elevated)' : 'transparent',
                }}
                onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-elevated)'; }}
                onMouseLeave={e => { e.currentTarget.style.background = active ? 'var(--bg-elevated)' : 'transparent'; }}
              >
                <p style={{
                  fontSize: 12, color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  lineHeight: 1.4, margin: 0,
                }}>{s.question}</p>
                <p style={{ fontSize: 10, color: 'var(--text-tertiary)', margin: '2px 0 0', fontFamily: 'var(--font-mono)' }}>
                  {Math.min(s.total_hints, 3)} hint{Math.min(s.total_hints, 3) !== 1 ? 's' : ''}{s.got_direct_answer ? ' · answered' : ''}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* User row + sign out */}
      <div style={{ padding: '12px 10px', borderTop: '1px solid var(--border-subtle)' }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 9,
          padding: '8px 10px', borderRadius: 'var(--radius-md)',
          background: 'var(--bg-elevated)', marginBottom: 8, cursor: 'pointer',
        }} onClick={() => navigate('/profile')}>
          <div style={{
            width: 26, height: 26, borderRadius: '50%',
            background: 'var(--accent-dim)', border: '1px solid rgba(232,197,71,0.3)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--accent)',
            flexShrink: 0, fontWeight: 500,
          }}>
            {user?.avatar
              ? <img src={user.avatar} alt="" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover', display: 'block' }} />
              : user?.username?.[0]?.toUpperCase()}
          </div>
          <span style={{ fontSize: 13, color: 'var(--text-primary)', fontWeight: 500, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {user?.username}
          </span>
        </div>
        <button className="s-btn-danger" style={{ width: '100%', justifyContent: 'center' }}
          onClick={() => { setUser(null); navigate('/'); }}>
          Sign out
        </button>
      </div>
    </aside>
  );
}
