"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { DonateResult, ProjectList } from "../../lib/projects";
import { TURN_KEY } from "../turn/use-turn";
import type { LoadedTurn } from "../turn/use-turn";
import { useYearResolved } from "../world/use-world";

/** One key for the Projects window and the dashboard's block, so both always show the same figures. */
export const PROJECTS_KEY = ["projects"] as const;

async function fetchProjects(): Promise<ProjectList> {
  const response = await fetch("/api/projects", { cache: "no-store" });
  if (!response.ok) throw new Error("The projects could not be loaded.");
  return (await response.json()) as ProjectList;
}

/** Every project of the world. Loaded again when a year resolves, and every minute. */
export function useProjects() {
  const client = useQueryClient();
  const query = useQuery<ProjectList, Error>({
    queryKey: PROJECTS_KEY,
    queryFn: fetchProjects,
    refetchInterval: 60_000,
  });
  useYearResolved(
    useCallback(() => void client.invalidateQueries({ queryKey: PROJECTS_KEY }), [client]),
  );
  return query;
}

async function postDonation(input: { projectId: number; amount: number }): Promise<DonateResult> {
  let response: Response;
  try {
    response = await fetch(`/api/projects/${input.projectId}/donate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount: input.amount }),
    });
  } catch {
    throw new Error("Could not reach the server. Nothing was given.");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? "That gift could not be made.");
  }
  return (await response.json()) as DonateResult;
}

/**
 * Gives gold to a project. The balance and the project's progress change at
 * once, and are put back exactly as they were if the server refuses.
 */
export function useDonate() {
  const client = useQueryClient();
  return useMutation<
    DonateResult,
    Error,
    { projectId: number; amount: number },
    { turn: LoadedTurn | undefined; projects: ProjectList | undefined }
  >({
    mutationFn: postDonation,
    onMutate: async ({ amount }) => {
      await client.cancelQueries({ queryKey: TURN_KEY });
      const turn = client.getQueryData<LoadedTurn>(TURN_KEY);
      const projects = client.getQueryData<ProjectList>(PROJECTS_KEY);
      if (turn) {
        client.setQueryData<LoadedTurn>(TURN_KEY, {
          ...turn,
          turn: {
            ...turn.turn,
            character: { ...turn.turn.character, gold: turn.turn.character.gold - amount },
          },
        });
      }
      return { turn, projects };
    },
    onError: (_error, _input, before) => {
      if (before?.turn) client.setQueryData(TURN_KEY, before.turn);
      if (before?.projects) client.setQueryData(PROJECTS_KEY, before.projects);
    },
    onSuccess: (result) => {
      // The server's own figures replace the guess.
      const turn = client.getQueryData<LoadedTurn>(TURN_KEY);
      if (turn) {
        client.setQueryData<LoadedTurn>(TURN_KEY, {
          ...turn,
          turn: { ...turn.turn, character: { ...turn.turn.character, gold: result.balance } },
        });
      }
      const projects = client.getQueryData<ProjectList>(PROJECTS_KEY);
      if (projects) {
        client.setQueryData<ProjectList>(PROJECTS_KEY, {
          ...projects,
          projects: projects.projects.map((project) =>
            project.id === result.project.id
              ? {
                  ...project,
                  progress: result.project.progress,
                  progress_percent: result.project.progress_percent,
                }
              : project,
          ),
        });
      }
    },
    // The roll changed too: read it again from the server.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: PROJECTS_KEY });
      void client.invalidateQueries({ queryKey: TURN_KEY });
    },
  });
}
