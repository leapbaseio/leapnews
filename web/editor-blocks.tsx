import { useId, useState } from 'react';
import { ArrowDown, ArrowUp, Code2, ImagePlus, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { Block, BlockKind, Content, Issue } from '../shared/model';
import { request } from './api';
import { Button, Feedback, Field, IconButton, Modal, Pending, useAction } from './ui';

export const blockNames: Record<BlockKind, string> = {
  heading: 'Heading', text: 'Markdown text', image: 'Image', button: 'Button', list: 'List', quote: 'Quote', divider: 'Divider', spacer: 'Space', columns: 'Columns', html: 'Custom HTML',
};

export function Blocks({ issue, readOnly, onChange, onAssist }: { issue: Issue; readOnly: boolean; onChange: (value: Content | ((latest: Content) => Content), key?: string) => void; onAssist: (id: string) => void }) {
  const { content } = issue;
  const [insertAt, setInsertAt] = useState<number>();
  const [convert, setConvert] = useState<Block>();
  const [expandedStyle, setExpandedStyle] = useState<string>();
  const headingField = (field: 'eyebrow' | 'title' | 'deck', text: string) => onChange({ ...content, [field]: text }, field);
  const replace = (id: string, fields: Partial<Block>, key?: string) => onChange((latest) => ({
    ...latest, blocks: latest.blocks.map((item) => item.id === id ? { ...item, ...fields } : item),
  }), key ? id + ':' + key : undefined);
  const insert = (kind: BlockKind) => {
    const block: Block = { id: crypto.randomUUID(), kind, text: '' };
    if (kind === 'columns') block.columns = [{ heading: '', text: '' }, { heading: '', text: '' }];
    if (kind === 'heading') block.preset = 'heading';
    if (kind === 'spacer') block.padding = 24;
    const items = [...content.blocks];
    items.splice(insertAt ?? items.length, 0, block);
    onChange({ ...content, blocks: items });
    setInsertAt(undefined);
  };
  const move = (index: number, direction: number) => {
    const items = [...content.blocks];
    const [moved] = items.splice(index, 1);
    items.splice(index + direction, 0, moved);
    onChange({ ...content, blocks: items });
  };
  return <div className="writing-sheet">
    <div className="writing-title">
      <Field label="Eyebrow"><input type="text" placeholder="Section or edition" value={content.eyebrow} readOnly={readOnly} onChange={(event) => headingField('eyebrow', event.target.value)} /></Field>
      <Field label="Display heading"><input className="title-input" type="text" placeholder="Give this issue a title" value={content.title} readOnly={readOnly} onChange={(event) => headingField('title', event.target.value)} /></Field>
      <Field label="Deck"><textarea rows={2} placeholder="A short introduction" value={content.deck} readOnly={readOnly} onChange={(event) => headingField('deck', event.target.value)} /></Field>
    </div>
    {content.blocks.map((block, index) => <div key={block.id}>
      {!readOnly && <InsertButton label={'Insert block before ' + blockNames[block.kind].toLowerCase() + ' ' + (index + 1)} onClick={() => setInsertAt(index)} />}
      <article className="writing-block" aria-label={blockNames[block.kind] + ' block ' + (index + 1)}>
        <header><h3>{blockNames[block.kind]}</h3>{!readOnly && <div className="row-actions">
          {block.kind !== 'html' && <IconButton label={'Convert ' + blockNames[block.kind].toLowerCase() + ' to HTML'} onClick={() => setConvert(block)}><Code2 size={16} /></IconButton>}
          <IconButton label={'Ask assistant about block ' + (index + 1)} onClick={() => onAssist(block.id)}><Sparkles size={16} /></IconButton>
          <IconButton label={'Move block ' + (index + 1) + ' up'} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></IconButton>
          <IconButton label={'Move block ' + (index + 1) + ' down'} disabled={index + 1 === content.blocks.length} onClick={() => move(index, 1)}><ArrowDown size={16} /></IconButton>
          <IconButton label={'Remove block ' + (index + 1)} onClick={() => onChange({ ...content, blocks: content.blocks.filter((item) => item.id !== block.id) })}><Trash2 size={16} /></IconButton>
        </div>}</header>
        <BlockFields block={block} readOnly={readOnly} onChange={(fields, key) => replace(block.id, fields, key)} />
        {!readOnly && <div className="block-style">
          <Button variant="quiet" aria-expanded={expandedStyle === block.id} onClick={() => setExpandedStyle(expandedStyle === block.id ? undefined : block.id)}>Block style</Button>
          {expandedStyle === block.id && <div className="form-grid">
            <ColorField label="Block background" value={block.background} onChange={(background) => replace(block.id, { background }, 'background')} />
            <ColorField label="Block foreground" value={(block as Block & { foreground?: string }).foreground} onChange={(foreground) => replace(block.id, { foreground } as Partial<Block>, 'foreground')} />
            {block.kind !== 'spacer' && <NumberField label="Padding" value={block.padding} min={0} max={100} onChange={(padding) => replace(block.id, { padding }, 'padding')} />}
            <Field label="Alignment"><select value={block.align ?? 'left'} onChange={(event) => replace(block.id, { align: event.target.value as Block['align'] })}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></Field>
          </div>}
        </div>}
      </article>
    </div>)}
    {!readOnly && <InsertButton label="Add block" onClick={() => setInsertAt(content.blocks.length)} />}
    {insertAt !== undefined && <Modal title="Add a block" onClose={() => setInsertAt(undefined)}><div className="block-picker">{Object.entries(blockNames).map(([kind, title]) => <Button key={kind} onClick={() => insert(kind as BlockKind)}><Plus size={15} aria-hidden="true" />{title}</Button>)}</div></Modal>}
    {convert && <Convert issue={issue} block={convert} onClose={() => setConvert(undefined)} onSave={(text) => { replace(convert.id, { kind: 'html', text }); setConvert(undefined); }} />}
  </div>;
}

function InsertButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <div className="insert"><span /><Button variant="quiet" aria-label={label} onClick={onClick}><Plus size={16} aria-hidden="true" />Add block</Button><span /></div>;
}

export function NumberField({ label, value, min, max, step = 1, onChange, readOnly = false }: { label: string; value?: number; min: number; max: number; step?: number; onChange: (value: number | undefined) => void; readOnly?: boolean }) {
  const [editing, setEditing] = useState<string>();
  const reset = () => setEditing(undefined);
  const valid = (input: string) => input !== '' && Number.isFinite(Number(input)) && Number(input) >= min && Number(input) <= max;
  return <Field label={label} hint={editing !== undefined && editing !== '' && !valid(editing) ? 'Enter a value between ' + min + ' and ' + max + '.' : undefined}>
    <input type="number" value={editing ?? value ?? ''} readOnly={readOnly} min={min} max={max} step={step} onBlur={() => { if (editing === '') onChange(undefined); reset(); }} onChange={(event) => {
      const input = event.target.value;
      setEditing(input);
      if (valid(input)) onChange(Number(input));
    }} />
  </Field>;
}

export function ColorField({ label, value, onChange, required = false }: { label: string; value?: string; onChange: (value: string | undefined) => void; required?: boolean }) {
  const [editing, setEditing] = useState<string>();
  const valid = (input: string) => /^#[\da-f]{6}$/i.test(input);
  return <Field label={label} hint={editing && !valid(editing) ? 'Use a six-digit hex color, such as #26211d.' : undefined}>
    <input className="color-text" type="text" value={editing ?? value ?? ''} placeholder={required ? '#26211d' : 'Inherit'} onBlur={() => setEditing(undefined)} onChange={(event) => {
      const input = event.target.value;
      setEditing(input);
      if (valid(input) || (!required && !input)) onChange(input || undefined);
    }} />
  </Field>;
}

function BlockFields({ block, onChange, readOnly }: { block: Block; onChange: (fields: Partial<Block>, key?: string) => void; readOnly: boolean }) {
  const upload = useAction();
  const uploadId = useId();
  const text = (label: string, rows = 3) => <Field label={label}><textarea value={block.text} rows={rows} readOnly={readOnly} onChange={(event) => onChange({ text: event.target.value }, 'text')} /></Field>;
  if (block.kind === 'divider') return <hr />;
  if (block.kind === 'spacer') return <NumberField label="Height" value={block.padding ?? 24} min={0} max={100} readOnly={readOnly} onChange={(padding) => onChange({ padding }, 'height')} />;
  if (block.kind === 'heading' || block.kind === 'text') return <div className="stack">
    {text(block.kind === 'heading' ? 'Heading text' : 'Markdown', block.kind === 'heading' ? 2 : 4)}
    <Field label="Text preset"><select value={block.preset || (block.kind === 'heading' ? 'heading' : 'body')} disabled={readOnly} onChange={(event) => onChange({ preset: event.target.value as Block['preset'] })}>
      <option value="display">Display</option><option value="heading">Heading</option><option value="subheading">Subheading</option><option value="body">Body</option><option value="eyebrow">Eyebrow</option><option value="deck">Deck</option>
    </select></Field>
  </div>;
  if (block.kind === 'html') return text('Custom HTML', 6);
  if (block.kind === 'quote') return <div className="stack">{text('Quote')}<Field label="Attribution"><input value={block.attribution ?? ''} readOnly={readOnly} onChange={(event) => onChange({ attribution: event.target.value }, 'attribution')} /></Field></div>;
  if (block.kind === 'button') return <div className="stack"><div className="form-grid">
    <Field label="Button label"><input value={block.text} readOnly={readOnly} onChange={(event) => onChange({ text: event.target.value }, 'text')} /></Field>
    <Field label="Button URL"><input value={block.url ?? ''} readOnly={readOnly} onChange={(event) => onChange({ url: event.target.value }, 'url')} /></Field>
  </div><div className="row-actions"><label className="check"><input type="checkbox" checked={!!block.outline} disabled={readOnly} onChange={(event) => onChange({ outline: event.target.checked })} />Outline</label><label className="check"><input type="checkbox" checked={!!block.fullWidth} disabled={readOnly} onChange={(event) => onChange({ fullWidth: event.target.checked })} />Full width</label></div></div>;
  if (block.kind === 'image') return <div className="stack">
    {block.url && /^(https?:\/\/|\/[^/])/.test(block.url) && <img className="block-image" src={block.url} alt={block.alt || ''} />}
    <div className="form-grid">
      <Field label="Image URL"><input value={block.url ?? ''} readOnly={readOnly} onChange={(event) => onChange({ url: event.target.value }, 'url')} /></Field>
      <Field label="Alt text"><input value={block.alt ?? ''} readOnly={readOnly} onChange={(event) => onChange({ alt: event.target.value }, 'alt')} /></Field>
      <Field label="Caption"><input value={block.text} readOnly={readOnly} onChange={(event) => onChange({ text: event.target.value }, 'text')} /></Field>
      <NumberField label="Image width (%)" value={block.width ?? 100} min={10} max={100} readOnly={readOnly} onChange={(width) => onChange({ width }, 'width')} />
    </div>
    {!readOnly && <div className="upload-control"><label className="button button--secondary" htmlFor={uploadId}><ImagePlus size={16} aria-hidden="true" />Upload image</label><input className="sr-only" id={uploadId} type="file" accept="image/*" disabled={upload.busy} onChange={(event) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      void upload.run(async () => {
        const data = new FormData();
        data.append('file', file);
        const response = await fetch('/api/images', { method: 'POST', body: data });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'The upload failed.');
        onChange({ url: result.url });
      }, 'Image uploaded.');
    }} /></div>}
    {upload.busy && <Pending label="Uploading image…" />}
    <Feedback error={upload.error} note={upload.note} />
  </div>;
  if (block.kind === 'list') {
    const items = block.text.split('\n');
    return <div className="stack">
      <label className="check"><input type="checkbox" checked={!!block.ordered} disabled={readOnly} onChange={(event) => onChange({ ordered: event.target.checked })} />Numbered list</label>
      {items.map((item, index) => <div className="row-actions list-field" key={index}><Field label={'List item ' + (index + 1)}><input value={item} readOnly={readOnly} onChange={(event) => {
        items[index] = event.target.value;
        onChange({ text: items.join('\n') }, 'item-' + index);
      }} /></Field>{!readOnly && <IconButton label={'Remove list item ' + (index + 1)} onClick={() => onChange({ text: items.filter((_, position) => position !== index).join('\n') })}><Trash2 size={16} /></IconButton>}</div>)}
      {!readOnly && <Button onClick={() => onChange({ text: [...items, ''].join('\n') })}><Plus size={15} aria-hidden="true" />Add list item</Button>}
    </div>;
  }
  const columns = block.columns ?? [{ heading: '', text: '' }, { heading: '', text: '' }];
  return <div className="form-grid column-fields">{columns.map((column, index) => {
    const update = (key: 'heading' | 'text' | 'image', value: string) => onChange({ columns: columns.map((item, position) => index === position ? { ...item, [key]: value } : item) }, 'column-' + index + '-' + key);
    return <fieldset key={index}><legend>Column {index + 1}</legend><div className="stack">
      <Field label="Heading"><input value={column.heading} readOnly={readOnly} onChange={(event) => update('heading', event.target.value)} /></Field>
      <Field label="Markdown"><textarea rows={4} value={column.text} readOnly={readOnly} onChange={(event) => update('text', event.target.value)} /></Field>
      <Field label="Image URL"><input value={column.image ?? ''} readOnly={readOnly} onChange={(event) => update('image', event.target.value)} /></Field>
    </div></fieldset>;
  })}</div>;
}

function Convert({ issue, block, onClose, onSave }: { issue: Issue; block: Block; onClose: () => void; onSave: (value: string) => void }) {
  const action = useAction();
  const [value, setValue] = useState<string>();
  const load = () => void action.run(async () => {
    const result = await request<{ html: string }>('/api/preview', 'POST', { issue, blockId: block.id });
    setValue(result.html);
  });
  return <Modal title="Convert block to HTML" onClose={onClose}>
    <div className="stack">
      <p>Save the HTML to replace this block with editable markup.</p>
      {value === undefined && <Button onClick={load} disabled={action.busy}>{action.busy ? 'Preparing…' : 'Generate HTML'}</Button>}
      {value !== undefined && <Field label="Editable HTML"><textarea className="code-input" value={value} rows={9} onChange={(event) => setValue(event.target.value)} /></Field>}
      <Feedback error={action.error} />
      <div className="actions"><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={value === undefined} onClick={() => onSave(value ?? '')}>Save HTML</Button></div>
    </div>
  </Modal>;
}
