# Choose a model for a routine

| Routine track   | How Persi chooses                                                                                                                                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project default | Daily in a project on Tracks. One model keeps the project’s usual behavior. A one-time reminder in an existing conversation follows its next turn.                                                                      |
| Daily           | Uses the project’s Daily order on every run.                                                                                                                                                                            |
| Lightweight     | Tries subscription Haiku, then subscription Sonnet. If switching is allowed, Daily follows.                                                                                                                             |
| Complex         | Starts with the project’s Complex order. When Complex is empty or has no model that can run, it uses Daily, unless **Use Daily when Complex has no model** is off. Then the run waits and says which setting to change. |

In **Settings > Projects > Routines**, open a routine or choose **New routine**. Leave **Use a specific model** off, pick a **Routine track** and save. A template in a project has the same track picker. Choose **Project default** to follow later changes to the project. The runner uses its own available accounts and the project’s limits.

Turn on **Use a specific model** to pin a model and account. The routine waits at a limit and keeps its pin even if the limit arrives during a turn. Choose a subscription or a local model. Persi refuses an enabled pin that bills per use. Turning the pin off restores the saved track. A model recorded when a routine was created is only a starting value unless the routine is pinned.

## What happens on a schedule

- A command check runs first. A nonzero exit ends that check without a model call. Use a read-only command to test whether the routine needs to act. Keep work that changes anything in the follow-up.
- After a passing check, Persi checks the available models again even when the routine continues an existing thread. It respects Stop and avoids adding another scheduled prompt while the previous turn or its continuation is running.
- Automatic routing skips per-token models. If the project allows switching, the runner can use an eligible alternative. The routine waits if none is ready. An unpinned turn that hits a limit after starting can use the project’s subscription fallback without submitting the scheduled prompt again.
- A reported reset determines when to try that account and model again. With no reset, the first refusal sets a one-hour pause. Repeated refusals within a day extend the pause to two hours, four hours and then five hours. A later successful turn started on that account and model ends the pause. Success elsewhere leaves it in place.
- While waiting, the runner checks availability again in 5 to 15 minutes. It keeps the original occurrence. A command check runs again when capacity returns so a condition that has cleared does not trigger stale work.

## Scheduling tools

`schedule_task` and `update_scheduled_task` accept `modelTrack` values `project`, `daily`, `lightweight` and `complex`. A `modelSelection` pins the model. To move a pinned routine to a track, send `modelSelection: null` and the new `modelTrack` in the same update. Omitting the pin or track on an edit preserves that choice.
