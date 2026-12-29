/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useRef, useState } from 'react';
import { CodebaseSetup } from './components/CodebaseSetup.tsx';
import { Dialog, Notices } from './components/ui.tsx';
import { UpdateBanner } from './components/UpdateBanner.tsx';
import { ThemePicker } from './components/ThemePicker.tsx';
import { useSession } from './session.tsx';
import { OPEN_WITHOUT_CODEBASE, useApp, type Page } from './state.tsx';
import { useConfirmedSignOut } from './workingSet.ts';
import { AccountPage } from './pages/AccountPage.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { ServicesPage } from './pages/ServicesPage.tsx';
import { TestCasesPage } from './pages/TestCasesPage.tsx';
import { GeneratePage } from './pages/GeneratePage.tsx';
import { RunPage } from './pages/RunPage.tsx';
import { RunWorkflowPage } from './pages/RunWorkflowPage.tsx';
import { WorkflowsPage } from './pages/WorkflowsPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { EnvironmentsPage } from './pages/EnvironmentsPage.tsx';

const NAV: Array<{ page: Page; label: string; icon: string; hint: string; adminOnly?: boolean }> = [
  { page: 'home', label: 'Get started', icon: '⌂', hint: 'Guided workflow' },
  { page: 'projects', label: 'Projects', icon: '⇪', hint: 'Import SoapUI projects or add a WSDL' },
  { page: 'services', label: 'Services', icon: '☰', hint: 'Browse services and operations' },
  { page: 'testcases', label: 'Test cases', icon: '✎', hint: 'Create, order, enable and save tests' },
  { page: 'generate', label: 'Generate from code', icon: '⚙', hint: 'Suggest tests from source code' },
  { page: 'run', label: 'Run tests', icon: '▶', hint: 'Execute selected test cases' },
  { page: 'workflows', label: 'Workflows', icon: '⛓', hint: 'Chain test cases of several services' },
  { page: 'runworkflow', label: 'Run workflow', icon: '⏩', hint: 'Run one or more workflows' },
  { page: 'reports', label: 'Reports', icon: '◔', hint: 'Results and dashboards' },
  { page: 'environments', label: 'Environments', icon: '⚑', hint: 'Code, endpoints and variables' },
  { page: 'account', label: 'My account', icon: '☺', hint: 'Password and sign-out' },
  { page: 'admin', label: 'Administration', icon: '⚿', hint: 'Users, roles and all projects', adminOnly: true },
];

export function App() {
  const { page, navigate, unsavedCount, codebaseMissing } = useApp();
  const { user, actingAs, isAdmin, actAs } = useSession();
  const doSignOut = useConfirmedSignOut();
  const [menuOpen, setMenuOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);
  const visited = useRef<string[]>([]);
  const nav = NAV.filter((n) => !n.adminOnly || isAdmin);
  const current = nav.find((n) => n.page === page) ?? nav[0];
  const locked = codebaseMissing && !OPEN_WITHOUT_CODEBASE.includes(current.page);

  // Each user's Studio Library is kept separately for the session, so switching back loses nothing.
  const stopActing = async () => {
    await actAs(undefined);
    navigate('admin');
  };

  // Track in-app navigation so Back never leaves the application.
  useEffect(() => {
    const hash = window.location.hash || '#/home';
    const stack = visited.current;
    if (stack.length >= 2 && stack[stack.length - 2] === hash) stack.pop();
    else if (stack[stack.length - 1] !== hash) stack.push(hash);
  });

  const goBack = () => {
    if (visited.current.length > 1) window.history.back();
    else navigate('home');
  };

  useEffect(() => {
    document.title = `${current.label} · Service Test Studio`;
    setMenuOpen(false);
    // Move focus to the new page for screen-reader and keyboard users, but not on initial load (keeps the skip link first).
    if (firstRender.current) firstRender.current = false;
    else mainRef.current?.focus();
  }, [current.label]);

  return (
    <div className="shell">
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>Skip to main content</a>
      <header className="topbar">
        <button type="button" className="menu-btn" aria-expanded={menuOpen} aria-controls="primary-nav" onClick={() => setMenuOpen((o) => !o)}>
          <span aria-hidden="true">☰</span> Menu
        </button>
        <div className="brand">
          <span className="logo" aria-hidden="true">⧉</span>
          <span>Service Test Studio</span>
        </div>
        {unsavedCount > 0 && (
          <button type="button" className="unsaved-pill" onClick={() => navigate('testcases')}>
            <span aria-hidden="true">●</span> Unsaved test-case changes
          </button>
        )}
        <div className="user-area">
          {actingAs && (
            <span className="acting-pill" role="status">
              <span>Acting as <strong>{actingAs.displayName}</strong></span>
              <button type="button" className="btn small primary" onClick={() => void stopActing()}>⇦ Switch back to {user.displayName}</button>
            </span>
          )}
          <a href="#/account" className="user-chip" title="My account">
            <span aria-hidden="true">☺</span> {user.displayName}
            <span className={`badge ${isAdmin ? 't-info' : 't-neutral'}`}>{isAdmin ? 'Admin' : 'User'}</span>
          </a>
          <button type="button" className="btn small secondary" onClick={() => void doSignOut()}>Sign out</button>
          <ThemePicker />
        </div>
      </header>
      <nav id="primary-nav" className={`sidenav ${menuOpen ? 'open' : ''}`} aria-label="Main">
        <ul>
          {nav.map((n) => {
            const disabled = codebaseMissing && !OPEN_WITHOUT_CODEBASE.includes(n.page);
            const content = (
              <>
                <span className="nav-icon" aria-hidden="true">{n.icon}</span>
                <span className="nav-text">
                  <span>{n.label}</span>
                  <small>{disabled ? 'Link a codebase directory first' : n.hint}</small>
                </span>
              </>
            );
            return (
              <li key={n.page}>
                {disabled ? (
                  <a role="link" aria-disabled="true" className="disabled" title="Set the codebase directory first (Get started or Environments)">{content}</a>
                ) : (
                  <a href={`#/${n.page}`} aria-current={n.page === page ? 'page' : undefined} className={n.page === page ? 'active' : ''}>{content}</a>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
      <main id="main" ref={mainRef} tabIndex={-1} className="main">
        <UpdateBanner />
        {actingAs && (
          <div className="callout warn acting-banner" role="note">
            <span>
              <strong>Acting as {actingAs.displayName}</strong> ({actingAs.username}). Everything you see or change here (code settings, environments, projects, test cases, workflows and runs) belongs to this user.
            </span>
            <button type="button" className="btn small primary" onClick={() => void stopActing()}>Back to my data ({user.displayName})</button>
          </div>
        )}
        <Notices />
        {current.page !== 'home' && (
          <div className="page-nav">
            <button type="button" className="back-btn" onClick={goBack}>
              <span aria-hidden="true">◀</span> Back
            </button>
            <nav aria-label="Breadcrumb">
              <ol className="crumbs">
                <li><a href="#/home">Home</a></li>
                <li aria-current="page">{current.label}</li>
              </ol>
            </nav>
          </div>
        )}
        {locked ? (
          <>
            <div className="callout warn" role="note">
              <strong>{current.label} is locked.</strong> Link the codebase directory first — the other tabs are enabled once it is set.
            </div>
            <CodebaseSetup firstRun />
          </>
        ) : (
          <>
            {current.page === 'home' && <HomePage />}
            {current.page === 'projects' && <ProjectsPage />}
            {current.page === 'services' && <ServicesPage />}
            {current.page === 'testcases' && <TestCasesPage />}
            {current.page === 'generate' && <GeneratePage />}
            {current.page === 'run' && <RunPage />}
            {current.page === 'workflows' && <WorkflowsPage />}
            {current.page === 'runworkflow' && <RunWorkflowPage />}
            {current.page === 'reports' && <ReportsPage />}
            {current.page === 'environments' && <EnvironmentsPage />}
            {current.page === 'account' && <AccountPage />}
            {current.page === 'admin' && <AdminPage />}
          </>
        )}
        <footer className="app-attribution">
          Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE.
        </footer>
      </main>
      <Dialog />
    </div>
  );
}
