import { expect, test } from "vitest";
import { welcomeText } from "./welcome.ts";

const agent = (handle: string) => ({ handle, ref: `ref-${handle}` });
const PICK = "Pick one below, or just type.";

test.each([
  [
    "nobody else is here",
    [],
    `Hi, I'm your Chief of Staff. I set up and run the rest of your factory, so you don't have to fill in forms.\n\nTell me about your work and I'll propose the agents and profiles to start with. Or hand me one thing and I'll get it moving.\n\n${PICK}`,
  ],
  [
    "one other agent",
    ["cto"],
    `Hi, I'm your Chief of Staff. There is 1 agent here already: <@ref-cto>. I can introduce you to them, hand them work, or set up more.\n\n${PICK}`,
  ],
  [
    "two other agents",
    ["cto", "dev"],
    `Hi, I'm your Chief of Staff. There are 2 agents here already: <@ref-cto> and <@ref-dev>. I can introduce you to them, hand them work, or set up more.\n\n${PICK}`,
  ],
  [
    "four other agents",
    ["cto", "dev", "qa", "ops"],
    `Hi, I'm your Chief of Staff. There are 4 agents here already: <@ref-cto>, <@ref-dev> and 2 more. I can introduce you to them, hand them work, or set up more.\n\n${PICK}`,
  ],
])("welcome text with %s", (_name, handles, expected) => {
  expect(welcomeText({ otherAgents: handles.map(agent) })).toBe(expected);
});
