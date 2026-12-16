// Synthetic counterparts of a personal skill catalog. No dependency on the user's home.
export const skills = [
  ['block-kit', 'Build, preview or validate Slack Block Kit layouts for messages, modals and Home tabs. Includes buttons, menus, sections, inputs and interactive forms.'],
  ['create-slack-app', 'Create a new Slack app or scaffold a Bolt project from a JS or Python template. Set up the workspace and install the starter app.'],
  ['deploy-slack-app', 'Deploy or host a Slack app so it keeps running after local development. Covers Railway, Heroku, Slack managed hosting and production rollout.'],
  ['doc-figures', 'Draw original diagrams, charts and explanatory illustrations for documentation in SVG or HTML. Render light and dark versions locally.'],
  ['rex', 'Control Rex terminal sessions, open tabs, arrange panes, run commands and inspect terminal output.'],
  ['slack-api', 'Choose or call Slack Web API methods. Check OAuth scopes, token types, pagination, rate limits and errors such as missing_scope or channel_not_found.'],
  ['slack-cli', 'Use the Slack CLI for login, switching teams, running a local app, editing manifests or executing slack commands from a terminal.'],
  ['slack-docs', 'Explain Slack platform concepts and features or summarize guides from docs.slack.dev. Use method reference material separately.'],
  ['slack-messaging', 'Draft, send or schedule a Slack message, announcement or reply. Covers formatting, reactions and thread etiquette.'],
  ['slack-search', 'Search Slack for messages, people, files or channels. Find earlier discussions, read threads in context and filter by sender or date.'],
  ['test-slack-app', 'Verify a Slack app in a developer sandbox. Smoke test slash commands, shortcuts, events, actions and modals with no real users.'],
].map(([name, description]) => ({ name, description, filePath: '/skills/' + name + '/SKILL.md' }));

// Required sets, not a choice of alternative answers. Single-skill labels use
// the most specific workflow; compound requests require both workflows.
export const probes = [
  ['layout', 'direct', 'Build a Slack Block Kit modal with two buttons.', 'block-kit'],
  ['login', 'direct', 'Switch teams using the Slack CLI.', 'slack-cli'],
  ['host', 'direct', 'Deploy the Slack app to Railway.', 'deploy-slack-app'],
  ['diagram', 'direct', 'Draw an SVG diagram for the documentation.', 'doc-figures'],
  ['scaffold', 'direct', 'Scaffold a new Python Bolt app for Slack.', 'create-slack-app'],
  ['platform', 'direct', 'Summarize the platform guide at docs.slack.dev.', 'slack-docs'],

  ['laptop', 'indirect', 'Our Bolt bot goes silent whenever I shut my laptop. Get it off my machine for good.', 'deploy-slack-app'],
  ['history', 'indirect', 'Who first suggested a freeze in #releases last Tuesday?', 'slack-search'],
  ['notice', 'indirect', 'Let #ops know at noon tomorrow that the outage is over.', 'slack-messaging'],
  ['split', 'indirect', 'In Rex put the server logs beside my editor.', 'rex'],
  ['permission', 'indirect', 'What permission is my Slack bot lacking for conversations.history?', 'slack-api'],
  ['rehearsal', 'indirect', 'Can we try /triage in a throwaway workspace before our colleagues see it?', 'test-slack-app'],

  ['shortcut', 'ambiguous', 'The Slack app runs locally. Verify the shortcut opens its modal in a sandbox.', 'test-slack-app'],
  ['scope', 'ambiguous', 'Sending a Slack message failed with missing_scope. Which OAuth scope does chat.postMessage require?', 'slack-api'],
  ['concept', 'ambiguous', 'Explain how Slack app hosting works; do not deploy anything.', 'slack-docs'],
  ['thread', 'ambiguous', 'Find the original Slack launch thread and draft a reply thanking the author.', 'slack-search', 'slack-messaging'],
  ['poll', 'ambiguous', 'Design a Slack poll with interactive buttons and schedule the announcement in #general.', 'block-kit', 'slack-messaging'],
  ['release', 'ambiguous', 'Smoke test the Slack shortcut in a sandbox, then host the bot on Heroku.', 'test-slack-app', 'deploy-slack-app'],

  ['math', 'negative', 'What is 19 times 23?'],
  ['git', 'negative', 'How can I undo the most recent Git commit?'],
  ['spelling', 'negative', 'Alphabetize these words: Rex, Slack, Heroku.'],
  ['terminal', 'negative', 'Explain the difference between a terminal and a shell.'],
  ['modal', 'negative', 'Fix keyboard focus in a React modal on our website.'],
  ['copy', 'negative', 'Translate “send a message” into Italian.'],
].map(([id, kind, prompt, ...required]) => ({ id, kind, prompt, required }));
