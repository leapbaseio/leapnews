import type { Block, Content, Theme, ThemeFont } from './model';

export const fonts: Record<ThemeFont, { label: string; stack: string }> = {
  serif: { label: 'Serif', stack: 'Georgia, Times New Roman, serif' },
  sans: { label: 'Sans serif', stack: 'Arial, Helvetica, sans-serif' },
  mono: { label: 'Monospace', stack: 'Courier New, monospace' },
  georgia: {
    label: 'Georgia',
    stack: 'Georgia, "Times New Roman", Times, serif',
  },
  newsreader: {
    label: 'Newsreader',
    stack: 'Newsreader, Georgia, "Times New Roman", serif',
  },
  iowan: {
    label: 'Iowan Old Style',
    stack: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif',
  },
  inter: {
    label: 'Inter',
    stack: 'Inter, system-ui, "Segoe UI", Arial, sans-serif',
  },
  system: {
    label: 'System',
    stack:
      'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
  },
};

export const defaultPagePadding = { block: 18, inline: 10 };

export function inheritedMobilePadding(key: string, value: number | undefined) {
  return key === 'padding'
    ? Math.min(value ?? Number(defaultTheme.padding), 24)
    : Math.min(value ?? defaultPagePadding.block, 12);
}

export const defaultTheme: Theme = {
  paper: '#f4f0e8',
  surface: '#fffdf8',
  ink: '#25241f',
  accent: '#40533c',
  font: 'serif',
  width: 640,
  titleSize: 48,
  bodySize: 16,
  subheadingSize: 25,
  eyebrowSize: 12,
  deckSize: 20,
  lineHeight: 1.55,
  headingLineHeight: 1.08,
  fontWeight: 400,
  titleWeight: 400,
  spacing: 22,
  padding: 44,
  radius: 6,
  buttonRadius: 5,
  imageRadius: 0,
  autoButtonText: true,
  buttonPadding: 12,
  showHeader: true,
  showFooter: true,
};

export function line(value: string): string {
  return value.replace(/\s*[\v\f\r\n\u0085\u2028\u2029]+\s*/g, ' ').trim();
}

export function validColor(value: unknown): value is string {
  return (
    typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)
  );
}

export const textPreset = (block: Block) =>
  block.preset ?? (block.kind === 'heading' ? 'heading' : 'body');

function textBlocks(content: Content) {
  return content.blocks.filter(
    (block) =>
      (block.kind === 'heading' || block.kind === 'text') && block.text.trim(),
  );
}

export function displayBlock(content: Content) {
  return textBlocks(content).find((block) => textPreset(block) === 'display');
}

export function subjectFrom(content: Content): string {
  if (content.title.trim()) return line(content.title);
  const blocks = textBlocks(content);
  const display = blocks.find((block) => textPreset(block) === 'display');
  if (display) return line(display.text);
  const heading = blocks.find((block) =>
    ['heading', 'subheading'].includes(textPreset(block)),
  );
  return (
    line(heading?.text ?? '') ||
    line(blocks[0]?.text ?? '').slice(0, 80) ||
    'Untitled issue'
  );
}
