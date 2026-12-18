/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { Card } from '../components/ui.tsx';
import { ChangePasswordForm, useSession } from '../session.tsx';
import { useApp } from '../state.tsx';
import { useConfirmedSignOut } from '../workingSet.ts';

export function AccountPage() {
  const { notify } = useApp();
  const { user, refresh } = useSession();
  const signOut = useConfirmedSignOut();
  return (
    <>
      <div className="page-head">
        <h1>My account</h1>
        <p className="lead">Your sign-in details. Your code settings, environments, projects, test cases, workflows and reports are private to you{user.role === 'admin' ? '' : ' (administrators can manage them)'}.</p>
      </div>
      <div className="grid-2">
        <Card title="Signed in as" id="account-title">
          <dl className="kv">
            <dt>User name</dt>
            <dd>{user.username}</dd>
            <dt>Display name</dt>
            <dd>{user.displayName}</dd>
            <dt>Role</dt>
            <dd>{user.role === 'admin' ? 'Administrator' : 'User'}</dd>
          </dl>
          <div className="actions start">
            <button type="button" className="btn secondary" onClick={() => void signOut()}>Sign out</button>
          </div>
        </Card>
        <section className="card">
          <ChangePasswordForm
            onChanged={async () => {
              notify('success', 'Password changed. Your other sessions were signed out.');
              await refresh();
            }}
          />
        </section>
      </div>
    </>
  );
}
