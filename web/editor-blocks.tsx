import {
  Button as Trigger,
  Dialog,
  DialogTrigger,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
} from 'react-aria-components';
import { NumberField, ColorField } from './editor-fields';
import { Select, Option } from './select';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  ImagePlus,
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
import { useWorkspaceApi } from './api';
import type {
  Block,
  BlockKind,
  Content,
  Issue,
  Settings,
  Theme,
} from '../shared/model';
import {
  Button,
  Feedback,
  Field,
  IconButton,
  Modal,
  Pending,
  useAction,
} from './ui';

export const blockNames: Record<BlockKind, string> = {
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
  const theme = themeFor(issue, mobile);
  const displayId = primaryDisplayId(content);
  const headingField = (field: 'eyebrow' | 'title' | 'deck', text: string) =>
    onChange((latest) => ({ ...latest, [field]: text }), field);
  const update = (id: string, change: (block: Block) => Block, key?: string) =>
    onChange(
      (latest) => ({
        ...latest,
        blocks: latest.blocks.map((item) =>
          item.id === id ? change(item) : item,
        ),
      }),
      key ? id + ':' + key : undefined,
    );
  const replace = (id: string, fields: Partial<Block>, key?: string) =>
    update(id, (block) => ({ ...block, ...fields }), key);
  const select = (block: Block, inline = false) => {
    setSelectedId(block.id);
    setInlineId(inline ? block.id : undefined);
    setDetailsOpen(!inline);
  };
  const insert = (kind: BlockKind, index: number) => {
    const block: Block = { id: crypto.randomUUID(), kind, text: '' };
    if (kind === 'columns')
      block.columns = [
        { heading: '', text: '' },
        { heading: '', text: '' },
      ];
    if (kind === 'heading') block.preset = 'heading';
    if (kind === 'spacer') block.padding = 24;
    onChange((latest) => {
      const items = [...latest.blocks];
      items.splice(index, 0, block);
      return { ...latest, blocks: items };
    });
    select(block, ['text', 'heading', 'quote', 'button'].includes(kind));
    if (kind === 'html') {
      setDetailsOpen(false);
      setConvert(block);
    }
  };
  const move = (id: string, direction: number) =>
    onChange((latest) => {
      const items = [...latest.blocks];
      const index = items.findIndex((block) => block.id === id);
      if (
        index < 0 ||
        index + direction < 0 ||
        index + direction >= items.length
      )
        return latest;
      const [moved] = items.splice(index, 1);
      items.splice(index + direction, 0, moved);
      return { ...latest, blocks: items };
    });
  const remove = (id: string) => {
    onChange((latest) => ({
      ...latest,
      blocks: latest.blocks.filter((item) => item.id !== id),
    }));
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
            ...(typeof theme.pagePadding === 'number'
              ? { padding: outer.block + 'px ' + outer.inline + 'px' }
              : {}),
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
            {(!readOnly || !!content.eyebrow) && (
              <Masthead
                label="Edition label"
                value={content.eyebrow}
                maxLength={300}
                readOnly={readOnly}
                onChange={(value) => headingField('eyebrow', value)}
                style={{
                  ...inlineStyle(styleFor(theme, 'eyebrow')),
                  marginBottom: 10,
                }}
              />
            )}
            {(!readOnly || !!content.title) && (
              <Masthead
                label="Message heading"
                value={content.title}
                maxLength={300}
                readOnly={readOnly}
                onChange={(value) => headingField('title', value)}
                style={{
                  ...inlineStyle(styleFor(theme, 'display')),
                  marginBottom: 12,
                }}
              />
            )}
            {(!readOnly || !!content.deck) && (
              <Masthead
                label="Introduction"
                value={content.deck}
                maxLength={1200}
                readOnly={readOnly}
                onChange={(value) => headingField('deck', value)}
                style={{
                  ...inlineStyle(styleFor(theme, 'deck')),
                  color: themeColor(theme, 'secondary'),
                  marginBottom: themeNumber(theme, 'spacing'),
                }}
              />
            )}
            {content.blocks.map((block, index) => {
              const name = blockNames[block.kind] + ' block ' + (index + 1);
              const inline = block.kind === 'heading' || block.kind === 'text';
              return (
                <div
                  key={block.id}
                  style={{ marginBottom: themeNumber(theme, 'spacing') }}
                >
                  {!readOnly && content.blocks.length < 200 && (
                    <InsertButton
                      label={
                        'Insert block before ' +
                        blockNames[block.kind].toLowerCase() +
                        ' ' +
                        (index + 1)
                      }
                      onInsert={(kind) => insert(kind, index)}
                    />
                  )}
                  <article
                    className="canvas-block"
                    aria-label={name}
                    data-selected={selectedId === block.id}
                    data-editable={!readOnly}
                  >
                    {!readOnly && (
                      <header className="canvas-block-tools">
                        <DialogTrigger
                          isOpen={selectedId === block.id && detailsOpen}
                          onOpenChange={(open) => {
                            setSelectedId(block.id);
                            setDetailsOpen(open);
                          }}
                        >
                          <Trigger
                            aria-label={'Details for ' + name.toLowerCase()}
                          >
                            <SlidersHorizontal size={13} />
                            {blockNames[block.kind]}
                          </Trigger>
                          <Popover
                            placement="bottom end"
                            className="control-popover block-popover"
                          >
                            <Dialog aria-label="Block details">
                              {({ close }) => (
                                <>
                                  <div className="block-popover-title">
                                    <strong>{blockNames[block.kind]}</strong>
                                    <IconButton
                                      label="Close dialog"
                                      onClick={close}
                                    >
                                      <X size={15} />
                                    </IconButton>
                                  </div>
                                  <BlockInspector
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
                                blockNames[block.kind].toLowerCase() +
                                ' to HTML'
                          }
                          onClick={() => setConvert(block)}
                        >
                          <Code2 size={14} />
                        </IconButton>
                        {onAssist && (
                          <IconButton
                            label={'Ask assistant about block ' + (index + 1)}
                            onClick={() => onAssist(block.id)}
                          >
                            <Sparkles size={14} />
                          </IconButton>
                        )}
                        <IconButton
                          label={'Move block ' + (index + 1) + ' up'}
                          disabled={index === 0}
                          onClick={() => move(block.id, -1)}
                        >
                          <ArrowUp size={14} />
                        </IconButton>
                        <IconButton
                          label={'Move block ' + (index + 1) + ' down'}
                          disabled={index + 1 === content.blocks.length}
                          onClick={() => move(block.id, 1)}
                        >
                          <ArrowDown size={14} />
                        </IconButton>
                        <IconButton
                          label={'Remove block ' + (index + 1)}
                          onClick={() => remove(block.id)}
                        >
                          <Trash2 size={14} />
                        </IconButton>
                      </header>
                    )}
                    {!readOnly && block.kind === 'button' ? (
                      <div
                        className="inline-cta"
                        style={{ textAlign: block.align }}
                      >
                        <input
                          aria-label="Button label"
                          maxLength={40000}
                          placeholder="Button label"
                          style={{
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
                onInsert={(kind) => insert(kind, content.blocks.length)}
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
          primaryDisplay={convert.id === displayId}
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
  value,
  style,
  onChange,
  readOnly,
  maxLength,
}: {
  label: string;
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
      onBlur={onDone}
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

function BlockInspector({
  block,
  onChange,
}: {
  block: Block;
  onChange: (fields: Partial<Block>, key?: string) => void;
}) {
  return (
    <div className="stack">
      <BlockFields block={block} readOnly={false} onChange={onChange} />
      <details className="disclosure">
        <summary>Block style</summary>
        <div className="form-grid">
          <ColorField
            label="Block background"
            value={block.background}
            onChange={(background) => onChange({ background }, 'background')}
          />
          <ColorField
            label="Block foreground"
            value={block.foreground}
            onChange={(foreground) => onChange({ foreground }, 'foreground')}
          />
          {block.kind !== 'spacer' && (
            <NumberField
              label="Padding"
              value={block.padding}
              min={0}
              max={100}
              onChange={(padding) => onChange({ padding }, 'padding')}
            />
          )}
          <Select
            label="Alignment"
            value={block.align ?? 'left'}
            onChange={(choice) => onChange({ align: choice as Block['align'] })}
          >
            <Option value="left">Left</Option>
            <Option value="center">Center</Option>
            <Option value="right">Right</Option>
          </Select>
        </div>
      </details>
    </div>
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
function ImageUpload({
  label,
  onUploaded,
}: {
  label: string;
  onUploaded: (url: string) => void;
}) {
  const { api } = useWorkspaceApi();
  const upload = useAction();
  const uploadId = useId();
  const latest = useRef(onUploaded);
  latest.current = onUploaded;
  return (
    <div className="stack">
      <div className="upload-control">
        <label className="button button--secondary" htmlFor={uploadId}>
          <ImagePlus size={16} aria-hidden="true" />
          {label}
        </label>
        <input
          className="sr-only"
          id={uploadId}
          type="file"
          accept="image/*"
          disabled={upload.busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void upload.run(async () => {
              const data = new FormData();
              data.append('file', file);
              const result = await api<{ url: string }>('/api/images', {
                method: 'POST',
                body: data,
              });
              latest.current(result.url);
            }, 'Image uploaded.');
          }}
        />
      </div>
      {upload.busy && <Pending label="Uploading image…" />}
      <Feedback error={upload.error} note={upload.note} />
    </div>
  );
}

function BlockFields({
  block,
  onChange,
  readOnly,
}: {
  block: Block;
  onChange: (fields: Partial<Block>, key?: string) => void;
  readOnly: boolean;
}) {
  const columns = block.columns ?? [
    { heading: '', text: '' },
    { heading: '', text: '' },
  ];
  const latestColumns = useRef(columns);
  latestColumns.current = columns;
  if (block.kind === 'divider') return <hr />;
  if (block.kind === 'spacer')
    return (
      <NumberField
        label="Height"
        value={block.padding ?? 24}
        min={0}
        max={100}
        readOnly={readOnly}
        onChange={(padding) => onChange({ padding }, 'height')}
      />
    );
  if (block.kind === 'heading' || block.kind === 'text')
    return (
      <div className="stack">
        <Select
          label="Text preset"
          value={
            block.preset || (block.kind === 'heading' ? 'heading' : 'body')
          }
          disabled={readOnly}
          onChange={(choice) => onChange({ preset: choice as Block['preset'] })}
        >
          <Option value="display">Display</Option>
          <Option value="heading">Heading</Option>
          <Option value="subheading">Subheading</Option>
          <Option value="body">Body</Option>
          <Option value="eyebrow">Eyebrow</Option>
          <Option value="deck">Deck</Option>
        </Select>
      </div>
    );
  if (block.kind === 'html') return null;
  if (block.kind === 'button')
    return (
      <div className="stack">
        <div className="row-actions">
          <label className="check">
            <input
              type="checkbox"
              role="switch"
              checked={!!block.outline}
              disabled={readOnly}
              onChange={(event) => onChange({ outline: event.target.checked })}
            />
            Outline
          </label>
          <label className="check">
            <input
              type="checkbox"
              role="switch"
              checked={!!block.fullWidth}
              disabled={readOnly}
              onChange={(event) =>
                onChange({ fullWidth: event.target.checked })
              }
            />
            Full width
          </label>
        </div>
      </div>
    );
  if (block.kind === 'image')
    return (
      <div className="stack">
        <div className="form-grid">
          <Field label="Image URL">
            <input
              value={block.url ?? ''}
              readOnly={readOnly}
              onChange={(event) => onChange({ url: event.target.value }, 'url')}
            />
          </Field>
          <Field label="Link destination">
            <input
              value={block.href ?? ''}
              readOnly={readOnly}
              onChange={(event) =>
                onChange({ href: event.target.value }, 'href')
              }
            />
          </Field>
          <Field label="Alt text">
            <input
              value={block.alt ?? ''}
              readOnly={readOnly}
              onChange={(event) => onChange({ alt: event.target.value }, 'alt')}
            />
          </Field>
          <Field label="Caption">
            <input
              value={block.text}
              readOnly={readOnly}
              onChange={(event) =>
                onChange({ text: event.target.value }, 'text')
              }
            />
          </Field>
          <NumberField
            label="Image width (%)"
            value={block.width ?? 100}
            min={10}
            max={100}
            readOnly={readOnly}
            onChange={(width) => onChange({ width }, 'width')}
          />
        </div>
        {!readOnly && (
          <ImageUpload
            label="Upload image"
            onUploaded={(url) => onChange({ url })}
          />
        )}
      </div>
    );
  if (block.kind === 'list') {
    const items = block.text.split('\n');
    return (
      <div className="stack">
        <label className="check">
          <input
            type="checkbox"
            role="switch"
            checked={!!block.ordered}
            disabled={readOnly}
            onChange={(event) => onChange({ ordered: event.target.checked })}
          />
          Numbered list
        </label>
        {items.map((item, index) => (
          <div className="row-actions list-field" key={index}>
            <Field label={'List item ' + (index + 1)}>
              <input
                value={item}
                readOnly={readOnly}
                onChange={(event) => {
                  items[index] = event.target.value;
                  onChange({ text: items.join('\n') }, 'item-' + index);
                }}
              />
            </Field>
            {!readOnly && (
              <IconButton
                label={'Remove list item ' + (index + 1)}
                onClick={() =>
                  onChange({
                    text: items
                      .filter((_, position) => position !== index)
                      .join('\n'),
                  })
                }
              >
                <Trash2 size={16} />
              </IconButton>
            )}
          </div>
        ))}
        {!readOnly && (
          <Button onClick={() => onChange({ text: [...items, ''].join('\n') })}>
            <Plus size={15} aria-hidden="true" />
            Add list item
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="form-grid column-fields">
      {columns.map((column, index) => {
        const update = (key: 'heading' | 'text' | 'image', value: string) => {
          const next = latestColumns.current.map((item, position) =>
            index === position ? { ...item, [key]: value } : item,
          );
          latestColumns.current = next;
          onChange({ columns: next }, 'column-' + index + '-' + key);
        };
        return (
          <fieldset key={index}>
            <legend>Column {index + 1}</legend>
            <div className="stack">
              <Field label="Heading">
                <input
                  value={column.heading}
                  readOnly={readOnly}
                  onChange={(event) => update('heading', event.target.value)}
                />
              </Field>
              <Field label="Markdown">
                <textarea
                  rows={4}
                  value={column.text}
                  readOnly={readOnly}
                  onChange={(event) => update('text', event.target.value)}
                />
              </Field>
              <Field label="Image URL">
                <input
                  value={column.image ?? ''}
                  readOnly={readOnly}
                  onChange={(event) => update('image', event.target.value)}
                />
              </Field>
              {!readOnly && (
                <ImageUpload
                  label={'Upload image for column ' + (index + 1)}
                  onUploaded={(url) => update('image', url)}
                />
              )}
            </div>
          </fieldset>
        );
      })}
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
