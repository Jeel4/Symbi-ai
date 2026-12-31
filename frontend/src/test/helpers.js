// Shared helpers for the frontend tests.
import React from 'react';
import { render, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

export const USER = { username: 'alice', token: 'test-token', avatar: null };

// Shows where the router currently is, so tests can check navigation.
function LocationDisplay() {
  const location = useLocation();
  return (
    <>
      <div data-testid="location">{location.pathname}</div>
      <div data-testid="location-state">{JSON.stringify(location.state || null)}</div>
    </>
  );
}

// Render one page or component inside a router, starting at `route`.
export function renderAt(ui, { route = '/', state } = {}) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: route, state }]}>
      <Routes>
        <Route path="*" element={ui} />
      </Routes>
      <LocationDisplay />
    </MemoryRouter>
  );
}

// Replace the browser's fetch with a fake backend.
//
//   const api = mockApi({
//     'GET /api/sessions': { sessions: [] },                  // 200 with this body
//     'POST /api/get_hint': [403, { error: 'nope' }],         // status + body
//     'GET /api/usage': (body, call) => ({ ... }),            // computed per call
//     'POST /api/x': [ {first: 1}, {second: 2} ],             // not supported: use a function
//   });
//   api.calls            -> every request made: { method, path, body, headers }
//   api.callsTo('POST /api/get_hint')
//
// Anything not listed answers 404, which fails loudly in a test.
export function mockApi(routes = {}) {
  const calls = [];
  const table = { ...routes };

  global.fetch = jest.fn(async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    const path   = String(url).replace(/^https?:\/\/[^/]+/, '');
    const body   = options.body ? JSON.parse(options.body) : undefined;
    const call   = { method, path, body, headers: options.headers || {} };
    calls.push(call);

    let answer = table[`${method} ${path}`];
    if (typeof answer === 'function') answer = answer(body, call);
    if (answer === undefined) answer = [404, { error: `no fake answer for ${method} ${path}` }];
    const [status, data] = Array.isArray(answer) ? answer : [200, answer];

    return { ok: status >= 200 && status < 300, status, json: async () => data };
  });

  return {
    calls,
    callsTo: key => calls.filter(c => `${c.method} ${c.path}` === key),
    set: (key, answer) => { table[key] = answer; },
  };
}

// Answers every page needs because the sidebar asks for them.
export const SIDEBAR_API = {
  'GET /api/sessions':    { sessions: [] },
  'GET /api/usage/badge': { is_admin: false, pending_requests: 0 },
};

export function signIn(user = USER) {
  window.localStorage.setItem('symbi_user', JSON.stringify(user));
}

// Wait for requests started by a render (such as the sidebar loading its
// history) to finish and update the page.
export async function settle() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
