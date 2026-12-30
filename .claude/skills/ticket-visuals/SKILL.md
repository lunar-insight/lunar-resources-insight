---
name: ticket-visuals
description: Make the images or the GIF that show a mockup in its GitHub ticket, choose where each one goes in the body, and place them once the user has uploaded them. Use when the user asks to illustrate a ticket from a mockup, or types /ticket-visuals <ticket> <mockup>.
argument-hint: <ticket number> <mockup path>
---

# Ticket visuals

Arguments: `$ARGUMENTS` (the ticket number, then the mockup path). Ask for the one that is missing.

The visuals let a reader understand the idea without the mockup, which git ignores. The ticket is not edited before the user approves the images and their places.

## 1. Understand

- Read the whole ticket with its comments, and load the `github-issues` skill.
- Open the mockup with `scripts/firefox-bidi/drive.mjs` (its `README.md` describes the plan; `file:///` addresses work) and use it: click, drag, change its states.
- Tell the user where the ticket and the mockup differ. The images show what the ticket proposes. When the mockup holds several versions, show the one the ticket chose; when the ticket does not say, ask.

## 2. Choose

- One or two images, three at most. Each shows something the text cannot say as fast.
- A still image by default. A GIF only when the movement is the idea.
- For a bug or a change to an existing part, a before and an after. The before comes from the running app (`check-app` skill).

## 3. Make

- Work in the scratchpad. The mockup and `src/` stay unchanged: set states at run time, from the plan. Report a defect of the mockup that shows.
- The ticket is read by others. Nothing personal shows, such as the user's city, time zone, name or paths. Set fixed, neutral values.
- A window of 1366 × 768 or smaller keeps text readable at the width of a ticket, about 900 px. Crop when the rest adds nothing.
- For a GIF, set each step of the animation from the plan and take a screenshot of it; recording in real time drops frames. Use 10 frames per second and less than 15 seconds, and hold the first and last views long enough to be read. Screenshots have no mouse cursor: when the GIF shows a click or a drag, add one to the page from the plan, and move it with the action. Then:

```
python .claude/skills/ticket-visuals/make-gif.py <frames.json> <out.gif>
```

`frames.json` lists the frames with their time on screen in milliseconds, `[["a.png", 1800], ["b.png", 100]]`, with paths relative to the file. The script needs Pillow. It gives each frame its own palette and keeps places in it for vivid colors, so that a color map still matches its legend. It writes six frames side by side next to the GIF, as `<out>-check.png`.

## 4. Check

Look at every image, and at the check picture of a GIF. Text is readable, nothing is cut or half loaded, and map colors match their legend. Names, values and wording agree with the ticket.

## 5. Choose the places

| Image | Place |
|---|---|
| The whole idea, or the before and after of a bug | After the first paragraph, before the first `##` |
| One point of the proposal | In `## Proposal`, under its bullet, indented so that the list is not broken |
| Several points of the proposal | In `## Proposal`, after the list |
| Another version, a technical detail | In `## Notes` |

No image goes in `## Tasks`, and they are not grouped at the end.

Each image has an alt text that describes it and one short caption below, in italics in a quote. The empty line between them is required: without it, GitHub shows the caption's Markdown as plain text.

```markdown
<img width="960" height="540" alt="<what the image shows>" src="<address given by GitHub>" />

> _Mockup: <caption>._
```

The caption starts with "Mockup:", so that nobody takes it for the app, and says when the values are invented. The writing style of `CLAUDE.md` applies.

## 6. Show, then stop

For each image, give its full path, its size, what it shows, the line of the ticket just before its place, its alt text and its caption. Say which parts are only scenery. Then wait.

## 7. Place, once approved

- `gh` cannot attach files. Ask the user to edit the ticket on GitHub, drag the approved files to the end of the body, and save. Name the files, then wait.
- Read the body again in UTF-8 (pitfalls of the `github-issues` skill) and keep a copy in the scratchpad. Move each image to its place, with its alt text and caption.
- Compare the new body with the copy before sending it: only image lines and captions differ. Then give the link.
- The images are not added to the repository or hosted anywhere else.
