import { useState, type ReactElement } from 'react';
import { RotateCcw } from 'lucide-react';
import { Select, Option } from './select';
import { defaultTheme, fonts } from '../shared/email-design';
import {
  emailPadding,
  pagePadding,
  themeColor,
  themeFor,
} from '../shared/email';
import type { Issue, Template, Theme } from '../shared/model';
import { useWorkspaceApi } from './api';
import { ColorField, NumberField } from './editor-fields';
import { Button, useData } from './ui';

type Device = 'desktop' | 'mobile';
type Level = 'Basic' | 'Advanced';

export function Design({
  issue,
  onChange,
  readOnly,
  device,
}: {
  issue: Issue;
  onChange: (patch: Partial<Issue>, key?: string) => void;
  readOnly: boolean;
  device: Device;
}) {
  const { api } = useWorkspaceApi();
  const library = useData(() => api<Template[]>('/api/templates'));
  const template = library.data?.find((item) => item.id === issue.templateId);
  const [level, setLevel] = useState<Level>('Basic');
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const mobile = device === 'mobile';
  const desktop = themeFor(issue);
  const theme = themeFor(issue, mobile);
  const set = (key: string, value: Theme[string] | undefined) => {
    if (!mobile) {
      const updated = { ...issue.theme };
      const fallback = template?.theme[key] ?? defaultTheme[key];
      if (value === undefined && fallback === undefined) delete updated[key];
      else updated[key] = value ?? fallback;
      onChange({ theme: updated }, 'design:' + key);
      return;
    }
    const changes = { ...issue.mobileTheme };
    const inherited =
      key === 'padding'
        ? emailPadding(desktop, true)
        : key === 'pagePadding' && desktop.pagePadding !== undefined
          ? pagePadding(desktop, true).block
          : desktop[key];
    if (value === undefined || value === inherited) delete changes[key];
    else changes[key] = value;
    onChange({ mobileTheme: changes }, 'mobile:' + key);
  };
  const color = (
    key: string,
    label: string,
    fallback?: string,
    disabled = false,
  ) => (
    <ColorField
      label={label}
      value={typeof theme[key] === 'string' ? String(theme[key]) : undefined}
      fallback={fallback}
      disabled={readOnly || disabled}
      onChange={(value) => set(key, value)}
    />
  );
  const number = (
    key: string,
    label: string,
    min: number,
    max: number,
    step = 1,
  ) => (
    <NumberField
      label={label}
      min={min}
      max={max}
      step={step}
      value={
        key === 'padding'
          ? emailPadding(theme, mobile, issue.mobileTheme)
          : key === 'pagePadding'
            ? pagePadding(theme, mobile, issue.mobileTheme).block
            : Number(theme[key])
      }
      onChange={(value) => set(key, value)}
    />
  );
  const font = (key: 'headingFont' | 'bodyFont', label: string) => (
    <Select
      label={label}
      disabled={readOnly}
      value={String(
        (mobile ? issue.mobileTheme?.[key] : issue.theme[key]) ?? '',
      )}
      onChange={(value) => set(key, value || undefined)}
    >
      <Option value="">{mobile ? 'Inherit desktop' : 'Inherit default'}</Option>
      {Object.entries(fonts).map(([value, entry]) => (
        <Option key={value} value={value}>
          {entry.label}
        </Option>
      ))}
    </Select>
  );
  const toggle = (key: string, label: string) => (
    <DesignSwitch
      label={label}
      checked={Boolean(theme[key])}
      onChange={(v) => set(key, v)}
    />
  );

  const groups: {
    title: string;
    level: Level;
    controls: ReactElement<{ label: string }>[];
  }[] = [
    {
      title: 'Colors',
      level: 'Basic',
      controls: [
        color('surface', 'Background'),
        color('ink', 'Text on background'),
        color('accent', 'Primary'),
        color('secondary', 'Secondary', themeColor(theme, 'secondary')),
        color('link', 'Link text', themeColor(theme, 'link')),
      ],
    },
    {
      title: 'Typography',
      level: 'Basic',
      controls: [
        font('headingFont', 'Heading font'),
        font('bodyFont', 'Body font'),
        number('titleSize', 'Title size', 20, 100),
        number('bodySize', 'Body size', 11, 32),
        number('lineHeight', 'Line height', 1, 2.5, 0.05),
        number('titleWeight', 'Heading weight', 100, 900, 100),
      ],
    },
    {
      title: 'Layout',
      level: 'Advanced',
      controls: [
        color('paper', 'Page background'),
        number('width', 'Content width', 320, 840),
        number('radius', 'Card radius', 0, 80),
        number('pagePadding', 'Page padding', 0, 48),
        number('padding', 'Content padding', 0, 100),
        number('spacing', 'Block spacing', 0, 100),
        color('border', 'Border / divider', themeColor(theme, 'border')),
      ],
    },
    {
      title: 'Roundness',
      level: 'Advanced',
      controls: [
        number('imageRadius', 'Image roundness', 0, 80),
        number('buttonRadius', 'Button roundness', 0, 80),
      ],
    },
    {
      title: 'Buttons',
      level: 'Advanced',
      controls: [
        toggle('autoButtonText', 'Auto button text'),
        color(
          'buttonText',
          'Custom button text',
          '#ffffff',
          theme.autoButtonText !== false,
        ),
        number('buttonPadding', 'Button padding', 0, 40),
      ],
    },
    {
      title: 'Sections',
      level: 'Advanced',
      controls: [
        toggle('showHeader', 'Show logo'),
        toggle('showFooter', 'Footer'),
      ],
    },
    {
      title: 'Type details',
      level: 'Advanced',
      controls: [
        number('subheadingSize', 'Subheading size', 14, 64),
        number('eyebrowSize', 'Eyebrow size', 9, 28),
        number('deckSize', 'Deck size', 12, 50),
        number('headingLineHeight', 'Heading line height', 0.9, 2.5, 0.01),
        number('fontWeight', 'Body weight', 100, 900, 100),
      ],
    },
  ];
  const visibleGroups = groups
    .filter((group) => query || group.level === level)
    .map((group) => ({
      ...group,
      controls: group.controls.filter((control) =>
        (group.title + ' ' + control.props.label).toLowerCase().includes(query),
      ),
    }))
    .filter((group) => group.controls.length);
  return (
    <section className="design-panel" aria-label="Issue design controls">
      <div className="design-navigation">
        <input
          aria-label="Search design controls"
          placeholder="Search…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div
          className="editor-segment"
          role="group"
          aria-label="Design controls"
        >
          {(['Basic', 'Advanced'] as const).map((item) => (
            <button
              type="button"
              key={item}
              aria-pressed={!query && level === item}
              onClick={() => {
                setLevel(item);
                setSearch('');
              }}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      <fieldset className="design-groups" key={device} disabled={readOnly}>
        {visibleGroups.map(({ title, controls }) => {
          return (
            <section key={title}>
              <h3>{title}</h3>
              {controls.map((control) => (
                <div key={control.props.label} className="design-row">
                  {control}
                </div>
              ))}
            </section>
          );
        })}
        {!visibleGroups.length && (
          <p className="muted" role="status">
            No matching controls
          </p>
        )}
        {!query && level === 'Advanced' && (
          <Button
            variant="quiet"
            disabled={!!issue.templateId && library.loading}
            onClick={() =>
              onChange(
                mobile
                  ? { mobileTheme: null }
                  : { theme: { ...defaultTheme, ...template?.theme } },
              )
            }
          >
            <RotateCcw size={14} />
            {mobile
              ? 'Reset mobile overrides'
              : template
                ? 'Reset desktop to template'
                : 'Reset desktop design'}
          </Button>
        )}
      </fieldset>
    </section>
  );
}
function DesignSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="design-switch">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}
