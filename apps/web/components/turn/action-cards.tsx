"use client";

import { useState } from "react";
import type { ActionRequest, ActionType, Turn } from "../../lib/turn";

/**
 * The six actions. One may be chosen; choosing another replaces it.
 *
 * Every card is a real button, so it works from the keyboard. A card that
 * cannot be chosen stays focusable and says why. The chosen card is marked with
 * a tick and the words "Your choice", not by colour alone.
 */
export function ActionCards({
  turn,
  closed,
  savingAction,
  onChoose,
  onPickSkill,
}: {
  turn: Turn;
  /** True once the deadline has passed: nothing can be chosen. */
  closed: boolean;
  /** The action being saved right now, if any. */
  savingAction: ActionType | null;
  onChoose: (request: ActionRequest) => void;
  /** Opens the skills window: Learn needs a skill to aim at. */
  onPickSkill?: () => void;
}) {
  const [target, setTarget] = useState<number | null>(
    turn.action?.target_region_id ?? turn.migrate_targets[0]?.id ?? null,
  );
  const chosen = turn.action?.action_type ?? null;

  return (
    <section aria-labelledby="actions-heading" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="actions-heading" className="text-lg font-semibold">
          Choose this year&rsquo;s action
        </h2>
        <p className="text-xs text-stone-500">Nobody sees what you choose.</p>
      </div>

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {turn.actions.map((option) => {
          const isChosen = chosen === option.action_type;
          const isDefault = chosen === null && turn.default_action === option.action_type;
          const unavailable = closed || !option.enabled;
          const reason = closed ? "The deadline has passed" : option.reason;
          const saving = savingAction === option.action_type;
          const reasonId = `action-${option.action_type}-reason`;
          const isMigrate = option.action_type === "migrate";
          const isLearn = option.action_type === "learn";
          const learning =
            isLearn && isChosen && turn.action?.target_skill_id
              ? `${turn.action.learn_mode === "upgrade" ? "Upgrading" : "Learning"} ${turn.action.target_skill_id.replace(/_/g, " ")}`
              : null;

          const choose = () => {
            if (unavailable || savingAction !== null) return;
            // Learn is chosen by picking a skill, in the skills window.
            if (isLearn) return onPickSkill?.();
            onChoose({
              action_type: option.action_type,
              ...(isMigrate ? { target_region_id: target } : {}),
            });
          };

          return (
            <li key={option.action_type} className="flex flex-col">
              <button
                type="button"
                onClick={choose}
                aria-pressed={isChosen}
                aria-disabled={unavailable}
                aria-describedby={reason ? reasonId : undefined}
                data-action={option.action_type}
                className={[
                  "flex h-full flex-col gap-2 rounded-lg border p-4 text-left outline-none",
                  "focus-visible:ring-2 focus-visible:ring-stone-200",
                  isChosen
                    ? "border-2 border-emerald-400 bg-emerald-950/40"
                    : "border-stone-700 bg-stone-900",
                  unavailable ? "cursor-not-allowed opacity-60" : "hover:border-stone-400",
                ].join(" ")}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="text-lg font-semibold">{option.label}</span>
                  {isChosen && (
                    <span className="rounded bg-emerald-400 px-2 py-0.5 text-xs font-semibold text-emerald-950">
                      {saving ? "Saving…" : "✓ Your choice"}
                    </span>
                  )}
                  {isDefault && (
                    <span className="rounded border border-stone-500 px-2 py-0.5 text-xs text-stone-300">
                      Default
                    </span>
                  )}
                </span>
                <span className="text-sm text-stone-300">{option.effect}</span>
                {option.food_note && (
                  <span className="text-xs text-stone-400" data-food-note>
                    {option.food_note}
                  </span>
                )}
                <span className="text-xs text-stone-500">Risk: {option.risk_note}</span>
                {isLearn && !unavailable && (
                  <span className="text-xs text-stone-300">
                    {learning ? `${learning}. Tap to change.` : "Tap to choose a skill."}
                  </span>
                )}
                {isDefault && (
                  <span className="text-xs text-stone-400">
                    Played for you if you choose nothing.
                  </span>
                )}
                {reason && (
                  <span id={reasonId} className="text-xs text-amber-300">
                    Not available: {reason}.
                  </span>
                )}
              </button>

              {isMigrate && option.enabled && turn.migrate_targets.length > 0 && (
                <label className="mt-2 flex items-center gap-2 text-xs text-stone-400">
                  Move to
                  <select
                    value={target ?? ""}
                    disabled={closed}
                    onChange={(event) => setTarget(Number(event.target.value))}
                    className="min-w-0 flex-1 rounded border border-stone-700 bg-stone-900 px-2 py-1 text-stone-100"
                  >
                    {turn.migrate_targets.map((region) => (
                      <option key={region.id} value={region.id}>
                        {region.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
