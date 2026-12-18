/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { Operation, Service, TestCase } from '../../shared/types.ts';
import { newId } from './api.ts';
import { useSession } from './session.tsx';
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

/** Actions on the open working set; the cases of other services stay in the Studio Library, so nothing is discarded. */
export function useWorkingSetActions() {
  const { setWorking, selectService } = useApp();

  const switchService = async (serviceId: string): Promise<boolean> => {
    selectService(serviceId);
    return true;
  };

  /** Appends cases, assigning new ids where they collide and remapping dependencies accordingly. */
  const addCases = async (serviceId: string, cases: TestCase[]): Promise<boolean> => {
    selectService(serviceId);
    setWorking((w) => ({ ...w, serviceId, cases: mergeCases(w.cases, cases), baseline: w.baseline ?? [], dirty: true }));
    return true;
  };

  return { switchService, addCases };
}

/** Signs out after warning that the Studio Library (and any unsaved changes in it) is cleared. */
export function useConfirmedSignOut() {
  const { library, unsavedCount, confirm } = useApp();
  const { signOut } = useSession();
  return async () => {
    const items = library.items.length;
    if (unsavedCount > 0 || items > 0) {
      const ok = await confirm(
        'Sign out and clear the Studio Library?',
        `Signing out clears the Studio Library (${items} saved test-case set(s))${unsavedCount > 0 ? ` and the unsaved test-case changes of ${unsavedCount} service(s)` : ''}. Save the test cases to a file first to keep them.`,
        'Sign out',
        true,
      );
      if (!ok) return;
    }
    await signOut();
  };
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
