import { useRef, type ComponentProps, type RefObject } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';

type InputProps = Omit<ComponentProps<'input'>, 'onChange' | 'type' | 'ref'> & {
  onValueChange: (value: string) => void;
};

export function SearchInput({
  value,
  onValueChange,
  inputRef,
  ...props
}: InputProps & {
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const localRef = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? localRef;
  return (
    <span className="search-field">
      <input
        {...props}
        ref={ref}
        type="search"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
      {!!value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onValueChange('');
            ref.current?.focus();
          }}
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

export function NumberInput({
  onValueChange,
  value,
  readOnly,
  disabled,
  label,
  ...props
}: InputProps & { label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const locked = readOnly || disabled;
  function step(up: boolean) {
    const input = ref.current;
    if (!input || input.matches(':disabled') || input.readOnly) return;
    if (up) input.stepUp();
    else input.stepDown();
    onValueChange(input.value);
    input.focus();
  }
  return (
    <span className="number-field">
      <input
        {...props}
        type="number"
        ref={ref}
        readOnly={readOnly}
        disabled={disabled}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
      {!locked && (
        <span className="number-steps">
          <button
            type="button"
            tabIndex={-1}
            aria-label={'Increase ' + label}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => step(true)}
          >
            <ChevronUp size={12} />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label={'Decrease ' + label}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => step(false)}
          >
            <ChevronDown size={12} />
          </button>
        </span>
      )}
    </span>
  );
}
