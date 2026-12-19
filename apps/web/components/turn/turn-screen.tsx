"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ActionRequest, DilemmaAnswer } from "../../lib/turn";
import { ActionCards } from "./action-cards";
import { DeadlineCountdown, useServerNow } from "./deadline-countdown";
import { NewbornBriefing } from "./newborn-briefing";
import {
  CharacterStatus,
  ForewarningPanel,
  GoalsList,
  LastDilemmaPanel,
  MissedTurnWarning,
  SituationPanel,
} from "./panels";
import { type LoadedTurn, useTurn } from "./use-turn";
import { WorldState } from "./world-state";

const go = (path: string) => window.location.assign(path);

/** The player's home: this year's choice. Wraps itself in its own query client. */
export function TurnScreen({ navigate = go }: { navigate?: (path: string) => void }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: true } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <TurnView navigate={navigate} />
    </QueryClientProvider>
  );
}

function TurnView({ navigate }: { navigate: (path: string) => void }) {
  const { query, submit, dismissBriefing } = useTurn();
  const errorKind = query.error?.kind ?? submit.error?.kind;

  // A player with no living character belongs in the queue. An ended session
  // goes back to sign-in, which says why.
  useEffect(() => {
    if (errorKind === "no_character") navigate("/queue");
    if (errorKind === "signed_out") navigate("/sign-in?error=session");
  }, [errorKind, navigate]);

  if (query.data) {
    return (
      <LoadedView
        navigate={navigate}
        loaded={query.data}
        submit={submit}
        dismissBriefing={dismissBriefing}
        refreshing={query.isFetching}
      />
    );
  }

  if (errorKind === "no_character" || errorKind === "signed_out") {
    return (
      <p role="status" className="py-16 text-center text-stone-400">
        One moment…
      </p>
    );
  }

  if (query.isError) {
    return (
      <div role="alert" className="mx-auto max-w-md space-y-3 py-16 text-center">
        <p className="font-medium">Your turn could not be loaded.</p>
        <p className="text-sm text-stone-400">
          {query.error.message} Nothing has been chosen for you.
        </p>
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="rounded-md border border-stone-700 px-3 py-2 text-sm"
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <p role="status" className="py-16 text-center text-stone-400">
      Loading your turn…
    </p>
  );
}

function LoadedView({
  navigate,
  loaded,
  submit,
  dismissBriefing,
  refreshing,
}: {
  navigate: (path: string) => void;
  loaded: LoadedTurn;
  submit: ReturnType<typeof useTurn>["submit"];
  dismissBriefing: ReturnType<typeof useTurn>["dismissBriefing"];
  refreshing: boolean;
}) {
  const { turn, clockOffsetMs } = loaded;
  const serverNow = useServerNow(clockOffsetMs);
  const closed = turn.resolving || serverNow >= Date.parse(turn.deadline_at);

  // A dilemma answer picked before any action is held here and sent with the action.
  const [pendingAnswer, setPendingAnswer] = useState<DilemmaAnswer | null>(null);
  const answer = turn.action?.dilemma_answer ?? pendingAnswer;
  const isDilemma = turn.situation?.kind === "dilemma";

  const choose = (request: ActionRequest) => {
    submit.mutate({ ...request, ...(isDilemma && answer ? { dilemma_answer: answer } : {}) });
  };

  const chooseAnswer = (next: DilemmaAnswer) => {
    setPendingAnswer(next);
    if (turn.action) {
      submit.mutate({
        action_type: turn.action.action_type,
        target_region_id: turn.action.target_region_id,
        target_project_id: turn.action.target_project_id,
        target_skill_id: turn.action.target_skill_id ?? null,
        learn_mode: turn.action.learn_mode ?? null,
        dilemma_answer: next,
      });
    }
  };

  if (!turn.briefing_seen) {
    return (
      <NewbornBriefing
        turn={turn}
        pending={dismissBriefing.isPending}
        error={dismissBriefing.error?.message ?? null}
        onBegin={() => dismissBriefing.mutate()}
      />
    );
  }

  const saveError =
    submit.error && submit.error.kind !== "signed_out" && submit.error.kind !== "no_character"
      ? submit.error.message
      : null;

  return (
    <div className="space-y-4">
      <MissedTurnWarning turn={turn} />
      <ForewarningPanel turn={turn} />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <DeadlineCountdown
          deadlineAt={turn.deadline_at}
          serverNow={serverNow}
          resolving={turn.resolving}
          resolvingHref="/resolving?next=/home"
        />
        <div className="md:col-span-2">
          <SituationPanel turn={turn} answer={answer} closed={closed} onAnswer={chooseAnswer} />
        </div>
      </div>

      <LastDilemmaPanel turn={turn} />

      <WorldState year={turn.world.year} onOpenDashboard={() => navigate("/dashboard")} />

      <ActionCards
        turn={turn}
        closed={closed}
        savingAction={submit.isPending ? (submit.variables?.action_type ?? null) : null}
        onChoose={choose}
        onPickSkill={() => navigate("/skills")}
      />

      <div aria-live="polite" className="min-h-5 text-sm">
        {saveError && (
          <p role="alert" className="text-red-400">
            {saveError} Your previous choice still stands.
          </p>
        )}
        {!saveError && turn.action && !submit.isPending && (
          <p className="text-emerald-300">
            Saved: {turn.action.label}. You can change it until the deadline.
          </p>
        )}
        {!saveError && !turn.action && !closed && (
          <p className="text-stone-500">
            Nothing chosen yet. If you choose nothing, you will {turn.default_action_label}.
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <CharacterStatus turn={turn} />
        <GoalsList turn={turn} />
      </div>

      <p className="sr-only" role="status">
        {refreshing ? "Updating" : ""}
      </p>
    </div>
  );
}
