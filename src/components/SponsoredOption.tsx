import { useId } from 'react';
import './SponsoredOption.css';

export function SponsoredOption({ value, onChange, disabled=false }: { value: boolean | null; onChange: (value: boolean) => void; disabled?: boolean }) {
  const name = useId();
  return <fieldset className="sponsorship-select" aria-label="Paid or sponsored" disabled={disabled}>
    <legend>Booking</legend>
    <div className="sponsorship-chips">
      {([{ label: 'PAID', sponsored: false }, { label: 'SPONSORED', sponsored: true }] as const).map(option =>
        <label className="sponsorship-chip" key={option.label}>
          <input type="radio" name={name} value={option.label} required checked={value === option.sponsored} onChange={() => onChange(option.sponsored)}/>
          <span>{option.sponsored ? "Sponsored" : "Paid"}</span>
        </label>
      )}
    </div>
  </fieldset>;
}
