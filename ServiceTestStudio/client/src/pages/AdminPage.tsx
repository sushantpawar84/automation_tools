/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import type { AdminProject, Role, UserSummary } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { Badge, Card, Empty, ScrollRegion, Spinner } from '../components/ui.tsx';
import { useSession } from '../session.tsx';
import { useApp } from '../state.tsx';

interface UserDraft {
  id?: string;
  username: string;
  displayName: string;
  role: Role;
  password: string;
}

const EMPTY: UserDraft = { username: '', displayName: '', role: 'user', password: '' };

export function AdminPage() {
  const { notify, confirm, prompt, working } = useApp();
  const { user: me, isAdmin, actAs } = useSession();
  const uid = useId();
  const [users, setUsers] = useState<UserSummary[]>();
  const [projects, setProjects] = useState<AdminProject[]>();
  const [draft, setDraft] = useState<UserDraft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      const [u, p] = await Promise.all([api.get<UserSummary[]>('/api/admin/users'), api.get<AdminProject[]>('/api/admin/projects')]);
      setUsers(u);
      setProjects(p);
    } catch (e) {
      notify('error', (e as Error).message);
    }
  }, [notify]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  if (!isAdmin) {
    return <div className="callout warn" role="note">Only administrators can open this page.</div>;
  }

  const editing = !!draft.id;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      if (draft.id) {
        await api.put(`/api/admin/users/${encodeURIComponent(draft.id)}`, { username: draft.username, displayName: draft.displayName, role: draft.role, password: draft.password || undefined });
        notify('success', `User “${draft.username}” updated.${draft.password ? ' The new password is temporary: they must change it at next sign-in.' : ''}`);
      } else {
        await api.post('/api/admin/users', draft);
        notify('success', `User “${draft.username}” created. Give them the temporary password; they must change it at first sign-in.`);
      }
      setDraft(EMPTY);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (u: UserSummary) => {
    const ok = await confirm(
      'Delete user?',
      <p>
        <strong>{u.username}</strong> and all their data ({u.projects} projects, {u.testCaseFiles} test-case files, {u.workflows} workflows, {u.runs} runs, environments and code settings) will be deleted permanently.
      </p>,
      'Delete user',
      true,
    );
    if (!ok) return;
    try {
      await api.del(`/api/admin/users/${encodeURIComponent(u.id)}`);
      notify('success', `User “${u.username}” deleted.`);
      if (draft.id === u.id) setDraft(EMPTY);
      await load();
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  const openAs = async (ownerId: string, page = 'projects') => {
    if (working.dirty && !(await confirm('Discard unsaved changes?', 'You have unsaved test-case changes. They are lost if you switch user.', 'Discard changes', true))) return;
    window.location.hash = `/${page}`;
    await actAs(ownerId === me.id ? undefined : ownerId);
  };

  const rename = async (p: AdminProject) => {
    const name = await prompt('Rename project', <p>Project of <strong>{p.ownerName}</strong>.</p>, 'Project name', p.name, 'Rename');
    if (!name || name === p.name) return;
    try {
      await api.put(`/api/admin/projects/${encodeURIComponent(p.ownerId)}/${encodeURIComponent(p.id)}`, { name });
      notify('success', `Project renamed to “${name}”.`);
      await load();
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  const removeProject = async (p: AdminProject) => {
    if (!(await confirm('Delete project?', <p>“{p.name}” of <strong>{p.ownerName}</strong> will be deleted. Their saved test-case files and workflows are kept.</p>, 'Delete', true))) return;
    try {
      await api.del(`/api/admin/projects/${encodeURIComponent(p.ownerId)}/${encodeURIComponent(p.id)}`);
      notify('success', `Project “${p.name}” deleted.`);
      await load();
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  return (
    <>
      <div className="page-head">
        <h1>Administration</h1>
        <p className="lead">Manage users and roles, manage every user’s projects, and work on behalf of a user with <em>Act as</em>.</p>
      </div>

      <Card title={editing ? `Edit user: ${users?.find((u) => u.id === draft.id)?.username ?? ''}` : 'Add a user'} id={`${uid}-form-title`}>
        <form onSubmit={(e) => void save(e)}>
          <div className="grid-2 tight">
            <div className="field">
              <label htmlFor={`${uid}-name`}>User name</label>
              <input id={`${uid}-name`} required autoComplete="off" value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor={`${uid}-display`}>Display name <small>(optional)</small></label>
              <input id={`${uid}-display`} value={draft.displayName} onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor={`${uid}-role`}>Role</label>
              <select id={`${uid}-role`} value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as Role })}>
                <option value="user">User: own code, environments, projects, test cases and workflows</option>
                <option value="admin">Administrator: also manages users and all projects</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor={`${uid}-pw`}>{editing ? 'Reset password' : 'Temporary password'} {editing && <small>(leave empty to keep)</small>}</label>
              <input id={`${uid}-pw`} type="password" autoComplete="new-password" required={!editing} minLength={8} value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} aria-describedby={`${uid}-pw-hint`} />
              <small id={`${uid}-pw-hint`}>At least 8 characters. The user must replace it at the next sign-in.</small>
            </div>
          </div>
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="actions start">
            <button type="submit" className="btn primary" disabled={busy}>{editing ? 'Save user' : 'Add user'}</button>
            {editing && <button type="button" className="btn secondary" onClick={() => { setDraft(EMPTY); setError(undefined); }}>Cancel</button>}
          </div>
        </form>
      </Card>

      <Card title="Users" id={`${uid}-users-title`}>
        {!users ? (
          <Spinner label="Loading users…" />
        ) : (
          <ScrollRegion label="Users">
            <table className="table">
              <thead>
                <tr><th>User name</th><th>Display name</th><th>Role</th><th>Owns</th><th><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      {u.username} {u.id === me.id && <Badge tone="info">You</Badge>} {u.mustChangePassword && <Badge tone="warn">Password change pending</Badge>}
                    </td>
                    <td>{u.displayName}</td>
                    <td>{u.role === 'admin' ? 'Administrator' : 'User'}</td>
                    <td className="muted owns">
                      {u.projects} project(s) · {u.testCaseFiles} test-case file(s) · {u.workflows} workflow(s) · {u.runs} run(s)
                    </td>
                    <td className="actions-cell">
                      <span className="row-actions">
                        <button type="button" className="btn small secondary" aria-label={`Edit ${u.username}`} onClick={() => { setError(undefined); setDraft({ id: u.id, username: u.username, displayName: u.displayName === u.username ? '' : u.displayName, role: u.role, password: '' }); }}>Edit</button>
                        {u.id !== me.id && <button type="button" className="btn small secondary" aria-label={`Act as ${u.username}`} onClick={() => void openAs(u.id, 'home')}>Act as</button>}
                        {u.id !== me.id && <button type="button" className="btn small danger-outline" aria-label={`Delete ${u.username}`} onClick={() => void remove(u)}>Delete</button>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </Card>

      <Card title="All projects" id={`${uid}-projects-title`}>
        {!projects ? (
          <Spinner label="Loading projects…" />
        ) : projects.length === 0 ? (
          <Empty>No user has imported a project yet.</Empty>
        ) : (
          <ScrollRegion label="All projects">
            <table className="table">
              <thead>
                <tr><th>Owner</th><th>Project</th><th>Services</th><th>Operations</th><th>Updated</th><th><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {projects.map((p) => (
                  <tr key={`${p.ownerId}/${p.id}`}>
                    <td>{p.ownerName}</td>
                    <td>{p.name}</td>
                    <td>{p.services}</td>
                    <td>{p.operations}</td>
                    <td>{new Date(p.updatedAt).toLocaleString()}</td>
                    <td className="actions-cell">
                      <span className="row-actions">
                        <button type="button" className="btn small secondary" aria-label={`Open ${p.name} as ${p.ownerName}`} onClick={() => void openAs(p.ownerId)}>Open</button>
                        <button type="button" className="btn small secondary" aria-label={`Rename ${p.name}`} onClick={() => void rename(p)}>Rename</button>
                        <button type="button" className="btn small danger-outline" aria-label={`Delete ${p.name} of ${p.ownerName}`} onClick={() => void removeProject(p)}>Delete</button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </Card>
    </>
  );
}
