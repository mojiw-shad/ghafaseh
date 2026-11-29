import React, { useState } from 'react';
import { X } from 'lucide-react';
import {
  loginAccount,
  registerAccount,
  requestPasswordReset,
} from '../../db/sync';
import { useAppStore, useT } from '../../store/useAppStore';

export const AuthModal: React.FC = () => {
  const open = useAppStore((s) => s.authModalOpen);
  const setAuthModalOpen = useAppStore((s) => s.setAuthModalOpen);
  const onSignedIn = useAppStore((s) => s.onSignedIn);
  const showToast = useAppStore((s) => s.showToast);
  const { t } = useT();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === 'login'
          ? await loginAccount(email.trim(), password)
          : await registerAccount(email.trim(), password);
      await onSignedIn(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication error');
    } finally {
      setBusy(false);
    }
  };

  const handleForgot = async () => {
    if (!email.trim()) return;
    setBusy(true);
    try {
      await requestPasswordReset(email.trim());
      showToast({ message: t.auth.forgotSent });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--sheet-backdrop)' }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-card border border-line rounded-card max-w-md w-full p-6 shadow-float relative">
        <button
          type="button"
          onClick={() => setAuthModalOpen(false)}
          className="absolute top-4 end-4 p-2 text-ink-3 hover:text-ink rounded-full"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        <h2 className="text-lg font-bold text-ink mb-1">
          {mode === 'login' ? t.auth.title : t.auth.registerTitle}
        </h2>
        <p className="text-xs text-ink-2 mb-5">{t.onboarding.localHint}</p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1">
              {t.auth.email}
            </label>
            <input
              type="email"
              required
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-12 px-3 rounded-chip bg-paper-2 border border-line text-ink focus:outline-none focus:ring-2 focus:ring-primary"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-2 mb-1">
              {t.auth.password}
            </label>
            <input
              type="password"
              required
              minLength={8}
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full h-12 px-3 rounded-chip bg-paper-2 border border-line text-ink focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          {error && (
            <div className="text-xs text-danger bg-danger/10 border border-danger/30 rounded-chip px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full h-12 rounded-full bg-primary text-white font-semibold disabled:opacity-50"
          >
            {mode === 'login' ? t.auth.loginBtn : t.auth.registerBtn}
          </button>
        </form>

        <div className="mt-4 flex flex-col gap-2 text-xs text-center">
          <button
            type="button"
            onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
            className="text-primary-text hover:underline py-1"
          >
            {mode === 'login' ? t.auth.switchRegister : t.auth.switchLogin}
          </button>
          {mode === 'login' && (
            <button
              type="button"
              onClick={handleForgot}
              className="text-ink-3 hover:text-ink py-1"
            >
              {t.auth.forgotPassword}
            </button>
          )}
          <button
            type="button"
            onClick={() => setAuthModalOpen(false)}
            className="text-ink-2 hover:text-ink py-1"
          >
            {t.auth.continueLocal}
          </button>
        </div>
      </div>
    </div>
  );
};
