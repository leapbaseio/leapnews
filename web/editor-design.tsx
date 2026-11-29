import { useState } from 'react';
import { Monitor, RotateCcw, Smartphone } from 'lucide-react';
import type { Issue, Template, Theme } from '../shared/model';
import { api, fallbackTheme } from './api';
import { ColorField, NumberField } from './editor-blocks';
import { Button, Field, useData } from './ui';

const defaults: Theme = {
  ...fallbackTheme, titleSize: 48, bodySize: 16, subheadingSize: 25, eyebrowSize: 12, deckSize: 20, lineHeight: 1.55,
  headingLineHeight: 1.08, fontWeight: 400, titleWeight: 400, spacing: 22, padding: 44, radius: 6, buttonRadius: 5,
  buttonPadding: 12, showHeader: true, showFooter: true,
};
const colors = [['paper', 'Outer background'], ['surface', 'Issue background'], ['ink', 'Text color'], ['accent', 'Accent color']];
const numbers: Array<[string, string, number, number, number?]> = [
  ['width', 'Issue width', 320, 840], ['titleSize', 'Display size', 20, 100], ['bodySize', 'Body size', 11, 32],
  ['subheadingSize', 'Subheading size', 14, 64], ['eyebrowSize', 'Eyebrow size', 9, 28], ['deckSize', 'Deck size', 12, 50],
  ['lineHeight', 'Body line height', 1, 2.5, .05], ['headingLineHeight', 'Heading line height', .9, 2.5, .01],
  ['fontWeight', 'Body weight', 100, 900, 100], ['titleWeight', 'Heading weight', 100, 900, 100],
  ['spacing', 'Block spacing', 0, 100], ['padding', 'Issue padding', 0, 100], ['radius', 'Issue corner radius', 0, 80],
  ['buttonRadius', 'Button corner radius', 0, 80], ['buttonPadding', 'Button padding', 0, 40],
];
const mobileKeys = ['surface', 'titleSize', 'bodySize'];

export function Design({ issue, onChange, readOnly }: { issue: Issue; onChange: (patch: Partial<Issue>, key?: string) => void; readOnly: boolean }) {
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const library = useData(() => api<Template[]>('/api/templates'));
  const template = library.data?.find((item) => item.id === issue.templateId);
  const desktop = { ...defaults, ...issue.theme };
  const mobile = { ...desktop, ...issue.mobileTheme };
  const theme = device === 'desktop' ? desktop : mobile;
  const set = (key: string, value: string | number | boolean | undefined) => {
    if (device === 'desktop') {
      onChange({ theme: { ...issue.theme, [key]: value ?? template?.theme[key] ?? defaults[key] } }, 'design:' + key);
    } else {
      const changes = { ...issue.mobileTheme };
      if (value === undefined || value === desktop[key]) delete changes[key];
      else changes[key] = value;
      onChange({ mobileTheme: changes }, 'mobile:' + key);
    }
  };
  const drawColors = (items: string[][]) => items.map(([key, label]) => <ColorField key={key} label={label} value={String(theme[key])} onChange={(value) => set(key, value)} required={device === 'desktop'} />);
  const drawNumbers = (items: typeof numbers) => items.map(([key, label, min, max, step]) => <NumberField key={key} label={label} value={Number(theme[key])} min={min} max={max} step={step} onChange={(value) => set(key, value)} />);
  return <section className="panel stack" aria-label="Issue design controls">
    <div className="section-heading"><div><h2>Issue design</h2>{template && <p>Based on {template.name}</p>}</div>
      <div className="segmented" aria-label="Design device">
        <Button variant="quiet" aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')}><Monitor size={16} aria-hidden="true" />Desktop</Button>
        <Button variant="quiet" aria-pressed={device === 'mobile'} onClick={() => setDevice('mobile')}><Smartphone size={16} aria-hidden="true" />Mobile</Button>
      </div>
    </div>
    <fieldset disabled={readOnly} className="plain-fieldset stack">
      <h3>Basic controls</h3>
      {device === 'mobile' ? <>
        <p className="muted">Mobile inherits the desktop design. These changes apply to narrow mail layouts.</p>
        <div className="form-grid">{drawColors(colors.filter(([key]) => mobileKeys.includes(key)))}{drawNumbers(numbers.filter(([key]) => mobileKeys.includes(key)))}</div>
        <div><Button onClick={() => onChange({ mobileTheme: null })}><RotateCcw size={15} aria-hidden="true" />Reset mobile overrides</Button></div>
      </> : <>
        <div className="form-grid">{drawColors(colors)}
          <Field label="Typeface"><select value={theme.font} onChange={(event) => set('font', event.target.value)}><option value="serif">Serif</option><option value="sans">Sans serif</option><option value="mono">Monospace</option></select></Field>
          {drawNumbers(numbers.slice(0, 3))}
        </div>
        <details className="disclosure">
          <summary>Advanced controls</summary><div className="stack">
            <div className="form-grid">{drawNumbers(numbers.slice(3))}</div>
            <label className="check"><input type="checkbox" checked={!!theme.showHeader} onChange={(event) => set('showHeader', event.target.checked)} />Show publication header</label>
            <label className="check"><input type="checkbox" checked={!!theme.showFooter} onChange={(event) => set('showFooter', event.target.checked)} />Show publication footer</label>
          </div>
        </details>
        <div><Button disabled={!!issue.templateId && library.loading} onClick={() => onChange({ theme: { ...defaults, ...template?.theme } })}><RotateCcw size={15} aria-hidden="true" />{template ? 'Reset desktop to template' : 'Reset desktop design'}</Button></div>
      </>}
    </fieldset>
  </section>;
}
