---
name: Workshop logo fit
description: User expectations and fit decisions for workshop branding uploads
---

The user requested a stated standard size and an option to edit a logo that does not match that standard, alongside fixing signup uploads.
They also requested the same functionality and configuration in Workshop Settings, not only signup.

Use a 512 × 512 PNG output, preserve transparency, and initially fit the full source image into the square with safe padding. Let users change zoom, position, and rotation rather than forcing every source into a center crop.

**Why:** Workshop logos can be wide or contain text. A mandatory crop or stretched square can remove or distort the workshop identity.

**How to apply:** Show recommended source dimensions and upload limits beside the picker. Keep edits reversible until Save, and preserve the original during signup navigation so further edits do not repeatedly crop an already edited image.

Treat branding changes as profile updates, not authentication changes.

**Why:** Authentication changes clear user-scoped caches. Reusing that signal for a logo save can erase unsaved business details and interrupt the editor.

**How to apply:** Refresh the displayed branding and its session snapshot without clearing unrelated account data or rehydrating the entire business form.
