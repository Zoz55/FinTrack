import type { SupabaseClient } from '@supabase/supabase-js';

type RegistrationClient = Pick<SupabaseClient['auth'], 'signUp' | 'resend'>;
type Registration = { email: string; password: string; repeat: string } | { email: string };

export async function requestConfirmation(auth: RegistrationClient, form: Registration) {
  const email = form.email.trim();
  if ('password' in form) {
    if (form.password.length < 12) return 'Use at least 12 characters for your password.';
    if (form.password !== form.repeat) return 'The passwords don’t match. Check both fields.';
  }
  // Use the project's configured site URL, never a caller-provided redirect.
  const { error } = 'password' in form
    ? await auth.signUp({ email, password: form.password })
    : await auth.resend({ type: 'signup', email });
  if (!error) return '';
  switch (error.code) {
    case 'weak_password': return 'Choose a stronger password with at least 12 characters.';
    case 'email_address_invalid': return 'Check your email address and try again.';
    case 'email_address_not_authorized':
      return 'This address can’t receive confirmation emails until the site owner connects an email provider.';
    case 'signup_disabled': return 'New accounts are temporarily unavailable.';
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit': return 'Too many requests. Wait before requesting another email.';
    case 'user_already_exists':
    case 'email_exists': return ''; // Same confirmation guidance for existing accounts.
    default: return 'Could not send a confirmation email. Try again later or contact the site owner.';
  }
}

// Links confirm the address at Supabase. Never start a session from a link
// supplied by another browser. The recipient signs in with their own password.
export function confirmationNotice(hash: string) {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  if (params.has('error') || params.has('error_code')) {
    return 'This link is invalid or expired. Sign in to request a new confirmation email.';
  }
  if (params.has('access_token') || params.has('refresh_token')) {
    return 'Email confirmation finished. Sign in with your password to continue.';
  }
  return '';
}
