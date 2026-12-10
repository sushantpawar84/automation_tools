/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { CodebaseSetup } from '../components/CodebaseSetup.tsx';
import { OPEN_WITHOUT_CODEBASE, useApp, type Page } from '../state.tsx';

const STEPS: Array<{ n: number; title: string; text: string; page: Page; action: string }> = [
  { n: 1, title: 'Import your services', text: 'Upload a SoapUI project (.xml) or add a service from its WSDL or REST URL. Nothing is executed during import.', page: 'projects', action: 'Import a project' },
  { n: 2, title: 'Explore operations', text: 'Browse SOAP operations and REST resources together with their saved example requests.', page: 'services', action: 'Browse services' },
  { n: 3, title: 'Create test cases', text: 'Generate draft cases from the source code, import a test-case file, or create cases yourself. Arrange the order and save.', page: 'testcases', action: 'Manage test cases' },
  { n: 4, title: 'Choose an environment', text: 'Set the endpoint for each service and any variables such as user IDs or tokens.', page: 'environments', action: 'Set up environments' },
  { n: 5, title: 'Run and review', text: 'Preview what will run, start the run, then read the graphical report and export it.', page: 'run', action: 'Run tests' },
];

export function HomePage() {
  const { navigate, projects, services, working, codebaseMissing } = useApp();
  const ops = services.reduce((n, s) => n + s.operations.length, 0);
  return (
    <>
      <div className="page-head">
        <h1>Welcome to Service Test Studio</h1>
        <p className="lead">Test your SOAP and REST services in five guided steps. Each screen explains what it does — look for <em>“What is this?”</em> links.</p>
      </div>
      {codebaseMissing && <CodebaseSetup firstRun />}
      <div className="stats" role="group" aria-label="Workspace summary">
        <div className="stat"><span className="stat-value">{projects.length}</span><span className="stat-label">Projects</span></div>
        <div className="stat"><span className="stat-value">{services.length}</span><span className="stat-label">Services</span></div>
        <div className="stat"><span className="stat-value">{ops}</span><span className="stat-label">Operations</span></div>
        <div className="stat"><span className="stat-value">{working.cases.length}</span><span className="stat-label">Open test cases</span></div>
      </div>
      <ol className="steps">
        {STEPS.map((s) => (
          <li key={s.n} className="step">
            <span className="step-num" aria-hidden="true">{s.n}</span>
            <div>
              <h2>{s.title}</h2>
              <p>{s.text}</p>
              <button type="button" className="btn primary" disabled={codebaseMissing && !OPEN_WITHOUT_CODEBASE.includes(s.page)} onClick={() => navigate(s.page)}>{s.action}</button>
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}
