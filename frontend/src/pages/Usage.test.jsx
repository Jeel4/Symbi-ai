import React from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Usage from './Usage';
import { renderAt, mockApi, settle, USER, SIDEBAR_API } from '../test/helpers';

const BASE = {
  free_sessions: 2, free_window_hours: 4, free_used: 1, free_left: 1, extra_sessions: 0, sessions_left: 1,
  next_free_in_seconds: 0, session_token_cap: 4000, code_max_chars: 2000,
  recent_sessions: [
    { session_id: 's1', question: 'How do I reverse a list?', started_at: 1798690000, source: 'free',    tokens_used: 1782 },
    { session_id: 's2', question: 'How do I sort a list?',    started_at: 1798680000, source: 'granted', tokens_used: 4200 },
  ],
  open_request: null, capacity: { known: false }, is_admin: false,
};
const OUT = { ...BASE, free_used: 2, free_left: 0, sessions_left: 0, next_free_in_seconds: 3 * 3600 + 7 * 60 };

const OVERVIEW = {
  requests: [{ id: 7, username: 'bob', email: 'bob@example.com', message: 'Exam on Friday', status: 'open', created_at: 1798690000 }],
  users: [
    { username: 'bob',   email: 'bob@example.com',   total_sessions: 2, total_tokens: 569,  free_used: 2, free_left: 0, extra_sessions: 0 },
    { username: 'alice', email: 'alice@example.com', total_sessions: 3, total_tokens: 5998, free_used: 1, free_left: 1, extra_sessions: 0 },
  ],
  max_grant: 50, capacity: { known: true, requests_left: 88, requests_limit: 100 },
};

async function setup(usage, extra = {}) {
  const history = { version: 0, refresh: jest.fn() };
  const setUser = jest.fn();
  const api = mockApi({ ...SIDEBAR_API, 'GET /api/usage': usage, ...extra });
  renderAt(<Usage user={USER} setUser={setUser} history={history} />, { route: '/usage' });
  await settle();
  return { api, history, setUser };
}

const card = title => screen.getByText(title).closest('.u-card');

// ── What the user has used ────────────────────────────────────────────────────

test('shows free sessions used and what is left', async () => {
  await setup(BASE);
  expect(screen.getByText('Free sessions used in the last 4 hours')).toBeInTheDocument();
  expect(screen.getByText('1 / 2')).toBeInTheDocument();
  expect(screen.getByText(/1 free session left/)).toBeInTheDocument();
  expect(screen.getByText(/comes back 4 hours after you start it/)).toBeInTheDocument();
  expect(screen.getByRole('progressbar', { name: 'Free sessions used' })).toHaveAttribute('aria-valuenow', '1');
});

test('shows tokens used per session against the cap', async () => {
  await setup(BASE);
  expect(screen.getByText(/up to 4,000 tokens/)).toBeInTheDocument();
  expect(screen.getByText('1,782 / 4,000')).toBeInTheDocument();
  expect(screen.getByText('4,200 / 4,000')).toBeInTheDocument();
  expect(screen.getByText('How do I sort a list? · extra')).toBeInTheDocument();
});

test('shows extra sessions granted by an admin', async () => {
  await setup({ ...BASE, extra_sessions: 3, sessions_left: 4 });
  expect(screen.getByText(/extra sessions granted by an admin/)).toHaveTextContent('Plus 3 extra sessions');
});

test('a new user sees no sessions yet', async () => {
  await setup({ ...BASE, free_used: 0, free_left: 2, sessions_left: 2, recent_sessions: [] });
  expect(screen.getByText('No sessions yet.')).toBeInTheDocument();
  expect(screen.queryByText('Need more?')).not.toBeInTheDocument();
});

test('warns when the shared AI allowance is nearly used up', async () => {
  await setup({ ...BASE, capacity: { known: true, requests_left: 2, requests_limit: 100 } });
  expect(screen.getByText(/new sessions are paused for everyone/)).toBeInTheDocument();
});

// ── Out of sessions ───────────────────────────────────────────────────────────

test('with no sessions left, shows when the next one is ready and a request form', async () => {
  await setup(OUT);
  expect(screen.getByText('2 / 2')).toBeInTheDocument();
  expect(screen.getByText('Your next free session is ready in 3h 7m.')).toBeInTheDocument();
  expect(screen.getByText('Need more?')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
});

test('sending a request posts the message and confirms', async () => {
  const { api } = await setup(OUT, { 'POST /api/usage/request': [201, { success: true }] });
  await userEvent.type(screen.getByPlaceholderText(/preparing for an exam/), 'I have a test on Friday');
  await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
  expect(await screen.findByText('Request sent. An admin will review it.')).toBeInTheDocument();
  expect(api.callsTo('POST /api/usage/request')[0].body).toEqual({ message: 'I have a test on Friday' });
});

test('a refused request shows the reason', async () => {
  await setup(OUT, { 'POST /api/usage/request': [409, { error: 'You already have a request waiting for an admin.' }] });
  await userEvent.type(screen.getByPlaceholderText(/preparing for an exam/), 'again');
  await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
  expect(await screen.findByText('You already have a request waiting for an admin.')).toBeInTheDocument();
});

test('a request that is already waiting is shown in place of the form', async () => {
  await setup({ ...OUT, open_request: { id: 1, message: 'please', created_at: 1798690000 } });
  expect(screen.getByText(/Your request was sent on/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Send request' })).not.toBeInTheDocument();
});

// ── Admins ────────────────────────────────────────────────────────────────────

test('normal users see no admin section and do not ask for it', async () => {
  const { api } = await setup(BASE);
  expect(screen.queryByText(/^Admin ·/)).not.toBeInTheDocument();
  expect(api.callsTo('GET /api/admin/overview')).toHaveLength(0);
});

test('admins see open requests, the allowance and every user', async () => {
  await setup({ ...BASE, is_admin: true }, { 'GET /api/admin/overview': OVERVIEW });
  const requests = card('Admin · Requests for more sessions');
  expect(within(requests).getByText('bob')).toBeInTheDocument();
  expect(within(requests).getByText('Exam on Friday')).toBeInTheDocument();
  expect(screen.getByText(/about 88 of 100 requests left/)).toHaveTextContent('roughly 22 full sessions');
  const rows = within(card('Admin · All users')).getAllByRole('row');
  expect(rows).toHaveLength(3);
  expect(rows[2]).toHaveTextContent('alice');
  expect(rows[2]).toHaveTextContent('5,998');
});

test('granting a request sends the user, the number and the request id', async () => {
  const { api, history } = await setup({ ...BASE, is_admin: true },
    { 'GET /api/admin/overview': OVERVIEW, 'POST /api/admin/grant': { success: true, username: 'bob', extra_sessions: 5 } });
  const requests = card('Admin · Requests for more sessions');
  const number = within(requests).getByLabelText('Sessions to grant to bob');
  await userEvent.clear(number);
  await userEvent.type(number, '5');
  await userEvent.click(within(requests).getByRole('button', { name: 'Grant' }));

  expect(await screen.findByText('Granted 5 sessions to bob.')).toBeInTheDocument();
  expect(api.callsTo('POST /api/admin/grant')[0].body).toEqual({ username: 'bob', sessions: 5, request_id: 7 });
  expect(history.refresh).toHaveBeenCalled();
});

test('dismissing a request', async () => {
  const { api, history } = await setup({ ...BASE, is_admin: true },
    { 'GET /api/admin/overview': OVERVIEW, 'POST /api/admin/requests/7/dismiss': { success: true } });
  await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(await screen.findByText('Request dismissed.')).toBeInTheDocument();
  expect(api.callsTo('POST /api/admin/requests/7/dismiss')).toHaveLength(1);
  expect(history.refresh).toHaveBeenCalled();
});

test('granting sessions to a user by name', async () => {
  const { api } = await setup({ ...BASE, is_admin: true },
    { 'GET /api/admin/overview': { ...OVERVIEW, requests: [] }, 'POST /api/admin/grant': { success: true, username: 'alice', extra_sessions: 2 } });
  expect(screen.getByText('No open requests.')).toBeInTheDocument();
  const form = card('Admin · Grant sessions to a user');
  expect(within(form).getByRole('button', { name: 'Grant' })).toBeDisabled();
  await userEvent.type(within(form).getByLabelText('Username'), 'alice');
  await userEvent.click(within(form).getByRole('button', { name: 'Grant' }));
  expect(await screen.findByText('Granted 2 sessions to alice.')).toBeInTheDocument();
  expect(api.callsTo('POST /api/admin/grant')[0].body).toEqual({ username: 'alice', sessions: 2 });
});

test('a refused grant shows the reason', async () => {
  await setup({ ...BASE, is_admin: true },
    { 'GET /api/admin/overview': { ...OVERVIEW, requests: [] }, 'POST /api/admin/grant': [404, { error: 'No user named "ghost"' }] });
  const form = card('Admin · Grant sessions to a user');
  await userEvent.type(within(form).getByLabelText('Username'), 'ghost');
  await userEvent.click(within(form).getByRole('button', { name: 'Grant' }));
  expect(await screen.findByText('No user named "ghost"')).toBeInTheDocument();
});

// ── Errors ────────────────────────────────────────────────────────────────────

test('a failed load shows an error', async () => {
  await setup([500, { error: 'boom' }]);
  expect(screen.getByText('Failed to load usage')).toBeInTheDocument();
});

test('an expired login signs the user out', async () => {
  const { setUser } = await setup([401, { error: 'expired' }]);
  expect(setUser).toHaveBeenCalledWith(null);
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
});
