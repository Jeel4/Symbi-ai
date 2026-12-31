// =============================================================================
// App.jsx — Auth persistence via localStorage
// =============================================================================
//
// FIX #1: USER LOGGED OUT ON REFRESH
//
// BEFORE: user state lived only in React RAM.
//         RAM is wiped on every page refresh → user logged out.
//
// AFTER:  On login, we save { username, token } to localStorage.
//         On app load (useEffect with []), we read localStorage back.
//         If a valid token is found → user is automatically restored.
//         On logout → localStorage is cleared.
//
// WHY localStorage AND NOT sessionStorage?
// sessionStorage clears when the TAB is closed.
// localStorage persists until explicitly cleared — survives refresh AND
// closing/reopening the browser. This matches what users expect.
//
// SECURITY NOTE:
// localStorage is vulnerable to XSS attacks (malicious scripts can read it).
// The production-grade solution is httpOnly cookies (JS cannot access them).
// For this project, localStorage is the correct pragmatic choice and
// is used by many real apps (GitHub, Linear etc).
// Mention this trade-off in interviews — it shows security awareness.

import React, { useState, useEffect, useRef } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Login            from './pages/Login';
import SignUp           from './pages/SignUp';
import HintGenerator    from './pages/HintGenerator';
import MetricsDashboard from './pages/MetricsDashboard';
import Profile          from './pages/Profile';
import Usage            from './pages/Usage';
import './design-system.css';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000';

// Keys used in localStorage — constants prevent typos
const STORAGE_KEY_USER = 'symbi_user';

export default function App() {
  // ── Auth state ─────────────────────────────────────────────────────────────
  // Initialize from localStorage if available.
  // () => {...} is a lazy initializer — runs only once on mount, not on every render.
  const [user, setUser] = useState(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_USER);
      return stored ? JSON.parse(stored) : null;
    } catch {
      // JSON.parse can throw if localStorage has corrupt data
      return null;
    }
  });

  // ── Conversation state (survives navigation) ───────────────────────────────
  const [question,         setQuestion]         = useState('');
  const [code,             setCode]             = useState('');
  const [hints,            setHints]            = useState([]);
  const [showDirectOption, setShowDirectOption] = useState(false);
  const [directAnswer,     setDirectAnswer]     = useState(null);
  const [directHintId,     setDirectHintId]     = useState(null);
  const [directRating,     setDirectRating]     = useState(null);
  // Session id for the current question. Kept here, next to the hints, so
  // both survive navigation together — the server counts hints per session.
  const sessionIdRef = useRef(null);
  // Set to a question's text while a past session is being reopened, so the
  // question page keeps the loaded hints instead of starting a new session.
  const restoringRef = useRef(null);
  // Changes whenever a hint is saved; the sidebar reloads its history list.
  const [historyVersion, setHistoryVersion] = useState(0);

  // ── Persist user to localStorage whenever it changes ──────────────────────
  // This useEffect runs every time `user` changes.
  // If user is set → save to localStorage.
  // If user is null (logout) → remove from localStorage.
  useEffect(() => {
    if (user) {
      localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(user));
    } else {
      localStorage.removeItem(STORAGE_KEY_USER);
    }
  }, [user]);

  const handleSetUser = (newUser) => {
    setUser(newUser);
    if (!newUser) {
      // Clear conversation on logout so next user starts fresh
      setQuestion(''); setCode(''); setHints([]);
      setShowDirectOption(false); setDirectAnswer(null);
      setDirectHintId(null); setDirectRating(null);
      sessionIdRef.current = null;
      restoringRef.current = null;
    }
  };

  // ── Session history ───────────────────────────────────────────────────────
  // Start a blank question (the "+ New" button in the sidebar).
  const newQuestion = (navigate) => {
    restoringRef.current = '';
    setQuestion(''); setCode(''); setHints([]);
    setShowDirectOption(false); setDirectAnswer(null);
    setDirectHintId(null); setDirectRating(null);
    sessionIdRef.current = null;
    navigate('/hint');
  };

  // Reopen a past session from the history list, with its hints and answer.
  const openSession = async (sessionId, navigate) => {
    if (!user?.token) return;
    try {
      const res = await fetch(`${API_URL}/api/sessions/${encodeURIComponent(sessionId)}`, {
        headers: { 'Authorization': `Bearer ${user.token}` },
      });
      if (res.status === 401) { handleSetUser(null); navigate('/'); return; }
      if (!res.ok) return;
      const s = await res.json();
      restoringRef.current = s.question;
      sessionIdRef.current = s.session_id;
      setQuestion(s.question);
      setCode(s.code_context || '');
      setHints(s.hints.map(h => ({ text: h.text, hint_id: h.hint_id, rating: h.rating ?? null })));
      setShowDirectOption(s.hints.length >= 3);
      setDirectAnswer(s.direct_answer ? s.direct_answer.text : null);
      setDirectHintId(s.direct_answer ? s.direct_answer.hint_id : null);
      setDirectRating(s.direct_answer ? (s.direct_answer.rating ?? null) : null);
      navigate('/hint');
    } catch (e) { console.error('could not open session', e); }
  };

  const conversation    = { question, code, hints, showDirectOption, directAnswer, directHintId, directRating, sessionIdRef, restoringRef };
  const setConversation = { setQuestion, setCode, setHints, setShowDirectOption, setDirectAnswer, setDirectHintId, setDirectRating };

  const historyApi = {
    version:         historyVersion,
    activeSessionId: sessionIdRef.current,
    refresh:         () => setHistoryVersion(v => v + 1),
    openSession,
    newQuestion,
  };

  return (
    <Router>
      <Routes>
        <Route path="/"        element={<Login    setUser={handleSetUser} />} />
        <Route path="/signup"  element={<SignUp   setUser={handleSetUser} />} />
        <Route path="/hint"    element={user ? <HintGenerator    user={user} setUser={handleSetUser} conversation={conversation} setConversation={setConversation} history={historyApi} /> : <Navigate to="/" replace />} />
        <Route path="/metrics" element={user ? <MetricsDashboard user={user} setUser={handleSetUser} history={historyApi} /> : <Navigate to="/" replace />} />
        <Route path="/usage"   element={user ? <Usage            user={user} setUser={handleSetUser} history={historyApi} /> : <Navigate to="/" replace />} />
        <Route path="/profile" element={user ? <Profile          user={user} setUser={handleSetUser} history={historyApi} /> : <Navigate to="/" replace />} />
      </Routes>
    </Router>
  );
}