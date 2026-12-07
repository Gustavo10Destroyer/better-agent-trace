import { Bot, UserRound } from "lucide-react";
import type { CoordinationParticipant } from "@agent-trace/contracts";

export function PersonAvatar({
  person,
  connected,
}: {
  person?: Pick<CoordinationParticipant, "name" | "avatar" | "type"> | undefined;
  connected?: boolean | undefined;
}) {
  const Icon = person?.type === "agent" ? Bot : UserRound;
  return (
    <span className="coordination-avatar" aria-hidden="true">
      {person?.avatar ? <img src={person.avatar} alt="" referrerPolicy="no-referrer" /> : <Icon />}
      {connected !== undefined && <i data-connected={connected} />}
    </span>
  );
}
