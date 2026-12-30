// A person's answer to "may we buy this?".
//
//   claim the run  →  write the answer down  →  carry on, or stop
//
// A waiting run is a row in the database, and nothing else. Claiming it is one
// UPDATE that only one answer can win, so no two answers can both be acted on.
//
// An agent must never be able to answer. There are no user accounts, so what stands
// in for a person is a passcode, typed each time, which no agent is ever given.

import { createHash, timingSafeEqual } from "node:crypto";
import type { Event } from "@openhouse/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db.js";
import { runs } from "../db/schema.js";
import { ANSWER_MS } from "./approvals.js";
import { createEmitter } from "./emit.js";
import { loadEvents } from "./log.js";
import { type RunDeps, type RunResult, resumeRun } from "./run.js";

export const AnswerRequest = z.object({
  approval_id: z.string(),
  answer: z.enum(["yes", "no", "refresh"]),
  /** Not needed to refresh: that buys nothing and only asks again. */
  passcode: z.string().max(200).default(""),
});
export type AnswerRequest = z.infer<typeof AnswerRequest>;

export interface Reply {
  status: 202 | 403 | 404 | 409;
  /** What to tell them, when it wasn't accepted. */
  error?: string;
  /** What the answer set off, for a caller that wants to wait for it. */
  work?: Promise<RunResult>;
}
export type Answerer = (runId: string, request: AnswerRequest) => Promise<Reply>;

const TRIES = 5;
export const MIN_PASSCODE = 8;
/** What the record says. It is all we know: not a name, just that they had the passcode. */
const APPROVER = "someone with the passcode";

/** The passcode, or null when people can't be asked. */
export function passcodeFrom(env: Record<string, string | undefined>): string | null {
  const passcode = env.APPROVER_PASSCODE;
  if (!passcode) return null;
  if (passcode.length >= MIN_PASSCODE) return passcode;
  console.warn(`APPROVER_PASSCODE is shorter than ${MIN_PASSCODE} characters, so it is ignored`);
  return null;
}

export function createAnswerer(deps: RunDeps, passcode: string): Answerer {
  const { db } = deps;
  const digest = (text: string) => createHash("sha256").update(text).digest();
  const expected = digest(passcode);
  // Counted per run, not per question: a refresh asks a new question.
  const wrongTries = new Map<string, number>();

  return async (runId, { approval_id, answer, passcode: typed }) => {
    const run = db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!run) return { status: 404, error: "not found" };
    if (run.status !== "waiting") {
      return { status: 409, error: "This has already been answered." };
    }

    const { events: log, unreadable, lastSeq } = loadEvents(db, runId);
    const question = openQuestion(log);
    if (!question || question.approval_id !== approval_id) {
      return { status: 409, error: "The price was checked again since. Look at the new one." };
    }
    if (unreadable > 0) {
      return { status: 409, error: "Part of this run's log can't be read, so it can't go on." };
    }
    if (hasPassed(question, Date.now())) {
      await timeOut(db, runId, log, lastSeq);
      return { status: 409, error: "Time ran out. Nothing was bought." };
    }

    if (answer !== "refresh") {
      const tries = wrongTries.get(runId) ?? 0;
      if (tries >= TRIES) {
        return { status: 403, error: "Too many wrong tries. This will time out as a no." };
      }
      if (!timingSafeEqual(digest(typed), expected)) {
        wrongTries.set(runId, tries + 1);
        return { status: 403, error: "That isn't the passcode." };
      }
    }

    if (!claim(db, runId, "running")) {
      return { status: 409, error: "This has already been answered." };
    }
    if (answer === "refresh") {
      return { status: 202, work: resumeRun(deps, runId, log, lastSeq + 1, question.action) };
    }

    const emitter = createEmitter(db, runId, deps.listener, lastSeq + 1);
    const who = { approval_id, approver: APPROVER, channel: "dashboard" as const };
    if (answer === "no") {
      await emitter.emit({
        actor: "human",
        type: "approval.denied",
        payload: { ...who, reason: "they said no" },
      });
      await emitter.emit(ending("approval_denied", "you said no", question));
      setStatus(db, runId, "blocked");
      return { status: 202 };
    }

    await emitter.emit({
      actor: "human",
      type: "approval.granted",
      payload: { ...who, note: null },
    });
    const now = Date.now();
    const { quote_id, quantity, amount } = question.action;
    const approval = {
      ...who,
      quote_id,
      quantity,
      max_amount: amount,
      granted_at: new Date(now).toISOString(),
      expires_at: new Date(now + ANSWER_MS).toISOString(),
    };
    return { status: 202, work: resumeRun(deps, runId, log, lastSeq + 2, approval) };
  };
}

/** Silence is a no. Ends every run whose question went unanswered. */
export async function closeUnansweredRuns(db: Db, now = Date.now()): Promise<string[]> {
  const closed: string[] = [];
  for (const { id } of db.select().from(runs).where(eq(runs.status, "waiting")).all()) {
    const { events: log, lastSeq } = loadEvents(db, id);
    const question = openQuestion(log);
    // A question that can't be read can't be answered either.
    if (question && !hasPassed(question, now)) continue;
    if (await timeOut(db, id, log, lastSeq)) closed.push(id);
  }
  return closed;
}

type Question = Extract<Event, { type: "approval.requested" }>["payload"];

function openQuestion(log: Event[]): Question | null {
  const last = log.at(-1);
  return last?.type === "approval.requested" ? last.payload : null;
}

const hasPassed = ({ expires_at }: Question, now: number) =>
  expires_at !== null && now >= Date.parse(expires_at);

async function timeOut(db: Db, runId: string, log: Event[], lastSeq: number): Promise<boolean> {
  if (!claim(db, runId, "blocked")) return false;
  await createEmitter(db, runId, undefined, lastSeq + 1).emit(
    ending("approval_timeout", "nobody answered in time", openQuestion(log)),
  );
  return true;
}

const ending = (
  blocked_by: "approval_denied" | "approval_timeout",
  reason: string,
  question: Question | null,
) => ({
  actor: "system" as const,
  type: "run.blocked" as const,
  payload: { reason, blocked_by, rule: question?.triggered_by ?? null },
});

/** Take a waiting run. False if someone else already has. */
function claim(db: Db, runId: string, status: "running" | "blocked"): boolean {
  const updatedAt = new Date().toISOString();
  return (
    db
      .update(runs)
      .set({ status, updatedAt })
      .where(and(eq(runs.id, runId), eq(runs.status, "waiting")))
      .run().changes > 0
  );
}

function setStatus(db: Db, runId: string, status: string): void {
  const updatedAt = new Date().toISOString();
  db.update(runs).set({ status, updatedAt }).where(eq(runs.id, runId)).run();
}
