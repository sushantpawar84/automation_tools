/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */

const pick = (chars: string) => chars[Math.floor(Math.random() * chars.length)];
const digits = (n: number, firstNonZero = true) => Array.from({ length: n }, (_, i) => pick(i === 0 && firstNonZero ? '123456789' : '0123456789')).join('');
const letters = (n: number) => Array.from({ length: n }, () => pick('abcdefghijklmnopqrstuvwxyz')).join('');
const pad = (n: number) => String(n).padStart(2, '0');

function randomDate(from: number, to: number): Date {
  return new Date(from + Math.floor(Math.random() * (to - from)));
}

function uuid(): string {
  const h = () => pick('0123456789abcdef');
  const part = (n: number) => Array.from({ length: n }, h).join('');
  return `${part(8)}-${part(4)}-4${part(3)}-${pick('89ab')}${part(3)}-${part(12)}`;
}

/**
 * A random value for the ${variable} `name`, shaped by what the name suggests (e-mail, phone, date of birth, amount,
 * id, …). `number` is set when the placeholder stands without quotes in a JSON request, so the value must be numeric.
 */
export function randomVariableValue(name: string, number = false): string {
  const n = name.toLowerCase();
  if (number) return /amount|amt|balance|price|fee/.test(n) ? `${digits(3)}.${digits(2, false)}` : digits(6);
  if (/e-?mail/.test(n)) return `user${digits(6)}@example.com`;
  if (/phone|mobile|cell|tel|fax/.test(n)) return digits(10);
  if (/ssn|taxid|^tin$/.test(n)) return digits(9);
  if (/dob|birth/.test(n)) {
    const d = randomDate(Date.UTC(1950, 0, 1), Date.UTC(2000, 11, 31));
    return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`;
  }
  if (/date/.test(n)) return randomDate(Date.UTC(2020, 0, 1), Date.UTC(2030, 11, 31)).toISOString().slice(0, 10);
  if (/uuid|guid|rquid|requestid|correlation/.test(n)) return uuid();
  if (/zip|postal/.test(n)) return digits(5);
  if (/amount|amt|balance|price|fee|limit/.test(n)) return `${digits(3)}.${digits(2, false)}`;
  if (/routing|aba|rtn/.test(n)) return digits(9);
  if (/acnum|acct|account/.test(n)) return digits(10);
  if (/first.?name|fname/.test(n)) return `Test${letters(5)}`;
  if (/last.?name|lname|surname/.test(n)) return `User${letters(5)}`;
  if (/user(name)?$|login/.test(n)) return `user${letters(4)}${digits(4)}`;
  if (/(id|num|number|no|code|key)$/.test(n)) return digits(8);
  if (/name/.test(n)) return `Test ${letters(6)}`;
  if (/^(is|has)[a-z]|flag|enabled|active/.test(n)) return Math.random() < 0.5 ? 'true' : 'false';
  return `${letters(3).toUpperCase()}${digits(5, false)}`;
}
