// =============================================================================
// Profile.jsx — User profile page
// =============================================================================
// Shows: avatar initial, username, email, bio, join date, total stats
// Actions: edit bio, change password
// Same sidebar layout as HintGenerator and MetricsDashboard
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import Logo from '../components/Logo';
import '../design-system.css';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000';

// Shrinks a chosen image to a 128x128 square (cropped from the centre) and
// returns it as a small JPEG data URL, so it can be stored with the profile.
function resizeImage(file, size = 128) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side   = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = size; canvas.height = size;
      canvas.getContext('2d').drawImage(
        img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size
      );
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable image')); };
    img.src = url;
  });
}

function Spinner() {
  return <span style={{ display:'inline-block',width:14,height:14,border:'2px solid rgba(255,255,255,0.2)',borderTopColor:'var(--accent)',borderRadius:'50%',animation:'spin 0.7s linear infinite' }} />;
}

export default function Profile({ user, setUser }) {
  const [profile,      setProfile]      = useState(null);
  const [loading,      setLoading]      = useState(true);
  const [editingBio,   setEditingBio]   = useState(false);
  const [bio,          setBio]          = useState('');
  const [savingBio,    setSavingBio]    = useState(false);
  const [pwSection,    setPwSection]    = useState(false);
  const [currentPw,    setCurrentPw]    = useState('');
  const [newPw,        setNewPw]        = useState('');
  const [confirmPw,    setConfirmPw]    = useState('');
  const [pwLoading,    setPwLoading]    = useState(false);
  const [msg,          setMsg]          = useState({ text:'', type:'' });
  const [savingAvatar, setSavingAvatar] = useState(false);
  const fileInputRef = useRef(null);
  // Delete account: 0 = idle, 1 = first confirmation, 2 = "are you sure?"
  const [deleteStep,   setDeleteStep]   = useState(0);
  const [deleting,     setDeleting]     = useState(false);
  const [deletePw,     setDeletePw]     = useState('');
  const [deleteError,  setDeleteError]  = useState('');
  const navigate = useNavigate();

  const headers = { 'Authorization': `Bearer ${user.token}`, 'Content-Type': 'application/json' };

  useEffect(() => {
    if (!user) { navigate('/'); return; }
    fetchProfile();
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchProfile = async () => {
    setLoading(true);
    try {
      const res  = await fetch(`${API_URL}/api/profile`, { headers });
      if (res.status === 401) { setUser(null); navigate('/'); return; }
      const data = await res.json();
      setProfile(data);
      setBio(data.bio || '');
    } catch (e) { setMsg({ text: 'Failed to load profile', type: 'error' }); }
    finally { setLoading(false); }
  };

  const saveBio = async () => {
    setSavingBio(true);
    try {
      const res = await fetch(`${API_URL}/api/profile`, {
        method: 'PATCH', headers,
        body: JSON.stringify({ bio }),
      });
      if (res.ok) {
        setProfile(p => ({ ...p, bio }));
        setEditingBio(false);
        setMsg({ text: 'Bio updated!', type: 'success' });
      }
    } finally { setSavingBio(false); }
  };

  // Saves a new picture (a data URL) or removes it (null).
  const saveAvatar = async (avatar) => {
    setSavingAvatar(true);
    setMsg({ text: '', type: '' });
    try {
      const res  = await fetch(`${API_URL}/api/profile`, {
        method: 'PATCH', headers,
        body: JSON.stringify({ avatar_url: avatar }),
      });
      if (res.status === 401) { setUser(null); navigate('/'); return; }
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setProfile(p => ({ ...p, avatar_url: avatar }));
        setUser({ ...user, avatar });   // so the sidebars show it too
        setMsg({ text: avatar ? 'Profile picture updated!' : 'Profile picture removed.', type: 'success' });
      } else {
        setMsg({ text: data.error || 'Could not save the picture.', type: 'error' });
      }
    } catch (e) {
      setMsg({ text: 'Could not save the picture.', type: 'error' });
    } finally { setSavingAvatar(false); }
  };

  const onPickAvatar = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';   // allow picking the same file again
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setMsg({ text: 'Choose a PNG, JPEG or WebP image.', type: 'error' }); return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setMsg({ text: 'That image is too large. Choose one under 10 MB.', type: 'error' }); return;
    }
    try {
      await saveAvatar(await resizeImage(file));
    } catch (err) {
      setMsg({ text: 'That file could not be read as an image.', type: 'error' });
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setMsg({ text: '', type: '' });
    if (newPw.length < 8) { setMsg({ text: 'New password must be at least 8 characters', type: 'error' }); return; }
    if (newPw !== confirmPw) { setMsg({ text: 'Passwords do not match', type: 'error' }); return; }
    setPwLoading(true);
    try {
      const res  = await fetch(`${API_URL}/api/profile/change-password`, {
        method: 'POST', headers,
        body: JSON.stringify({ current_password: currentPw, new_password: newPw }),
      });
      const data = await res.json();
      if (res.ok) {
        setMsg({ text: 'Password changed successfully!', type: 'success' });
        setCurrentPw(''); setNewPw(''); setConfirmPw('');
        setPwSection(false);
      } else {
        setMsg({ text: data.error, type: 'error' });
      }
    } finally { setPwLoading(false); }
  };

  const cancelDelete = () => { setDeleteStep(0); setDeletePw(''); setDeleteError(''); };

  const deleteAccount = async (e) => {
    e.preventDefault();
    if (!deletePw) { setDeleteError('Enter your password to confirm.'); return; }
    setDeleting(true);
    setDeleteError('');
    setMsg({ text: '', type: '' });
    try {
      const res = await fetch(`${API_URL}/api/profile`, {
        method: 'DELETE', headers,
        body: JSON.stringify({ password: deletePw }),
      });
      if (res.ok || res.status === 401 || res.status === 404) {
        // Account is gone (or the login is no longer valid): sign out.
        // Signing out makes the router redirect to the sign-in page on its
        // own, which drops any navigation state, so leave the message in
        // sessionStorage for the sign-in page to pick up.
        if (res.ok) {
          sessionStorage.setItem('symbi_notice', 'Your account and all its data were deleted.');
        }
        setUser(null);
        navigate('/');
        return;
      }
      // Wrong password or too many attempts: stay on this step and say why.
      const data = await res.json().catch(() => ({}));
      setDeleteError(data.error || 'Could not delete the account. Please try again.');
      setDeletePw('');
    } catch (err) {
      setDeleteError('Could not delete the account. Please try again.');
    } finally { setDeleting(false); }
  };

  const joinDate = profile?.created_at
    ? new Date(profile.created_at * 1000).toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' })
    : '—';

  return (
    <>
      <style>{`
        @keyframes spin { to { transform:rotate(360deg); } }
        .profile-shell { display:flex; height:100vh; overflow:hidden; position:relative; z-index:1; }
        .profile-sidebar { width:240px; flex-shrink:0; border-right:1px solid var(--border-subtle); display:flex; flex-direction:column; background:var(--bg-base); }
        @media(max-width:768px){ .profile-sidebar { display:none; } }
        .profile-main { flex:1; overflow-y:auto; padding:36px 40px; }
        @media(max-width:600px){ .profile-main { padding:20px 16px; } }
        .section-card { background:var(--bg-surface); border:1px solid var(--border-subtle); border-radius:var(--radius-lg); padding:24px; margin-bottom:16px; transition:border-color var(--transition-base); }
        .section-card:hover { border-color:var(--border-default); }
        .section-title { font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:0.08em; color:var(--text-tertiary); margin-bottom:16px; }
        .avatar-circle { width:64px; height:64px; border-radius:50%; background:var(--accent-dim); border:2px solid rgba(232,197,71,0.3); display:flex; align-items:center; justify-content:center; font-family:var(--font-mono); font-size:26px; color:var(--accent); font-weight:500; margin-bottom:16px; }
        .profile-name { font-size:22px; font-weight:600; color:var(--text-primary); letter-spacing:-0.02em; }
        .profile-email { font-size:13px; color:var(--text-tertiary); margin-top:2px; font-family:var(--font-mono); }
        .profile-join { font-size:12px; color:var(--text-tertiary); margin-top:8px; }
        .stat-row { display:grid; grid-template-columns:1fr 1fr; gap:12px; margin-top:16px; }
        .stat-box { background:var(--bg-elevated); border-radius:var(--radius-md); padding:14px 16px; }
        .stat-value { font-family:var(--font-mono); font-size:22px; font-weight:500; color:var(--accent); }
        .stat-label { font-size:12px; color:var(--text-tertiary); margin-top:2px; }
        .bio-text { font-size:14px; color:var(--text-secondary); line-height:1.7; }
        .bio-empty { font-size:13px; color:var(--text-tertiary); font-style:italic; }
        .inline-actions { display:flex; gap:8px; margin-top:12px; }
        .msg-bar { border-radius:var(--radius-md); padding:10px 14px; font-size:13px; margin-bottom:16px; animation:fadeIn 0.2s ease both; }
        .msg-success { background:var(--success-dim); border:1px solid rgba(61,214,140,0.2); color:var(--success); }
        .msg-error { background:var(--error-dim); border:1px solid rgba(248,113,113,0.2); color:var(--error); }
        .pw-field { margin-bottom:12px; }
        .pw-label { display:block; font-size:12px; font-weight:500; color:var(--text-secondary); margin-bottom:6px; text-transform:uppercase; letter-spacing:0.02em; }
      `}</style>

      <div className="profile-shell">
        {/* Sidebar */}
        <aside className="profile-sidebar">
          <div style={{ padding:'20px 20px 16px',borderBottom:'1px solid var(--border-subtle)' }}>
            <Logo size="md" />
          </div>
          <nav style={{ flex:1,padding:'12px 10px' }}>
            {[
              { label:'Ask a question', icon:'◈', path:'/hint' },
              { label:'My stats',       icon:'◻', path:'/metrics' },
              { label:'Profile',        icon:'○', path:'/profile', active:true },
            ].map(item => (
              <div key={item.path}
                onClick={() => navigate(item.path)}
                style={{
                  display:'flex',alignItems:'center',gap:9,padding:'7px 10px',
                  borderRadius:'var(--radius-sm)',fontSize:13,marginBottom:2,
                  cursor:'pointer',transition:'all var(--transition-fast)',
                  color: item.active ? 'var(--accent)' : 'var(--text-secondary)',
                  background: item.active ? 'var(--accent-muted)' : 'transparent',
                  border: item.active ? '1px solid rgba(232,197,71,0.15)' : '1px solid transparent',
                }}
              >
                <span style={{ width:18,textAlign:'center' }}>{item.icon}</span>
                {item.label}
              </div>
            ))}
          </nav>
          <div style={{ padding:'12px 10px',borderTop:'1px solid var(--border-subtle)' }}>
            <div style={{ display:'flex',alignItems:'center',gap:9,padding:'8px 10px',borderRadius:'var(--radius-md)',background:'var(--bg-elevated)',marginBottom:8 }}>
              <div style={{ width:26,height:26,borderRadius:'50%',background:'var(--accent-dim)',border:'1px solid rgba(232,197,71,0.3)',display:'flex',alignItems:'center',justifyContent:'center',fontFamily:'var(--font-mono)',fontSize:11,color:'var(--accent)' }}>
                {user?.avatar ? <img src={user.avatar} alt="" style={{ width:'100%',height:'100%',borderRadius:'50%',objectFit:'cover',display:'block' }} /> : user?.username?.[0]?.toUpperCase()}
              </div>
              <span style={{ fontSize:13,color:'var(--text-primary)',fontWeight:500,flex:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap' }}>{user?.username}</span>
            </div>
            <button className="s-btn-danger" style={{ width:'100%',justifyContent:'center' }}
              onClick={() => { setUser(null); navigate('/'); }}>Sign out</button>
          </div>
        </aside>

        {/* Main */}
        <div className="profile-main">
          <h1 style={{ fontSize:20,fontWeight:600,color:'var(--text-primary)',letterSpacing:'-0.02em',marginBottom:4 }}>Profile</h1>
          <p style={{ fontSize:13,color:'var(--text-tertiary)',marginBottom:28 }}>Manage your account and preferences.</p>

          {msg.text && (
            <div className={`msg-bar ${msg.type === 'success' ? 'msg-success' : 'msg-error'}`}>
              {msg.text}
            </div>
          )}

          {loading ? (
            <div style={{ display:'flex',alignItems:'center',gap:10,color:'var(--text-tertiary)',fontSize:13 }}>
              <Spinner /> Loading…
            </div>
          ) : profile && (
            <>
              {/* Identity card */}
              <div className="section-card">
                <div className="avatar-circle">
                  {profile.avatar_url ? <img src={profile.avatar_url} alt="" style={{ width:'100%',height:'100%',borderRadius:'50%',objectFit:'cover',display:'block' }} /> : profile.username?.[0]?.toUpperCase()}
                </div>
                <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp"
                  style={{ display:'none' }} onChange={onPickAvatar} />
                <div className="inline-actions" style={{ marginTop:0,marginBottom:16 }}>
                  <button className="s-btn-ghost" disabled={savingAvatar}
                    onClick={() => fileInputRef.current?.click()}>
                    {savingAvatar ? <Spinner /> : profile.avatar_url ? 'Change picture' : 'Upload picture'}
                  </button>
                  {profile.avatar_url && (
                    <button className="s-btn-ghost" disabled={savingAvatar} onClick={() => saveAvatar(null)}>
                      Remove
                    </button>
                  )}
                </div>
                <p className="profile-name">{profile.username}</p>
                <p className="profile-email">{profile.email}</p>
                <p className="profile-join">Member since {joinDate}</p>

                <div className="stat-row">
                  <div className="stat-box">
                    <p className="stat-value">{profile.total_hints ?? 0}</p>
                    <p className="stat-label">Hints received</p>
                  </div>
                  <div className="stat-box">
                    <p className="stat-value">{profile.total_sessions ?? 0}</p>
                    <p className="stat-label">Sessions</p>
                  </div>
                </div>
              </div>

              {/* Bio card */}
              <div className="section-card">
                <p className="section-title">Bio</p>
                {editingBio ? (
                  <>
                    <textarea
                      className="s-textarea"
                      value={bio}
                      onChange={e => setBio(e.target.value.slice(0, 300))}
                      rows={3}
                      placeholder="Tell us about yourself…"
                    />
                    <p style={{ fontSize:11,color:'var(--text-tertiary)',marginTop:4,fontFamily:'var(--font-mono)' }}>{bio.length}/300</p>
                    <div className="inline-actions">
                      <button className="s-btn-primary" style={{ padding:'7px 16px',fontSize:13 }}
                        onClick={saveBio} disabled={savingBio}>
                        {savingBio ? <Spinner /> : 'Save'}
                      </button>
                      <button className="s-btn-ghost" onClick={() => { setBio(profile.bio||''); setEditingBio(false); }}>
                        Cancel
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    {profile.bio
                      ? <p className="bio-text">{profile.bio}</p>
                      : <p className="bio-empty">No bio yet.</p>
                    }
                    <div className="inline-actions" style={{ marginTop:12 }}>
                      <button className="s-btn-ghost" onClick={() => setEditingBio(true)}>
                        {profile.bio ? 'Edit bio' : 'Add bio'}
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Change password card */}
              <div className="section-card">
                <p className="section-title">Security</p>
                {!pwSection ? (
                  <button className="s-btn-ghost" onClick={() => setPwSection(true)}>
                    Change password
                  </button>
                ) : (
                  <form onSubmit={changePassword}>
                    <div className="pw-field">
                      <label className="pw-label">Current password</label>
                      <input className="s-input" type="password" value={currentPw}
                        onChange={e => setCurrentPw(e.target.value)} placeholder="••••••••" />
                    </div>
                    <div className="pw-field">
                      <label className="pw-label">New password</label>
                      <input className="s-input" type="password" value={newPw}
                        onChange={e => setNewPw(e.target.value)} placeholder="At least 8 characters" />
                    </div>
                    <div className="pw-field">
                      <label className="pw-label">Confirm new password</label>
                      <input className="s-input" type="password" value={confirmPw}
                        onChange={e => setConfirmPw(e.target.value)} placeholder="Same password again"
                        style={{ borderColor: confirmPw && confirmPw !== newPw ? 'var(--error)' : undefined }} />
                    </div>
                    <div className="inline-actions">
                      <button type="submit" className="s-btn-primary" style={{ padding:'7px 16px',fontSize:13 }} disabled={pwLoading}>
                        {pwLoading ? <Spinner /> : 'Update password'}
                      </button>
                      <button type="button" className="s-btn-ghost"
                        onClick={() => { setPwSection(false); setCurrentPw(''); setNewPw(''); setConfirmPw(''); }}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Delete account card: two confirmations before anything is deleted */}
              <div className="section-card" style={{ borderColor:'rgba(248,113,113,0.2)' }}>
                <p className="section-title" style={{ color:'var(--error)' }}>Delete account</p>
                {deleteStep === 0 && (
                  <>
                    <p className="bio-text" style={{ marginBottom:12 }}>
                      Permanently delete your account and everything in it.
                    </p>
                    <button className="s-btn-danger" onClick={() => setDeleteStep(1)}>
                      Delete account
                    </button>
                  </>
                )}
                {deleteStep === 1 && (
                  <>
                    <p className="bio-text" style={{ marginBottom:12 }}>
                      This deletes your profile, your {profile.total_hints ?? 0} hints,
                      your {profile.total_sessions ?? 0} sessions and all your ratings.
                      Do you want to delete your account?
                    </p>
                    <div className="inline-actions">
                      <button className="s-btn-danger" onClick={() => setDeleteStep(2)}>
                        Delete my account
                      </button>
                      <button className="s-btn-ghost" onClick={cancelDelete}>
                        Cancel
                      </button>
                    </div>
                  </>
                )}
                {deleteStep === 2 && (
                  <form onSubmit={deleteAccount}>
                    <p className="bio-text" style={{ marginBottom:12,color:'var(--error)' }}>
                      Are you sure? This cannot be undone. Enter your password to confirm.
                    </p>
                    <div className="pw-field">
                      <label className="pw-label">Password</label>
                      <input className="s-input" type="password" value={deletePw}
                        onChange={e => { setDeletePw(e.target.value); setDeleteError(''); }}
                        placeholder="••••••••" autoComplete="current-password" autoFocus
                        style={{ borderColor: deleteError ? 'var(--error)' : undefined }} />
                    </div>
                    {deleteError && (
                      <p style={{ fontSize:12,color:'var(--error)',marginBottom:10 }}>{deleteError}</p>
                    )}
                    <div className="inline-actions">
                      <button type="submit" className="s-btn-danger" disabled={deleting || !deletePw}>
                        {deleting ? <Spinner /> : 'Yes, delete everything'}
                      </button>
                      <button type="button" className="s-btn-ghost" onClick={cancelDelete} disabled={deleting}>
                        No, keep my account
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}