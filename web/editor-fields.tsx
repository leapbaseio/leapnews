import { useId, useState } from 'react';
import {
  Button as Swatch,
  ColorArea,
  ColorPicker,
  ColorSlider,
  ColorThumb,
  Dialog,
  DialogTrigger,
  Popover,
  SliderTrack,
} from 'react-aria-components';
import { NumberInput } from './input-controls';
import { Field } from './ui';
export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  readOnly = false,
}: {
  label: string;
  value?: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number | undefined) => void;
  readOnly?: boolean;
}) {
  const [editing, setEditing] = useState<string>();
  const reset = () => setEditing(undefined);
  const valid = (input: string) =>
    input !== '' &&
    Number.isFinite(Number(input)) &&
    Number(input) >= min &&
    Number(input) <= max;
  return (
    <Field
      label={label}
      hint={
        editing !== undefined && editing !== '' && !valid(editing)
          ? 'Enter a value between ' + min + ' and ' + max + '.'
          : undefined
      }
    >
      <NumberInput
        label={label}

        value={editing ?? value ?? ''}
        readOnly={readOnly}
        min={min}
        max={max}
        step={step}
        onBlur={() => {
          if (editing === '') onChange(undefined);
          reset();
        }}
        onValueChange={(input) => {
          setEditing(input);
          if (valid(input)) onChange(Number(input));
        }}
      />
    </Field>
  );
}

export function ColorField({
  label,
  value,
  fallback,
  disabled = false,
  onChange,
}: {
  label: string;
  value?: string;
  fallback?: string;
  disabled?: boolean;
  onChange: (value: string | undefined) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string>();
  const hex = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  const color = value || fallback || '#ffffff';
  const invalid = draft && !hex.test(draft);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="editor-color">
        <ColorPicker
          value={color}
          onChange={(next) => {
            setDraft(undefined);
            onChange(next.toString('hex'));
          }}
        >
          <DialogTrigger>
            <Swatch
              aria-label={'Pick ' + label.toLowerCase()}
              isDisabled={disabled}
              style={{ backgroundColor: color }}
              className="editor-color-swatch"
            />
            <Popover className="control-popover editor-color-picker" offset={5}>
              <Dialog aria-label={label + ' picker'}>
                <ColorArea
                  colorSpace="hsb"
                  xChannel="saturation"
                  yChannel="brightness"
                  aria-label="Saturation and brightness"
                >
                  <ColorThumb />
                </ColorArea>
                <ColorSlider colorSpace="hsb" channel="hue" aria-label="Hue">
                  <SliderTrack>
                    <ColorThumb />
                  </SliderTrack>
                </ColorSlider>
              </Dialog>
            </Popover>
          </DialogTrigger>
        </ColorPicker>
        <input
          id={id}
          type="text"
          disabled={disabled}
          value={draft ?? value ?? ''}
          placeholder={fallback || 'Inherit'}
          aria-invalid={!!invalid}
          aria-describedby={invalid ? id + '-error' : undefined}
          onBlur={() => setDraft(undefined)}
          onChange={(e) => {
            const text = e.target.value;
            setDraft(text);
            if (hex.test(text) || !text) onChange(text || undefined);
          }}
        />
      </div>
      {invalid && <small id={id + '-error'}>Enter a hex color.</small>}
    </div>
  );
}
