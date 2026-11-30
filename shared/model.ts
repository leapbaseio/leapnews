// Data exchanged between the React studio and the local Worker.
export type IssueState = 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed';
export type MemberState = 'pending' | 'subscribed' | 'unsubscribed' | 'bounced';
export type BlockKind =
  | 'heading'
  | 'text'
  | 'image'
  | 'button'
  | 'divider'
  | 'spacer'
  | 'html'
  | 'quote'
  | 'list'
  | 'columns';
export interface Block {
  id: string;
  kind: BlockKind;
  text: string;
  url?: string;
  href?: string;
  alt?: string;
  align?: 'left' | 'center' | 'right';
  width?: number;
  background?: string;
  foreground?: string;
  padding?: number;
  outline?: boolean;
  fullWidth?: boolean;
  preset?: 'display' | 'heading' | 'subheading' | 'body' | 'eyebrow' | 'deck';
  ordered?: boolean;
  attribution?: string;
  columns?: { heading: string; text: string; image?: string }[];
}
export type ThemeFont =
  | 'serif'
  | 'sans'
  | 'mono'
  | 'georgia'
  | 'newsreader'
  | 'iowan'
  | 'inter'
  | 'system';
export interface Theme {
  paper: string;
  surface: string;
  ink: string;
  accent: string;
  font: ThemeFont;
  width: number;
  [key: string]: string | number | boolean;
}
export interface Content {
  eyebrow: string;
  title: string;
  deck: string;
  blocks: Block[];
}
export interface Issue {
  id: string;
  subject: string;
  preheader: string;
  content: Content;
  theme: Theme;
  status: IssueState;
  audienceId: string | null;
  templateId: string | null;
  scheduledAt: string | null;
  createdAt: string;
  updatedAt: string;
  scheduledSenderEmail?: string;
  flowId?: string | null;
  flowName?: string;
  inactivityDays?: number;
  deliveryDetail?: string | null;
  deliveryPartial?: boolean;
  revision: number;
  mobileTheme?: Partial<Theme> | null;
}
export interface Template {
  preheader: string;
  mobileTheme: Partial<Theme> | null;
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  content: Content;
  theme: Theme;
}
export interface Audience {
  id: string;
  name: string;
  subscribed: number;
  total: number;
}
export interface Member {
  id: string;
  audienceId: string;
  email: string;
  firstName: string;
  lastName: string;
  status: MemberState;
  source: string;
  evidence: string;
  createdAt: string;
  confirmationCount: number;
}
export type IssueSummary = Pick<
  Issue,
  | 'id'
  | 'subject'
  | 'preheader'
  | 'status'
  | 'audienceId'
  | 'scheduledAt'
  | 'updatedAt'
  | 'deliveryDetail'
  | 'deliveryPartial'
>;
export type StudioOperator = {
  email: string;
  role: 'owner' | 'editor';
  name?: string;
  photo?: string;
};
export type StudioWorkspace = {
  id: string;
  publication: string;
  role: StudioOperator['role'];
};
export type WorkspaceRoleChange = {
  id: string;
  actorEmail: string;
  memberEmail: string;
  previousRole: StudioOperator['role'];
  nextRole: StudioOperator['role'] | null;
  changedAt: string;
};
export type ConnectionTestStatus =
  'sending' | 'accepted' | 'delivered' | 'failed' | 'unconfirmed';
export type ProviderConnections = {
  available: boolean;
  openai: {
    source: 'installation' | 'studio' | null;
    model: string;
    needsReconnect?: boolean;
  };
  resend: {
    source: 'installation' | 'studio' | null;
    domain?: string | null;
    needsReconnect?: boolean;
    test: ConnectionTestStatus | null;
  };
};
export interface Settings {
  mailMode?: 'capture' | 'resend';
  publication: string;
  senderName: string;
  senderEmail: string;
  footer: string;
  tracking: boolean;
  crmEnabled: boolean;
  logo?: string;
  defaultAudienceId?: string | null;
  senders?: { name: string; email: string }[];
  assistantProvider?: 'capture' | 'openai' | null;
  assistantModel?: string | null;
  assistantEnabled?: boolean;
  assistantAvailable?: boolean;
  githubEnabled?: boolean;
  githubSourceRepo?: string | null;
}
export interface GitHubSource {
  id: string;
  repo: string;
  branch: string;
  status: 'connected' | 'disconnected' | 'private' | 'unavailable';
}
export interface GitHubCommit {
  sha: string;
  title: string;
  date: string;
  url?: string;
}
export interface FlowStep {
  id: string;
  kind: 'email' | 'delay' | 'end';
  issueId?: string;
  minutes?: number;
  ready?: boolean;
}
export interface Flow {
  id: string;
  name: string;
  audienceId: string;
  status: 'draft' | 'live' | 'paused' | 'archived';
  steps: FlowStep[];
  enrolled: number;
  completed: number;
}
