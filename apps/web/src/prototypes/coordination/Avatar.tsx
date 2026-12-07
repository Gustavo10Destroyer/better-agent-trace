import type { Person } from "./fixtures";

export function Avatar({ person, presence }: { person: Person; presence?: boolean }) {
  return (
    <span className="ct-avatar" data-tone={person.tone} aria-hidden="true">
      {person.avatar}
      {presence && <i data-online={person.online} />}
    </span>
  );
}
