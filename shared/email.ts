import { marked } from 'marked';
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import type { Block, Issue, Settings, Theme, ThemeFont } from './model';
import {
  defaultPagePadding,
  defaultTheme,
  displayBlock,
  fonts,
  inheritedMobilePadding,
  line,
  subjectFrom,
  textPreset,
  validColor,
} from './email-design';

export interface Recipient {
  email?: string;
  firstName?: string;
  lastName?: string;
}

export interface Links {
  unsubscribe?: string;
  keep?: string;
  origin?: string;
}

export const previewKeepLink = '#keep-preview';
export const keepBlock = (url: string): Block => ({
  id: 'keep',
  kind: 'button',
  text: 'Keep me subscribed',
  url,
  align: 'center',
  fullWidth: true,
});

const fields = {
  first_name: 'firstName',
  last_name: 'lastName',
  email: 'email',
} as const;
const tag = /{{\s*(first_name|last_name|email)\s*(?:\|\s*([^{}]*?))?\s*}}/g;

function transformMerge(
  input: string,
  recipient: Recipient | undefined,
  replace: (value: string, raw: string) => string,
): string {
  return input.replace(
    tag,
    (raw, name: keyof typeof fields, option: string | undefined) => {
      const fallback =
        option?.match(/^default\s*:\s*(['"])([\s\S]*?)\1\s*$/i)?.[2] ??
        option?.trim() ??
        '';
      return replace(recipient?.[fields[name]]?.trim() || fallback, raw);
    },
  );
}

export function personalizeText(input: string, recipient?: Recipient): string {
  return transformMerge(input, recipient, (value) => value);
}

export function renderSubject(issue: Issue, recipient?: Recipient): string {
  return (
    line(
      personalizeText(issue.subject || subjectFrom(issue.content), recipient),
    ) || 'Untitled issue'
  );
}

export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function safeUrl(
  input?: string,
  origin?: string,
  image = false,
): string | null {
  if (
    !input ||
    /[\u0000-\u0020\u007f\\{}]/.test(input) ||
    input.startsWith('//')
  )
    return null;
  if (/^\/(?!\/)/.test(input)) {
    if (!origin) return input;
    const root = /^https?:\/\//.test(origin) ? origin : undefined;
    if (!root) return null;
    const absolute = new URL(input, root);
    return absolute.origin === new URL(root).origin
      ? absolute.toString()
      : null;
  }
  if (input.startsWith('#') && !image) return input;
  try {
    const url = new URL(input);
    return ['http:', 'https:', ...(image ? [] : ['mailto:', 'tel:'])].includes(
      url.protocol,
    ) &&
      !url.username &&
      !url.password
      ? input
      : null;
  } catch {
    return null;
  }
}

function substitute(
  input: string,
  recipient: Recipient | undefined,
  preserve = false,
) {
  const values: string[] = [];
  let prefix = 'FieldnotesMergeToken';
  while (input.includes(prefix)) prefix += 'X';
  const rendered = transformMerge(input, recipient, (value, raw) => {
    const index = values.push(preserve ? raw : value) - 1;
    return `${prefix}${index}End`;
  });
  const replace = (text: string, encode: (value: string) => string) =>
    text.replace(new RegExp(`${prefix}(\\d+)End`, 'g'), (_, index: string) =>
      encode(values[Number(index)] ?? ''),
    );
  return { rendered, prefix, replace, preserve };
}

type Merge = ReturnType<typeof substitute>;

function linkAttribute(
  input: string,
  merge: Merge,
  origin?: string,
): string | null {
  if (!input.includes(merge.prefix)) return safeUrl(input, origin);
  // Merge fields may fill a query value on a fixed web destination.
  const query = input.indexOf('?');
  const fragment = input.indexOf('#');
  if (
    !/^(?:https?:\/\/|\/(?!\/))/i.test(input) ||
    query < 0 ||
    (fragment >= 0 && fragment < query) ||
    input.slice(0, query).includes(merge.prefix) ||
    (fragment >= 0 && input.slice(fragment).includes(merge.prefix))
  )
    return null;
  const url = safeUrl(input, origin);
  return url && !merge.preserve
    ? merge.replace(url, (value) =>
        encodeURIComponent(value.replace(/[\uD800-\uDFFF]/gu, '\uFFFD')),
      )
    : url;
}

function authoredLink(
  input: string | undefined,
  recipient: Recipient | undefined,
  origin?: string,
  preserve = false,
) {
  if (!input) return null;
  const merge = substitute(input, recipient, preserve);
  const link = linkAttribute(merge.rendered, merge, origin);
  return link && preserve ? merge.replace(link, (value) => value) : link;
}

const allowedTags = new Set([
  'a',
  'abbr',
  'b',
  'blockquote',
  'br',
  'caption',
  'code',
  'col',
  'colgroup',
  'dd',
  'div',
  'dl',
  'dt',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
]);
const dropTree = new Set([
  'applet',
  'audio',
  'base',
  'button',
  'embed',
  'iframe',
  'input',
  'link',
  'math',
  'meta',
  'noscript',
  'object',
  'option',
  'script',
  'select',
  'style',
  'svg',
  'template',
  'textarea',
  'video',
]);
const voidTags = new Set(['br', 'col', 'hr', 'img']);
const allowedStyle = new Set([
  'background',
  'background-color',
  'border',
  'border-bottom',
  'border-collapse',
  'border-color',
  'border-left',
  'border-radius',
  'border-style',
  'border-width',
  'color',
  'display',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'height',
  'letter-spacing',
  'line-height',
  'margin',
  'margin-bottom',
  'margin-top',
  'max-width',
  'padding',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'padding-top',
  'text-align',
  'text-decoration',
  'text-transform',
  'vertical-align',
  'white-space',
  'width',
  'word-break',
]);
const cssColor =
  /^(?:#[a-f0-9]{3,8}|[a-z]+|(?:rgba?|hsla?)\([\d.%\s,\/+-]+\))$/i;
const colorProperties = new Set([
  'background',
  'background-color',
  'color',
  'border-color',
]);

function cleanStyle(input: string, prefix: string): string {
  return input
    .split(';')
    .map((rule) => {
      const colon = rule.indexOf(':');
      if (colon < 0) return '';
      const property = rule.slice(0, colon).trim().toLowerCase();
      const value = rule.slice(colon + 1).trim();
      const safe = colorProperties.has(property)
        ? cssColor.test(value)
        : /^[a-z\d#.%\s,'"-]+$/i.test(value);
      return allowedStyle.has(property) && safe && !value.includes(prefix)
        ? `${property}:${value}`
        : '';
    })
    .filter(Boolean)
    .join(';');
}

function sanitizeHtml(
  input: string,
  merge: Merge,
  origin?: string,
  linkColor?: string,
  startDepth = 0,
): string {
  type Child = DefaultTreeAdapterMap['childNode'];
  const walk = (node: Child, depth: number): string => {
    if (depth > 100) return '';
    if ('value' in node) return escapeHtml(node.value);
    if ('data' in node && node.nodeName === '#comment') {
      const outlook = node.data.match(
        /^\[if\s+((?:(?:gte|gt|lte|lt)\s+|!)?mso(?:\s+\d{1,2})?(?:\s*\|\s*IE)?)\]>([\s\S]*?)<!\[endif\]$/i,
      );
      return outlook
        ? `<!--[if ${outlook[1]}]>${sanitizeHtml(outlook[2], merge, origin, linkColor, depth + 1)}<![endif]-->`
        : '';
    }
    if (!('tagName' in node) || dropTree.has(node.tagName)) return '';
    const name = node.tagName;
    const children = node.childNodes
      .map((child) => walk(child, depth + 1))
      .join('');
    if (
      !allowedTags.has(name) ||
      node.namespaceURI !== 'http://www.w3.org/1999/xhtml'
    )
      return children;
    const styledLink =
      name === 'a' &&
      !!linkColor &&
      !/(?:^|;)\s*color\s*:/i.test(
        node.attrs.find((attr) => attr.name === 'style')?.value ?? '',
      );
    const attrs = node.attrs.flatMap(({ name: key, value }) => {
      if (
        (name === 'a' && key === 'href') ||
        (name === 'img' && key === 'src')
      ) {
        const url =
          name === 'a'
            ? linkAttribute(value, merge, origin)
            : value.includes(merge.prefix)
              ? null
              : safeUrl(value, origin, true);
        return url ? [`${key}="${escapeHtml(url)}"`] : [];
      }
      if (key === 'style') {
        const style = [
          cleanStyle(value, merge.prefix),
          styledLink ? `color:${linkColor};text-decoration:underline` : '',
        ]
          .filter(Boolean)
          .join(';');
        return style ? [`style="${escapeHtml(style)}"`] : [];
      }
      if (['alt', 'title'].includes(key))
        return [`${key}="${escapeHtml(value.slice(0, 1500))}"`];
      if (
        key === 'bgcolor' &&
        /^(?:#[a-f0-9]{3,6}|[a-z]+)$/i.test(value) &&
        !value.includes(merge.prefix)
      )
        return [`bgcolor="${value}"`];
      if (
        ['align', 'valign'].includes(key) &&
        /^(left|center|right|top|middle|bottom)$/.test(value)
      )
        return [`${key}="${value}"`];
      if (
        [
          'cellpadding',
          'cellspacing',
          'colspan',
          'rowspan',
          'width',
          'height',
          'border',
          'start',
        ].includes(key) &&
        /^\d{1,4}%?$/.test(value)
      ) {
        return [`${key}="${value}"`];
      }
      if (key === 'role' && value === 'presentation')
        return ['role="presentation"'];
      return [];
    });
    if (styledLink && attrs.some((attr) => attr.startsWith('href='))) {
      attrs.push('class="nl-link"');
      if (!attrs.some((attr) => attr.startsWith('style=')))
        attrs.push(`style="color:${linkColor};text-decoration:underline"`);
    }
    const start = `<${name}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`;
    return voidTags.has(name) ? start : `${start}${children}</${name}>`;
  };
  return parseFragment(input)
    .childNodes.map((node) => walk(node, startDepth))
    .join('');
}

type ContentFormat = 'markdown' | 'inline' | 'html';

function markup(input: string, format: ContentFormat) {
  if (format === 'inline') return marked.parseInline(input, { async: false });
  return format === 'markdown' ? marked.parse(input, { async: false }) : input;
}

function authorHtml(
  input: string,
  recipient: Recipient | undefined,
  origin: string | undefined,
  format: ContentFormat,
  linkColor: string,
  preserveFields: boolean,
) {
  const merge = substitute(input, recipient, preserveFields);
  return merge.replace(
    sanitizeHtml(markup(merge.rendered, format), merge, origin, linkColor),
    escapeHtml,
  );
}

function authoredText(input: string, recipient?: Recipient): string {
  return escapeHtml(personalizeText(input, recipient));
}

function readableForeground(color: string): string {
  const hex =
    color.length === 4
      ? color
          .slice(1)
          .split('')
          .map((char) => char.repeat(2))
          .join('')
      : color.slice(1);
  const [r, g, b] = [0, 2, 4].map((index) => {
    const item = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return item <= 0.04045 ? item / 12.92 : ((item + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#161616' : '#ffffff';
}

export function fontFor(theme: Theme, role: 'body' | 'heading' = 'body') {
  const font = (theme[role === 'heading' ? 'headingFont' : 'bodyFont'] ??
    theme.font) as ThemeFont;
  return Object.hasOwn(fonts, font) ? fonts[font].stack : fonts.serif.stack;
}

export const themeNumber = (theme: Theme, key: string) =>
  Number(theme[key] ?? defaultTheme[key]);
export const themeColor = (
  theme: Theme,
  key: 'secondary' | 'link' | 'border',
) => {
  const color = theme[key];
  return validColor(color)
    ? color
    : key === 'secondary'
      ? theme.ink
      : theme.accent;
};
const number = themeNumber;
export const buttonText = (theme: Theme) =>
  theme.autoButtonText === false && validColor(theme.buttonText)
    ? theme.buttonText
    : readableForeground(theme.accent);

export function themeFor(issue: Issue, mobile = false): Theme {
  return {
    ...defaultTheme,
    ...issue.theme,
    ...(mobile ? issue.mobileTheme : undefined),
  } as Theme;
}

export function emailPadding(
  theme: Theme,
  mobile = false,
  changes?: Partial<Theme> | null,
) {
  const padding = number(theme, 'padding');
  return mobile && changes?.padding === undefined
    ? inheritedMobilePadding('padding', padding)
    : padding;
}

export function pagePadding(
  theme: Theme,
  mobile = false,
  changes?: Partial<Theme> | null,
) {
  const value =
    typeof theme.pagePadding === 'number' ? theme.pagePadding : undefined;
  if (value === undefined) return defaultPagePadding;
  const padding =
    mobile && changes?.pagePadding === undefined
      ? inheritedMobilePadding('pagePadding', value)
      : value;
  return { block: padding, inline: padding };
}

export function styleFor(theme: Theme, preset: NonNullable<Block['preset']>) {
  const heading = `font-family:${fontFor(theme, 'heading')};line-height:${number(theme, 'headingLineHeight')}`;
  const body = `font-family:${fontFor(theme)};line-height:${number(theme, 'lineHeight')}`;
  const titleWeight = number(theme, 'titleWeight');
  if (preset === 'display')
    return `font-size:${number(theme, 'titleSize')}px;${heading};font-weight:${titleWeight}`;
  if (preset === 'heading' || preset === 'subheading') {
    const weight =
      titleWeight === defaultTheme.titleWeight
        ? preset === 'heading'
          ? 700
          : 500
        : titleWeight;
    return `font-size:${number(theme, 'subheadingSize')}px;${heading};font-weight:${weight}`;
  }
  if (preset === 'eyebrow')
    return `font-size:${number(theme, 'eyebrowSize')}px;${body};font-weight:700;letter-spacing:0.13em;text-transform:uppercase`;
  if (preset === 'deck')
    return `font-size:${number(theme, 'deckSize')}px;${body}`;
  return `font-size:${number(theme, 'bodySize')}px;${body};font-weight:${number(theme, 'fontWeight')}`;
}

function image(
  url: string | undefined,
  alt: string,
  origin?: string,
  width?: number,
  radius?: number,
) {
  const src = safeUrl(url, origin, true);
  if (!src) return '';
  return `<img${radius === undefined ? '' : ' class="nl-image"'} src="${escapeHtml(src)}" alt="${alt}" width="${width || 560}" style="display:block;width:100%;max-width:${width ? `${width}px` : '100%'};height:auto;border:0${radius === undefined ? '' : `;border-radius:${radius}px`}">`;
}

export function blockStyle(block: Block) {
  const background = validColor(block.background)
    ? block.background
    : undefined;
  const foreground = validColor(block.foreground)
    ? block.foreground
    : background
      ? readableForeground(background)
      : undefined;
  const padding =
    block.kind !== 'spacer' && block.padding != null
      ? `padding:${block.padding}px;`
      : '';
  return `${background ? `background-color:${background};` : ''}${foreground ? `color:${foreground};` : ''}${padding}text-align:${block.align ?? 'left'}`;
}

export function primaryDisplayId(content: Issue['content']) {
  if (content.title.trim()) return undefined;
  return displayBlock(content)?.id;
}

export function renderBlock(
  block: Block,
  theme: Theme,
  recipient?: Recipient,
  links: Links = {},
  preserveFields = false,
  primaryDisplay = false,
): string {
  const origin = links.origin;
  const text = (raw: string) =>
    preserveFields ? escapeHtml(raw) : authoredText(raw, recipient);
  const prose = (raw: string, format: ContentFormat = 'markdown') =>
    authorHtml(
      raw,
      recipient,
      origin,
      format,
      themeColor(theme, 'link'),
      preserveFields,
    );
  const align = block.align ?? 'left';
  let body: string;
  switch (block.kind) {
    case 'heading':
    case 'text': {
      const preset = textPreset(block);
      const tag =
        preset === 'display'
          ? primaryDisplay
            ? 'h1'
            : 'h2'
          : preset === 'heading'
            ? 'h2'
            : preset === 'subheading'
              ? 'h3'
              : 'div';
      const copy =
        block.kind === 'heading'
          ? text(block.text)
          : prose(block.text, tag === 'div' ? 'markdown' : 'inline');
      const secondary =
        preset === 'deck' && !block.foreground && !block.background;
      body = `<${tag} class="nl-${preset}${secondary ? ' nl-secondary' : ''}" style="margin:0;${styleFor(theme, preset)}${secondary ? `;color:${themeColor(theme, 'secondary')}` : ''}">${copy}</${tag}>`;
      break;
    }
    case 'image': {
      const width = block.width || 100;
      // The studio expresses widths as percentages. Earlier API clients could store pixels.
      const relative = width <= 100;
      const boxWidth = relative ? `${width}%` : `${width}px`;
      const innerWidth = Math.max(
        1,
        theme.width - 2 * number(theme, 'padding'),
      );
      const fallbackWidth = relative
        ? Math.round((innerWidth * width) / 100)
        : width;
      const img = image(
        block.url,
        text(block.alt ?? ''),
        origin,
        fallbackWidth,
        number(theme, 'imageRadius'),
      );
      const link = authoredLink(block.href, recipient, origin, preserveFields);
      const linked =
        img && link ? `<a href="${escapeHtml(link)}">${img}</a>` : img;
      const margin =
        align === 'center' ? '0 auto' : align === 'right' ? '0 0 0 auto' : '0';
      body = linked
        ? `<div style="margin:${margin};width:${boxWidth};max-width:100%">${linked}</div>`
        : '';
      if (block.text) {
        const secondary = !block.foreground && !block.background;
        body += `<div${secondary ? ` class="nl-secondary" style="font-size:13px;margin-top:8px;color:${themeColor(theme, 'secondary')}"` : ' style="font-size:13px;margin-top:8px"'}>${text(block.text)}</div>`;
      }
      break;
    }
    case 'button': {
      const url = authoredLink(block.url, recipient, origin, preserveFields);
      const label = text(block.text);
      const colors = block.outline
        ? `color:${theme.accent};background-color:transparent`
        : `color:${buttonText(theme)};background-color:${theme.accent}`;
      const button = `<a class="nl-button ${block.outline ? 'nl-button-outline' : 'nl-button-filled'}" href="${escapeHtml(url ?? '#')}" style="display:${block.fullWidth ? 'block' : 'inline-block'};text-align:center;${colors};border:1px solid ${theme.accent};border-radius:${number(theme, 'buttonRadius')}px;padding:${number(theme, 'buttonPadding')}px ${number(theme, 'buttonPadding') * 2}px;text-decoration:none;font-weight:700">${label}</a>`;
      body = url ? button : `<span>${label}</span>`;
      break;
    }
    case 'divider':
      body = `<hr class="nl-divider" style="border:0;border-bottom:1px solid ${themeColor(theme, 'border')};margin:0">`;
      break;
    case 'spacer':
      body = `<div aria-hidden="true" style="height:${block.padding ?? number(theme, 'spacing')}px;font-size:0">&nbsp;</div>`;
      break;
    case 'html':
      body = prose(block.text, 'html');
      break;
    case 'quote':
      body = `<blockquote class="nl-quote" style="border-left:3px solid ${themeColor(theme, 'border')};margin:0;padding-left:16px">${prose(block.text)}${block.attribution ? `<div style="margin-top:8px">— ${text(block.attribution)}</div>` : ''}</blockquote>`;
      break;
    case 'list': {
      const tagName = block.ordered ? 'ol' : 'ul';
      const items = block.text
        .split(/\r?\n/)
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => `<li>${prose(item, 'inline')}</li>`);
      body = `<${tagName} style="margin:0;padding-left:24px">${items.join('')}</${tagName}>`;
      break;
    }
    case 'columns': {
      const entries = block.columns ?? [];
      const columns = entries.map(
        (item) =>
          `<td class="nl-column" width="${Math.floor(100 / entries.length)}%" valign="top" style="padding:0 10px">${image(item.image, '', origin, undefined, number(theme, 'imageRadius'))}${item.heading ? `<h3 class="nl-subheading" style="margin:0;${styleFor(theme, 'subheading')}">${text(item.heading)}</h3>` : ''}${prose(item.text)}</td>`,
      );
      body = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tbody><tr>${columns.join('')}</tr></tbody></table>`;
      break;
    }
  }
  return `<div style="${blockStyle(block)}">${body}</div>`;
}

function mobileRules(
  theme: Theme,
  changes: Partial<Theme> | null | undefined,
  device?: 'desktop' | 'mobile',
): string {
  if (device === 'desktop') return '';

  const mobile = { ...theme, ...changes } as Theme;
  const important = (value: string) =>
    value
      .split(';')
      .filter(Boolean)
      .map((rule) => `${rule}!important`)
      .join(';');
  const presets = (
    ['display', 'heading', 'subheading', 'body', 'eyebrow', 'deck'] as const
  )
    .map((preset) => `.nl-${preset}{${important(styleFor(mobile, preset))}}`)
    .join('');
  const padding = emailPadding(mobile, true, changes);
  const outer = pagePadding(mobile, true, changes);
  const buttonPadding = number(mobile, 'buttonPadding');
  return (
    (device === 'mobile'
      ? '@media screen{'
      : '@media only screen and (max-width:600px){') +
    '.nl-column{display:block!important;width:auto!important;padding:0 0 14px!important}' +
    `.nl-background{background-color:${mobile.paper}!important}.nl-card{max-width:${mobile.width}px!important;background-color:${mobile.surface}!important;color:${mobile.ink}!important;font-family:${fontFor(mobile)}!important;border-radius:${number(mobile, 'radius')}px!important}` +
    `.nl-pad{padding:${padding}px!important}.nl-footer-pad{padding-top:0!important}.nl-block{padding-bottom:${number(mobile, 'spacing')}px!important}.nl-column{color:inherit!important}` +
    `.nl-page-pad{padding:${outer.block}px ${outer.inline}px!important}` +
    `.nl-button{border-color:${mobile.accent}!important;border-radius:${number(mobile, 'buttonRadius')}px!important;padding:${buttonPadding}px ${buttonPadding * 2}px!important}` +
    `.nl-button-filled{background-color:${mobile.accent}!important;color:${buttonText(mobile)}!important}.nl-button-outline{color:${mobile.accent}!important}.nl-link{color:${themeColor(mobile, 'link')}!important}.nl-divider,.nl-quote{border-color:${themeColor(mobile, 'border')}!important}.nl-secondary{color:${themeColor(mobile, 'secondary')}!important}.nl-image{border-radius:${number(mobile, 'imageRadius')}px!important}` +
    `.nl-brand-header{display:${mobile.showHeader ? 'block' : 'none'}!important}.nl-brand-footer{display:${mobile.showFooter ? 'block' : 'none'}!important}` +
    presets +
    '}'
  );
}

export function renderEmail(
  issue: Issue,
  settings: Settings,
  recipient?: Recipient,
  links: Links = {},
  device?: 'desktop' | 'mobile',
): string {
  const theme = themeFor(issue);
  const { content } = issue;
  const primaryDisplay = primaryDisplayId(content);
  const width = theme.width;
  const spacing = number(theme, 'spacing');
  const pad = number(theme, 'padding');
  const outer = pagePadding(theme);
  const label = (raw: string) => authoredText(raw, recipient);
  const preview =
    label(issue.preheader) ||
    label(
      content.deck ||
        content.blocks.find((block) => textPreset(block) === 'deck')?.text ||
        '',
    ) ||
    escapeHtml(renderSubject(issue, recipient));
  const contentSections = content.blocks
    .map(
      (block) =>
        `<div class="nl-block" style="padding-bottom:${spacing}px">${renderBlock(block, theme, recipient, links, false, block.id === primaryDisplay)}</div>`,
    )
    .join('');
  const publication = escapeHtml(settings.publication);
  const logo = image(settings.logo, publication, links.origin, 150);
  const header = `<div class="nl-brand-header" style="display:${theme.showHeader ? 'block' : 'none'};padding-bottom:${spacing}px;font:700 14px Arial,sans-serif;letter-spacing:0.08em">${logo || publication}</div>`;
  const footer = `<span class="nl-brand-footer nl-secondary" style="display:${theme.showFooter ? 'block' : 'none'};margin-bottom:8px;color:${themeColor(theme, 'secondary')}">${label(settings.footer)}</span>`;
  const unsubscribe = escapeHtml(
    safeUrl(links.unsubscribe, links.origin) ?? '#unsubscribe-preview',
  );
  const keep = safeUrl(links.keep, links.origin);
  const emailFont = fontFor(theme);
  const keepButton =
    keep && renderBlock(keepBlock(keep), theme, recipient, links);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(renderSubject(issue, recipient))}</title><style>${mobileRules(theme, issue.mobileTheme, device)}</style></head>
<body class="nl-background" style="margin:0;padding:0;background-color:${theme.paper}">
<div aria-hidden="true" style="display:none!important;font-size:1px;color:transparent;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${preview}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tbody><tr><td class="nl-page-pad" align="center" style="padding:${outer.block}px ${outer.inline}px">
<table class="nl-card" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:${width}px;border-radius:${number(theme, 'radius')}px;background-color:${theme.surface};color:${theme.ink};font-family:${emailFont};${styleFor(theme, 'body')}">
<tbody><tr><td class="nl-pad nl-body" style="padding:${pad}px;${styleFor(theme, 'body')}">
${header}${content.eyebrow ? `<div class="nl-eyebrow" style="margin:0 0 10px;${styleFor(theme, 'eyebrow')}">${label(content.eyebrow)}</div>` : ''}
${content.title ? `<h1 class="nl-display" style="margin:0 0 12px;${styleFor(theme, 'display')}">${label(content.title)}</h1>` : ''}
${content.deck ? `<div class="nl-deck nl-secondary" style="margin:0 0 ${spacing}px;${styleFor(theme, 'deck')};color:${themeColor(theme, 'secondary')}">${label(content.deck)}</div>` : ''}
${contentSections}${keepButton || ''}
</td></tr><tr><td class="nl-pad nl-footer-pad" style="padding:0 ${pad}px ${pad}px;font:13px/1.55 Arial,sans-serif">${footer}
<a class="nl-link" href="${unsubscribe}" style="color:${themeColor(theme, 'link')};text-decoration:underline">Unsubscribe</a>
</td></tr></tbody></table></td></tr></tbody></table></body></html>`;
}
