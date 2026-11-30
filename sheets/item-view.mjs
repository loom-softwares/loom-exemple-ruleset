// ══════════════════════════════════════════════════════════════
// Loom Demo System — sheets/item-view.mjs
// ══════════════════════════════════════════════════════════════
//
// Pure part of the item sheet: normalization of the item `data` model, the view
// context, and the HTML renderer. No DOM, no `window`, no SDK import, so this file
// runs in plain Node (tests/item.test.mjs). The thin engine layer lives in
// sheets/item-sheet.mjs.
//
// Every string that reaches HTML goes through esc(). Config text (category, attribute,
// skill and resource labels) and item text (name, description, damage) are treated as
// hostile: a GM account or an imported file can put anything there.

import { esc, deepClone, isPlainObject } from '../lib/helpers.mjs';
import { portraitMedia } from '../lib/portrait.mjs';
import {
  ITEM_LAYOUT_BLOCKS,
  abilityKindLabel,
  attributeList,
  blockLabelKey,
  skillList,
  resourceList,
  categoryList,
  resolveItemLayout,
} from '../lib/config.mjs';
import { buildExtra } from '../lib/dice.mjs';
import { renderBlock, renderGrid, renderTabs } from '../lib/layout-view.mjs';
import { renderEffectsBlock } from '../lib/effects-view.mjs';

/** Item types this sheet handles. Legacy types use the same fields. */
export const ITEM_TYPES = Object.freeze(['gear', 'ability', 'spell', 'weapon', 'armor', 'potion', 'scroll', 'class', 'race']);

/** Types without a quantity field. */
const NO_QUANTITY = new Set(['ability', 'spell', 'class', 'race']);
/** Types with a uses counter. */
const USES_TYPES = new Set(['ability', 'spell', 'potion', 'scroll']);

const NAME_MAX = 80;
const IMG_MAX = 500;
const KEY_REF_MAX = 24;
const DESCRIPTION_MAX = 4000;
const DAMAGE_MAX = 200;
const QUANTITY_MAX = 9999;
const USES_MAX = 999;
const BONUS_LIMIT = 99;
const COST_MAX = 999;

// Local URL check for the portrait: a site-relative path or an http(s) URL. Blocks
// javascript:, data:, protocol-relative URLs, quotes, angle brackets and whitespace.
const IMG_URL_RE = /^(\/(?!\/)[^\s"'<>\\]*|https?:\/\/[^\s"'<>\\]+)$/;

/** Fallback labels used when no translation is available. Keys are the short names. */
const LABEL_DEFAULTS = Object.freeze({
  name: 'Name',
  portrait: 'Image URL',
  editPortrait: 'Edit item image',
  imageAdvanced: 'Image address (advanced)',
  portraitHelp: 'A path starting with / or an http(s) URL.',
  portraitInvalid: 'That image URL is not allowed. It was not saved.',
  clearPortrait: 'Clear image',
  effectsUnavailable: 'The effects block could not be shown.',
  category: 'Category',
  kind: 'Ability or spell kind',
  damageBuilder: 'Build a damage roll',
  diceCount: 'Number of dice',
  dieSize: 'Die',
  damageBonus: 'Damage bonus',
  attackProfile: 'Attack profile',
  attackBonus: 'Attack bonus',
  attackDamageBonus: 'Damage bonus',
  castingMethod: 'Casting method',
  castingLevel: 'Spell level',
  castingResource: 'Resource',
  castingCost: 'Cost',
  castingUses: 'Uses per spell',
  castingCheck: 'Casting check',
  applyDamage: 'Use this damage roll',
  advancedDamage: 'Damage formula (advanced)',
  none: 'None',
  description: 'Description',
  quantity: 'Quantity',
  uses: 'Uses',
  usesValue: 'Current uses',
  usesMax: 'Maximum uses',
  roll: 'Roll',
  rollEnabled: 'Enable roll',
  rollAttr: 'Attribute',
  rollSkill: 'Skill',
  rollBonus: 'Bonus',
  damage: 'Extra damage formula (optional)',
  damageHelp: 'Dice and plain numbers only, for example 1d6+2.',
  damageInvalid: 'Invalid damage formula',
  cost: 'Cost',
  costRes: 'Resource spent',
  costAmount: 'Amount spent',
  removed: '(removed)',
  removedNote: 'Some references point to keys that are no longer in the configuration. Their stored values are kept and marked as removed.',
  readOnly: 'Read only: you cannot edit this item.',
  configChanged: 'The configuration changed since this sheet was opened. Close and reopen the item to refresh the lists.',
  'type.gear': 'Gear',
  'type.ability': 'Ability',
  'type.spell': 'Spell',
  'type.weapon': 'Weapon',
  'type.armor': 'Armor',
  'type.potion': 'Potion',
  'type.scroll': 'Scroll',
  'type.class': 'Class',
  'type.race': 'Race',
  level: 'Level',
  currentLevel: 'Current level',
  progTable: 'Progression table',
  traitsTable: 'Traits and benefits',
  progEmpty: 'No level or trait added yet.',
  addLevel: '+ Add level',
  addTrait: '+ Add trait',
  progNotes: 'e.g. +6 HP, +1 Attribute, Trait...',
  progDrop: 'Drag ability/spell',
  removeGrant: 'Remove',
});

/**
 * Builds the label table. `t(key, fallback)` is the translator; the default returns the
 * fallback. A translator that throws also falls back. Keys are `sandbox.item.<short>`.
 */
export function itemLabels(t) {
  const tr = typeof t === 'function' ? t : (key, fallback) => fallback;
  const out = {};
  for (const [short, fallback] of Object.entries(LABEL_DEFAULTS)) {
    const key = `sandbox.item.${short}`;
    let text;
    try {
      text = tr(key, fallback);
    } catch {
      text = fallback;
    }
    // A translator that echoes the key back (no translation loaded) gets the English fallback.
    out[short] = typeof text === 'string' && text !== '' && text !== key ? text : fallback;
  }
  out.types = {};
  for (const type of ITEM_TYPES) out.types[type] = out[`type.${type}`];
  return out;
}

/** Text value: strings only, control characters removed, cut to `max` characters. */
function textOf(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max);
}

/** Key-like reference (attribute, skill, resource, category). Unknown keys are kept. */
function refOf(value) {
  return textOf(value, KEY_REF_MAX).trim();
}

/**
 * Integer clamped to [min, max]. Non-numeric, NaN and Infinity give `fallback`; numbers
 * outside the range are clamped (so 1e300 becomes `max`, -5 becomes `min` when min > -5).
 */
function intOf(value, min, max, fallback) {
  let n;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && value.trim() !== '') n = Number(value);
  else return fallback;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** True when the URL may be used as an image source. */
export function safeImageUrl(url) {
  if (typeof url !== 'string') return '';
  return IMG_URL_RE.test(url) && url.length <= IMG_MAX ? url : '';
}

/** Name for the item row: single line, trimmed. */
export function normalizeItemName(value) {
  return textOf(value, NAME_MAX).replace(/[\r\n\t]/g, ' ').trim();
}

/**
 * Normalizes an item `data` object to the sandbox model for `type`.
 *
 * - Missing or non-object fields are filled with defaults.
 * - Numbers are integers clamped to their bounds; NaN, Infinity and wrong types fall back.
 * - Unknown keys are dropped.
 * - Key references (category, roll.attr, roll.skill, cost.res) are kept as stored, even when the
 *   key no longer exists in the configuration. Only a missing category gets the first configured one.
 * - Damage formulas are kept as text (validated when shown and when rolled), so the GM can see
 *   and fix an invalid one.
 *
 * @param {unknown} data
 * @param {object} cfg world configuration (used only to fill a missing category)
 * @param {string} type item type
 * @returns {object} a new object
 */
export function normalizeItemData(data, cfg, type) {
  const src = isPlainObject(data) ? data : {};
  const out = {};
  if (typeof src.kind === 'string') out.kind = refOf(src.kind);

  if (typeof src.category === 'string') out.category = refOf(src.category);
  else out.category = categoryList(cfg)[0]?.key ?? '';

  out.description = textOf(src.description, DESCRIPTION_MAX);

  if (!NO_QUANTITY.has(type)) out.quantity = intOf(src.quantity, 0, QUANTITY_MAX, 1);

  if (USES_TYPES.has(type)) {
    const uses = isPlainObject(src.uses) ? src.uses : {};
    const max = intOf(uses.max, 0, USES_MAX, 0);
    out.uses = { value: intOf(uses.value, 0, max, 0), max };
  }

  const roll = isPlainObject(src.roll) ? src.roll : {};
  out.roll = {
    enabled: roll.enabled === true,
    attr: refOf(roll.attr),
    skill: refOf(roll.skill),
    bonus: intOf(roll.bonus, -BONUS_LIMIT, BONUS_LIMIT, 0),
    damage: textOf(roll.damage, DAMAGE_MAX).trim(),
  };

  const cost = isPlainObject(src.cost) ? src.cost : {};
  out.cost = {
    res: refOf(cost.res),
    amount: intOf(cost.amount, 0, COST_MAX, 0),
  };

  const casting = isPlainObject(src.casting) ? src.casting : {};
  out.casting = {
    method: ['inherit', 'free', 'resource', 'spontaneous', 'prepared', 'uses', 'check'].includes(casting.method) ? casting.method : 'inherit',
    levelKey: refOf(casting.levelKey),
    resourceKey: refOf(casting.resourceKey),
    cost: intOf(casting.cost, 0, COST_MAX, 0),
    usesMax: intOf(casting.usesMax, 0, USES_MAX, 0),
    checkProfileKey: refOf(casting.checkProfileKey),
  };
  const attack = isPlainObject(src.attack) ? src.attack : {};
  out.attack = { profileKey: refOf(attack.profileKey), bonus: intOf(attack.bonus, -BONUS_LIMIT, BONUS_LIMIT, 0), damageBonus: intOf(attack.damageBonus, -BONUS_LIMIT, BONUS_LIMIT, 0) };
  out.effectsTarget = ['self', 'target', 'both', 'point'].includes(src.effectsTarget) ? src.effectsTarget : 'self';

  if (type === 'class' || type === 'race') {
    out.level = intOf(src.level, 1, 100, 1);
    const rawProg = Array.isArray(src.progression) ? src.progression : [];
    out.progression = rawProg.slice(0, 20).filter(isPlainObject).map((entry, idx) => ({
      level: intOf(entry.level, 1, 100, idx + 1),
      notes: textOf(entry.notes, 240),
      grants: (Array.isArray(entry.grants) ? entry.grants : []).slice(0, 12).filter(isPlainObject).map((g) => ({
        itemId: textOf(g.itemId, 64),
        name: textOf(g.name, NAME_MAX),
        type: textOf(g.type, 24) || 'ability',
      })).filter((g) => g.name !== ''),
    }));
  }

  return out;
}

/**
 * Select options for a key reference. The stored value is always present: a key that is not
 * in the list becomes an extra option labelled "(removed) key" and selected, so saving the
 * sheet never silently changes it.
 */
function refField(list, stored, L) {
  const options = [{ value: '', label: L.none, selected: stored === '' }];
  let found = false;
  for (const entry of list) {
    if (!entry || typeof entry.key !== 'string') continue;
    if (entry.key === stored) found = true;
    options.push({ value: entry.key, label: String(entry.label ?? entry.key), selected: entry.key === stored });
  }
  const removed = stored !== '' && !found;
  if (removed) options.push({ value: stored, label: `${L.removed} ${stored}`, selected: true });
  return { value: stored, removed, options };
}

/** English fallbacks for the item block titles (the keys live in sandbox.layout.item.*). */
const BLOCK_FALLBACK = Object.freeze({
  details: 'Details',
  uses: 'Uses',
  roll: 'Roll',
  cost: 'Cost',
  description: 'Description',
  effects: 'Effects',
});

/** Localized titles for ITEM_LAYOUT_BLOCKS; the English fallback is used when no translation exists. */
export function itemBlockTitles(t) {
  const tr = typeof t === 'function' ? t : (key, fallback) => fallback;
  const out = {};
  for (const block of ITEM_LAYOUT_BLOCKS) {
    const key = blockLabelKey(block, 'item');
    let text;
    try {
      text = tr(key, BLOCK_FALLBACK[block]);
    } catch {
      text = BLOCK_FALLBACK[block];
    }
    out[block] = typeof text === 'string' && text !== '' && text !== key ? text : BLOCK_FALLBACK[block];
  }
  return out;
}

/**
 * Builds the view context for one item.
 *
 * @param {object} item item row: { id, type, name, imgUrl, data }
 * @param {object} cfg world configuration (may be null/undefined: lists are then empty)
 * @param {(key: string, fallback: string) => string} [t] translator
 * @param {{ editable?: boolean, configChanged?: boolean, portraitRejected?: boolean,
 *           activeTab?: string, effects?: unknown[], editingId?: string | null }} [opts]
 * @returns {object} context for renderItem
 */
export function buildItemContext(item, cfg, t, opts = {}) {
  const row = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
  const o = isPlainObject(opts) ? opts : {};
  const type = typeof row.type === 'string' && row.type !== '' ? row.type : 'gear';
  const data = normalizeItemData(row.data ?? row.systemData, cfg, type);
  const translate = typeof t === 'function' ? t : (key, fallback) => fallback;
  const L = itemLabels(translate);

  const kindLabel = abilityKindLabel(cfg, type);
  const customTypeLabel = type === 'class' ? cfg?.progression?.classLabel : (type === 'race' ? cfg?.progression?.raceLabel : '');
  const typeLabel = customTypeLabel || (kindLabel !== type ? kindLabel : (L.types[type] ?? type));

  const imgUrl = textOf(row.imgUrl, IMG_MAX);
  const category = refField(categoryList(cfg), data.category, L);
  const attr = refField(attributeList(cfg), data.roll.attr, L);
  const skill = refField(skillList(cfg), data.roll.skill, L);
  const res = refField(resourceList(cfg), data.cost.res, L);

  const damageCheck = data.roll.damage ? buildExtra(data.roll.damage) : { ok: true };
  const damageError = damageCheck.ok ? '' : (damageCheck.error || 'invalid');

  const removedCount = [category, attr, skill, res].filter((r) => r.removed).length;

  // Layout: every item block is always listed (resolveItemLayout appends the missing ones).
  const layout = resolveItemLayout(cfg);
  const tabKeys = layout.tabs.map((tab) => tab.key);
  const activeTab = tabKeys.includes(o.activeTab) ? o.activeTab : (tabKeys[0] ?? '');

  return {
    id: textOf(row.id, 64),
    type,
    typeLabel,
    name: textOf(row.name, NAME_MAX),
    imgUrl,
    portrait: safeImageUrl(imgUrl),
    portraitRejected: o.portraitRejected === true,
    editable: o.editable !== false,
    configChanged: o.configChanged === true,
    showQuantity: !NO_QUANTITY.has(type),
    showUses: USES_TYPES.has(type),
    category,
    kind: refField(Object.entries(cfg.abilityKinds ?? {}).map(([key, label]) => ({ key, label })), data.kind || '', L),
    quantity: data.quantity,
    uses: data.uses ?? { value: 0, max: 0 },
    description: data.description,
    roll: {
      enabled: data.roll.enabled,
      attr,
      skill,
      bonus: data.roll.bonus,
      damage: data.roll.damage,
      damageError,
    },
    cost: { res, amount: data.cost.amount },
    removedCount,
    layout,
    activeTab,
    tabsLabel: safeTranslate(translate, 'sandbox.layout.tablist', 'Sheet sections'),
    blockTitles: itemBlockTitles(translate),
    effects: Array.isArray(o.effects) ? o.effects : [],
    editingId: typeof o.editingId === 'string' ? o.editingId.slice(0, 64) : null,
    effectsEdit: isPlainObject(o.effectsEdit) ? o.effectsEdit : {},
    isProgression: type === 'class' || type === 'race',
    isClass: type === 'class',
    level: data.level ?? 1,
    maxLevel: cfg?.progression?.maxLevel ?? 20,
    progression: Array.isArray(data.progression) ? data.progression : [],
    translate,
    labels: L,
    data,
    castingOptions: {
      methods: (cfg?.magic?.methods ?? ['free', 'resource', 'spontaneous', 'prepared', 'uses', 'check']).map((key) => ({ key, label: key })),
      levels: (cfg?.magic?.levels ?? []).map((level) => ({ key: level.key, label: level.label })),
      resources: resourceList(cfg),
      attacks: cfg?.attacks?.profiles ?? [],
      checkProfiles: cfg?.magic?.checkProfiles ?? [],
    },
  };
}

/** Translator call that never throws and falls back when the key is not translated. */
function safeTranslate(t, key, fallback) {
  try {
    const out = t(key, fallback);
    return typeof out === 'string' && out !== '' && out !== key ? out : fallback;
  } catch {
    return fallback;
  }
}

function selectHtml(field, ref, dis, label, extraClass = '') {
  const cls = ['ldm-item-input', ref.removed ? 'ldm-item-removed' : '', extraClass].filter(Boolean).join(' ');
  const options = ref.options
    .map((o) => `<option value="${esc(o.value)}"${o.selected ? ' selected' : ''}>${esc(o.label)}</option>`)
    .join('');
  return `<select class="${cls}" data-field="${esc(field)}" aria-label="${esc(label)}"${dis}>${options}</select>`;
}

function numberHtml(field, value, min, max, dis, label) {
  return `<input type="number" class="ldm-item-input" data-field="${esc(field)}" value="${esc(value)}" min="${min}" max="${max}" step="1" inputmode="numeric" aria-label="${esc(label)}"${dis}>`;
}

/** Label wrapping one control. `control` is trusted markup built by this module. */
function fieldLabel(text, control) {
  return `<label class="ldm-item-field"><span class="ldm-item-label">${esc(text)}</span>${control}</label>`;
}

// ── Block bodies. Each returns trusted HTML; every value goes through esc(). ──

function detailsBody(c, L, dis) {
  const initial = String(c.typeLabel || '?').charAt(0).toUpperCase();
  const img = c.portrait
    ? portraitMedia(c.portrait, 'ldm-item-img')
    : `<span class="ldm-item-img ldm-item-img--empty" aria-hidden="true"><svg viewBox="0 0 48 48" focusable="false"><path d="M10 8h19l9 9v22H10z"/><path d="M29 8v10h9M16 25h16M16 31h16"/></svg><span>${esc(initial)}</span></span>`;
  const clear = c.editable && c.imgUrl
    ? `<button type="button" class="ldm-item-btn" data-action="clear-portrait">${esc(L.clearPortrait)}</button>`
    : '';
  const name = `<input type="text" class="ldm-item-input ldm-item-name" data-field="name" value="${esc(c.name)}" maxlength="${NAME_MAX}" autocomplete="off" aria-label="${esc(L.name)}"${dis}>`;
  const portrait = `<input type="text" class="ldm-item-input" data-field="portrait" value="${esc(c.imgUrl)}" maxlength="${IMG_MAX}" autocomplete="off" aria-describedby="ldm-item-portrait-help"${dis}>`;
  const quantity = c.showQuantity
    ? fieldLabel(L.quantity, numberHtml('quantity', c.quantity, 0, QUANTITY_MAX, dis, L.quantity))
    : '';

  const progRows = (c.progression || []).map((row, idx) => {
    const grants = (row.grants || []).map((g, gi) =>
      `<span class="ldm-prog-pill">${esc(g.name)}${c.editable ? `<button type="button" class="ldm-prog-pill-x" data-action="remove-prog-grant" data-prog-index="${idx}" data-grant-index="${gi}" title="${esc(L.removeGrant)}">&times;</button>` : ''}</span>`
    ).join('');
    return `<div class="ldm-prog-row" data-prog-index="${idx}">
      ${c.isClass ? `<input type="number" class="ldm-item-input ldm-prog-lvl" data-prog-field="level" data-prog-index="${idx}" min="1" max="${c.maxLevel}" value="${esc(row.level)}"${dis} aria-label="${esc(L.level)}" />` : ''}
      <input type="text" class="ldm-item-input ldm-prog-notes" data-prog-field="notes" data-prog-index="${idx}" value="${esc(row.notes || '')}" placeholder="${esc(L.progNotes)}"${dis} />
      <div class="ldm-prog-grants">${grants || `<span class="ldm-prog-drop-hint">${esc(L.progDrop)}</span>`}</div>
      ${c.editable ? `<button type="button" class="ldm-item-btn ldm-prog-del" data-action="remove-prog-level" data-prog-index="${idx}">&times;</button>` : ''}
    </div>`;
  }).join('');

  const progressionBox = c.isProgression
    ? `<fieldset class="ldm-item-damage-builder ldm-prog-box">
        <legend>${esc(c.isClass ? L.progTable : L.traitsTable)}</legend>
        ${c.isClass ? `<div class="ldm-item-row">${fieldLabel(L.currentLevel, numberHtml('level', c.level, 1, c.maxLevel, dis, L.currentLevel))}</div>` : ''}
        <div class="ldm-prog-list">${progRows || `<p class="ldm-item-help">${esc(L.progEmpty)}</p>`}</div>
        ${c.editable ? `<button type="button" class="ldm-item-btn" data-action="add-prog-level">${esc(c.isClass ? L.addLevel : L.addTrait)}</button>` : ''}
      </fieldset>`
    : '';

  return `<div class="ldm-item-details">
  <div class="ldm-item-head">
    <button type="button" class="ldm-item-portrait" data-action="pick-portrait" title="${esc(L.editPortrait)}" aria-label="${esc(L.editPortrait)}"${dis}>${img}</button>
    <div class="ldm-item-head-fields">
      <span class="ldm-item-type">${esc(c.typeLabel)}</span>
      ${fieldLabel(L.name, name)}
    </div>
  </div>
  <details><summary>${esc(L.imageAdvanced)}</summary>${fieldLabel(L.portrait, portrait)}
  <span class="ldm-item-help" id="ldm-item-portrait-help">${esc(L.portraitHelp)}</span>
  ${clear}</details>
  <div class="ldm-item-row">
    ${fieldLabel(L.category, selectHtml('category', c.category, dis, L.category))}
    ${c.type === 'ability' || c.type === 'spell' ? fieldLabel(L.kind, selectHtml('kind', c.kind, dis, L.kind)) : ''}
    ${quantity}
  </div>
  ${progressionBox}
</div>`;
}

function usesBody(c, L, dis) {
  return `<div class="ldm-item-row">${fieldLabel(L.usesValue, numberHtml('uses.value', c.uses.value, 0, c.uses.max, dis, L.usesValue))}${fieldLabel(L.usesMax, numberHtml('uses.max', c.uses.max, 0, USES_MAX, dis, L.usesMax))}</div>`;
}

function rollBody(c, L, dis) {
  const r = c.roll;
  const describedBy = r.damageError ? 'ldm-item-damage-help ldm-item-damage-error' : 'ldm-item-damage-help';
  const error = r.damageError
    ? `<span class="ldm-item-error" id="ldm-item-damage-error" role="alert">${esc(L.damageInvalid)} (${esc(r.damageError)})</span>`
    : '';
  const damage = `<input type="text" class="ldm-item-input" data-field="roll.damage" value="${esc(r.damage)}" maxlength="${DAMAGE_MAX}" autocomplete="off" aria-describedby="${describedBy}"${r.damageError ? ' aria-invalid="true"' : ''}${dis}>`;
  const simple = /^(\d+)d(\d+)([+-]\d+)?$/.exec(r.damage.replace(/\s/g, ''));
  const builder = `<fieldset class="ldm-item-damage-builder"><legend>${esc(L.damageBuilder)}</legend><div class="ldm-item-row">
    ${fieldLabel(L.diceCount, `<input class="ldm-item-input" type="number" data-damage="count" min="1" max="100" value="${simple ? Number(simple[1]) : 1}"${dis}>`)}
    ${fieldLabel(L.dieSize, `<select class="ldm-item-input" data-damage="faces"${dis}>${[4,6,8,10,12,20,100].map((n) => `<option value="${n}"${n === Number(simple?.[2] || 6) ? ' selected' : ''}>D${n}</option>`).join('')}</select>`)}
    ${fieldLabel(L.damageBonus, `<input class="ldm-item-input" type="number" data-damage="bonus" min="-99" max="99" value="${simple ? Number(simple[3] || 0) : 0}"${dis}>`)}
    </div><button type="button" class="ldm-item-btn" data-action="build-damage"${dis}>${esc(L.applyDamage)}</button></fieldset>`;
  const casting = c.type === 'spell' ? `<fieldset class="ldm-item-damage-builder"><legend>${esc(L.castingMethod ?? 'Casting method')}</legend><div class="ldm-item-row">
    ${fieldLabel(L.castingMethod ?? 'Casting method', `<select class="ldm-item-input" data-field="casting.method"${dis}>${[['inherit','Use system default'],...c.castingOptions.methods.map((m)=>[m.key,m.label])].map(([key,label])=>`<option value="${esc(key)}"${c.data.casting.method===key?' selected':''}>${esc(label)}</option>`).join('')}</select>`)}
    ${fieldLabel(L.castingLevel ?? 'Spell level', `<select class="ldm-item-input" data-field="casting.levelKey"${dis}>${[['','—'],...c.castingOptions.levels.map((m)=>[m.key,m.label])].map(([key,label])=>`<option value="${esc(key)}"${c.data.casting.levelKey===key?' selected':''}>${esc(label)}</option>`).join('')}</select>`)}
    ${fieldLabel(L.castingResource ?? 'Resource', `<select class="ldm-item-input" data-field="casting.resourceKey"${dis}>${[['','—'],...c.castingOptions.resources.map((m)=>[m.key,m.label])].map(([key,label])=>`<option value="${esc(key)}"${c.data.casting.resourceKey===key?' selected':''}>${esc(label)}</option>`).join('')}</select>`)}
    ${fieldLabel(L.castingCost ?? 'Cost', numberHtml('casting.cost', c.data.casting.cost, 0, COST_MAX, dis, L.castingCost ?? 'Cost'))}
    ${fieldLabel(L.castingUses ?? 'Uses per spell', numberHtml('casting.usesMax', c.data.casting.usesMax, 0, USES_MAX, dis, L.castingUses ?? 'Uses per spell'))}
    ${fieldLabel(L.castingCheck ?? 'Casting check', `<select class="ldm-item-input" data-field="casting.checkProfileKey"${dis}>${[['','—'],...c.castingOptions.checkProfiles.map((m)=>[m.key,m.label])].map(([key,label])=>`<option value="${esc(key)}"${c.data.casting.checkProfileKey===key?' selected':''}>${esc(label)}</option>`).join('')}</select>`)}
  </div></fieldset>` : '';
  const weapon = c.type === 'weapon' ? `<fieldset class="ldm-item-damage-builder"><legend>${esc(L.attackProfile)}</legend><div class="ldm-item-row">
    ${fieldLabel(L.attackProfile, `<select class="ldm-item-input" data-field="attack.profileKey"${dis}>${[['','—'],...c.castingOptions.attacks.map((p)=>[p.key,p.label])].map(([key,label])=>`<option value="${esc(key)}"${c.data.attack.profileKey===key?' selected':''}>${esc(label)}</option>`).join('')}</select>`)}
    ${fieldLabel(L.attackBonus, numberHtml('attack.bonus', c.data.attack.bonus, -BONUS_LIMIT, BONUS_LIMIT, dis, L.attackBonus))}
    ${fieldLabel(L.attackDamageBonus, numberHtml('attack.damageBonus', c.data.attack.damageBonus, -BONUS_LIMIT, BONUS_LIMIT, dis, L.attackDamageBonus))}
  </div></fieldset>` : '';
  return `<label class="ldm-item-check"><input type="checkbox" data-field="roll.enabled"${r.enabled ? ' checked' : ''}${dis}> <span>${esc(L.rollEnabled)}</span></label>
  <div class="ldm-item-row">
    ${fieldLabel(L.rollAttr, selectHtml('roll.attr', r.attr, dis, L.rollAttr))}
    ${fieldLabel(L.rollSkill, selectHtml('roll.skill', r.skill, dis, L.rollSkill))}
    ${fieldLabel(L.rollBonus, numberHtml('roll.bonus', r.bonus, -BONUS_LIMIT, BONUS_LIMIT, dis, L.rollBonus))}
  </div>
  ${casting}${weapon}${builder}<details${r.damageError ? ' open' : ''}><summary>${esc(L.advancedDamage)}</summary>${fieldLabel(L.damage, damage)}
  <span class="ldm-item-help" id="ldm-item-damage-help">${esc(L.damageHelp)}</span>
  ${error}</details><output class="ldm-item-help">${esc(L.damage)}: ${esc(r.damage || L.none)}</output>`;
}

function costBody(c, L, dis) {
  return `<div class="ldm-item-row">${fieldLabel(L.costRes, selectHtml('cost.res', c.cost.res, dis, L.costRes))}${fieldLabel(L.costAmount, numberHtml('cost.amount', c.cost.amount, 0, COST_MAX, dis, L.costAmount))}</div>`;
}

function descriptionBody(c, L, dis) {
  return `<label class="ldm-item-field"><span class="ldm-item-label">${esc(L.description)}</span><textarea class="ldm-item-input ldm-item-textarea" data-field="description" rows="4" maxlength="${DESCRIPTION_MAX}"${dis} aria-label="${esc(L.description)}">${esc(c.description)}</textarea></label>`;
}

/** Effects block: always present. A renderer failure shows a note instead of an empty block. */
function effectsBody(c, L, renderEffects) {
  const targetMode = ['self', 'target', 'both', 'point'].includes(c.data?.effectsTarget) ? c.data.effectsTarget : 'self';
  const dis = c.editable ? '' : ' disabled';
  const targetBar = c.showUses
    ? `<label class="ldm-fx-target-bar"><span>${esc(safeTranslate(c.translate, 'sandbox.effects.targetLabel', 'When used, apply effects to'))}</span><select data-field="effectsTarget"${dis}><option value="self"${targetMode === 'self' ? ' selected' : ''}>${esc(safeTranslate(c.translate, 'sandbox.effects.targetSelf', 'Self (caster)'))}</option><option value="target"${targetMode === 'target' ? ' selected' : ''}>${esc(safeTranslate(c.translate, 'sandbox.effects.targetTarget', 'Marked Targets'))}</option><option value="both"${targetMode === 'both' ? ' selected' : ''}>${esc(safeTranslate(c.translate, 'sandbox.effects.targetBoth', 'Both (Self & Targets)'))}</option><option value="point"${targetMode === 'point' ? ' selected' : ''}>${esc(safeTranslate(c.translate, 'sandbox.effects.targetPoint', 'Map point (Light)'))}</option></select></label>`
    : '';
  try {
    const edit = isPlainObject(c.effectsEdit) ? c.effectsEdit : {};
    const out = renderEffects({
      effects: c.effects,
      editable: c.editable,
      ownerKind: 'item',
      editingId: edit.editingId ?? c.editingId ?? null,
      draft: edit.draft ?? null,
      errors: Array.isArray(edit.errors) ? edit.errors : [],
      t: c.translate,
    });
    if (typeof out === 'string') return `${targetBar}${out}`;
  } catch {
    // Fall through to the note below.
  }
  return `${targetBar}<p class="ldm-item-help" role="note">${esc(L.effectsUnavailable)}</p>`;
}

/**
 * Renders the item sheet body as an HTML string: notices, a compact title (the name only),
 * then the tab set built from the item layout. Every block of every tab is in the markup, so
 * hidden tabs keep their fields (the sheet toggles `hidden`). Every value is escaped.
 *
 * @param {object} ctx result of buildItemContext
 * @param {{ renderEffects?: Function }} [options] renderEffects defaults to renderEffectsBlock;
 *   tests inject a stub so they do not depend on the effects block internals.
 * @returns {string}
 */
export function renderItem(ctx, options = {}) {
  const c = ctx && typeof ctx === 'object' ? ctx : buildItemContext({}, null);
  const L = c.labels || itemLabels();
  const dis = c.editable ? '' : ' disabled';
  const opts = isPlainObject(options) ? options : {};
  const renderEffects = typeof opts.renderEffects === 'function' ? opts.renderEffects : renderEffectsBlock;
  const titles = c.blockTitles || itemBlockTitles();

  const bodies = Object.freeze({
    details: () => detailsBody(c, L, dis),
    uses: () => (c.showUses ? usesBody(c, L, dis) : ''),
    roll: () => rollBody(c, L, dis),
    cost: () => costBody(c, L, dis),
    description: () => descriptionBody(c, L, dis),
    effects: () => effectsBody(c, L, renderEffects),
  });

  const tabs = c.layout.tabs;
  const panels = Object.create(null);
  for (const tab of tabs) {
    const blocks = [];
    for (const block of tab.blocks) {
      if (!Object.prototype.hasOwnProperty.call(bodies, block)) continue;
      const body = bodies[block]();
      if (body === '') continue;
      blocks.push(renderBlock({ key: block, title: titles[block] || BLOCK_FALLBACK[block] || block, body }));
    }
    panels[tab.key] = renderGrid(blocks, tab.columns);
  }

  const notices = [];
  if (c.configChanged) notices.push(`<p class="ldm-item-notice" role="status">${esc(L.configChanged)}</p>`);
  if (!c.editable) notices.push(`<p class="ldm-item-notice" role="note">${esc(L.readOnly)}</p>`);
  if (c.portraitRejected) notices.push(`<p class="ldm-item-error" role="alert">${esc(L.portraitInvalid)}</p>`);
  if (c.removedCount > 0) notices.push(`<p class="ldm-item-notice" role="note">${esc(L.removedNote)}</p>`);

  const title = c.name ? `<div class="ldm-item-title">${esc(c.name)}</div>` : '';
  const tabsHtml = renderTabs({
    idPrefix: 'ldm-item',
    tabs,
    activeKey: c.activeTab,
    labelOf: (tab) => tab.label,
    panels,
    ariaLabel: c.tabsLabel,
  });

  return `<div class="ldm-item-sheet" data-item-id="${esc(c.id)}" data-item-type="${esc(c.type)}">${notices.join('\n')}${title}${tabsHtml}</div>`;
}

/**
 * Returns a copy of `data` with `value` written at a dotted path ("roll.attr").
 * Paths come from the sheet's own fixed field names, never from user input.
 */
export function applyField(data, path, value) {
  const out = isPlainObject(data) ? deepClone(data) : {};
  const keys = String(path).split('.');
  let node = out;
  for (let i = 0; i < keys.length - 1; i += 1) {
    if (!isPlainObject(node[keys[i]])) node[keys[i]] = {};
    node = node[keys[i]];
  }
  node[keys[keys.length - 1]] = value;
  return out;
}
