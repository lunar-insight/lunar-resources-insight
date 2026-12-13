---
name: github-issues
description: Create, edit or link GitHub issues (tickets) for this repository with the gh CLI, including labels, issue type, milestone and the project board. Use when the user asks to write, propose, create or update a ticket or issue.
---

# GitHub issues

Issues live in `lunar-insight/lunar-resources-insight` and are managed with the GitHub CLI (`gh`) from PowerShell. Propose the title and body in chat and create or edit an issue only when the user says so.

Every issue has one `area:` label, a type (Bug, Feature, Task, Dataset), a milestone, and a place on the org project "Lunar Resources Insight - Board", with Status left empty. `gh label list --repo lunar-insight/lunar-resources-insight` and `gh api repos/lunar-insight/lunar-resources-insight/milestones` give the current labels and milestones.

Labels, type, milestone, relationships and the board need triage access to the repository. Without it, create the issue with its title and body only, and a maintainer adds the rest.

Write the body to a file in the scratchpad, then:

```powershell
gh issue create --repo lunar-insight/lunar-resources-insight --title "<title>" --body-file <file> --label "area: <x>" --milestone "<milestone>"
gh issue edit <n> --repo lunar-insight/lunar-resources-insight --type <type> --add-project "Lunar Resources Insight - Board"
gh issue view <n> --repo lunar-insight/lunar-resources-insight --json labels,milestone,issueType,projectItems,parent,blockedBy,blocking
```

## Body

The body is short: a paragraph on the current behavior, then the sections that apply.

- A bug has `## Cause`, `## Proposal` and `## Tasks`.
- A feature has `## Proposal`, `## Notes` and optionally `## Tasks`.
- Tasks are `- [ ]` checkboxes. No templates, no "Steps to reproduce" or "Acceptance criteria" headings.
- Causes cite file and line. An unconfirmed cause is marked "(likely)" or "(to confirm)".

Check the code before writing a ticket, so it names the right files. The writing style of CLAUDE.md applies.

## Relationships

Links between issues are set as GitHub relationships, not only written in the body.

- An issue that cannot start or finish before another: blocked by (the reverse is blocking).
- An issue that is one part of a larger one: parent.
- An issue that is linked without either depending on the other: relates to.

The body mentions another issue (#27) only when the link needs explaining.

`gh issue create` takes `--blocked-by`, `--blocking` and `--parent`. On an existing issue, use `gh issue edit` with `--add-blocked-by`, `--add-blocking` or `--parent`.

"Relates to" has no `gh issue` flag:

```powershell
$a = gh issue view <n> --repo lunar-insight/lunar-resources-insight --json id --jq .id
$b = gh issue view <m> --repo lunar-insight/lunar-resources-insight --json id --jq .id
gh api graphql -f query='mutation($a: ID!, $b: ID!) { addRelatesTo(input: {issueId: $a, relatedIssueId: $b}) { clientMutationId } }' -f a=$a -f b=$b
gh api graphql -f query='query($a: ID!) { node(id: $a) { ... on Issue { relatesTo(first: 20) { nodes { number } } } } }' -f a=$a
```

The last command checks the result.

## Pitfalls

- Before reading a body to edit it, set `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`. PowerShell otherwise garbles non-ASCII characters such as `°`, and the edit writes them back to the issue.
- `gh api graphql --paginate` needs the cursor variable named `$endCursor`, with `pageInfo { hasNextPage endCursor }` in the query. With another name, it requests the first page forever.
