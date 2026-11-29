import { Children, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import {
  Button,
  FieldError,
  Label,
  ListBox,
  ListBoxItem,
  ListBoxSection,
  Popover,
  Select as AriaSelect,
  SelectValue,
  Text,
} from 'react-aria-components/Select';
import { Header } from 'react-aria-components/Header';

// A nonempty collection key also lets an explicit “inherit” option represent ''.
function choiceKey(value: string | number) {
  return 'choice:' + value;
}

export function Option({
  value,
  children,
  disabled,
}: {
  value: string | number;
  children: ReactNode;
  disabled?: boolean;
}) {
  const text = Children.toArray(children).join('');
  return (
    <ListBoxItem
      id={choiceKey(value)}
      textValue={text}
      isDisabled={disabled}
      className="choice-option"
    >
      {({ isSelected }) => (
        <>
          <span>{text}</span>
          {isSelected && <Check size={15} aria-hidden="true" />}
        </>
      )}
    </ListBoxItem>
  );
}

export function OptionGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <ListBoxSection>
      <Header className="choice-section">{label}</Header>
      {children}
    </ListBoxSection>
  );
}

export function Select({
  value,
  onChange,
  children,
  label,
  hint,
  disabled,
  required,
  autoFocus,
  'aria-label': ariaLabel,
}: {
  value?: string | number;
  onChange: (value: string) => void;
  children: ReactNode;
  label?: string;
  hint?: string;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  'aria-label'?: string;
}) {
  return (
    <AriaSelect
      className="field studio-select"
      aria-label={ariaLabel}
      value={value == null ? null : choiceKey(value)}
      onChange={(key) => {
        if (key !== null) onChange(String(key).slice('choice:'.length));
      }}
      isDisabled={disabled}
      isRequired={required}
      validate={
        required
          ? (key) => (key === choiceKey('') ? 'Choose an option.' : null)
          : undefined
      }
    >
      {label && <Label>{label}</Label>}
      <Button className="choice-trigger" autoFocus={autoFocus}>
        <SelectValue>{({ selectedText }) => selectedText}</SelectValue>
        <ChevronDown size={15} aria-hidden="true" />
      </Button>
      {hint && (
        <Text slot="description" className="field-hint">
          {hint}
        </Text>
      )}
      {required && <FieldError className="field-hint" />}
      <Popover offset={4} className="control-popover choice-menu">
        <ListBox>{children}</ListBox>
      </Popover>
    </AriaSelect>
  );
}
