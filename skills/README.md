# Skills — the phases, as instructions an agent can be handed

Plain markdown, one directory per skill. One skill per phase, plus review, plus
the one that runs the gates. The phase boundary is the point: each phase skill
runs in a **fresh session** that cannot see the previous one's reasoning, and
each ends at a gate.

| skill | phase | status here |
|---|---|---|
| `specgate` | run the gates, report the three-way verdict | **shipped** ([specgate/SKILL.md](specgate/SKILL.md)) |
| `spec-harden` | ticket → spec | **shipped** ([spec-harden/SKILL.md](spec-harden/SKILL.md)) |
| `tests-from-spec` | spec → red tests | **shipped** ([tests-from-spec/SKILL.md](tests-from-spec/SKILL.md)) |
| `implement-to-green` | red tests → code | **shipped** ([implement-to-green/SKILL.md](implement-to-green/SKILL.md)) |
| `review` | a branch → a review artifact | **shipped** ([review/SKILL.md](review/SKILL.md)) |

All five exist now. The four source repositories carry four copies of each —
except `review`, which **two of them do not have at all** — and they have
drifted
exactly as the gates did — `spec-harden` is 64, 87, 186 and 212 lines in the
four, `implement-to-green` 40, 54, 142 and 154, `tests-from-spec` 46, 58, 180
and 214. The long versions know things the short ones do not, and nothing moves
between them: the four ways of bending a test without editing an assertion are
named in **one** of the four copies, and the sentence that permits adding a test
the spec missed is in a **different** one. The test phase is the same story —
the modifier that *inverts* a verdict is banned in one copy and unmentioned in
three, and the rule that a fixture-specific assertion describes the fixture
rather than the rule exists once.

So a ported skill is the union of the method and none of the machinery, and
that is machine-checked rather than promised: ten probes assert that every
`specgate` command a skill names exists, that every declaration it asks for is
one `test-guard` parses, that an unported gate is named as unported, and that no
skill carries a source repository's own script, flag, ticket prefix or artifact
path. Each of those checks is also aimed at a fixture carrying exactly the
defect it claims to find, with a clean control beside it — a check nobody has
seen refuse anything is an assertion, not a probe.

## Whether a skill fires at all

That is the one failure these ten cannot reach, and it is the worst of them: a
skill stops being invoked, no gate goes red because no gate ran, and the phase
simply stops happening. The decision belongs to a model reading the
`description:` line, so reproducing it needs a model in the loop.

[`docs/skill-triggers.md`](../docs/skill-triggers.md) is the honest substitute —
a check run by hand and written down: per skill, the prompts that must fire it,
the prompts that must stay quiet and which skill each of those belongs to
instead, the result of each, and the `sha256` of the description the run was
made against. **Six more probes hold that record to the shipped skills**: every
skill has a dated section, every negative control is some other skill's
positive one, a recorded miss is a red check, the count each section restates
agrees with the rows under it, and a description edited after the run outdates
the record rather than silently invalidating it. The record is in
`gateChange.paths` for the same reason the skills are.

What none of that measures is dispatch. The only run on record was made by the
agent that wrote the record, reading the five descriptions with nothing else
installed, which is a smoke test and says so;
[W6](../docs/weak-spots.md) stays open for triggering.

## How these are used

Copy the directories your agent setup reads skills from, or point it at this
directory. They are markdown with YAML front matter and nothing else — no
registration, no manifest, no install. `name:` must match the directory name and
`description:` is the only thing that decides whether a skill is ever invoked,
so a vague description is a skill that sits there and never fires; a probe
asserts both, because a skill that stops triggering is a dead gate with no error
message. Whether they actually trigger on the right prompts is behavioural: run
the protocol in [`docs/skill-triggers.md`](../docs/skill-triggers.md) once they
are installed, and write the answer in there.

**They never hard-code a path to the gates.** `skills/specgate/SKILL.md` looks
for `npx specgate`, then the repository's own scripts, then a checkout — in that
order, and it reports that it cannot find them rather than guessing. The gates
are one zero-dependency package: `npx specgate <gate>` is the whole invocation,
whatever package manager the repository uses.

See [docs/adoption.md](../docs/adoption.md) for the order to adopt them in.
