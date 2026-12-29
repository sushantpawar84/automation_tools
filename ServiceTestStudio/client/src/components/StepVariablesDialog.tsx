/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useRef, useState } from 'react';
import { placeholderNames } from '../../../shared/testData.ts';
import type { Workflow, WorkflowStep, WorkflowVariable } from '../../../shared/types.ts';
import { newId } from '../api.ts';
import { useApp } from '../state.tsx';
import { ScrollRegion } from './ui.tsx';
import { WorkflowVariableRow } from './WorkflowVariableRow.tsx';

export function StepVariablesDialog({ workflow, step, onApply, onClose }: {
  workflow: Workflow;
  step: WorkflowStep;
  onApply: (variables: WorkflowVariable[]) => void;
  onClose: () => void;
}) {
  const { services } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const [variables, setVariables] = useState(() => workflow.variables.filter((v) => v.toStepId === step.id));
  const [error, setError] = useState('');
  const stepIndex = workflow.steps.indexOf(step);
  const previous = workflow.steps.slice(0, stepIndex);
  const cases = step.cases.filter((c) => step.caseIds.includes(c.id));
  const choices = cases.flatMap((c) => placeholderNames(c).map((name) => ({ name, caseId: c.id })));
  const otherVariables = workflow.variables.filter((v) => v.toStepId !== step.id);
  const available = choices.filter((choice) => !variables.some((v) => v.name === choice.name && v.toCaseId === choice.caseId)
    && !otherVariables.some((v) => !v.toStepId && v.name === choice.name));
  const source = previous.find((s) => s.caseIds.length);

  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  const add = () => {
    const choice = available[0];
    if (!choice || !source) return;
    setVariables((items) => [...items, {
      id: newId(), name: choice.name, stepId: source.id, caseId: source.caseIds[0],
      toStepId: step.id, toCaseId: choice.caseId, from: 'response',
      source: services.find((s) => s.id === source.serviceId)?.protocol === 'SOAP' ? 'xmlElement' : 'jsonPath', path: '',
    }]);
    setError('');
  };

  const apply = () => {
    for (const v of variables) {
      const sourceStep = previous.find((s) => s.id === v.stepId);
      const sourceCase = sourceStep?.cases.find((c) => c.id === v.caseId && sourceStep.caseIds.includes(c.id));
      if (!sourceCase) return setError(`Variable "${v.name}": choose an earlier step and one of its selected test cases.`);
      if (!choices.some((c) => c.name === v.name && c.caseId === v.toCaseId)) return setError(`Variable "${v.name}": choose a variable and a destination test case that contains it.`);
      if (!v.path.trim()) return setError(`Variable "${v.name}": enter a path, element or header, or select a request variable.`);
      if (v.source === 'variable' && (v.from !== 'request' || !placeholderNames(sourceCase).includes(v.path))) return setError(`Variable "${v.name}": select a variable present in the source request.`);
      if (variables.some((x) => x.id !== v.id && x.name === v.name && x.toCaseId === v.toCaseId)
        || otherVariables.some((x) => !x.toStepId && x.name === v.name)) return setError(`Variable "${v.name}" is already mapped to this case or all later cases. Remove the duplicate mapping before applying.`);
    }
    onApply(variables);
    onClose();
  };

  return (
    <dialog ref={ref} className="dialog step-variables-dialog" aria-labelledby="step-variables-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2 id="step-variables-title">Configure variables for step {stepIndex + 1}</h2>
      <p>Choose a variable used by this step, then read its value from any earlier step's request or response. Each mapping applies only to the selected destination test case.</p>
      <p className="muted">Workflow-wide mappings remain in the advanced editor. Apply updates the workflow draft; save the workflow file to keep your changes.</p>
      {error && <div className="callout bad" role="alert">{error}</div>}
      {!source && <p>No earlier step has selected test cases. Load and select source cases in an earlier step first.</p>}
      {!choices.length && <p>This step has no request variables. Add ${'{name}'} placeholders to its test cases and select those cases first.</p>}
      <ScrollRegion label="Step variable mappings">
        {variables.map((v, index) => (
          <WorkflowVariableRow key={v.id} workflow={workflow} variable={v} index={index} destination={step}
            onChange={(patch) => { setVariables((items) => items.map((x) => x.id === v.id ? { ...x, ...patch } : x)); setError(''); }}
            onRemove={() => { setVariables((items) => items.filter((x) => x.id !== v.id)); setError(''); }} />
        ))}
      </ScrollRegion>
      <button type="button" className="btn small secondary" disabled={!source || !available.length} onClick={add}>+ Add variable</button>
      <div className="actions">
        <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" onClick={apply}>Apply variables</button>
      </div>
    </dialog>
  );
}
