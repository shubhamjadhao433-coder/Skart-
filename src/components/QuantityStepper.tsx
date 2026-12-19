import { Minus, Plus } from 'lucide-react';

interface QuantityStepperProps {
  value: number;
  min?: number;
  max?: number;
  onChange: (next: number) => void;
  labelPrefix?: string;
}

export function QuantityStepper({
  value,
  min = 1,
  max = 10,
  onChange,
  labelPrefix = 'quantity',
}: QuantityStepperProps) {
  return (
    <div className="inline-flex items-center rounded-lg border border-gray-300 bg-white">
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={value <= min}
        aria-label={`Decrease ${labelPrefix}`}
        className="inline-flex h-9 w-9 items-center justify-center rounded-l-lg text-[#111827] transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-300"
      >
        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <span
        aria-live="polite"
        className="tabular-nums min-w-9 text-center text-sm font-semibold text-[#111827]"
      >
        {value}
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={value >= max}
        aria-label={`Increase ${labelPrefix}`}
        className="inline-flex h-9 w-9 items-center justify-center rounded-r-lg text-[#111827] transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-300"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
