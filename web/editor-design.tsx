import { Select, Option } from './select';
import { Monitor, RotateCcw, Smartphone } from 'lucide-react';
import { defaultTheme, fonts } from '../shared/email-design';
import {
  emailPadding,
  pagePadding,
  themeColor,
  themeFor,
} from '../shared/email';
import type { Issue, Template, Theme } from '../shared/model';
import { useWorkspaceApi } from './api';
import { ColorField, NumberField } from './editor-blocks';
import { Button, useData } from './ui';

const colors = [
  ['paper', 'Outer background'],
  ['surface', 'Issue background'],
  ['ink', 'Text color'],
  ['accent', 'Accent color'],
];
const typeSizes: Array<[string, string, number, number, number?]> = [
  ['width', 'Issue width', 320, 840],
  ['titleSize', 'Display size', 20, 100],
  ['bodySize', 'Body size', 11, 32],
  ['subheadingSize', 'Subheading size', 14, 64],
  ['eyebrowSize', 'Eyebrow size', 9, 28],
  ['deckSize', 'Deck size', 12, 50],
  ['lineHeight', 'Body line height', 1, 2.5, 0.05],
  ['headingLineHeight', 'Heading line height', 0.9, 2.5, 0.01],
  ['fontWeight', 'Body weight', 100, 900, 100],
  ['titleWeight', 'Heading weight', 100, 900, 100],
];
const layout: typeof typeSizes = [
  ['spacing', 'Block spacing', 0, 100],
  ['padding', 'Issue padding', 0, 100],
  ['pagePadding', 'Page padding', 0, 48],
  ['radius', 'Issue corner radius', 0, 80],
  ['imageRadius', 'Image corner radius', 0, 80],
  ['buttonRadius', 'Button corner radius', 0, 80],
  ['buttonPadding', 'Button padding', 0, 40],
];

type Device = 'desktop' | 'mobile';

export function Design({
  issue,
  onChange,
  readOnly,
  device,
  onDevice,
}: {
  issue: Issue;
  onChange: (patch: Partial<Issue>, key?: string) => void;
  readOnly: boolean;
  device: Device;
  onDevice: (device: Device) => void;
}) {
  const { api } = useWorkspaceApi();
  const library = useData(() => api<Template[]>('/api/templates'));
  const template = library.data?.find((item) => item.id === issue.templateId);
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
    } else {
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
    }
  };
  const drawColors = (items: string[][]) =>
    items.map(([key, label]) => (
      <ColorField
        key={key}
        label={label}
        value={String(theme[key])}
        onChange={(value) => set(key, value)}
        required={!mobile}
      />
    ));
  const drawNumbers = (items: typeof typeSizes) =>
    items.map(([key, label, min, max, step]) => (
      <NumberField
        key={key}
        label={label}
        value={
          key === 'padding'
            ? emailPadding(theme, mobile, issue.mobileTheme)
            : key === 'pagePadding'
              ? pagePadding(theme, mobile, issue.mobileTheme).block
              : Number(theme[key])
        }
        min={min}
        max={max}
        step={step}
        onChange={(value) => set(key, value)}
      />
    ));
  const typeface = (key: 'headingFont' | 'bodyFont', label: string) => (
    <Select
      label={label}
      disabled={readOnly}
      value={String(
        (mobile ? issue.mobileTheme?.[key] : issue.theme[key]) ?? '',
      )}
      onChange={(choice) => set(key, choice || undefined)}
    >
      <Option value="">{mobile ? 'Inherit desktop' : 'Inherit default'}</Option>
      {Object.entries(fonts).map(([value, font]) => (
        <Option key={value} value={value}>
          {font.label}
        </Option>
      ))}
    </Select>
  );
  const toggle = (key: string, label: string, checked: boolean) => (
    <label className="check">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => set(key, event.target.checked)}
      />
      {label}
    </label>
  );

  return (
    <section
      className="panel stack author-design"
      aria-label="Issue design controls"
      tabIndex={-1}
    >
      <div className="stack">
        <div>
          <h2>Issue design</h2>
          {template && <p className="muted">Based on {template.name}</p>}
        </div>
        <div className="segmented" aria-label="Design device">
          <Button
            variant="quiet"
            aria-pressed={!mobile}
            onClick={() => onDevice('desktop')}
          >
            <Monitor size={16} aria-hidden="true" />
            Desktop
          </Button>
          <Button
            variant="quiet"
            aria-pressed={mobile}
            onClick={() => onDevice('mobile')}
          >
            <Smartphone size={16} aria-hidden="true" />
            Mobile
          </Button>
        </div>
        {mobile && (
          <p className="muted">Changes here apply to narrow email layouts.</p>
        )}
      </div>
      <fieldset
        key={device}
        disabled={readOnly}
        className="plain-fieldset stack"
      >
        <h3>Basic controls</h3>
        <div className="form-grid">
          {drawColors(colors)}
          {typeface('headingFont', 'Heading typeface')}
          {typeface('bodyFont', 'Body typeface')}
          {drawNumbers(typeSizes.slice(0, 3))}
        </div>
        <details className="disclosure">
          <summary>Advanced controls</summary>
          <div className="stack">
            <h3>Colors</h3>
            <div className="form-grid">
              <ColorField
                label="Secondary text color"
                value={
                  typeof theme.secondary === 'string'
                    ? theme.secondary
                    : undefined
                }
                fallback={themeColor(theme, 'secondary')}
                onChange={(value) => set('secondary', value)}
              />
              <ColorField
                label="Link color"
                value={typeof theme.link === 'string' ? theme.link : undefined}
                fallback={themeColor(theme, 'link')}
                onChange={(value) => set('link', value)}
              />
              <ColorField
                label="Divider color"
                value={
                  typeof theme.border === 'string' ? theme.border : undefined
                }
                fallback={themeColor(theme, 'border')}
                onChange={(value) => set('border', value)}
              />
              <ColorField
                label="Button text color"
                value={
                  typeof theme.buttonText === 'string'
                    ? theme.buttonText
                    : undefined
                }
                fallback="#ffffff"
                disabled={theme.autoButtonText !== false}
                onChange={(value) => set('buttonText', value)}
              />
            </div>
            {toggle(
              'autoButtonText',
              'Automatic button text contrast',
              theme.autoButtonText !== false,
            )}
            <h3>Typography</h3>
            <div className="form-grid">{drawNumbers(typeSizes.slice(3))}</div>
            <h3>Layout</h3>
            <div className="form-grid">{drawNumbers(layout)}</div>
            {toggle(
              'showHeader',
              'Show publication header',
              !!theme.showHeader,
            )}
            {toggle(
              'showFooter',
              'Show publication footer',
              !!theme.showFooter,
            )}
          </div>
        </details>
        {mobile ? (
          <div>
            <Button onClick={() => onChange({ mobileTheme: null })}>
              <RotateCcw size={15} aria-hidden="true" />
              Reset mobile overrides
            </Button>
          </div>
        ) : (
          <div>
            <Button
              disabled={!!issue.templateId && library.loading}
              onClick={() =>
                onChange({ theme: { ...defaultTheme, ...template?.theme } })
              }
            >
              <RotateCcw size={15} aria-hidden="true" />
              {template ? 'Reset desktop to template' : 'Reset desktop design'}
            </Button>
          </div>
        )}
      </fieldset>
    </section>
  );
}
