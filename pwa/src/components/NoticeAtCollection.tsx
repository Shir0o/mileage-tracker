import { useId } from 'react';
import { NOTICE_AT_COLLECTION, PRIVACY_POLICY_URL } from '../privacy';
import './NoticeAtCollection.css';

interface NoticeAtCollectionProps {
  /** When set, offers a "Got it" dismissal (the first-use banner). */
  onDismiss?: () => void;
  /**
   * One line with the full notice behind a disclosure, for the Add trip form
   * where the notice stays put. The text is still in the page at collection.
   */
  compact?: boolean;
  className?: string;
}

/** Concise CCPA/CPRA Notice at Collection at the point trip details are entered. */
export default function NoticeAtCollection({
  onDismiss,
  compact = false,
  className,
}: NoticeAtCollectionProps) {
  const headingId = useId();
  if (compact) {
    return (
      <section
        className={[
          'notice-at-collection',
          'notice-at-collection--compact',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        aria-labelledby={headingId}
      >
        <details className="notice-at-collection__details">
          <summary className="notice-at-collection__summary">
            <span id={headingId} className="notice-at-collection__title">
              Notice at Collection
            </span>
            <span className="notice-at-collection__hint">What this form collects</span>
          </summary>
          <p className="notice-at-collection__body">{NOTICE_AT_COLLECTION}</p>
        </details>
        <a
          className="notice-at-collection__link"
          href={PRIVACY_POLICY_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Read the privacy policy
        </a>
      </section>
    );
  }
  return (
    <section
      className={className ? `notice-at-collection ${className}` : 'notice-at-collection'}
      aria-labelledby={headingId}
    >
      <h2 id={headingId} className="notice-at-collection__title">
        Notice at Collection
      </h2>
      <p className="notice-at-collection__body">{NOTICE_AT_COLLECTION}</p>
      <div className="notice-at-collection__actions">
        <a
          className="notice-at-collection__link"
          href={PRIVACY_POLICY_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Read the privacy policy
        </a>
        {onDismiss ? (
          <button
            type="button"
            className="btn btn--quiet notice-at-collection__dismiss"
            onClick={onDismiss}
          >
            Got it
          </button>
        ) : null}
      </div>
    </section>
  );
}
