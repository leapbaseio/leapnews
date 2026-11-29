import type { Block, Content, Theme } from './model';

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
  return typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
}

export const textPreset = (block: Block) => block.preset ?? (block.kind === 'heading' ? 'heading' : 'body');

function textBlocks(content: Content) {
  return content.blocks.filter(block => (block.kind === 'heading' || block.kind === 'text') && block.text.trim());
}

export function displayBlock(content: Content) {
  return textBlocks(content).find(block => textPreset(block) === 'display');
}

export function subjectFrom(content: Content): string {
  if (content.title.trim()) return line(content.title);
  const blocks = textBlocks(content);
  const display = blocks.find(block => textPreset(block) === 'display');
  if (display) return line(display.text);
  const heading = blocks.find(block => ['heading', 'subheading'].includes(textPreset(block)));
  return line(heading?.text ?? '') || line(blocks[0]?.text ?? '').slice(0, 80) || 'Untitled issue';
}
