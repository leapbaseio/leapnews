import {
  Button as Trigger,
  Dialog,
  DialogTrigger,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
} from 'react-aria-components';
import { BlockInspector } from './editor-block-details';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  blockStyle,
  buttonText,
  emailPadding,
  keepBlock,
  pagePadding,
  previewKeepLink,
  primaryDisplayId,
  renderBlock,
  safeUrl,
  styleFor,
  themeColor,
  themeFor,
  themeNumber,
} from '../shared/email';
import { textPreset } from '../shared/email-design';
import type {
  Block,
  BlockKind,
  Content,
  Issue,
  Settings,
  Theme,
} from '../shared/model';
import { Button, Feedback, Field, IconButton, Modal } from './ui';

const blockNames: Record<BlockKind, string> = {
  heading: 'Heading',
  text: 'Markdown text',
  image: 'Image',
  button: 'Button',
  list: 'List',
  quote: 'Quote',
  divider: 'Divider',
  spacer: 'Space',
  columns: 'Columns',
  html: 'Custom HTML',
};

type BlocksProps = {
  issue: Issue;
  settings?: Settings;
  readOnly: boolean;
  mobile: boolean;
  onChange: (value: (latest: Content) => Content, key?: string) => void;
  onAssist?: (id: string) => void;
};

const inlineStyle = (style: string): CSSProperties =>
  Object.fromEntries(
    style
      .split(';')
      .filter(Boolean)
      .map((rule) => {
        const index = rule.indexOf(':');
        return [
          rule
            .slice(0, index)
            .replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
          rule.slice(index + 1),
        ];
      }),
  );
function preserveInlinePointer(event: PointerEvent<HTMLButtonElement>) {
  if (
    event.button === 0 &&
    document.activeElement?.classList.contains('canvas-copy')
  )
    event.preventDefault();
}

const mastheadFields = [
  { key: 'eyebrow', label: 'Edition label', preset: 'eyebrow' },
  { key: 'title', label: 'Message heading', preset: 'display' },
  { key: 'deck', label: 'Introduction', preset: 'deck' },
] as const;
type MastheadField = (typeof mastheadFields)[number];
const presets = [
  'body',
  'heading',
  'subheading',
  'display',
  'eyebrow',
  'deck',
] as const;

export function Blocks({
  issue,
  settings,
  readOnly,
  mobile,
  onChange,
  onAssist,
}: BlocksProps) {
  const { content } = issue;
  const [convert, setConvert] = useState<Block>();
  const [selectedId, setSelectedId] = useState<string>();
  const [inlineId, setInlineId] = useState<string>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [focusedField, setFocusedField] = useState<MastheadField['key']>();
  const theme = themeFor(issue, mobile);
  const displayId = primaryDisplayId(content);
  // Older issues store their opening lines separately. Preserve their representation for
  // ordinary typing and promote them to movable blocks only on a structural edit.
  const [mastheadIds] = useState(() =>
    Object.fromEntries(mastheadFields.map((f) => [f.key, crypto.randomUUID()])),
  );
  const masthead = (value: Content, keepEmpty?: MastheadField['key']) =>
    mastheadFields
      .filter((f) => value[f.key] || f.key === keepEmpty)
      .map((field) => ({
        field,
        block: {
          id: mastheadIds[field.key],
          kind: 'heading',
          preset: field.preset,
          text: value[field.key],
        } as Block,
      }));
  const promote = (value: Content): Content => ({
    eyebrow: '',
    title: '',
    deck: '',
    blocks: [...masthead(value).map((entry) => entry.block), ...value.blocks],
  });
  const opening = masthead(
    content,
    focusedField ??
      (!readOnly && !content.blocks.length && !content.eyebrow && !content.deck
        ? 'title'
        : undefined),
  );
  const rows: { field?: MastheadField; block: Block }[] = [
    ...opening,
    ...content.blocks.map((block) => ({ block })),
  ];
  const canPromote = rows.length <= 200;
  const update = (id: string, change: (block: Block) => Block, key?: string) =>
    onChange(
      (latest) => {
        const value = masthead(latest).some((entry) => entry.block.id === id)
          ? promote(latest)
          : latest;
        return {
          ...value,
          blocks: value.blocks.map((item) =>
            item.id === id ? change(item) : item,
          ),
        };
      },
      key ? id + ':' + key : undefined,
    );
  const replace = (id: string, fields: Partial<Block>, key?: string) =>
    update(id, (block) => ({ ...block, ...fields }), key);
  const select = (block: Block, inline = false) => {
    setSelectedId(block.id);
    setInlineId(inline ? block.id : undefined);
    setDetailsOpen(!inline);
  };
  const insert = (kind: BlockKind, before?: string) => {
    const block: Block = { id: crypto.randomUUID(), kind, text: '' };
    if (kind === 'columns')
      block.columns = [
        { heading: '', text: '' },
        { heading: '', text: '' },
      ];
    if (kind === 'heading') block.preset = 'heading';
    if (kind === 'spacer') block.padding = 24;
    onChange((latest) => {
      const value = masthead(latest).some((entry) => entry.block.id === before)
        ? promote(latest)
        : latest;
      const items = [...value.blocks];
      const index = items.findIndex((item) => item.id === before);
      items.splice(index === -1 ? items.length : index, 0, block);
      return { ...value, blocks: items };
    });
    select(block, ['text', 'heading', 'quote', 'button'].includes(kind));
    if (kind === 'html') {
      setDetailsOpen(false);
      setConvert(block);
    }
  };
  const move = (id: string, direction: number) =>
    onChange((latest) => {
      const opening = masthead(latest);
      const needsPromotion =
        opening.some((entry) => entry.block.id === id) ||
        (direction < 0 && latest.blocks[0]?.id === id && opening.length > 0);
      const value = needsPromotion ? promote(latest) : latest;
      const items = [...value.blocks];
      const index = items.findIndex((block) => block.id === id);
      if (
        index < 0 ||
        index + direction < 0 ||
        index + direction >= items.length
      )
        return latest;
      const [moved] = items.splice(index, 1);
      items.splice(index + direction, 0, moved);
      return { ...value, blocks: items };
    });
  const remove = (id: string) => {
    onChange((latest) => {
      const field = masthead(latest).find(
        (entry) => entry.block.id === id,
      )?.field;
      return field
        ? { ...latest, [field.key]: '' }
        : { ...latest, blocks: latest.blocks.filter((item) => item.id !== id) };
    });
    setInlineId(undefined);
    setSelectedId(undefined);
    setDetailsOpen(false);
  };
  const publication = settings?.publication || 'LeapNews';
  const logo = safeUrl(settings?.logo, undefined, true);
  const outer = pagePadding(theme, mobile, issue.mobileTheme);
  return (
    <>
      <section className="canvas-workspace" aria-label="Message canvas">
        <div
          className="canvas-stage"
          data-mobile={mobile}
          style={{
            background: theme.paper,
            padding: outer.block + 'px ' + outer.inline + 'px',
          }}
        >
          <div
            className="canvas-email"
            style={{
              ...inlineStyle(styleFor(theme, 'body')),
              maxWidth: theme.width,
              padding: emailPadding(theme, mobile, issue.mobileTheme),
              backgroundColor: theme.surface,
              color: theme.ink,
              borderRadius: themeNumber(theme, 'radius'),
            }}
          >
            {theme.showHeader && (
              <div
                className="canvas-publication"
                style={{ marginBottom: themeNumber(theme, 'spacing') }}
              >
                {logo ? <img src={logo} alt={publication} /> : publication}
              </div>
            )}
            {rows.map(({ block, field }, position) => {
              const index = position - opening.length;
              const name =
                field?.label ??
                blockNames[block.kind] + ' block ' + (index + 1);
              const target =
                field?.label.toLowerCase() ?? 'block ' + (index + 1);
              const inline = block.kind === 'heading' || block.kind === 'text';
              return (
                <div
                  key={block.id}
                  style={{
                    marginBottom:
                      field?.key === 'eyebrow'
                        ? 10
                        : field?.key === 'title'
                          ? 12
                          : themeNumber(theme, 'spacing'),
                  }}
                >
                  {!readOnly &&
                    (field ? rows.length : content.blocks.length) < 200 && (
                      <InsertButton
                        label={
                          'Insert block before ' +
                          (field?.label.toLowerCase() ??
                            blockNames[block.kind].toLowerCase() +
                              ' ' +
                              (index + 1))
                        }
                        onInsert={(kind) => insert(kind, block.id)}
                      />
                    )}
                  <article
                    className="canvas-block"
                    aria-label={name}
                    data-selected={selectedId === block.id}
                    data-editable={!readOnly}
                  >
                    {!readOnly && (!field || block.text) && (
                      <header className="canvas-block-tools">
                        {inline && (
                          <MenuTrigger>
                            <Trigger
                              isDisabled={!!field && !canPromote}
                              aria-label={
                                'Text preset for ' + name.toLowerCase()
                              }
                            >
                              {textPreset(block).replace(/^./, (letter) =>
                                letter.toUpperCase(),
                              )}
                            </Trigger>
                            <Popover
                              placement="bottom start"
                              className="control-popover insert-menu"
                            >
                              <Menu
                                selectionMode="single"
                                selectedKeys={[textPreset(block)]}
                                onAction={(id) => {
                                  setInlineId(undefined);
                                  setSelectedId(block.id);
                                  replace(block.id, {
                                    preset: id as Block['preset'],
                                  });
                                }}
                              >
                                {presets.map((preset) => (
                                  <MenuItem id={preset} key={preset}>
                                    {preset.charAt(0).toUpperCase() +
                                      preset.slice(1)}
                                  </MenuItem>
                                ))}
                              </Menu>
                            </Popover>
                          </MenuTrigger>
                        )}
                        <DialogTrigger
                          isOpen={selectedId === block.id && detailsOpen}
                          onOpenChange={(open) => {
                            setSelectedId(block.id);
                            setDetailsOpen(open);
                            if (open) setInlineId(undefined);
                          }}
                        >
                          <Trigger
                            isDisabled={!!field && !canPromote}
                            aria-label={'Details for ' + name.toLowerCase()}
                          >
                            <SlidersHorizontal size={13} />
                            {!inline && blockNames[block.kind]}
                          </Trigger>
                          <Popover
                            placement="bottom end"
                            className="control-popover block-popover"
                          >
                            <Dialog aria-label="Block details">
                              {({ close }) => (
                                <>
                                  <div className="block-popover-title">
                                    <strong>
                                      {inline
                                        ? 'Block style'
                                        : blockNames[block.kind]}
                                    </strong>
                                    <IconButton
                                      label="Close dialog"
                                      onClick={close}
                                    >
                                      <X size={15} />
                                    </IconButton>
                                  </div>
                                  <BlockInspector
                                    theme={theme}
                                    block={block}
                                    onChange={(fields, key) =>
                                      replace(block.id, fields, key)
                                    }
                                  />
                                </>
                              )}
                            </Dialog>
                          </Popover>
                        </DialogTrigger>
                        <IconButton
                          label={
                            block.kind === 'html'
                              ? 'Edit HTML'
                              : 'Convert ' +
                                (field?.label.toLowerCase() ??
                                  blockNames[block.kind].toLowerCase()) +
                                ' to HTML'
                          }
                          disabled={!!field && !canPromote}
                          onClick={() => setConvert(block)}
                        >
                          <Code2 size={14} />
                        </IconButton>
                        {onAssist && (
                          <IconButton
                            disabled={!!field && !canPromote}
                            label={'Ask assistant about ' + target}
                            onClick={() => {
                              if (field) onChange(promote);
                              onAssist(block.id);
                            }}
                          >
                            <Sparkles size={14} />
                          </IconButton>
                        )}
                        <IconButton
                          label={'Move ' + target + ' up'}
                          disabled={
                            position === 0 ||
                            (!canPromote &&
                              (field !== undefined || index === 0))
                          }
                          onClick={() => move(block.id, -1)}
                        >
                          <ArrowUp size={14} />
                        </IconButton>
                        <IconButton
                          label={'Move ' + target + ' down'}
                          disabled={
                            position + 1 === rows.length ||
                            (!!field && !canPromote)
                          }
                          onClick={() => move(block.id, 1)}
                        >
                          <ArrowDown size={14} />
                        </IconButton>
                        <IconButton
                          label={'Remove ' + target}
                          onClick={() => remove(block.id)}
                        >
                          <Trash2 size={14} />
                        </IconButton>
                      </header>
                    )}
                    {field ? (
                      <Masthead
                        label={field.label}
                        onFocus={() => setFocusedField(field.key)}
                        onBlur={() => setFocusedField(undefined)}
                        value={block.text}
                        maxLength={field.key === 'deck' ? 1200 : 300}
                        readOnly={readOnly}
                        style={{
                          ...inlineStyle(styleFor(theme, field.preset)),
                          color:
                            field.key === 'deck'
                              ? themeColor(theme, 'secondary')
                              : undefined,
                        }}
                        onChange={(value) =>
                          onChange(
                            (latest) => ({ ...latest, [field.key]: value }),
                            field.key,
                          )
                        }
                      />
                    ) : !readOnly && block.kind === 'image' ? (
                      <div style={inlineStyle(blockStyle(block))}>
                        <div className="editable-image">
                          <CanvasMarkup
                            html={renderBlock(
                              {
                                ...block,
                                padding: 0,
                                background: undefined,
                                foreground: undefined,
                                text: '',
                              },
                              theme,
                              undefined,
                              {},
                              true,
                            )}
                          />
                          <Button
                            className="change-image"
                            aria-label={
                              'Change image for ' + name.toLowerCase()
                            }
                            onClick={() => select(block)}
                          >
                            Change image
                          </Button>
                        </div>
                        <input
                          className="inline-caption"
                          aria-label="Image caption"
                          placeholder="Caption (optional)"
                          value={block.text}
                          onChange={(e) =>
                            replace(block.id, { text: e.target.value }, 'text')
                          }
                        />
                      </div>
                    ) : !readOnly && block.kind === 'button' ? (
                      <div
                        className="inline-cta"
                        style={inlineStyle(blockStyle(block))}
                      >
                        <input
                          aria-label="Button label"
                          maxLength={40000}
                          placeholder="Button label"
                          style={{
                            padding:
                              themeNumber(theme, 'buttonPadding') +
                              'px ' +
                              2 * themeNumber(theme, 'buttonPadding') +
                              'px',
                            background: block.outline
                              ? 'transparent'
                              : theme.accent,
                            borderColor: theme.accent,
                            color: block.outline
                              ? theme.accent
                              : buttonText(theme),
                            borderRadius: themeNumber(theme, 'buttonRadius'),
                            width: block.fullWidth ? '100%' : undefined,
                          }}
                          value={block.text}
                          onChange={(e) =>
                            replace(block.id, { text: e.target.value }, 'text')
                          }
                        />
                        <input
                          aria-label="Button URL"
                          placeholder="https://example.com"
                          value={block.url ?? ''}
                          onChange={(e) =>
                            replace(block.id, { url: e.target.value }, 'url')
                          }
                        />
                      </div>
                    ) : !readOnly &&
                      block.kind === 'quote' &&
                      inlineId === block.id ? (
                      <div
                        className="inline-quote"
                        style={inlineStyle(blockStyle(block))}
                      >
                        <textarea
                          autoFocus
                          aria-label="Quote"
                          rows={1}
                          placeholder="Quote"
                          value={block.text}
                          onChange={(e) =>
                            replace(block.id, { text: e.target.value }, 'text')
                          }
                        />
                        <input
                          aria-label="Attribution"
                          placeholder="Attribution"
                          value={block.attribution ?? ''}
                          onChange={(e) =>
                            replace(
                              block.id,
                              { attribution: e.target.value },
                              'attribution',
                            )
                          }
                        />
                      </div>
                    ) : inline && inlineId === block.id && !readOnly ? (
                      <div style={inlineStyle(blockStyle(block))}>
                        <InlineCopy
                          block={block}
                          theme={theme}
                          onChange={(text) =>
                            replace(block.id, { text }, 'text')
                          }
                          onDone={() => setInlineId(undefined)}
                        />
                      </div>
                    ) : (
                      <>
                        <CanvasMarkup
                          html={renderBlock(block, theme, undefined, {}, true)}
                        />
                        {!readOnly && inline && !block.text && (
                          <span className="canvas-placeholder">
                            Write{' '}
                            {block.kind === 'heading'
                              ? 'a heading'
                              : 'in Markdown'}
                          </span>
                        )}
                        {!readOnly &&
                          !inline &&
                          !block.text &&
                          !block.url &&
                          !['divider', 'spacer', 'columns'].includes(
                            block.kind,
                          ) && (
                            <span className="canvas-placeholder">
                              {blockNames[block.kind]}
                            </span>
                          )}
                        {!readOnly && (
                          <button
                            type="button"
                            aria-label={'Edit ' + name.toLowerCase()}
                            className="canvas-block-target"
                            onPointerDown={preserveInlinePointer}
                            onClick={(event) => {
                              event.currentTarget.focus({
                                preventScroll: true,
                              });
                              if (block.kind === 'html') setConvert(block);
                              else
                                select(block, inline || block.kind === 'quote');
                            }}
                          />
                        )}
                      </>
                    )}
                  </article>
                </div>
              );
            })}
            {!readOnly && content.blocks.length < 200 && (
              <InsertButton
                label="Append a block"
                onInsert={(kind) => insert(kind)}
              />
            )}
            {!!issue.inactivityDays && (
              <div
                className="canvas-keep"
                title="Delivered with each reader’s own link"
              >
                <CanvasMarkup
                  html={renderBlock(keepBlock(previewKeepLink), theme)}
                />
              </div>
            )}
            <footer
              className="canvas-footer"
              style={{ color: themeColor(theme, 'secondary') }}
            >
              {!!theme.showFooter && !!settings?.footer && (
                <p>{settings.footer}</p>
              )}
              <span
                style={{
                  color: themeColor(theme, 'link'),
                  textDecoration: 'underline',
                }}
              >
                Unsubscribe
              </span>
            </footer>
          </div>
        </div>
      </section>
      {convert && (
        <Convert
          block={convert}
          theme={theme}
          primaryDisplay={
            convert.id === displayId || convert.id === mastheadIds.title
          }
          mobile={mobile}
          onClose={() => setConvert(undefined)}
          onSave={(text) => {
            if (convert.kind === 'html') replace(convert.id, { text }, 'html');
            else
              update(convert.id, () => ({
                id: convert.id,
                kind: 'html',
                text,
              }));
            setConvert(undefined);
          }}
        />
      )}
    </>
  );
}

function Masthead({
  label,
  onFocus,
  onBlur,
  value,
  style,
  onChange,
  readOnly,
  maxLength,
}: {
  label: string;
  onFocus: () => void;
  onBlur: () => void;
  value: string;
  style: CSSProperties;
  onChange: (value: string) => void;
  readOnly: boolean;
  maxLength: number;
}) {
  if (readOnly)
    return label === 'Message heading' ? (
      <h2 style={style}>{value}</h2>
    ) : (
      <p style={style}>{value}</p>
    );
  return (
    <textarea
      className="canvas-masthead"
      onFocus={onFocus}
      onBlur={onBlur}
      aria-label={label}
      value={value}
      placeholder={label}
      maxLength={maxLength}
      rows={1}
      style={style}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function InlineCopy({
  block,
  theme,
  onChange,
  onDone,
}: {
  block: Block;
  theme: Theme;
  onChange: (text: string) => void;
  onDone: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const field = ref.current;
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(field.value.length, field.value.length);
  }, []);
  return (
    <textarea
      ref={ref}
      className="canvas-copy"
      aria-label={block.kind === 'heading' ? 'Heading text' : 'Markdown'}
      value={block.text}
      rows={1}
      maxLength={40000}
      style={inlineStyle(styleFor(theme, textPreset(block)))}
      onChange={(event) => onChange(event.target.value)}
      onBlur={(event) => {
        // Keep the block's height stable until the toolbar receives its click.
        if (!event.relatedTarget?.closest('.canvas-block-tools')) onDone();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function CanvasMarkup({ html }: { html: string }) {
  // Links in the authoring canvas show their styling without opening destinations.
  const staticHtml = html.replace(/(<a\b[^>]*?)\s+href="[^"]*"/gi, '$1');
  return (
    <div
      className="canvas-markup"
      dangerouslySetInnerHTML={{ __html: staticHtml }}
    />
  );
}

function InsertButton({
  label,
  onInsert,
}: {
  label: string;
  onInsert: (kind: BlockKind) => void;
}) {
  return (
    <div className="canvas-insert">
      <MenuTrigger>
        <Trigger className="button" aria-label={label}>
          <Plus size={16} />
        </Trigger>
        <Popover placement="bottom" className="control-popover insert-menu">
          <Menu
            aria-label="Add a block"
            onAction={(id) => onInsert(id as BlockKind)}
          >
            {Object.entries(blockNames).map(([kind, title]) => (
              <MenuItem key={kind} id={kind}>
                {title}
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      </MenuTrigger>
    </div>
  );
}
function Convert({
  block,
  theme,
  primaryDisplay,
  mobile,
  onClose,
  onSave,
}: {
  block: Block;
  theme: Theme;
  primaryDisplay: boolean;
  mobile: boolean;
  onClose: () => void;
  onSave: (value: string) => void;
}) {
  const editing = block.kind === 'html';
  const [value, setValue] = useState(() =>
    editing
      ? block.text
      : renderBlock(block, theme, undefined, {}, true, primaryDisplay),
  );
  const htmlBlock: Block = editing
    ? { ...block, text: value }
    : { id: block.id, kind: 'html', text: value };
  const html = renderBlock(htmlBlock, theme, undefined, {}, true);
  return (
    <Modal
      title={editing ? 'Edit block HTML' : 'Convert block to HTML'}
      onClose={onClose}
      wide
    >
      <div className="stack">
        {!editing && (
          <p className="muted">
            The generated HTML uses the current {mobile ? 'mobile' : 'desktop'}{' '}
            styling.
          </p>
        )}
        <div className="html-workspace">
          <Field label="Editable HTML">
            <textarea
              className="code-input"
              value={value}
              rows={12}
              maxLength={40000}
              onChange={(event) => setValue(event.target.value)}
            />
          </Field>
          <section className="stack" aria-label="Live HTML preview">
            <h3>Live preview</h3>
            <div
              className="canvas-stage"
              data-mobile={mobile}
              style={{ backgroundColor: theme.paper }}
            >
              <div
                className="canvas-email"
                style={{
                  ...inlineStyle(styleFor(theme, 'body')),
                  maxWidth: theme.width,
                  backgroundColor: theme.surface,
                  color: theme.ink,
                  padding: 15,
                }}
              >
                <CanvasMarkup html={html} />
              </div>
            </div>
          </section>
        </div>
        {value.length > 40000 && (
          <Feedback error="Reduce the HTML to 40,000 characters to save this block." />
        )}
        <div className="actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={value.length > 40000}
            onClick={() => onSave(value)}
          >
            Save HTML
          </Button>
        </div>
      </div>
    </Modal>
  );
}
