import React, { useEffect, useState } from 'react';
import { EventbriteLinkReview as ReviewData, EventbriteReviewEvent, EventbriteReviewShow, ticketingService } from '../../services/ticketingService';

const describeShow = (show: EventbriteReviewShow) =>
  `${show.name} · ${show.date} ${show.time?.slice(0, 5) || '(time missing)'} · ${show.venue || 'venue not specified'}${show.excluded ? ' · JTF Presents (excluded)' : ''}`;

export const EventbriteLinkReview: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [review, setReview] = useState<ReviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const result = await ticketingService.reviewEventbriteLinks();
      if (!active) return;
      if (result.success && result.data) setReview(result.data);
      else setError(result.error || 'Unable to load Eventbrite link review.');
      setLoading(false);
    };
    void load();
    return () => { active = false; };
  }, []);

  const confirmLink = async (event: EventbriteReviewEvent, show: EventbriteReviewShow) => {
    const previous = show.confirmedEventId || show.existingEventId;
    const message = `Confirm that this Eventbrite event belongs to this show?\n\n` +
      `Event: ${event.name} · ${event.startsAt}\nShow: ${describeShow(show)}` +
      (previous && previous !== event.eventId ? `\n\nThis replaces the link to event ${previous}.` : '') +
      '\n\nConfirm only after checking the event details. Date and time must match.';
    if (!window.confirm(message)) return;
    setSaving(true);
    setError(null);
    const result = await ticketingService.confirmEventbriteLink(event, show);
    if (!result.success) {
      setError(result.error || 'Unable to confirm Eventbrite link.');
    } else {
      const refreshed = await ticketingService.reviewEventbriteLinks();
      if (refreshed.success && refreshed.data) setReview(refreshed.data);
      else setError(refreshed.error || 'Link confirmed, but the review could not be refreshed.');
    }
    setSaving(false);
  };

  const removeConfirmation = async (show: EventbriteReviewShow) => {
    if (!window.confirm(`Remove the confirmed Eventbrite link for ${describeShow(show)}?\n\nExisting sales records will remain but won't be updated by Eventbrite until a link is confirmed again.`)) return;
    setSaving(true);
    setError(null);
    const result = await ticketingService.unconfirmEventbriteLink(show);
    if (!result.success) {
      setError(result.error || 'Unable to remove Eventbrite confirmation.');
    } else {
      const refreshed = await ticketingService.reviewEventbriteLinks();
      if (refreshed.success && refreshed.data) setReview(refreshed.data);
      else setError(refreshed.error || 'Confirmation removed, but the review could not be refreshed.');
    }
    setSaving(false);
  };

  return (
    <section aria-labelledby="eventbrite-review-title" className="rounded-xl border border-orange-200 bg-white p-4 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="eventbrite-review-title" className="font-bold text-slate-900">Review Eventbrite links</h2>
          <p className="text-sm text-slate-600">
            Sync automatically links unique matches on date and time; names may differ.
            Other same-date suggestions need review; compare each event and show before confirming.
            JTF Presents is excluded from theater sales. Only Team admins and managers can access this review.
            After confirming a link, use Sync Eventbrite to refresh its sales. Earlier figures remain visible as unverified until then.
          </p>
        </div>
        <button type="button" onClick={onClose} className="text-sm text-slate-600 underline">Close</button>
      </div>
      {loading && <p role="status" className="text-sm text-slate-600">Loading Eventbrite events...</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {review && (
        <div className="space-y-3">
          {review.missingEvents.length > 0 && (
            <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-semibold">Links to events not returned by Eventbrite</p>
              <ul className="list-disc pl-5">
                {review.missingEvents.map((item, index) => (
                  <li key={`${item.eventId}-${index}`}>
                    Event {item.eventId}: {item.show ? describeShow(item.show) : 'linked show not found'}
                    {item.show?.confirmedEventId === item.eventId && (
                      <button type="button" disabled={saving} onClick={() => void removeConfirmation(item.show!)}
                        className="ml-2 text-blue-700 underline disabled:opacity-50">Remove confirmation</button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {review.events.length === 0 && <p className="text-sm text-slate-600">No Eventbrite events returned.</p>}
          {review.events.map((event) => (
            <article key={event.eventId} className="rounded-lg border border-slate-200 p-3 text-sm">
              <div className="font-semibold text-slate-900">{event.name}</div>
              <div className="text-slate-600">
                {event.startsAt ? event.startsAt.replace('T', ' ').slice(0, 16) : 'Event date and time unavailable'}
                {' · '}
                <a className="text-blue-700 underline" href={`https://www.eventbrite.com/e/${encodeURIComponent(event.eventId)}`}
                  target="_blank" rel="noreferrer">View event</a>
              </div>
              <p className="mt-2 font-semibold text-slate-700">Existing link{event.linkedShows.length !== 1 ? 's' : ''}</p>
              {event.linkedShows.length
                ? <ul className="list-disc pl-5">{event.linkedShows.map((show) => (
                  <li key={show.showId}>
                    {describeShow(show)} {show.confirmedEventId === event.eventId
                      ? show.matchMethod === 'automatic' ? ' · Automatically matched' : ' · Manually confirmed'
                      : ' · Not confirmed'}
                    {show.confirmedEventId === event.eventId && (
                      <button type="button" disabled={saving} onClick={() => void removeConfirmation(show)}
                        className="ml-2 text-blue-700 underline disabled:opacity-50">Remove confirmation</button>
                    )}
                  </li>
                ))}</ul>
                : <p className="text-slate-600">No linked show.</p>}
              <p className="mt-2 font-semibold text-slate-700">Shows on this date</p>
              {event.dateCandidates.length
                ? <ul className="list-disc pl-5">{event.dateCandidates.map((show) => (
                  <li key={show.showId}>
                    {describeShow(show)}
                    {' · '}{show.nameMatches === null ? 'Name unavailable' : show.nameMatches ? 'Name matches' : 'Name differs'}
                    {' · '}{show.timeMatches === null ? 'Time unavailable' : show.timeMatches ? 'Time matches' : 'Time differs'}
                    {show.autoMatchBlocked ? ' · Automatic matching blocked until manually confirmed' : ''}
                    {show.confirmedEventId === event.eventId ? ' · Confirmed' : ''}
                    {!show.excluded && event.startsAt && show.timeMatches === true && (
                      <button type="button" disabled={saving} onClick={() => void confirmLink(event, show)}
                        className="ml-2 text-blue-700 underline disabled:opacity-50">
                        {show.confirmedEventId === event.eventId ? 'Confirm again' : 'Confirm link'}
                      </button>
                    )}
                  </li>
                ))}</ul>
                : <p className="text-slate-600">No shows found on this date.</p>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
