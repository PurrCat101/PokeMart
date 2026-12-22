'use client';
import { Resource, field } from '../Resource';
import { Button } from '../ui';
import { ClaimDetails } from './ClaimDetails';

export function Receipt({ id, quantity }: { id: string; quantity: number }) {
  const path = '/api/purchases/' + id;
  return (
    <Resource<{
      state: string;
      confirmBy: string;
      claimId: string;
      version: number;
    }>
      path={path + '/receipt'}
    >
      {(r, send) =>
        r.claimId ? (
          <ClaimDetails id={r.claimId} />
        ) : r.state === 'AWAITING_CONFIRMATION' ? (
          <>
            <p>
              Confirm or report a problem by {new Date(r.confirmBy).toLocaleString()}. After this date the
              delivery is accepted automatically.
            </p>
            <Button
              onClick={() => {
                if (confirm('Accept this delivery and close the claim window?'))
                  void send(path + '/accept', {}, r.version);
              }}
            >
              Accept delivery
            </Button>
            <details>
              <summary className="cursor-pointer underline">Report a problem</summary>
              <form
                className="space-y-3 py-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void send(
                    path + '/claims',
                    {
                      quantity: Number(f.get('quantity')),
                      reasonCode: f.get('reason'),
                      description: f.get('description'),
                    },
                    r.version,
                  );
                }}
              >
                <label>
                  Reason
                  <select name="reason" className={field}>
                    {['DAMAGED', 'MISSING', 'WRONG_ITEM', 'NOT_RECEIVED'].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Units
                  <input
                    className={field}
                    name="quantity"
                    required
                    type="number"
                    min={1}
                    max={quantity}
                    defaultValue={quantity}
                  />
                </label>
                <label>
                  Description
                  <textarea required maxLength={1000} name="description" className={field} />
                </label>
                <Button type="submit">Submit claim</Button>
              </form>
            </details>
          </>
        ) : (
          <p>Receipt · {r.state}</p>
        )
      }
    </Resource>
  );
}
