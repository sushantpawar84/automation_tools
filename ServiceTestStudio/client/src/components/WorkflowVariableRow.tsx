/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { placeholderNames } from '../../../shared/testData.ts';
import type { Extraction, Workflow, WorkflowStep, WorkflowVariable } from '../../../shared/types.ts';
import { useApp } from '../state.tsx';

const SOURCE_LABELS: Record<Extraction['source'], string> = { jsonPath: 'JSON path', xmlElement: 'XML element', header: 'Response header', variable: 'Variable' };
const SOURCE_HINTS: Record<Extraction['source'], string> = { jsonPath: 'e.g. data.accountId or items[0].id', xmlElement: 'element name, e.g. SessionToken', header: 'e.g. Location', variable: '' };

export function WorkflowVariableRow({ workflow, variable: v, index, destination, onChange, onRemove }: {
  workflow: Workflow;
  variable: WorkflowVariable;
  index: number;
  destination?: WorkflowStep;
  onChange: (patch: Partial<WorkflowVariable>) => void;
  onRemove: () => void;
}) {
  const { services, confirm } = useApp();
  const step = workflow.steps.find((s) => s.id === v.stepId);
  const stepCases = step ? step.cases.filter((c) => step.caseIds.includes(c.id)) : [];
  const targetStep = destination ?? workflow.steps.find((s) => s.id === v.toStepId);
  const targetCases = targetStep?.cases.filter((c) => targetStep.caseIds.includes(c.id)) ?? [];
  const names = [...new Set(targetCases.flatMap(placeholderNames))];
  const sourceSteps = destination ? workflow.steps.slice(0, workflow.steps.indexOf(destination)) : workflow.steps;
  const stepLabel = (s: WorkflowStep) => `Step ${workflow.steps.indexOf(s) + 1} · ${services.find((x) => x.id === s.serviceId)?.name ?? 'choose a service'}`;
  const prefix = `${destination ? 'step-' : ''}wfv`;
  const changeFrom = async (from: 'request' | 'response') => {
    if (from === 'response' && v.source === 'variable') {
      if (!(await confirm('Variable can only be read from the request', <>“Read from: <strong>Variable</strong>” takes the value a <code>{'${variable}'}</code> had in the <strong>request</strong> of the test case, so it cannot be used with “Value from: Response”. Switch to <strong>Response</strong> and clear <strong>Variable</strong> from “Read from”?</>, 'Switch to Response'))) return;
      onChange({ from, source: services.find((s) => s.id === step?.serviceId)?.protocol === 'SOAP' ? 'xmlElement' : 'jsonPath', path: '' });
    } else onChange({ from });
  };
  const changeSource = async (source: Extraction['source']) => {
    if (source === 'variable' && (v.from ?? 'response') === 'response') {
      if (!(await confirm('Variable is read from the request', <>“Read from: <strong>Variable</strong>” takes the value a <code>{'${variable}'}</code> had in the <strong>request</strong> of the test case, but “Value from” is <strong>Response</strong>. Switch “Value from” to <strong>Request</strong> and read a variable?</>, 'Switch to Request'))) return;
      onChange({ source, from: 'request', path: '' });
    } else onChange(source === 'variable' || v.source === 'variable' ? { source, path: '' } : { source });
  };
  const requestNames = stepCases.find((c) => c.id === v.caseId);
  const sourceNames = requestNames ? placeholderNames(requestNames) : [];
  if (v.path && !sourceNames.includes(v.path)) sourceNames.push(v.path);

  return (
    <div className="wf-var" role="group" aria-label={`Variable ${index + 1}`}>
      <div className="field">
        <label htmlFor={`${prefix}-name-${v.id}`}>{destination ? 'Variable name' : 'Name'}</label>
        {destination ? (
          <select id={`${prefix}-name-${v.id}`} value={v.name} onChange={(e) => {
            const name = e.target.value;
            const current = targetCases.find((c) => c.id === v.toCaseId && placeholderNames(c).includes(name));
            onChange({ name, toCaseId: (current ?? targetCases.find((c) => placeholderNames(c).includes(name)))?.id ?? '' });
          }}>
            <option value="">— variable —</option>
            {v.name && !names.includes(v.name) && <option value={v.name}>{v.name} (not in selected cases)</option>}
            {names.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        ) : <input id={`${prefix}-name-${v.id}`} value={v.name} onChange={(e) => onChange({ name: e.target.value })} />}
      </div>
      <div className="field">
        <label htmlFor={`${prefix}-step-${v.id}`}>From step</label>
        <select id={`${prefix}-step-${v.id}`} value={v.stepId} onChange={(e) => {
          const source = workflow.steps.find((s) => s.id === e.target.value);
          onChange({ stepId: e.target.value, caseId: source?.caseIds[0] ?? '', ...(destination ? { path: '' } : {}) });
        }}>
          <option value="">— step —</option>
          {sourceSteps.map((s) => <option key={s.id} value={s.id}>{stepLabel(s)}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${prefix}-from-${v.id}`}>Value from</label>
        <select id={`${prefix}-from-${v.id}`} value={v.from ?? 'response'} onChange={(e) => void changeFrom(e.target.value as 'request' | 'response')}>
          <option value="request">Request</option><option value="response">Response</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${prefix}-case-${v.id}`}>Test case</label>
        <select id={`${prefix}-case-${v.id}`} value={v.caseId} onChange={(e) => onChange({ caseId: e.target.value, ...(destination ? { path: '' } : {}) })}>
          <option value="">— test case —</option>
          {stepCases.map((c) => <option key={c.id} value={c.id}>{c.testCaseId ? `${c.testCaseId} · ` : ''}{c.name}</option>)}
        </select>
      </div>
      {!destination && <div className="field">
        <label htmlFor={`${prefix}-to-step-${v.id}`}>To step</label>
        <select id={`${prefix}-to-step-${v.id}`} value={v.toStepId ?? ''} onChange={(e) => {
          const target = workflow.steps.find((s) => s.id === e.target.value);
          onChange({ toStepId: target?.id, toCaseId: target ? target.caseIds[0] ?? '' : undefined });
        }}>
          <option value="">All later cases</option>
          {workflow.steps.map((s) => <option key={s.id} value={s.id}>{stepLabel(s)}</option>)}
        </select>
      </div>}
      {v.toStepId && <div className="field">
        <label htmlFor={`${prefix}-to-case-${v.id}`}>Destination test case</label>
        <select id={`${prefix}-to-case-${v.id}`} value={v.toCaseId ?? ''} onChange={(e) => onChange({ toCaseId: e.target.value })}>
          <option value="">— test case —</option>
          {targetCases.filter((c) => !destination || placeholderNames(c).includes(v.name)).map((c) => <option key={c.id} value={c.id}>{c.testCaseId ? `${c.testCaseId} · ` : ''}{c.name}</option>)}
        </select>
      </div>}
      <div className="field">
        <label htmlFor={`${prefix}-src-${v.id}`}>Read from</label>
        <select id={`${prefix}-src-${v.id}`} value={v.source} onChange={(e) => void changeSource(e.target.value as Extraction['source'])}>
          {Object.entries(SOURCE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${prefix}-path-${v.id}`}>{v.source === 'variable' ? 'Request variable' : SOURCE_LABELS[v.source]}</label>
        {v.source === 'variable' ? (
          <select id={`${prefix}-path-${v.id}`} value={v.path} onChange={(e) => onChange({ path: e.target.value })}>
            <option value="">— variable —</option>
            {sourceNames.map((name) => <option key={name} value={name}>{`\${${name}}`}</option>)}
          </select>
        ) : <input id={`${prefix}-path-${v.id}`} value={v.path} placeholder={SOURCE_HINTS[v.source]} onChange={(e) => onChange({ path: e.target.value })} />}
      </div>
      <button type="button" className="icon-btn danger" onClick={onRemove} aria-label={`Remove variable ${v.name || index + 1}`}>×</button>
    </div>
  );
}
