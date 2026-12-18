/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { TestCase, TestCaseFile } from '../../shared/types.ts';
import { ValidationError } from './store.ts';

/** Checks the cases of a file and fills in optional fields; throws on missing ids/names or duplicate ids. */
export function normalizeCases(list: unknown, where?: string): TestCase[] {
  const p = where ? `${where}: ` : '';
  if (!Array.isArray(list)) throw new ValidationError(`${p}a list of test cases is required.`);
  const ids = new Set<string>();
  for (const c of list as TestCase[]) {
    if (!c || typeof c.id !== 'string' || typeof c.name !== 'string' || typeof c.operationId !== 'string') throw new ValidationError(`${p}Every test case needs an id, name and operationId.`);
    if (ids.has(c.id)) throw new ValidationError(`${p}Duplicate test-case id "${c.id}".`);
    ids.add(c.id);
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
