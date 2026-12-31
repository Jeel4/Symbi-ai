import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import SignUp from './SignUp';
import { renderAt } from '../test/helpers';

jest.mock('axios');

async function fill({ username = 'alice', email = 'alice@example.com', password = 'a-good-password', confirm } = {}) {
  if (username) await userEvent.type(screen.getByPlaceholderText('jeel_patel'), username);
  if (email)    await userEvent.type(screen.getByPlaceholderText('you@example.com'), email);
  if (password) await userEvent.type(screen.getByPlaceholderText('At least 8 characters'), password);
  const second = confirm === undefined ? password : confirm;
  if (second)   await userEvent.type(screen.getByPlaceholderText('Same password again'), second);
  await userEvent.click(screen.getByRole('button', { name: /create account/i }));
}

test.each([
  [{ username: '' },                          'Please fill in all fields.'],
  [{ email: 'not-an-email' },                 'Enter a valid email address.'],
  [{ password: 'short', confirm: 'short' },   'Password must be at least 8 characters.'],
  [{ confirm: 'a-different-password' },       'Passwords do not match.'],
])('rejects bad input before contacting the server: %j', async (fields, message) => {
  renderAt(<SignUp setUser={jest.fn()} />, { route: '/signup' });
  await fill(fields);
  expect(screen.getByText(message)).toBeInTheDocument();
  expect(axios.post).not.toHaveBeenCalled();
});

test('a successful sign-up goes to the sign-in page without signing in', async () => {
  axios.post.mockResolvedValue({ data: { success: true, username: 'alice', token: 'tok' } });
  const setUser = jest.fn();
  renderAt(<SignUp setUser={setUser} />, { route: '/signup' });
  await fill();

  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/));
  expect(axios.post).toHaveBeenCalledWith(expect.stringMatching(/\/register$/),
    { username: 'alice', email: 'alice@example.com', password: 'a-good-password' });
  expect(setUser).not.toHaveBeenCalled();
  expect(JSON.parse(screen.getByTestId('location-state').textContent)).toEqual({
    notice: 'Account created. Sign in to continue.', email: 'alice@example.com',
  });
});

test('a server error is shown and the user stays on the page', async () => {
  axios.post.mockRejectedValue({ response: { status: 409, data: { error: 'Username or email already exists' } } });
  renderAt(<SignUp setUser={jest.fn()} />, { route: '/signup' });
  await fill();
  expect(await screen.findByText('Username or email already exists')).toBeInTheDocument();
  expect(screen.getByTestId('location')).toHaveTextContent('/signup');
});

test('"Sign in" opens the sign-in page', async () => {
  renderAt(<SignUp setUser={jest.fn()} />, { route: '/signup' });
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
});
