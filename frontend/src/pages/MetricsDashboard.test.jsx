import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MetricsDashboard from './MetricsDashboard';
import { renderAt, mockApi, settle, USER, SIDEBAR_API } from '../test/helpers';

const EMPTY = { username: 'alice', hint_distribution: {}, recent_sessions: [],
  summary: { total_sessions: 0, total_hints_generated: 0, total_ratings: 0, avg_hints_per_session: 0,
             direct_answer_rate_pct: 0, helpfulness_rate_pct: 0, avg_ai_response_ms: 0 } };

const FULL = { username: 'alice',
  summary: { total_sessions: 3, total_hints_generated: 11, total_ratings: 4, avg_hints_per_session: 3.67,
             direct_answer_rate_pct: 66.7, helpfulness_rate_pct: 75, avg_ai_response_ms: 779 },
  hint_distribution: { '1': 3, '2': 3, '3': 3, '4': 2 },
  recent_sessions: [
    { session_id: 's1', question: 'How do I reverse a list?', total_hints: 4, got_direct_answer: true,  outcome: 'requested_answer', started_at: 1798690000 },
    { session_id: 's2', question: 'How do I sort a list?',    total_hints: 2, got_direct_answer: false, outcome: 'in_progress',      started_at: 1798680000 },
  ] };

async function setup(metrics, setUser = jest.fn()) {
  const api = mockApi({ ...SIDEBAR_API, 'GET /api/metrics': metrics });
  renderAt(<MetricsDashboard user={USER} setUser={setUser} history={{ version: 0 }} />, { route: '/metrics' });
  await settle();
  return { api, setUser };
}

test('shows an empty state for a new user', async () => {
  await setup(EMPTY);
  expect(screen.getByText('Learning analytics')).toBeInTheDocument();
  expect(screen.getByText(/No data yet/)).toBeInTheDocument();
});

test('shows the summary figures', async () => {
  const { api } = await setup(FULL);
  expect(screen.getByText('75%')).toBeInTheDocument();
  expect(screen.getByText('3.67')).toBeInTheDocument();
  expect(screen.getByText('66.7%')).toBeInTheDocument();
  expect(screen.getByText('779ms')).toBeInTheDocument();
  expect(screen.getByText('11')).toBeInTheDocument();
  expect(api.callsTo('GET /api/metrics')[0].headers.Authorization).toBe('Bearer test-token');
});

test('shows how many hints reached each level and the recent sessions', async () => {
  await setup(FULL);
  expect(screen.getByText('Hint 1 — Conceptual')).toBeInTheDocument();
  expect(screen.getByText('Direct answer')).toBeInTheDocument();
  expect(screen.getAllByText('How do I reverse a list?').length).toBeGreaterThan(0);
  expect(screen.getByText('got answer')).toBeInTheDocument();
  expect(screen.getByText('solved')).toBeInTheDocument();
});

test('Refresh loads the figures again', async () => {
  const { api } = await setup(FULL);
  await userEvent.click(screen.getByRole('button', { name: /Refresh/ }));
  await settle();
  expect(api.callsTo('GET /api/metrics')).toHaveLength(2);
});

test('a failed load shows an error', async () => {
  await setup([500, { error: 'boom' }]);
  expect(screen.getByText('Failed to load metrics')).toBeInTheDocument();
});

test('an expired login signs the user out', async () => {
  const { setUser } = await setup([401, { error: 'expired' }]);
  expect(setUser).toHaveBeenCalledWith(null);
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
});
