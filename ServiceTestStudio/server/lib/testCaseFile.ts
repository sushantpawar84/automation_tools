/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { TEST_CASE_ID } from '../../shared/ids.ts';
import type { TestCase, TestCaseFile } from '../../shared/types.ts';
import { ValidationError } from './store.ts';

/** Checks the cases of a file and fills in optional fields; throws on missing ids/names or duplicate ids. */
export function normalizeCases(list: unknown, where?: string): TestCase[] {
  const p = where ? `${where}: ` : '';
  if (!Array.isArray(list)) throw new ValidationError(`${p}a list of test cases is required.`);
  const ids = new Set<string>();
  const tcIds = new Map<string, string>();
  for (const c of list as TestCase[]) {
    if (!c || typeof c.id !== 'string' || typeof c.name !== 'string' || typeof c.operationId !== 'string') throw new ValidationError(`${p}Every test case needs an id, name and operationId.`);
    if (ids.has(c.id)) throw new ValidationError(`${p}Duplicate test-case id "${c.id}".`);
    ids.add(c.id);
    if (c.testCaseId !== undefined) {
      if (typeof c.testCaseId !== 'string' || !TEST_CASE_ID.test(c.testCaseId)) throw new ValidationError(`${p}“${c.name}” has an invalid test-case id ${JSON.stringify(c.testCaseId)}; test-case ids look like TC001.`);
      const other = tcIds.get(c.testCaseId);
      if (other) throw new ValidationError(`${p}Test-case id ${c.testCaseId} is used by “${other}” and “${c.name}”; every test case needs its own id.`);
      tcIds.set(c.testCaseId, c.name);
    }
    c.headers ??= {};
    c.assertions ??= [];
    c.extract ??= [];
    c.dependsOn ??= [];
    c.tags ??= [];
    c.body ??= '';
    c.description ??= '';
    c.enabled = c.enabled !== false;
    c.status = c.status === 'ready' ? 'ready' : 'draft';
  }
  return list as TestCase[];
}

export function validateTestCaseFile(data: unknown): TestCaseFile {
  const f = data as TestCaseFile;
  if (!f || typeof f !== 'object' || f.schemaVersion !== 1 || !Array.isArray(f.cases) || typeof f.serviceId !== 'string') {
    throw new ValidationError('Not a valid test-case file (schemaVersion 1 with serviceId and cases is required).');
  }
  normalizeCases(f.cases);
  return f;
}
