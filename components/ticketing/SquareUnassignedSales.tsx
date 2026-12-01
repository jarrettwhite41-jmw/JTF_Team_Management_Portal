import React, { useEffect, useState } from 'react';
import { SquarePotAllocation, SquarePotItem, SquarePotReview, ticketingService } from '../../services/ticketingService';
import { ShowTicketingSummary } from '../../types';

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const SaleItem: React.FC<{
  item: SquarePotItem;
  allocations: SquarePotAllocation[];
  shows: ShowTicketingSummary[];
  onSaved: () => void;
}> = ({ item, allocations, shows, onSaved }) => {
  const [values, setValues] = useState<Record<number, string>>(() =>
    Object.fromEntries(allocations.map((allocation) => [allocation.show_id, String(allocation.quantity)])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const candidates = shows.filter((show) => show.ShowDate === item.sale_date);
  const unavailable = allocations.some((allocation) => !candidates.some((show) => show.ShowID === allocation.show_id));
  const assigned = allocations.reduce((sum, allocation) => sum + allocation.quantity, 0);
  const assignedCents = allocations.reduce((sum, allocation) => sum + allocation.amount_cents, 0);

  const save = async () => {
    const next = candidates.map((show) => ({
      show_id: show.ShowID,
      quantity: values[show.ShowID] ? Number(values[show.ShowID]) : 0,
    }));
    if (next.some((allocation) => !Number.isSafeInteger(allocation.quantity) || allocation.quantity < 0) ||
        next.reduce((sum, allocation) => sum + allocation.quantity, 0) > item.quantity) {
      setError('Enter whole, nonnegative ticket counts that do not exceed the item quantity.');
      return;
    }
    if (unavailable && !window.confirm('An existing assignment is no longer an eligible show on this date. Saving will remove that assignment. Continue?')) return;
    setSaving(true);
    setError(null);
    const result = await ticketingService.allocateSquareSales(item, next.filter((allocation) => allocation.quantity > 0));
    if (result.success) onSaved();
    else setError(result.error || 'Unable to save Square allocation.');
    setSaving(false);
  };

  return (
    <article className="rounded-lg border border-slate-200 p-3 text-sm space-y-2">
      <p className="font-semibold">{item.item_name} · {item.sale_date}</p>
      <p>{item.quantity} tickets · {money(item.amount_cents)} total · {item.quantity - assigned} tickets / {money(item.amount_cents - assignedCents)} unassigned</p>
      <p className="text-slate-500">Square order: {item.order_id}</p>
      {unavailable && <p role="alert" className="text-amber-800">An assigned show is no longer eligible on this date. Review before saving.</p>}
      {candidates.length === 0 && <p className="text-slate-600">No eligible theater shows exist on this date.</p>}
      {candidates.map((show) => (
        <label key={show.ShowID} className="flex items-center gap-2">
          <span className="flex-1">{show.ShowTypeName} · {show.ShowTime.slice(0, 5)} · {show.Venue}</span>
          <input type="number" min="0" max={item.quantity} step="1" value={values[show.ShowID] || ''}
            onChange={(event) => setValues((current) => ({ ...current, [show.ShowID]: event.target.value }))}
            className="w-20 rounded border border-slate-300 px-2 py-1" aria-label={`Tickets for ${show.ShowTypeName} at ${show.ShowTime}`} />
        </label>
      ))}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {(candidates.length > 0 || unavailable) && (
        <button type="button" disabled={saving} onClick={() => void save()}
          className="rounded bg-blue-600 px-3 py-1.5 text-white disabled:opacity-50">
          {saving ? 'Saving...' : 'Save assignments'}
        </button>
      )}
    </article>
  );
};

export const SquareUnassignedSales: React.FC<{
  shows: ShowTicketingSummary[];
  onClose: () => void;
  onChanged: () => void;
}> = ({ shows, onClose, onChanged }) => {
  const [review, setReview] = useState<SquarePotReview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void ticketingService.reviewSquareSales().then((result) => {
      if (!active) return;
      if (result.success && result.data) setReview(result.data);
      else setError(result.error || 'Unable to load unassigned Square sales.');
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  return (
    <section aria-labelledby="square-pot-title" className="space-y-4 rounded-xl border border-amber-200 bg-white p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="square-pot-title" className="font-bold">Unassigned Square sales</h2>
          <p className="text-sm text-slate-600">
            Split each recognized ticket item between shows on its sale date. Previously recorded Square totals remain stored.
            Amounts are split proportionally and rounded to cents. Only Dale Improv, FNL, and Big Show items are recognized;
            JTF Presents and other items are not included.
            Refunds require review and may leave totals out of date.
          </p>
        </div>
        <button type="button" onClick={onClose} className="text-sm underline">Close</button>
      </div>
      {loading && <p role="status">Loading Square sales...</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {review && review.items.length === 0 && <p className="text-sm">No unassigned Square items have been collected.</p>}
      {review?.items.map((item) => (
        <SaleItem key={`${item.item_id}-${item.revision}`} item={item}
          allocations={review.allocations.filter((allocation) => allocation.item_id === item.item_id)}
          shows={shows} onSaved={onChanged} />
      ))}
    </section>
  );
};
