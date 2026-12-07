/**
 * complete_intake's input, built from the app's intake definition (src/generated/intake_definition.ts).
 *
 * An intake done in a chat is the same intake as one done in the app: the same keys, the same
 * option values, the same row fields. Nothing here names an intake question by hand. To change a
 * question, change it in the app and regenerate (npm run generate:intake).
 *
 * The one hand-written part is OLDER_CONNECTOR_ANSWERS below: the earlier connector dialect,
 * frozen and deprecated, kept only so a client that still sends it is never rejected. The server
 * converts those spellings to the app's own. Never add to it.
 */
import { z, type ZodTypeAny } from "zod";
import {
  INTAKE_QUESTIONS,
  type IntakeOptionValue,
  type IntakeQuestionSpec,
  type IntakeRowField,
} from "../../generated/intake_definition.js";

const DEPRECATED_NOTE = " Older connector format also accepted (deprecated).";

function describe(label: string | undefined, meaning: string | undefined, extra = ""): string {
  return [label ? `${label}.` : "", meaning ?? "", extra].filter((p) => p.length > 0).join(" ");
}

/**
 * The string form of a non-string option value ("25", "true"), as the intake questions hand every
 * value out, becomes the native value, but only when that native value is one of the allowed ones.
 * Anything else passes through unchanged and fails validation as before.
 */
export function nativeOptionValue(input: unknown, allowed: readonly IntakeOptionValue[]): unknown {
  if (typeof input !== "string" || allowed.includes(input)) return input;
  const text = input.trim();
  let native: unknown = input;
  if (text === "true") native = true;
  else if (text === "false") native = false;
  else if (text.length > 0 && Number.isFinite(Number(text))) native = Number(text);
  return allowed.includes(native as IntakeOptionValue) ? native : input;
}

/**
 * One value from a fixed list: an enum for strings (its error lists the choices), literals otherwise.
 * A list with any non-string value also takes that value's string form (see nativeOptionValue);
 * the advertised schema still shows the native values.
 */
function oneOf(values: readonly IntakeOptionValue[]): ZodTypeAny {
  const unique = [...new Set(values)];
  if (unique.length === 0) return z.unknown();
  if (unique.every((v) => typeof v === "string")) {
    return z.enum(unique as [string, ...string[]]);
  }
  const literals = unique.map((v) => z.literal(v)) as unknown as [ZodTypeAny, ZodTypeAny, ...ZodTypeAny[]];
  const native = unique.length === 1 ? z.literal(unique[0]) : z.union(literals);
  return z.preprocess((input) => nativeOptionValue(input, unique), native);
}

function valuesOf(spec: { options?: readonly { value: IntakeOptionValue }[]; legacyValues?: readonly IntakeOptionValue[] }): IntakeOptionValue[] {
  return [...(spec.options ?? []).map((o) => o.value), ...(spec.legacyValues ?? [])];
}

function withRange(schema: z.ZodNumber, field: { min?: number; max?: number }): z.ZodNumber {
  let s = schema;
  if (typeof field.min === "number") s = s.min(field.min);
  if (typeof field.max === "number") s = s.max(field.max);
  return s;
}

/** A row field (or a nested field inside a details or inputs map). */
function zodForRowField(field: IntakeRowField, parentValues: readonly IntakeOptionValue[]): ZodTypeAny {
  let schema: ZodTypeAny;
  switch (field.type) {
    case "option_value":
      schema = parentValues.length > 0 ? oneOf(parentValues) : z.string();
      break;
    case "choice":
      schema = oneOf(valuesOf(field));
      break;
    case "choice_list":
      schema = z.array(oneOf(valuesOf(field)));
      break;
    case "number":
      schema = withRange(z.number(), field);
      break;
    case "text_list":
      schema = z.array(z.string());
      break;
    case "map":
      schema = z.object(rowShape(field.fields ?? [], parentValues)).passthrough();
      break;
    case "text":
    case "iso_date":
      schema = z.string();
      break;
    default:
      schema = z.unknown();
  }
  const appliesTo = field.appliesTo && field.appliesTo.length > 0 ? `Only for: ${field.appliesTo.join(", ")}.` : "";
  return schema.optional().describe(describe(field.label, field.meaning, appliesTo));
}

function rowShape(fields: readonly IntakeRowField[], parentValues: readonly IntakeOptionValue[]): Record<string, ZodTypeAny> {
  const shape: Record<string, ZodTypeAny> = {};
  for (const field of fields) shape[field.key] = zodForRowField(field, parentValues);
  return shape;
}

/** The canonical value for one answers question, without optional() or a description. */
function zodForAnswer(q: IntakeQuestionSpec): ZodTypeAny {
  const values = valuesOf(q);
  switch (q.answerShape) {
    case "activity_rows":
    case "best_rows":
    case "event_rows": {
      const rows = z.array(z.object(rowShape(q.rowFields ?? [], values)).passthrough());
      return q.maxItems ? rows.max(q.maxItems) : rows;
    }
    case "day_parts_map": {
      const shape: Record<string, ZodTypeAny> = {};
      for (const day of q.days ?? []) shape[day] = z.array(oneOf(values)).optional();
      return z.object(shape).passthrough();
    }
    case "places":
      return z.union([oneOf(values), z.object({ places: z.array(oneOf(values)) }).passthrough()]);
    default:
      break;
  }
  if (values.length > 0) return q.selection === "multi" ? z.array(oneOf(values)) : oneOf(values);
  if (q.valueType === "iso_date" || q.type === "text_prompt") return z.string();
  if (q.type === "number_card" || q.type === "birth_year_picker") return z.number();
  return z.unknown();
}

function answerExtra(q: IntakeQuestionSpec): string {
  const parts: string[] = [];
  if (q.answerShape === "places") parts.push("Send one place as its value, or several as { places: [...] }.");
  if (q.answerShape === "day_parts_map") parts.push(`Day keys: ${(q.days ?? []).join(", ")}.`);
  if (q.repeatable) {
    for (const [id, max] of Object.entries(q.repeatable)) parts.push(`Up to ${max} rows with id ${id}.`);
  }
  if (q.maxItems) parts.push(`Up to ${q.maxItems} ${String(q.label ?? "rows").toLowerCase()}.`);
  if (q.required) parts.push("Required.");
  return parts.join(" ");
}

/** The questions whose answer goes under `answers`, and under `freeText`. */
export const ANSWER_QUESTIONS = INTAKE_QUESTIONS.filter((q) => q.target === "answers");
export const FREE_TEXT_QUESTIONS = INTAKE_QUESTIONS.filter((q) => q.target === "freeText" && q.dynamic !== true);
export const DYNAMIC_FREE_TEXT_QUESTIONS = INTAKE_QUESTIONS.filter((q) => q.target === "freeText" && q.dynamic === true);

/**
 * DEPRECATED: the earlier connector dialect, frozen. Only the spellings the app's definition does not
 * already accept are here (a boolean for yes or no, a free string where the app has a list, keys the
 * app no longer asks). The server converts each of them. Never add to this list.
 */
const OLDER_CONNECTOR_ANSWERS: Record<string, ZodTypeAny> = {
  is_pregnant: z.boolean(),
  has_injuries: z.boolean(),
  pregnancy_trimester: z.string().max(40),
  training_environment: z.literal("mixed"),
  equipment: z.array(z.string()),
  gender: z.string(),
  experience_level: z.string(),
  preferred_units: z.string(),
  injuries: z.unknown(),
  goal: z.unknown(),
  experience: z.unknown(),
};

/** The keys the older dialect widens or adds (for tests and the rule that it never grows). */
export const OLDER_CONNECTOR_KEYS: readonly string[] = Object.keys(OLDER_CONNECTOR_ANSWERS);

function buildAnswersShape(): Record<string, ZodTypeAny> {
  const shape: Record<string, ZodTypeAny> = {};
  for (const q of ANSWER_QUESTIONS) {
    const canonical = zodForAnswer(q);
    const older = OLDER_CONNECTOR_ANSWERS[q.key];
    const schema = older ? z.union([canonical, older]) : canonical;
    shape[q.key] = schema.nullable().optional().describe(describe(q.label, q.meaning, answerExtra(q) + (older ? DEPRECATED_NOTE : "")));
  }
  // Free text used to be sent inside answers; still accepted there, but it belongs in freeText.
  for (const q of FREE_TEXT_QUESTIONS) {
    if (shape[q.key]) continue;
    shape[q.key] = z.string().nullable().optional().describe(`Deprecated here: send ${q.key} in freeText instead.`);
  }
  for (const [key, older] of Object.entries(OLDER_CONNECTOR_ANSWERS)) {
    if (shape[key]) continue;
    shape[key] = older.nullable().optional().describe("Older connector key, still accepted (deprecated). Use the app's keys from get_intake_questions.");
  }
  return shape;
}

/**
 * The intake answers, keyed as the app keys them. Unknown keys still pass (passthrough): the server
 * replies with a warning for any key or value it does not know, and saves the rest.
 */
export const intakeAnswersSchema = z.object(buildAnswersShape()).passthrough();

function buildFreeTextShape(): Record<string, ZodTypeAny> {
  const shape: Record<string, ZodTypeAny> = {};
  for (const q of FREE_TEXT_QUESTIONS) shape[q.key] = z.string().nullable().optional().describe(describe(q.label, q.meaning));
  return shape;
}

const dynamicNote = DYNAMIC_FREE_TEXT_QUESTIONS.map((q) => `Keys starting ${q.keyPrefix}: ${describe(q.label, q.meaning)}`).join(" ");

/** The free text answers, in the athlete's own words. */
export const intakeFreeTextSchema = z
  .object(buildFreeTextShape())
  .passthrough()
  .describe(`Free text answers in the athlete's own words.${dynamicNote ? ` ${dynamicNote}` : ""}`);

/** One note from the server about a key or value it did not know. Nothing is rejected for it. */
export interface IntakeWarning {
  key?: string;
  field?: string;
  problem?: string;
  value?: unknown;
  validChoices?: unknown[];
  message?: string;
}

export function warningsOf(result: Record<string, unknown>): IntakeWarning[] {
  return Array.isArray(result.warnings)
    ? (result.warnings.filter((w) => w !== null && typeof w === "object") as IntakeWarning[])
    : [];
}

/** Plain words the model can act on: what was not understood, and what to send instead. */
export function describeIntakeWarnings(warnings: readonly IntakeWarning[]): string | null {
  if (warnings.length === 0) return null;
  const lines = warnings.map((w) => {
    const where = [w.key, w.field].filter((p) => typeof p === "string" && p.length > 0).join(".");
    const said = w.message ?? w.problem ?? "not understood";
    const choices = Array.isArray(w.validChoices) && w.validChoices.length > 0
      ? ` Valid choices: ${w.validChoices.map((c) => String(c)).join(", ")}.`
      : "";
    return `${where ? `${where}: ` : ""}${said}${choices}`;
  });
  return (
    `The rest was saved, but ${warnings.length === 1 ? "one answer was" : `${warnings.length} answers were`} not understood. ` +
    `Send ${warnings.length === 1 ? "it" : "them"} again with complete_intake using the keys and values from get_intake_questions: ` +
    lines.join(" ")
  );
}
