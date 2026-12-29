/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
export type Protocol = 'SOAP' | 'REST';

export interface RequestExample {
  name: string;
  body: string;
  mediaType?: string;
  endpoint?: string;
}

export interface Operation {
  id: string;
  name: string;
  /** REST HTTP method; SOAP operations are always sent with POST. */
  method?: string;
  /** REST resource path (may contain {param} placeholders). */
  path?: string;
  /** SoapUI REST method element name, used to resolve imported REST test steps. */
  restMethodName?: string;
  soapAction?: string;
  requests: RequestExample[];
}

export interface Service {
  id: string;
  projectId: string;
  name: string;
  protocol: Protocol;
  soapVersion?: '1.1' | '1.2';
  endpoints: string[];
  wsdlUrl?: string;
  operations: Operation[];
}

export interface ImportedTestStep {
  name: string;
  type: string;
  supported: boolean;
  operationId?: string;
  body?: string;
  reason?: string;
}

export interface ImportedSoapUiTestCase {
  suite: string;
  name: string;
  disabled: boolean;
  steps: ImportedTestStep[];
}

export interface Project {
  id: string;
  name: string;
  source: 'soapui' | 'wsdl' | 'rest';
  soapUiVersion?: string;
  fileName?: string;
  importedAt: string;
  services: Service[];
  importedTestCases: ImportedSoapUiTestCase[];
  warnings: string[];
}

export interface ProjectPreview {
  name: string;
  soapUiVersion?: string;
  serviceCount: number;
  soapServices: number;
  restServices: number;
  operationCount: number;
  requestExampleCount: number;
  testCaseCount: number;
  unsupportedCount: number;
  warnings: string[];
  duplicateOf?: string;
  services: Array<{ name: string; protocol: Protocol; operations: number }>;
}

export type AssertionType =
  | 'statusCode'
  | 'contains'
  | 'notContains'
  | 'soapFaultAbsent'
  | 'soapFaultPresent'
  | 'maxResponseTimeMs'
  | 'jsonPathEquals'
  | 'xmlElementEquals';

export interface Assertion {
  id: string;
  type: AssertionType;
  /** JSON path (a.b[0].c) or XML element local name, depending on type. */
  path?: string;
  expected?: string;
}

export interface Extraction {
  name: string;
  /** `variable` (workflows, request only): the value the `${path}` variable had in the request the case sent. */
  source: 'jsonPath' | 'xmlElement' | 'header' | 'variable';
  path: string;
  /** Read from the response (default) or from the request the case sends (after its ${variables} are filled in). */
  from?: 'response' | 'request';
  /** Planned workflow destination; absent for run-wide extractions. */
  targetCaseId?: string;
}

export interface Evidence {
  file: string;
  line: number;
  snippet: string;
  note: string;
}

export interface TestCase {
  /** Internal id, used for dependencies and workflow selections. */
  id: string;
  /** Unique readable id (TC001, …) shown to the user and used as the key of the case in test-data files. */
  testCaseId?: string;
  name: string;
  description: string;
  serviceId: string;
  operationId: string;
  enabled: boolean;
  status: 'draft' | 'ready';
  method?: string;
  path?: string;
  headers: Record<string, string>;
  body: string;
  assertions: Assertion[];
  extract: Extraction[];
  dependsOn: string[];
  tags: string[];
  evidence?: Evidence[];
  generated?: {
    confidence: 'high' | 'medium' | 'low';
    assumptions: string[];
    /** Environment variables the sample request uses (e.g. session tokens, user ids). */
    variables?: string[];
    /** Sample values written into the request and why. */
    sampleData?: Array<{ field: string; value: string; note: string }>;
    /** Methods from the service entry point to the deepest layer involved. */
    callPath?: string[];
    /** Conditions that must hold, outermost first. */
    conditions?: string[];
  };
}

export interface TestCaseFile {
  schemaVersion: 1;
  name: string;
  serviceId: string;
  serviceName: string;
  savedAt?: string;
  cases: TestCase[];
}

export interface Environment {
  id: string;
  name: string;
  /** Endpoint/base URL override per service id. */
  endpoints: Record<string, string>;
  /** Variable values; a value of the form "env:NAME" is resolved on the server and never returned to the UI. */
  variables: Record<string, string>;
  /** Pre-selected on the run pages; at most one environment is the default. */
  isDefault?: boolean;
}

export type Outcome = 'passed' | 'failed' | 'error' | 'skipped' | 'blocked' | 'cancelled' | 'notRun';

export interface AssertionResult {
  assertionId: string;
  type: AssertionType;
  passed: boolean;
  message: string;
}

export interface CaseResult {
  caseId: string;
  name: string;
  serviceId: string;
  serviceName: string;
  operationName: string;
  order: number;
  outcome: Outcome;
  reason?: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  request?: { method: string; url: string; headers: Record<string, string>; body: string };
  response?: { status: number; headers: Record<string, string>; body: string; truncated: boolean };
  assertions: AssertionResult[];
  correlationId?: string;
}

export interface RunSummary {
  selected: number;
  executed: number;
  passed: number;
  failed: number;
  error: number;
  skipped: number;
  blocked: number;
  cancelled: number;
  notRun: number;
  /** passed / executed, or null when nothing executed. */
  passRate: number | null;
  durationMs: number;
}

export interface Run {
  id: string;
  status: 'running' | 'completed' | 'cancelled';
  startedAt: string;
  finishedAt?: string;
  environmentName: string;
  failurePolicy: 'stop' | 'continue';
  testCaseFile: string;
  unsavedSnapshot: boolean;
  /** Set when the run was started from a workflow. */
  workflowName?: string;
  /** Names of variables supplied when the run was started (values are never stored). */
  runtimeVariables?: string[];
  /** Name of the test-data file applied to the run, if any. */
  testDataName?: string;
  /** Set while the run waits for the user to enter the data of a case ("Enter at run time"). */
  pendingInput?: PendingInput;
  serviceNames: string[];
  results: CaseResult[];
  summary: RunSummary;
}

export interface PendingInput {
  /** Index of the case in `results`. */
  caseIndex: number;
  caseName: string;
  testCaseId?: string;
  /** The case's own ${variables} with their current values (sensitive values are masked). */
  variables: Array<{ name: string; value: string; sensitive: boolean }>;
}

export interface RunListItem {
  id: string;
  status: Run['status'];
  startedAt: string;
  environmentName: string;
  testCaseFile: string;
  summary: RunSummary;
}

export interface GenerationResult {
  operationId: string;
  operationName: string;
  state: 'generated' | 'noEvidence' | 'unmapped' | 'failed';
  message: string;
  candidates: TestCase[];
  /** Source file analysed (relative to the workspace root), when one was found or chosen. */
  file?: string;
  analysis?: AnalysisSummary;
}

export interface AnalysisSummary {
  entry: string;
  methods: number;
  files: number;
  decisions: number;
  maxDepthReached: number;
  depthLimitHits: number;
  pathsFound: number;
  pathsKept: number;
  pathsMerged: number;
  internalDropped: number;
  contradictions: number;
  truncated: boolean;
  unresolved: string[];
  durationMs: number;
}

export interface GenerationOptions {
  maxDepth?: number;
  maxCases?: number;
}

/** Criteria for locating a class manually; every criterion given must match. */
export interface ClassSearch {
  /** Folder to search, absolute or relative to the workspace root; defaults to the configured source roots. */
  folder?: string;
  /** One or more fragments (space/comma separated) that must all appear in the class name. */
  nameFragment?: string;
  /** Exact class name, with or without ".java". */
  className?: string;
  /** Code fragments that must all appear in the file; each line is matched separately, ignoring case and spacing. */
  snippets?: string[];
}

export interface ClassMatch {
  file: string;
  className: string;
  score: number;
  reasons: string[];
  lines: Array<{ line: number; text: string }>;
}

export interface ClassSearchResult {
  matches: ClassMatch[];
  total: number;
  scanned: number;
  truncated: boolean;
  searchedIn: string[];
}

export interface WsdlPreview {
  url: string;
  targetNamespace: string;
  services: Array<{
    name: string;
    ports: Array<{ name: string; binding: string; soapVersion: '1.1' | '1.2'; endpoint: string; operations: string[] }>;
  }>;
  warnings: string[];
}

export interface CodebaseInfo {
  configured: boolean;
  /** Linked directory (or the administrator's STS_SOURCE_ROOTS when source is "environment"). */
  directory?: string;
  source: 'settings' | 'environment' | 'none';
}

export interface CodebaseScanStatus {
  id: string;
  directory: string;
  state: 'running' | 'done' | 'failed' | 'cancelled';
  /** Estimated share of the folder tree checked, 0–100. */
  percent: number;
  folders: number;
  javaFiles: number;
  elapsedMs: number;
  /** Estimated time left; absent until there is enough progress to estimate. */
  etaMs?: number;
  error?: string;
  result?: CodebaseInfo & { javaFiles: number };
}

export interface AppInfo {
  allowedHosts: string[];
  sourceRoots: string[];
  workspaceRoot: string;
  codebase: CodebaseInfo;
  classPatterns: ClassPatterns;
  version: string;
}

/**
 * How service entry classes are named: a SOAP operation "GetBalance" is implemented by
 * `${soapPrefix}GetBalance${soapSuffix}`; REST handlers live in classes named `${restPrefix}…${restSuffix}`.
 */
export interface ClassPatterns {
  soapPrefix: string;
  soapSuffix: string;
  restPrefix: string;
  restSuffix: string;
}

export type Role = 'admin' | 'user';

export interface UserInfo {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  mustChangePassword: boolean;
}

export interface UserSummary extends UserInfo {
  createdAt: string;
  updatedAt: string;
  projects: number;
  runs: number;
}

export interface SessionInfo {
  user: UserInfo;
  /** Set when an administrator works on behalf of another user. */
  actingAs?: UserInfo;
}

export interface AdminProject {
  ownerId: string;
  ownerName: string;
  id: string;
  name: string;
  services: number;
  operations: number;
  updatedAt: string;
}

/**
 * How a case gets the values of its ${variables}. Workflows offer two: `prompt` ("Run time": the test data when given,
 * otherwise the user enters them in a pop-up when the case is reached) and `random` (random values; credentials keep
 * their test-data or environment value). `asIs` is used by test-case runs and read as `prompt` in workflow files.
 */
export type CaseDataMode = 'asIs' | 'random' | 'prompt';

export interface WorkflowCaseOptions {
  data: CaseDataMode;
  /** The case stays in the workflow but is reported as skipped and sends no request. */
  skip: boolean;
}

/** One step of a workflow: selected cases of a test-case file of one service, run in file order. */
export interface WorkflowStep {
  id: string;
  serviceId: string;
  /** Saved Studio Library source, when available in this browser session; embedded cases remain the offline copy. */
  libraryId?: string;
  /** Name of the test-case file the cases were loaded from (shown to the user). */
  testCaseFile: string;
  /** The cases of that file, stored in the workflow so it is self-contained. */
  cases: TestCase[];
  /** Selected case ids, in the order they appear in the file. */
  caseIds: string[];
  /** Per selected case; a missing entry means { data: 'prompt' (Run time), skip: false }. */
  options: Record<string, WorkflowCaseOptions>;
}

/** Takes a value from a step's request or response for a specific destination, or every later case in older files. */
export interface WorkflowVariable {
  id: string;
  name: string;
  stepId: string;
  caseId: string;
  /** Both omitted means the legacy run-wide mapping. Step ids remain stable when steps move. */
  toStepId?: string;
  toCaseId?: string;
  /** Read from the response (default, also for older workflow files) or from the request the case sends. */
  from?: 'response' | 'request';
  source: Extraction['source'];
  path: string;
}

/** A workflow file saved on the user's computer. */
export interface Workflow {
  kind?: 'sts-workflow';
  schemaVersion?: 1;
  /** Workflow id (WF001, …); test-data files for workflows are keyed by it. */
  id: string;
  name: string;
  description: string;
  steps: WorkflowStep[];
  variables: WorkflowVariable[];
  /** Test data mapped to this workflow (uploaded and validated against its cases). */
  testData?: TestDataFile;
  updatedAt?: string;
}

/**
 * Test data mapped onto test cases or a workflow. Users write it as {"testCases": {"TC001": [values]}} (test cases) or
 * {"WF001": {"TC001": [values]}} (workflows); the values map in order onto the request fields of each case. This is the
 * validated form the studio keeps and sends to the server.
 */
export interface TestDataFile {
  kind: 'sts-test-data';
  schemaVersion: 1;
  /** File name the data was loaded from (set when uploaded). */
  fileName?: string;
  /** `id` is the workflow id for workflow data. */
  target: { type: 'workflow' | 'testcases'; name: string; id?: string };
  /** Values for ${variables} used by the cases. */
  variables: Record<string, string>;
  cases: TestDataCase[];
}

export interface TestDataCase {
  /** Workflow step number (1-based); absent for test-case files. */
  step?: number;
  caseId: string;
  testCaseId?: string;
  /** Case name, for readability only. */
  case: string;
  /** Request field path → value (older test data). */
  fields: Record<string, string>;
  /** `${variable}` name → value for this case only. */
  values?: Record<string, string>;
}

/** Run-time handling of one case, aligned with the cases of a run. */
export interface CaseRunOptions {
  data: CaseDataMode;
  skip: boolean;
  /** Request field values from the test data. */
  fields: Record<string, string>;
  /** `${variable}` values from the test data, for this case only (they override the environment and run-time values). */
  variables?: Record<string, string>;
  /** Reason reported when `skip` is set by the studio rather than the user (e.g. scheduled runs). */
  skipReason?: string;
}

/** A workflow expanded into the cases that will run. */
export interface WorkflowPlan {
  workflowId: string;
  cases: TestCase[];
  /** Step number (1-based) of each case in `cases`. */
  stepOfCase: number[];
  /** Run-time handling of each case in `cases`. */
  options: CaseRunOptions[];
  steps: Array<{ id: string; serviceName: string; testCaseFile: string; caseCount: number }>;
  /** Problems that prevent running (missing services, invalid test data). */
  errors: string[];
  /** Problems that do not prevent running. */
  warnings: string[];
}

/** When a workflow of a schedule starts: right after the previous one finishes, or not before a given time. */
export type ScheduleStart = 'afterPrevious' | 'at';

export interface ScheduleItem {
  workflowId: string;
  workflowName: string;
  environmentName: string;
  failurePolicy: 'stop' | 'continue';
  start: ScheduleStart;
  /** ISO time; with start "at" the workflow does not start before it. */
  at?: string;
  state: 'waiting' | 'running' | 'done' | 'skipped' | 'cancelled' | 'error';
  runId?: string;
  startedAt?: string;
  finishedAt?: string;
  reason?: string;
  summary?: RunSummary;
  /** While running: cases finished so far, and the question the run is waiting for (a "Run time" case). */
  progress?: { done: number; total: number };
  pendingInput?: PendingInput;
}

/**
 * Several workflows run one after another by the server (also when the browser is closed). Schedules live in the
 * server's memory only: they are lost when the studio restarts, and the workflows are never written to disk there.
 */
export interface Schedule {
  id: string;
  name: string;
  status: 'scheduled' | 'running' | 'completed' | 'cancelled';
  createdAt: string;
  finishedAt?: string;
  stopOnFailure: boolean;
  /** Names of run-time variables supplied when the schedule was created (values are never returned). */
  runtimeVariables: string[];
  items: ScheduleItem[];
}
