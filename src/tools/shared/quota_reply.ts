/**
 * What an assistant says when something is not available on the athlete's current plan.
 *
 * The server's words are written for the app, where a plan can be chosen. In an assistant a
 * reply may say that something is not available now and when it will be. It must not say what
 * another plan gives, or carry a pricing link. One wording for every assistant.
 */

type Fields = Record<string, unknown>;

/** Fields that lead to a purchase. They never leave the gateway. */
const SELLING_FIELDS = ["upgrade_url", "upgrade_hint", "offer"] as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A renewal instant as the app writes it: day first, UTC ("5 Dec"). Null when there is none. */
function renewalDay(value: unknown): string | null {
  const date = typeof value === "string" ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

function withDay(lead: string, next: string, renewsAt: unknown): string {
  const day = renewalDay(renewsAt);
  return day ? `${lead} ${next} unlocks on ${day}.` : lead;
}

export function scanUsedMessage(renewsAt: unknown): string {
  return withDay("Your included scan is used for now.", "Your next one", renewsAt);
}

export const CALCULATOR_NOT_SAVED_MESSAGE =
  "This result is yours to use. Saving it to your profile isn't part of your current plan.";

/** A copy without the fields that lead to a purchase. */
export function withoutSellingFields(fields: Fields): Fields {
  const copy = { ...fields };
  for (const key of SELLING_FIELDS) delete copy[key];
  return copy;
}

/**
 * A program build's result, made neutral when it was refused by the plan. When the athlete
 * already has a program (`plan`), the server's words say where it is and stay as they are.
 */
export function neutralProgramResult(result: Fields): Fields {
  if (result.status !== "quota_exceeded") return result;
  const copy = withoutSellingFields(result);
  if (copy.plan && typeof copy.message === "string") return copy;
  copy.message = withDay(
    "A new program isn't available on your current plan yet.",
    "Your next included program",
    copy.renews_at,
  );
  return copy;
}
