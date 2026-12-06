const NUM = new Intl.NumberFormat("en");
const PLURAL = new Intl.PluralRules("en");
const PICK = "Pick one below, or just type.";

/**
 * The Chief of Staff's first message (design 5.1): written by the factory in the agent's voice. The first human gets the
 * invitation to start; an invited human gets the count and up to two of the agents already here, as mentions.
 * `otherAgents` excludes other people's Chiefs of Staff and the new one.
 */
export function welcomeText(a: { otherAgents: { handle: string; ref: string }[] }): string {
  const n = a.otherAgents.length;
  if (n === 0)
    return [
      "Hi, I'm your Chief of Staff. I set up and run the rest of your factory, so you don't have to fill in forms.",
      "Tell me about your work and I'll propose the agents and profiles to start with. Or hand me one thing and I'll get it moving.",
      PICK,
    ].join("\n\n");
  const names = a.otherAgents.slice(0, 2).map((x) => `<@${x.ref}>`);
  const rest = n - names.length;
  const list = rest > 0 ? `${names.join(", ")} and ${NUM.format(rest)} more` : names.join(" and ");
  const count =
    PLURAL.select(n) === "one" ? "There is 1 agent" : `There are ${NUM.format(n)} agents`;
  return [
    `Hi, I'm your Chief of Staff. ${count} here already: ${list}. I can introduce you to them, hand them work, or set up more.`,
    PICK,
  ].join("\n\n");
}
