"use client";

import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  type Adoption,
  ROLE_LABELS,
  ROLE_NOTES,
  type Skill,
  type SkillRole,
  gold,
} from "../../lib/skills";
import { type LearnMode, type LearnOption, type Turn, eraName } from "../../lib/turn";
import { useServerNow } from "../turn/deadline-countdown";
import { TURN_KEY, TurnError, useTurn } from "../turn/use-turn";

const go = (path: string) => window.location.assign(path);
const ROLE_ORDER: SkillRole[] = ["producer", "builder", "organiser", "protector"];

/**
 * The skills window: every skill in the game with what it costs, and the ones
 * this era offers ready to learn. What can be pressed, and why not, comes from
 * the server; this screen never decides.
 */
export function SkillsScreen({ navigate = go }: { navigate?: (path: string) => void }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: true } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <SkillsView navigate={navigate} />
    </QueryClientProvider>
  );
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load.");
  return (await response.json()) as T;
}

async function postSkill(request: { skillId: string; mode: LearnMode }): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/me/skill", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    });
  } catch {
    throw new TurnError("failed", "Could not reach the server. Nothing was chosen.");
  }
  if (response.ok) return;
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  // The server's own words, as they are.
  throw new TurnError(
    response.status === 401 ? "signed_out" : "refused",
    body?.message ?? "That could not be chosen.",
  );
}

function SkillsView({ navigate }: { navigate: (path: string) => void }) {
  const client = useQueryClient();
  const { query: turnQuery } = useTurn();
  const catalogue = useQuery({
    queryKey: ["skills"],
    queryFn: () => getJson<{ skills: Skill[] }>("/api/skills"),
    staleTime: 60_000,
  });
  const adoption = useQuery({
    queryKey: ["adoption"],
    queryFn: () => getJson<Adoption>("/api/world/adoption"),
  });
  const learn = useMutation<void, TurnError, { skillId: string; mode: LearnMode }>({
    mutationFn: postSkill,
    onSettled: () => void client.invalidateQueries({ queryKey: TURN_KEY }),
  });
  const [confirming, setConfirming] = useState<string | null>(null);

  const errorKind = turnQuery.error?.kind ?? learn.error?.kind;
  useEffect(() => {
    if (errorKind === "no_character") navigate("/queue");
    if (errorKind === "signed_out") navigate("/sign-in?error=session");
  }, [errorKind, navigate]);

  if (turnQuery.isError && errorKind !== "no_character" && errorKind !== "signed_out") {
    return (
      <div role="alert" className="space-y-2 py-10 text-center">
        <p className="font-medium">Your skills could not be loaded.</p>
        <button
          type="button"
          onClick={() => void turnQuery.refetch()}
          className="rounded-md border border-stone-700 px-3 py-2 text-sm"
        >
          Try again
        </button>
      </div>
    );
  }
  if (!turnQuery.data || !catalogue.data) {
    return (
      <p role="status" className="py-16 text-center text-stone-400">
        {catalogue.isError ? "The skills could not be loaded." : "Loading skills…"}
      </p>
    );
  }

  return (
    <Loaded
      turn={turnQuery.data.turn}
      clockOffsetMs={turnQuery.data.clockOffsetMs}
      skills={catalogue.data.skills}
      adoption={adoption.data ?? null}
      saving={learn.isPending ? (learn.variables?.skillId ?? null) : null}
      error={learn.error && learn.error.kind === "refused" ? learn.error.message : null}
      confirming={confirming}
      setConfirming={setConfirming}
      onLearn={(skillId, mode) => {
        setConfirming(null);
        learn.mutate({ skillId, mode });
      }}
      navigate={navigate}
    />
  );
}

function Loaded({
  turn,
  clockOffsetMs,
  skills,
  adoption,
  saving,
  error,
  confirming,
  setConfirming,
  onLearn,
  navigate,
}: {
  turn: Turn;
  clockOffsetMs: number;
  skills: Skill[];
  adoption: Adoption | null;
  saving: string | null;
  error: string | null;
  confirming: string | null;
  setConfirming: (skillId: string | null) => void;
  onLearn: (skillId: string, mode: LearnMode) => void;
  navigate: (path: string) => void;
}) {
  const serverNow = useServerNow(clockOffsetMs);
  const closed = turn.resolving || serverNow >= Date.parse(turn.deadline_at);
  const options = new Map((turn.learn_options ?? []).map((option) => [option.skill_id, option]));
  const indicators = new Map((adoption?.skills ?? []).map((entry) => [entry.skill_id, entry]));
  const held = turn.character.skill ?? null;
  const pending = turn.action?.action_type === "learn" ? turn.action : null;
  const pendingSkill = skills.find((skill) => skill.id === pending?.target_skill_id);
  const childhood = (turn.learn_options ?? []).find((option) => option.code === "CHILDHOOD");
  const eras = [...new Set(skills.map((skill) => skill.era))].sort((a, b) => a - b);
  const reachable = (era: number) =>
    skills.some((skill) => skill.era === era && options.has(skill.id));
  // Everything up to the last era with something to learn is shown open; the rest is folded away.
  const lastOpen = Math.max(turn.world.era, ...eras.filter(reachable));

  const renderEra = (era: number) => (
    <section key={era} aria-labelledby={`era-${era}`} className="space-y-2">
      <h3 id={`era-${era}`} className="text-sm font-semibold text-stone-300">
        {eraName(era)}
        {era === turn.world.era && <span className="font-normal text-stone-500"> · now</span>}
      </h3>
      <ul className="space-y-2">
        {ROLE_ORDER.flatMap((role) =>
          skills
            .filter((skill) => skill.era === era && skill.role === role)
            .map((skill) => (
              <SkillRow
                key={skill.id}
                skill={skill}
                option={options.get(skill.id) ?? null}
                indicator={indicators.get(skill.id) ?? null}
                heldLevel={held?.id === skill.id ? held.level : 0}
                heldName={held && held.id !== skill.id ? held : null}
                pending={pending?.target_skill_id === skill.id}
                closed={closed}
                saving={saving === skill.id}
                busy={saving !== null}
                confirming={confirming === skill.id}
                setConfirming={setConfirming}
                onLearn={onLearn}
                worldEra={turn.world.era}
              />
            )),
        )}
      </ul>
    </section>
  );

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex gap-2">
            <dt className="text-stone-500">Your gold</dt>
            <dd className="font-semibold tabular-nums">{turn.character.gold}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-stone-500">Your skill</dt>
            <dd className="font-semibold">
              {held ? `${held.name}, level ${held.level}` : "None yet"}
            </dd>
          </div>
        </dl>
        <p className="text-xs text-stone-500">
          You hold one skill at a time. Learning takes your whole year. The gold is taken, and the
          skill becomes yours, when the year ends. A skill and all gold are lost at death.
        </p>
      </header>

      {childhood && (
        <p role="note" className="rounded-lg border border-amber-800 bg-amber-950/30 p-3 text-sm">
          <strong className="text-amber-200">{childhood.reason}.</strong>{" "}
          <span className="text-stone-300">Newborns cannot learn in their first three years.</span>
        </p>
      )}

      <div aria-live="polite">
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-red-800 bg-red-950/40 p-3 text-sm text-red-200"
          >
            {error}
          </p>
        )}
        {!error && pending && pendingSkill && (
          <div className="rounded-lg border border-emerald-700 bg-emerald-950/40 p-3 text-sm">
            <p className="font-medium text-emerald-200">
              ✓ This year you are {pending.learn_mode === "upgrade" ? "upgrading" : "learning"}{" "}
              {pendingSkill.name}.
            </p>
            <p className="mt-1 text-stone-300">
              Nothing has been taken yet. You can change your mind until the deadline.
            </p>
            <button
              type="button"
              onClick={() => navigate("/home")}
              className="mt-2 text-sm underline"
            >
              Back to your turn
            </button>
          </div>
        )}
      </div>

      {eras.filter((era) => era <= lastOpen).map(renderEra)}

      {eras.some((era) => era > lastOpen) && (
        <details className="rounded-lg border border-stone-800 p-3">
          <summary className="cursor-pointer text-sm text-stone-300">
            Later eras: {eras.filter((era) => era > lastOpen).length} more, not reached yet
          </summary>
          <div className="mt-3 space-y-4">
            {eras.filter((era) => era > lastOpen).map(renderEra)}
          </div>
        </details>
      )}
    </div>
  );
}

function SkillRow({
  skill,
  option,
  indicator,
  heldLevel,
  heldName,
  pending,
  closed,
  saving,
  busy,
  confirming,
  setConfirming,
  onLearn,
  worldEra,
}: {
  skill: Skill;
  option: LearnOption | null;
  indicator: Adoption["skills"][number] | null;
  /** The level the player holds this skill at. 0 when they do not hold it. */
  heldLevel: number;
  /** The different skill the player holds, which learning this one would replace. */
  heldName: { name: string; level: number } | null;
  pending: boolean;
  closed: boolean;
  saving: boolean;
  busy: boolean;
  confirming: boolean;
  setConfirming: (skillId: string | null) => void;
  onLearn: (skillId: string, mode: LearnMode) => void;
  worldEra: number;
}) {
  const reasonId = `skill-${skill.id}-reason`;
  const unavailable = closed || !option?.enabled;
  const reason = skill.is_starting
    ? worldEra > skill.era
      ? "Everyone starts with this. It is what you do with no other skill. Its day has passed: it grows less food than it did"
      : "Everyone starts with this. It is what you do with no other skill"
    : !option
      ? skill.era > worldEra
        ? `Locked: arrives with the ${eraName(skill.era)}`
        : "Cannot be learned in this era"
      : closed
        ? "The deadline has passed"
        : option.reason;
  const label = !option
    ? "Locked"
    : option.mode === "upgrade"
      ? option.cost === null
        ? "Highest level"
        : `Upgrade to level ${heldLevel + 1} · ${gold(option.cost)}`
      : `Learn · ${gold(option.cost ?? skill.cost)}`;
  const outOfBand = indicator && indicator.status !== "inside";

  const press = () => {
    if (unavailable || busy || !option) return;
    if (option.mode === "learn" && heldName) return setConfirming(skill.id);
    onLearn(skill.id, option.mode);
  };

  return (
    <li
      data-skill={skill.id}
      className={`rounded-lg border p-3 ${
        pending
          ? "border-2 border-emerald-400 bg-emerald-950/30"
          : heldLevel > 0
            ? "border-amber-600 bg-amber-950/20"
            : "border-stone-800 bg-stone-900/60"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <p className="font-semibold">
            {skill.name}
            {heldLevel > 0 && (
              <span className="ml-2 rounded bg-amber-300 px-1.5 py-0.5 text-xs font-semibold text-amber-950">
                Your skill · level {heldLevel}
              </span>
            )}
            {skill.is_gateway && (
              <span
                title={`Enough people holding this opens the ${eraName(skill.era)}`}
                className="ml-2 whitespace-nowrap rounded border border-stone-500 px-1.5 py-0.5 text-xs font-normal text-stone-300"
              >
                Gateway skill
              </span>
            )}
          </p>
          <p className="mt-0.5 text-xs text-stone-400" title={ROLE_NOTES[skill.role]}>
            {ROLE_LABELS[skill.role]}
            {!skill.is_starting && (
              <>
                {" "}
                · {gold(skill.cost)} to learn · upgrades {skill.upgrade_costs.join(" then ")} gold
              </>
            )}
          </p>
          {indicator && (
            <p className={`mt-1 text-xs ${outOfBand ? "text-amber-300" : "text-stone-500"}`}>
              {outOfBand ? "⚠ " : ""}
              {indicator.indicator}
            </p>
          )}
        </div>
        {!skill.is_starting && (
          <button
            type="button"
            onClick={press}
            aria-disabled={unavailable}
            aria-describedby={reason ? reasonId : undefined}
            className={[
              "shrink-0 rounded-md border px-3 py-2 text-sm outline-none",
              "focus-visible:ring-2 focus-visible:ring-stone-200",
              unavailable
                ? "cursor-not-allowed border-stone-700 text-stone-500"
                : "border-amber-300 bg-amber-200 font-medium text-stone-900 hover:bg-amber-100",
            ].join(" ")}
          >
            {saving ? "Saving…" : pending ? `✓ Chosen` : label}
          </button>
        )}
      </div>
      {reason && (
        <p
          id={reasonId}
          className={`mt-2 text-xs ${skill.is_starting || !option ? "text-stone-500" : "text-amber-300"}`}
        >
          {reason}.
        </p>
      )}
      {confirming && heldName && (
        <div
          role="alertdialog"
          aria-label={`Replace ${heldName.name}?`}
          className="mt-3 rounded-md border border-amber-700 bg-stone-950 p-3 text-sm"
        >
          <p>
            Learning {skill.name} <strong>replaces {heldName.name}</strong> (level {heldName.level}
            ). You hold one skill at a time: {heldName.name} and its levels are lost, and{" "}
            {skill.name} starts at level 1.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onLearn(skill.id, "learn")}
              className="rounded-md bg-amber-200 px-3 py-1.5 font-medium text-stone-900"
            >
              Replace it with {skill.name}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="rounded-md border border-stone-600 px-3 py-1.5"
            >
              Keep {heldName.name}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
