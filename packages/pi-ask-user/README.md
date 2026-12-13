# Inline picker

Use tools.ask_user({ question, context, options }) from Pi codemode. Each option has a title and optional description, pros and cons. Set allowMultiple to enable checkboxes, allowComment for an inline note, and allowFreeform:false to hide Other. Pass questions instead for 2–4 pages. Optional timeout is in milliseconds.

Use arrows to navigate. Click, Space or Enter toggles checkboxes, including Select all. In multi-select use Done or Next to submit. Typing replaces Other; Escape clears a draft or cancels. Shift+Tab revisits a previous question. The final answer submits the batch. RPC uses native dialogs instead. No overlay or custom keybindings.

Derived from edlsh/pi-ask-user 0.17.2 (MIT). This local version replaces the original renderer and preferences.
