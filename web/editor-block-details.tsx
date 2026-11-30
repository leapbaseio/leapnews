import { useId, useRef } from 'react';
import { ImagePlus, Plus, Trash2 } from 'lucide-react';
import type { Block, Theme } from '../shared/model';
import { ColorField, NumberField } from './editor-fields';
import { Select, Option } from './select';
import { useWorkspaceApi } from './api';
import { Button, Feedback, Field, IconButton, Pending, useAction } from './ui';

export function BlockInspector({
  block,
  theme,
  onChange,
}: {
  block: Block;
  theme: Theme;
  onChange: (fields: Partial<Block>, key?: string) => void;
}) {
  const colors: [string, string | undefined][] = [
    ['None', undefined],
    ['Page', theme.paper],
    ['Accent', theme.accent],
    ['Muted', '#e5e7eb'],
    ['Dark', '#111827'],
    ['Light', '#ffffff'],
  ];
  return (
    <div className="stack">
      <BlockFields block={block} onChange={onChange} />
      <div className="stack">
        <div
          role="group"
          aria-label="Background presets"
          className="block-presets"
        >
          {colors.map(([label, background]) => (
            <button
              type="button"
              key={label}
              aria-pressed={block.background === background}
              onClick={() => onChange({ background })}
            >
              {label}
            </button>
          ))}
        </div>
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
            <div>
              <NumberField
                label="Padding"
                value={block.padding}
                min={0}
                max={100}
                onChange={(padding) => onChange({ padding }, 'padding')}
              />
              <div
                className="block-presets"
                role="group"
                aria-label="Padding presets"
              >
                {[0, 16, 24, 32, 48].map((padding) => (
                  <button
                    key={padding}
                    type="button"
                    aria-pressed={(block.padding ?? 0) === padding}
                    onClick={() => onChange({ padding })}
                  >
                    {padding}
                  </button>
                ))}
              </div>
            </div>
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
      </div>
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
}: {
  block: Block;
  onChange: (fields: Partial<Block>, key?: string) => void;
}) {
  const columns = block.columns ?? [
    { heading: '', text: '' },
    { heading: '', text: '' },
  ];
  const latestColumns = useRef(columns);
  latestColumns.current = columns;
  if (block.kind === 'spacer')
    return (
      <NumberField
        label="Height"
        value={block.padding ?? 24}
        min={0}
        max={100}

        onChange={(padding) => onChange({ padding }, 'height')}
      />
    );
  if (block.kind === 'button')
    return (
      <div className="stack">
        <div className="row-actions">
          <label className="check">
            <input
              type="checkbox"
              role="switch"
              checked={!!block.outline}

              onChange={(event) => onChange({ outline: event.target.checked })}
            />
            Outline
          </label>
          <label className="check">
            <input
              type="checkbox"
              role="switch"
              checked={!!block.fullWidth}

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

              onChange={(event) => onChange({ url: event.target.value }, 'url')}
            />
          </Field>
          <Field label="Link destination">
            <input
              value={block.href ?? ''}

              onChange={(event) =>
                onChange({ href: event.target.value }, 'href')
              }
            />
          </Field>
          <Field label="Alt text">
            <input
              value={block.alt ?? ''}

              onChange={(event) => onChange({ alt: event.target.value }, 'alt')}
            />
          </Field>
          <NumberField
            label="Image width (%)"
            value={block.width ?? 100}
            min={10}
            max={100}

            onChange={(width) => onChange({ width }, 'width')}
          />
        </div>
        <ImageUpload
          label="Upload image"
          onUploaded={(url) => onChange({ url })}
        />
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

            onChange={(event) => onChange({ ordered: event.target.checked })}
          />
          Numbered list
        </label>
        {items.map((item, index) => (
          <div className="row-actions list-field" key={index}>
            <Field label={'List item ' + (index + 1)}>
              <input
                value={item}

                onChange={(event) => {
                  items[index] = event.target.value;
                  onChange({ text: items.join('\n') }, 'item-' + index);
                }}
              />
            </Field>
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
          </div>
        ))}
        <Button onClick={() => onChange({ text: [...items, ''].join('\n') })}>
          <Plus size={15} aria-hidden="true" />
          Add list item
        </Button>
      </div>
    );
  }
  if (block.kind !== 'columns') return null;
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

                  onChange={(event) => update('heading', event.target.value)}
                />
              </Field>
              <Field label="Markdown">
                <textarea
                  rows={4}
                  value={column.text}

                  onChange={(event) => update('text', event.target.value)}
                />
              </Field>
              <Field label="Image URL">
                <input
                  value={column.image ?? ''}

                  onChange={(event) => update('image', event.target.value)}
                />
              </Field>
              <ImageUpload
                label={'Upload image for column ' + (index + 1)}
                onUploaded={(url) => update('image', url)}
              />
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
