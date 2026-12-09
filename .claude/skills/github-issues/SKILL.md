---
name: github-issues
description: Create, edit or link GitHub issues (tickets) for this repository with the gh CLI, including labels, issue type, milestone and the project board. Use when the user asks to write, propose, create or update a ticket or issue.
---

# GitHub issues

Issues live in `lunar-insight/lunar-resources-insight` and are managed with the GitHub CLI (`gh`) from PowerShell. Propose the title and body in chat and create or edit an issue only when the user says so.

Every issue has one `area:` label, a type (Bug, Feature, Task, Dataset), a milestone, and a place on the org project "Lunar Resources Insight - Board", with Status left empty. `gh label list --repo lunar-insight/lunar-resources-insight` and `gh api repos/lunar-insight/lunar-resources-insight/milestones` give the current labels and milestones.

Labels, type, milestone and the board need triage access to the repository. Without it, create the issue with its title and body only, and a maintainer adds the rest.

Write the body to a file in the scratchpad, then:

```powershell
gh issue create --repo lunar-insight/lunar-resources-insight --title "<title>" --body-file <file> --label "area: <x>" --milestone "<milestone>"
gh issue edit <n> --repo lunar-insight/lunar-resources-insight --type <type> --add-project "Lunar Resources Insight - Board"
gh issue view <n> --repo lunar-insight/lunar-resources-insight --json labels,milestone,issueType,projectItems
```

## Body

The body is short: a paragraph on the current behavior, then the sections that apply.

- A bug has `## Cause`, `## Proposal` and `## Tasks`.
- A feature has `## Proposal`, `## Notes` and optionally `## Tasks`.
- Tasks are `- [ ]` checkboxes. No templates, no "Steps to reproduce" or "Acceptance criteria" headings.
- Causes cite file and line. An unconfirmed cause is marked "(likely)" or "(to confirm)".
- Other issues are referenced by number (#27).

Check the code before writing a ticket, so it names the right files. The writing style of CLAUDE.md applies.
