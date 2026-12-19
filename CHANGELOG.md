# Changelog

All notable changes to this project are documented here.
Each release tag `vX.Y.Z` publishes the section headed `## [X.Y.Z]` as its release notes.

## [Unreleased]

## [0.3.1] - 2026-12-19

### Added
- Character select screen: the ruleset sets its own theme, starter outfit and which actor types can be picked.
- 3D scenes: casting sends the item's range, and items can be dragged to the action bar and used from there.

### Fixed
- Spontaneous casters whose spell slots were never edited can cast: the slots start full.
- Items dragged from another sheet can be dropped on a character.
- Rule editor: changing the faces of a dice pool no longer changes the success number.
- Sheet windows open in the right position.
- The rule editor error message follows the interface language.

## [0.3.0] - 2026-11-30

### Added
- Class and Race item types. A class has a progression table: each level lists the abilities and spells it grants, and "Level up" on the character sheet adds the ones that are due. Dropping a class on a sheet grants its first level.
- Item effects can target the user, the marked targets, both, or a point on the map.
- Skill ranks can show as dots, with round, square or diamond dots and optional grouping, set in the rule editor.
- New sheet look (folio style) and design tokens, plus updates to the roll card, combat tracker and editor styles.

### Changed
- Items dropped on a character sheet go through the engine's drop hook and can come from the sidebar, another actor or a compendium. Their effects are copied too.
- Level up stops at the maximum level and shows an error instead of granting anything when saving fails.

### Removed
- The old hero sheet, its template and its data files, which nothing used anymore.

## [0.2.1] - 2026-10-17

### Added
- Hero actor sheet with its own template and a larger rule editor (more options, live validation).
- Item portrait editor and portrait support on item sheets.
- Attack and casting mechanics, and the sources a check can draw its modifier from.
- Data preparation for hero, villain and beast actors, and new English and Brazilian Portuguese texts for the sheet, editor, item, card and portrait windows.

### Changed
- Reworked sheet, item and editor styles, and the roll card and initiative adjusted to the new rules.
- Test suite extended to 685 tests.

## [0.2.0] - 2026-10-13

The demo system becomes an open sandbox: a place to test and learn how to build a system on Loom.
The GM defines the rules from inside the system instead of editing code.

### Added
- Rule editor (GM only; keybind Shift+R; a GM button on the actor sheet): attributes, skills, resources,
  item categories, ability kinds, the dice system, the chat card and combat initiative. Live
  validation, presets (classic d20 and d6 pool), reset, and JSON import/export.
- Two dice systems: a single d20 check (target number, critical and fumble) or a pool of d6 counted
  in successes. Advantage and disadvantage work in both modes.
- Configurable actor sheet for hero, villain and beast: attributes, skills, resources, items grouped
  by category, roll buttons, and a GM button that opens the rule editor.
- Configurable item sheet for gear, ability and spell items, with an optional roll and an optional
  resource cost. The four legacy types (weapon, armor, potion, scroll) use the same sheet.
- Chat card for the system's rolls, with the successes count, critical and fumble labels and an
  accent color, all set in the rule editor. Card text is escaped.
- Combat: initiative from the configured dice or attribute, a combat panel (Shift+B) that refreshes
  every 3 seconds for every player, with the turn marker, round, and resource bars, and per-combatant
  resource labels in the tracker.
- Translations for every visible string (English and Portuguese, Brazil).
- Sheet layout: the actor and item sheets are built from tabs and blocks set in the rule editor
  (`layout`), with 1 to 4 columns per tab, a compact or comfortable density, and skills grouped by
  attribute, by group or not at all. A block that no tab lists is shown in the first tab.
- Optional `group` text on attributes and skills, used to group them on the sheet.
- Shared tabs and grid standard for the actor sheet, the item sheet and the rule editor, themed
  through `--ldm-*` CSS variables.
- Effects block on the actor and item sheets: name, icon, origin, duration (permanent, or counted
  down per combat round), an enabled switch, and changes in the add, multiply, override, upgrade
  and downgrade modes.
- Using an ability, spell, potion or scroll copies its enabled effects onto the character.
- Rule editor: a Layout section (sheet tabs and blocks, density, skill grouping) and the Group field
  on attributes and skills.

### Changed
- The rule editor's own sections use the shared tabs.
- Settings are registered from code: the world configuration is one setting, edited in the rule
  editor. The old "language" and "initiative attribute" manifest settings are removed.
- The manifest lists every stylesheet of the sandbox; the old hero sheet styles remain as-is.
- Language files are generated from i18n fragments with `npm run lang`.

### Removed
- The hero sheet, its template, the per-type default data files and the inline language bundles.
  The engine loads the manifest languages itself.

### Development
- Unit tests run with `npm test` and are required before the release zip is built.
