import React from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Profile from './Profile';
import { renderAt, mockApi, settle, USER, SIDEBAR_API } from '../test/helpers';

const PROFILE = { username: 'alice', email: 'alice@example.com', bio: null, avatar_url: null,
                  created_at: 1798600000, total_hints: 11, total_sessions: 3 };
const PICTURE = 'data:image/jpeg;base64,AAAA';

async function setup(profile = PROFILE, extra = {}, user = USER) {
  const setUser = jest.fn();
  const api = mockApi({ ...SIDEBAR_API, 'GET /api/profile': profile, ...extra });
  renderAt(<Profile user={user} setUser={setUser} history={{ version: 0 }} />, { route: '/profile' });
  await settle();
  return { api, setUser };
}

const card = title => screen.getByText(title, { selector: '.section-title' }).closest('.section-card');

// ── Details ───────────────────────────────────────────────────────────────────

test('shows the account details and totals', async () => {
  await setup();
  expect(screen.getByText('alice@example.com')).toBeInTheDocument();
  expect(screen.getByText(/Member since/)).toBeInTheDocument();
  expect(screen.getByText('11')).toBeInTheDocument();
  expect(screen.getByText('Hints received')).toBeInTheDocument();
  expect(screen.getByText('No bio yet.')).toBeInTheDocument();
});

test('an expired login signs the user out', async () => {
  const { setUser } = await setup([401, { error: 'expired' }]);
  expect(setUser).toHaveBeenCalledWith(null);
});

// ── Bio ───────────────────────────────────────────────────────────────────────

test('adding a bio saves it', async () => {
  const { api } = await setup(PROFILE, { 'PATCH /api/profile': { success: true } });
  await userEvent.click(screen.getByRole('button', { name: 'Add bio' }));
  await userEvent.type(screen.getByPlaceholderText('Tell us about yourself…'), 'Learning Python');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Bio updated!')).toBeInTheDocument();
  expect(screen.getByText('Learning Python')).toBeInTheDocument();
  expect(api.callsTo('PATCH /api/profile')[0].body).toEqual({ bio: 'Learning Python' });
});

test('cancelling a bio edit keeps the old bio', async () => {
  const { api } = await setup({ ...PROFILE, bio: 'Old bio' });
  await userEvent.click(screen.getByRole('button', { name: 'Edit bio' }));
  await userEvent.type(screen.getByPlaceholderText('Tell us about yourself…'), ' changed');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByText('Old bio')).toBeInTheDocument();
  expect(api.callsTo('PATCH /api/profile')).toHaveLength(0);
});

// ── Picture ───────────────────────────────────────────────────────────────────

test('with no picture, offers to upload one', async () => {
  await setup();
  expect(screen.getByRole('button', { name: 'Upload picture' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  expect(document.querySelector('input[type="file"]')).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp');
});

test('with a picture, shows it and offers to change or remove it', async () => {
  await setup({ ...PROFILE, avatar_url: PICTURE });
  expect(document.querySelector('.avatar-circle img')).toHaveAttribute('src', PICTURE);
  expect(screen.getByRole('button', { name: 'Change picture' })).toBeInTheDocument();
});

test('removing the picture clears it for the sidebar too', async () => {
  const user = { ...USER, avatar: PICTURE };
  const { api, setUser } = await setup({ ...PROFILE, avatar_url: PICTURE }, { 'PATCH /api/profile': { success: true } }, user);
  await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
  expect(await screen.findByText('Profile picture removed.')).toBeInTheDocument();
  expect(api.callsTo('PATCH /api/profile')[0].body).toEqual({ avatar_url: null });
  expect(setUser).toHaveBeenCalledWith({ ...user, avatar: null });
});

test('a file that is not an image is refused before upload', async () => {
  const { api } = await setup();
  const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
  await userEvent.upload(document.querySelector('input[type="file"]'), file, { applyAccept: false });
  expect(await screen.findByText('Choose a PNG, JPEG or WebP image.')).toBeInTheDocument();
  expect(api.callsTo('PATCH /api/profile')).toHaveLength(0);
});

// ── Password ──────────────────────────────────────────────────────────────────

async function openPasswordForm() {
  await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
  const form = card('Security');
  const [current] = within(form).getAllByPlaceholderText('••••••••');
  return { form, current,
    next:    within(form).getByPlaceholderText('At least 8 characters'),
    confirm: within(form).getByPlaceholderText('Same password again'),
    submit:  within(form).getByRole('button', { name: 'Update password' }) };
}

test('a new password that is too short or does not match is refused', async () => {
  const { api } = await setup();
  const f = await openPasswordForm();
  await userEvent.type(f.current, 'old-password');
  await userEvent.type(f.next, 'short');
  await userEvent.type(f.confirm, 'short');
  await userEvent.click(f.submit);
  expect(screen.getByText('New password must be at least 8 characters')).toBeInTheDocument();

  await userEvent.clear(f.next);    await userEvent.type(f.next, 'a-new-password');
  await userEvent.clear(f.confirm); await userEvent.type(f.confirm, 'a-different-one');
  await userEvent.click(f.submit);
  expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
  expect(api.callsTo('POST /api/profile/change-password')).toHaveLength(0);
});

test('changing the password stores the fresh token', async () => {
  const { api, setUser } = await setup(PROFILE, { 'POST /api/profile/change-password': { success: true, token: 'fresh-token' } });
  const f = await openPasswordForm();
  await userEvent.type(f.current, 'old-password');
  await userEvent.type(f.next, 'a-new-password');
  await userEvent.type(f.confirm, 'a-new-password');
  await userEvent.click(f.submit);
  expect(await screen.findByText('Password changed. Other devices have been signed out.')).toBeInTheDocument();
  expect(api.callsTo('POST /api/profile/change-password')[0].body).toEqual({ current_password: 'old-password', new_password: 'a-new-password' });
  expect(setUser).toHaveBeenCalledWith({ ...USER, token: 'fresh-token' });
});

test('a wrong current password shows the server message', async () => {
  await setup(PROFILE, { 'POST /api/profile/change-password': [401, { error: 'Current password is incorrect' }] });
  const f = await openPasswordForm();
  await userEvent.type(f.current, 'wrong');
  await userEvent.type(f.next, 'a-new-password');
  await userEvent.type(f.confirm, 'a-new-password');
  await userEvent.click(f.submit);
  expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
});

// ── Deleting the account ──────────────────────────────────────────────────────

async function goToFinalStep() {
  const section = card('Delete account');
  await userEvent.click(within(section).getByRole('button', { name: 'Delete account' }));
  await userEvent.click(within(section).getByRole('button', { name: 'Delete my account' }));
  return section;
}

test('the first step says what will be deleted and can be cancelled', async () => {
  const { api } = await setup();
  const section = card('Delete account');
  await userEvent.click(within(section).getByRole('button', { name: 'Delete account' }));
  expect(within(section).getByText(/your 11 hints/)).toHaveTextContent('your 3 sessions');
  await userEvent.click(within(section).getByRole('button', { name: 'Cancel' }));
  expect(within(section).getByRole('button', { name: 'Delete account' })).toBeInTheDocument();
  expect(api.callsTo('DELETE /api/profile')).toHaveLength(0);
});

test('the final step needs a password before the button works', async () => {
  const { api } = await setup();
  const section = await goToFinalStep();
  expect(within(section).getByText(/Are you sure\? This cannot be undone/)).toBeInTheDocument();
  expect(within(section).getByRole('button', { name: 'Yes, delete everything' })).toBeDisabled();
  await userEvent.click(within(section).getByRole('button', { name: 'No, keep my account' }));
  expect(within(section).getByRole('button', { name: 'Delete account' })).toBeInTheDocument();
  expect(api.callsTo('DELETE /api/profile')).toHaveLength(0);
});

test('a wrong password shows an error and deletes nothing', async () => {
  const { setUser } = await setup(PROFILE, { 'DELETE /api/profile': [403, { error: 'Password is incorrect' }] });
  const section = await goToFinalStep();
  await userEvent.type(within(section).getByPlaceholderText('••••••••'), 'wrong');
  await userEvent.click(within(section).getByRole('button', { name: 'Yes, delete everything' }));
  expect(await within(section).findByText('Password is incorrect')).toBeInTheDocument();
  expect(setUser).not.toHaveBeenCalled();
  expect(screen.getByTestId('location')).toHaveTextContent('/profile');
});

test('the right password deletes the account and signs out with a message', async () => {
  const { api, setUser } = await setup(PROFILE, { 'DELETE /api/profile': { success: true } });
  const section = await goToFinalStep();
  await userEvent.type(within(section).getByPlaceholderText('••••••••'), 'my-password');
  await userEvent.click(within(section).getByRole('button', { name: 'Yes, delete everything' }));
  await settle();
  expect(api.callsTo('DELETE /api/profile')[0].body).toEqual({ password: 'my-password' });
  expect(setUser).toHaveBeenCalledWith(null);
  expect(window.sessionStorage.getItem('symbi_notice')).toBe('Your account and all its data were deleted.');
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
});
