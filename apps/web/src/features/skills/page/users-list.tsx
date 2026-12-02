import { Link } from "@tanstack/react-router";
import { UntrustedProse } from "@/components/untrusted-text";
import { LINK } from "../helpers";

export type Users = {
  agents: { ref: string; handle: string }[];
  profiles: string[];
  kits: string[];
};

function Group({ title, children }: { title: string; children: React.ReactNode[] }) {
  if (children.length === 0) return null;
  return (
    <div>
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <ul className="text-[0.8125rem]">{children}</ul>
    </div>
  );
}

/** Used by, as agents, profiles and kits, each a link to its page. Names are untrusted: they show as prose in the link. */
export function UsersList({ users }: { users: Users }) {
  return (
    <div className="space-y-2">
      <Group title="Agents">
        {users.agents.map((a) => (
          <li key={a.ref}>
            <Link to="/agents/$ref/config" params={{ ref: a.ref }} className={LINK}>
              <UntrustedProse text={a.handle} />
            </Link>
          </li>
        ))}
      </Group>
      <Group title="Profiles">
        {users.profiles.map((p) => (
          <li key={p}>
            <Link to="/profiles/$name" params={{ name: p }} className={LINK}>
              <UntrustedProse text={p} />
            </Link>
          </li>
        ))}
      </Group>
      <Group title="Kits">
        {users.kits.map((k) => (
          <li key={k}>
            <Link to="/kits/$name" params={{ name: k }} className={LINK}>
              <UntrustedProse text={k} />
            </Link>
          </li>
        ))}
      </Group>
    </div>
  );
}
