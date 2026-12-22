/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { createContext, useCallback, useContext, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import type { SessionInfo, UserInfo } from '../../shared/types.ts';
import { api, AUTH_EVENT, getActAs, setActAs } from './api.ts';
import { clearStudioLibrary } from './state.tsx';

interface Session {
  user: UserInfo;
  /** User whose data is shown; differs from `user` while an administrator acts for someone. */
  owner: UserInfo;
  actingAs?: UserInfo;
  isAdmin: boolean;
  signOut: () => Promise<void>;
  actAs: (userId: string | undefined) => Promise<void>;
  refresh: () => Promise<void>;
}

const SessionCtx = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionCtx);
  if (!s) throw new Error('useSession must be used inside SessionGate');
  return s;
}

/** Shows the sign-in or password-change screen until the user is fully signed in, then renders `children(ownerId, userId)`. */
export function SessionGate({ children }: { children: (ownerId: string, userId: string) => ReactNode }) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'signedOut' } | { status: 'signedIn'; info: SessionInfo }>({ status: 'loading' });
  const [message, setMessage] = useState<string>();

  const refresh = useCallback(async () => {
    try {
      const info = await api.get<SessionInfo>('/api/auth/me');
      // An admin's "act as" choice is meaningless for anyone else (e.g. after signing in as another user).
      if (getActAs() && (info.user.role !== 'admin' || !info.actingAs)) setActAs(undefined);
      setState({ status: 'signedIn', info: info.user.role === 'admin' ? info : { user: info.user } });
    } catch (err) {
      const reason = (err as { details?: { reason?: string } }).details?.reason;
      if (reason === 'actAsMissing') {
        setActAs(undefined);
        return refresh();
      }
      setState({ status: 'signedOut' });
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onAuth = (e: Event) => {
      const reason = (e as CustomEvent<string>).detail;
      if (reason === 'unauthenticated') setMessage('Your session has ended. Please sign in again.');
      if (reason === 'actAsMissing') setActAs(undefined);
      void refresh();
    };
    window.addEventListener(AUTH_EVENT, onAuth);
    return () => window.removeEventListener(AUTH_EVENT, onAuth);
  }, [refresh]);

  const signOut = useCallback(async () => {
    await api.post('/api/auth/logout').catch(() => undefined);
    setActAs(undefined);
    clearStudioLibrary();
    setMessage('You have signed out.');
    setState({ status: 'signedOut' });
  }, []);

  const actAs = useCallback(
    async (userId: string | undefined) => {
      setActAs(userId);
      await refresh();
    },
    [refresh],
  );

  if (state.status === 'loading') return <div className="auth-screen"><p className="muted">Loading…</p></div>;
  if (state.status === 'signedOut') {
    return (
      <SignIn
        message={message}
        onSignedIn={async (userId) => {
          setMessage(undefined);
          setActAs(undefined);
          // Another user's Studio Library must never show up in this tab.
          clearStudioLibrary(userId);
          await refresh();
        }}
      />
    );
  }
  const { user, actingAs } = state.info;
  if (user.mustChangePassword) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <Brand />
          <ChangePasswordForm firstTime onChanged={refresh} onCancel={signOut} />
        </div>
      </div>
    );
  }
  const owner = actingAs ?? user;
  const value: Session = { user, owner, actingAs, isAdmin: user.role === 'admin', signOut, actAs, refresh };
  return <SessionCtx.Provider value={value}>{children(owner.id, user.id)}</SessionCtx.Provider>;
}

function Brand() {
  return (
    <div className="brand auth-brand">
      <span className="logo" aria-hidden="true">⧉</span>
      <span>Service Test Studio</span>
    </div>
  );
}

function SignIn({ message, onSignedIn }: { message?: string; onSignedIn: (userId: string) => Promise<void> }) {
  const uid = useId();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    document.title = 'Sign in · Service Test Studio';
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const { user } = await api.post<SessionInfo>('/api/auth/login', { username, password });
      await onSignedIn(user.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="auth-screen">
      <div className="auth-card">
        <Brand />
        <h1>Sign in</h1>
        {message && <p className="callout info" role="status">{message}</p>}
        <form onSubmit={(e) => void submit(e)}>
          <div className="field">
            <label htmlFor={`${uid}-user`}>User name</label>
            <input id={`${uid}-user`} autoComplete="username" required autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`${uid}-pw`}>Password</label>
            <input id={`${uid}-pw`} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="actions">
            <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </div>
        </form>
        <p className="muted auth-hint">First start? Sign in as <code>admin</code> with the one-time password <code>admin</code>; you will be asked to choose a new password.</p>
      </div>
    </main>
  );
}

export function ChangePasswordForm({ firstTime = false, onChanged, onCancel }: { firstTime?: boolean; onChanged: () => Promise<void> | void; onCancel?: () => void }) {
  const uid = useId();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== repeat) {
      setError('The new passwords do not match.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await api.post('/api/auth/password', { currentPassword: current, newPassword: next });
      setCurrent('');
      setNext('');
      setRepeat('');
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} aria-labelledby={`${uid}-title`}>
      <h2 id={`${uid}-title`}>{firstTime ? 'Choose a new password' : 'Change password'}</h2>
      {firstTime && <p className="callout warn" role="note">Your password is temporary. Choose your own password to continue.</p>}
      <div className="field">
        <label htmlFor={`${uid}-cur`}>{firstTime ? 'Temporary password' : 'Current password'}</label>
        <input id={`${uid}-cur`} type="password" autoComplete="current-password" required autoFocus={firstTime} value={current} onChange={(e) => setCurrent(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${uid}-new`}>New password</label>
        <input id={`${uid}-new`} type="password" autoComplete="new-password" required minLength={10} value={next} onChange={(e) => setNext(e.target.value)} aria-describedby={`${uid}-hint`} />
        <small id={`${uid}-hint`}>At least 10 characters, not containing your user name; avoid common words like “password”.</small>
      </div>
      <div className="field">
        <label htmlFor={`${uid}-rep`}>Repeat new password</label>
        <input id={`${uid}-rep`} type="password" autoComplete="new-password" required minLength={10} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="actions">
        {onCancel && <button type="button" className="btn secondary" onClick={onCancel}>Sign out</button>}
        <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      </div>
    </form>
  );
}
