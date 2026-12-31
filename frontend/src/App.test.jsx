// The question page and the app shell, tested through the real <App />:
// routing, the conversation, limits, history and sign-out.
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { mockApi, settle, signIn, SIDEBAR_API } from './test/helpers';

const questionBox = () => screen.getByPlaceholderText('Describe your coding problem or question…');
const sendButton  = () => document.querySelector('.send-btn');

function hintAnswers() {
  let n = 0;
  return (body) => {
    n += 1;
    return { hint: body.want_direct_answer ? 'THE FULL ANSWER' : `Hint text ${n}`, hint_id: 100 + n,
             session_id: body.session_id, tokens_used: 400, session_tokens: 400 * n, session_token_cap: 4000 };
  };
}

async function open(path, api = {}, { signedIn = true } = {}) {
  if (signedIn) signIn();
  window.history.pushState({}, '', path);
  const calls = mockApi({ ...SIDEBAR_API, ...api });
  render(<App />);
  await settle();
  return calls;
}

async function ask(text = 'How do I reverse a list?') {
  await userEvent.type(questionBox(), text);
  await userEvent.click(sendButton());
}

// ── Routing and sign-in state ─────────────────────────────────────────────────

test.each(['/hint', '/metrics', '/usage', '/profile'])('%s sends a signed-out visitor to the sign-in page', async (path) => {
  await open(path, {}, { signedIn: false });
  expect(screen.getByText('Welcome back')).toBeInTheDocument();
  expect(window.location.pathname).toBe('/');
});

test('a signed-in user is restored from the browser after a reload', async () => {
  await open('/hint');
  expect(screen.getByText('What are you stuck on?')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Profile' })).toHaveTextContent('alice');
});

test('signing out clears the saved login', async () => {
  await open('/hint');
  await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(window.localStorage.getItem('symbi_user')).toBeNull();
  expect(screen.getByText('Welcome back')).toBeInTheDocument();
});

test('corrupt saved login data is ignored', async () => {
  window.localStorage.setItem('symbi_user', '{not json');
  await open('/hint', {}, { signedIn: false });
  expect(screen.getByText('Welcome back')).toBeInTheDocument();
});

// ── Asking for hints ──────────────────────────────────────────────────────────

test('the send button is disabled until a question is typed', async () => {
  await open('/hint');
  expect(sendButton()).toBeDisabled();
  await userEvent.type(questionBox(), 'x');
  expect(sendButton()).not.toBeDisabled();
});

test('asking a question shows the first hint and a next-hint button', async () => {
  const api = await open('/hint', { 'POST /api/get_hint': hintAnswers() });
  await ask();

  expect(await screen.findByText('Hint text 1')).toBeInTheDocument();
  expect(screen.getByText('HINT 01')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Get hint 2 of 3 →' })).toBeInTheDocument();

  const [call] = api.callsTo('POST /api/get_hint');
  expect(call.headers.Authorization).toBe('Bearer test-token');
  expect(call.body).toMatchObject({ question: 'How do I reverse a list?', want_direct_answer: false });
  expect(call.body.session_id).toMatch(/^alice_/);
});

test('three hints use one session, then the full answer unlocks', async () => {
  const api = await open('/hint', { 'POST /api/get_hint': hintAnswers() });
  await ask();
  await userEvent.click(await screen.findByRole('button', { name: 'Get hint 2 of 3 →' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Get hint 3 of 3 →' }));

  expect(await screen.findByText('Hint text 3')).toBeInTheDocument();
  expect(screen.getByText(/You've used all 3 hints/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Get hint/ })).not.toBeInTheDocument();
  expect(sendButton()).toBeDisabled();

  const ids = api.callsTo('POST /api/get_hint').map(c => c.body.session_id);
  expect(new Set(ids).size).toBe(1);

  await userEvent.click(screen.getByRole('button', { name: 'Show me the answer →' }));
  expect(await screen.findByText('THE FULL ANSWER')).toBeInTheDocument();
  expect(screen.getByText('ANSWER')).toBeInTheDocument();
  expect(api.callsTo('POST /api/get_hint')[3].body.want_direct_answer).toBe(true);
});

test('typing a different question starts a new conversation', async () => {
  const api = await open('/hint', { 'POST /api/get_hint': hintAnswers() });
  await ask('First question');
  expect(await screen.findByText('Hint text 1')).toBeInTheDocument();

  await userEvent.type(questionBox(), ' changed');
  expect(screen.queryByText('Hint text 1')).not.toBeInTheDocument();
  await userEvent.click(sendButton());
  await screen.findByText('Hint text 2');
  const [first, second] = api.callsTo('POST /api/get_hint');
  expect(second.body.session_id).not.toBe(first.body.session_id);
});

test('pasted code is sent with the question and limited to 2,000 characters', async () => {
  const api = await open('/hint', { 'POST /api/get_hint': hintAnswers() });
  await userEvent.click(screen.getByRole('button', { name: /Code/ }));
  const codeBox = screen.getByPlaceholderText('// Paste your code here (optional)');
  expect(codeBox).toHaveAttribute('maxLength', '2000');
  await userEvent.type(codeBox, 'print(1)');
  await ask();
  await screen.findByText('Hint text 1');
  expect(api.callsTo('POST /api/get_hint')[0].body.code_context).toBe('print(1)');
});

test('rating a hint sends the rating and shows it', async () => {
  const api = await open('/hint', { 'POST /api/get_hint': hintAnswers(), 'POST /api/rate_hint': { success: true } });
  await ask();
  await screen.findByText('Hint text 1');
  await userEvent.click(screen.getByRole('button', { name: '↑ Yes' }));
  expect(await screen.findByText('↑ marked helpful')).toBeInTheDocument();
  expect(api.callsTo('POST /api/rate_hint')[0].body).toEqual({ hint_id: 101, rating: 1 });
});

// ── Errors and limits ─────────────────────────────────────────────────────────

test('a server error is shown without a link to Usage', async () => {
  await open('/hint', { 'POST /api/get_hint': [503, { error: 'AI service unavailable. Please try again.' }] });
  await ask();
  expect(await screen.findByText('AI service unavailable. Please try again.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Open Usage' })).not.toBeInTheDocument();
});

test.each(['session_limit', 'session_token_cap'])('reaching the %s limit points to the Usage page', async (code) => {
  await open('/hint', {
    'POST /api/get_hint': [403, { error: 'You have reached a limit.', code }],
    'GET /api/usage': [404, {}],
  });
  await ask();
  expect(await screen.findByText('You have reached a limit.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Open Usage' }));
  expect(window.location.pathname).toBe('/usage');
});

test('being rate limited shows the message', async () => {
  await open('/hint', { 'POST /api/get_hint': [429, { error: 'Rate limit exceeded. Try again in 30 seconds.' }] });
  await ask();
  expect(await screen.findByText('Rate limit exceeded. Try again in 30 seconds.')).toBeInTheDocument();
});

test('an expired login on the question page signs the user out', async () => {
  await open('/hint', { 'POST /api/get_hint': [401, { error: 'expired' }] });
  await ask();
  await waitFor(() => expect(screen.getByText('Welcome back')).toBeInTheDocument());
  expect(window.localStorage.getItem('symbi_user')).toBeNull();
});

// ── History ───────────────────────────────────────────────────────────────────

const PAST = {
  session_id: 'past-1', question: 'How do I sort a list?', code_context: 'nums = [3, 1]',
  hints: [
    { hint_id: 1, hint_number: 1, text: 'Old hint one', rating: 1 },
    { hint_id: 2, hint_number: 2, text: 'Old hint two', rating: null },
  ],
  direct_answer: null, tokens_used: 800,
};
const HISTORY = { sessions: [{ session_id: 'past-1', question: 'How do I sort a list?', total_hints: 2, got_direct_answer: false, tokens_used: 800 }] };

test('reopening a past session restores it and continues in the same session', async () => {
  const api = await open('/metrics', {
    'GET /api/sessions': HISTORY,
    'GET /api/sessions/past-1': PAST,
    'GET /api/metrics': { username: 'alice', summary: {}, hint_distribution: {}, recent_sessions: [] },
    'POST /api/get_hint': (body) => ({ hint: 'Fresh hint three', hint_id: 3, session_id: body.session_id }),
  });
  await userEvent.click(await within(document.querySelector('.shared-sidebar')).findByText('How do I sort a list?'));

  expect(await screen.findByText('Old hint one')).toBeInTheDocument();
  expect(window.location.pathname).toBe('/hint');
  expect(screen.getByText('Old hint two')).toBeInTheDocument();
  expect(screen.getByText('↑ marked helpful')).toBeInTheDocument();
  expect(questionBox()).toHaveValue('How do I sort a list?');

  await userEvent.click(screen.getByRole('button', { name: 'Get hint 3 of 3 →' }));
  expect(await screen.findByText('Fresh hint three')).toBeInTheDocument();
  expect(api.callsTo('POST /api/get_hint')[0].body.session_id).toBe('past-1');
});

test('a reopened session that was answered shows the answer', async () => {
  await open('/hint', {
    'GET /api/sessions': HISTORY,
    'GET /api/sessions/past-1': { ...PAST,
      hints: [...PAST.hints, { hint_id: 3, hint_number: 3, text: 'Old hint three', rating: null }],
      direct_answer: { hint_id: 4, hint_number: 4, text: 'The old answer', rating: null } },
  });
  await userEvent.click(await within(document.querySelector('.shared-sidebar')).findByText('How do I sort a list?'));
  expect(await screen.findByText('The old answer')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Show me the answer →' })).not.toBeInTheDocument();
});

test('"+ New" clears the conversation', async () => {
  await open('/hint', { 'POST /api/get_hint': hintAnswers() });
  await ask();
  await screen.findByText('Hint text 1');
  await userEvent.click(screen.getByRole('button', { name: '+ New' }));
  expect(screen.queryByText('Hint text 1')).not.toBeInTheDocument();
  expect(questionBox()).toHaveValue('');
  expect(screen.getByText('What are you stuck on?')).toBeInTheDocument();
});

test('the history list reloads after a hint is saved', async () => {
  const api = await open('/hint', { 'POST /api/get_hint': hintAnswers() });
  const before = api.callsTo('GET /api/sessions').length;
  await ask();
  await screen.findByText('Hint text 1');
  await waitFor(() => expect(api.callsTo('GET /api/sessions').length).toBeGreaterThan(before));
});
