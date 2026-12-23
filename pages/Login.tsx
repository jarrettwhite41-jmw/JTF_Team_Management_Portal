import React, { useState } from 'react';
import { authService } from '../services/authService';

export const Login: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isResetMode, setIsResetMode] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetNotice(null);
    setIsSubmitting(true);

    if (isResetMode) {
      const result = await authService.requestPasswordReset(email.trim());
      if (!result.success) {
        setError(result.error || 'Unable to send temporary password.');
      } else {
        setResetNotice('If an active account exists for that email, a temporary password has been sent. Check your inbox and sign in with it to choose your own password.');
      }
      setIsSubmitting(false);
      return;
    }

    const result = await authService.signIn(email.trim(), password);
    if (!result.success) {
      setError(result.error || 'Unable to sign in.');
    }

    setIsSubmitting(false);
  };

  return (
    <div className="h-screen w-screen flex items-center justify-center bg-slate-100 p-6">
      <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-xl p-8">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="bg-slate-900 rounded-lg p-3 mb-4 w-full flex justify-center">
            <img src="/logo.png" alt="Just The Funny" className="h-10 w-auto object-contain" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mb-1">
            {isResetMode ? 'Reset Password' : 'Team Portal Login'}
          </h1>
          <p className="text-sm text-slate-500">
            {isResetMode
              ? 'Enter the email address assigned to your account by Team.'
              : 'Sign in with your assigned team account.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium text-gray-700 mb-1">Email</label>
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="name@example.com"
              title="Email"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary-300"
              required
            />
          </div>

          {!isResetMode && (
            <div>
              <label htmlFor="login-password" className="block text-sm font-medium text-gray-700 mb-1">Password</label>
              <input
                id="login-password"
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Enter your password"
                title="Password"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary-300"
                required
              />
            </div>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}
          {resetNotice && (
            <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg p-2.5">
              {resetNotice}
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full px-4 py-2 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {isSubmitting
              ? (isResetMode ? 'Sending...' : 'Signing In...')
              : (isResetMode ? 'Send Temporary Password' : 'Sign In')}
          </button>

          {!isResetMode && (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={async () => {
                setError(null);
                setIsSubmitting(true);
                const res = await authService.signInWithGoogle();
                if (!res.success) {
                  setError(res.error || 'Unable to start Google sign-in.');
                  setIsSubmitting(false);
                }
              }}
              className="w-full px-4 py-2 rounded-lg border border-gray-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-60"
            >
              Continue with Google
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setIsResetMode((prev) => !prev);
              setError(null);
              setResetNotice(null);
            }}
            className="w-full text-center text-xs font-semibold text-blue-600 hover:underline pt-1"
          >
            {isResetMode ? '← Back to Sign In' : 'Forgot password?'}
          </button>
        </form>
      </div>
    </div>
  );
};
