import { ArrowRight, ArrowUpRight, X } from 'lucide-react';
import { Button, IconButton, Modal, StudioWordmark } from './ui';
import './studio-welcome.css';

const leapbaseUrl = 'https://leapbase.io/';

function LeapbaseLink() {
  return (
    <a
      className="leapbase-link"
      href={leapbaseUrl}
      target="_blank"
      rel="noopener noreferrer"
    >
      Visit Leapbase <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );
}

export function StudioWelcome({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title="Welcome to LeapNews"
      className="studio-welcome"
      onClose={onClose}
      artwork={
        <div className="welcome-visual" aria-hidden="true">
          <StudioWordmark />
          <div className="welcome-edition">
            <div className="welcome-edition-inner">
              <span className="welcome-edition-title">The Fieldnotes</span>
              <div className="welcome-edition-image" />
              <div className="welcome-edition-lines">
                <i />
                <i />
                <i />
              </div>
            </div>
          </div>
        </div>
      }
    >
      <p>Write, send, and track newsletters from your own studio.</p>
      <div className="welcome-actions">
        <LeapbaseLink />
        <Button variant="primary" onClick={onClose} autoFocus>
          Continue to studio <ArrowRight size={15} aria-hidden="true" />
        </Button>
      </div>
    </Modal>
  );
}

export function SidebarPromo({ onDismiss }: { onDismiss: () => void }) {
  return (
    <aside className="sidebar-promo" aria-label="Built by Leapbase">
      <a
        className="sidebar-promo-link"
        href={leapbaseUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Visit Leapbase"
      >
        <span className="sidebar-promo-mark">
          <img src="/brand/monogram.svg" width={22} height={20} alt="" />
        </span>
        <span className="sidebar-promo-credit">
          <small>Built by</small>
          <strong>
            Leapbase <ArrowUpRight size={12} aria-hidden="true" />
          </strong>
        </span>
      </a>
      <IconButton label="Dismiss Leapbase card" onClick={onDismiss}>
        <X size={14} aria-hidden="true" />
      </IconButton>
    </aside>
  );
}
