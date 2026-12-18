import {
  summarizeRunItems,
  type ActivityItem,
  type RunActivity,
} from "../../studio/coordinatorActivity";
import { CoordinatorRunActivity } from "./CoordinatorRunActivity";

export function CoordinatorActivityGroup({
  activities,
  items,
  onOpen,
}: {
  items: readonly ActivityItem[];
  activities: readonly RunActivity[];
  onOpen: (id: string) => void;
}) {
  return (
    <details className="sws-run-activity" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
      <summary>
        {activities.length > 1 ? activities.length + " runs · " : ""}
        {activities.length === 1 ? activities[0]?.summary : summarizeRunItems(items)}
      </summary>
      {activities.map((activity) => (
        <CoordinatorRunActivity
          key={activity.runId}
          activity={activity}
          inline={activities.length === 1}
          onOpenCoordinatorPage={onOpen}
        />
      ))}
    </details>
  );
}
