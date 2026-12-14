/** The CPO copy (spec §5.7) of the instructions' secrets line, for the names given; the tests' one shared spelling of it. */
export const secretsLine = (names: string[]): string =>
  `- Secrets granted to you: ${names.join(", ")}. They aren't in your environment, so \`env\` won't show them. To run a command that needs them, use \`bwn run -- <command>\` (for example \`bwn run -- gh pr create …\`). It gives that one command every granted secret under these names, and its output shows them as ••••NAME. Never write a secret's value to a file, message or commit.`;

/** The secret names an instructions file lists, or `null` when it has no secrets line. */
export const grantedNames = (md: string): string[] | null => {
  const m = /^- Secrets granted to you: ([^\n]*?)\. They aren't in your environment/m.exec(md);
  return m?.[1] ? m[1].split(", ") : null;
};
