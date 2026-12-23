import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useErp, type PreviewDocTarget } from '../../contexts/ErpContext.tsx';

export function PartyLink({
  partyId,
  name,
  className = '',
}: {
  partyId?: string;
  name: string;
  className?: string;
}) {
  const { openPartyDrilldown } = useErp();
  if (!name) return <span>—</span>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openPartyDrilldown(partyId || name);
      }}
      className={`text-left font-medium text-[#0B5D6B] hover:underline hover:text-[#084853] transition-colors ${className}`}
      title={`View overview & transactions for ${name}`}
    >
      {name}
    </button>
  );
}

export function ItemLink({
  itemId,
  name,
  className = '',
}: {
  itemId?: string;
  name: string;
  className?: string;
}) {
  const { openItemDrilldown } = useErp();
  if (!name) return <span>—</span>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openItemDrilldown(itemId || name);
      }}
      className={`text-left font-medium text-[#0B5D6B] hover:underline hover:text-[#084853] transition-colors ${className}`}
      title={`View stock In/Out & details for ${name}`}
    >
      {name}
    </button>
  );
}

export function DocRefLink({
  label,
  target,
  className = '',
  showIcon = true,
}: {
  label: string;
  target: PreviewDocTarget;
  className?: string;
  showIcon?: boolean;
}) {
  const { openDocPreview } = useErp();
  if (!label || label === '—') return <span>—</span>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openDocPreview(target);
      }}
      className={`inline-flex items-center gap-0.5 font-mono font-medium text-[#0B5D6B] hover:underline hover:text-[#084853] transition-colors ${className}`}
      title={`Preview & download PDF for ${label}`}
    >
      <span>{label}</span>
      {showIcon && <ArrowUpRight className="w-3 h-3 shrink-0 opacity-70" />}
    </button>
  );
}
