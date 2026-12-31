import React from 'react';
import { screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import Login from './Login';
import { renderAt } from '../test/helpers';

jest.mock('axios');

const emailBox    = () => screen.getByPlaceholderText('you@example.com');
const passwordBox = () => screen.getByPlaceholderText('••••••••');
const submit      = () => screen.getByRole('button', { name: /sign in/i });

async function fillAndSubmit(email = 'alice@example.com', password = 'a-good-password') {
  await userEvent.type(emailBox(), email);
  await userEvent.type(passwordBox(), password);
  await userEvent.click(submit());
}

test('shows the sign-in form and the current AI model', () => {
  renderAt(<Login setUser={jest.fn()} />);
  expect(screen.getByText('Welcome back')).toBeInTheDocument();
  expect(screen.getByText('GPT-OSS 120B via Groq')).toBeInTheDocument();
  expect(screen.queryByText(/LLaMA/i)).not.toBeInTheDocument();
});

test('asks for both fields before contacting the server', async () => {
  renderAt(<Login setUser={jest.fn()} />);
  await userEvent.click(submit());
  expect(screen.getByText('Please fill in all fields.')).toBeInTheDocument();
  expect(axios.post).not.toHaveBeenCalled();
});

test('a successful sign-in stores the user and opens the question page', async () => {
  axios.post.mockResolvedValue({ data: { success: true, username: 'alice', token: 'tok-1', avatar_url: 'data:image/png;base64,AAA' } });
  const setUser = jest.fn();
  renderAt(<Login setUser={setUser} />);
  await fillAndSubmit();

  await waitFor(() => expect(setUser).toHaveBeenCalledWith({ username: 'alice', token: 'tok-1', avatar: 'data:image/png;base64,AAA' }));
  expect(axios.post).toHaveBeenCalledWith(expect.stringMatching(/\/login$/), { email: 'alice@example.com', password: 'a-good-password' });
  expect(screen.getByTestId('location')).toHaveTextContent('/hint');
});

test('a user with no picture is stored with avatar null', async () => {
  axios.post.mockResolvedValue({ data: { success: true, username: 'alice', token: 'tok-1', avatar_url: null } });
  const setUser = jest.fn();
  renderAt(<Login setUser={setUser} />);
  await fillAndSubmit();
  await waitFor(() => expect(setUser).toHaveBeenCalledWith({ username: 'alice', token: 'tok-1', avatar: null }));
});

test('wrong credentials show the server message and stay on the page', async () => {
  axios.post.mockRejectedValue({ response: { status: 401, data: { error: 'Invalid credentials' } } });
  const setUser = jest.fn();
  renderAt(<Login setUser={setUser} />);
  await fillAndSubmit();

  expect(await screen.findByText('Invalid credentials')).toBeInTheDocument();
  expect(setUser).not.toHaveBeenCalled();
  expect(screen.getByTestId('location')).toHaveTextContent('/');
});

test('being rate limited shows a countdown and blocks the form', async () => {
  jest.useFakeTimers();
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  axios.post.mockRejectedValue({ response: { status: 429, data: { error: 'Too many', retry_after: 3 } } });
  renderAt(<Login setUser={jest.fn()} />);
  await user.type(emailBox(), 'alice@example.com');
  await user.type(passwordBox(), 'x');
  await user.click(submit());

  expect(await screen.findByText('Wait 3s before trying again')).toBeInTheDocument();
  expect(emailBox()).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Wait 3s' })).toBeDisabled();

  act(() => { jest.advanceTimersByTime(3100); });
  await waitFor(() => expect(emailBox()).not.toBeDisabled());
  jest.useRealTimers();
});

test('shows the message and email passed on from sign-up', () => {
  renderAt(<Login setUser={jest.fn()} />, { state: { notice: 'Account created. Sign in to continue.', email: 'new@example.com' } });
  expect(screen.getByText('Account created. Sign in to continue.')).toBeInTheDocument();
  expect(emailBox()).toHaveValue('new@example.com');
  expect(passwordBox()).toHaveValue('');
});

test('shows a one-time message left by account deletion, then clears it', async () => {
  window.sessionStorage.setItem('symbi_notice', 'Your account and all its data were deleted.');
  renderAt(<Login setUser={jest.fn()} />);
  expect(await screen.findByText('Your account and all its data were deleted.')).toBeInTheDocument();
  expect(window.sessionStorage.getItem('symbi_notice')).toBeNull();
});

test('"Create one" opens the sign-up page', async () => {
  renderAt(<Login setUser={jest.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Create one' }));
  expect(screen.getByTestId('location')).toHaveTextContent('/signup');
});
