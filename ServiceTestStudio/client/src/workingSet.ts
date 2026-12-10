/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { Operation, Service, TestCase } from '../../shared/types.ts';
import { newId } from './api.ts';
import { useApp } from './state.tsx';

export function newCaseFor(service: Service, op: Operation | undefined, requestIndex = 0): TestCase {
  const req = op?.requests[requestIndex];
  const assertions: TestCase['assertions'] =
    service.protocol === 'SOAP' ? [{ id: newId(), type: 'statusCode', expected: '200' }, { id: newId(), type: 'soapFaultAbsent' }] : [{ id: newId(), type: 'statusCode', expected: '200' }];
  return {
    id: newId(),
    name: op ? `${op.name}${req ? ` – ${req.name}` : ''}` : 'New test case',
    description: '',
    serviceId: service.id,
    operationId: op?.id ?? '',
    enabled: true,
    status: 'draft',
    method: op?.method,
    path: op?.path,
    headers: {},
    body: req?.body ?? '',
    assertions,
    extract: [],
    dependsOn: [],
    tags: [],
  };
}

/** Actions that keep the single open working set consistent, asking before unsaved work is discarded. */
export function useWorkingSetActions() {
  const { working, setWorking, choose } = useApp();

  const switchService = async (serviceId: string): Promise<boolean> => {
    if (working.serviceId === serviceId) return true;
    if (working.dirty) {
      const answer = await choose(
        'Discard unsaved changes?',
        'The open test cases belong to another service and have unsaved changes. Save them first on the Test cases page, or discard them to continue.',
        [
          { value: 'cancel', label: 'Keep editing', variant: 'secondary' },
          { value: 'discard', label: 'Discard changes', variant: 'danger' },
        ],
      );
      if (answer !== 'discard') return false;
    }
    setWorking({ serviceId, cases: [], dirty: false });
    return true;
  };

  /** Appends cases, assigning new ids where they collide and remapping dependencies accordingly. */
  const addCases = async (serviceId: string, cases: TestCase[]): Promise<boolean> => {
    if (!(await switchService(serviceId))) return false;
    setWorking((w) => {
      const same = w.serviceId === serviceId;
      return { serviceId, fileName: same ? w.fileName : undefined, revision: same ? w.revision : undefined, handle: same ? w.handle : undefined, cases: mergeCases(same ? w.cases : [], cases), dirty: true };
    });
    return true;
  };

  return { switchService, addCases };
}

export function mergeCases(existing: TestCase[], incoming: TestCase[]): TestCase[] {
  const used = new Set(existing.map((c) => c.id));
  const remap = new Map<string, string>();
  const renamed = incoming.map((c) => {
    let id = c.id;
    if (used.has(id)) {
      id = newId();
      remap.set(c.id, id);
    }
    used.add(id);
    return { ...c, id };
  });
  return [...existing, ...renamed.map((c) => ({ ...c, dependsOn: c.dependsOn.map((d) => remap.get(d) ?? d) }))];
}
