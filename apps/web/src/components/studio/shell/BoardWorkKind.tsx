import { Bug, CircleUserRound, Gem, Megaphone, MessageCircle, Rocket } from "lucide-react";
import type { BoardWorkKind } from "@specweave-studio/shared/specweaveIncrement";

export const workKindLabels = {
  feature: "Feature",
  fix: "Fix",
  release: "Release",
  marketing: "Marketing",
  "social-post": "Social post",
  "owner-task": "Owner task",
} satisfies Record<BoardWorkKind, string>;

const icons = {
  feature: Gem,
  fix: Bug,
  release: Rocket,
  marketing: Megaphone,
  "social-post": MessageCircle,
  "owner-task": CircleUserRound,
};

export function BoardKindChip({ kind }: { kind: BoardWorkKind }) {
  const Icon = icons[kind];
  return (
    <span className="sws-board-card-tag sws-work-kind" data-work-kind={kind}>
      <Icon size={12} aria-hidden />
      {workKindLabels[kind]}
    </span>
  );
}
