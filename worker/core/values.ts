import type { Block, Content, Theme } from '../../shared/model';
import {
  defaultTheme,
  fonts,
  inheritedMobilePadding,
  validColor,
} from '../../shared/email-design';
export {
  defaultTheme,
  line,
  subjectFrom,
  validColor,
} from '../../shared/email-design';

export class CoreError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 413 | 415 | 429 | 503 = 400,
  ) {
    super(message);
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CoreError('Expected an object.');
  }
  return value as Record<string, unknown>;
}

export function field(value: unknown, limit: number): string {
  if (value == null) return '';
  if (typeof value !== 'string') throw new CoreError('Expected text.');
  return value.trim().slice(0, limit);
}

export function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function validEmail(email: string): boolean {
  return (
    email.length <= 254 &&
    /^[^\s@<>(),;:"\\[\]]+@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(
      email,
    ) &&
    email.split('@')[0].length <= 64
  );
}

export function nowOffset(now: string, milliseconds: number): string {
  return new Date(Date.parse(now) + milliseconds).toISOString();
}

const numberRanges: Record<string, [number, number]> = {
  width: [320, 840],
  titleSize: [20, 100],
  bodySize: [11, 32],
  subheadingSize: [14, 64],
  eyebrowSize: [9, 28],
  deckSize: [12, 50],
  lineHeight: [1, 2.5],
  headingLineHeight: [0.9, 2.5],
  fontWeight: [100, 900],
  titleWeight: [100, 900],
  spacing: [0, 100],
  padding: [0, 100],
  pagePadding: [0, 48],
  radius: [0, 80],
  buttonRadius: [0, 80],
  imageRadius: [0, 80],
  buttonPadding: [0, 40],
};
const colorKeys = new Set([
  'paper',
  'surface',
  'ink',
  'accent',
  'secondary',
  'link',
  'border',
  'buttonText',
]);
const booleanKeys = new Set(['showHeader', 'showFooter', 'autoButtonText']);
const categories = new Set([
  'heading',
  'text',
  'image',
  'button',
  'divider',
  'spacer',
  'html',
  'quote',
  'list',
  'columns',
]);
const presets = new Set([
  'display',
  'heading',
  'subheading',
  'body',
  'eyebrow',
  'deck',
]);
const alignments = new Set(['left', 'center', 'right']);

export function themeFields(value: unknown): Partial<Theme> {
  const clean: Record<string, string | boolean | number> = {};
  for (const [key, item] of Object.entries(object(value))) {
    const range = Object.hasOwn(numberRanges, key)
      ? numberRanges[key]
      : undefined;
    if (
      range &&
      typeof item === 'number' &&
      Number.isFinite(item) &&
      item >= range[0] &&
      item <= range[1]
    ) {
      clean[key] = item;
    } else if (colorKeys.has(key) && validColor(item)) {
      clean[key] = item;
    } else if (booleanKeys.has(key) && typeof item === 'boolean') {
      clean[key] = item;
    } else if (
      ['font', 'bodyFont', 'headingFont'].includes(key) &&
      typeof item === 'string' &&
      Object.hasOwn(fonts, item)
    ) {
      clean[key] = item;
    } else {
      throw new CoreError(`Invalid design setting: ${key}.`);
    }
  }
  return clean as Partial<Theme>;
}

export function cleanTheme(value: unknown, base: Theme = defaultTheme): Theme {
  return { ...base, ...themeFields(value) } as Theme;
}

export function mobileTheme(
  value: unknown,
  desktop: Theme,
): Partial<Theme> | null {
  if (value == null) return null;
  const differences = Object.fromEntries(
    Object.entries(themeFields(value)).filter(([key, item]) => {
      const inherited =
        key === 'padding' ||
        (key === 'pagePadding' && desktop[key] !== undefined)
          ? inheritedMobilePadding(key, Number(desktop[key]))
          : desktop[key];
      return inherited !== item;
    }),
  );
  return Object.keys(differences).length
    ? (differences as Partial<Theme>)
    : null;
}

export const emptyContent: Content = {
  eyebrow: '',
  title: '',
  deck: '',
  blocks: [],
};

export function cleanContent(value: unknown): Content {
  const raw = object(value);
  if (!Array.isArray(raw.blocks) || raw.blocks.length > 200)
    throw new CoreError('An issue can have up to 200 blocks.');
  const ids = new Set<string>();
  const blocks = raw.blocks.map((candidate: unknown) => {
    const item = object(candidate);
    const id = field(item.id, 128);
    if (!id || ids.has(id))
      throw new CoreError('Give every block a unique identity.');
    if (typeof item.kind !== 'string' || !categories.has(item.kind))
      throw new CoreError('Unknown block type.');
    if (item.text != null && typeof item.text !== 'string')
      throw new CoreError('Block text must be text.');
    ids.add(id);
    const block: Block = {
      id,
      kind: item.kind as Block['kind'],
      text: typeof item.text === 'string' ? item.text.slice(0, 40000) : '',
    };
    for (const name of ['url', 'href', 'alt', 'attribution'] as const) {
      if (item[name] != null) block[name] = field(item[name], 2048);
    }
    for (const name of ['outline', 'fullWidth', 'ordered'] as const) {
      if (item[name] != null) {
        if (typeof item[name] !== 'boolean')
          throw new CoreError(`Invalid block ${name}.`);
        block[name] = item[name];
      }
    }
    for (const name of ['width', 'padding'] as const) {
      const number = item[name];
      if (number != null) {
        if (
          typeof number !== 'number' ||
          !Number.isFinite(number) ||
          number < 0 ||
          number > (name === 'width' ? 840 : 100)
        ) {
          throw new CoreError(`Invalid block ${name}.`);
        }
        block[name] = number;
      }
    }
    for (const name of ['background', 'foreground'] as const) {
      const color = item[name];
      if (color != null && color !== '') {
        if (!validColor(color)) throw new CoreError(`Invalid block ${name}.`);
        block[name] = color;
      }
    }
    if (item.align != null) {
      if (typeof item.align !== 'string' || !alignments.has(item.align))
        throw new CoreError('Invalid block alignment.');
      block.align = item.align as Block['align'];
    }
    if (item.preset != null) {
      if (typeof item.preset !== 'string' || !presets.has(item.preset))
        throw new CoreError('Invalid text preset.');
      block.preset = item.preset as Block['preset'];
    }
    if (item.columns != null) {
      if (!Array.isArray(item.columns) || item.columns.length > 4)
        throw new CoreError('Use at most four columns.');
      block.columns = item.columns.map((candidate: unknown) => {
        const column = object(candidate);
        return {
          heading: field(column.heading, 400),
          text: field(column.text, 40000),
          image: field(column.image, 2048),
        };
      });
    }
    return block;
  });
  return {
    eyebrow: field(raw.eyebrow, 300),
    title: field(raw.title, 300),
    deck: field(raw.deck, 1200),
    blocks,
  };
}
