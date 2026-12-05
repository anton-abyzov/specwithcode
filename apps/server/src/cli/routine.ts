/**
 * `specweave-studio routine`: list, create, change, run and delete routines
 * (scheduled tasks) from a shell. Each verb calls the app's own schedule tool
 * (`list_scheduled_tasks`, `schedule_task`, `update_scheduled_task`,
 * `run_scheduled_task_now`, `delete_scheduled_task`).
 *
 * @module routine
 */
import { HostProcessWorkingDirectory } from "@specweave-studio/shared/hostProcess";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { Argument, Command, Flag } from "effect/cli";

import { withStudioMcp } from "./studioMcpClient.ts";
import { modelSelectionOf } from "./thread.ts";
import {
  isRecord,
  messageFrom,
  oneLine,
  parseDurationMs,
  printJson,
  resolveProject,
  table,
  text,
  toolFlags,
  usageError,
  reportToolErrors,
} from "./toolCommand.ts";

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export interface ScheduleFlags {
  readonly every: string | undefined;
  readonly at: string | undefined;
  readonly weekdays: string | undefined;
  readonly monthly: number | undefined;
  readonly once: string | undefined;
  readonly manual: boolean;
  readonly webhook: boolean;
}

type Built<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly reason: string };

const parseWeekdays = (value: string): Built<ReadonlyArray<number>> => {
  const days: Array<number> = [];
  for (const part of value.split(",").map((entry) => entry.trim().toLowerCase())) {
    if (part.length === 0) continue;
    const named = WEEKDAYS.indexOf(part.slice(0, 3) as (typeof WEEKDAYS)[number]);
    const day = named >= 0 ? named : /^[0-6]$/u.test(part) ? Number(part) : -1;
    if (day < 0) {
      return {
        ok: false,
        reason: `--weekdays: "${part}" is not a day. Use mon,tue,... or 0 (Sunday) to 6.`,
      };
    }
    if (!days.includes(day)) days.push(day);
  }
  return { ok: true, value: days.toSorted((left, right) => left - right) };
};

/** The trigger the schedule flags name, or undefined when none was given. */
export const buildSchedule = (flags: ScheduleFlags): Built<Record<string, unknown> | undefined> => {
  const chosen = [
    flags.every !== undefined,
    flags.at !== undefined || flags.monthly !== undefined,
    flags.once !== undefined,
    flags.manual,
    flags.webhook,
  ].filter(Boolean).length;
  if (chosen === 0) {
    return flags.weekdays === undefined
      ? { ok: true, value: undefined }
      : { ok: false, reason: "--weekdays goes with --at <HH:MM>." };
  }
  if (chosen > 1) {
    return {
      ok: false,
      reason:
        "Pass one trigger: --every, --at (with --weekdays or --monthly), --once, --manual or --webhook.",
    };
  }
  if (flags.every !== undefined) {
    const everyMs = parseDurationMs(flags.every);
    return everyMs === null || everyMs < 60_000
      ? {
          ok: false,
          reason: "--every takes a number and a unit, at least one minute: 5m, 2h or 1d.",
        }
      : { ok: true, value: { type: "interval", everyMs } };
  }
  if (flags.once !== undefined) {
    const at = DateTime.make(flags.once);
    return Option.isNone(at)
      ? { ok: false, reason: "--once takes a date and time, such as 2027-01-15T09:00:00-05:00." }
      : { ok: true, value: { type: "once", at: DateTime.formatIso(at.value) } };
  }
  if (flags.manual) return { ok: true, value: { type: "manual" } };
  if (flags.webhook) return { ok: true, value: { type: "webhook" } };
  if (flags.at === undefined || !/^([01]?\d|2[0-3]):[0-5]\d$/u.test(flags.at)) {
    return { ok: false, reason: "--at takes a 24-hour time, such as 09:30." };
  }
  if (flags.monthly !== undefined) {
    if (flags.weekdays !== undefined)
      return { ok: false, reason: "--monthly and --weekdays do not combine." };
    return flags.monthly >= 1 && flags.monthly <= 28
      ? { ok: true, value: { type: "monthly", dayOfMonth: flags.monthly, timeOfDay: flags.at } }
      : { ok: false, reason: "--monthly takes a day of the month from 1 to 28." };
  }
  if (flags.weekdays === undefined)
    return { ok: true, value: { type: "fixed_time", timeOfDay: flags.at } };
  const weekdays = parseWeekdays(flags.weekdays);
  return weekdays.ok
    ? { ok: true, value: { type: "fixed_time", timeOfDay: flags.at, weekdays: weekdays.value } }
    : weekdays;
};

/** A stored trigger in a few words. */
export const describeSchedule = (schedule: unknown): string => {
  if (!isRecord(schedule)) return "";
  switch (schedule.type) {
    case "interval": {
      const ms = typeof schedule.everyMs === "number" ? schedule.everyMs : 0;
      const [amount, unit] =
        ms % 86_400_000 === 0
          ? [ms / 86_400_000, "d"]
          : ms % 3_600_000 === 0
            ? [ms / 3_600_000, "h"]
            : [Math.round(ms / 60_000), "m"];
      return `every ${amount}${unit}`;
    }
    case "fixed_time": {
      const days = Array.isArray(schedule.weekdays)
        ? schedule.weekdays.map((day) => WEEKDAYS[Number(day)] ?? String(day)).join(",")
        : "";
      return `at ${text(schedule.timeOfDay)}${days.length > 0 ? ` on ${days}` : " daily"}`;
    }
    case "monthly":
      return `day ${text(schedule.dayOfMonth)} at ${text(schedule.timeOfDay)}`;
    case "once":
      return `once ${text(schedule.at)}`;
    default:
      return text(schedule.type);
  }
};

export const formatRoutineList = (result: unknown): string => {
  const tasks =
    isRecord(result) && Array.isArray(result.tasks) ? result.tasks.filter(isRecord) : [];
  if (tasks.length === 0) return "No routines.";
  return table(
    ["ROUTINE", "ON", "TRIGGER", "LAST RUN", "NEXT RUN (UTC)", "TITLE"],
    tasks.map((task) => [
      text(task.scheduledTaskId),
      task.enabled === true ? "yes" : "no",
      describeSchedule(task.schedule),
      text(task.lastRunStatus),
      text(task.nextRunAt, "-").slice(0, 16).replace("T", " "),
      oneLine(text(task.title), 60),
    ]),
  );
};

const formatRoutine = (task: unknown, verb: string): string => {
  if (!isRecord(task)) return `${verb}.`;
  const webhook = text(task.webhookUrl);
  return [
    `${verb} routine ${text(task.scheduledTaskId)} (${text(task.title)}): ${describeSchedule(task.schedule)}, ${task.enabled === true ? "on" : "off"}.`,
    ...(webhook.length > 0 ? [`Webhook URL: ${webhook}`] : []),
  ].join("\n");
};

const optional = <A>(value: Option.Option<A>): A | undefined => Option.getOrUndefined(value);

const scheduleFlags = {
  every: Flag.String("every").pipe(
    Flag.withDescription("Run repeatedly: 5m, 2h or 1d (at least one minute)."),
    Flag.optional,
  ),
  at: Flag.String("at").pipe(
    Flag.withDescription(
      "Run at a local time each day, such as 09:30; narrow it with --weekdays or --monthly.",
    ),
    Flag.optional,
  ),
  weekdays: Flag.String("weekdays").pipe(
    Flag.withDescription("With --at: only these days, such as mon,wed,fri."),
    Flag.optional,
  ),
  monthly: Flag.Int("monthly").pipe(
    Flag.withDescription("With --at: once a month on this day, 1 to 28."),
    Flag.optional,
  ),
  once: Flag.String("once").pipe(
    Flag.withDescription("Run one time at this date and time, then turn off."),
    Flag.optional,
  ),
  manual: Flag.Boolean("manual").pipe(
    Flag.withDescription("Run only when asked, with `routine run`."),
    Flag.withDefault(false),
  ),
  webhook: Flag.Boolean("webhook").pipe(
    Flag.withDescription("Run on each request to a generated URL."),
    Flag.withDefault(false),
  ),
  check: Flag.String("check").pipe(
    Flag.withDescription(
      "A shell command run first on each trigger; the agent wakes only when it exits 0. Quiet runs use no provider.",
    ),
    Flag.optional,
  ),
  stopAfterPass: Flag.Boolean("stop-after-pass").pipe(
    Flag.withDescription(
      "With --check: turn the routine off after the first run whose check passes.",
    ),
    Flag.withDefault(false),
  ),
  title: Flag.String("title").pipe(Flag.withDescription("The routine's name."), Flag.optional),
  model: Flag.String("model").pipe(
    Flag.withDescription(
      "Pin every run to <provider>/<model>. Default: the model the thread would use.",
    ),
    Flag.optional,
  ),
} as const;

const scheduleOf = (flags: {
  readonly every: Option.Option<string>;
  readonly at: Option.Option<string>;
  readonly weekdays: Option.Option<string>;
  readonly monthly: Option.Option<number>;
  readonly once: Option.Option<string>;
  readonly manual: boolean;
  readonly webhook: boolean;
}) =>
  buildSchedule({
    every: optional(flags.every),
    at: optional(flags.at),
    weekdays: optional(flags.weekdays),
    monthly: optional(flags.monthly),
    once: optional(flags.once),
    manual: flags.manual,
    webhook: flags.webhook,
  });

const checkOf = (flags: {
  readonly check: Option.Option<string>;
  readonly stopAfterPass: boolean;
}) =>
  Option.match(flags.check, {
    onNone: () => ({}),
    onSome: (command) => ({
      check: { command, ...(flags.stopAfterPass ? { stopAfterPass: true } : {}) },
    }),
  });

const listCommand = Command.make("list", {
  ...toolFlags,
  project: Flag.String("project").pipe(
    Flag.withDescription(
      "Only this project's routines: its id, title or folder. Default: every project.",
    ),
    Flag.optional,
  ),
}).pipe(
  Command.withDescription("List routines with their trigger, last run and next run."),
  Command.withHandler(
    Effect.fn("cli.routine.list")(function* (flags) {
      const cwd = yield* HostProcessWorkingDirectory;
      const path = yield* Path.Path;
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const project = Option.isNone(flags.project)
            ? undefined
            : yield* resolveProject(session, flags.project.value, {
                cwd,
                resolve: (value) => path.resolve(cwd, value),
              });
          const result = yield* session.callTool(
            "list_scheduled_tasks",
            project === undefined ? {} : { projectId: project.id },
          );
          return yield* flags.json ? printJson(result) : Console.log(formatRoutineList(result));
        }),
      );
    }, reportToolErrors),
  ),
);

const createCommand = Command.make("create", {
  ...toolFlags,
  project: Flag.String("project").pipe(
    Flag.withDescription(
      "The project: its id, title or folder. Default: the project that holds the current directory.",
    ),
    Flag.optional,
  ),
  prompt: Flag.String("prompt").pipe(
    Flag.withAlias("m"),
    Flag.withDescription("What each run does. `-` reads it from standard input."),
  ),
  ...scheduleFlags,
  disabled: Flag.Boolean("disabled").pipe(
    Flag.withDescription("Create it turned off."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Create a routine: a prompt run on a trigger (--every, --at, --once, --manual or --webhook) in a thread of its own.",
  ),
  Command.withHandler(
    Effect.fn("cli.routine.create")(function* (flags) {
      const prompt = yield* messageFrom(flags.prompt);
      const schedule = scheduleOf(flags);
      if (!schedule.ok) return yield* usageError(schedule.reason);
      if (schedule.value === undefined) {
        return yield* usageError(
          "Give the routine a trigger: --every 30m, --at 09:30, --once <date-time>, --manual or --webhook.",
        );
      }
      const model = modelSelectionOf(optional(flags.model), undefined);
      if (!model.ok) return yield* usageError(model.reason);
      const cwd = yield* HostProcessWorkingDirectory;
      const path = yield* Path.Path;
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const project = yield* resolveProject(session, optional(flags.project), {
            cwd,
            resolve: (value) => path.resolve(cwd, value),
          });
          const result = yield* session.callTool("schedule_task", {
            projectId: project.id,
            prompt,
            schedule: schedule.value,
            ownThread: true,
            ...Option.match(flags.title, { onNone: () => ({}), onSome: (title) => ({ title }) }),
            ...(flags.disabled ? { enabled: false } : {}),
            ...checkOf(flags),
            ...model.value,
          });
          return yield* flags.json
            ? printJson(result)
            : Console.log(formatRoutine(result, "Created"));
        }),
      );
    }, reportToolErrors),
  ),
);

const routineArgument = Argument.String("routine").pipe(
  Argument.withDescription("The routine's id, from `routine list`."),
);

const updateCommand = Command.make("update", {
  ...toolFlags,
  routine: routineArgument,
  prompt: Flag.String("prompt").pipe(
    Flag.withAlias("m"),
    Flag.withDescription("A new prompt. `-` reads it from standard input."),
    Flag.optional,
  ),
  ...scheduleFlags,
  enable: Flag.Boolean("enable").pipe(Flag.withDescription("Turn it on."), Flag.withDefault(false)),
  disable: Flag.Boolean("disable").pipe(
    Flag.withDescription("Turn it off."),
    Flag.withDefault(false),
  ),
  noCheck: Flag.Boolean("no-check").pipe(
    Flag.withDescription("Remove its shell check."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Change a routine's prompt, trigger, check or name, or turn it on or off.",
  ),
  Command.withHandler(
    Effect.fn("cli.routine.update")(function* (flags) {
      if (flags.enable && flags.disable)
        return yield* usageError("Pass --enable or --disable, not both.");
      const prompt = yield* messageFrom(optional(flags.prompt));
      const schedule = scheduleOf(flags);
      if (!schedule.ok) return yield* usageError(schedule.reason);
      const model = modelSelectionOf(optional(flags.model), undefined);
      if (!model.ok) return yield* usageError(model.reason);
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          // Another machine's routine changes only on the definition last read.
          const listed = yield* session.callTool("list_scheduled_tasks", {});
          const tasks =
            isRecord(listed) && Array.isArray(listed.tasks) ? listed.tasks.filter(isRecord) : [];
          const current = tasks.find((task) => task.scheduledTaskId === flags.routine);
          const result = yield* session.callTool("update_scheduled_task", {
            scheduledTaskId: flags.routine,
            ...(prompt === undefined ? {} : { prompt }),
            ...(schedule.value === undefined ? {} : { schedule: schedule.value }),
            ...Option.match(flags.title, { onNone: () => ({}), onSome: (title) => ({ title }) }),
            ...(flags.enable ? { enabled: true } : flags.disable ? { enabled: false } : {}),
            ...(flags.noCheck ? { check: null } : checkOf(flags)),
            ...model.value,
            ...(typeof current?.definitionHash === "string"
              ? { definitionHash: current.definitionHash }
              : {}),
          });
          return yield* flags.json
            ? printJson(result)
            : Console.log(formatRoutine(result, "Updated"));
        }),
      );
    }, reportToolErrors),
  ),
);

const runCommand = Command.make("run", { ...toolFlags, routine: routineArgument }).pipe(
  Command.withDescription(
    "Run a routine now. Prints the thread it runs in; `thread follow` shows the run.",
  ),
  Command.withHandler(
    Effect.fn("cli.routine.run")(function* (flags) {
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const result = yield* session.callTool("run_scheduled_task_now", {
            taskId: flags.routine,
          });
          if (flags.json) return yield* printJson(result);
          const thread = isRecord(result) ? text(result.threadId) : "";
          return yield* Console.log(
            `Started routine ${flags.routine}${thread.length > 0 ? ` in thread ${thread}` : ""}.`,
          );
        }),
      );
    }, reportToolErrors),
  ),
);

const deleteCommand = Command.make("delete", { ...toolFlags, routine: routineArgument }).pipe(
  Command.withDescription("Delete a routine. Its thread and past runs are kept."),
  Command.withHandler(
    Effect.fn("cli.routine.delete")(function* (flags) {
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const listed = yield* session.callTool("list_scheduled_tasks", {});
          const tasks =
            isRecord(listed) && Array.isArray(listed.tasks) ? listed.tasks.filter(isRecord) : [];
          const current = tasks.find((task) => task.scheduledTaskId === flags.routine);
          const result = yield* session.callTool("delete_scheduled_task", {
            scheduledTaskId: flags.routine,
            ...(typeof current?.definitionHash === "string"
              ? { definitionHash: current.definitionHash }
              : {}),
          });
          if (flags.json) return yield* printJson(result);
          return yield* Console.log(
            isRecord(result) && result.deleted === true
              ? `Deleted routine ${flags.routine}.`
              : `No routine ${flags.routine} was found.`,
          );
        }),
      );
    }, reportToolErrors),
  ),
);

export const routineCommand = Command.make("routine").pipe(
  Command.withDescription("List, create, change, run and delete routines (scheduled tasks)."),
  Command.withAlias("schedule"),
  Command.withSubcommands([listCommand, createCommand, updateCommand, runCommand, deleteCommand]),
);
