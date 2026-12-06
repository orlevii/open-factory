/**
 * Who is acting: a signed-in human or an agent, by principal. Required wherever a write needs attribution or the agent
 * policy. `ref` is the principal's ref, which the factory writes as the actor's mention.
 */
export type Actor =
  | { kind: "human"; ref: string; handle: string }
  | {
      kind: "agent";
      id: string;
      ref: string;
      handle: string;
      actsFor?: string;
      /**
       * Set by the server for a Chief of Staff, whether or not its owner is enabled: an actor without it is a plain
       * agent, whose writes record no action (spec §6.2), so recording one needs no read.
       */
      chiefOfStaff?: true;
    };

/**
 * Whether the actor has a human's powers: a human, or an agent acting for one (`actsFor` is the owner's user id, set
 * only for an enabled owner's Chief of Staff).
 */
export const actsAsHuman = (a: Actor): boolean => a.kind === "human" || a.actsFor !== undefined;

/** How the actor is named in a stored body or event: its mention, `<@ref>`, so the handle shown is always current. */
export const actorMention = (a: Actor): string => `<@${a.ref}>`;

/** How the org bus names the actor: its ref, which the browser resolves to the current handle. */
export const actorBy = (a: Actor): string => a.ref;
