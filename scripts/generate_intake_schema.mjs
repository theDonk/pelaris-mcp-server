#!/usr/bin/env node
// Writes src/generated/intake_definition.ts from the app's intake definition export.
//
//   npm run generate:intake -- <path to the intake definition JSON>
//
// The export is `{ definition: { id, version, steps: [{ id, blocks: [...] }] }, mappings }`.
// A question marked `appOnly` (one only the app can answer) is left out, so an assistant is
// never offered it. Every other non-legacy question block (one with a `key`) becomes plain data: key, step, target,
// type, selection, answer shape, option values, row fields with nested fields, and the
// question's `meaning`. complete_intake builds its input from this data, so an intake
// field is never written by hand in this repo.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const GENERATED_PATH = join(root, "src", "generated", "intake_definition.ts");

/** Drop undefined, null and empty-list fields so the output stays small and stable. */
function compact(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out;
}

function optionsOf(options) {
  const list = Array.isArray(options) ? options : [];
  return {
    options: list.filter((o) => !o.legacy).map((o) => compact({ value: o.value, label: o.label })),
    legacyValues: list.filter((o) => o.legacy).map((o) => o.value),
  };
}

function rowFieldOf(field) {
  const { options, legacyValues } = optionsOf(field.options);
  return compact({
    key: field.key,
    type: field.type,
    label: field.label,
    min: typeof field.min === "number" ? field.min : undefined,
    max: typeof field.max === "number" ? field.max : undefined,
    options,
    legacyValues,
    appliesTo: Array.isArray(field.appliesTo) ? field.appliesTo : undefined,
    meaning: field.meaning,
    fields: Array.isArray(field.fields) ? field.fields.map(rowFieldOf) : undefined,
  });
}

/** The plain data description of every question an assistant can answer: not legacy, not app only. */
export function questionsOf(definition) {
  const questions = [];
  for (const step of definition.steps ?? []) {
    for (const block of step.blocks ?? []) {
      if (typeof block.key !== "string" || block.key.length === 0) continue; // a message, not a question
      if (block.legacy === true) continue;
      if (block.appOnly === true) continue; // only the app can answer it
      const { options, legacyValues } = optionsOf(block.options);
      questions.push(
        compact({
          key: block.key,
          step: step.id,
          target: block.target === "freeText" ? "freeText" : "answers",
          type: block.type,
          selection: block.selection,
          answerShape: block.answerShape,
          valueType: block.valueType,
          label: block.label ?? block.text,
          required: block.required === true ? true : undefined,
          options,
          legacyValues,
          days: Array.isArray(block.days) ? block.days.map((d) => d.value) : undefined,
          stateOptions: Array.isArray(block.stateOptions) ? block.stateOptions.map((o) => o.value) : undefined,
          repeatable: block.repeatableOptions && typeof block.repeatableOptions === "object" ? block.repeatableOptions : undefined,
          maxItems: typeof block.maxItems === "number" ? block.maxItems : undefined,
          dynamic: block.dynamic === true ? true : undefined,
          keyPrefix: typeof block.keyPrefix === "string" ? block.keyPrefix : undefined,
          rowFields: Array.isArray(block.rowFields) ? block.rowFields.map(rowFieldOf) : undefined,
          meaning: block.meaning,
        }),
      );
    }
  }
  return questions;
}

/** The generated module's full text for one definition export. */
export function renderIntakeModule(exported) {
  const definition = exported.definition ?? exported;
  const id = String(definition.id);
  const version = Number(definition.version);
  const questions = questionsOf(definition);
  return `// GENERATED FILE. Do not edit by hand.
// Generated from the app's intake definition export: ${id}, version ${version}.
// Regenerate with: npm run generate:intake -- <path to the intake definition JSON>

export type IntakeOptionValue = string | number | boolean;

export interface IntakeOption {
  value: IntakeOptionValue;
  label?: string;
}

export interface IntakeRowField {
  key: string;
  type: string;
  label?: string;
  min?: number;
  max?: number;
  options?: readonly IntakeOption[];
  legacyValues?: readonly IntakeOptionValue[];
  appliesTo?: readonly string[];
  meaning?: string;
  fields?: readonly IntakeRowField[];
}

export interface IntakeQuestionSpec {
  key: string;
  step: string;
  target: "answers" | "freeText";
  type: string;
  selection?: string;
  answerShape?: string;
  valueType?: string;
  label?: string;
  required?: boolean;
  options?: readonly IntakeOption[];
  legacyValues?: readonly IntakeOptionValue[];
  days?: readonly string[];
  stateOptions?: readonly string[];
  repeatable?: Readonly<Record<string, number>>;
  maxItems?: number;
  dynamic?: boolean;
  keyPrefix?: string;
  rowFields?: readonly IntakeRowField[];
  meaning?: string;
}

export const INTAKE_DEFINITION_ID = ${JSON.stringify(id)};
export const INTAKE_DEFINITION_VERSION = ${version};

export const INTAKE_QUESTIONS: readonly IntakeQuestionSpec[] = ${JSON.stringify(questions, null, 2)};
`;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const input = process.argv[2];
  if (!input) {
    console.error("Usage: npm run generate:intake -- <path to the intake definition JSON>");
    process.exit(2);
  }
  const exported = JSON.parse(readFileSync(input, "utf8"));
  mkdirSync(dirname(GENERATED_PATH), { recursive: true });
  writeFileSync(GENERATED_PATH, renderIntakeModule(exported));
  console.log(`Wrote ${GENERATED_PATH.slice(root.length + 1)} (${questionsOf(exported.definition ?? exported).length} questions).`);
}
