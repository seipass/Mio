import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ArrowRight, ShieldCheck, Loader2 } from 'lucide-react';
import type { AuthStatus } from '@mio/shared';
import { MioLogo } from './MioLogo';
import { api, ApiError } from '../lib/api';

interface AuthScreenProps {
  status: AuthStatus;
  onAuthenticated: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ status, onAuthenticated }) => {
  const isSetup = !status.initialized;
  const [ownerName, setOwnerName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSetup) {
      if (password.length < 8) {
        setError('パスワードは8文字以上で設定してください。');
        return;
      }
      if (password !== confirmPassword) {
        setError('確認用パスワードが一致しません。');
        return;
      }
    } else if (!password) {
      setError('パスワードを入力してください。');
      return;
    }

    setSubmitting(true);
    try {
      if (isSetup) {
        await api.setupAuth({
          password,
          ownerName: ownerName.trim() || undefined,
        });
      } else {
        await api.login({ password, rememberMe });
      }
      onAuthenticated();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('認証に失敗しました。接続状態を確認してください。');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-full w-full items-center justify-center overflow-y-auto bg-[var(--mio-bg)] px-4 py-12">
      <div className="animate-mio-fade w-full max-w-[400px]">
        <div className="rounded-[14px] border border-[var(--mio-border)] bg-[var(--mio-surface)] p-7 sm:p-8">
          <div className="flex flex-col items-start">
            <MioLogo size={40} />
            <h1 className="mt-6 text-[24px] font-semibold tracking-[-0.03em] leading-tight text-[var(--mio-text)]">
              {isSetup ? 'Mioへようこそ' : 'おかえりなさい'}
            </h1>
            <p className="mt-2 text-[15px] leading-relaxed text-[var(--mio-text-secondary)]">
              {isSetup
                ? '専用パスワードを設定して、あなただけのMioを始めましょう。'
                : `${status.ownerName ? `${status.ownerName}さんの` : 'あなた専用の'}Mioはロックされています。`}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-7 space-y-4">
            {isSetup && (
              <div>
                <label
                  htmlFor="mio-owner-name"
                  className="mb-1.5 block text-[13px] font-medium text-[var(--mio-text-secondary)]"
                >
                  お名前・呼び名（任意）
                </label>
                <input
                  id="mio-owner-name"
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="例: たくや"
                  autoComplete="name"
                  className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3.5 py-2.5 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)]"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="mio-password"
                className="mb-1.5 block text-[13px] font-medium text-[var(--mio-text-secondary)]"
              >
                {isSetup ? '新しいパスワード（8文字以上）' : 'パスワード'}
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--mio-text-muted)]" />
                <input
                  id="mio-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  autoFocus
                  className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] py-2.5 pr-11 pl-10 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="mio-press absolute top-1/2 right-2 -translate-y-1/2 rounded-[8px] p-1.5 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
                  aria-label={showPassword ? 'パスワードを隠す' : 'パスワードを表示'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="mio-password-confirm"
                  className="mb-1.5 block text-[13px] font-medium text-[var(--mio-text-secondary)]"
                >
                  パスワードの確認
                </label>
                <div className="relative">
                  <ShieldCheck className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--mio-text-muted)]" />
                  <input
                    id="mio-password-confirm"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="もう一度入力"
                    autoComplete="new-password"
                    className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] py-2.5 pr-3.5 pl-10 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)]"
                  />
                </div>
              </div>
            )}

            {!isSetup && (
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[var(--mio-text-secondary)] select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--mio-border-strong)] accent-[var(--mio-accent)]"
                />
                <span>この端末でログイン状態を保持する</span>
              </label>
            )}

            {error && (
              <div className="rounded-[10px] border border-[var(--mio-danger)]/25 bg-[var(--mio-danger-soft)] px-3.5 py-2.5 text-[13px] leading-snug text-[var(--mio-danger)]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mio-press mt-2 inline-flex w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--mio-ink)] px-4 py-2.5 text-[15px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-55"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  確認中…
                </>
              ) : (
                <>
                  {isSetup ? 'パスワードを設定してはじめる' : 'ロックを解除'}
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        </div>

        <p className="mt-5 text-center text-[13px] text-[var(--mio-text-muted)]">
          データはあなたのPC内に安全に保存されます
        </p>
      </div>
    </div>
  );
};
