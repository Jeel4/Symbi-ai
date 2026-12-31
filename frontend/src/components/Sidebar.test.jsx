import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Sidebar from './Sidebar';
import { renderAt, mockApi, settle, USER, SIDEBAR_API } from '../test/helpers';
import { setMobile } from '../setupTests';

const SESSIONS = { sessions: [
  { session_id: 's2', question: 'How do I sort a list?',    total_hints: 4, got_direct_answer: true,  tokens_used: 1800 },
  { session_id: 's1', question: 'How do I reverse a list?', total_hints: 1, got_direct_answer: false, tokens_used: 300 },
] };

async function setup({ user = USER, history, route = '/hint', api = {} } = {}) {
  const calls = mockApi({ ...SIDEBAR_API, ...api });
  const setUser = jest.fn();
  const hist = history || { version: 0, activeSessionId: null, openSession: jest.fn(), newQuestion: jest.fn(), refresh: jest.fn() };
  renderAt(<Sidebar user={user} setUser={setUser} history={hist} />, { route });
  await settle();
  return { calls, setUser, history: hist };
}

test('shows the three pages in the menu, with Profile in the account box', async () => {
  await setup();
  const nav = screen.getByRole('navigation');
  expect(within(nav).getByText('Ask a question')).toBeInTheDocument();
  expect(within(nav).getByText('My stats')).toBeInTheDocument();
  expect(within(nav).getByText('Usage')).toBeInTheDocument();
  expect(within(nav).queryByText('Profile')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Profile' })).toHaveTextContent('alice');
});

test.each([
  ['My stats', '/metrics'],
  ['Usage',    '/usage'],
  ['Ask a question', '/hint'],
])('clicking "%s" opens %s', async (label, path) => {
  await setup({ route: '/profile' });
  await userEvent.click(within(screen.getByRole('navigation')).getByText(label));
  expect(screen.getByTestId('location')).toHaveTextContent(path);
});

test('the account box opens Profile and is marked as current there', async () => {
  await setup();
  const box = screen.getByRole('link', { name: 'Profile' });
  expect(box).not.toHaveAttribute('aria-current');
  await userEvent.click(box);
  expect(screen.getByTestId('location')).toHaveTextContent('/profile');
  expect(screen.getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page');
});

test('signing out clears the user and returns to the sign-in page', async () => {
  const { setUser } = await setup();
  await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(setUser).toHaveBeenCalledWith(null);
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
});

test('shows the initial when there is no picture, and the picture when there is', async () => {
  await setup();
  expect(screen.getByRole('link', { name: 'Profile' })).toHaveTextContent('A');
  expect(document.querySelector('img')).toBeNull();
});

test('shows the profile picture', async () => {
  await setup({ user: { ...USER, avatar: 'data:image/png;base64,AAA' } });
  expect(document.querySelector('img')).toHaveAttribute('src', 'data:image/png;base64,AAA');
});

// ── History ───────────────────────────────────────────────────────────────────

test('an empty history says so', async () => {
  await setup();
  expect(await screen.findByText('Your past questions will appear here.')).toBeInTheDocument();
});

test('lists past sessions with their hint counts', async () => {
  const { calls } = await setup({ api: { 'GET /api/sessions': SESSIONS } });
  expect(await screen.findByText('How do I sort a list?')).toBeInTheDocument();
  expect(screen.getByText('3 hints · answered')).toBeInTheDocument();
  expect(screen.getByText('1 hint')).toBeInTheDocument();
  expect(calls.callsTo('GET /api/sessions')[0].headers.Authorization).toBe('Bearer test-token');
});

test('clicking a past session asks the app to reopen it', async () => {
  const { history } = await setup({ api: { 'GET /api/sessions': SESSIONS } });
  await userEvent.click(await screen.findByText('How do I reverse a list?'));
  expect(history.openSession).toHaveBeenCalledWith('s1', expect.any(Function));
});

test('"+ New" asks the app for a blank question', async () => {
  const { history } = await setup();
  await userEvent.click(screen.getByRole('button', { name: '+ New' }));
  expect(history.newQuestion).toHaveBeenCalledWith(expect.any(Function));
});

// ── Closing and opening ───────────────────────────────────────────────────────

test('the button closes the sidebar to a rail and opens it again', async () => {
  await setup();
  await userEvent.click(screen.getByRole('button', { name: 'Close sidebar' }));
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  expect(window.localStorage.getItem('symbi_sidebar')).toBe('closed');
  expect(screen.getByRole('link', { name: 'Profile' })).toBeInTheDocument();   // avatar stays

  await userEvent.click(screen.getByRole('button', { name: 'Open sidebar' }));
  expect(screen.getByRole('navigation')).toBeInTheDocument();
  expect(window.localStorage.getItem('symbi_sidebar')).toBe('open');
});

test('a closed sidebar stays closed on the next page', async () => {
  window.localStorage.setItem('symbi_sidebar', 'closed');
  await setup();
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Open sidebar' })).toBeInTheDocument();
});

// ── Admin badge ───────────────────────────────────────────────────────────────

test('admins see how many requests are waiting', async () => {
  await setup({ api: { 'GET /api/usage/badge': { is_admin: true, pending_requests: 3 } } });
  expect(await screen.findByLabelText('3 requests waiting')).toHaveTextContent('3');
});

test('no badge when nothing is waiting', async () => {
  const { calls } = await setup();
  await waitFor(() => expect(calls.callsTo('GET /api/usage/badge')).toHaveLength(1));
  expect(screen.queryByLabelText(/waiting/)).not.toBeInTheDocument();
});

test('the badge also shows on the closed rail and opens Usage', async () => {
  window.localStorage.setItem('symbi_sidebar', 'closed');
  await setup({ api: { 'GET /api/usage/badge': { is_admin: true, pending_requests: 1 } } });
  await userEvent.click(await screen.findByLabelText('1 request waiting. Open Usage'));
  expect(screen.getByTestId('location')).toHaveTextContent('/usage');
});

// ── Phones ────────────────────────────────────────────────────────────────────

describe('on a phone', () => {
  beforeEach(() => setMobile(true));

  const menu = () => screen.getByLabelText('Menu', { selector: 'aside' });

  test('shows a top bar with the menu closed', async () => {
    await setup();
    expect(screen.getByRole('button', { name: 'Open menu' })).toBeInTheDocument();
    expect(menu()).toHaveAttribute('aria-hidden', 'true');
  });

  test('the button slides the menu in, and picking a page closes it', async () => {
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(menu()).toHaveAttribute('aria-hidden', 'false');
    await userEvent.click(within(menu()).getByText('My stats'));
    expect(screen.getByTestId('location')).toHaveTextContent('/metrics');
    expect(menu()).toHaveAttribute('aria-hidden', 'true');
  });

  test('Escape closes the menu', async () => {
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    await userEvent.keyboard('{Escape}');
    expect(menu()).toHaveAttribute('aria-hidden', 'true');
  });

  test('picking a past session closes the menu', async () => {
    const { history } = await setup({ api: { 'GET /api/sessions': SESSIONS } });
    await userEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    await userEvent.click(await within(menu()).findByText('How do I sort a list?'));
    expect(history.openSession).toHaveBeenCalledWith('s2', expect.any(Function));
    expect(menu()).toHaveAttribute('aria-hidden', 'true');
  });

  test('the page behind does not scroll while the menu is open', async () => {
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(document.body.style.overflow).toBe('hidden');
    await userEvent.keyboard('{Escape}');
    expect(document.body.style.overflow).toBe('');
  });
});
