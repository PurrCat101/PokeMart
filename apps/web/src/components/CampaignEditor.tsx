'use client';
import { useState } from 'react';
import { field, type Send } from './Commerce';
import { Button } from './ui';
import { DateTimePicker } from './DateTimePicker';
import { TargetPicker } from './TargetPicker';
import { type Promotion, campaignPath, tiers, bangkok } from './campaign';
export function CampaignEditor({ draft, send, done }: { draft?: Promotion; send: Send; done: () => void }) {
  const c = draft?.config;
  const [mode, change] = useState(c?.mode ?? 'AUTO');
  const [notice, setNotice] = useState('');
  const [startsAt, setStartsAt] = useState(bangkok(c?.startsAt));
  const [endsAt, setEndsAt] = useState(bangkok(c?.endsAt));
  const [dateError, setDateError] = useState<{ startsAt?: string; endsAt?: string }>({});
  const [include, setInclude] = useState<string[]>(c?.include ?? ['all']);
  const [exclude, setExclude] = useState<string[]>(c?.exclude ?? []);
  return (
    <form
      className="space-y-3 rounded-md border border-line p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const read = (k: string) => String(f.get(k) ?? '').trim();
        const selected = f.getAll('tiers');
        const kyc = f.getAll('kyc').map(Number);
        const data = {
          name: read('name'),
          mode,
          code: mode === 'CODE' ? read('code').toUpperCase() : undefined,
          startsAt: startsAt + '+07:00',
          endsAt: endsAt + '+07:00',
          kind: read('kind'),
          value: Number(read('value')),
          include,
          exclude,
          minimum: Number(read('minimum')),
          priority: Number(read('priority')),
          ...Object.fromEntries(
            ['cap', 'quota', 'perUser', 'newDays'].filter((k) => read(k)).map((k) => [k, Number(read(k))]),
          ),
          firstOnly: f.has('firstOnly'),
          tiers: selected.length ? selected : undefined,
          kyc: kyc.length ? kyc : undefined,
          ...(mode === 'TIER'
            ? {
                schedule: read('schedule'),
                issueTime: read('issueTime'),
                validityDays: Number(read('validityDays')),
                monthEnd: f.has('monthEnd'),
              }
            : {}),
          grants: mode === 'TIER' ? tiers.map((t) => Number(read(t))) : undefined,
        };
        const problems = {
          startsAt: startsAt ? undefined : 'Choose a start date and time.',
          endsAt: !endsAt
            ? 'Choose an end date and time.'
            : startsAt && endsAt <= startsAt
              ? 'The end must be after the start.'
              : undefined,
        };
        setDateError(problems);
        if (problems.startsAt || problems.endsAt) return;
        if (!include.length) {
          setNotice('Choose at least one product, type or category to include.');
          return;
        }
        setNotice('');
        if (await send(campaignPath + (draft ? '/' + draft.id + '/edit' : ''), data, draft?.version)) {
          form.reset();
          setStartsAt('');
          setEndsAt('');
          setInclude(['all']);
          setExclude([]);
          change('AUTO');
          done();
        }
      }}
    >
      <label>
        Campaign name
        <input className={field} required maxLength={80} name="name" defaultValue={c?.name} />
      </label>
      <label>
        Offer
        <select className={field} value={mode} onChange={(e) => change(e.target.value)}>
          <option value="AUTO">Automatic discount</option>
          <option value="CODE">Shared code</option>
          <option value="TIER">Personal coupons</option>
        </select>
      </label>
      {mode === 'CODE' && (
        <label>
          Code
          <input
            className={field}
            name="code"
            required
            pattern="[a-zA-Z0-9\\-]{3,32}"
            defaultValue={c?.code}
          />
        </label>
      )}
      {mode === 'TIER' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label>
            Issue schedule
            <select className={field} name="schedule" defaultValue={c?.schedule ?? 'ONCE'}>
              <option value="ONCE">Once at start</option>
              <option value="MONTHLY">First of each month</option>
            </select>
          </label>
          <label>
            Monthly time (Bangkok)
            <input
              name="issueTime"
              className={field}
              type="time"
              required
              defaultValue={c?.issueTime ?? '00:05'}
            />
          </label>
          <label>
            Valid for days
            <input
              name="validityDays"
              className={field}
              required
              type="number"
              min={1}
              max={365}
              defaultValue={c?.validityDays ?? 30}
            />
          </label>
          <label>
            <input name="monthEnd" type="checkbox" defaultChecked={c?.monthEnd} /> Expire at month end
          </label>
        </div>
      )}
      {mode === 'TIER' && (
        <div className="grid grid-cols-3 gap-2">
          {tiers.map((t, i) => (
            <label key={t}>
              {t} coupons
              <input
                className={field}
                required
                type="number"
                min={0}
                max={20}
                name={t}
                defaultValue={c?.grants?.[i] ?? i + 1}
              />
            </label>
          ))}
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <DateTimePicker
          label="Start (Bangkok)"
          testId="campaign-start"
          value={startsAt}
          onChange={setStartsAt}
          error={dateError.startsAt}
        />
        <DateTimePicker
          label="End (Bangkok)"
          testId="campaign-end"
          value={endsAt}
          onChange={setEndsAt}
          error={dateError.endsAt}
        />
        <label>
          Discount
          <select className={field} name="kind" defaultValue={c?.kind}>
            <option value="FIXED">Fixed amount</option>
            <option value="PERCENT">Basis points (100 = 1%)</option>
          </select>
        </label>
        {(['value', 'minimum', 'priority', 'cap', 'quota', 'perUser', 'newDays'] as const).map((k, i) => (
          <label key={k}>
            {
              [
                'Amount or basis points',
                'Minimum spend',
                'Priority',
                'Discount cap',
                'Total uses',
                'Uses per account',
                'Account age under (days)',
              ][i]
            }
            <input
              type="number"
              min={i === 1 || i === 2 ? 0 : 1}
              required={i === 0}
              className={field}
              name={k}
              defaultValue={c?.[k]}
            />
          </label>
        ))}
      </div>
      <TargetPicker
        label="Include"
        testId="campaign-include"
        hint="Type to search. A line gets the discount if it matches any of these."
        value={include}
        onChange={setInclude}
      />
      <TargetPicker
        label="Exclude"
        testId="campaign-exclude"
        hint="A line that matches any of these never gets the discount, even if it is included above."
        value={exclude}
        onChange={setExclude}
      />
      <p>Leave groups unchecked to allow all.</p>
      <div className="flex flex-wrap gap-3">
        {tiers.map((t) => (
          <label key={t}>
            <input type="checkbox" name="tiers" value={t} defaultChecked={c?.tiers?.includes(t)} /> {t}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        {[0, 1, 2].map((t) => (
          <label key={t}>
            <input type="checkbox" name="kyc" value={t} defaultChecked={c?.kyc?.includes(t)} /> KYC {t}
          </label>
        ))}
      </div>
      <label className="block">
        <input type="checkbox" name="firstOnly" defaultChecked={c?.firstOnly} /> First purchase only
      </label>
      <Button type="submit">Save draft</Button>
      {notice && (
        <p role="alert" className="text-sm text-danger">
          {notice}
        </p>
      )}
    </form>
  );
}
