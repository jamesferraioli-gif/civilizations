"use client";

import { useState } from "react";
import type { BuilderRollEntry, Project, ProjectList } from "../../lib/projects";
import type { Turn } from "../../lib/turn";
import { TurnError, useTurn } from "../turn/use-turn";
import { useView } from "../worldview/store";
import { useDonate, useProjects } from "./use-projects";

/**
 * Shared projects: what the civilization is building together, what stands,
 * and who built it. Everything shown comes from the server as it is: the order
 * of the roll, the progress and the upkeep are never worked out here.
 */

const percent = (share: number) => `${Math.round(share * 100)}%`;

const UPKEEP_LABEL = { healthy: "Healthy", decaying: "Decaying", ruin: "Ruin" } as const;
const UPKEEP_STYLE = {
  healthy: "border-emerald-700 bg-emerald-950/50 text-emerald-200",
  decaying: "border-amber-600 bg-amber-950/50 text-amber-200",
  ruin: "border-red-700 bg-red-950/50 text-red-200",
} as const;

/** What a player can do here, and why not when they cannot. */
export interface ProjectViewer {
  /** Null for a spectator, or a player with no living character. */
  turn: Turn | null;
  /** Why nothing can be done, when nothing can: shown beside the controls. */
  blocked: string | null;
}

/** How many names the roll shows before "Show all". */
const ROLL_SHOWN = 10;

export function BuilderRoll({ roll }: { roll: readonly BuilderRollEntry[] }) {
  const [all, setAll] = useState(false);
  if (roll.length === 0) {
    return <p className="text-xs text-stone-500">Nobody is on the roll of builders yet.</p>;
  }
  const shown = all ? roll : roll.slice(0, ROLL_SHOWN);
  return (
    <div className="space-y-1">
      <p className="text-xs text-stone-400">Roll of builders</p>
      <ol aria-label="Roll of builders" className="space-y-0.5 text-sm">
        {shown.map((entry) => (
          <li key={entry.lineage_id} className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate">
              <span className="text-stone-500 tabular-nums">{entry.rank}.</span>{" "}
              <a
                href={`/world?lineage=${entry.lineage_id}`}
                className="underline"
                onClick={(event) => {
                  // Already in the world: open the lineage's card without leaving.
                  event.preventDefault();
                  useView.getState().select({ kind: "lineage", id: entry.lineage_id });
                }}
              >
                {entry.lineage}
              </a>
            </span>
            <span className="shrink-0 text-xs text-stone-400 tabular-nums">
              {entry.labour} labour · {entry.gold} gold
            </span>
          </li>
        ))}
      </ol>
      {roll.length > ROLL_SHOWN && !all && (
        <button type="button" onClick={() => setAll(true)} className="text-xs underline">
          Show all {roll.length}
        </button>
      )}
    </div>
  );
}

function Donate({ project, gold }: { project: Project; gold: number }) {
  const donate = useDonate();
  const [text, setText] = useState("");
  const amount = Number(text);
  const whole = /^[0-9]+$/.test(text) && amount > 0;
  const tooMuch = whole && amount > gold;
  const problem =
    text === ""
      ? null
      : !whole
        ? "Enter a whole number of gold."
        : tooMuch
          ? `You have ${gold} gold.`
          : null;
  return (
    <form
      className="space-y-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (!whole || tooMuch || donate.isPending) return;
        donate.mutate({ projectId: project.id, amount }, { onSuccess: () => setText("") });
      }}
    >
      <div className="flex items-center gap-2">
        <label className="sr-only" htmlFor={`donate-${project.id}`}>
          Gold to give to the {project.name}
        </label>
        <input
          id={`donate-${project.id}`}
          inputMode="numeric"
          value={text}
          onChange={(event) => {
            setText(event.target.value.trim());
            donate.reset();
          }}
          placeholder="Gold"
          className="w-20 rounded-md border border-stone-600 bg-stone-950 px-2 py-1.5 text-sm"
        />
        <button
          type="submit"
          disabled={!whole || tooMuch || donate.isPending}
          className="rounded-md border border-stone-500 px-3 py-1.5 text-sm disabled:opacity-50"
        >
          {donate.isPending ? "Giving…" : "Donate"}
        </button>
        <span className="text-xs text-stone-400">You have {gold} gold</span>
      </div>
      {problem && <p className="text-xs text-amber-300">{problem}</p>}
      {donate.isError && (
        <p role="alert" className="text-xs text-red-300">
          {donate.error.message}
        </p>
      )}
      {donate.isSuccess && (
        <p role="status" className="text-xs text-emerald-300">
          Given. Gold given is spent: it does not come back.
        </p>
      )}
    </form>
  );
}

export function ProjectCard({ project, viewer }: { project: Project; viewer: ProjectViewer }) {
  const { submit } = useTurn();
  const turn = viewer.turn;
  const open = project.state === "open";
  const buildingThis =
    turn?.action?.action_type === "build" && turn.action.target_project_id === project.id;
  const canBuildHere = !!turn?.build_targets?.some((target) => target.id === project.id);
  const buildOption = turn?.actions.find((action) => action.action_type === "build");
  // Why the controls are off, said beside them: a silent grey button reads as broken.
  const reason = !open
    ? project.state === "destroyed"
      ? "Lost to a cataclysm. Nothing more can be put into it."
      : "Finished. Nothing more can be put into it."
    : viewer.blocked
      ? viewer.blocked
      : turn?.resolving
        ? "The year is being resolved."
        : null;
  const buildReason =
    reason ??
    (!canBuildHere
      ? "You can only build in your own region."
      : buildOption && !buildOption.enabled
        ? `${buildOption.reason}.`
        : null);
  const mine = turn?.contributions?.find((given) => given.project_id === project.id);

  return (
    <article
      aria-label={project.name}
      className="space-y-3 rounded-lg border border-stone-700 bg-stone-900/40 p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold">{project.name}</h3>
          <p className="text-xs text-stone-400">In {project.region.name}</p>
        </div>
        {project.upkeep && (
          <span
            className={`rounded-full border px-2 py-0.5 text-xs font-medium ${UPKEEP_STYLE[project.upkeep.status]}`}
          >
            Upkeep: {UPKEEP_LABEL[project.upkeep.status]}
          </span>
        )}
        {project.state === "destroyed" && (
          <span className="rounded-full border border-stone-600 px-2 py-0.5 text-xs text-stone-300">
            Destroyed
          </span>
        )}
      </header>
      <p className="text-sm text-stone-300">{project.benefit}</p>

      <div>
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-stone-400">Labour</span>
          <span className="tabular-nums">
            {project.progress} / {project.labour_required}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={`${project.name} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={project.progress_percent}
          className="mt-1 h-2 overflow-hidden rounded-full bg-stone-800"
        >
          <div className="h-full bg-amber-300" style={{ width: `${project.progress_percent}%` }} />
        </div>
      </div>

      {project.upkeep && (
        <p className="text-xs text-stone-400">
          Needs {percent(project.upkeep.required_builder_share)} of the living to hold a builder’s
          skill. Now: {percent(project.upkeep.builder_share)}.
          {project.upkeep.status !== "healthy" &&
            ` It gives ${percent(project.strength)} of its benefit.`}
        </p>
      )}

      {open && (
        <div className="space-y-2 border-t border-stone-800 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={buildReason !== null || submit.isPending || buildingThis}
              onClick={() =>
                submit.mutate({
                  action_type: "build",
                  target_project_id: project.id,
                  // An answer to this year's dilemma, if one was given, is kept.
                  dilemma_answer: turn?.action?.dilemma_answer ?? null,
                })
              }
              className="rounded-md bg-amber-200 px-3 py-1.5 text-sm font-medium text-stone-900 disabled:opacity-50"
            >
              Build
            </button>
            {buildingThis && (
              <span role="status" className="text-sm text-emerald-300">
                Your action today: Build
              </span>
            )}
            {buildReason && !buildingThis && (
              <span className="text-xs text-stone-400">{buildReason}</span>
            )}
          </div>
          {submit.isError && (
            <p role="alert" className="text-xs text-red-300">
              {submit.error instanceof TurnError ? submit.error.message : "That did not save."}
            </p>
          )}
          {turn && !reason ? (
            <Donate project={project} gold={turn.character.gold} />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled
                className="rounded-md border border-stone-500 px-3 py-1.5 text-sm opacity-50"
              >
                Donate
              </button>
              <span className="text-xs text-stone-400">{reason}</span>
            </div>
          )}
        </div>
      )}
      {!open && reason && <p className="text-xs text-stone-400">{reason}</p>}
      {mine && (mine.labour > 0 || mine.gold > 0) && (
        <p className="text-xs text-stone-300">
          You have put in {Math.round(mine.labour)} labour and {mine.gold} gold.
        </p>
      )}
      <BuilderRoll roll={project.roll} />
    </article>
  );
}

const GROUPS: { title: string; states: Project["state"][] }[] = [
  { title: "In progress", states: ["open"] },
  { title: "Finished", states: ["complete", "decaying"] },
  { title: "Ruined or lost", states: ["ruined", "destroyed"] },
];

export function ProjectsView({ list, viewer }: { list: ProjectList; viewer: ProjectViewer }) {
  if (list.projects.length === 0) {
    return (
      <p className="text-stone-300">
        Nothing is being built yet. The first shared project, the Granary, opens when the
        civilization reaches the Agricultural era.
      </p>
    );
  }
  return (
    <div className="space-y-6">
      <p className="text-sm text-stone-400">
        A shared project protects or strengthens everyone once it is finished. Put labour in with
        Build, or give gold. Gold given is spent.
      </p>
      {GROUPS.map((group) => {
        const projects = list.projects.filter((project) => group.states.includes(project.state));
        if (projects.length === 0) return null;
        return (
          <section key={group.title} aria-label={group.title} className="space-y-3">
            <h2 className="text-sm font-medium text-stone-400">{group.title}</h2>
            {projects.map((project) => (
              <ProjectCard key={project.id} project={project} viewer={viewer} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

/** The Projects window. */
export function ProjectsScreen() {
  const projects = useProjects();
  const { query: turn } = useTurn();
  const viewer: ProjectViewer = turn.data
    ? { turn: turn.data.turn, blocked: null }
    : {
        turn: null,
        blocked:
          turn.error?.kind === "signed_out"
            ? "Sign in to build or give."
            : turn.error?.kind === "no_character"
              ? "Only a living character can build or give. You are waiting to be born."
              : "Your turn could not be loaded.",
      };
  if (projects.data) return <ProjectsView list={projects.data} viewer={viewer} />;
  if (projects.isError) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-stone-300">{projects.error.message}</p>
        <button type="button" onClick={() => void projects.refetch()} className="text-sm underline">
          Try again
        </button>
      </div>
    );
  }
  return <p className="text-stone-400">Loading…</p>;
}

/** The dashboard's block: each project being built or standing, with how far along it is. */
export function ProjectProgress({ open }: { open?: () => void }) {
  const projects = useProjects();
  const active = (projects.data?.projects ?? []).filter(
    (project) => project.state !== "destroyed" && project.state !== "ruined",
  );
  if (active.length === 0) return null;
  return (
    <section aria-label="Shared projects" className="space-y-2">
      <h2 className="text-sm font-medium text-stone-400">Shared projects</h2>
      <ul className="space-y-1.5">
        {active.map((project) => (
          <li key={project.id} className="flex items-baseline justify-between gap-3 text-sm">
            <span>{project.name}</span>
            <span className="tabular-nums text-stone-300">
              {project.state === "open" ? `${project.progress_percent}%` : "Finished"}
            </span>
          </li>
        ))}
      </ul>
      {open && (
        <button type="button" onClick={open} className="text-sm underline">
          Open Projects
        </button>
      )}
    </section>
  );
}
