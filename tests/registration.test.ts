import { expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import { confirmationNotice, requestConfirmation } from '../src/lib/registration';

const account = { email: ' test@example.invalid ', password: 'test-password', repeat: 'test-password' };

function fixture(code?: string) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const {auth} = createClient('https://example.supabase.co', 'test', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) });
      return Response.json(code ? { code, msg: 'private detail' } : {}, {
        status: code ? 422 : 200, headers: { 'X-Supabase-Api-Version': '2024-01-01' }
      });
    }, {preconnect: fetch.preconnect}) }
  });
  return {auth, calls};
}

test('sign-up validates both passwords before making a request', async () => {
  const {auth, calls} = fixture();
  expect(await requestConfirmation(auth, {...account, password:'short'})).toContain('12');
  expect(await requestConfirmation(auth, {...account, repeat:'different'})).toContain('match');
  expect(calls).toHaveLength(0);
});

test('sign-up and resend use Supabase Auth, without passing the repeated password or an OAuth redirect', async () => {
  const {auth,calls} = fixture();
  expect(await requestConfirmation(auth, account)).toBe('');
  expect(await requestConfirmation(auth, {email:account.email})).toBe('');
  expect(calls[0].path).toBe('/auth/v1/signup');
  expect(calls[0].body).toMatchObject({email:'test@example.invalid', password:account.password});
  expect(calls[0].body).not.toHaveProperty('repeat');
  expect(calls[1].path).toBe('/auth/v1/resend');
  expect(calls[1].body).toMatchObject({type:'signup', email:'test@example.invalid'});
  expect(calls[1].body).not.toHaveProperty('password');
});

test('registration gives safe confirmation and delivery feedback', async () => {
  for (const [code, text] of Object.entries({
    email_address_not_authorized: 'email provider', over_email_send_rate_limit: 'Wait',
    signup_disabled: 'temporarily', unexpected_failure: 'Try again'
  })) {
    const error = await requestConfirmation(fixture(code).auth, account);
    expect(error).toContain(text);
    expect(error).not.toContain('private detail');
  }
  expect(await requestConfirmation(fixture('user_already_exists').auth, account)).toBe('');
  expect(confirmationNotice('#access_token=private&refresh_token=private&type=signup')).toContain('Sign in');
  expect(confirmationNotice('#error=access_denied&error_code=otp_expired')).toContain('expired');
  expect(confirmationNotice('#overview')).toBe('');
});
