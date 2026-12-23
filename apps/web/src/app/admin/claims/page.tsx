'use client';

import { Queue } from '../../../components/claims/Queue';
import { useApp } from '../../../contexts/AppContext';
import { useStaffRole } from '../../../lib/useStaffRole';

// Claims review is ADMIN only; MARKETING has no link here and the API answers 403 anyway.
export default function AdminClaimsPage() {
  const { user } = useApp();
  const { role } = useStaffRole(!!user);
  if (role !== 'ADMIN')
    return <p data-testid="admin-claims-forbidden">Claims are reviewed by admins only.</p>;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Review claims</h2>
      <Queue admin bare />
    </section>
  );
}
