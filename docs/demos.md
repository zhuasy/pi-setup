# Pi in action

[← README](../README.md) · [Download the 28-second video with sound](assets/pi-in-action.mp4?raw=1) · [Setup](setup.md)

The examples use sample data. The terminal scenes show Pi’s activity rows, agent strip and footer. The context and document scenes illustrate what happens to the data.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/pi-in-action-still.png">
  <img src="assets/pi-in-action.webp" width="100%" alt="Pi summarizes test logs, reveals a script on demand, coordinates three agents, and turns a PDF table into a slide.">
</picture>

## Inspect a script

Press **Ctrl+O** to expand the action label into the script, individual calls and output. Press it again to collapse the details. [How labels work](setup.md#codemode-activity-labels).

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/codemode-still.png">
  <img src="assets/codemode.webp" width="100%" alt="Ctrl+O expands “Verify the cache fix” to show the script, npm test command, and all 42 tests passing.">
</picture>

## Give one reviewer a follow-up

In Rex, ask Pi to split a review across code, tests and docs. Run `/agents` to see their names, then `/agents send Tests Check expiry at 60s too` to steer just the test reviewer. [Agent controls and permissions](runtime.md#rex-agents).

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/agents-still.png">
  <img src="assets/agents.webp" width="100%" alt="Three agents work in parallel. A follow-up goes to Tests while Review and Docs continue. The results return to the main session.">
</picture>

## Shorten a log for the next turn

Pi can keep the failing assertion and expected value in its working copy. The saved transcript still contains the original tool result, but not output the script filtered out before returning it. [Working context](runtime.md#working-context).

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/context-still.png">
  <img src="assets/context.webp" width="100%" alt="Illustration: the working copy keeps the failing cache test and its expected and actual values. The original test log stays intact.">
</picture>

## Cite a PDF table in a slide

Ask Pi to extract a table from a public PDF, calculate the change in a spreadsheet, and put the result and citation on a slide. This example needs [Reducto Parse](setup.md#pdf-optional) and [Reducto Office](setup.md#reducto-office-optional).

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/documents-still.png">
  <img src="assets/documents.webp" width="100%" alt="Illustration: a report shows median latency falling from 180 ms to 90 ms. A spreadsheet calculates a 50% drop and a slide cites page 3.">
</picture>
